import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import {
  cancelLearningGeneration, endLearningGenerations, hasUnsavedLearningGeneration, learningGeneration, onUnattendedLearningGeneration,
  showLearningGenerationTab, startLearningGeneration, takeLearningGeneration, type LearningGenerationPlace,
} from "./learningGenerations.ts";

afterEach(() => endLearningGenerations());

const place: LearningGenerationPlace = { userId: "user", deckId: "deck", tab: "mind-map" };
const order = (overrides: Partial<LearningGenerationPlace> = {}) => ({ ...place, ...overrides, deckName: "Biologie", input: "tree" });

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}

test("a generation outlives its closed tab, is announced once and handed over once", async () => {
  const answer = deferred<string>(), announced: string[] = [];
  const unsubscribe = onUnattendedLearningGeneration(({ tab, status }) => announced.push(`${tab} ${status}`));
  const leave = showLearningGenerationTab(place);
  const run = startLearningGeneration(order(), () => answer.promise, "Fehler");
  assert.equal(learningGeneration(place)?.status, "running");
  assert.equal(learningGeneration(place)?.input, "tree");
  assert.equal(takeLearningGeneration(place), null, "a running generation stays");
  leave();
  answer.resolve("Mindmap");
  await run;
  unsubscribe();
  assert.deepEqual(announced, ["mind-map done"]);
  assert.equal(hasUnsavedLearningGeneration(), true);
  const taken = takeLearningGeneration(place);
  assert.deepEqual([taken?.result, taken?.unattended], ["Mindmap", true]);
  assert.equal(takeLearningGeneration(place), null);
  assert.equal(hasUnsavedLearningGeneration(), false);
});

test("an open tab gets the end without a notice; a failure keeps the order", async () => {
  const announced: string[] = [];
  const unsubscribe = onUnattendedLearningGeneration(({ tab }) => announced.push(tab)), leave = showLearningGenerationTab(place);
  await startLearningGeneration(order(), async () => { throw new Error("Keine Verbindung."); }, "Fehler");
  leave(); unsubscribe();
  assert.deepEqual(announced, []);
  assert.deepEqual(takeLearningGeneration(place), { ...order(), status: "failed", error: "Keine Verbindung.", unattended: false });
});

test("a second start is ignored, other decks and tabs run beside it", async () => {
  const first = deferred<string>();
  let starts = 0;
  const run = startLearningGeneration(order(), () => { starts += 1; return first.promise; }, "Fehler");
  await startLearningGeneration(order(), async () => { starts += 1; return "zweite"; }, "Fehler");
  await startLearningGeneration(order({ tab: "quiz" }), async () => "Quiz", "Fehler");
  assert.equal(starts, 1);
  assert.equal(learningGeneration({ ...place, tab: "quiz" })?.status, "done");
  first.resolve("erste");
  await run;
  assert.equal(learningGeneration(place)?.result, "erste");
});

test("cancelling aborts the order and drops a late answer, then a new one may start", async () => {
  const answer = deferred<string>(), announced: string[] = [];
  const unsubscribe = onUnattendedLearningGeneration(({ tab }) => announced.push(tab));
  let signal!: AbortSignal;
  const run = startLearningGeneration(order(), (value) => { signal = value; return answer.promise; }, "Fehler");
  cancelLearningGeneration(place);
  assert.equal(signal.aborted, true);
  assert.equal(learningGeneration(place)?.status, "cancelling");
  answer.resolve("zu spät");
  await run;
  assert.equal(learningGeneration(place), null);
  await startLearningGeneration(order(), async () => "neu", "Fehler");
  unsubscribe();
  assert.equal(learningGeneration(place)?.result, "neu");
  assert.deepEqual(announced, ["mind-map"]);
});

test("the account's end aborts every order; its answer reaches nobody", async () => {
  const answer = deferred<string>(), announced: string[] = [];
  const unsubscribe = onUnattendedLearningGeneration(({ tab }) => announced.push(tab));
  let signal!: AbortSignal;
  const run = startLearningGeneration(order(), (value) => { signal = value; return answer.promise; }, "Fehler");
  endLearningGenerations();
  assert.equal(signal.aborted, true);
  answer.resolve("fremd");
  await run;
  unsubscribe();
  assert.equal(learningGeneration(place), null);
  assert.deepEqual(announced, []);
});

test("a result with its own store is handed over at once; only a stored one lets the page close", async () => {
  const written = deferred<void>(), quiz = order({ tab: "quiz" });
  await startLearningGeneration(quiz, async () => "Quiz", "Fehler", () => written.promise);
  assert.equal(learningGeneration(quiz)?.status, "done");
  assert.equal(hasUnsavedLearningGeneration(), true);
  written.resolve();
  assert.equal(await learningGeneration(quiz)?.storing, null);
  assert.equal(hasUnsavedLearningGeneration(), false);

  await startLearningGeneration(quiz, async () => "Quiz", "Fehler", async () => { throw new Error("Speicher voll."); });
  assert.equal(await learningGeneration(quiz)?.storing, "Speicher voll.");
  assert.equal(hasUnsavedLearningGeneration(), true);
});

test("a deleted deck ends its generations, others go on", async () => {
  const answer = deferred<string>(), announced: string[] = [];
  const unsubscribe = onUnattendedLearningGeneration(({ deckId }) => announced.push(deckId));
  const gone = startLearningGeneration(order({ deckId: "gone" }), () => answer.promise, "Fehler"), kept = startLearningGeneration(order(), () => answer.promise, "Fehler");
  endLearningGenerations((deckId) => deckId === "deck");
  answer.resolve("Mindmap");
  await Promise.all([gone, kept]);
  unsubscribe();
  assert.deepEqual(announced, ["deck"]);
  assert.equal(learningGeneration(order({ deckId: "gone" })), null);
});
