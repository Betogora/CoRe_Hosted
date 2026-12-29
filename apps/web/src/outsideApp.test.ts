import assert from "node:assert/strict";
import test from "node:test";
import type { DailyLearningPlan } from "#core/libraryModel.ts";
import { describeLiveLearning, takeTimerQuestion } from "./outsideApp.ts";
import { createPomodoroTimerFromSeconds, pausePomodoroTimer } from "./pomodoroTimer.ts";

const NOW = Date.UTC(2026, 11, 25, 12);

function progress(open: number, done: number) {
  return { newCount: open, inProgressCount: 0, dueCount: 0, completedTodayCount: done, total: open + done } as DailyLearningPlan["progress"];
}

test("a session left running shows its cards, a finished one nothing", () => {
  const session = { deckId: "deck", title: "Anatomie", progress: progress(41, 12) };

  assert.deepEqual(describeLiveLearning(session, null, NOW), {
    title: "Anatomie", text: "Noch 41 von 53 Karten", cards: { left: 41, done: 12, total: 53 }, timer: null, deckId: "deck",
  });
  assert.equal(describeLiveLearning({ ...session, progress: progress(0, 53) }, null, NOW), null);
  assert.equal(describeLiveLearning({ ...session, progress: null }, null, NOW)?.text, null);
});

test("a paused timer is only shown with its session", () => {
  const timer = createPomodoroTimerFromSeconds(60, NOW)!;

  assert.deepEqual(describeLiveLearning(null, timer, NOW), { title: "Lerntimer", text: null, cards: null, timer, deckId: null });
  const paused = pausePomodoroTimer(timer, NOW + 1_000);
  assert.equal(describeLiveLearning(null, paused, NOW + 2_000), null);
  assert.deepEqual(describeLiveLearning({ deckId: "deck", title: "Anatomie", progress: progress(41, 12) }, paused, NOW + 90_000)?.timer, paused);
  assert.equal(describeLiveLearning(null, timer, NOW + 60_000), null);
});

test("the first timer asks for notifications, the second for quiet, and a restart asks for neither", () => {
  const entries = new Map<string, string>();
  const storage = { getItem: (key: string) => entries.get(key) ?? null, setItem: (key: string, value: string) => void entries.set(key, value) };

  assert.deepEqual(["a", "a", "b", "b", "c"].map((id) => takeTimerQuestion(id, storage)), ["notifications", null, "quiet", null, null]);
});
