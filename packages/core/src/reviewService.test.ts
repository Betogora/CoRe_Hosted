import assert from "node:assert/strict";
import test from "node:test";
import { addCardVariant, cardStudyFromReviewState, createBasicNote, createCoreDeck, createReviewState, setCardSuspended } from "./coreModel.ts";
import { getSimulatedNow } from "./simulationClock.ts";
import { advanceDailyReviewSession, answerVariant, classifyDailyReviewProgress, createDailyReviewQueue, createDailyReviewSessionState, getNextDailyReviewSessionItem, moveDailyReviewProgress, reconcileDailyReviewSessionState, removeDailyReviewSessionItem } from "./reviewService.ts";
import type { Card, Deck, ReviewSchedulerState } from "./coreTypes.ts";

function basicCard(front = "Q", back = "A"): Card {
  return createBasicNote("deck", front, back).cards[0];
}

function cardInPhase(id: string, state: ReviewSchedulerState, dueAt: string): Card {
  return {
    ...basicCard(id),
    id,
    study: cardStudyFromReviewState(createReviewState({ state, dueAt, reps: state === "new" ? 0 : 2 })),
  };
}

test("dueAt sperrt Karten aller Lernphasen bis zum gewählten Lerntag", () => {
  const future = "2026-08-22T04:00:00.000Z";
  const cards = (["new", "learning", "relearning", "review"] as ReviewSchedulerState[]).map((phase) => cardInPhase(phase, phase, future));
  const deck = createCoreDeck({ id: "deck", cards });
  const before = createDailyReviewQueue(deck, { now: "2026-08-21T08:00:00.000Z", dayStartHour: 6, timeZone: "Europe/Berlin" });
  const onDay = createDailyReviewQueue(deck, { now: "2026-08-22T08:00:00.000Z", dayStartHour: 6, timeZone: "Europe/Berlin" });
  assert.equal(before.total, 0);
  assert.equal(onDay.total, 4);
});

test("ausgesetzte Karten erscheinen nicht in der Tagesqueue und lassen sich nicht bewerten", () => {
  const suspended = setCardSuspended(cardInPhase("suspended", "review", "2026-08-21T07:00:00.000Z"), true, "2026-08-21T07:30:00.000Z");
  const deck = createCoreDeck({ id: "deck", cards: [suspended, cardInPhase("active", "review", "2026-08-21T07:00:00.000Z")] });
  const queue = createDailyReviewQueue(deck, { now: "2026-08-21T08:00:00.000Z", timeZone: "UTC" });
  assert.deepEqual(queue.items.map((item) => item.cardId), ["active"]);
  assert.throws(() => answerVariant(deck, "suspended", null, "good", { now: "2026-08-21T08:00:00.000Z" }), /ausgesetzt/);
});

test("eine Tagesqueue vereinigt neue, offene und fällige Karten in der gewählten Reihenfolge", () => {
  const cards = [
    cardInPhase("new", "new", "2026-08-21T07:00:00.000Z"),
    cardInPhase("learning", "learning", "2026-08-21T07:05:00.000Z"),
    cardInPhase("review", "review", "2026-08-21T07:10:00.000Z"),
  ];
  const options = { now: "2026-08-21T08:00:00.000Z", timeZone: "UTC" };
  const reviewsFirst = createDailyReviewQueue(createCoreDeck({
    id: "deck",
    cards,
    deckSettings: { newReviewOrder: "reviews-first" },
  }), options);
  const newFirst = createDailyReviewQueue(createCoreDeck({
    id: "deck",
    cards,
    deckSettings: { newReviewOrder: "new-first" },
  }), options);

  assert.deepEqual(reviewsFirst.items.map((item) => item.cardId), ["learning", "review", "new"]);
  assert.deepEqual(newFirst.items.map((item) => item.cardId), ["new", "learning", "review"]);
  assert.equal(reviewsFirst.total, 3);
  assert.deepEqual(reviewsFirst.dailyProgress, {
    completedTodayCount: 0,
    newCount: 1,
    inProgressCount: 1,
    dueCount: 1,
    total: 3,
  });
});

