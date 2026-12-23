import assert from "node:assert/strict";
import test from "node:test";
import { overviewScheduleBuckets } from "./replicaStudyOverview.ts";
import type { AccountStudyOverview } from "#core/workspaceReplica.ts";

type OverviewCard = NonNullable<Parameters<NonNullable<ReturnType<typeof overviewScheduleBuckets>>>[0]>;

const REFERENCE_AT = "2026-03-10T12:00:00.000Z";
const overview: AccountStudyOverview = {
  contextKey: "Europe/Berlin:4",
  dayKey: "2026-03-10",
  introducedTodayByDeck: {},
  reviewedTodayByDeck: {},
  availableNewByDeck: {},
  availableLearningByDeck: {},
  dueByDeck: {},
  forecastByDay: {},
  generatedAt: REFERENCE_AT,
};
const card = (values: Partial<OverviewCard>): OverviewCard => ({
  deckId: "deck", deletedAt: null, reviewable: true, dueAt: REFERENCE_AT, scheduleState: "new", ...values,
});

test("Übersichtsfächer folgen dem Lerntag des Bezugszeitpunkts", () => {
  const bucketOf = overviewScheduleBuckets(overview, REFERENCE_AT)!;
  assert.deepEqual(bucketOf(card({})), { counts: "availableNewByDeck", key: "deck" });
  assert.deepEqual(bucketOf(card({ scheduleState: "relearning" })), { counts: "availableLearningByDeck", key: "deck" });
  // The learning day of 10 March ends at 04:00 Berlin time (03:00 UTC) on 11 March.
  assert.deepEqual(bucketOf(card({ scheduleState: "review", dueAt: "2026-03-11T02:59:00.000Z" })), { counts: "dueByDeck", key: "deck" });
  assert.deepEqual(bucketOf(card({ scheduleState: "review", dueAt: "2026-03-11T03:00:00.000Z" })), { counts: "forecastByDay", key: "2026-03-11" });
  assert.equal(bucketOf(card({ scheduleState: "review", dueAt: "2027-03-12T12:00:00.000Z" })), null);
  assert.equal(bucketOf(card({ reviewable: false })), null);
  assert.equal(bucketOf(card({ deletedAt: REFERENCE_AT })), null);
  assert.equal(bucketOf(null), null);
});

test("eine Übersicht eines anderen Lerntags nimmt keine Karten auf", () => {
  assert.equal(overviewScheduleBuckets(overview, "2026-03-11T12:00:00.000Z"), null);
  assert.equal(overviewScheduleBuckets({ ...overview, contextKey: "kaputt" }, REFERENCE_AT), null);
});
