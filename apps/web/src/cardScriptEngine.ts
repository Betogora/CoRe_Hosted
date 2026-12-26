import * as v from "valibot";
import { TARGET_ATTRIBUTE, type CardScriptEvent, type CardScriptInput, type CardScriptPage, type CardScriptResult, type CardScriptTurn } from "#core/cardScriptProtocol.ts";

/** Steps for one card: far beyond what decks need, and a few seconds at most on a slow phone. */
const CARD_SCRIPT_STEPS = 300_000_000;
/** Steps to look at what the timers of a card would still change; without a result the card says that something may be missing. */
const WAIT_STEPS = 100_000_000;
/** Steps to build the page once per session. */
const PREPARE_STEPS = 2_000_000_000;
/** Bytes of one side; a frame with more would hold the app up. */
const MAX_OUTPUT = 2_000_000;
const PAGE = 65_536;
/** What is kept for clicks: as a rule the shown card and the two that a review prepares. Whatever does not fit is played again from the start. */
const KEPT_BYTES = 48 * 1024 * 1024;

const attributesSchema = v.record(v.string(), v.string());
/** A script can reach the code that writes its result, so even its shape is a claim. */
const pageSchema = v.object({
  html: v.string(), styles: v.array(v.string()), body: attributesSchema, root: attributesSchema, errors: v.array(v.string()),
  late: v.optional(v.boolean()), waits: v.optional(v.boolean()), keeps: v.optional(v.boolean()),
});

interface EngineExports {
  memory: WebAssembly.Memory;
  fuel: WebAssembly.Global<"i32">;
  _initialize(): void;
  allocate(length: number): number;
  prepare(source: number, length: number): number;
  run(input: number, length: number): number;
  outputStart(): number;
  outputLength(): number;
  refusalStart(): number;
}

type EnginePage = v.InferOutput<typeof pageSchema>;
/** The machine of one showing after `events`, with what it had spent by then. */
interface Point { events: CardScriptEvent[]; memory: Uint8Array; steps: number; waited: number; page: EnginePage }
/** `question` stands before the look ahead and before the back; `asked` is the front as it was shown. */
interface Showing { question: Point | null; answer: Point | null; asked: EnginePage }

export type CardScriptOutcome = { result: CardScriptResult; steps: number } | { refused: string; steps: number };

/**
 * Runs the scripts of imported cards in an interpreter that is its own machine: no import connects it with the world, so
 * all it can do is turn the text of its input into the text of its result. Every card gets a fresh copy of the prepared
 * memory and so knows nothing of the one before.
 *
 * A click goes on from a copy of the memory that the clicks before it left. That copy serves nothing but the very same
 * input with the very same clicks, whose replay would come to the same bytes and the same count of steps.
 */