test("eine normale Bewertung aktualisiert nur den Karten-Lernstatus", () => {
  const card = basicCard();
  const result = answerVariant(createCoreDeck({ id: "deck", cards: [card] }), card.id, null, "good", { now: "2026-08-20T08:00:00.000Z" });
  assert.equal(result.updatedCard.study.reps, 1);
  assert.equal(result.updatedCard.studyRevision, card.studyRevision + 1);
  assert.equal(result.updatedCard.revision, card.revision);
  assert.equal(result.event.cardId, card.id);
  assert.equal(result.event.deckId, "deck");
  assert.equal(result.event.variantId, null);
  assert.equal(result.variant, null);
  assert.deepEqual(result.deck.reviewEvents, [result.event]);
  assert.deepEqual(result.event.schedulerBefore, {
    card: {
      state: "new",
      dueAt: card.study.dueAt,
      intervalDays: 0,
      intervalMinutes: null,
      stability: 0,
      difficulty: 5,
      reps: 0,
      lapses: 0,
      learningStepIndex: 0,
      lastReviewedAt: null,
    },
  });
  const after = (result.event.schedulerAfter as { card: Record<string, unknown> }).card;
  assert.equal(after.state, result.updatedCard.study.state);
  assert.equal(after.dueAt, result.updatedCard.study.dueAt);
  assert.equal(after.reps, 1);

  const withVariant = addCardVariant(card, { front: "Q2", back: "A2" });
  const variantId = withVariant.variants[0].id;
  const variantResult = answerVariant(createCoreDeck({ id: "deck", cards: [withVariant] }), card.id, variantId, "good", { now: "2026-08-20T08:00:00.000Z", responseTimeMs: 1200 });
  assert.equal(variantResult.updatedCard.study.reps, result.updatedCard.study.reps);
  assert.equal(variantResult.updatedCard.study.dueAt, result.updatedCard.study.dueAt);
  assert.equal(variantResult.event.variantId, variantId);
  assert.equal(variantResult.variant?.id, variantId);
  assert.equal(variantResult.variant?.performance.attempts, 1);
  assert.equal(variantResult.variant?.performance.averageResponseTimeMs, 1200);
  assert.equal("study" in variantResult.updatedCard.variants[0], false);
});

test("Bewertungen unbekannter Karten oder Varianten werden abgewiesen", () => {
  const card = basicCard();
  const deck = createCoreDeck({ id: "deck", cards: [card] });
  assert.throws(() => answerVariant(deck, "missing", null, "good"), /Karte nicht gefunden/);
  assert.throws(() => answerVariant(deck, card.id, "missing-variant", "good"), /Variante nicht gefunden/);
});

test("Tagesfortschritt verschiebt Karten zwischen offenem und erledigtem Anteil ohne Doppelzählung", () => {
  const initial = { completedTodayCount: 0, newCount: 1, inProgressCount: 5, dueCount: 1, total: 7 };
  const completedNew = moveDailyReviewProgress(initial, "new", "completed");
  const relearningDue = moveDailyReviewProgress(completedNew, "due", "in-progress");
  const completedDue = moveDailyReviewProgress(relearningDue, "in-progress", "completed");

  assert.deepEqual(completedNew, { completedTodayCount: 1, newCount: 0, inProgressCount: 5, dueCount: 1, total: 7 });
  assert.deepEqual(relearningDue, { completedTodayCount: 1, newCount: 0, inProgressCount: 6, dueCount: 0, total: 7 });
  assert.deepEqual(completedDue, { completedTodayCount: 2, newCount: 0, inProgressCount: 5, dueCount: 0, total: 7 });
});

test("Fortschrittsklassifizierung erhält Same-Day-Schritte offen und schließt Folgetagsschritte ab", () => {
  const now = "2026-08-21T08:00:00.000Z";
  const options = { timeZone: "UTC" };
  assert.equal(classifyDailyReviewProgress({ state: "new", reps: 0, dueAt: now }, false, now, options), "new");
  assert.equal(classifyDailyReviewProgress({ state: "review", reps: 2, dueAt: now }, false, now, options), "due");
  assert.equal(classifyDailyReviewProgress({ state: "learning", reps: 1, dueAt: "2026-08-21T08:20:00.000Z" }, true, now, options), "in-progress");
  assert.equal(classifyDailyReviewProgress({ state: "learning", reps: 1, dueAt: "2026-08-22T08:20:00.000Z" }, true, now, options), "completed");
  assert.equal(classifyDailyReviewProgress({ state: "review", reps: 2, dueAt: "2026-08-22T08:20:00.000Z" }, true, now, options), "completed");
});

