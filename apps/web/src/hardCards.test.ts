import assert from "node:assert/strict";
import test from "node:test";
import { matchesCardSearch, parseCardSearchQuery } from "#core/cardSearchQuery.ts";
import { HARD_CARDS_QUERY, listHardCards } from "./hardCards.ts";

type Entry = Parameters<typeof matchesCardSearch>[0];
const card = (overrides: Partial<Entry> = {}): Entry => ({
  noteId: "note", normalizedSearchText: "", ankiFlag: 0, tagKeys: [], leeched: false, marked: false, reviewable: true,
  scheduleState: "review", maturityBand: "young", dueAt: "2026-11-09T08:00:00.000Z", hasActiveVariants: false, deckId: "deck",
  lapses: 3, intervalDays: 4, durabilityDays: 5, reps: 9, difficulty: 7, lastReviewedAt: "2026-11-01T08:00:00.000Z", ...overrides,
} as Entry);
const today = { todayStart: Date.parse("2026-11-05T04:00:00.000Z") };
const hard = (entry: Entry) => matchesCardSearch(entry, parseCardSearchQuery(HARD_CARDS_QUERY, today));

test("schwierig sind mindestens dreimal vergessene Karten, die noch nicht sicher sitzen", () => {
  assert.equal(hard(card()), true);
  assert.equal(hard(card({ lapses: 2 })), false);
  assert.equal(hard(card({ durabilityDays: 40 })), false, "hält schon lange");
  assert.equal(hard(card({ intervalDays: 40, durabilityDays: 5 })), false, "langer Abstand");
  assert.equal(hard(card({ reviewable: false })), false, "ausgesetzt");
});

test("importierte Karten ohne Haltbarkeit zählen mit, reife nicht", () => {
  assert.equal(hard(card({ durabilityDays: null })), true);
  assert.equal(hard(card({ durabilityDays: null, intervalDays: 90 })), false);
});

test("heute beantwortete Karten warten bis morgen", () => {
  assert.equal(hard(card({ lastGoodAt: "2026-11-05T09:00:00.000Z", lastReviewedAt: "2026-11-05T09:00:00.000Z" } as Partial<Entry>)), false);
});

test("die früheste Fälligkeit kommt zuerst", async () => {
  const asked: unknown[] = [];
  const hydration = { listCardIds: async (request: unknown) => { asked.push(request); return ["a", "b"]; } };
  const found = await listHardCards(hydration as unknown as Parameters<typeof listHardCards>[0], [], { now: "2026-11-05T09:00:00.000Z", timeZone: "Europe/Berlin", dayStartHour: 4 });
  assert.deepEqual(found, ["a", "b"]);
  assert.deepEqual((asked[0] as { sort: unknown }).sort, { field: "nextStudyDate", direction: "asc" });
});
