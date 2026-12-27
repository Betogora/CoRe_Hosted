import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createCardCommands } from "./cardCommands.ts";
import { addCardVariant, createBasicNote, createCoreDeck, setCardSuspended } from "#core/coreModel.ts";
import type { Card, Note } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { createTestImportGraph, localHydration, openTestRepository } from "../../../tests/support/localReplica.ts";
import { advanceDailyReviewSession, answerVariant, createDailyReviewSessionIndex, createDailyReviewSessionState, getNextDailyReviewSessionItem } from "#core/reviewService.ts";
import { createStudyVariantQueue } from "./studyVariants.ts";
import { DEFAULT_CARD_TABLE_SORT } from "#core/libraryModel.ts";
import { createWorkspaceStore } from "./workspaceStore.ts";

const CREATED_AT = "2026-11-01T00:00:00.000Z";
const NOW = "2026-11-12T10:00:00.000Z";

async function setup({ cloud = null, userId = randomUUID(), queryCardPage }: { cloud?: unknown; userId?: string; queryCardPage?: () => Promise<unknown> } = {}) {
  const graphs = [0, 1].map((index) => {
    const created = createBasicNote("deck-a", `Frage ${index}`, `Antwort ${index}`, { reverse: index === 0, createdAt: CREATED_AT });
    const note: Note = { ...created.note, id: `note-${index}` };
    const cards: Card[] = created.cards.map((card) => ({ ...card, id: `card-${index}-${card.promptKey}`, noteId: note.id, deckId: card.promptKey === "forward" ? "deck-a" : "deck-b" }));
    return { note, cards };
  });
  const cards = graphs.flatMap((graph) => graph.cards);
  const initialState: WorkspaceState = {
    version: 6,
    profile: { userId: "user-card-commands", uiPreferences: {} } as unknown as WorkspaceState["profile"],
    decks: [
      createCoreDeck({ id: "deck-a", name: "A", source: "manual", cards: cards.filter((card) => card.deckId === "deck-a") }),
      createCoreDeck({ id: "deck-b", name: "B", source: "manual", cards: cards.filter((card) => card.deckId === "deck-b") }),
    ],
    notes: graphs.map((graph) => graph.note),
    updatedAt: CREATED_AT,
  };
  const repository = await openTestRepository({ userId, initialState });
  const store = createWorkspaceStore();
  const refresh = ({ preserveCardPages = false } = {}) => store.set({ state: repository.getShellState(), ...(preserveCardPages ? {} : { cardPages: {} }) });
  refresh();
  const commands = createCardCommands({
    store, repository, hydration: { ...localHydration(repository), ...(queryCardPage ? { queryCardPage: queryCardPage as never } : {}) }, cloud: cloud as Parameters<typeof createCardCommands>[0]["cloud"], syncEngine: () => null, refresh, now: () => NOW, bootRun: { current: 1 },
  });
  const showList = (deckId: string, selectedCardId: string | null = null) => commands.requestCardPage({
    deckId, page: 0, pageSize: 50, query: "", sort: DEFAULT_CARD_TABLE_SORT, selectedCardId, searchContext: { todayStart: Date.parse(NOW) },
  });
  const shownIds = (deckId: string) => store.get().cardPages[deckId]?.pages[0]?.map((entry) => entry.id).sort();
  return { repository, store, commands, showList, shownIds, initialState, bootRun: { current: 1 } };
}