const BURY_ALL = { buryNewSiblings: true, buryReviewSiblings: true, buryInterdayLearningSiblings: true };
const NOW = "2026-08-21T12:00:00.000Z";

function sibling(id: string, noteId: string, state: ReviewSchedulerState, { dueAt = "2026-08-21T07:00:00.000Z", lastReviewedAt = null as string | null } = {}): Card {
  return {
    ...basicCard(id),
    id,
    noteId,
    createdAt: `2026-08-01T00:00:${id.length.toString().padStart(2, "0")}.000Z`,
    study: cardStudyFromReviewState(createReviewState({ state, dueAt, reps: state === "new" ? 0 : 2, lastReviewedAt })),
  };
}

function queueIds(cards: Card[], deckSettings: Record<string, unknown> = {}, options: Parameters<typeof createDailyReviewQueue>[1] = {}) {
  const queue = createDailyReviewQueue(createCoreDeck({ id: "deck", cards, deckSettings }), { now: NOW, timeZone: "UTC", ...options });
  return { ids: queue.items.map((item) => item.cardId), buried: queue.buriedKeys, queue };
}

const siblingSet = () => [
  sibling("n-review", "note-n", "review"),
  sibling("n-new", "note-n", "new"),
  sibling("m-learning", "note-m", "learning", { dueAt: "2026-08-21T11:50:00.000Z", lastReviewedAt: "2026-08-21T11:40:00.000Z" }),
  sibling("m-review", "note-m", "review", { dueAt: "2026-08-21T06:00:00.000Z" }),
  sibling("p-new", "note-p", "new"),
];

test("ausgeschaltetes Begraben lässt die Tagesqueue unverändert", () => {
  const cards = siblingSet();
  const standard = queueIds(cards);
  const off = queueIds(cards, { buryNewSiblings: false, buryReviewSiblings: false, buryInterdayLearningSiblings: false });
  assert.deepEqual(off.ids, standard.ids);
  assert.deepEqual(off.queue.dailyProgress, standard.queue.dailyProgress);
  assert.deepEqual(standard.ids, ["m-learning", "m-review", "n-review", "n-new", "p-new"]);
  assert.deepEqual(standard.buried, []);
});

test("Begraben bevorzugt wie Anki Lernschritte, dann fällige und zuletzt neue Geschwister", () => {
  const all = queueIds(siblingSet(), { ...BURY_ALL, newReviewOrder: "new-first" });
  assert.deepEqual(all.ids, ["p-new", "m-learning", "n-review"], "Auch bei neuen Karten zuerst gewinnt das fällige Geschwister.");
  assert.deepEqual(all.buried.sort(), ["deck:m-review", "deck:n-new"]);
  assert.equal(all.queue.dailyProgress.total, 3);
  assert.equal(all.queue.limitSummary.reached, false);

  const onlyNew = queueIds(siblingSet(), { buryNewSiblings: true });
  assert.deepEqual(onlyNew.ids, ["m-learning", "m-review", "n-review", "p-new"]);

  const interday = [sibling("i-learning", "note-i", "learning", { dueAt: "2026-08-21T06:00:00.000Z", lastReviewedAt: "2026-08-20T09:00:00.000Z" }), sibling("i-review", "note-i", "review")];
  assert.deepEqual(queueIds(interday, { buryReviewSiblings: true }).ids, ["i-learning"]);
  assert.deepEqual(queueIds(interday.reverse(), { buryInterdayLearningSiblings: true }).ids, ["i-learning", "i-review"], "Das tagesübergreifende Lerngeschwister wird zuerst gesehen und begräbt nur mit der Review-Option.");
});

