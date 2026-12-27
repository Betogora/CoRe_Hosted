import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { fakeLearningCloud, freshDevice as resetDevice } from "../../../tests/support/fakeLearningCloud.ts";
import { deleteDeckQuiz, loadDeckQuizzes, saveDeckQuiz, uploadPendingQuizzes } from "./learningQuizzes.ts";
import { addQuizAttempt, type Quiz } from "./quiz.ts";

const freshDevice = (userId: string) => resetDevice(`core.learningQuizzes.v1.${encodeURIComponent(userId)}`);
const fakeCloud = () => { const cloud = fakeLearningCloud(); return { ...cloud, rows: cloud.table("learning_quizzes") }; };
const quiz = (id: string, deckId = "deck", createdAt = "2026-11-20T09:00:00.000Z"): Quiz => ({
  version: 1, id, deckId, title: `Quiz ${id}`, source: { kind: "cards", withSubdecks: false },
  settings: { questionCount: 1, cardForms: ["single-choice"], wishes: "", trackTime: false }, createdAt, updatedAt: createdAt,
  questions: [{ id: "q1", form: "single-choice", front: "Welche?", options: [{ text: "A", correct: true }, { text: "B", correct: false }], explanation: "" }], attempts: [],
});
const attempt = (finishedAt: string) => ({ startedAt: finishedAt, finishedAt, answers: { q1: [0] }, helped: [] });

test("quizzes stay per account and deck, newest first", async () => {
  const account = { userId: `quiz-local-${crypto.randomUUID()}`, cloud: null };
  await saveDeckQuiz(account, quiz("old"));
  await saveDeckQuiz(account, quiz("new", "deck", "2026-11-21T09:00:00.000Z"));
  await saveDeckQuiz(account, quiz("other", "deck-b"));
  assert.deepEqual((await loadDeckQuizzes(account, "deck")).map((item) => item.id), ["new", "old"]);
  assert.deepEqual(await loadDeckQuizzes({ ...account, userId: `${account.userId}-other` }, "deck"), []);
  await deleteDeckQuiz(account, "old");
  assert.deepEqual((await loadDeckQuizzes(account, "deck")).map((item) => item.id), ["new"]);
  await assert.rejects(saveDeckQuiz(account, { ...quiz("bad"), questions: [] }), /beschädigt/);
});

test("online quizzes reach a new device, offline changes follow on the next load, and a deletion holds everywhere", async () => {
  const cloud = fakeCloud(), account = cloud.account(`quiz-cloud-${crypto.randomUUID()}`);
  await saveDeckQuiz(account, quiz("one"));
  assert.deepEqual([cloud.rows.get("one")?.revision, cloud.rows.get("one")?.deck_id], [1, "deck"]);
  cloud.state.offline = true;
  await saveDeckQuiz(account, addQuizAttempt(quiz("one"), attempt("2026-11-20T10:00:00.000Z")));
  assert.equal(cloud.rows.get("one")?.document.attempts.length, 0);
  cloud.state.offline = false;
  await loadDeckQuizzes(account, "deck");
  assert.deepEqual([cloud.rows.get("one")?.revision, cloud.rows.get("one")?.document.attempts.length], [2, 1]);
  await freshDevice(account.userId);
  assert.deepEqual((await loadDeckQuizzes(account, "deck")).map((item) => item.attempts.length), [1]);
  await deleteDeckQuiz(account, "one");
  assert.ok(cloud.rows.get("one")?.deleted_at);
  await freshDevice(account.userId);
  assert.deepEqual(await loadDeckQuizzes(account, "deck"), []);
});

test("waiting changes of every deck go up at once, or the upload fails", async () => {
  const cloud = fakeCloud(), account = cloud.account(`quiz-pending-${crypto.randomUUID()}`);
  await saveDeckQuiz(account, quiz("gone"));
  cloud.state.offline = true;
  await saveDeckQuiz(account, quiz("one"));
  await saveDeckQuiz(account, quiz("two", "deck-b"));
  await deleteDeckQuiz(account, "gone");
  await assert.rejects(uploadPendingQuizzes(account));
  cloud.state.offline = false;
  await uploadPendingQuizzes(account);
  assert.deepEqual([cloud.rows.get("one")?.revision, cloud.rows.get("two")?.deck_id, Boolean(cloud.rows.get("gone")?.deleted_at)], [1, "deck-b", true]);
  const { requests } = cloud.state;
  await uploadPendingQuizzes(account);
  assert.equal(cloud.state.requests, requests, "nothing waits any more");
});

/** Holds the uploads of new quizzes back until `release`. */
function holdUpload(account: ReturnType<ReturnType<typeof fakeCloud>["account"]>) {
  let release!: () => void;
  const starts: Array<() => void> = [], start = () => new Promise<void>((resolve) => { starts.push(resolve); });
  const gate = new Promise<void>((resolve) => { release = resolve; }), started = start(), startedAgain = start();
  const from = account.cloud.from.bind(account.cloud);
  Object.assign(account.cloud, { from: (name: string) => {
    type Request = { then: (resolve: (value: unknown) => unknown) => Promise<unknown> };
    const builder = from(name) as unknown as { insert: (row: object) => Request }, insert = builder.insert;
    builder.insert = (row) => {
      const run = insert(row), then = run.then;
      starts.shift()?.();
      run.then = (resolve: (value: unknown) => unknown) => gate.then(() => then(resolve));
      return run;
    };
    return builder;
  } });
  return { started, startedAgain, release };
}

test("a quiz deleted while its first upload is on its way is deleted online too", async () => {
  const cloud = fakeCloud(), account = cloud.account(`quiz-race-${crypto.randomUUID()}`), upload = holdUpload(account);
  const saving = saveDeckQuiz(account, quiz("gone"));
  await upload.started;
  await deleteDeckQuiz(account, "gone");
  upload.release();
  await saving;
  assert.ok(cloud.rows.get("gone")?.deleted_at);
  assert.deepEqual(await loadDeckQuizzes(account, "deck"), []);
});

test("an attempt finished while the new quiz uploads is what both saves return", async () => {
  const cloud = fakeCloud(), account = cloud.account(`quiz-slow-${crypto.randomUUID()}`), upload = holdUpload(account);
  const saving = saveDeckQuiz(account, quiz("slow"));
  await upload.started;
  const finishing = saveDeckQuiz(account, addQuizAttempt(quiz("slow"), attempt("2026-11-20T10:00:00.000Z")));
  // An upload starts once its change is stored on this device.
  await upload.startedAgain;
  upload.release();
  assert.deepEqual((await Promise.all([saving, finishing])).map((item) => item.attempts.length), [1, 1]);
  await loadDeckQuizzes(account, "deck");
  assert.equal(cloud.rows.get("slow")?.document.attempts.length, 1);
});

test("attempts finished on two devices in between are both kept", async () => {
  const cloud = fakeCloud(), account = cloud.account(`quiz-conflict-${crypto.randomUUID()}`);
  const stored = await saveDeckQuiz(account, quiz("shared"));
  const remote = addQuizAttempt(stored, attempt("2026-11-20T10:00:00.000Z"));
  Object.assign(cloud.rows.get("shared")!, { document: remote, revision: 2 });
  const saved = await saveDeckQuiz(account, addQuizAttempt(stored, attempt("2026-11-20T11:00:00.000Z")));
  assert.deepEqual(saved.attempts.map((item) => item.finishedAt), ["2026-11-20T10:00:00.000Z", "2026-11-20T11:00:00.000Z"]);
  assert.deepEqual([cloud.rows.get("shared")?.revision, cloud.rows.get("shared")?.document.attempts.length], [3, 2]);
});
