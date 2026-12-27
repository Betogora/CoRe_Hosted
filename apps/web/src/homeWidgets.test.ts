import assert from "node:assert/strict";
import test from "node:test";
import type { Deck, ExamPlanningSettings } from "#core/coreTypes.ts";
import type { DailyLearningPlan, DeckLibraryRow } from "#core/libraryModel.ts";
import type { StudyHeatmapModel } from "#core/studyHeatmapModel.ts";
import { describeWidgets } from "./homeWidgets.tsx";

// A Saturday.
const TODAY = "2026-12-26";

function row(id: string, counts: [number, number, number], startableCount = counts[0] + counts[1] + counts[2], totalCards = 20) {
  const deck = { id, name: id } as Deck;
  return { id, deck, depth: 0, summary: { newCards: counts[0], inProgressCards: counts[1], dueCards: counts[2], totalCards }, dailyLearningSession: { startableCount } } as unknown as DeckLibraryRow;
}

function plan(status: DailyLearningPlan["status"], open: number, done: number, sessions = 1) {
  return {
    status, firstStartableDeckId: open ? "Anatomie" : null, sessions: Array.from({ length: sessions }, () => ({})),
    progress: { newCount: open, inProgressCount: 0, dueCount: 0, completedTodayCount: done, total: open + done },
  } as unknown as DailyLearningPlan;
}

function describe(changes: Partial<Parameters<typeof describeWidgets>[0]> = {}) {
  const rows = [row("Anatomie", [3, 0, 2]), row("Physiologie", [0, 0, 0]), row("Pharmakologie", [0, 1, 0], 0), row("Leer", [0, 0, 0], 0, 0)];
  return describeWidgets({
    plan: plan("open", 1_200, 12), rows, decks: rows.map((entry) => entry.deck), pinnedDeckIds: [], frequentDeckIds: [],
    examPlanning: { exams: [], dailyTasks: [] } as unknown as ExamPlanningSettings,
    heatmap: { todayKey: TODAY, countsByDay: new Map(), forecastCountsByDay: new Map(), forecastEndKey: "2027-12-26", firstActivityKey: null, currentStreak: 0 } satisfies StudyHeatmapModel,
    civilToday: TODAY, until: 1, ...changes,
  });
}

test("the goal counts open cards until it is reached, then the learned ones", () => {
  const { today } = describe();
  assert.deepEqual([today?.count, today?.label, today?.progress, today?.deck?.id], ["1.200", "Karten noch heute", "12 / 1.212", "Anatomie"]);
  assert.deepEqual(today?.counts, [{ status: "new", count: 1_200, label: "Neu" }]);
  assert.equal(describe({ plan: plan("achieved", 0, 53) }).today?.count, "53");
  assert.equal(describe({ plan: plan("achieved", 0, 0, 0) }).today, null);
});

test("pinned decks come first and tell why one cannot start", () => {
  const { title, rows } = describe({ pinnedDeckIds: ["Pharmakologie", "gelöscht"], frequentDeckIds: ["Physiologie"] }).decks;

  assert.equal(title, "Angepinnte Stapel");
  assert.deepEqual(rows.map(({ id, note, startable }) => [id, note, startable]), [
    ["Pharmakologie", "Später weiterlernen", false],
    ["Physiologie", "Erledigt", false],
    ["Anatomie", null, true],
    ["Leer", "Keine Karten", false],
  ]);
  assert.equal(describe().decks.title, "Oft gelernte Stapel");
});

test("the next exam that is not over shows only its own work of today", () => {
  const exam = (id: string, examDate: string, status = "active") => ({ id, name: id, examDate, status });
  const task = (examId: string, date: string, cardIds: string[], completed: string | null = null) => ({ examId, date, kind: "study", cardIds, completed });
  const examPlanning = {
    exams: [exam("Später", "2027-02-01"), exam("Physikum", "2027-01-07"), exam("Vorbei", "2026-12-25"), exam("Abgesagt", "2026-12-28", "archived")],
    dailyTasks: [task("Physikum", TODAY, ["a", "b"]), task("Physikum", TODAY, ["c"], "2026-12-26T08:00:00Z"), task("Physikum", "2026-12-25", ["d"]), task("Später", TODAY, ["e"])],
  } as unknown as ExamPlanningSettings;

  const shown = describe({ examPlanning }).exam;
  assert.deepEqual([shown?.id, shown?.date, shown?.dateLabel, shown?.cards, shown?.topics, shown?.startable], ["Physikum", "2027-01-07", "Do., 7. Januar", "2 Karten heute", "in 1 Thema", true]);
  assert.equal(describe().exam, null);
});

test("the week runs from Monday to Sunday and leaves the days to come empty", () => {
  const heatmap = { todayKey: TODAY, countsByDay: new Map([["2026-12-21", 62], ["2026-12-25", 5]]), forecastCountsByDay: new Map(), forecastEndKey: "2027-12-26", firstActivityKey: "2026-12-21", currentStreak: 1 };
  const { streak } = describe({ heatmap });

  assert.deepEqual(streak.week.map(({ label, count }) => `${label} ${count}`), ["Mo 62", "Di 0", "Mi 0", "Do 0", "Fr 5", "Sa 0", "So null"]);
  assert.deepEqual(streak.week.map(({ today }) => today).indexOf(true), 5);
  assert.deepEqual(streak.run, ["missed", "learned", "missed", "missed", "missed", "learned", "open"]);
});
