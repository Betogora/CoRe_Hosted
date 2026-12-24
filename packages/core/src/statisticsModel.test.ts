import assert from "node:assert/strict";
import test from "node:test";
import { cardStudyFromReviewState, createBasicNote, createCoreDeck, createReviewState } from "./coreModel.ts";
import type { Card, ReviewEvent, ReviewRating } from "./coreTypes.ts";
import { mergeAccountStatisticsSnapshot, projectStatistics, sortStatisticsDeckRows, type StatisticsPeriod } from "./statisticsModel.ts";
import { createStudyHeatmapWindow } from "./studyHeatmapModel.ts";
import type { AccountStatisticsSnapshot } from "./workspaceReplica.ts";

function reviewEvent({ id, deckId, cardId, rating, answeredAt, state, intervalDays, responseTimeMs = null }: {
  id: string;
  deckId: string;
  cardId: string;
  rating: ReviewEvent["rating"];
  answeredAt: string;
  state: "new" | "learning" | "review" | "relearning";
  intervalDays: number;
  responseTimeMs?: number | null;
}): ReviewEvent {
  return {
    id, userId: "user", deckId, cardId, variantId: null, rating, answeredAt, responseTimeMs,
    schedulerBefore: { card: { state, intervalDays } }, schedulerAfter: {}, flags: {}, createdAt: answeredAt,
  };
}

function statsCard(id: string, front: string, back: string, createdAt?: string, study?: Record<string, unknown>): Card {
  const [card] = createBasicNote("deck", front, back, { createdAt }).cards;
  return { ...card, id, ...(study ? { study: cardStudyFromReviewState(createReviewState(study)) } : {}) };
}

function fixture() {
  const card = statsCard("card_stats", "Welche Aufgabe hat der Hippocampus?", "Gedächtniskonsolidierung", "2026-06-01T08:00:00.000Z", {
    state: "review", dueAt: "2026-07-08T08:00:00.000Z", intervalDays: 30, difficulty: 6, stability: 25, reps: 5, maturityBand: "young",
  });
  const parent = createCoreDeck({ id: "deck_parent", name: "Medizin", source: "manual", cards: [] });
  const child = createCoreDeck({
    id: "deck_child", parentDeckId: parent.id, hierarchyPath: ["Medizin", "Neuro"], name: "Neuro", source: "manual", cards: [card],
    reviewEvents: [
      reviewEvent({ id: "learning", deckId: "deck_child", cardId: card.id, rating: "good", answeredAt: "2026-07-04T08:00:00.000Z", state: "learning", intervalDays: 0, responseTimeMs: 2_000 }),
      reviewEvent({ id: "relearning", deckId: "deck_child", cardId: card.id, rating: "again", answeredAt: "2026-07-05T08:00:00.000Z", state: "relearning", intervalDays: 2, responseTimeMs: 3_000 }),
      reviewEvent({ id: "young", deckId: "deck_child", cardId: card.id, rating: "hard", answeredAt: "2026-07-06T08:00:00.000Z", state: "review", intervalDays: 10 }),
      reviewEvent({ id: "mature", deckId: "deck_child", cardId: card.id, rating: "easy", answeredAt: "2026-07-07T08:00:00.000Z", state: "review", intervalDays: 30, responseTimeMs: 1_000 }),
    ],
  });
  return { parent, child };
}

