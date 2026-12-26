import * as v from "valibot";
import type { CardScriptEvent, CardScriptInput, CardScriptPage, CardScriptResult, CardScriptTurn } from "#core/cardScriptProtocol.ts";

/** Steps for one card: far beyond what decks need, and a few seconds at most on a slow phone. */
const CARD_SCRIPT_STEPS = 300_000_000;
/** Steps to look at what the timers of a card would still change; without a result the card says that something may be missing. */
const WAIT_STEPS = 100_000_000;
/** Steps to build the page once per session. */
const PREPARE_STEPS = 2_000_000_000;
/** Bytes of one side; a frame with more would hold the app up. */
const MAX_OUTPUT = 2_000_000;
const PAGE = 65_536;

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

export type CardScriptOutcome = { result: CardScriptResult; steps: number } | { refused: string; steps: number };

/**
 * Runs the scripts of imported cards in an interpreter that is its own machine: no import connects it with the world, so
 * all it can do is turn the text of its input into the text of its result. Every card gets a fresh copy of the prepared
 * memory and so knows nothing of the one before.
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

  return ({ answer, events, ...front }) => {
    let engine = copyOf(prepared);
    let steps = 0;
    let waited = 0;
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
    /** The page with what its timers only add on the back; a page that they change otherwise stays as it is, and so does its machine. */
    const settled = (page: ReturnType<typeof play>, side: CardScriptEvent["side"]) => {
      if (!page.waits) return page;
      const memory = new Uint8Array(engine.memory.buffer).slice();
      const fuel = WAIT_STEPS - waited;
      let later: ReturnType<typeof play> | null = null;
      try { later = play({ wait: true }, fuel); } catch { /* What it comes to is not known. */ }
      waited += fuel - engine.fuel.value;
      if (later?.keeps && side === "answer") return later;
      engine = copyOf(memory);
      return { ...page, late: later?.late ?? true };
    };
    try {
      let question = next(front);
      for (const event of events) if (event.side === "question") question = next({ event });
      question = settled(question, "question");
      // The front has left the machine before the back enters it: neither can its scripts know the back, nor can those of the back change it.
      let page = settled(next({ answer }), "answer");
      for (const event of events) if (event.side === "answer") page = settled(next({ event }), "answer");
      const side = ({ html, styles, body, root, late }: typeof page): CardScriptPage => ({ html, styles, body, root, late });
      return { result: { question: side(question), answer: side(page), errors: page.errors }, steps: steps + waited };
    } catch (error) {
      const memory = new Uint8Array(engine.memory.buffer);
      const reason = read(engine, refusalAt, memory.indexOf(0, refusalAt) - refusalAt);
      return { refused: reason || (steps < budget ? String(error).replace(/^Error: /, "") : "too many steps"), steps: steps + waited };
    }
  };
}
