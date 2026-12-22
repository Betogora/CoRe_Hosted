import assert from "node:assert/strict";
import test from "node:test";
import { AiCardVariantContractError } from "./aiCardVariantContract.ts";
import { createBasicNote, createCoreDeck } from "./coreModel.ts";
import type { Card, Note } from "./coreTypes.ts";
import { createDailyReviewSessionIndex } from "./reviewService.ts";
import { createStudyVariantQueue } from "./studyVariants.ts";

const NOW = "2026-11-10T10:00:00.000Z";

function session(count: number) {
  const notes = new Map<string, Note>();
  const cards = Array.from({ length: count }, (_, index): Card => {
    const { note, cards: [card] } = createBasicNote("deck", `Frage ${index}`, `Antwort ${index}`);
    notes.set(note.id, note);
    return { ...card, id: `card-${index}`, study: { ...card.study, state: "review", reps: 5, stability: 60, difficulty: 5, lastRating: "good", lastReviewedAt: "2026-11-01T10:00:00.000Z", dueAt: NOW, extra: { ...card.study.extra, stabilityFast: 60, variantStage: 0 } } };
  });
  const deck = createCoreDeck({ id: "deck", name: "Biologie", deckSettings: { coreMode: "on" }, cards });
  return { deck, cards: deck.cards, notes, index: createDailyReviewSessionIndex(deck) };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("fehlgeschlagene Anfragen zählen nicht zur Grenze von 200 Varianten je Sitzung", async () => {
  const { deck, cards, notes, index } = session(260);
  const asked: string[] = [];
  const queue = createStudyVariantQueue(async (card) => {
    asked.push(card.id);
    if (Number(card.id.slice(5)) % 5 === 0) throw new Error("abgelehnt");
    return card;
  });
  queue.prepare(index, [], null, notes, NOW, 0, "UTC");
  for (const card of cards) queue.answered(deck, card);
  await settle();
  assert.equal(asked.length, 250, "200 erstellte und 50 fehlgeschlagene");
  assert.equal(new Set(asked).size, asked.length, "keine Karte wird in der Sitzung zweimal angefragt");
});

test("nach fünf Fehlern in Folge pausiert die Anfrage fünf Minuten", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(NOW) });
  const { deck, cards, notes, index } = session(12);
  let asked = 0;
  const queue = createStudyVariantQueue(async () => { asked++; throw new Error("nicht erreichbar"); });
  queue.prepare(index, [], null, notes, NOW, 0, "UTC");
  for (const card of cards.slice(0, 10)) queue.answered(deck, card);
  await settle();
  const beforePause = asked;
  assert.ok(beforePause <= 6, "höchstens die fünf Fehler und die parallele Anfrage");
  queue.answered(deck, cards[10]);
  assert.equal(asked, beforePause);
  context.mock.timers.setTime(Date.parse(NOW) + 5 * 60_000);
  queue.answered(deck, cards[11]);
  await settle();
  assert.ok(asked > beforePause);
});

test("Karten, die sich nicht umformulieren lassen, halten die übrigen nicht auf", async () => {
  const { deck, cards, notes, index } = session(12);
  let asked = 0;
  const queue = createStudyVariantQueue(async () => { asked++; throw new AiCardVariantContractError("not_rephrasable", "Diese Karte lässt sich nicht umformulieren."); });
  queue.prepare(index, [], null, notes, NOW, 0, "UTC");
  for (const card of cards) queue.answered(deck, card);
  await settle();
  assert.equal(asked, 12);
});
