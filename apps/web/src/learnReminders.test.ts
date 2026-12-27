import assert from "node:assert/strict";
import test from "node:test";
import type { DailyLearningPlan } from "#core/libraryModel.ts";
import { planLearnReminders } from "./learnReminders.ts";

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const learningDay = { timeZone, dayStartHour: 4 };

function dailyPlan(dateKey: string, newCount: number, dueCount: number, decks = 1): DailyLearningPlan {
  return {
    dateKey,
    status: "open",
    progress: { newCount, inProgressCount: 0, dueCount },
    sessions: Array.from({ length: decks }, () => ({})),
    firstStartableDeckId: null,
  } as unknown as DailyLearningPlan;
}

test("today's reminder names the cards left, the next six days name none", () => {
  const reminders = planLearnReminders("18:00", dailyPlan("2026-12-24", 1_000, 34), new Date(2026, 11, 24, 12), learningDay);

  assert.equal(reminders.length, 7);
  assert.deepEqual(reminders[0], { at: new Date(2026, 11, 24, 18).getTime(), text: "Heute noch 1.034 Karten.", count: 1_034 });
  assert.deepEqual(reminders[6], { at: new Date(2026, 11, 30, 18).getTime(), text: "Schau, welche Karten heute dran sind." });
});

test("a reached daily goal skips today, a time already past starts tomorrow", () => {
  const reached = planLearnReminders("18:00", dailyPlan("2026-12-24", 0, 0), new Date(2026, 11, 24, 12), learningDay);
  const past = planLearnReminders("08:00", dailyPlan("2026-12-24", 5, 0), new Date(2026, 11, 24, 12), learningDay);

  assert.deepEqual(reached[0].at, new Date(2026, 11, 25, 18).getTime());
  assert.deepEqual(past[0], { at: new Date(2026, 11, 25, 8).getTime(), text: "Schau, welche Karten heute dran sind." });
  assert.equal(past.length, 7);
});

test("before the new learning day begins, the evening already belongs to the next one", () => {
  const plan = dailyPlan("2026-12-23", 0, 1);
  const now = new Date(2026, 11, 24, 1);

  assert.equal(planLearnReminders("18:00", plan, now, learningDay)[0].text, "Schau, welche Karten heute dran sind.");
  assert.equal(planLearnReminders("03:00", plan, now, learningDay)[0].text, "Heute noch 1 Karte.");
});

test("an account without decks gets no reminder", () => {
  assert.deepEqual(planLearnReminders("18:00", dailyPlan("2026-12-24", 0, 0, 0), new Date(2026, 11, 24, 12), learningDay), []);
});
