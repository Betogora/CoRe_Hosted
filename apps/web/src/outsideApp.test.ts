import assert from "node:assert/strict";
import test from "node:test";
import type { DailyLearningPlan } from "#core/libraryModel.ts";
import { describeLiveLearning, describeToday } from "./outsideApp.ts";
import { createPomodoroTimerFromSeconds, pausePomodoroTimer } from "./pomodoroTimer.ts";

const NOW = Date.UTC(2026, 11, 25, 12);

function progress(open: number, done: number) {
  return { newCount: open, inProgressCount: 0, dueCount: 0, completedTodayCount: done, total: open + done } as DailyLearningPlan["progress"];
}

function plan(status: DailyLearningPlan["status"], open: number, done: number, sessions = 1) {
  return { status, progress: progress(open, done), sessions: Array.from({ length: sessions }, () => ({})) } as unknown as DailyLearningPlan;
}

test("the home screen counts open cards until the goal is reached, then the learned ones", () => {
  assert.deepEqual(describeToday(plan("open", 1_200, 12), NOW), { status: "open", count: "1.200", label: "Karten noch heute", progress: "12 / 1.212", until: NOW });
  assert.equal(describeToday(plan("waiting", 1, 12), NOW)?.label, "Karte kommt später wieder.");
  assert.deepEqual(describeToday(plan("achieved", 0, 53), NOW)?.count, "53");
  assert.equal(describeToday(plan("achieved", 0, 0, 0), NOW), null);
});

test("a session left running shows its cards, a finished one nothing", () => {
  const session = { deckId: "deck", title: "Anatomie", progress: progress(41, 12) };

  assert.deepEqual(describeLiveLearning(session, null, NOW), {
    title: "Anatomie", text: "Noch 41 von 53 Karten", cards: { left: 41, done: 12, total: 53 }, timerEndsAt: null, deckId: "deck",
  });
  assert.equal(describeLiveLearning({ ...session, progress: progress(0, 53) }, null, NOW), null);
  assert.equal(describeLiveLearning({ ...session, progress: null }, null, NOW)?.text, null);
});

test("only a running timer counts down", () => {
  const timer = createPomodoroTimerFromSeconds(60, NOW)!;

  assert.deepEqual(describeLiveLearning(null, timer, NOW), { title: "Lerntimer", text: null, cards: null, timerEndsAt: NOW + 60_000, deckId: null });
  assert.equal(describeLiveLearning(null, pausePomodoroTimer(timer, NOW + 1_000), NOW + 2_000), null);
  assert.equal(describeLiveLearning(null, timer, NOW + 60_000), null);
});