test("heute beantwortete Geschwister begraben bis zur Tagesgrenze, auch im Zeitsimulator", () => {
  const answered = sibling("a-answered", "note-a", "new");
  const answer = answerVariant(createCoreDeck({ id: "deck", cards: [answered] }), "a-answered", null, "easy", { now: "2026-08-21T07:00:00.000Z", dayStartHour: 6, timeZone: "UTC" });
  const deck = createCoreDeck({ id: "deck", cards: [sibling("a-new", "note-a", "new"), sibling("b-new", "note-b", "new")], deckSettings: { buryNewSiblings: true }, reviewEvents: [answer.event] });
  const answeredToday = [{ cardId: "a-answered", noteId: "note-a", deckId: "deck" }];
  const ids = (now: string) => createDailyReviewQueue(deck, { now, dayStartHour: 6, timeZone: "UTC", answeredToday }).items.map((item) => item.cardId);
  assert.deepEqual(ids(NOW), ["b-new"]);
  assert.deepEqual(ids("2026-08-22T05:59:00.000Z"), ["b-new"], "Vor dem Tagesbeginn um 6 Uhr gilt noch der alte Lerntag.");
  assert.deepEqual(ids("2026-08-22T06:00:00.000Z"), ["a-new", "b-new"]);
  assert.deepEqual(ids(getSimulatedNow(NOW, 24 * 60)), ["a-new", "b-new"], "Ein simulierter Folgetag hebt das Begraben auf.");
  assert.equal(deck.cards.find((card) => card.id === "a-new")!.study.dueAt, "2026-08-21T07:00:00.000Z", "Lernstand und Fälligkeit bleiben unverändert.");

  const loaded = createCoreDeck({ id: "deck", cards: [answer.updatedCard, sibling("a-new", "note-a", "new")], deckSettings: { buryNewSiblings: true }, reviewEvents: [answer.event] });
  assert.deepEqual(createDailyReviewQueue(loaded, { now: NOW, dayStartHour: 6, timeZone: "UTC" }).items.map((item) => item.cardId), [], "Eine Antwort in der laufenden Sitzung begräbt das noch offene Geschwister.");
});

test("Begraben folgt den Optionen des zuerst gesehenen Geschwisters über Unterstapel hinweg", () => {
  const decks = (parentSettings: Record<string, unknown>, childSettings: Record<string, unknown>) => [
    createCoreDeck({ id: "parent", name: "Eltern", cards: [sibling("p-new", "note-s", "new")], deckSettings: parentSettings }),
    createCoreDeck({ id: "child", name: "Eltern::Kind", parentDeckId: "parent", cards: [sibling("c-review", "note-s", "review")], deckSettings: childSettings }),
  ];
  const ids = (input: Deck[], deckId: string, options = {}) => createDailyReviewQueue(input, { deckId, now: NOW, timeZone: "UTC", ...options }).items.map((item) => item.cardId);
  assert.deepEqual(ids(decks(BURY_ALL, {}), "parent"), ["c-review", "p-new"], "Das fällige Geschwister im Unterstapel begräbt nicht, weil sein Stapel es nicht vorsieht.");
  assert.deepEqual(ids(decks(BURY_ALL, BURY_ALL), "parent"), ["c-review"]);
  const answeredInParent = [{ cardId: "p-other", noteId: "note-s", deckId: "parent" }];
  assert.deepEqual(ids(decks({}, BURY_ALL), "child", { answeredToday: answeredInParent }), [], "Eine Antwort außerhalb des gelernten Stapels gilt mit dessen Optionen.");
  assert.deepEqual(ids(decks({}, {}), "child", { answeredToday: answeredInParent }), ["c-review"]);
});

test("begrabene Karten verbrauchen keine Tageslimits", () => {
  const cards = [sibling("n-new-1", "note-n", "new"), sibling("n-new-2", "note-n", "new"), sibling("p-new", "note-p", "new"), sibling("q-new", "note-q", "new")]
    .map((card, index) => ({ ...card, createdAt: `2026-08-01T00:00:0${index}.000Z` }));
  const buried = queueIds(cards, { buryNewSiblings: true, newCardsPerDay: 2 });
  assert.deepEqual(buried.ids, ["n-new-1", "p-new"]);
  assert.deepEqual(buried.queue.limitSummary, { hiddenDueCount: 0, hiddenNewCount: 1, reached: true });
  assert.equal(buried.queue.availableNewCards, 3);
  const plain = queueIds(cards, { newCardsPerDay: 2 });
  assert.deepEqual(plain.ids, ["n-new-1", "n-new-2"]);
  assert.equal(plain.queue.limitSummary.hiddenNewCount, 2);
});