test("statistics aggregate a parent scope once and keep every public series bounded", () => {
  const { parent, child } = fixture();
  const result = projectStatistics([parent, child], { period: "30d", deckIds: [parent.id], now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" });
  assert.deepEqual(result.scopeDeckIds, [parent.id, child.id]);
  assert.equal(result.summary.reviewCount, 4);
  assert.equal(result.summary.successPercent, 75);
  assert.equal(result.summary.timedCount, 3);
  assert.equal(result.summary.totalDurationMs, 6_000);
  assert.equal(result.activity.reduce((sum, point) => sum + point.learning + point.relearning + point.young + point.mature, 0), 4);
  assert.equal(result.status.activeVariants, 1);
  // The card status follows the stored maturity band, not the Anki interval category of the review history.
  assert.deepEqual(result.status.rows.map(({ label, count }) => [label, count]), [["Neu", 0], ["Lernen", 0], ["Jung", 1], ["Reif", 0]]);
  assert.equal(result.planning.dueTomorrow, 1);
  assert.equal(result.studyHeatmap.forecastCountsByDay.get("2026-07-08"), 1);
  assert.equal("difficultCards" in result, false);
  assert.ok(Math.max(result.activity.length, result.addedCards.length, result.planning.points.length, result.intervals.points.length) <= 240);
});

test("all periods share all-time heatmap counts while filtering the selected review count", () => {
  const { parent, child } = fixture();
  child.reviewEvents.push(reviewEvent({ id: "older", deckId: child.id, cardId: child.cards[0].id, rating: "good", answeredAt: "2026-05-01T08:00:00.000Z", state: "review", intervalDays: 30 }));
  const expectations: Array<[StatisticsPeriod, number]> = [["30d", 4], ["90d", 5], ["365d", 5], ["all", 5]];
  for (const [period, expected] of expectations) {
    const result = projectStatistics([parent, child], { period, deckIds: "all", now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" });
    assert.equal(result.summary.reviewCount, expected);
    assert.equal([...result.studyHeatmap.countsByDay.values()].reduce((sum, count) => sum + count, 0), 5);
    assert.equal(result.studyHeatmap.firstActivityKey, "2026-05-01");
    assert.equal(createStudyHeatmapWindow(result.studyHeatmap).days.length, 7);
  }
});

test("retention keeps the first eligible review per reviewable and local day", () => {
  const { child } = fixture();
  child.reviewEvents.push(reviewEvent({ id: "same-day-second", deckId: child.id, cardId: child.cards[0].id, rating: "again", answeredAt: "2026-07-07T09:00:00.000Z", state: "review", intervalDays: 30 }));
  const result = projectStatistics([child], { period: "30d", deckIds: "all", now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" });
  assert.equal(result.summary.reviewCount, 5);
  assert.equal(result.summary.trueRetentionSample, 3);
  assert.equal(result.summary.trueRetentionPercent, 66.7);
});

test("learning-day boundaries use timezone and configured start hour", () => {
  const card = statsCard("card_zone", "Frage", "Antwort");
  const deck = createCoreDeck({
    id: "deck_zone", name: "Zeitzone", source: "manual", cards: [card],
    reviewEvents: [reviewEvent({ id: "early", deckId: "deck_zone", cardId: card.id, rating: "good", answeredAt: "2026-07-11T00:30:00.000Z", state: "review", intervalDays: 3 })],
  });
  const result = projectStatistics([deck], { period: "30d", deckIds: "all", now: "2026-07-11T03:00:00.000Z", timeZone: "Europe/Berlin", dayStartHour: 3 });
  assert.equal(result.studyHeatmap.countsByDay.get("2026-07-10"), 1);
  assert.equal(result.activity.find((point) => point.key === "2026-07-10")?.total, 1);
});

test("server aggregates replace a partial local history and retain pending reviews optimistically", () => {
  const { child } = fixture();
  child.reviewEvents = [];
  const local = projectStatistics([child], { period: "30d", deckIds: "all", now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" });
  const snapshot: AccountStatisticsSnapshot = {
    cards: { total: 10, new: 4, learning: 2, mature: 3, suspended: 1 },
    reviewsByDay: {
      "2026-07-06": { total: 3, learning: 1, relearning: 0, young: 1, mature: 1, successful: 2, timedCount: 2, durationMs: 4_000, durationLearningMs: 1_000, durationRelearningMs: 0, durationYoungMs: 1_000, durationMatureMs: 2_000 },
    },
    heatmapByDay: { "2026-06-01": 2, "2026-07-06": 3 },
    addedCardsByDay: { "2026-07-01": 2 },
    forecastByDay: { "2026-07-08": { learning: 0, relearning: 0, young: 2, mature: 1, total: 3 } },
    overdue: 1,
    dueTomorrow: 3,
    dailyWorkload: 3,
    status: { activeVariants: 1, deletedItems: 0 },
    intervals: { histogram: { "1": 2, "45": 1, "800": 1 }, averageDays: 4, medianDays: 3, percentile95Days: 10 },
    fsrs: { difficulty: { "0": 1, "100": 1 }, stability: {}, retrievability: { "49": 1, "90": 2 } },
    retention: [{ key: "selected", youngRemembered: 2, youngTotal: 3, matureRemembered: 1, matureTotal: 1 }],
    hourly: [{ hour: 10, reviews: 3, successful: 2 }],
    ratings: [{ category: "learning", rating: "good", count: 1 }],
    deckReviews: { [child.id]: { reviews: 3, successful: 2, again: 1, remembered: 3, retentionTotal: 4, intervalTotal: 12, intervalCount: 3, nextDueAt: "2026-07-08T10:00:00.000Z" } },
    generatedAt: "2026-07-07T12:00:00.000Z",
  };
  const pending = { deckId: child.id, cardId: child.cards[0].id, answeredAt: "2026-07-07T08:00:00.000Z", state: "review" as const, intervalDays: 30 };
  // A manual reset waits for the cloud like an answer but is no review.
  const merged = mergeAccountStatisticsSnapshot(local, snapshot, [reviewEvent({ ...pending, id: "pending", rating: "easy", responseTimeMs: 1_000 }), reviewEvent({ ...pending, id: "reset", rating: "manual" })]);
  const allTime = mergeAccountStatisticsSnapshot(
    projectStatistics([child], { period: "all", deckIds: "all", now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" }),
    snapshot,
  );

  assert.equal(merged.summary.reviewCount, 4);
  assert.equal(merged.summary.totalDurationMs, 5_000);
  assert.equal(merged.status.cards, 10);
  assert.equal(merged.studyHeatmap.countsByDay.get("2026-07-07"), 1);
  assert.equal(merged.deckRows[0].reviewCount, 3);
  assert.equal(allTime.summary.reviewCount, 3);
  assert.equal(allTime.activity[0].key <= "2026-07-01", true);
  // Floored server values land in the same fixed buckets as local values, including the open outer buckets.
  assert.deepEqual(merged.intervals.points.map((point) => point.count), [2, 0, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual(merged.fsrs.difficulty.map((point) => point.count), [1, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(merged.fsrs.retrievability.map((point) => point.count), [1, 0, 0, 0, 0, 2, 0]);
  assert.equal(merged.fsrs.stability.every((point) => point.count === 0), true);
});

test("memory distributions use fixed buckets and leave out new cards", () => {
  const reviewed = statsCard("card_reviewed", "Frage", "Antwort", "2026-06-01T08:00:00.000Z", {
    state: "review", dueAt: "2026-07-20T08:00:00.000Z", lastReviewedAt: "2026-07-01T08:00:00.000Z", intervalDays: 400, difficulty: 5.5, stability: 3.5, reps: 5,
  });
  const fresh = statsCard("card_new", "Neu", "Antwort", "2026-06-01T08:00:00.000Z", { state: "new", difficulty: 5, stability: 2 });
  const deck = createCoreDeck({ id: "deck_buckets", name: "Töpfe", source: "manual", cards: [reviewed, fresh] });
  const result = projectStatistics([deck], { period: "30d", deckIds: "all", now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" });
  assert.deepEqual(result.intervals.points.map((point) => point.label), ["<2 T", "2–3 T", "4–6 T", "1–2 W", "2–3 W", "3 W–2 M", "2–6 M", "6–12 M", "1–2 J", "2+ J"]);
  assert.equal(result.intervals.points[8].count, 1);
  assert.equal(result.fsrs.difficulty.reduce((sum, point) => sum + point.count, 0), 1);
  assert.equal(result.fsrs.difficulty[5].count, 1);
  assert.equal(result.fsrs.stability[1].count, 1);
  assert.equal(result.fsrs.retrievability.reduce((sum, point) => sum + point.count, 0), 1);
});

function deckTree() {
  const review = (id: string, deckId: string, rating: ReviewRating, answeredAt: string) => reviewEvent({ id, deckId, cardId: `card_${deckId}`, rating, answeredAt, state: "review", intervalDays: 10 });
  const card = (deckId: string, intervalDays: number, dueAt: string) => statsCard(`card_${deckId}`, deckId, "Antwort", "2026-06-01T08:00:00.000Z", { state: "review", dueAt, intervalDays, difficulty: 5, stability: 10, reps: 3 });
  const deck = (id: string, name: string, path: string[], parentDeckId: string | null, cards: Card[], reviewEvents: ReviewEvent[] = []) =>
    createCoreDeck({ id, name, parentDeckId, hierarchyPath: path, source: "manual", cards, reviewEvents });
  return [
    deck("root", "Medizin", ["Medizin"], null, [card("root", 10, "2026-07-12T08:00:00.000Z")], [review("r1", "root", "good", "2026-07-04T08:00:00.000Z")]),
    deck("mid", "Anatomie", ["Medizin", "Anatomie"], "root", [card("mid", 20, "2026-07-09T08:00:00.000Z")], [review("m1", "mid", "good", "2026-07-05T08:00:00.000Z"), review("m2", "mid", "again", "2026-07-06T08:00:00.000Z")]),
    deck("leaf", "Kopf", ["Medizin", "Anatomie", "Kopf"], "mid", [card("leaf", 60, "2026-07-20T08:00:00.000Z")], [review("l1", "leaf", "again", "2026-07-06T08:00:00.000Z")]),
    deck("fresh", "Zellbiologie", ["Medizin", "Zellbiologie"], "root", [statsCard("card_fresh", "Neu", "Antwort")]),
  ];
}

test("deck rows add every deck once to all its parents, on every level", () => {
  const selection = { period: "30d" as const, now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" };
  const result = projectStatistics(deckTree(), { ...selection, deckIds: "all" });
  assert.deepEqual(result.deckRows.map((row) => [row.id, row.depth, row.hasChildren, row.reviewCount]), [["root", 0, true, 4], ["mid", 1, true, 3], ["leaf", 2, false, 1], ["fresh", 1, false, 0]]);
  const [root, mid, leaf] = result.deckRows;
  assert.deepEqual([root.successPercent, mid.successPercent, leaf.successPercent], [50, 33.3, 0]);
  assert.deepEqual([root.averageIntervalDays, mid.averageIntervalDays], [30, 40]);
  assert.equal(root.nextDueAt, "2026-07-09T08:00:00.000Z", "der früheste Termin im Teilbaum");
  assert.equal(result.summary.reviewCount, root.reviewCount, "der Hauptstapel stimmt mit der Gesamtzahl überein");
  assert.deepEqual(projectStatistics(deckTree(), { ...selection, deckIds: ["mid", "leaf"] }).deckRows.map((row) => [row.id, row.reviewCount]), [["mid", 3], ["leaf", 1]], "ein mitgewählter Unterstapel zählt nicht doppelt");
});

test("a measured zero stays a number while a deck without a sample has no value", () => {
  const rows = projectStatistics(deckTree(), { period: "30d", deckIds: "all", now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" }).deckRows;
  const leaf = rows.find((row) => row.id === "leaf")!;
  const fresh = rows.find((row) => row.id === "fresh")!;
  assert.deepEqual([leaf.successPercent, leaf.trueRetentionPercent, leaf.againPercent], [0, 0, 100]);
  assert.deepEqual([fresh.successPercent, fresh.trueRetentionPercent, fresh.againPercent, fresh.averageIntervalDays], [null, null, null, null]);
});

test("sorting keeps subdecks below their parent and rows without a value last", () => {
  const rows = projectStatistics(deckTree(), { period: "30d", deckIds: "all", now: "2026-07-07T12:00:00.000Z", timeZone: "Europe/Berlin" }).deckRows;
  const ids = (field: "name" | "successPercent" | "reviewCount", direction: "asc" | "desc") => sortStatisticsDeckRows(rows, { field, direction }).map((row) => row.id);
  assert.deepEqual(ids("name", "desc"), ["root", "fresh", "mid", "leaf"]);
  assert.deepEqual(ids("reviewCount", "asc"), ["root", "fresh", "mid", "leaf"]);
  assert.deepEqual(ids("successPercent", "asc"), ["root", "mid", "leaf", "fresh"]);
  assert.deepEqual(ids("successPercent", "desc"), ["root", "mid", "leaf", "fresh"]);
});