/** Only for what must not happen and for follow-ups in memory; `until` awaits what must happen, however busy the computer is. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
async function until(condition: () => unknown) {
  for (const end = Date.now() + 5_000; !await condition() && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 1));
}

test("Inhalt speichern aktualisiert Store, offene Karte und die Zeilen aller Stapel, die den Inhalt zeigen", async () => {
  const { repository, store, commands, showList } = await setup();
  await showList("deck-a", "card-0-forward");
  await showList("deck-b");
  const graph = await repository.loadNoteGraph("note-0");
  assert.ok(graph);
  const revision = store.get().revision;

  const saved = await commands.saveDeckNote(graph, {
    ...graph.note.content,
    fields: graph.note.content.fields.map((field) => field.id === "front" ? { ...field, html: "Neue Frage" } : field),
  });

  assert.equal(saved?.note.contentRevision, 2);
  assert.ok(store.get().revision > revision, "der Arbeitsbereich wurde neu übernommen");
  const deckA = store.get().cardPages["deck-a"];
  assert.equal(deckA?.pages[0]?.find((entry) => entry.id === "card-0-forward")?.frontPreview, "Neue Frage");
  assert.equal(deckA?.pages[0]?.find((entry) => entry.id === "card-1-forward")?.frontPreview, "Frage 1");
  assert.equal(deckA?.selected?.note.contentRevision, 2, "die offene Karte zeigt den gespeicherten Inhalt");
  assert.equal(store.get().cardPages["deck-b"]?.pages[0]?.[0]?.frontPreview, "Neue Frage", "das Geschwister im anderen Stapel folgt");
});

test("Löschen entfernt den Inhalt samt Geschwistern; Rückgängig stellt den vorherigen Stand her", async () => {
  const { repository, store, commands, showList, shownIds } = await setup();
  await showList("deck-a");
  const graph = await repository.loadNoteGraph("note-0");
  assert.ok(graph);

  const { undo } = await commands.createCardEditorServices([], () => undefined).runCardAction(graph, "card-0-forward", { kind: "delete" });
  assert.equal(await repository.loadCardBody("card-0-reverse"), null);
  assert.deepEqual(store.get().cardPages, {}, "die Listen laden neu");
  await showList("deck-a");
  assert.deepEqual(shownIds("deck-a"), ["card-1-forward"]);

  await undo();
  assert.equal((await repository.loadNoteGraph("note-0"))?.note.deletedAt, null);
  assert.deepEqual(store.get().cardPages, {});
  await showList("deck-a");
  await showList("deck-b");
  assert.deepEqual(shownIds("deck-a"), ["card-0-forward", "card-1-forward"]);
  assert.deepEqual(shownIds("deck-b"), ["card-0-reverse"]);
  assert.equal((await repository.loadNoteGraph("note-0"))?.note.content.fields.find((field) => field.id === "front")?.html, graph.note.content.fields.find((field) => field.id === "front")?.html);
});

test("eine Liste vom Teilstand des Katalogs erscheint nicht mehr, wenn er inzwischen vollständig ist", async () => {
  let limitedToLocalCatalog = true;
  const { showList, shownIds } = await setup({ queryCardPage: async () => ({ items: [], page: 0, pageSize: 50, totalCount: 0, selected: null, limitedToLocalCatalog }) });

  assert.equal(await showList("deck-a"), false);
  assert.equal(shownIds("deck-a"), undefined);
  limitedToLocalCatalog = false;
  await showList("deck-a");
  assert.deepEqual(shownIds("deck-a"), []);
});

test("eine Karte wechselt in einen anderen Stapel; Listen, die sie zeigten, laden neu", async () => {
  const { repository, store, commands, showList, shownIds } = await setup();
  await showList("deck-a");
  await showList("deck-b");
  const editor = commands.createCardEditorServices([], () => undefined);

  const moved = await editor.runCardAction((await repository.loadNoteGraph("note-1"))!, "card-1-forward", { kind: "deck", deckId: "deck-b" });

  assert.equal(moved.changedCount, 1);
  assert.equal((await repository.loadCardBody("card-1-forward"))?.card.deckId, "deck-b");
  assert.equal(store.get().cardPages["deck-a"], undefined, "der frühere Stapel lässt keine Zeile zurück");
  assert.equal(store.get().cardPages["deck-b"], undefined);
  await showList("deck-a");
  await showList("deck-b");
  assert.deepEqual(shownIds("deck-a"), ["card-0-forward"]);
  assert.deepEqual(shownIds("deck-b"), ["card-0-reverse", "card-1-forward"]);
});

test("eine Aktion an der offenen Karte lässt die Listen stehen; Rückgängig überspringt eine seither geänderte Karte", async () => {
  const { repository, store, commands, showList } = await setup();
  await showList("deck-a", "card-1-forward");
  const editor = commands.createCardEditorServices([], () => undefined);

  const suspended = await editor.runCardAction((await repository.loadNoteGraph("note-1"))!, "card-1-forward", { kind: "suspended", suspended: true });

  assert.equal(suspended.changedCount, 1);
  const row = () => store.get().cardPages["deck-a"]?.pages[0]?.find((entry) => entry.id === "card-1-forward");
  assert.equal(row()?.reviewable, false, "die Zeile bleibt und zeigt den neuen Stand");
  assert.equal(store.get().cardPages["deck-a"]?.selected?.cards.find((card) => card.id === "card-1-forward")?.status, "suspended");
  await commands.applyCardStudyState("card-1-forward", { suspended: false });
  assert.deepEqual(await suspended.undo(), { restoredCount: 0, skippedCount: 1 });

  const unleeched = await editor.runCardAction((await repository.loadNoteGraph("note-0"))!, "card-0-forward", { kind: "unleech" });
  assert.deepEqual(await unleeched.undo(), { restoredCount: 1, skippedCount: 0 });
});

test("eine Aktion an der offenen Karte und eine gleich folgende Flagge bauen aufeinander auf", async () => {
  const { repository, commands } = await setup();
  const editor = commands.createCardEditorServices([], () => undefined);
  const shown = (await repository.loadNoteGraph("note-1"))!;

  await Promise.all([
    editor.runCardAction(shown, "card-1-forward", { kind: "suspended", suspended: true }),
    commands.applyCardStudyState("card-1-forward", { flag: 2 }),
  ]);

  const card = (await repository.loadCardBody("card-1-forward"))?.card;
  assert.deepEqual([card?.status, card?.ankiFlag], ["suspended", 2]);
});

test("eine Aktion an der offenen Karte nutzt den gezeigten Inhalt, wenn er hier nicht vollständig liegt", async () => {
  const { repository, store, bootRun } = await setup();
  const shown = (await repository.loadNoteGraph("note-0"))!;
  // Offline or evicted: neither the body nor the content graph is stored on this device.
  const partial = { ...repository, loadCardBodies: async (ids: string[]) => ids.map(() => null), loadNoteGraphs: async (ids: string[]) => ids.map(() => null) };
  const commands = createCardCommands({ store, repository: partial, hydration: localHydration(partial), cloud: null, syncEngine: () => null, refresh: () => undefined, now: () => NOW, bootRun });

  const result = await commands.createCardEditorServices([], () => undefined).runCardAction(shown, "card-0-forward", { kind: "delete" });

  assert.equal(result.changedCount, 1);
  assert.equal(await repository.loadCardBody("card-0-forward"), null);
});

test("schnelle Sofortänderungen am Lernstand bauen in ihrer Reihenfolge aufeinander auf", async () => {
  const { repository, commands } = await setup();

  const changes = [
    commands.applyCardStudyState("card-0-forward", { flag: 3 }),
    commands.applyCardStudyState("card-0-forward", { marked: true }),
    commands.applyCardStudyState("card-0-reverse", { suspended: true }),
    commands.applyCardStudyState("card-0-forward", { flag: 5 }),
  ];
  await Promise.all(changes);

  const graph = await repository.loadNoteGraph("note-0");
  const forward = graph?.cards.find((card) => card.id === "card-0-forward");
  const reverse = graph?.cards.find((card) => card.id === "card-0-reverse");
  assert.equal(forward?.ankiFlag, 5, "die letzte Flagge gewinnt");
  assert.equal(graph?.note.marked, true, "die Markierung des Inhalts bleibt neben den Kartenänderungen");
  assert.equal(reverse?.status, "suspended");
  assert.equal(forward?.status, "active");
});

test("ein neuer Stapel bleibt sichtbar, wenn das Speichern seiner ersten Karte scheitert", async () => {
  const { repository, store, commands } = await setup();
  const content = createBasicNote("deck-a", "Frage", "Antwort").note.content;
  const saveNoteGraphs = repository.saveNoteGraphs;
  repository.saveNoteGraphs = async () => { throw new Error("Speicher voll."); };
  try {
    await assert.rejects(commands.saveManualNote({ deckId: null, deckName: "Aus Quelle", content, media: {} }), /Speicher voll/);
  } finally {
    repository.saveNoteGraphs = saveNoteGraphs;
  }
  assert.deepEqual(store.get().state?.decks.filter((deck) => deck.name === "Aus Quelle").length, 1);
});

test("Textimport: Duplikate aktualisieren Felder und behalten Karten samt Lernstand; ein Fehler lässt keinen neuen Stapel zurück", async () => {
  const { repository, store, commands } = await setup();
  const before = await repository.loadNoteGraph("note-1");
  assert.ok(before);
  const studied = { ...before.cards[0], study: { ...before.cards[0].study, reps: 4, state: "review" as const } };
  await repository.saveNoteGraphs([{ previous: before, next: { ...before, cards: [studied] } }]);
  const content = { ...before.note.content, fields: before.note.content.fields.map((field) => field.role === "answer" ? { ...field, html: "Neue Antwort" } : field) };

  const result = await commands.importTextNotes({ deckId: "deck-a", deckName: "", creates: [], updates: [{ noteId: "note-1", content }] });
  assert.equal(result?.deck.id, "deck-a");
  const after = await repository.loadNoteGraph("note-1");
  assert.equal(after?.note.content.fields.find((field) => field.role === "answer")?.html, "Neue Antwort");
  assert.deepEqual(after?.cards.map((card) => [card.id, card.study.reps]), [[studied.id, 4]]);

  const decksBefore = store.get().state!.decks.length;
  const save = repository.saveNoteGraphs;
  repository.saveNoteGraphs = async () => { throw new Error("Speicher voll"); };
  try {
    await assert.rejects(commands.importTextNotes({ deckId: null, deckName: "Neu", creates: [content], updates: [] }), /Speicher voll/);
  } finally {
    repository.saveNoteGraphs = save;
  }
  assert.equal(store.get().state!.decks.filter((deck) => !deck.deletedAt).length, decksBefore, "der für den Import angelegte Stapel ist wieder weg");
});

test("die Variantenerzeugung merkt sich „nicht umformulierbar“ und abgewiesene Ergebnisse, Netzfehler nicht; eine Variante hebt die Sperre auf", async () => {
  const cloud = { auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) } };
  const { repository, commands } = await setup({ cloud });
  const refusalOf = async (cardId: string) => (await repository.loadCardBody(cardId))?.card.variantRefusal;
  const answer = (body: unknown, status = 200) => { globalThis.fetch = async () => Response.json(body, { status }); };
  const originalFetch = globalThis.fetch;
  try {
    answer({ error: { code: "not_rephrasable", message: "Diese Karte lässt sich nicht sinnvoll umformulieren." } }, 422);
    await assert.rejects(commands.generateDeckCardVariant("deck-a", "card-1-forward"), { code: "not_rephrasable" });
    assert.equal((await refusalOf("card-1-forward"))?.state, "not_rephrasable");

    globalThis.fetch = async () => { throw new TypeError("offline"); };
    await assert.rejects(commands.generateDeckCardVariant("deck-a", "card-0-forward"), { code: "network_error" });
    assert.equal(await refusalOf("card-0-forward"), undefined);

    answer({ error: { code: "unchanged_front", message: "Die KI hat keine brauchbare Variante geliefert. Versuche es erneut." } }, 502);
    await assert.rejects(commands.generateDeckCardVariant("deck-a", "card-0-forward"), { code: "unchanged_front" });
    assert.deepEqual([(await refusalOf("card-0-forward"))?.state, (await refusalOf("card-0-forward"))?.failures], [null, 1]);

    answer({ variant: { front: "Neu gefragt", back: "Antwort 1" }, model: "provider/model", privacyMode: "zdr", usage: null });
    await commands.generateDeckCardVariant("deck-a", "card-1-forward");
    const body = await repository.loadCardBody("card-1-forward");
    assert.equal(body?.card.variantRefusal, undefined);
    assert.equal(body?.card.variants.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Erzeugungen derselben Karte laufen nacheinander; eine inzwischen überflüssige automatische Variante wird nicht gespeichert", async () => {
  const cloud = { auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) } };
  const { repository, commands } = await setup({ cloud });
  const mature = (card: Card): Card => ({ ...card, study: { ...card.study, state: "review", reps: 3, stability: 30, difficulty: 5, lastRating: "good", lastReviewedAt: "2026-11-01T00:00:00.000Z", extra: { ...card.study.extra, stabilityFast: 30, variantStage: 0 } } });
  await repository.updateCard("card-1-forward", mature);
  const answers: Array<(front: string) => void> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise((resolve) => answers.push((front) => resolve(Response.json({ variant: { front, back: "Antwort 1" }, model: "provider/model", privacyMode: "zdr", usage: null }))));
  const fronts = async () => (await repository.loadCardBody("card-1-forward"))!.card.variants.filter((variant) => !variant.deletedAt).map((variant) => variant.front);
  try {
    const body = (await repository.loadCardBody("card-1-forward"))!;
    const automatic = commands.generateStudyVariant(body.card, body.note.contentRevision);
    await until(() => answers.length >= 1);
    const manual = commands.generateDeckCardVariant("deck-a", "card-1-forward", "refresh");
    await settle();
    assert.equal(answers.length, 1, "die manuelle Erzeugung wartet auf die laufende");
    answers[0]("Automatisch gefragt");
    assert.deepEqual((await automatic)?.card.variants.map((variant) => variant.front), ["Automatisch gefragt"]);
    await until(() => answers.length >= 2);
    assert.equal(answers.length, 2);
    answers[1]("Von Hand gefragt");
    await manual;
    assert.deepEqual(await fronts(), ["Von Hand gefragt"]);

    await repository.updateCard("card-1-forward", (card) => ({ ...card, variants: [] }));
    const late = commands.generateStudyVariant((await repository.loadCardBody("card-1-forward"))!.card, body.note.contentRevision);
    await until(() => answers.length >= 3);
    await repository.updateCard("card-1-forward", (card) => addCardVariant(card, { id: "synced", front: "Vom anderen Gerät", back: "Antwort 1" }, NOW));
    answers[2]("Zu spät gefragt");
    await late;
    assert.deepEqual(await fronts(), ["Vom anderen Gerät"], "die synchronisierte Variante genügt der Stufe");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Ersetzen tauscht eine Variante auch bei voller Anzahl; scheitert es, bleibt die bisherige aktiv", async () => {
  const cloud = { auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) } };
  const { repository, commands } = await setup({ cloud });
  await repository.updateCard("card-1-forward", (card) => addCardVariant(addCardVariant(card, { id: "old-1", front: "Alt eins", back: "Antwort 1" }, NOW), { id: "old-2", front: "Alt zwei", back: "Antwort 1" }, NOW));
  const active = async () => (await repository.loadCardBody("card-1-forward"))!.card.variants.filter((variant) => !variant.deletedAt && variant.isActive).map((variant) => variant.front).sort();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ error: { code: "unchanged_front", message: "Nicht umformuliert." } }, { status: 502 });
    await assert.rejects(commands.replaceDeckCardVariant("card-1-forward", "old-1"), { code: "unchanged_front" });
    assert.deepEqual(await active(), ["Alt eins", "Alt zwei"]);

    globalThis.fetch = async () => Response.json({ variant: { front: "Neu gefragt", back: "Antwort 1" }, model: "provider/model", privacyMode: "zdr", usage: null });
    await commands.replaceDeckCardVariant("card-1-forward", "old-1");
    assert.deepEqual(await active(), ["Alt zwei", "Neu gefragt"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("gleichzeitige Vorbereitungen fragen einmal; eine späte Ablehnung sperrt keine inzwischen versorgte Karte; ausgesetzte Karten erhalten Varianten von Hand", async () => {
  const cloud = { auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) } };
  const { repository, commands } = await setup({ cloud });
  const mature = (card: Card): Card => ({ ...card, study: { ...card.study, state: "review", reps: 3, stability: 30, difficulty: 5, lastRating: "good", lastReviewedAt: "2026-11-01T00:00:00.000Z", extra: { ...card.study.extra, stabilityFast: 30, variantStage: 0 } } });
  await repository.updateCard("card-1-forward", mature);
  const answers: Array<(response: Response) => void> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise((resolve) => answers.push(resolve));
  const variant = (front: string) => Response.json({ variant: { front, back: "Antwort 1" }, model: "provider/model", privacyMode: "zdr", usage: null });
  try {
    const body = (await repository.loadCardBody("card-1-forward"))!;
    const first = commands.generateStudyVariant(body.card, body.note.contentRevision);
    const second = commands.generateStudyVariant(body.card, body.note.contentRevision);
    await until(() => answers.length >= 1);
    answers[0](variant("Einmal gefragt"));
    assert.equal((await first)?.created, true);
    await settle();
    assert.equal(answers.length, 1, "der zweite Aufruf übernimmt das Ergebnis des ersten");
    assert.equal((await second)?.created, false);

    await repository.updateCard("card-1-forward", (card) => ({ ...card, variants: [] }));
    const late = commands.generateStudyVariant((await repository.loadCardBody("card-1-forward"))!.card, body.note.contentRevision);
    await until(() => answers.length >= 2);
    await repository.updateCard("card-1-forward", (card) => addCardVariant(card, { id: "synced", front: "Vom anderen Gerät", back: "Antwort 1" }, NOW));
    answers[1](Response.json({ error: { code: "not_rephrasable", message: "Diese Karte lässt sich nicht sinnvoll umformulieren." } }, { status: 422 }));
    await late.catch(() => undefined);
    await settle();
    assert.equal(commands.createCardEditorServices([], () => undefined).variantGeneration?.status("card-1-forward"), null, "eine still gescheiterte Vorbereitung zeigt am Editor keinen Fehler");
    assert.equal((await repository.loadCardBody("card-1-forward"))!.card.variantRefusal, undefined);

    await repository.updateCard("card-1-forward", (card) => ({ ...card, variants: [] }));
    const automatic = commands.generateStudyVariant((await repository.loadCardBody("card-1-forward"))!.card, body.note.contentRevision);
    await until(() => answers.length >= 3);
    const batch = commands.generateBatchCardVariant("card-1-forward", "missing", ({ card }) => !card.variants.length);
    await settle();
    answers[2](variant("Automatisch gefragt"));
    await automatic;
    assert.equal(await batch, null, "der Stapellauf fragt nicht noch einmal");
    assert.equal(answers.length, 3);

    await repository.updateCard("card-0-forward", (card) => setCardSuspended(card, true, NOW));
    const manual = commands.generateDeckCardVariant("deck-a", "card-0-forward");
    await until(() => answers.length >= 4);
    answers[3](variant("Ausgesetzt gefragt"));
    await manual;
    assert.deepEqual((await repository.loadCardBody("card-0-forward"))!.card.variants.map((entry) => entry.front), ["Ausgesetzt gefragt"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ein reifer Import lernt sofort mit dem Original, die vorbereitete Folgekarte als Variante; Outbox, Neustart und zweites Gerät behalten sie", async () => {
  const cloud = { auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) } };
  const userId = randomUUID();
  const { repository, store, commands, initialState } = await setup({ cloud, userId });
  const imported = ["a", "b", "c"].map((id, index) => {
    const created = createBasicNote("import-deck", `Frage ${id}`, `Antwort ${id}`, { createdAt: CREATED_AT });
    const note: Note = { ...created.note, id: `note-${id}` };
    const card: Card = { ...created.cards[0], id: `card-${id}`, noteId: note.id, deckId: "import-deck", study: { ...created.cards[0].study, state: "review", reps: 3, stability: 30, difficulty: 5, lastRating: "good", lastReviewedAt: "2026-11-01T00:00:00.000Z", dueAt: `2026-11-12T0${index + 1}:00:00.000Z`, extra: { ...created.cards[0].study.extra, stabilityFast: 30, variantStage: 0 } } };
    return { note, card };
  });
  await repository.commitImportGraph(createTestImportGraph({ deckCount: 1, noteCount: 3, cardCount: 3, reviewEventCount: 0, mediaCount: 0, ankiGuids: [] }, () => [
    { kind: "decks", decks: [{ id: "import-deck", ankiDeckId: "anki-deck", name: "Anki", hierarchyPath: ["Anki"], parentDeckId: null }] },
    { kind: "notes", notes: imported.map((entry) => entry.note), noteSources: [], cards: imported.map((entry) => entry.card) },
  ]), { deckSettings: {} });
  store.set({ state: repository.getShellState(), cardPages: {} });

  const answers: Array<(variant: { front: string; back: string }) => void> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => new Promise((resolve) => answers.push((variant) => resolve(Response.json({ variant, model: "provider/model", privacyMode: "zdr", usage: null }))));
  const options = { now: NOW, timeZone: "UTC" };
  const pinned = (item: { sessionInfo: { key: string }; variantId: string; card: Card }) => ({ shownKey: item.sessionInfo.key, shown: { key: item.sessionInfo.key, variantId: item.variantId, variants: item.card.variants } });
  try {
    const session = await repository.loadReviewSession(["import-deck"], options);
    const deck = { ...store.get().state!.decks.find((candidate) => candidate.id === "import-deck")!, cards: session.cards.map((entry) => entry.card) };
    const index = createDailyReviewSessionIndex(deck);
    let sessionState = createDailyReviewSessionState(session.cards.map((entry) => ({ deckId: entry.deckId, cardId: entry.card.id })));
    const first = getNextDailyReviewSessionItem(deck, sessionState, { ...options, sessionIndex: index })!;
    assert.deepEqual([first.cardId, first.variantId], ["card-a", "card-a"], "das Original kommt sofort, ohne auf die KI zu warten");

    const queue = createStudyVariantQueue(commands.generateStudyVariant);
    queue.prepare(index, sessionState.remainingInitialKeys, first.sessionInfo.key, new Map(session.notes.map((note) => [note.id, note])), NOW, 0, "UTC");
    await until(() => answers.length >= 3);
    assert.equal(answers.length, 3, "die nächsten Karten und zuletzt die gezeigte");
    answers[1]({ front: "Umformuliert c", back: "Antwort c" });
    await until(async () => (await repository.loadCardBody("card-c"))?.card.variants.length);
    await settle();

    const answeredA = answerVariant({ ...deck, cards: [first.card], reviewEvents: [] }, "card-a", null, "good", options);
    repository.recordReview(answeredA);
    Object.defineProperty(globalThis.navigator, "onLine", { value: false, configurable: true });
    queue.answered(answeredA.deck, answeredA.updatedCard);
    await settle();
    assert.equal(answers.length, 3, "offline wird nichts angefragt");
    delete (globalThis.navigator as { onLine?: boolean }).onLine;
    sessionState = advanceDailyReviewSession(sessionState, { key: first.sessionInfo.key, rating: "good", nextReviewState: answeredA.updatedCard.study });

    const second = getNextDailyReviewSessionItem(deck, sessionState, { ...options, sessionIndex: index })!;
    assert.deepEqual([second.cardId, second.variantId], ["card-b", "card-b"], "ohne fertige Variante kommt das Original");
    answers[0]({ front: "Umformuliert b", back: "Antwort b" });
    await until(async () => (await repository.loadCardBody("card-b"))?.card.variants.length);
    await settle();
    const catalog = (await repository.listCatalogPage("import-deck")).items.find((entry) => entry.id === "card-b");
    assert.equal(catalog?.activeVariantCount, 1, "der Katalog zeigt die spät gespeicherte Variante");
    const reloaded = await repository.loadReviewSession(["import-deck"], options);
    const reloadedDeck = { ...deck, cards: reloaded.cards.map((entry) => entry.card) };
    const rebuilt = createDailyReviewSessionIndex(reloadedDeck);
    assert.notEqual(getNextDailyReviewSessionItem(reloadedDeck, sessionState, { ...options, sessionIndex: rebuilt })?.variantId, "card-b", "der neu aufgebaute Index enthält die späte Variante");
    assert.equal(getNextDailyReviewSessionItem(reloadedDeck, sessionState, { ...options, sessionIndex: rebuilt, ...pinned(second) })?.variantId, "card-b", "die gezeigte Frage bleibt bis zur Antwort");

    const answeredB = answerVariant({ ...deck, cards: [second.card], reviewEvents: [] }, "card-b", null, "good", options);
    repository.recordReview(answeredB);
    sessionState = advanceDailyReviewSession(sessionState, { key: second.sessionInfo.key, rating: "good", nextReviewState: answeredB.updatedCard.study });
    const third = getNextDailyReviewSessionItem(deck, sessionState, { ...options, sessionIndex: index })!;
    assert.equal(third.cardId, "card-c");
    assert.equal(third.variant?.front, "Umformuliert c", "die vorbereitete Folgekarte kommt als Variante");
    const answeredC = answerVariant({ ...deck, cards: [third.card], reviewEvents: [] }, "card-c", third.variantId, "good", options);
    repository.recordReview(answeredC);
    repository.undoReview(answeredC, third.card);
    const again = answerVariant({ ...deck, cards: [third.card], reviewEvents: [] }, "card-c", third.variantId, "good", options);
    repository.recordReview(again);
    await repository.flush();
    queue.stop();

    const pending = repository.outbox.listPending();
    const reviews = pending.filter((mutation) => mutation.type !== "entity-mutation" && (mutation.payload as { card?: { id?: string } }).card?.id === "card-c");
    assert.deepEqual(reviews.map((mutation) => [mutation.type, (mutation.payload as { event: { variantId: string | null } }).event.variantId]), [["review-atomic", third.variantId], ["review-undo", third.variantId], ["review-atomic", third.variantId]]);
    const variantMutations = pending.filter((mutation) => mutation.type === "entity-mutation" && mutation.table === "card_variants");
    assert.equal(variantMutations.length, 2, "beide Varianten warten auf den Versand");
    repository.close();

    const reopened = await openTestRepository({ userId, initialState });
    const stored = (await reopened.loadCardBody("card-c"))!;
    assert.deepEqual(stored.card.variants.map((variant) => variant.front), ["Umformuliert c"], "nach Tab-Ende und Neustart ist die Variante noch da");
    assert.equal(stored.card.study.extra.variantStage, again.updatedCard.study.extra.variantStage);
    const sent = await reopened.outbox.readEntities(variantMutations);
    const sentVariant = [...sent.values()].find((variant) => (variant as Card["variants"][number]).cardId === "card-c") as Card["variants"][number];
    const { note: noteEntity, cards: [cardEntity] } = (await reopened.loadNoteGraph("note-c"))!;
    reopened.close();

    const other = await openTestRepository({ userId: randomUUID(), initialState: { ...initialState, decks: [...initialState.decks, { ...deck, cards: [] }] } });
    await other.applyHydratedBodies({ notes: [noteEntity], cards: [{ ...cardEntity, variants: [sentVariant] }] });
    const later = new Date(Date.parse(again.updatedCard.study.dueAt!) + 3_600_000).toISOString();
    const otherSession = await other.loadReviewSession(["import-deck"], { now: later, timeZone: "UTC" });
    assert.deepEqual(otherSession.cards.find((entry) => entry.card.id === "card-c")?.card.variants.map((variant) => variant.front), ["Umformuliert c"], "das zweite Gerät übernimmt die Variante");
    other.close();
  } finally {
    globalThis.fetch = originalFetch;
    delete (globalThis.navigator as { onLine?: boolean }).onLine;
  }
});
