import assert from "node:assert/strict";
import test from "node:test";
import { addCardVariant, createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import type { Card, CardStudyState } from "#core/coreTypes.ts";
import { loadVariantStockGaps, loadVariantSupply, VARIANT_STOCK_SIZE } from "./variantSupply.ts";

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

async function stockGaps(bodies: ReturnType<typeof body>[], signal = new AbortController().signal, allDue = false) {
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
    signal, allDue, decks: [createCoreDeck({ id: "a", name: "A", deckSettings: { coreMode: "on" } })], deckId: "a", now: NOW, timeZone: "UTC",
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