function reviewCardWithLapses(id: string, lapses: number, leechedAt: string | null = null): Card {
  return {
    ...basicCard(id),
    id,
    study: cardStudyFromReviewState(createReviewState({ state: "review", dueAt: "2026-08-21T07:00:00.000Z", reps: 20, lapses, stability: 30, difficulty: 6, lastReviewedAt: "2026-07-21T07:00:00.000Z", leechedAt })),
  };
}

test("Lernbremse: an der Schwelle und bei jeder halben Schwelle, nie rückwirkend, nur bei einem Lapse", () => {
  const now = "2026-08-21T08:00:00.000Z";
  const answer = (lapses: number, rating: "again" | "good" = "again", leechedAt: string | null = null, leechThreshold?: number) => {
    const deck = createCoreDeck({ id: "deck", cards: [reviewCardWithLapses("card", lapses, leechedAt)] });
    return answerVariant(deck, "card", null, rating, { now, leechThreshold });
  };
  assert.equal(answer(6).leechTriggered, false);
  const atThreshold = answer(7);
  assert.deepEqual([atThreshold.leechTriggered, atThreshold.updatedCard.study.lapses, atThreshold.updatedCard.study.leechedAt, atThreshold.updatedCard.status], [true, 8, now, "active"]);
  assert.equal(answer(8).leechTriggered, false, "9 Lapses: zwischen den Auslösungen");
  assert.equal(answer(11).leechTriggered, true, "12 Lapses: halbe Schwelle nach 8");
  assert.equal(answer(11, "again", "2026-08-01T00:00:00.000Z").updatedCard.study.leechedAt, "2026-08-01T00:00:00.000Z", "der erste Zeitpunkt bleibt");
  assert.equal(answer(20, "good").leechTriggered, false, "ohne Lapse keine Auslösung, auch über der Schwelle");
  assert.equal(answer(20, "good", "2026-08-01T00:00:00.000Z").updatedCard.study.leechedAt, "2026-08-01T00:00:00.000Z", "eine gute Bewertung hebt die Lernbremse nicht auf");

  const ownThreshold = answer(3, "again", null, 4);
  assert.deepEqual([ownThreshold.leechTriggered, ownThreshold.updatedCard.status], [true, "active"], "die kontoweite Schwelle gilt, ausgesetzt wird nie");
});

test("zurückgestellte Karten warten bis zum nächsten Lerntag; das letzte manuelle Ereignis entscheidet", () => {
  const cards = [cardInPhase("buried", "review", "2026-08-21T07:00:00.000Z"), cardInPhase("lifted", "review", "2026-08-21T07:00:00.000Z"), cardInPhase("free", "new", "2026-08-21T07:00:00.000Z")];
  const manual = (id: string, cardId: string, kind: string, answeredAt: string) => ({
    id, userId: "user", deckId: "deck", cardId, variantId: null, rating: "manual" as const, answeredAt, responseTimeMs: null,
    schedulerBefore: null, schedulerAfter: null, flags: { kind }, createdAt: answeredAt,
  });
  const deck = { ...createCoreDeck({ id: "deck", cards }), reviewEvents: [
    manual("m1", "buried", "manual_bury", "2026-08-21T07:30:00.000Z"),
    manual("m2", "lifted", "manual_bury", "2026-08-21T07:30:00.000Z"),
    manual("m3", "lifted", "manual_unbury", "2026-08-21T07:40:00.000Z"),
  ] } as Deck;
  const today = createDailyReviewQueue(deck, { now: "2026-08-21T08:00:00.000Z", timeZone: "UTC" });
  assert.deepEqual(today.items.map((item) => item.cardId).sort(), ["free", "lifted"]);
  assert.deepEqual(today.buriedKeys, ["deck:buried"]);
  assert.equal(today.dailyProgress.completedTodayCount, 0, "manuelle Ereignisse zählen nicht als Wiederholung");
  const tomorrow = createDailyReviewQueue(deck, { now: "2026-08-22T08:00:00.000Z", timeZone: "UTC" });
  assert.ok(tomorrow.items.some((item) => item.cardId === "buried"));
});