export function createCardScriptEngine(module: WebAssembly.Module, budget = CARD_SCRIPT_STEPS): (input: CardScriptInput) => CardScriptOutcome {
  if (WebAssembly.Module.imports(module).length) throw new Error("Der Script-Interpreter verlangt Zugriff nach außen.");
  const [documentSource] = WebAssembly.Module.customSections(module, "document");
  const start = () => new WebAssembly.Instance(module, {}).exports as unknown as EngineExports;
  const write = (engine: EngineExports, bytes: Uint8Array): [number, number] => {
    const at = engine.allocate(bytes.length + 1);
    const memory = new Uint8Array(engine.memory.buffer);
    memory.set(bytes, at);
    memory[at + bytes.length] = 0;
    return [at, bytes.length];
  };
  const read = (engine: EngineExports, at: number, length: number) => new TextDecoder().decode(new Uint8Array(engine.memory.buffer, at, length));

  const first = start();
  first.fuel.value = PREPARE_STEPS;
  first._initialize();
  if (!first.prepare(...write(first, new Uint8Array(documentSource)))) throw new Error(`Der Script-Interpreter startet nicht: ${read(first, first.outputStart(), first.outputLength())}`);
  const refusalAt = first.refusalStart();
  const prepared = new Uint8Array(first.memory.buffer).slice();

  const copyOf = (memory: Uint8Array) => {
    const engine = start();
    engine.memory.grow((memory.length - engine.memory.buffer.byteLength) / PAGE);
    new Uint8Array(engine.memory.buffer).set(memory);
    return engine;
  };

  const kept = new Map<string, Showing>();
  const keep = (input: string, showing: Showing) => {
    if (!showing.question && !showing.answer) return;
    kept.set(input, showing);
    const bytes = () => [...kept.values()].reduce((sum, { question, answer }) => sum + (question?.memory.length ?? 0) + (answer?.memory.length ?? 0), 0);
    // The oldest goes first, however often it was clicked: the cards behind it are those that come next.
    for (const oldest of kept.keys()) if (bytes() > KEPT_BYTES) kept.delete(oldest);
  };

  return ({ answer, events, ...front }) => {
    const input = JSON.stringify([front, answer]);
    const known = kept.get(input);
    const asks = events.filter((event) => event.side === "question");
    const all = [...asks, ...events.filter((event) => event.side === "answer")];
    const leadsHere = (point: Point | null | undefined) => point && JSON.stringify(all.slice(0, point.events.length)) === JSON.stringify(point.events) ? point : null;
    // The back follows one state of the front: a further click there leads to another.
    const back = known?.answer?.events.filter((event) => event.side === "question").length === asks.length ? leadsHere(known.answer) : null;
    const from = back ?? leadsHere(known?.question);
    let engine = copyOf(from?.memory ?? prepared);
    let steps = from?.steps ?? 0;
    let waited = from?.waited ?? 0;
    const play = (turn: CardScriptTurn, fuel: number) => {
      engine.fuel.value = fuel;
      const finished = engine.run(...write(engine, new TextEncoder().encode(JSON.stringify(turn))));
      const length = engine.outputLength();
      if (length > MAX_OUTPUT) throw new Error("output too large");
      const output = read(engine, engine.outputStart(), length);
      if (!finished) throw new Error(output || "no result");
      return v.parse(pageSchema, JSON.parse(output));
    };
    const next = (turn: CardScriptTurn) => {
      try { return play(turn, budget - steps); } finally { steps += budget - steps - engine.fuel.value; }
    };
    const memoryNow = () => new Uint8Array(engine.memory.buffer).slice();
    /** Only a page with something to click can be gone on from; one card never pushes itself out. */
    const pointAt = (page: EnginePage, count: number): Point | null => page.html.includes(TARGET_ATTRIBUTE) && engine.memory.buffer.byteLength <= KEPT_BYTES / 2 ? { events: all.slice(0, count), memory: memoryNow(), steps, waited, page } : null;
    /** The page with what its timers only add on the back; a page that they change otherwise stays as it is, and so does its machine. */
    const settled = (page: EnginePage, side: CardScriptEvent["side"], memory?: Uint8Array) => {
      if (!page.waits) return page;
      memory ??= memoryNow();
      const fuel = WAIT_STEPS - waited;
      let later: EnginePage | null = null;
      try { later = play({ wait: true }, fuel); } catch { /* What it comes to is not known. */ }
      waited += fuel - engine.fuel.value;
      if (later?.keeps && side === "answer") return later;
      engine = copyOf(memory);
      return { ...page, late: later?.late ?? true };
    };
    try {
      let asked: EnginePage;
      let page: EnginePage;
      let question: Point | null = null;
      if (back) [asked, page] = [known!.asked, back.page];
      else {
        page = from ? from.page : next(front);
        for (const event of asks.slice(from?.events.length ?? 0)) page = next({ event });
        question = pointAt(page, asks.length);
        asked = settled(page, "question", question?.memory);
        // The front has left the machine before the back enters it: neither can its scripts know the back, nor can those of the back change it.
        page = settled(next({ answer }), "answer");
      }
      for (const event of all.slice(back?.events.length ?? asks.length)) page = settled(next({ event }), "answer");
      // After a click on the back nobody clicks the front any more.
      keep(input, { question: all.length > asks.length ? null : back ? known!.question : question, answer: pointAt(page, all.length), asked });
      const side = ({ html, styles, body, root, late }: EnginePage): CardScriptPage => ({ html, styles, body, root, late });
      return { result: { question: side(asked), answer: side(page), errors: page.errors }, steps: steps + waited };
    } catch (error) {
      const memory = new Uint8Array(engine.memory.buffer);
      const reason = read(engine, refusalAt, memory.indexOf(0, refusalAt) - refusalAt);
      return { refused: reason || (steps < budget ? String(error).replace(/^Error: /, "") : "too many steps"), steps: steps + waited };
    }
  };
}
