import assert from "node:assert/strict";
import test from "node:test";
import { AiCardVariantContractError } from "#core/aiCardVariantContract.ts";
import { createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import type { Card, Note } from "#core/coreTypes.ts";
import { createDailyReviewSessionIndex } from "#core/reviewService.ts";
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
    return { card, created: true };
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
  assert.ok(beforePause <= 8, "höchstens die fünf Fehler und die drei parallelen Anfragen");
  queue.answered(deck, cards[10]);
  assert.equal(asked, beforePause);
  context.mock.timers.setTime(Date.parse(NOW) + 5 * 60_000);
  queue.answered(deck, cards[11]);
  await settle();
  assert.ok(asked > beforePause);
});

test("ein leeres Kontingent pausiert sofort", async () => {
  const { deck, cards, notes, index } = session(12);
  let asked = 0;
  const queue = createStudyVariantQueue(async () => { asked++; throw new AiCardVariantContractError("quota_exhausted", "aufgebraucht"); });
  queue.prepare(index, [], null, notes, NOW, 0, "UTC");
  for (const card of cards.slice(0, 10)) queue.answered(deck, card);
  await settle();
  assert.equal(asked, 4, "nur die parallel gestarteten Anfragen");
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

test("anderswo erstellte Varianten zählen nicht zur Grenze der Sitzung", async () => {
  const { deck, cards, notes, index } = session(210);
  let asked = 0;
  const queue = createStudyVariantQueue(async (card) => { asked++; return { card, created: false }; });
  queue.prepare(index, [], null, notes, NOW, 0, "UTC");
  for (const card of cards) queue.answered(deck, card);
  await settle();
  assert.equal(asked, 210);
});

test("wer schneller klickt, als die KI antwortet, holt den Vorlauf nicht ein: kommende Karten gehen vor beantworteten, die gezeigte kommt zuletzt", async () => {
  const { deck, cards, notes, index } = session(12);
  const asked: string[] = [];
  const answers: Array<() => void> = [];
  const queue = createStudyVariantQueue((card) => {
    asked.push(card.id);
    return new Promise((resolve) => answers.push(() => resolve({ card, created: true })));
  });
  const keys = cards.map((card) => `deck:${card.id}`);
  queue.prepare(index, keys, keys[0], notes, NOW, 0, "UTC");
  assert.deepEqual(asked, ["card-1", "card-2", "card-3", "card-4"]);
  queue.answered(deck, cards[0]);
  queue.prepare(index, keys.slice(1), keys[1], notes, NOW, 0, "UTC");
  for (let round = 0; round < 12; round++) {
    for (const answer of answers.splice(0)) answer();
    await settle();
  }
  assert.deepEqual(asked.slice(4), ["card-5", "card-6", "card-7", "card-8", "card-9", "card-10", "card-11", "card-0"]);
});

test("der Vorrat stellt neue Karten vor die wartenden, bringt ihre Notizen mit und meldet, warum eine Variante fehlt", async () => {
  const { deck, cards, notes } = session(8);
  const asked: string[] = [];
  const answers: Array<(error?: Error) => void> = [];
  const queue = createStudyVariantQueue((card) => {
    asked.push(card.id);
    return new Promise((resolve, reject) => answers.push((error) => error ? reject(error) : resolve({ card, created: true })));
  });
  const entry = (card: Card) => ({ card, deck, note: notes.get(card.noteId)! });
  queue.refill(cards.slice(0, 6).map(entry));
  queue.refill(cards.slice(6).map(entry));
  assert.equal(queue.stateOf("card-0"), "running");
  assert.equal(queue.stateOf("card-6"), "waiting");
  answers[0](new AiCardVariantContractError("unchanged_front", "Nicht umformuliert."));
  for (const answer of answers.slice(1, 3)) answer();
  await settle();
  queue.close();
  answers[3]();
  await settle();
  assert.deepEqual(asked, ["card-0", "card-1", "card-2", "card-3", "card-6", "card-7", "card-4"]);
  assert.equal(queue.stateOf("card-0"), "unchanged_front");
});

test("der Vorrat fragt nach einem Netzausfall dieselben Karten erneut, abgelehnte nicht, und kennt keine Sitzungsgrenze", async () => {
  const { deck, cards, notes } = session(230);
  const asked: string[] = [];
  let online = false;
  const queue = createStudyVariantQueue(async (card) => {
    asked.push(card.id);
    if (card.id === "card-1") throw new AiCardVariantContractError("not_rephrasable", "Nicht umformulierbar.");
    if (!online) throw new Error("nicht erreichbar");
    return { card, created: true };
  }, Infinity);
  const entries = cards.map((card) => ({ card, deck, note: notes.get(card.noteId)! }));
  queue.refill(entries.slice(0, 3));
  await settle();
  online = true;
  queue.refill(entries);
  await settle();
  assert.deepEqual(asked.slice(0, 5), ["card-0", "card-1", "card-2", "card-0", "card-2"]);
  assert.equal(asked.length, 232);
});

test("eine Variante, die erst zur schon gezeigten Karte eintrifft, meldet die Diagnose als verspätet", async () => {
  const { cards, notes, index } = session(1);
  const queue = createStudyVariantQueue(async (card) => ({ card, created: true }));
  queue.prepare(index, ["deck:card-0"], "deck:card-0", notes, NOW, 0, "UTC");
  await settle();
  assert.equal(queue.stateOf(cards[0].id), "arrived-late");
});

test("der Vorrat meldet jede erledigte Karte und sein Ende, auch wenn ein Ausfall ihn pausiert oder nichts zu tun ist", async () => {
  const { deck, cards, notes } = session(12);
  const entries = cards.map((card) => ({ card, deck, note: notes.get(card.noteId)! }));
  const run = async (generate: Parameters<typeof createStudyVariantQueue>[0], refilled = entries) => {
    const settled: boolean[] = [];
    let idle = 0;
    createStudyVariantQueue(generate, Infinity, { settled: (_id, ready) => settled.push(ready), idle: () => { idle += 1; } }).refill(refilled);
    await settle();
    return { settled, idle };
  };
  assert.deepEqual(await run(async (card) => ({ card, created: true })), { settled: Array(12).fill(true), idle: 1 });
  const failing = await run(async () => { throw new Error("nicht erreichbar"); });
  assert.ok(failing.settled.length < 12 && !failing.settled.includes(true));
  assert.equal(failing.idle, 1, "die Pause beendet das Warten");
  assert.deepEqual(await run(async (card) => ({ card, created: true }), []), { settled: [], idle: 1 });

  const settled: string[] = [];
  const queue = createStudyVariantQueue(async (card) => {
    if (card.id === "card-0") throw new AiCardVariantContractError("not_rephrasable", "Diese Karte lässt sich nicht umformulieren.");
    return { card, created: true };
  }, Infinity, { settled: (id) => settled.push(id), idle: () => {} });
  queue.refill(entries.slice(0, 1));
  await settle();
  queue.refill(entries.slice(0, 2));
  await settle();
  assert.deepEqual(settled, ["card-0", "card-0", "card-1"], "eine schon abgelehnte Karte hält niemanden auf");
  queue.refill(entries.slice(2, 3));
  queue.close();
  await settle();
  assert.equal(settled.length, 3, "eine abgelöste Warteschlange meldet nichts mehr");
});
