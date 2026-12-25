import * as v from "valibot";
import type { CardScriptInput, CardScriptPage, CardScriptResult, CardScriptTurn } from "#core/cardScriptProtocol.ts";

/** Steps for one card: far beyond what decks need, and a few seconds at most on a slow phone. */
const CARD_SCRIPT_STEPS = 250_000_000;
/** Steps to build the page once per session. */
const PREPARE_STEPS = 2_000_000_000;
/** Bytes of one side; a frame with more would hold the app up. */
const MAX_OUTPUT = 2_000_000;
const PAGE = 65_536;

const attributesSchema = v.record(v.string(), v.string());
/** A script can reach the code that writes its result, so even its shape is a claim. */
const pageSchema: v.GenericSchema<unknown, CardScriptPage & Pick<CardScriptResult, "errors">> = v.object({ html: v.string(), styles: v.array(v.string()), body: attributesSchema, root: attributesSchema, late: v.optional(v.boolean()), errors: v.array(v.string()) });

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

  return ({ answer, ...front }) => {
    const engine = start();
    engine.memory.grow((prepared.length - engine.memory.buffer.byteLength) / PAGE);
    new Uint8Array(engine.memory.buffer).set(prepared);
    engine.fuel.value = budget;
    const steps = () => budget - engine.fuel.value;
    const play = (turn: CardScriptTurn) => {
      const finished = engine.run(...write(engine, new TextEncoder().encode(JSON.stringify(turn))));
      const length = engine.outputLength();
      if (length > MAX_OUTPUT) throw new Error("output too large");
      const output = read(engine, engine.outputStart(), length);
      if (!finished) throw new Error(output || "no result");
      return v.parse(pageSchema, JSON.parse(output));
    };
    try {
      // The front has left the machine before the back enters it: neither can its scripts know the back, nor can those of the back change it.
      const { errors: _errors, ...question } = play(front);
      const { errors, ...page } = play({ answer });
      return { result: { question, answer: page, errors }, steps: steps() };
    } catch (error) {
      const memory = new Uint8Array(engine.memory.buffer);
      const reason = read(engine, refusalAt, memory.indexOf(0, refusalAt) - refusalAt);
      return { refused: reason || (engine.fuel.value > 0 ? String(error).replace(/^Error: /, "") : "too many steps"), steps: steps() };
    }
  };
}
