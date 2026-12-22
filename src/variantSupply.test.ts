import assert from "node:assert/strict";
import test from "node:test";
import { addCardVariant, createBasicNote, createCoreDeck } from "./coreModel.ts";
import type { Card, CardStudyState } from "./coreTypes.ts";
import { loadVariantSupply } from "./variantSupply.ts";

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