test("eine unveränderte Queue lässt die Lernsitzung unverändert", () => {
  const items = [{ deckId: "deck", cardId: "a" }, { deckId: "deck", cardId: "b" }, { deckId: "deck", cardId: "c" }];
  const answered = advanceDailyReviewSession(createDailyReviewSessionState(items), { key: "deck:a", rating: "good", nextReviewState: { state: "review" } });
  assert.equal(reconcileDailyReviewSessionState(answered, items.slice(1)), answered);
  const reordered = reconcileDailyReviewSessionState(answered, [items[2], items[1]]);
  assert.notEqual(reordered, answered);
  assert.deepEqual(reordered.remainingInitialKeys, ["deck:c", "deck:b"]);
});

test("die gezeigte Karte bleibt aktuell, wenn nachgeladene Karten die Reihenfolge davor ändern", () => {
  const cards = ["a", "b", "c"].map((id) => cardInPhase(id, "review", "2026-08-21T07:00:00.000Z"));
  const deck = createCoreDeck({ id: "deck", cards });
  const options = { now: "2026-08-21T08:00:00.000Z", timeZone: "UTC" };
  const first = createDailyReviewSessionState([{ deckId: "deck", cardId: "b" }, { deckId: "deck", cardId: "c" }]);
  assert.equal(getNextDailyReviewSessionItem(deck, first, options)?.cardId, "b");
  const reloaded = reconcileDailyReviewSessionState(first, [{ deckId: "deck", cardId: "a" }, { deckId: "deck", cardId: "b" }, { deckId: "deck", cardId: "c" }]);
  assert.equal(getNextDailyReviewSessionItem(deck, reloaded, { ...options, shownKey: "deck:b" })?.cardId, "b");
  assert.equal(getNextDailyReviewSessionItem(deck, reloaded, options)?.cardId, "a");
  const answered = advanceDailyReviewSession(reloaded, { key: "deck:b", rating: "again", nextReviewState: { state: "relearning" } });
  assert.equal(getNextDailyReviewSessionItem(deck, answered, { ...options, shownKey: null })?.cardId, "a");
});

test("die gezeigte Frage bleibt bis zur Bewertung, auch wenn eine ältere Kopie oder geänderte Einstellungen sie anders wählen würden", () => {
  const options = { now: "2026-10-13T08:00:00.000Z", timeZone: "UTC" };
  const matured: Card = { ...cardInPhase("a", "review", "2026-10-13T07:00:00.000Z"), noteId: "note-a" };
  const original = { ...matured, study: { ...matured.study, stability: 30, lastRating: "good" as const, lastReviewedAt: "2026-10-01T08:00:00.000Z", extra: { ...matured.study.extra, stabilityFast: 30, variantStage: 0 } } };
  const prepared = addCardVariant(original, { id: "v1", front: "Umformuliert", back: "A" }, "2026-10-13T07:30:00.000Z");
  const settings = { coreMode: "on", variantThresholdDays: 21 } as const;
  const session = createDailyReviewSessionState([{ deckId: "deck", cardId: "a" }]);
  const shown = getNextDailyReviewSessionItem(createCoreDeck({ id: "deck", cards: [prepared], deckSettings: settings }), session, options);
  assert.equal(shown?.variantId, "v1");
  const pin = { shownKey: "deck:a", shown: { key: "deck:a", variantId: shown!.variantId, variants: shown!.card.variants } };

  const olderCopy = createCoreDeck({ id: "deck", cards: [original], deckSettings: settings });
  assert.equal(getNextDailyReviewSessionItem(olderCopy, session, options)?.variantId, "a", "ohne Fixierung fiele die Frage auf die Karte zurück");
  const kept = getNextDailyReviewSessionItem(olderCopy, session, { ...options, ...pin });
  assert.equal(kept?.variantId, "v1");
  assert.equal(answerVariant({ ...olderCopy, cards: [kept!.card] }, "a", kept!.variantId, "good", options).event.variantId, "v1");
  const switchedOff = createCoreDeck({ id: "deck", cards: [prepared], deckSettings: { ...settings, coreMode: "off" } });
  assert.equal(getNextDailyReviewSessionItem(switchedOff, session, { ...options, ...pin })?.variantId, "v1");

  const originalShown = { shownKey: "deck:a", shown: { key: "deck:a", variantId: "a", variants: [] } };
  const late = createCoreDeck({ id: "deck", cards: [prepared], deckSettings: settings });
  assert.equal(getNextDailyReviewSessionItem(late, session, { ...options, ...originalShown })?.variantId, "a", "eine verspätete Variante tauscht die Frage nicht aus");
});

