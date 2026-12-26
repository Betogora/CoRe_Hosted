import assert from "node:assert/strict";
import test from "node:test";
import { createBasicNote } from "#core/coreModel.ts";
import { createCardScripts, prepareCardScripts } from "./cardScripts.ts";

const page = { html: "fertig", styles: [], body: {}, root: {} };

test("Karten-Scripts: ohne eine Datei der Karte läuft nichts, und der Fehlschlag wird nicht gemerkt", async (context) => {
  const previous = globalThis.Worker;
  context.after(() => { globalThis.Worker = previous; });
  let started = 0;
  const inputs: Array<{ files: Record<string, string> }> = [];
  globalThis.Worker = class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor() { started += 1; queueMicrotask(() => this.onmessage?.({ data: true })); }
    postMessage(input: { files: Record<string, string> }) { inputs.push(input); queueMicrotask(() => this.onmessage?.({ data: { question: page, answer: page, errors: [] } })); }
    terminate() { /* Nothing runs. */ }
  } as unknown as typeof Worker;
  const { note, cards } = createBasicNote("deck", "Frage", "Antwort");
  let online = false;
  const sides = { question: "", answer: "", css: "", ordinal: 1, night: false, packaged: [] };
  const scripts = createCardScripts({ ...note, media: { "_lib.js": "a".repeat(40) } }, cards[0], async () => online ? "start()" : null);
  assert.equal(await scripts.after([]).run(sides), null);
  assert.equal(scripts.unavailable(), true);
  assert.equal(inputs.length, 0);
  online = true;
  prepareCardScripts();
  assert.equal(started, 1, "Ein Offline-Download lädt den Interpreter, bevor eine Karte ihn braucht.");
  assert.equal((await scripts.after([]).run(sides))?.question.html, "fertig");
  assert.deepEqual(inputs[0].files, { "_lib.js": "start()" });
  assert.equal(started, 1);
});

test("Karten-Scripts: ein Klick kommt vor den Karten dran, die nur vorbereitet werden, und immer läuft nur eine", async (context) => {
  const previous = globalThis.Worker;
  context.after(() => { globalThis.Worker = previous; });
  const posted: string[] = [];
  let answer: (() => void) | null = null;
  const { note, cards } = createBasicNote("deck", "Frage", "Antwort");
  globalThis.Worker = class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor() { queueMicrotask(() => this.onmessage?.({ data: true })); }
    postMessage(input: { seed: string; events: unknown[] }) {
      assert.equal(answer, null, "Der Interpreter arbeitet noch an der Karte davor.");
      posted.push(`${input.seed}/${input.events.length}`);
      answer = () => { answer = null; this.onmessage?.({ data: { question: page, answer: page, errors: [] } }); };
    }
    terminate() { /* Nothing runs. */ }
  } as unknown as typeof Worker;
  // Its own copy of the module: the other one still holds the worker of the test before.
  const instance = await import(`./cardScripts.ts?${"klick"}`) as typeof import("./cardScripts.ts");
  const sides = { question: "", answer: "", css: "", ordinal: 1, night: false, packaged: [] };
  const of = (id: string) => instance.createCardScripts(note, { ...cards[0], id }, async () => null);
  const shown = of("gezeigt");
  const runs = [shown.after([]).run(sides), of("nächste").after([]).run(sides), of("übernächste").after([]).run(sides)];
  await new Promise((resolve) => setTimeout(resolve, 5));
  runs.push(shown.after([{ side: "question", target: 0 }]).run(sides));
  for (let step = 0; step < 4; step += 1) { await new Promise((resolve) => setTimeout(resolve, 5)); (answer as (() => void) | null)?.(); }
  assert.deepEqual((await Promise.all(runs)).map((result) => result?.question.html), ["fertig", "fertig", "fertig", "fertig"]);
  assert.deepEqual(posted, ["gezeigt:0/0", "gezeigt:0/1", "nächste:0/0", "übernächste:0/0"]);
});
