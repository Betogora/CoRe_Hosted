import assert from "node:assert/strict";
import test from "node:test";
import { createBasicNote } from "#core/coreModel.ts";
import { createCardScripts } from "./cardScripts.ts";

const page = { html: "fertig", styles: [], body: {}, root: {} };

test("Karten-Scripts: ohne eine Datei der Karte läuft nichts, und der Fehlschlag wird nicht gemerkt", async (context) => {
  const previous = globalThis.Worker;
  context.after(() => { globalThis.Worker = previous; });
  const inputs: Array<{ files: Record<string, string> }> = [];
  globalThis.Worker = class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor() { queueMicrotask(() => this.onmessage?.({ data: true })); }
    postMessage(input: { files: Record<string, string> }) { inputs.push(input); queueMicrotask(() => this.onmessage?.({ data: { question: page, answer: page, errors: [] } })); }
    terminate() { /* Nothing runs. */ }
  } as unknown as typeof Worker;
  const { note, cards } = createBasicNote("deck", "Frage", "Antwort");
  let online = false;
  const sides = { question: "", answer: "", css: "", ordinal: 1, night: false, unstored: [] };
  const scripts = createCardScripts({ ...note, media: { "_lib.js": "a".repeat(40) } }, cards[0], async () => online ? "start()" : null);
  assert.equal(await scripts.after([]).run(sides), null);
  assert.equal(scripts.unavailable(), true);
  assert.equal(inputs.length, 0);
  online = true;
  assert.equal((await scripts.after([]).run(sides))?.question.html, "fertig");
  assert.deepEqual(inputs[0].files, { "_lib.js": "start()" });
});