test("Rückgängig nach dem Aussetzen in der Sitzung zeigt die Karte wieder an ihrer Stelle (5.2)", () => {
  const options = { now: "2026-08-21T08:00:00.000Z", timeZone: "UTC" };
  const deck = createCoreDeck({ id: "deck", cards: ["a", "b", "c"].map((id, index) => cardInPhase(id, "review", `2026-08-21T07:0${index}:00.000Z`)) });
  const withB = (suspended: boolean) => ({ ...deck, cards: deck.cards.map((card) => card.id === "b" ? setCardSuspended(card, suspended, options.now) : card) });
  const queue = createDailyReviewQueue(deck, options);
  const before = advanceDailyReviewSession(createDailyReviewSessionState(queue.items), { key: "deck:a", rating: "good", nextReviewState: { state: "review" } });
  assert.equal(getNextDailyReviewSessionItem(deck, before, options)?.cardId, "b");

  const suspended = withB(true);
  const without = reconcileDailyReviewSessionState(removeDailyReviewSessionItem(before, "deck:b"), createDailyReviewQueue(suspended, options).items);
  assert.equal(getNextDailyReviewSessionItem(suspended, without, options)?.cardId, "c");

  const active = withB(false);
  const restored = reconcileDailyReviewSessionState(before, createDailyReviewQueue(active, options).items, { preserveInitialKey: "deck:b" });
  assert.deepEqual(restored.remainingInitialKeys, ["deck:b", "deck:c"]);
  assert.deepEqual(restored.completedInitialKeys, ["deck:a"]);
  assert.equal(getNextDailyReviewSessionItem(active, restored, { ...options, shownKey: "deck:b" })?.cardId, "b");
});

test("ein fälliger Lernschritt kommt wie in Anki vor den übrigen Karten, einer im Vorziehfenster erst nach ihnen", () => {
  const deck = createCoreDeck({ id: "deck", cards: [
    cardInPhase("step", "relearning", "2026-08-21T08:10:00.000Z"),
    cardInPhase("a", "review", "2026-08-21T07:00:00.000Z"),
    cardInPhase("b", "review", "2026-08-21T07:00:00.000Z"),
  ] });
  const session = { ...createDailyReviewSessionState([{ deckId: "deck", cardId: "a" }, { deckId: "deck", cardId: "b" }]), repeatKeys: ["deck:step"] };
  const next = (now: string, shownKey: string | null = null, state = session) => getNextDailyReviewSessionItem(deck, state, { now, timeZone: "UTC", learnAheadMinutes: 20, shownKey })?.cardId;
  assert.equal(next("2026-08-21T08:05:00.000Z"), "a", "im Vorziehfenster wartet der Schritt");
  assert.equal(next("2026-08-21T08:10:00.000Z"), "step", "fällig kommt er zuerst");
  assert.equal(next("2026-08-21T08:10:00.000Z", "deck:a"), "a", "die gezeigte Karte bleibt");
  const onlyStepLeft = { ...session, remainingInitialKeys: [] };
  assert.equal(next("2026-08-21T08:05:00.000Z", null, onlyStepLeft), "step", "am Ende zieht das Fenster den Schritt vor");
});
