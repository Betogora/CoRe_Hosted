import assert from "node:assert/strict";
import test from "node:test";
import { addCardVariant, createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import type { Card, CardStudyState } from "#core/coreTypes.ts";
import { loadVariantBaseGaps, loadVariantStockGaps, loadVariantSupply, VARIANT_BASE_SIZE, VARIANT_STOCK_SIZE } from "./variantSupply.ts";

const NOW = "2026-11-10T10:00:00.000Z";

function body(id: string, { deckId = "a", study = {}, variant = false }: { deckId?: string; study?: Partial<CardStudyState>; variant?: boolean } = {}) {
  const { note, cards } = createBasicNote(deckId, `Frage ${id}`, `Antwort ${id}`);
  const card: Card = { ...cards[0], id, study: { ...cards[0].study, state: "review", reps: 5, stability: 40, difficulty: 5, lastRating: "good", lastReviewedAt: "2026-11-01T10:00:00.000Z", dueAt: NOW, extra: { ...cards[0].study.extra, stabilityFast: 40, variantStage: 0 }, ...study } };
  return { note, card: variant ? addCardVariant(card, { front: `Neu ${id}`, back: `Antwort ${id}` }) : card };
}

async function supply(bodies: ReturnType<typeof body>[], decks = [createCoreDeck({ id: "a", name: "A", deckSettings: { coreMode: "on" } })]) {
  const requests: Array<{ deckIds: readonly string[]; query: string }> = [];
  const byId = new Map(bodies.map((entry) => [entry.card.id, entry]));
  const result = await loadVariantSupply({
    source: {
      listCardIds: async (request) => { requests.push(request); return [...byId.keys()]; },
      listLocalCardIds: async (ids) => ids.filter((id) => id.startsWith("lokal")),
      openCards: async (ids) => ids.map((id) => byId.get(id) ?? null),
    },
    decks, deckId: "a", now: NOW, timeZone: "UTC",
  });
  return { result, requests };
}

test("der Vorrat trennt bereite von fehlenden Varianten und zählt nur Karten, die jetzt eine abfragen würden", async () => {
  const { result, requests } = await supply([
    body("bereit", { variant: true }),
    body("fehlt"),
    body("zu-wenig-haltbar", { study: { stability: 3, extra: { ...body("x").card.study.extra, stabilityFast: 3 } } }),
    body("gerade-beantwortet", { variant: true, study: { lastReviewedAt: "2026-11-09T10:00:00.000Z" } }),
    body("zeitpunkt-unbekannt", { study: { lastReviewedAt: null } }),
    body("vergessen", { study: { lastRating: "again" } }),
  ]);
  assert.deepEqual(result, { ready: ["bereit"], missing: ["fehlt", "zeitpunkt-unbekannt"], partial: false });
  assert.match(requests[0].query, /is:due/);
  assert.match(requests[0].query, /-prop:s</, "verneint, damit Importkarten mit unbekannter Haltbarkeit bleiben");
});

test("offline zählen nur die Karten auf diesem Gerät", async () => {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
  try {
    const { result } = await supply([body("lokal", { variant: true }), body("nur-in-der-cloud", { variant: true })]);
    assert.deepEqual(result, { ready: ["lokal"], missing: [], partial: true });
  } finally {
    if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    else Reflect.deleteProperty(globalThis, "navigator");
  }
});

test("nur Stapel mit eingeschaltetem CoRe zählen; ohne einen wird nichts geladen", async () => {
  const deck = (id: string, coreMode: "on" | "off", parentDeckId?: string) => createCoreDeck({ id, name: id, parentDeckId, deckSettings: { coreMode } });
  const mixed = await supply([], [deck("a", "off"), deck("b", "on", "a"), deck("c", "off", "a")]);
  assert.deepEqual(mixed.requests.map((request) => request.deckIds), [["b"]]);
  assert.deepEqual((await supply([body("x")], [deck("a", "off")])).requests, []);
});

test("sind die 500 ältesten Karten versorgt, fällt eine fehlende dahinter trotzdem auf", async () => {
  const covered = Array.from({ length: 500 }, (_, index) => body(`bereit-${index}`, { variant: true }));
  const { result, requests } = await supply([...covered, body("fehlt")]);
  assert.deepEqual([result.ready.length, result.missing, result.partial], [500, ["fehlt"], true]);
  assert.match(requests[1].query, /-has:variant/);
});

const later = (days: number) => new Date(Date.parse(NOW) + days * 86_400_000).toISOString();

async function stockGaps(bodies: ReturnType<typeof body>[], signal = new AbortController().signal, allDue = false, reviewCardSortOrder: "most-overdue" | "lowest-retrievability" = "most-overdue") {
  const byId = new Map(bodies.map((entry) => [entry.card.id, entry]));
  const pages: number[] = [];
  const gaps = await loadVariantStockGaps({
    source: {
      queryCardPage: async ({ page, pageSize, query }) => {
        assert.equal(/is:due/.test(query), allDue);
        pages.push(page);
        return { items: [...byId.keys()].slice(page * pageSize, (page + 1) * pageSize).map((id) => ({ id })), hasMore: (page + 1) * pageSize < byId.size };
      },
      openCards: async (ids) => ids.map((id) => byId.get(id) ?? null),
    },
    signal, allDue, decks: [createCoreDeck({ id: "a", name: "A", deckSettings: { coreMode: "on", reviewCardSortOrder } })], deckId: "a", now: NOW, timeZone: "UTC",
  });
  return { ids: gaps.map((gap) => gap.card.id), pages };
}

test("der Stapelvorrat umfasst die nächsten Karten, auch die erst später fälligen, und zählt vorhandene Varianten mit", async () => {
  const { ids } = await stockGaps([
    body("bereit", { variant: true }),
    body("heute"),
    body("später", { study: { lastReviewedAt: "2026-11-09T10:00:00.000Z", dueAt: later(20) } }),
    body("zu-früh", { study: { lastReviewedAt: "2026-11-09T10:00:00.000Z" } }),
  ]);
  assert.deepEqual(ids, ["heute", "später"]);
  const many = Array.from({ length: 40 }, (_, index) => body(`karte-${index}`, { variant: index < 5 }));
  assert.deepEqual((await stockGaps(many)).ids, many.slice(5, VARIANT_STOCK_SIZE).map((entry) => entry.card.id));
});

test("die Vorratssuche endet nach 100 geprüften Karten und nach einem Abbruch", async () => {
  const unripe = Array.from({ length: 400 }, (_, index) => body(`karte-${index}`, { study: { lastRating: "again" } }));
  assert.deepEqual(await stockGaps(unripe), { ids: [], pages: [0, 1, 2, 3] });
  assert.deepEqual(await stockGaps(unripe, AbortSignal.abort()), { ids: [], pages: [] });
});

test("auf Wunsch umfasst der Vorrat alle fälligen Karten statt der nächsten 15", async () => {
  const due = Array.from({ length: 700 }, (_, index) => body(`karte-${index}`));
  assert.equal((await stockGaps(due, undefined, true)).ids.length, 700);
});

async function baseGaps(bodies: ReturnType<typeof body>[], decks: ReturnType<typeof createCoreDeck>[], signal = new AbortController().signal) {
  const byId = new Map(bodies.map((entry) => [entry.card.id, entry]));
  const byDate = [...bodies].sort((left, right) => left.card.study.dueAt.localeCompare(right.card.study.dueAt));
  const queries = new Set<string>();
  const gaps = await loadVariantBaseGaps({
    source: {
      queryCardPage: async ({ deckIds, page, pageSize, query }) => {
        queries.add(query);
        const inScope = byDate.filter(({ card }) => deckIds.includes(card.deckId));
        return { items: inScope.slice(page * pageSize, (page + 1) * pageSize).map(({ card }) => ({ id: card.id })), hasMore: (page + 1) * pageSize < inScope.length };
      },
      openCards: async (ids) => ids.map((id) => byId.get(id) ?? null),
    },
    signal, decks, now: NOW, timeZone: "UTC",
  });
  return { ids: gaps.map((gap) => gap.card.id), queries: [...queries] };
}

test("jeder Unterstapel erhält seine ersten Karten, reihum und auch unter einem Elternstapel ohne CoRe; damit ist auch der Elternstapel versorgt", async () => {
  const deck = (id: string, parentDeckId?: string, coreMode: "on" | "off" = "on", variantThresholdDays = 7) => createCoreDeck({ id, name: id, parentDeckId, deckSettings: { coreMode, variantThresholdDays } });
  const decks = [deck("a", undefined, "off"), deck("b", "a"), deck("c", "a", "on", 21), deck("ohne-core", "a", "off")];
  const cards = (deckId: string, count: number, firstDay: number) => Array.from({ length: count }, (_, index) => body(`${deckId}${index}`, { deckId, study: { dueAt: later(firstDay + index / 100) } }));
  const { ids, queries } = await baseGaps([...cards("b", 20, -9), ...cards("c", 3, -1), ...cards("ohne-core", 5, -20)], decks);
  assert.deepEqual(ids, ["b0", "c0", "b1", "c1", "b2", "c2", "b3", "b4"]);
  assert.equal(ids.filter((id) => id.startsWith("b")).length, VARIANT_BASE_SIZE);
  assert.equal(queries.length, 1, "der Katalog wird für alle Stapel nur einmal durchsucht");
  assert.match(queries[0], /prop:due<=1 -prop:s<7/);
  assert.deepEqual((await baseGaps(cards("b", 5, 0), decks, AbortSignal.abort())).ids, []);
});

test("nach Abrufwahrscheinlichkeit zählen die ersten Karten der Sitzung jedes Stapels, auch die des ganzen Baums", async () => {
  const deck = (id: string, parentDeckId?: string) => createCoreDeck({ id, name: id, parentDeckId, deckSettings: { coreMode: "on", reviewCardSortOrder: "lowest-retrievability" } });
  // The later a card is due here, the longer ago its last answer and the lower its recall.
  const cards = (deckId: string, daysAgo: number) => Array.from({ length: 12 }, (_, index) => body(`${deckId}${index}`, { deckId, study: { dueAt: later(-1 + index / 1000), lastReviewedAt: later(-daysAgo - index * 3) } }));
  const { ids } = await baseGaps([...cards("b", 100), ...cards("c", 20), body("morgen", { deckId: "c", study: { dueAt: later(1), lastReviewedAt: later(-300) } })], [deck("a"), deck("b", "a"), deck("c", "a")]);
  assert.deepEqual(new Set(ids), new Set(["b11", "b10", "b9", "b8", "b7", "c11", "c10", "c9", "c8", "c7"]));
  assert.deepEqual((await stockGaps(cards("a", 20), undefined, false, "lowest-retrievability")).ids.slice(0, 3), ["a11", "a10", "a9"]);
});
