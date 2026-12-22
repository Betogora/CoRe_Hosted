import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { IDBKeyRange, indexedDB } from "fake-indexeddb";
import { createInProcessImportGraph, type ImportCommitGraph, type ImportGraphChunk } from "./apkgImport.ts";
import { REVIEW_PERSIST_MEASURE } from "#data/appPerformance.ts";
import { addCardVariant, createBasicNote, createCoreDeck, planCardBatchEdit, planCardBatchUndo, planNoteContentChange, planNoteDeletion, planNoteRestore } from "#core/coreModel.ts";
import { stableId } from "#core/ids.ts";
import type { Card, Deck, Note } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { createIndexedDbCoreRepository } from "./indexedDbCoreRepository.ts";
import { openDatabase, STORE } from "./indexedDbStore.ts";
import { answerVariant } from "#core/reviewService.ts";
import type { CardCatalogEntry, NoteIndexEntry, NoteSearchField } from "#core/workspaceReplica.ts";
import { createSyncEngine, type SyncOutboxMutation } from "#data/syncEngine.ts";

Object.assign(globalThis, { IDBKeyRange });

const CREATED_AT = "2026-08-19T00:00:00.000Z";

/** A content row of the catalog delta, newer than every local content of these tests. */
function noteIndexEntry(noteId: string, searchText: string, searchFields: NoteSearchField[] = [], deletedAt: string | null = null): NoteIndexEntry {
  return {
    noteId, revision: 5, contentRevision: 1, preview: searchText, tagKeys: [], contentKind: "reveal", marked: false, noteTypeId: null,
    editedAt: CREATED_AT, searchText, searchFields, deletedAt,
  };
}

/** A card row of the catalog delta: no field of its content. */
function deltaCard(entry: CardCatalogEntry): CardCatalogEntry {
  const { searchFields: _fields, editedAt: _edited, contentKind: _kind, noteTypeId: _type, noteRevision: _revision, noteContentRevision: _content, ...card } = entry;
  return { ...card, frontPreview: "", normalizedSearchText: "", sortText: "", marked: false, tagKeys: [] };
}
const DUE_AT = "2026-08-20T04:00:00.000Z";
const SUMMARY_CONTEXT = { now: "2026-08-21T12:00:00.000Z", timeZone: "UTC", dayStartHour: 0 };

function basicGraph(deckId: string, index: number, { reverseDeckId = null as string | null, source = "manual" as Note["source"] } = {}) {
  const created = createBasicNote(deckId, `Frage ${index}`, `Antwort ${index}`, { reverse: reverseDeckId !== null, createdAt: CREATED_AT });
  const note: Note = { ...created.note, id: `note-${index}`, source };
  const cards: Card[] = created.cards.map((card) => ({
    ...card,
    id: card.promptKey === "forward" ? `card-${index}` : `card-${index}-reverse`,
    noteId: note.id,
    deckId: card.promptKey === "forward" ? deckId : reverseDeckId!,
    study: { ...card.study, dueAt: DUE_AT },
  }));
  return { note, cards };
}

function state(decks: Deck[], notes: Note[]): WorkspaceState {
  return {
    version: 6,
    profile: { userId: "user-idb", uiPreferences: {} } as unknown as WorkspaceState["profile"],
    decks,
    notes,
    updatedAt: CREATED_AT,
  };
}

function workspaceState(cardCount = 3) {
  const graphs = Array.from({ length: cardCount }, (_, index) => basicGraph("deck-idb", index));
  return state(
    [createCoreDeck({ id: "deck-idb", name: "IndexedDB", source: "manual", cards: graphs.flatMap((graph) => graph.cards) })],
    graphs.map((graph) => graph.note),
  );
}

function twoDeckState() {
  const shared = basicGraph("deck-a", 0, { reverseDeckId: "deck-b" });
  const other = basicGraph("deck-a", 1);
  return state([
    createCoreDeck({ id: "deck-a", name: "A", source: "manual", cards: [shared.cards[0], other.cards[0]] }),
    createCoreDeck({ id: "deck-b", name: "B", source: "manual", cards: [shared.cards[1]] }),
  ], [shared.note, other.note]);
}

function openRepository(initialState: WorkspaceState, userId: string = randomUUID()) {
  return createIndexedDbCoreRepository({ userId, initialState, indexedDb: indexedDB as unknown as IDBFactory });
}

type Repository = Awaited<ReturnType<typeof openRepository>>;

async function summaryTotals(repository: Repository) {
  return Object.fromEntries((await repository.listDeckStudySummaries()).map((summary) => [summary.deckId, summary.totalCount]));
}

async function catalogIds(repository: Repository, deckId: string) {
  return (await repository.listCatalogPage(deckId)).items.map((entry) => entry.id).sort();
}

/** Pending entity mutations with the replica values the sync would send for them. */
async function pendingEntityMutations(repository: Repository) {
  const mutations = repository.outbox.listPending().filter((mutation) => mutation.type === "entity-mutation");
  const entities = await repository.outbox.readEntities(mutations);
  return mutations.map((mutation) => ({
    table: mutation.table,
    entityId: mutation.entityId,
    baseRevision: mutation.baseRevision,
    deletedAt: (mutation.payload as { deletedAt?: string }).deletedAt ?? null,
    entity: entities.get(mutation.id) as any,
  }));
}

async function storedOutboxRows(userId: string) {
  const database = await openDatabase(indexedDB as unknown as IDBFactory, userId);
  const rows = await new Promise<any[]>((resolve) => {
    const request = database.transaction(STORE.outbox, "readonly").objectStore(STORE.outbox).getAll();
    request.onsuccess = () => resolve(request.result);
  });
  database.close();
  return rows;
}

const pendingCardFlags = async (repository: Repository) => Object.fromEntries((await pendingEntityMutations(repository)).map((mutation) => [mutation.entityId, mutation.entity.ankiFlag]));

test("liest Karten deterministisch aus dem neuen leeren Namespace", async () => {
  const repository = await openRepository(workspaceState(55));
  const first = await repository.listCardPage("deck-idb", { page: 0, pageSize: 50 });
  const second = await repository.listCardPage("deck-idb", { page: 1, pageSize: 50 });
  assert.equal(first.items.length, 50);
  assert.equal(second.items.length, 5);
  assert.equal(first.totalCount, 55);
  assert.equal(first.selected, null);
  assert.equal(new Set([...first.items, ...second.items].map((entry) => entry.id)).size, 55);
  repository.close();
});

test("liefert nach abgeschlossenem Katalogabgleich die aktuellen Tageszähler", async () => {
  const repository = await openRepository(workspaceState(3));
  await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [], reset: false, cursor: 0 }]);

  const partial = await repository.listDeckSummaries(SUMMARY_CONTEXT);
  assert.equal(partial.summaries.get("deck-idb")?.dailyProgress.newCount, 0);

  await repository.completeCatalogReconciliation();
  const reconciled = await repository.listDeckSummaries(SUMMARY_CONTEXT);
  assert.equal(reconciled.summaries.get("deck-idb")?.dailyProgress.newCount, 3);
  assert.equal(reconciled.summaries.get("deck-idb")?.startableCount, 3);
  repository.close();
});

test("ein neuer Inhalt schreibt Speicher, Katalog, Stapelzähler und Outbox gemeinsam", async () => {
  const userId = randomUUID();
  const repository = await openRepository(workspaceState(0), userId);
  const graph = basicGraph("deck-idb", 7, { reverseDeckId: "deck-idb" });

  await repository.saveNoteGraphs([{ previous: null, next: graph }]);

  const verify = async (current: Repository) => {
    assert.deepEqual(await catalogIds(current, "deck-idb"), ["card-7", "card-7-reverse"]);
    assert.equal((await current.listCatalogPage("deck-idb")).items[0].frontPreview, "Frage 7");
    const [summary] = await current.listDeckStudySummaries();
    assert.deepEqual([summary.totalCount, summary.newCount], [2, 2]);
    assert.deepEqual(
      (await pendingEntityMutations(current)).map(({ table, entityId, baseRevision }) => `${table}:${entityId}:${baseRevision}`).sort(),
      ["cards:card-7-reverse:null", "cards:card-7:null", "notes:note-7:null"],
    );
    const loaded = await current.loadNoteGraph("note-7");
    assert.equal(loaded?.note.content.fields[0].html, "Frage 7");
    assert.deepEqual(loaded?.cards.map((card) => card.id).sort(), ["card-7", "card-7-reverse"]);
  };
  await verify(repository);
  repository.close();

  const reopened = await openRepository(workspaceState(0), userId);
  await verify(reopened);
  reopened.close();
});

test("eine Inhaltsänderung aktualisiert auch das Geschwister in einem anderen Stapel", async () => {
  const repository = await openRepository(twoDeckState());
  const graph = await repository.loadNoteGraph("note-0");
  assert.ok(graph);
  assert.deepEqual(graph.cards.map((card) => card.deckId).sort(), ["deck-a", "deck-b"]);
  const before = (await repository.listCatalogPage("deck-b")).items[0];

  const plan = planNoteContentChange(graph, {
    ...graph.note.content,
    fields: graph.note.content.fields.map((field) => field.id === "front" ? { ...field, html: "Neue Frage" } : field),
  });
  await repository.saveNoteGraphs([{ previous: graph, next: { note: plan.note, cards: [...plan.keptCards, ...plan.newCards] } }]);

  const sibling = (await repository.listCatalogPage("deck-b")).items[0];
  assert.equal(sibling.id, "card-0-reverse");
  assert.equal(sibling.frontPreview, "Neue Frage");
  assert.equal(sibling.dependencyRevision, before.dependencyRevision + 1);
  assert.equal((await repository.listCatalogPage("deck-a", { query: "neue frage" })).items[0]?.id, "card-0");
  assert.deepEqual(await summaryTotals(repository), { "deck-a": 2, "deck-b": 1 });
  assert.deepEqual(
    (await pendingEntityMutations(repository)).map(({ table, entityId, baseRevision }) => [table, entityId, baseRevision]),
    [["notes", "note-0", 1]],
  );
  const page = await repository.listCardPage("deck-a", { selectedCardId: "card-0" });
  assert.equal(page.selected?.cardId, "card-0");
  assert.equal(page.selected?.note.contentRevision, 2);
  assert.deepEqual(page.selected?.cards.map((card) => `${card.id}@${card.deckId}`).sort(), ["card-0-reverse@deck-b", "card-0@deck-a"]);
  repository.close();
});

test("gleichzeitige Seitenabfragen nach einer Schreibung lesen beide den neuen Stand aus dem Suchindex (KV4)", async () => {
  const repository = await openRepository(twoDeckState());
  await repository.listCardPage(["deck-a", "deck-b"], { pageSize: 50 });
  const graph = await repository.loadNoteGraph("note-0");
  assert.ok(graph);
  await repository.saveNoteGraphs([{ previous: graph, next: { note: graph.note, cards: graph.cards.map((card) => ({ ...card, ankiFlag: 2, revision: card.revision + 1 })) } }]);
  const pages = await Promise.all([1, 2, 3].map(() => repository.listCardPage(["deck-a", "deck-b"], { pageSize: 50 })));
  for (const page of pages) assert.equal(page.items.find((entry) => entry.id === "card-0")?.ankiFlag, 2);
});

test("das Löschen eines Inhalts entfernt alle Geschwister; Undo stellt sie mit fortgesetzten Revisionen wieder her", async () => {
  const repository = await openRepository(twoDeckState());
  const graph = await repository.loadNoteGraph("note-0");
  assert.ok(graph);

  const deletion = planNoteDeletion(graph.note, graph.cards, "2026-08-21T10:00:00.000Z");
  const deleted = { note: deletion.note, cards: deletion.cards };
  await repository.saveNoteGraphs([{ previous: graph, next: deleted }]);

  assert.equal(await repository.loadNoteGraph("note-0"), null);
  assert.equal(await repository.loadCardBody("card-0-reverse"), null);
  assert.deepEqual(await catalogIds(repository, "deck-a"), ["card-1"]);
  assert.deepEqual(await catalogIds(repository, "deck-b"), []);
  assert.deepEqual(await summaryTotals(repository), { "deck-a": 1, "deck-b": 0 });
  const deletions = await pendingEntityMutations(repository);
  assert.deepEqual(deletions.map(({ table, entityId }) => `${table}:${entityId}`).sort(), ["cards:card-0", "cards:card-0-reverse", "notes:note-0"]);
  assert.equal(deletions.every((mutation) => mutation.baseRevision === 1 && mutation.entity === undefined && mutation.deletedAt === "2026-08-21T10:00:00.000Z"), true);

  const restored = planNoteRestore(deletion.undo, deleted, "2026-08-21T10:01:00.000Z");
  await repository.saveNoteGraphs([{ previous: deleted, next: restored }]);

  const reloaded = await repository.loadNoteGraph("note-0");
  assert.equal(reloaded?.note.revision, 3);
  assert.equal(reloaded?.note.deletedAt, null);
  assert.deepEqual(reloaded?.cards.map((card) => `${card.id}@${card.deckId}:${card.revision}`).sort(), ["card-0-reverse@deck-b:3", "card-0@deck-a:3"]);
  assert.deepEqual(await catalogIds(repository, "deck-a"), ["card-0", "card-1"]);
  assert.deepEqual(await catalogIds(repository, "deck-b"), ["card-0-reverse"]);
  assert.deepEqual(await summaryTotals(repository), { "deck-a": 2, "deck-b": 1 });
  const restores = await pendingEntityMutations(repository);
  assert.equal(restores.length, 3, "Undo ersetzt die noch nicht gesendeten Löschungen");
  assert.equal(restores.every((mutation) => mutation.baseRevision === 1 && mutation.entity.revision === 3 && mutation.entity.deletedAt === null), true, "die Cloud kennt die Löschung nicht und steht noch auf Revision 1");
  repository.close();
});

test("eine Bewertung erhöht studyRevision statt revision und reiht eine atomare Review-Mutation ein", async () => {
  const initialState = workspaceState(1);
  const repository = await openRepository(initialState);
  const result = answerVariant(initialState.decks[0], "card-0", null, "good", { now: "2026-08-20T08:00:00.000Z" });

  try {
    repository.recordReview(result);
    await repository.flush();
    assert.equal(performance.getEntriesByName(REVIEW_PERSIST_MEASURE, "measure").length, 1, "die Startmessung liest die Dauer bis zur gespeicherten Antwort");
  } finally {
    performance.clearMeasures(REVIEW_PERSIST_MEASURE);
  }
  const body = await repository.loadCardBody("card-0");
  assert.equal(body?.card.studyRevision, 1);
  assert.equal(body?.card.revision, 1);
  assert.equal(body?.card.study.reps, 1);
  const [catalog] = (await repository.listCatalogPage("deck-idb")).items;
  assert.deepEqual([catalog.bodyRevision, catalog.studyRevision], [1, 1]);
  const [mutation] = repository.outbox.listPending();
  assert.equal(mutation.type, "review-atomic");
  assert.deepEqual((mutation.payload as any).card, { id: "card-0", study: result.updatedCard.study, updatedAt: result.updatedCard.updatedAt });
  assert.equal((mutation.payload as any).event.cardId, "card-0");
  assert.deepEqual(repository.outbox.pendingReviewEvents().map((event) => event.id), [result.event.id]);
  assert.deepEqual(repository.outbox.pendingStudyStates().get("card-0"), result.updatedCard.study);
  assert.deepEqual([...repository.outbox.pendingChangeIds().cardIds], ["card-0"]);
  repository.close();
});

test("das Zurücknehmen einer Bewertung entfernt das Ereignis und stellt Lernstand und Verlauf wieder her", async () => {
  const initialState = workspaceState(1);
  const repository = await openRepository(initialState);
  const previous = initialState.decks[0].cards.find((card) => card.id === "card-0")!;
  const [catalogBefore] = (await repository.listCatalogPage("deck-idb")).items;
  const result = answerVariant(initialState.decks[0], "card-0", null, "easy", { now: "2026-08-20T08:00:00.000Z" });
  repository.recordReview(result);
  await repository.flush();
  assert.equal((await repository.listCatalogPage("deck-idb")).items[0].lastEasyAt, "2026-08-20T08:00:00.000Z");

  const restored = repository.undoReview(result, previous);
  await repository.flush();

  assert.deepEqual(restored.study, previous.study);
  assert.equal(restored.studyRevision, result.updatedCard.studyRevision + 1);
  const body = await repository.loadCardBody("card-0");
  assert.deepEqual(body?.card.study, previous.study);
  assert.deepEqual(await repository.listCardReviewEvents("card-0"), []);
  const [catalog] = (await repository.listCatalogPage("deck-idb")).items;
  assert.deepEqual([catalog.dueAt, catalog.lastEasyAt, catalog.firstReviewedAt], [catalogBefore.dueAt, catalogBefore.lastEasyAt, catalogBefore.firstReviewedAt]);
  const pending = repository.outbox.listPending();
  assert.deepEqual(pending.map((mutation) => mutation.type), ["review-atomic", "review-undo"], "die Rücknahme folgt ihrer Bewertung");
  assert.deepEqual((pending[1].payload as any).card.study, previous.study);
  assert.equal((pending[1].payload as any).event.id, result.event.id);
  assert.deepEqual([...repository.outbox.takenBackReviewEventIds()], [result.event.id]);
  assert.deepEqual(repository.outbox.pendingReviewEvents(), [], "eine zurückgenommene Bewertung zählt nicht mehr");
  assert.deepEqual(repository.outbox.pendingStudyStates().get("card-0"), previous.study, "der Lernstand der Rücknahme gilt");

  await repository.persistMutationAcknowledgements([{ table: "cards", row: { id: "card-0", updated_at: result.updatedCard.updatedAt, deleted_at: null }, entity: result.updatedCard }]);
  assert.deepEqual((await repository.loadCardBody("card-0"))?.card.study, previous.study);
  repository.close();
});

test("eine zweimal bestätigte Karte behält den Lernstand der ersten Bestätigung und die Revision der zweiten", async () => {
  const initialState = workspaceState(2);
  const repository = await openRepository(initialState);
  const result = answerVariant(initialState.decks[0], "card-0", null, "good", { now: "2026-08-20T08:00:00.000Z" });

  await repository.persistMutationAcknowledgements([
    { table: "cards", row: { id: "card-0", updated_at: result.updatedCard.updatedAt, deleted_at: null }, entity: result.updatedCard },
    { table: "cards", row: { id: "card-0", revision: 4, updated_at: result.updatedCard.updatedAt, deleted_at: null, updated_by_device_id: "device-b" } },
    { table: "cards", row: { id: "card-1", revision: 3, updated_at: result.updatedCard.updatedAt, deleted_at: null, updated_by_device_id: "device-b" } },
  ]);

  const [answered, other] = await Promise.all([repository.loadCardBody("card-0"), repository.loadCardBody("card-1")]);
  assert.deepEqual(answered?.card.study, result.updatedCard.study);
  assert.equal(answered?.card.revision, 4);
  assert.equal(other?.card.revision, 3);
  const catalog = (await repository.listCatalogPage("deck-idb")).items;
  assert.deepEqual(catalog.map((entry) => [entry.id, entry.bodyRevision]).sort(), [["card-0", 4], ["card-1", 3]]);
  repository.close();
});

test("ein vor einer bestätigten Änderung abgerufener Karteninhalt überschreibt sie nicht, ein neuerer schon", async () => {
  const initialState = workspaceState(1);
  const repository = await openRepository(initialState);
  const [note] = initialState.notes, [card] = initialState.decks[0].cards;
  const withBack = (html: string) => ({ ...note.content, fields: note.content.fields.map((field, index) => index === 1 ? { ...field, html } : field) });
  await repository.persistMutationAcknowledgements([
    { table: "notes", row: { id: note.id, revision: 3, updated_at: CREATED_AT, deleted_at: null } },
    { table: "cards", row: { id: card.id, revision: 3, updated_at: CREATED_AT, deleted_at: null } },
  ]);

  await repository.applyHydratedBodies({ notes: [{ ...note, revision: 2, content: withBack("Alt") }], cards: [{ ...card, revision: 2, ankiFlag: 2 }] });
  let graph = await repository.loadNoteGraph(note.id);
  assert.equal(graph?.note.content.fields[1].html, note.content.fields[1].html);
  assert.equal(graph?.cards[0].ankiFlag, card.ankiFlag);

  await repository.applyHydratedBodies({ notes: [{ ...note, revision: 4, content: withBack("Neu") }], cards: [{ ...card, revision: 4, ankiFlag: 2 }] });
  graph = await repository.loadNoteGraph(note.id);
  assert.equal(graph?.note.content.fields[1].html, "Neu");
  assert.equal(graph?.cards[0].ankiFlag, 2);

  // A conflict resolution for the cloud wins even over local edits that raised the revision past it.
  await repository.applyCloudPage({ table: "notes", reset: false, entities: [{ ...note, revision: 3, content: withBack("Cloud") }] });
  graph = await repository.loadNoteGraph(note.id);
  assert.equal(graph?.note.content.fields[1].html, "Cloud");
  repository.close();
});

test("eine Rücknahme folgt ihrer Bewertung auch bei vorauslaufender Simulationsuhr", async () => {
  const initialState = workspaceState(1);
  const repository = await openRepository(initialState);
  const result = answerVariant(initialState.decks[0], "card-0", null, "good", { now: "2099-01-01T08:00:00.000Z" });
  repository.recordReview(result);
  repository.undoReview(result, initialState.decks[0].cards.find((card) => card.id === "card-0")!);
  assert.deepEqual(repository.outbox.listPending().map((mutation) => mutation.type), ["review-atomic", "review-undo"]);
  await repository.flush();
  repository.close();
});

test("eine Bewertung aus einer alten Sitzung überschreibt keine neu gespeicherten Stapeleinstellungen", async () => {
  const userId = randomUUID();
  const initialState = workspaceState(1);
  const repository = await openRepository(initialState, userId);
  const staleSessionDeck = initialState.decks[0];
  const currentDeck = repository.getShellState().decks[0];
  const desiredRetention = 0.96;

  repository.saveDeckMetadata([{
    ...currentDeck,
    deckSettings: {
      ...currentDeck.deckSettings,
      schedulerProfile: {
        ...currentDeck.deckSettings.schedulerProfile,
        presetId: "custom",
        desiredRetention,
      },
    },
    updatedAt: "2026-08-20T07:59:00.000Z",
  }]);

  const result = answerVariant(staleSessionDeck, "card-0", null, "good", {
    now: "2026-08-20T08:00:00.000Z",
  });
  repository.recordReview(result);
  await repository.flush();

  assert.equal(repository.getShellState().decks[0].deckSettings.schedulerProfile.desiredRetention, desiredRetention);
  repository.close();

  const reopened = await openRepository(workspaceState(0), userId);
  assert.equal(reopened.getShellState().decks[0].deckSettings.schedulerProfile.desiredRetention, desiredRetention);
  reopened.close();
});

test("plant mehrere Karten in einer lokalen Transaktion neu", async () => {
  const repository = await openRepository(workspaceState());
  const before = (await repository.loadCardBody("card-0"))?.card;
  assert.ok(before);
  const result = await repository.rescheduleCards(["card-0", "card-1", "card-0"], new Map(["card-0", "card-1", "card-0"].map((id) => [id, "2026-08-24T04:00:00.000Z"])), "2026-08-21T10:00:00.000Z");
  assert.equal(result.length, 2);
  const after = (await repository.loadCardBody("card-0"))?.card;
  assert.equal(after?.study.dueAt, "2026-08-24T04:00:00.000Z");
  assert.deepEqual({ ...after?.study, dueAt: before.study.dueAt }, before.study);
  assert.equal(after?.studyRevision, before.studyRevision + 1);
  assert.equal(after?.revision, before.revision);
  const mutations = repository.outbox.listPending().filter((mutation) => mutation.type === "review-atomic");
  assert.equal(mutations.length, 2);
  assert.equal(mutations.every((mutation) => (mutation.payload as any).event.rating === "manual"), true);
  repository.close();
});

test("fehlende Karten brechen den gesamten Batch ab", async () => {
  const repository = await openRepository(workspaceState());
  const before = (await repository.loadCardBody("card-0"))?.card.study.dueAt;
  await assert.rejects(() => repository.rescheduleCards(["card-0", "fehlt"], new Map(["card-0", "fehlt"].map((id) => [id, "2026-08-24T04:00:00.000Z"])), "2026-08-21T10:00:00.000Z"), /nicht gefunden/);
  assert.equal((await repository.loadCardBody("card-0"))?.card.study.dueAt, before);
  assert.equal(repository.outbox.listPending().filter((mutation) => mutation.type === "review-atomic").length, 0);
  repository.close();
});

test("identische Termine erzeugen kein manuelles Ereignis", async () => {
  const repository = await openRepository(workspaceState(1));
  await repository.rescheduleCards(["card-0"], new Map(["card-0"].map((id) => [id, DUE_AT])), "2026-08-19T10:00:00.000Z");
  assert.equal(repository.outbox.listPending().filter((mutation) => mutation.type === "review-atomic").length, 0);
  repository.close();
});

test("Cachebereinigung schützt aktive Karten und noch nicht synchronisierte Reviews", async () => {
  const repository = await openRepository(workspaceState());
  try {
    await repository.rescheduleCards(["card-0"], new Map(["card-0"].map((id) => [id, "2026-08-24T04:00:00.000Z"])), "2026-08-21T10:00:00.000Z");
    const result = await repository.evictCachedCardBodies(Number.MAX_SAFE_INTEGER, ["card-1"]);
    assert.equal(result.evictedCount, 1);
    assert.ok(result.freedBytes > 0);
    assert.deepEqual(await repository.missingCardBodyIds(["card-0", "card-1", "card-2"]), ["card-2"]);
    assert.equal(await repository.loadCardBody("card-2"), null);
    assert.equal((await repository.loadCardBody("card-0"))?.card.study.dueAt, "2026-08-24T04:00:00.000Z");
    assert.equal(repository.outbox.listPending().filter((mutation) => mutation.type === "review-atomic").length, 1);
  } finally {
    repository.close();
  }
});

test("ausgesetzte Karten bleiben bei der Neuplanung ausgesetzt", async () => {
  const initialState = workspaceState(1);
  initialState.decks[0].cards[0].status = "suspended";
  const repository = await openRepository(initialState);
  await repository.rescheduleCards(["card-0"], new Map(["card-0"].map((id) => [id, "2026-08-24T04:00:00.000Z"])), "2026-08-21T10:00:00.000Z");
  assert.equal((await repository.loadCardBody("card-0"))?.card.status, "suspended");
  assert.equal((await repository.listCatalogPage("deck-idb")).items[0].reviewable, false);
  repository.close();
});

test("Offline-Neuplanungen bleiben nach erneutem Öffnen erhalten", async () => {
  const userId = randomUUID();
  const repository = await openRepository(workspaceState(1), userId);
  await repository.rescheduleCards(["card-0"], new Map(["card-0"].map((id) => [id, "2026-08-24T04:00:00.000Z"])), "2026-08-21T10:00:00.000Z");
  await repository.flush();
  repository.close();
  const reopened = await openRepository(workspaceState(0), userId);
  assert.equal((await reopened.loadCardBody("card-0"))?.card.study.dueAt, "2026-08-24T04:00:00.000Z");
  assert.equal(reopened.outbox.listPending().filter((mutation) => mutation.type === "review-atomic").length, 1);
  reopened.close();
});

test("manuelle Neuplanungen zählen nicht als Lernaktivität", async () => {
  const initialState = workspaceState(2);
  const repository = await openRepository(initialState);
  await repository.listDeckSummaries(SUMMARY_CONTEXT);

  await repository.rescheduleCards(["card-0"], new Map(["card-0"].map((id) => [id, "2026-08-24T04:00:00.000Z"])), "2026-08-21T10:00:00.000Z");
  repository.recordReview(answerVariant(initialState.decks[0], "card-1", null, "good", { now: "2026-08-21T10:00:00.000Z" }));
  await repository.flush();

  const result = await repository.listDeckSummaries(SUMMARY_CONTEXT);
  assert.equal(result.studyHeatmap.countsByDay.get("2026-08-21"), 1);
  repository.close();
});

test("Karten mit offenem Synchronisierungskonflikt werden nicht zum Lernen geladen", async () => {
  const userId = randomUUID();
  const repository = await openRepository(workspaceState(3), userId);

  await repository.setSyncConflicts([{ cardId: "card-0" }, { entityTable: "notes", entityId: "note-1", noteId: "note-1" }]);

  assert.deepEqual([...repository.getSyncConflictCardIds()].sort(), ["card-0", "card-1"]);
  const session = await repository.loadReviewSession(["deck-idb"], { now: "2026-08-21T12:00:00.000Z", timeZone: "UTC" });
  assert.deepEqual(session.cards.map(({ card }) => card.id), ["card-2"]);
  assert.deepEqual(session.notes.map((note) => note.id), ["note-2"]);
  const requested = await repository.loadReviewSession(["deck-idb"], { now: "2026-08-21T12:00:00.000Z", timeZone: "UTC", cardIds: ["card-0", "card-2"] });
  assert.deepEqual(requested.cards.map(({ card }) => card.id), ["card-2"], "Auch angefragte Karten bleiben bei einem Konflikt gesperrt.");
  repository.close();

  const reopened = await openRepository(workspaceState(0), userId);
  assert.deepEqual([...reopened.getSyncConflictCardIds()].sort(), ["card-0", "card-1"]);
  await reopened.setSyncConflicts([]);
  assert.equal((await reopened.loadReviewSession(["deck-idb"], { now: "2026-08-21T12:00:00.000Z", timeZone: "UTC" })).cards.length, 3);
  reopened.close();
});

test("Tageszähler ziehen Geschwister heute beantworteter Inhalte ab, wenn der Stapel der Antwort begräbt", async () => {
  async function newCountsAfterAnswer(buryNewSiblings: boolean) {
    const shared = basicGraph("deck-a", 0, { reverseDeckId: "deck-b" });
    const other = basicGraph("deck-a", 1);
    const deckB = createCoreDeck({ id: "deck-b", name: "B", source: "manual", cards: [shared.cards[1]], deckSettings: { buryNewSiblings } });
    const repository = await openRepository(state([
      createCoreDeck({ id: "deck-a", name: "A", source: "manual", cards: [shared.cards[0], other.cards[0]] }),
      deckB,
    ], [shared.note, other.note]));
    await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [], reset: false, cursor: 0 }]);
    await repository.completeCatalogReconciliation();
    repository.recordReview(answerVariant(deckB, "card-0-reverse", null, "good", { now: "2026-08-21T10:00:00.000Z" }));
    await repository.flush();
    const { summaries } = await repository.listDeckSummaries(SUMMARY_CONTEXT);
    repository.close();
    return [summaries.get("deck-a")?.dailyProgress.newCount, summaries.get("deck-a")?.startableCount, summaries.get("deck-a")?.inventory.dueCards];
  }
  assert.deepEqual(await newCountsAfterAnswer(false), [2, 2, 0]);
  assert.deepEqual(await newCountsAfterAnswer(true), [1, 1, 0], "Das neue Geschwister in Stapel A wartet bis morgen.");
});

test("das Lernfenster liefert heute beantwortete Karten samt Geschwistern anderer Stapel nur bei aktivem Begraben", async () => {
  const repository = await openRepository(twoDeckState());
  const deckB = createCoreDeck({ id: "deck-b", name: "B", source: "manual", cards: [basicGraph("deck-a", 0, { reverseDeckId: "deck-b" }).cards[1]] });
  repository.recordReview(answerVariant(deckB, "card-0-reverse", null, "good", { now: "2026-08-21T10:00:00.000Z" }));
  await repository.flush();

  const options = { now: "2026-08-21T12:00:00.000Z", timeZone: "UTC" };
  assert.deepEqual((await repository.loadReviewSession(["deck-a"], options)).answeredToday, []);
  const session = await repository.loadReviewSession(["deck-a"], { ...options, answeredSiblings: true });
  assert.deepEqual(session.cards.map(({ card }) => card.id), ["card-0", "card-1"]);
  assert.deepEqual(session.answeredToday, [{ cardId: "card-0-reverse", noteId: "note-0", deckId: "deck-b" }]);
  const nextDay = await repository.loadReviewSession(["deck-a"], { ...options, now: "2026-08-22T12:00:00.000Z", answeredSiblings: true });
  assert.deepEqual(nextDay.answeredToday, []);
  repository.close();
});

test("eine Änderung an einem noch nicht gesendeten Stapel bleibt ein Cloud-Insert", async () => {
  const userId = randomUUID();
  const repository = await openRepository(workspaceState(0), userId);
  const created = createCoreDeck({ id: "deck-new", name: "Neu", source: "manual", cards: [] });
  repository.saveDeckMetadata([created]);
  const [saved] = repository.saveDeckMetadata([{ ...repository.getShellState().decks.find((deck) => deck.id === "deck-new")!, name: "Umbenannt", updatedAt: "2099-01-01T00:00:00.000Z" }]);
  await repository.flush();

  const pending = repository.outbox.listPending().filter((mutation) => mutation.entityId === "deck-new");
  assert.equal(saved.name, "Umbenannt");
  assert.equal(pending.length, 1);
  assert.equal(pending[0].baseRevision, null);
  assert.equal(((await repository.outbox.readEntities(pending)).get(pending[0].id) as any).name, "Umbenannt");
  repository.close();

  const reopened = await openRepository(workspaceState(0), userId);
  assert.deepEqual(reopened.outbox.listPending().filter((mutation) => mutation.entityId === "deck-new").map((mutation) => mutation.baseRevision), [null]);
  reopened.close();
});

test("Anki-Vorlagen aus dem Katalog-Delta liegen lokal vor; Löschungen entfernen sie, ungesendete Importe bleiben", async () => {
  const repository = await openRepository(workspaceState(0));
  const source = (id: string, css: string, deletedAt: string | null = null) => ({
    id, ankiNotetypeId: `anki-${id}`, name: "Pokémon", translator: { id: "generic", version: 3 }, kind: 0, originalStockKind: 0, css,
    fields: [{ name: "Name", ordinal: 0 }], templates: [{ name: "Karte 1", ordinal: 0, front: "{{Name}}", back: "{{Name}}", targetDeckId: null }],
    config: {}, revision: 1, updatedAt: CREATED_AT, deletedAt,
  });
  await repository.commitImportGraph(importGraph([{ kind: "note-type-sources", values: [source("lokal", ".lokal{}")] }]), { deckSettings: {}, reimportTargets: { notes: [], cards: [], noteTypeSources: [] } });

  await repository.applyCloudCatalogPages([{ table: "note_type_sources", entities: [source("vorlage", ".card{}.meta{}"), source("lokal", ".cloud{}")], reset: false, cursor: 1 }]);
  assert.equal((await repository.loadNoteTypeSource("vorlage"))?.css, ".card{}.meta{}");
  assert.equal(await repository.loadNoteTypeSource("vorlage"), await repository.loadNoteTypeSource("vorlage"), "Eine unveränderte Vorlage bleibt dasselbe Objekt");
  assert.equal((await repository.loadNoteTypeSource("lokal"))?.css, ".lokal{}", "Ein noch nicht gesendeter Import bleibt maßgeblich");

  await repository.applyCloudCatalogPages([{ table: "note_type_sources", entities: [source("vorlage", ".card{}", CREATED_AT)], reset: false, cursor: 2 }]);
  assert.equal(await repository.loadNoteTypeSource("vorlage"), null);
  repository.close();
});

function importedNote(id: string, ankiGuid: string, front: string, { reverse = false, contentRevision = 1 } = {}) {
  const created = createBasicNote("deck-anki", front, "Antwort", { reverse, createdAt: CREATED_AT });
  const note: Note = { ...created.note, id, source: "anki-apkg", ankiGuid, contentRevision, importedContentRevision: 1 };
  return { note, cards: created.cards.map((card) => ({ ...card, noteId: id })) };
}

function importGraph(chunks: Iterable<ImportGraphChunk> | (() => Iterable<ImportGraphChunk> | AsyncIterable<ImportGraphChunk>), cardCount = 0): ImportCommitGraph {
  const counts = { deckCount: 1, noteCount: 0, cardCount, reviewEventCount: 0, mediaCount: 0, ankiGuids: [] };
  return createInProcessImportGraph(counts, typeof chunks === "function" ? chunks : () => chunks);
}

test("ein Sync wartet auf den laufenden Import, Schreibvorgänge der Replica nicht", async () => {
  const repository = await openRepository(workspaceState(0));
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  const committed = repository.commitImportGraph(importGraph(async function* () {
    yield { kind: "decks", decks: [{ id: "import-deck", ankiDeckId: "anki-deck", name: "Anki", hierarchyPath: ["Anki"], parentDeckId: null }] } satisfies ImportGraphChunk;
    await gate;
  }), { deckSettings: {} });
  let flushed = false;
  await new Promise((resolve) => setTimeout(resolve, 20));
  const flush = repository.flush().then(() => { flushed = true; });
  await repository.saveNoteGraphs([{ previous: null, next: basicGraph("deck-0", 99) }]);
  assert.equal(flushed, false);

  open();
  await committed;
  await flush;
  assert.equal(flushed, true);
  repository.close();
});

test("ein Bibliotheksstapel bringt seine Stapelfarben mit; Anki-Stapel ohne Darstellung erhalten den Standard", async () => {
  const repository = await openRepository(workspaceState(0));
  await repository.commitImportGraph(importGraph([{ kind: "decks", decks: [
    { id: "library-root", ankiDeckId: "library-root", name: "Bibliothek", hierarchyPath: ["Bibliothek"], parentDeckId: null },
    { id: "library-child", ankiDeckId: "library-child", name: "Europa", hierarchyPath: ["Bibliothek", "Europa"], parentDeckId: "library-root", appearance: { iconKey: "globe", iconColor: "#3b7dd8" } },
  ] }]), { deckSettings: {}, reimportTargets: { notes: [], cards: [], noteTypeSources: [] } });

  const appearances = Object.fromEntries(repository.getShellState().decks.map((deck) => [deck.name, deck.deckSettings.appearance]));
  assert.deepEqual(appearances.Europa, { iconKey: "globe", iconColor: "#3b7dd8" });
  assert.deepEqual(appearances.Bibliothek, { iconKey: "book-open", iconColor: "#6f7e9e" });
  repository.close();
});

test("neue Unterstapel eines Reimports übernehmen den Pfad ihres lokal verschobenen Oberstapels", async () => {
  const root = createCoreDeck({ id: "deck-root", name: "Vorklinik", source: "anki-apkg", ankiDeckId: "anki-root" });
  const moved = createCoreDeck({ id: "deck-moved", name: "Bewegungsapparat", source: "anki-apkg", ankiDeckId: "anki-moved", hierarchyPath: ["Bewegungsapparat"] });
  const repository = await openRepository(state([root, moved], []));
  const reimport = (suffix: string) => repository.commitImportGraph(importGraph([{ kind: "decks", decks: [
    { id: `root-${suffix}`, ankiDeckId: "anki-root", name: "Vorklinik", hierarchyPath: ["Vorklinik"], parentDeckId: null },
    { id: `moved-${suffix}`, ankiDeckId: "anki-moved", name: "Bewegungsapparat", hierarchyPath: ["Vorklinik", "Bewegungsapparat"], parentDeckId: `root-${suffix}` },
    { id: `child-${suffix}`, ankiDeckId: null, name: "Muskeltrainer", hierarchyPath: ["Vorklinik", "Bewegungsapparat", "Muskeltrainer"], parentDeckId: `moved-${suffix}` },
    { id: `grandchild-${suffix}`, ankiDeckId: "anki-impp", name: "IMPP", hierarchyPath: ["Vorklinik", "Bewegungsapparat", "Muskeltrainer", "IMPP"], parentDeckId: `child-${suffix}` },
  ] }]), { deckSettings: {}, reimportTargets: { notes: [], cards: [], noteTypeSources: [] } });

  await reimport("first");
  const paths = () => Object.fromEntries(repository.getShellState().decks.map((deck) => [deck.name, `${deck.parentDeckId}:${deck.hierarchyPath.join("::")}`]));
  assert.deepEqual(paths(), {
    Vorklinik: "null:Vorklinik",
    Bewegungsapparat: "null:Bewegungsapparat",
    Muskeltrainer: "deck-moved:Bewegungsapparat::Muskeltrainer",
    IMPP: "child-first:Bewegungsapparat::Muskeltrainer::IMPP",
  });
  assert.deepEqual(
    (await pendingEntityMutations(repository)).filter((mutation) => mutation.table === "decks").map((mutation) => mutation.entity.hierarchyPath.join("::")).sort(),
    ["Bewegungsapparat::Muskeltrainer", "Bewegungsapparat::Muskeltrainer::IMPP"],
  );

  const second = await reimport("second");
  assert.deepEqual(second.decks.map((deck) => deck.id).sort(), ["child-first", "deck-moved", "deck-root", "grandchild-first"], "ein Stapel ohne Anki-ID wird an seiner Baumposition wiedererkannt");
  repository.close();
});

test("Reimport behält lokale Bearbeitungen, erkennt Karten an der Anki-Karten-ID und zählt fehlende Karten", async () => {
  const edited = importedNote("note-edited", "guid-edited", "Lokal bearbeitet", { reverse: true, contentRevision: 2 });
  edited.cards = edited.cards.map((card) => ({ ...card, id: `card-edited-${card.promptKey}`, ankiCardId: card.promptKey === "forward" ? "anki-a1" : "anki-a2" }));
  const plain = importedNote("note-plain", "guid-plain", "Alte Paketfrage");
  plain.cards = plain.cards.map((card) => addCardVariant({ ...card, id: "card-plain", ankiCardId: "anki-p1" }, { id: "variant-plain", front: "Umformuliert", back: "Antwort" }));
  const deck = createCoreDeck({ id: "deck-anki", name: "Anki", source: "anki-apkg", ankiDeckId: "anki-deck-1", cards: [...edited.cards, ...plain.cards] });
  const repository = await openRepository(state([deck], [edited.note, plain.note]));
  const cloud = importedNote("note-cloud", "guid-cloud", "Alte Cloudfrage");

  const incomingEdited = importedNote("incoming-edited", "guid-edited", "Paketfrage");
  const incomingPlain = importedNote("incoming-plain", "guid-plain", "Neue Paketfrage", { reverse: true });
  const incomingCloud = importedNote("incoming-cloud", "guid-cloud", "Neue Cloudfrage");
  const incomingCards: Card[] = [
    { ...incomingEdited.cards[0], id: "incoming-a1", deckId: "import-deck", promptKey: "umbenannte-vorlage", ankiCardId: "anki-a1" },
    ...incomingPlain.cards.map((card) => ({ ...card, id: `incoming-${card.promptKey}`, deckId: "import-deck", ankiCardId: card.promptKey === "forward" ? "anki-p1" : "anki-p2" })),
    { ...incomingCloud.cards[0], id: "incoming-c1", deckId: "import-deck", promptKey: "umbenannte-vorlage", ankiCardId: "anki-c1" },
  ];
  const result = await repository.commitImportGraph(importGraph([
    { kind: "decks", decks: [{ id: "import-deck", ankiDeckId: "anki-deck-1", name: "Anki", hierarchyPath: ["Anki"], parentDeckId: null }] },
    { kind: "notes", notes: [incomingEdited.note, incomingPlain.note, incomingCloud.note], noteSources: [], cards: incomingCards },
    { kind: "reviews", values: [{ id: "import-review", cardId: "incoming-a1", rating: "good", answeredAt: "2026-08-18T10:00:00.000Z", responseTimeMs: 1_000, schedulerBefore: {}, schedulerAfter: {}, flags: {} }] },
  ]), {
    deckSettings: {},
    reimportTargets: {
      notes: [cloud.note],
      cards: [{ id: "card-cloud", noteId: "note-cloud", deckId: "deck-anki", promptKey: "forward", ankiCardId: "anki-c1" }],
      noteTypeSources: [],
    },
  });

  assert.equal(result.keptLocalEdits, 1);
  assert.equal(result.missingInPackage, 1, "nur die nicht mehr enthaltene Rückrichtung des bearbeiteten Inhalts fehlt");
  assert.deepEqual(result.decks.map((entry) => entry.id), ["deck-anki"]);
  assert.deepEqual(result.scope.reviewEventIds, [], "wie in Anki bekommen vorhandene Karten keinen Verlauf aus dem Paket");
  assert.equal(result.scope.cardIds.includes("card-plain"), false, "eine behaltene Karte mit veralteter Variante gehört nicht zur Importprüfung");

  const keptGraph = await repository.loadNoteGraph("note-edited");
  assert.equal(keptGraph?.note.content.fields[0].html, "Lokal bearbeitet");
  assert.equal(keptGraph?.note.contentRevision, 2);
  assert.deepEqual(keptGraph?.cards.map((card) => card.id).sort(), ["card-edited-forward", "card-edited-reverse"]);

  const plainGraph = await repository.loadNoteGraph("note-plain");
  assert.equal(plainGraph?.note.content.fields[0].html, "Neue Paketfrage");
  assert.deepEqual([plainGraph?.note.contentRevision, plainGraph?.note.importedContentRevision, plainGraph?.note.revision], [2, 2, 2]);
  assert.deepEqual(plainGraph?.cards.map((card) => `${card.id}@${card.deckId}`).sort(), ["card-plain@deck-anki", "incoming-reverse@deck-anki"]);
  const plainVariant = plainGraph?.cards.find((card) => card.id === "card-plain")?.variants[0];
  assert.deepEqual([plainVariant?.isActive, plainVariant?.meta.outdated], [false, true], "die geänderte Paketfrage macht die Variante veraltet wie eine Bearbeitung");

  const [cloudNote] = await repository.loadNotes(["note-cloud"]);
  assert.equal(cloudNote.content.fields[0].html, "Neue Cloudfrage");
  assert.equal(await repository.loadCardBody("incoming-c1"), null, "die Cloudkarte wurde über die Anki-Karten-ID erkannt und nicht neu angelegt");
  assert.equal(await repository.loadCardBody("incoming-a1"), null);

  assert.equal(repository.outbox.listPending().some((mutation) => mutation.table === "review_events"), false);
  repository.close();
});

test("Reimport wie in Anki: eine ältere Notiz im Paket ändert nichts, ein neuer Notiztyp ersetzt den unbearbeiteten Inhalt", async () => {
  const stored = importedNote("note-newer", "guid-newer", "Neuere Fassung");
  stored.note = { ...stored.note, importedAnkiModifiedAt: "2026-11-01T10:00:00.000Z", importedTags: ["Neu"], content: { ...stored.note.content, tags: ["Neu"] } };
  stored.cards = stored.cards.map((card) => ({ ...card, id: "card-newer", ankiCardId: "anki-n1" }));
  const typed = importedNote("note-type", "guid-type", "Gleiche Frage");
  typed.note = { ...typed.note, noteTypeSourceId: "type-old" };
  typed.cards = typed.cards.map((card) => ({ ...card, id: "card-type", ankiCardId: "anki-t1" }));
  const deck = createCoreDeck({ id: "deck-anki", name: "Anki", source: "anki-apkg", ankiDeckId: "anki-deck-1", cards: [...stored.cards, ...typed.cards] });
  const repository = await openRepository(state([deck], [stored.note, typed.note]));

  const older = importedNote("incoming-older", "guid-newer", "Ältere Fassung", { reverse: true });
  older.note = { ...older.note, importedAnkiModifiedAt: "2026-10-01T10:00:00.000Z", importedTags: ["Alt"], content: { ...older.note.content, tags: ["Alt"] } };
  const retyped = importedNote("incoming-type", "guid-type", "Gleiche Frage");
  retyped.note = { ...retyped.note, noteTypeSourceId: "type-new", importedAnkiModifiedAt: "2026-11-02T10:00:00.000Z" };
  const result = await repository.commitImportGraph(importGraph([
    { kind: "decks", decks: [{ id: "import-deck", ankiDeckId: "anki-deck-1", name: "Anki", hierarchyPath: ["Anki"], parentDeckId: null }] },
    {
      kind: "notes",
      notes: [older.note, retyped.note],
      noteSources: [{ noteId: "incoming-older", noteTypeSourceId: "type-old", fields: ["Ältere Fassung", "Antwort"] }, { noteId: "incoming-type", noteTypeSourceId: "type-new", fields: ["Gleiche Frage", "Antwort"] }],
      cards: [
        ...older.cards.map((card) => ({ ...card, id: `incoming-older-${card.promptKey}`, deckId: "import-deck", ankiCardId: card.promptKey === "forward" ? "anki-n1" : "anki-n2" })),
        { ...retyped.cards[0], id: "incoming-type-forward", deckId: "import-deck", ankiCardId: "anki-t1" },
      ],
    },
  ]), { deckSettings: {} });

  assert.equal(result.olderInPackage, 1);
  const kept = await repository.loadNoteGraph("note-newer");
  assert.deepEqual([kept?.note.content.fields[0].html, kept?.note.content.tags, kept?.note.revision], ["Neuere Fassung", ["Neu"], stored.note.revision]);
  assert.deepEqual(kept?.cards.map((card) => card.id), ["card-newer"], "die Rückrichtung der älteren Notiz entsteht nicht");
  const replaced = await repository.loadNoteGraph("note-type");
  assert.deepEqual([replaced?.note.noteTypeSourceId, replaced?.note.importedAnkiModifiedAt, replaced?.note.contentRevision], ["type-new", "2026-11-02T10:00:00.000Z", 2]);
  assert.deepEqual(replaced?.cards.map((card) => card.id), ["card-type"], "die Karte behält ihre ID und damit ihren Lernstand");
  assert.deepEqual((await pendingEntityMutations(repository)).filter((mutation) => mutation.table === "note_sources").map((mutation) => mutation.entityId), ["note-type"], "die ältere Notiz überschreibt ihre Rohfelder nicht");
  repository.close();
});

test("ein unterbrochener Import bleibt vermerkt; dieselbe Datei setzt ihn fort und übernimmt auch den Verlauf schon übernommener Karten", async () => {
  const repository = await openRepository(state([], []));
  const first = importedNote("incoming-first", "guid-first", "Erste Frage");
  const second = importedNote("incoming-second", "guid-second", "Zweite Frage");
  const deckChunk: ImportGraphChunk = { kind: "decks", decks: [{ id: "import-deck", ankiDeckId: "anki-deck-1", name: "Anki", hierarchyPath: ["Anki"], parentDeckId: null }] };
  const firstChunk: ImportGraphChunk = { kind: "notes", notes: [first.note], noteSources: [], cards: [{ ...first.cards[0], id: "card-first", deckId: "import-deck", ankiCardId: "anki-1" }] };
  const secondChunk: ImportGraphChunk = { kind: "notes", notes: [second.note], noteSources: [], cards: [{ ...second.cards[0], id: "card-second", deckId: "import-deck", ankiCardId: "anki-2" }] };
  const reviews: ImportGraphChunk = { kind: "reviews", values: [{ id: "review-first", cardId: "card-first", rating: "good", answeredAt: "2026-08-18T10:00:00.000Z", responseTimeMs: 1_000, schedulerBefore: {}, schedulerAfter: {}, flags: {} }] };
  const source = { fileName: "Anki.apkg", fileSize: 1_234 };
  const graph = (chunks: ImportGraphChunk[], interruptAfter = Infinity) => importGraph(function* () {
    for (const [index, chunk] of chunks.entries()) {
      if (index === interruptAfter) throw new Error("Tab geschlossen");
      yield chunk;
    }
  }, 2);

  await assert.rejects(repository.commitImportGraph(graph([deckChunk, firstChunk, secondChunk, reviews], 2), { deckSettings: {}, source }));
  assert.deepEqual(await repository.getInterruptedImport(), { ...source, deckIds: ["import-deck"], cardCount: 2, committedCards: 1 });

  const resumed = await repository.commitImportGraph(graph([deckChunk, firstChunk, secondChunk, reviews]), { deckSettings: {}, source, resume: true });
  assert.deepEqual(resumed.scope.cardIds, ["card-second"]);
  assert.deepEqual(resumed.scope.reviewEventIds, ["review-first"], "die schon übernommene Karte erhält ihren Verlauf");
  assert.equal(await repository.getInterruptedImport(), null);

  await assert.rejects(repository.commitImportGraph(graph([{ ...deckChunk, decks: [{ ...deckChunk.decks[0], id: "other-deck", ankiDeckId: "anki-deck-2", name: "Andere" }] }, firstChunk], 1), { deckSettings: {}, source: { fileName: "Andere.apkg", fileSize: 99 } }));
  assert.equal((await repository.getInterruptedImport())?.fileName, "Andere.apkg");
  await repository.deleteDeckTree("other-deck");
  assert.equal(await repository.getInterruptedImport(), null);
  repository.close();
});

test("Reimport führt Tags dreiseitig zusammen, auch bei lokal bearbeitetem Inhalt; Flagge und Lernbremse bleiben", async () => {
  const edited = importedNote("note-tags", "guid-tags", "Lokal bearbeitet", { contentRevision: 2 });
  edited.note = { ...edited.note, importedTags: ["#AK::Alt", "Entfällt", "Gelöscht"], content: { ...edited.note.content, tags: ["#AK::Alt", "Entfällt", "Eigen"] } };
  edited.cards = edited.cards.map((card) => ({ ...card, id: "card-tags", ankiCardId: "anki-t1", ankiFlag: 3, study: { ...card.study, leechedAt: "2026-08-01T00:00:00.000Z" } }));
  const unedited = importedNote("note-only-tags", "guid-only-tags", "Unverändert");
  unedited.note = { ...unedited.note, importedTags: ["A"], content: { ...unedited.note.content, tags: ["A"] } };
  unedited.cards = unedited.cards.map((card) => ({ ...card, id: "card-only-tags", ankiCardId: "anki-u1" }));
  const deck = createCoreDeck({ id: "deck-anki", name: "Anki", source: "anki-apkg", ankiDeckId: "anki-deck-1", cards: [...edited.cards, ...unedited.cards] });
  const repository = await openRepository(state([deck], [edited.note, unedited.note]));

  const incoming = importedNote("incoming-tags", "guid-tags", "Paketfrage");
  incoming.note = { ...incoming.note, importedTags: ["#ak::alt", "Gelöscht", "Neu"], content: { ...incoming.note.content, tags: ["#ak::alt", "Gelöscht", "Neu"] } };
  const incomingUnedited = importedNote("incoming-only-tags", "guid-only-tags", "Unverändert");
  incomingUnedited.note = { ...incomingUnedited.note, importedTags: ["A", "B"], content: { ...incomingUnedited.note.content, tags: ["A", "B"] } };
  await repository.commitImportGraph(importGraph([
    { kind: "decks", decks: [{ id: "import-deck", ankiDeckId: "anki-deck-1", name: "Anki", hierarchyPath: ["Anki"], parentDeckId: null }] },
    { kind: "notes", notes: [incoming.note, incomingUnedited.note], noteSources: [], cards: [
      { ...incoming.cards[0], id: "incoming-t1", deckId: "import-deck", ankiCardId: "anki-t1" },
      { ...incomingUnedited.cards[0], id: "incoming-u1", deckId: "import-deck", ankiCardId: "anki-u1" },
    ] },
  ]), { deckSettings: {}, reimportTargets: { notes: [], cards: [], noteTypeSources: [] } });

  const merged = await repository.loadNoteGraph("note-tags");
  assert.deepEqual(merged?.note.content.tags, ["#AK::Alt", "Eigen", "Neu"], "lokal entfernt bleibt entfernt, im Paket entfallen geht, neu kommt dazu");
  assert.deepEqual(merged?.note.importedTags, ["#ak::alt", "Gelöscht", "Neu"]);
  assert.equal(merged?.note.content.fields[0].html, "Lokal bearbeitet");
  assert.equal(merged?.note.contentRevision, 2);
  assert.deepEqual([merged?.cards[0].ankiFlag, merged?.cards[0].study.leechedAt], [3, "2026-08-01T00:00:00.000Z"]);

  const tagsOnly = await repository.loadNoteGraph("note-only-tags");
  assert.deepEqual(tagsOnly?.note.content.tags, ["A", "B"]);
  assert.deepEqual([tagsOnly?.note.contentRevision, tagsOnly?.note.importedContentRevision, tagsOnly?.note.revision], [1, 1, 2]);
  repository.close();
});

test("manuelle Lernstandsänderungen reisen als manuelle Ereignisse; Rückgängig stellt den Lernstand wieder her", async () => {
  const repository = await openRepository(workspaceState(2));
  const [leeched] = await repository.setCardsLeech(["card-0"], "2026-08-21T09:00:00.000Z", "2026-08-21T09:00:00.000Z");
  await repository.buryCards(["card-1"], true, "2026-08-21T09:05:00.000Z");
  const [reset] = await repository.resetCards(["card-0"], "2026-08-21T09:10:00.000Z");
  assert.equal(reset.study.leechedAt, null);
  assert.deepEqual(await repository.listCatalogPage("deck-idb", { query: "tag:leech" }).then((page) => page.items.map((entry) => entry.id)), []);
  await repository.restoreCardStudies(new Map([["card-0", leeched.study]]), "2026-08-21T09:15:00.000Z");
  assert.deepEqual(await repository.resetCards(["card-1"], "2026-08-21T09:20:00.000Z").then((cards) => cards.map((card) => card.studyRevision)), [1], "eine neue Karte bleibt unverändert");

  assert.deepEqual((await repository.listCardReviewEvents("card-0")).map((event) => [event.rating, event.flags.kind]), [
    ["manual", "manual_leech"], ["manual", "manual_reset"], ["manual", "manual_restore"],
  ]);
  assert.deepEqual((await repository.listCardReviewEvents("card-1")).map((event) => event.flags.kind), ["manual_bury"]);
  assert.equal(repository.outbox.listPending().filter((mutation) => mutation.type === "review-atomic").length, 4);
  assert.deepEqual(await repository.listCatalogPage("deck-idb", { query: "tag:leech" }).then((page) => page.items.map((entry) => entry.id)), ["card-0"]);
  repository.close();
});

test("der Index liefert jede Seite direkt, auch stapelübergreifend als eine Liste (KV3)", async () => {
  const repository = await openRepository(twoDeckState());
  const page = (scope: string | string[], number: number, pageSize: number, query = "") => repository.listCardPage(scope, { page: number, pageSize, query });
  const all = await page(["deck-a", "deck-b"], 0, 10);
  assert.deepEqual(all.items.map((entry) => entry.id), ["card-0", "card-0-reverse", "card-1"], "nach Sortierfeld über beide Stapel");
  assert.equal(all.totalCount, 3);
  const second = await page(["deck-a", "deck-b"], 1, 2);
  assert.deepEqual([second.page, second.items.map((entry) => entry.id), second.hasMore], [1, ["card-1"], false], "Seite 2 ohne die Seiten davor");
  assert.deepEqual((await page(["deck-b"], 0, 10, "frage")).items.map((entry) => entry.id), ["card-0-reverse"]);
  assert.deepEqual((await page("deck-a", 5, 2)).items, [], "hinter dem Ende ist die Seite leer");
  repository.close();
});

test("ein Stapel liefert vor und nach dem Laden des Index dieselben Seiten", async () => {
  const repository = await openRepository(workspaceState(25));
  const sorts = [
    { field: "sortField", direction: "asc" },
    { field: "nextStudyDate", direction: "desc" },
    { field: "variants", direction: "asc" },
  ] as const;
  const pages = (scope: string | string[]) => Promise.all(sorts.map(async (sort) => [
    await repository.listCardPage(scope, { page: 2, pageSize: 10, sort }),
    await repository.listCardPage(scope, { page: 0, pageSize: 10, sort }),
    await repository.listCardPage(scope, { page: 1, pageSize: 10, sort }),
  ]));
  const keyset = await pages("deck-idb");
  assert.deepEqual(await pages(["deck-idb"]), keyset);
  assert.deepEqual(keyset[0].map((page) => [page.page, page.items.length, page.totalCount, page.hasMore]), [[2, 5, 25, false], [0, 10, 25, true], [1, 10, 25, true]]);
  await repository.prepareCardSearch();
  assert.deepEqual(await pages("deck-idb"), keyset);
  repository.close();
});

test("vor dem Laden des Index folgen die Seiten eines Stapels einer Löschung und der Seitengröße", async () => {
  const repository = await openRepository(workspaceState(25));
  const ids = async (page: number, pageSize: number) => (await repository.listCardPage("deck-idb", { page, pageSize })).items.map((entry) => entry.id);
  const before = [...await ids(0, 10), ...await ids(1, 10), ...await ids(2, 10)];
  assert.deepEqual(await ids(1, 5), before.slice(5, 10), "eine andere Seitengröße nutzt nicht die Grenzen der vorigen");

  const graph = await repository.loadNoteGraph((await repository.loadCardBody(before[0]))!.note.id);
  const deleted = planNoteDeletion(graph!.note, graph!.cards);
  await repository.saveNoteGraphs([{ previous: graph, next: { note: deleted.note, cards: deleted.cards } }]);

  assert.deepEqual(await ids(1, 10), before.slice(11, 21), "nach der Löschung beginnt Seite 2 an ihrer neuen Stelle");
  repository.close();
});

test("der lokale Katalog führt den Lernverlauf fort und behält ihn bei Inhaltsänderungen", async () => {
  const initialState = workspaceState(2);
  const repository = await openRepository(initialState);
  const ids = (query: string) => repository.listCatalogPage("deck-idb", { query, searchContext: { todayStart: Date.parse("2026-08-21T00:00:00.000Z") } })
    .then((page) => page.items.map((entry) => entry.id).sort());

  repository.recordReview(answerVariant(initialState.decks[0], "card-0", null, "again", { now: "2026-08-21T10:00:00.000Z" }));
  await repository.rescheduleCards(["card-1"], new Map(["card-1"].map((id) => [id, "2026-08-30T04:00:00.000Z"])), "2026-08-21T10:05:00.000Z");
  assert.deepEqual(await ids("rated:1:1"), ["card-0"]);
  assert.deepEqual(await ids("introduced:1"), ["card-0"]);
  assert.deepEqual(await ids("resched:1"), ["card-1"], "eine Neuplanung ist keine Antwort");
  assert.deepEqual(await ids("rated:1"), ["card-0"]);
  assert.deepEqual(await ids("added:1"), [], "angelegt am 19. August");
  assert.deepEqual(await ids("added:3 is:reveal prop:reps<1"), ["card-1"]);
  await repository.buryCards(["card-0"], true, "2026-08-21T10:10:00.000Z");
  assert.deepEqual(await ids("is:buried"), ["card-0"]);
  await repository.buryCards(["card-0"], false, "2026-08-21T10:15:00.000Z");
  assert.deepEqual(await ids("is:buried"), [], "wieder hervorgeholt");

  const graph = (await repository.loadNoteGraph("note-0"))!;
  const plan = planNoteContentChange(graph, {
    ...graph.note.content,
    fields: graph.note.content.fields.map((field) => field.id === "front" ? { ...field, html: "Neue Frage" } : field),
  });
  await repository.saveNoteGraphs([{ previous: graph, next: { note: plan.note, cards: plan.keptCards } }]);
  assert.deepEqual(await ids("rated:1:1 edited:1"), ["card-0"], "die Bearbeitung behält den Verlauf");
  repository.close();
});

test("das lokale Tag-Verzeichnis liest die Inhalte der Replik", async () => {
  const graph = basicGraph("deck-tags", 0);
  const note: Note = { ...graph.note, content: { ...graph.note.content, tags: ["#AK::Herz"] }, importedTags: ["#AK::Herz"] };
  const repository = await openRepository(state([createCoreDeck({ id: "deck-tags", name: "Tags", source: "manual", cards: graph.cards })], [note]));
  assert.deepEqual(await repository.listTagDirectory(), [{ tag: "#AK::Herz", noteCount: 1, importedCount: 1 }]);
  assert.deepEqual(await repository.listCatalogPage("deck-tags", { query: "tag:#ak" }).then((page) => page.items.map((entry) => entry.id)), ["card-0"]);
  repository.close();
});

test("die Suche über den Index ordnet und blättert wie der Katalog ohne Suche", async () => {
  const repository = await openRepository(workspaceState(60));
  for (const sort of [
    { field: "sortField", direction: "asc" },
    { field: "sortField", direction: "desc" },
    { field: "nextStudyDate", direction: "asc" },
    { field: "variants", direction: "desc" },
  ] as const) {
    const unfiltered = [];
    const searched = [];
    for (let cursor = null as { sortValue: string; id: string } | null, first = true; first || cursor; first = false) {
      const page = await repository.listCatalogPage("deck-idb", { sort, cursor });
      unfiltered.push(...page.items.map((entry) => entry.id));
      cursor = page.nextCursor;
    }
    for (let cursor = null as { sortValue: string; id: string } | null, first = true; first || cursor; first = false) {
      const page = await repository.listCatalogPage("deck-idb", { sort, cursor, query: "frage", includeTotal: true });
      assert.equal(page.totalCount, 60);
      searched.push(...page.items.map((entry) => entry.id));
      cursor = page.nextCursor;
    }
    assert.equal(searched.length, 60, `${sort.field} ${sort.direction}`);
    assert.deepEqual(searched, unfiltered, `${sort.field} ${sort.direction}`);
  }
  repository.close();
});

test("die Suche folgt Katalogänderungen nach ihrem ersten Aufbau", async () => {
  const repository = await openRepository(workspaceState(3));
  const search = () => repository.listCatalogPage("deck-idb", { query: "frage 1" }).then((page) => page.items.map((entry) => entry.id));
  assert.deepEqual(await search(), ["card-1"]);
  const [entry] = (await repository.listCatalogPage("deck-idb", { query: "frage 1" })).items;
  await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [{ ...entry, deletedAt: CREATED_AT }], reset: false, cursor: 1 }]);
  assert.deepEqual(await search(), []);
  await repository.applyCloudCatalogPages([{ table: "notes", entities: [noteIndexEntry("note-2", "frage 2 über frage 1 hinaus", [{ name: "vorderseite", text: "frage 2" }])], reset: false, cursor: 2 }]);
  assert.deepEqual(await search(), ["card-2"], "der replizierte Inhalt gilt für alle seine Karten");
  const fieldSearch = (query: string) => repository.listCatalogPage("deck-idb", { query }).then((page) => page.items.map((entry) => entry.id));
  assert.deepEqual(await fieldSearch("vorderseite:2"), ["card-2"], "Feldtexte kommen mit dem replizierten Inhalt");
  assert.deepEqual(await fieldSearch("vorderseite:hinaus"), [], "Feldsuche prüft nur das genannte Feld");
  assert.deepEqual(await fieldSearch("rückseite:antwort"), ["card-0"], "ein lokaler Inhalt bringt seine Feldtexte selbst mit");
  assert.deepEqual(await fieldSearch("-vorderseite:2 frage"), ["card-0"]);
  repository.close();
});

test("ein Upgrade baut die Replik neu auf und behält die Outbox mit den IDs als UUID", async () => {
  const eventId = "review_0a1b2c3d-1111-4222-8333-444455556666";
  const cardId = "card_0a1b2c3d-1111-4222-8333-444455556666";
  const deckId = "deck_0a1b2c3d-1111-4222-8333-444455556666";
  const answer = { id: `review_${eventId}`, createdAt: CREATED_AT, type: "review-atomic", entityId: cardId, payload: { event: { id: eventId, cardId, deckId }, card: { id: cardId } } };
  const group = { id: "mutation_1", createdAt: CREATED_AT, mutations: [{ id: "mutation_2", entityId: "review_anki_0a1b2c3d", payload: { query: `did:${deckId} frage`, front: "<b>card_1</b>" } }] };
  const manual = "manual_mutation_mabc123_x7k2p9";
  const undo = { id: `review_undo_${manual}`, createdAt: CREATED_AT, type: "review-undo", entityId: "card_world_capitals_dza", payload: { event: { id: manual, cardId: "card_world_capitals_dza", deckId: "deck_world_capitals_afrika" } } };
  for (const version of [3, 5, 6]) {
    const userId = randomUUID();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(`core.workspace.entities.v5.${userId}`, version);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("outbox", { keyPath: "id" }).createIndex("createdAt", ["createdAt", "id"], { unique: false });
        request.result.createObjectStore("noteSearch", { keyPath: "noteId" }).put({ noteId: "note-1", searchText: "alt", searchFields: [] });
        request.result.createObjectStore("cardCatalog", { keyPath: "id" }).put({ id: "card-1", deckId: "deck-1", sortText: "alt" });
        request.result.createObjectStore("syncMetadata", { keyPath: "key" }).put({ key: "replicaStatus", value: { catalogCompleteness: "complete", catalogCursor: 7 } });
        request.transaction!.objectStore("outbox").put(answer);
        request.transaction!.objectStore("outbox").put(group);
        request.transaction!.objectStore("outbox").put(undo);
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    const database = await openDatabase(indexedDB as unknown as IDBFactory, userId);
    assert.ok(database.objectStoreNames.contains(STORE.noteIndex));
    assert.ok(!database.objectStoreNames.contains("noteSearch"));
    const read = <T,>(store: string, request: (objectStore: IDBObjectStore) => IDBRequest<T>) => new Promise<T>((resolve) => {
      const result = request(database.transaction(store).objectStore(store));
      result.onsuccess = () => resolve(result.result);
    });
    const [event, card, deck] = [stableId(eventId), stableId(cardId), stableId(deckId)];
    assert.deepEqual(await read(STORE.outbox, (store) => store.getAll()), [
      { id: "mutation_1", createdAt: CREATED_AT, mutations: [{ id: "mutation_2", entityId: stableId("review_anki_0a1b2c3d"), payload: { query: `did:${deck} frage`, front: "<b>card_1</b>" } }] },
      { id: `review_${event}`, createdAt: CREATED_AT, type: "review-atomic", entityId: card, payload: { event: { id: event, cardId: card, deckId: deck }, card: { id: card } } },
      // Values of `extensions.uuid_generate_v5('21dc9fa6-1b4d-4c95-98f3-9523556e3343', <old ID>)` in Postgres.
      { id: "review_undo_413441c2-748d-507a-ad4a-c19770aa769d", createdAt: CREATED_AT, type: "review-undo", entityId: "337921dd-be76-576f-bb8b-18a4e59c1571", payload: { event: { id: "413441c2-748d-507a-ad4a-c19770aa769d", cardId: "337921dd-be76-576f-bb8b-18a4e59c1571", deckId: "21f8c5a0-d8a2-5c27-9aef-8022245a3415" } } },
    ], "die ungesendeten Änderungen bleiben und verweisen auf die IDs der Migration");
    assert.equal(await read(STORE.cardCatalog, (store) => store.count()), 0);
    assert.equal(await read(STORE.syncMetadata, (store) => store.get("replicaStatus")), undefined, "der Abgleich beginnt bei Cursor 0");
    database.close();
  }
});

function offlineDeck(deckId: string) {
  return {
    id: deckId, deckId, state: "available" as const, expectedCardCount: 0, verifiedCardCount: 0, expectedMediaCount: 0, verifiedMediaCount: 0,
    expectedBytes: 0, downloadedBytes: 0, manifestCursor: "", failureMessage: null, updatedAt: CREATED_AT,
  };
}

test("eine Delta-Seite in einem Aufruf endet wie ihre Tabellen einzeln nacheinander, auch in Scheiben geschrieben", async () => {
  const run = async (combined: boolean, sliced = false) => {
    const repository = await openRepository(twoDeckState());
    for (const deckId of ["deck-a", "deck-b"]) await repository.saveOfflineDeck(offlineDeck(deckId));
    const search = (deckId: string, query: string) => repository.listCatalogPage(deckId, { query }).then((page) => page.items.map((entry) => entry.id));
    assert.deepEqual(await search("deck-a", "frage"), ["card-0", "card-1"], "der Suchindex steht vor dem Abgleich");
    const entry = async (deckId: string, id: string) => (await repository.listCatalogPage(deckId)).items.find((item) => item.id === id)!;
    const [card0, card1, reverse] = [await entry("deck-a", "card-0"), await entry("deck-a", "card-1"), await entry("deck-b", "card-0-reverse")];
    await repository.applyCloudCatalogPages([{ table: "notes", entities: [noteIndexEntry("note-8", "früher text acht")], reset: false, cursor: 1 }]);
    const fresh = (id: string, noteId: string) => ({ ...deltaCard(card1), id, noteId, studyRevision: 0 });
    const pages = [
      { table: "decks" as const, entities: [] },
      { table: "note_type_sources" as const, entities: [] },
      { table: "notes" as const, entities: [
        noteIndexEntry("note-0", "frage 0 neuer volltext null", [{ name: "vorderseite", text: "neuer" }]),
        noteIndexEntry("note-9", "volltext neun"),
        noteIndexEntry("note-7", "zeta"),
        noteIndexEntry("note-1", "", [], CREATED_AT),
      ] },
      { table: "cards" as const, entities: [
        { ...deltaCard(card0), studyRevision: card0.studyRevision + 1, dueAt: "2026-08-22T04:00:00.000Z" },
        { ...deltaCard(card1), deckId: "deck-b", bodyRevision: card1.bodyRevision + 1 },
        { ...deltaCard(reverse), deletedAt: CREATED_AT },
        fresh("card-9", "note-9"),
        fresh("card-8", "note-8"),
        { ...fresh("card-7", "note-7"), studyRevision: 3 },
        { ...fresh("card-7", "note-7"), studyRevision: 4, deckId: "deck-b" },
      ] },
      { table: "deck_study_summaries" as const, entities: [] },
    ].map((page) => ({ ...page, reset: false, cursor: 5 }));
    if (sliced) {
      // Every write then waits for its request inside the open transaction.
      let clock = performance.now();
      Object.defineProperty(performance, "now", { configurable: true, value: () => (clock += 25) });
      try {
        await repository.applyCloudCatalogPages(pages);
      } finally {
        delete (performance as { now?: unknown }).now;
      }
    } else if (combined) await repository.applyCloudCatalogPages(pages);
    else for (const page of pages) await repository.applyCloudCatalogPages([page]);
    const catalog = Object.fromEntries(await Promise.all(["deck-a", "deck-b"].map(async (deckId) => [deckId, (await repository.listCatalogPage(deckId)).items] as const)));
    const result = {
      catalog,
      summaries: (await repository.listDeckStudySummaries()).map(({ updatedAt: _stamp, ...summary }) => summary),
      offline: (await repository.listOfflineDecks()).map((deck) => [deck.deckId, deck.state]),
      cursor: repository.getReplicaStatus().catalogCursor,
      volltext: [...await search("deck-a", "volltext"), ...await search("deck-b", "volltext")],
      acht: await search("deck-a", "acht"),
      bodies: await Promise.all(["card-0", "card-0-reverse", "card-1"].map(async (id) => Boolean(await repository.loadCardBody(id)))),
    };
    repository.close();
    return result;
  };
  const combined = await run(true);
  assert.deepEqual(combined, await run(false));
  assert.deepEqual(combined, await run(true, true));
  assert.deepEqual(combined.catalog["deck-a"].map((item) => item.id), ["card-0", "card-8", "card-9"]);
  assert.deepEqual(combined.catalog["deck-b"].map((item) => [item.id, item.studyRevision]), [["card-1", 0], ["card-7", 4]]);
  assert.equal(combined.catalog["deck-a"][0].normalizedSearchText, "frage 0 neuer volltext null", "der Inhalt derselben Seite gilt");
  assert.deepEqual(combined.catalog["deck-b"].map((item) => item.frontPreview), ["Frage 1", "zeta"], "ein gelöschter Inhalt lässt die Felder seiner Karte stehen");
  assert.deepEqual(combined.volltext, ["card-0", "card-9"]);
  assert.deepEqual(combined.acht, ["card-8"], "ein früher replizierter Inhalt kommt in die neue Karte");
  assert.deepEqual(Object.fromEntries(combined.summaries.map((summary) => [summary.deckId, summary.totalCount])), { "deck-a": 3, "deck-b": 2 });
  assert.deepEqual(combined.offline, [["deck-a", "outdated"], ["deck-b", "outdated"]]);
  assert.equal(combined.cursor, 5);
  assert.deepEqual(combined.bodies, [false, false, false], "eine neue Revision lässt nur den Katalogeintrag lokal");
});

test("wartende lokale Änderungen bleiben bei Delta-Seiten und beim Zurücksetzen des Katalogs geschützt", async () => {
  for (const reset of [false, true]) {
    const repository = await openRepository(workspaceState(2));
    const graph = (await repository.loadNoteGraph("note-0"))!;
    const plan = planNoteContentChange(graph, {
      ...graph.note.content,
      fields: graph.note.content.fields.map((field) => field.id === "front" ? { ...field, html: "Lokale Frage" } : field),
    });
    await repository.saveNoteGraphs([{ previous: graph, next: { note: plan.note, cards: plan.keptCards } }]);
    await repository.buryCards(["card-0"], true, "2026-08-21T10:00:00.000Z");
    const [local] = (await repository.listCatalogPage("deck-idb", { query: "lokale frage" })).items;
    await repository.applyCloudCatalogPages([
      { table: "notes", entities: [noteIndexEntry("note-0", "cloud volltext")], reset: false, cursor: 3 },
      { table: "cards", entities: [{ ...deltaCard(local), studyRevision: 9 }], reset, cursor: 3 },
    ]);
    const items = (await repository.listCatalogPage("deck-idb")).items;
    assert.deepEqual(items.map((item) => item.id).sort(), reset ? ["card-0"] : ["card-0", "card-1"], `reset ${reset}`);
    const kept = items.find((item) => item.id === "card-0")!;
    assert.deepEqual([kept.frontPreview, kept.studyRevision], ["Lokale Frage", local.studyRevision]);
    assert.deepEqual((await repository.listCatalogPage("deck-idb", { query: "cloud" })).items, []);
    assert.equal(repository.getReplicaStatus().catalogCursor, 3);
    repository.close();
  }
});

test("„Cloud übernehmen“ schreibt den Cloud-Inhalt in den Katalog; eine Karte ohne lokalen Inhalt behält ihren Text", async () => {
  const userId = randomUUID();
  const repository = await openRepository(workspaceState(1), userId);
  const graph = (await repository.loadNoteGraph("note-0"))!;
  const withFront = (html: string) => ({ ...graph.note.content, fields: graph.note.content.fields.map((field) => field.id === "front" ? { ...field, html } : field) });
  const plan = planNoteContentChange(graph, withFront("Lokale Frage"));
  await repository.saveNoteGraphs([{ previous: graph, next: { note: plan.note, cards: plan.keptCards } }]);
  const resolvedPage = { table: "notes" as const, reset: false, entities: [{ ...graph.note, revision: graph.note.revision + 1, content: withFront("Cloud-Frage") }] };
  await repository.prepareConflictResolution({ resolutionTarget: { table: "notes", entityId: "note-0" }, resolvedPage }, { action: "keep-remote" });
  await repository.applyCloudPage(resolvedPage);
  let [item] = (await repository.listCatalogPage("deck-idb")).items;
  assert.equal(item.frontPreview, "Cloud-Frage");

  const database = await openDatabase(indexedDB as unknown as IDBFactory, userId);
  const remove = database.transaction(STORE.notes, "readwrite");
  remove.objectStore(STORE.notes).delete("note-0");
  await new Promise((resolve) => { remove.oncomplete = resolve; });
  database.close();
  const card = graph.cards[0];
  await repository.applyCloudPage({ table: "cards", reset: false, entities: [{ ...card, revision: card.revision + 1, ankiFlag: 3 }] });
  [item] = (await repository.listCatalogPage("deck-idb")).items;
  assert.deepEqual([item.frontPreview, item.ankiFlag], ["Cloud-Frage", 3]);
  repository.close();
});

test("eine Kartenzeile aus dem Delta gilt trotz wartender Inhaltsänderung; der lokale Text bleibt", async () => {
  const repository = await openRepository(workspaceState(1));
  const graph = (await repository.loadNoteGraph("note-0"))!;
  const plan = planNoteContentChange(graph, {
    ...graph.note.content,
    fields: graph.note.content.fields.map((field) => field.id === "front" ? { ...field, html: "Lokale Frage" } : field),
  });
  await repository.saveNoteGraphs([{ previous: graph, next: { note: plan.note, cards: plan.keptCards } }]);
  const [local] = (await repository.listCatalogPage("deck-idb")).items;
  await repository.applyCloudCatalogPages([
    { table: "notes", entities: [noteIndexEntry("note-0", "cloud volltext")], reset: false, cursor: 3 },
    { table: "cards", entities: [{ ...deltaCard(local), studyRevision: local.studyRevision + 1 }], reset: false, cursor: 3 },
  ]);
  const [item] = (await repository.listCatalogPage("deck-idb")).items;
  assert.deepEqual([item.frontPreview, item.studyRevision], ["Lokale Frage", local.studyRevision + 1]);
  repository.close();
});

test("eine fehlgeschlagene Delta-Seite lässt den Cursor stehen, ihre Wiederholung schreibt sie vollständig", async () => {
  const repository = await openRepository(workspaceState(2));
  const [entry] = (await repository.listCatalogPage("deck-idb")).items;
  const changed = { ...entry, studyRevision: entry.studyRevision + 1, dueAt: "2026-08-23T04:00:00.000Z" };
  await assert.rejects(repository.applyCloudCatalogPages([
    { table: "card_catalog", entities: [changed, { ...entry, id: undefined as unknown as string }], reset: false, cursor: 4 },
  ]));
  assert.equal(repository.getReplicaStatus().catalogCursor, 0);
  await repository.applyCloudCatalogPages([{ table: "card_catalog", entities: [changed], reset: false, cursor: 4 }]);
  assert.equal(repository.getReplicaStatus().catalogCursor, 4);
  assert.equal((await repository.listCatalogPage("deck-idb")).items.find((item) => item.id === entry.id)?.studyRevision, changed.studyRevision);
  assert.deepEqual(await summaryTotals(repository), { "deck-idb": 2 });
  repository.close();
});

test("eine Bewertung schreibt nur den Lernstand und behält eine inzwischen vermerkte Variantensperre", async () => {
  const initialState = workspaceState(1);
  const repository = await openRepository(initialState);
  const result = answerVariant(initialState.decks[0], "card-0", null, "good", { now: "2026-08-20T08:00:00.000Z" });
  const variantRefusal = { state: "not_rephrasable" as const, failures: 0, promptVersion: "card-variant-v5", contentRevision: 1, updatedAt: "2026-08-20T07:59:00.000Z" };
  await repository.updateCard("card-0", (card) => ({ ...card, variantRefusal, revision: card.revision + 1 }));

  repository.recordReview(result);
  await repository.flush();

  const body = await repository.loadCardBody("card-0");
  assert.deepEqual(body?.card.variantRefusal, variantRefusal);
  assert.deepEqual([body?.card.revision, body?.card.studyRevision, body?.card.study.reps], [2, 1, 1]);
  const [catalog] = (await repository.listCatalogPage("deck-idb")).items;
  assert.deepEqual([catalog.variantRefused, catalog.bodyRevision], [true, 2]);
  repository.close();
});

test("eine Bewertung, die während einer Kartenänderung eintrifft, bleibt erhalten", async () => {
  const initialState = workspaceState(1);
  const repository = await openRepository(initialState);
  const result = answerVariant(initialState.decks[0], "card-0", null, "good", { now: "2026-08-20T08:00:00.000Z" });

  await repository.updateCard("card-0", (card) => {
    repository.recordReview(result);
    return addCardVariant(card, { id: "variant-late", front: "Spät umformuliert", back: "Antwort 0" });
  });
  await repository.flush();

  const body = await repository.loadCardBody("card-0");
  assert.deepEqual([body?.card.study.reps, body?.card.variants.map((variant) => variant.id)], [1, ["variant-late"]]);
  repository.close();
});

test("ein vor neuen UI-Präferenzen gespeichertes Profil lädt mit deren Standardwerten", async () => {
  const userId = randomUUID();
  const repository = await openRepository(workspaceState(1), userId);
  const stored = repository.getShellState().profile;
  const database = await openDatabase(indexedDB as unknown as IDBFactory, userId);
  const transaction = database.transaction(STORE.meta, "readwrite");
  transaction.objectStore(STORE.meta).put({ key: "profile", value: { ...stored, uiPreferences: { dashboardCollapsedDeckIds: ["deck-idb"], learnCollapsedDeckIds: ["deck-idb"], syncIntervalMinutes: 15 } } });
  await new Promise((resolve) => { transaction.oncomplete = resolve; });
  database.close();

  const { uiPreferences } = (await openRepository(workspaceState(1), userId)).getShellState().profile;
  assert.deepEqual(uiPreferences.dashboardPinnedDeckIds, []);
  assert.deepEqual(uiPreferences.learnCollapsedDeckIds, ["deck-idb"]);
  assert.equal(uiPreferences.syncIntervalMinutes, 15);
});

test("Profiländerungen warten als ein Patch mit genau den geänderten Schlüsseln", async () => {
  const userId = randomUUID();
  const initial = workspaceState(1);
  const repository = await openRepository({ ...initial, profile: { ...initial.profile, userId } }, userId);
  const profilePatches = () => repository.outbox.listPending().filter((mutation) => mutation.type === "profile-patch");
  assert.equal(repository.patchProfile({ uiPreferences: { dashboardPinnedDeckIds: [] } }), repository.getShellState().profile);
  assert.equal(profilePatches().length, 0);

  repository.patchProfile({ uiPreferences: { dashboardPinnedDeckIds: ["deck-idb"] } });
  repository.patchProfile({ schedulerPreferences: { dayStartHour: 3 } });
  repository.patchProfile((profile) => ({ uiPreferences: { learnCollapsedDeckIds: [...profile.uiPreferences.learnCollapsedDeckIds, "deck-idb"] } }));

  const [pending] = profilePatches();
  assert.equal(profilePatches().length, 1);
  assert.deepEqual((pending.payload as any).patch, {
    uiPreferences: { dashboardPinnedDeckIds: ["deck-idb"], learnCollapsedDeckIds: ["deck-idb"] },
    schedulerPreferences: { dayStartHour: 3 },
  });
  assert.equal(repository.getShellState().profile.schedulerPreferences.dayStartHour, 3);
});

test("eine Massenaktion legt einen Outbox-Eintrag an; Einzeländerung, Bestätigung und Fehlschlag wirken weiter je Karte", async () => {
  const userId = randomUUID();
  const repository = await openRepository(workspaceState(5), userId);
  const graphs = (await repository.loadNoteGraphs(["note-0", "note-1", "note-2", "note-3", "note-4"])).filter((graph) => graph !== null);
  const plan = planCardBatchEdit(graphs, new Set(graphs.map((graph) => graph.cards[0].id)), { kind: "flag", flag: 4 }, "2026-08-21T10:00:00.000Z");
  await repository.saveNoteGraphs(plan.changes);
  await repository.flush();
  const [group] = await storedOutboxRows(userId);
  assert.equal((await storedOutboxRows(userId)).length, 1);
  assert.deepEqual(group.mutations.map((mutation: any) => mutation.entityId).sort(), ["card-0", "card-1", "card-2", "card-3", "card-4"]);
  assert.deepEqual(await pendingCardFlags(repository), { "card-0": 4, "card-1": 4, "card-2": 4, "card-3": 4, "card-4": 4 });

  await repository.updateCard("card-0", (card) => ({ ...card, ankiFlag: 2, revision: card.revision + 1, updatedAt: "2026-08-21T10:05:00.000Z" }));
  const byCard = new Map(repository.outbox.listPending().map((mutation) => [mutation.entityId, mutation.id]));
  repository.outbox.markFlushed([byCard.get("card-1")!, byCard.get("card-2")!]);
  repository.outbox.remove([byCard.get("card-1")!, byCard.get("card-2")!]);
  repository.outbox.markFailed([byCard.get("card-3")!], new Error("offline"));
  await repository.flush();
  repository.close();

  const reopened = await openRepository(workspaceState(0), userId);
  assert.deepEqual(await pendingCardFlags(reopened), { "card-0": 2, "card-3": 4, "card-4": 4 }, "die spätere Einzeländerung gewinnt, bestätigte Karten fehlen");
  assert.equal(reopened.outbox.listPending().find((mutation) => mutation.entityId === "card-3")?.retryCount, 1);
  assert.equal(reopened.outbox.listPending().at(-1)?.entityId, "card-0", "die Einzeländerung folgt der Massenaktion");
  assert.deepEqual((await storedOutboxRows(userId)).map((row) => row.mutations?.length ?? 1).sort(), [1, 2]);
  reopened.outbox.remove(reopened.outbox.listPending().map((mutation) => mutation.id));
  await reopened.flush();
  assert.deepEqual(await storedOutboxRows(userId), []);
  reopened.close();
});

test("ein Fehlschlag, der vor dem Vormerken einer wartenden Einzeländerung eintrifft, holt deren ersetzte Mutation nicht zurück", async () => {
  const userId = randomUUID();
  const repository = await openRepository(workspaceState(2), userId);
  const graphs = (await repository.loadNoteGraphs(["note-0", "note-1"])).filter((graph) => graph !== null);
  await repository.saveNoteGraphs(planCardBatchEdit(graphs, new Set(["card-0", "card-1"]), { kind: "flag", flag: 4 }, "2026-08-21T10:00:00.000Z").changes);
  const sent = repository.outbox.listPending().map((mutation) => mutation.id);
  const [edited] = (await repository.loadNoteGraphs(["note-0"])).filter((graph) => graph !== null);
  const editing = repository.saveNoteGraphs(planCardBatchEdit([edited], new Set(["card-0"]), { kind: "flag", flag: 2 }, "2026-08-21T10:05:00.000Z").changes);
  repository.outbox.markFailed(sent, new Error("offline"));
  await editing;
  await repository.flush();
  repository.close();

  const reopened = await openRepository(workspaceState(0), userId);
  assert.equal(reopened.outbox.listPending().length, 2);
  assert.deepEqual(await pendingCardFlags(reopened), { "card-0": 2, "card-1": 4 });
  assert.equal(reopened.outbox.listPending().find((mutation) => mutation.entityId === "card-1")?.retryCount, 1);
  reopened.close();
});

for (const version of [5, 7]) test(`ungesendete Änderungen mit Entitätskopie aus Version ${version} überstehen das Upgrade und gehen mit ihren Werten hinaus`, async () => {
  const userId = randomUUID();
  const legacy = (id: string, table: string, entity: object, baseRevision: number | null, extra: object = {}) => ({
    id, userId, deviceId: null, type: "entity-mutation", table, entityId: (entity as { id: string }).id, baseRevision,
    payload: { table, entity, baseRevision, ...extra }, createdAt: "2026-08-20T10:00:00.000Z", flushedAt: null, retryCount: 0, lastError: null,
  });
  const card = { ...basicGraph("deck-a", 0).cards[0], ankiFlag: 3 };
  const note = { ...basicGraph("deck-a", 0).note, marked: true };
  const variant = { id: "variant-0", cardId: card.id, front: "Umformuliert", back: "Antwort", revision: 1 };
  const removal = { id: "mutation_remove", userId, deviceId: null, type: "entity-mutation", table: "cards", entityId: "card-gone", baseRevision: 2,
    payload: { table: "cards", entityId: "card-gone", baseRevision: 2, deletedAt: "2026-08-20T10:00:00.000Z", tombstone: true }, createdAt: "2026-08-20T10:00:01.000Z", flushedAt: null, retryCount: 0, lastError: null };
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(`core.workspace.entities.v5.${userId}`, version);
    request.onupgradeneeded = () => {
      const outbox = request.result.createObjectStore("outbox", { keyPath: "id" });
      outbox.createIndex("createdAt", ["createdAt", "id"], { unique: false });
      outbox.put(legacy("mutation_card", "cards", card, 1));
      outbox.put({ id: "mutation_group", createdAt: "2026-08-20T10:00:00.500Z", mutations: [legacy("mutation_note", "notes", note, 1), legacy("mutation_variant", "card_variants", variant, null), removal] });
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });

  const repository = await openRepository(workspaceState(0), userId);
  const sent: Array<{ id: string; table: string | null; baseRevision: number | null; payload: unknown; entity: any }> = [];
  const engine = createSyncEngine({
    adapter: {
      async registerDevice() {},
      async applyMutationBatch(mutations: SyncOutboxMutation[], context: { entities: ReadonlyMap<string, unknown> }) {
        sent.push(...mutations.map((mutation) => ({ id: mutation.id, table: mutation.table, baseRevision: mutation.baseRevision, payload: mutation.payload, entity: context.entities.get(mutation.id) })));
        return { acknowledgedMutationIds: mutations.map((mutation) => mutation.id), failedMutationIds: [] };
      },
    },
    outbox: repository.outbox,
    device: { id: "device-a", label: "Test", userAgent: "Test" },
  });
  await engine.flush();

  const byId = new Map(sent.map((mutation) => [mutation.id, mutation]));
  assert.deepEqual([...byId.keys()].sort(), ["mutation_card", "mutation_note", "mutation_remove", "mutation_variant"]);
  assert.equal(byId.get("mutation_card")?.entity.ankiFlag, 3);
  assert.equal(byId.get("mutation_note")?.entity.marked, true);
  assert.equal(byId.get("mutation_variant")?.entity.deckId, "deck-a", "die Variante bekommt den Stapel ihrer Karte");
  assert.deepEqual(byId.get("mutation_remove"), { id: "mutation_remove", table: "cards", baseRevision: 2, payload: { tombstone: true, deletedAt: "2026-08-20T10:00:00.000Z" }, entity: undefined });
  assert.equal(sent.every((mutation) => !Object.hasOwn(mutation.payload as object, "entity")), true, "die Outbox hält nur noch Verweise");
  assert.equal(engine.pendingCount(), 0);
  await repository.flush();
  assert.deepEqual(await storedOutboxRows(userId), []);
  repository.close();
});

test("ein Stapel, der mit einer noch ungesendeten Verschiebung hinein gelöscht wird, löscht die Karte auch dort, wo die Cloud sie kennt", async () => {
  const sources = [basicGraph("deck-a", 0), basicGraph("deck-a", 1)];
  const deckB = createCoreDeck({ id: "deck-b", name: "B", source: "manual", cards: [] });
  const repository = await openRepository(state([
    createCoreDeck({ id: "deck-a", name: "A", source: "manual", cards: sources.flatMap((graph) => graph.cards) }),
    deckB,
  ], sources.map((graph) => graph.note)));
  const graphs = (await repository.loadNoteGraphs(["note-0", "note-1"])).filter((loaded) => loaded !== null);
  await repository.saveNoteGraphs(planCardBatchEdit(graphs, new Set(["card-0", "card-1"]), { kind: "deck", deckId: "deck-b" }, "2026-08-21T10:00:00.000Z").changes);
  const answered = (await repository.loadNoteGraph("note-1"))!;
  repository.recordReview(answerVariant({ ...deckB, cards: answered.cards }, "card-1", null, "good", { now: "2026-08-21T10:00:30.000Z" }));
  await repository.deleteDeckTree("deck-b");

  const pending = repository.outbox.listPending().map((mutation) => [mutation.type, mutation.type === "review-atomic" ? null : mutation.entityId, (mutation.payload as { tombstone?: boolean }).tombstone ?? null, mutation.baseRevision]);
  assert.deepEqual(pending, [
    ["entity-mutation", "card-1", null, 1],
    ["review-atomic", null, null, null],
    ["entity-mutation", "card-0", true, 1],
    ["deck-command", "deck-b", null, null],
  ], "eine ungesendete Antwort ginge nach der Löschung hinaus und scheiterte; ihre Karte bleibt, wo die Cloud sie kennt");
  repository.close();
});

test("ein zweiter Tab verdrängt keine Kartenzeile, deren Änderung ein anderer Tab noch senden muss", async () => {
  const userId = randomUUID();
  const editing = await openRepository(workspaceState(2), userId);
  const evicting = await openRepository(workspaceState(2), userId);
  await editing.updateCard("card-0", (card) => ({ ...card, ankiFlag: 2, revision: card.revision + 1, updatedAt: "2026-08-21T10:00:00.000Z" }));
  await editing.flush();
  assert.equal((await evicting.evictCachedCardBodies(Number.MAX_SAFE_INTEGER)).evictedCount, 1);

  const [pending] = await pendingEntityMutations(editing);
  assert.equal(pending.entity?.ankiFlag, 2);
  editing.close();
  evicting.close();
});

test("eine Kartenänderung in einem Tab setzt den Lernstand nicht zurück, den ein anderer Tab gleichzeitig bewertet", async () => {
  const userId = randomUUID();
  const initialState = workspaceState(1);
  const varying = await openRepository(initialState, userId);
  const reviewing = await openRepository(initialState, userId);
  const variantSaved = varying.updateCard("card-0", (card) => addCardVariant(card, { front: "Umformuliert", back: "Antwort" }, "2026-08-21T10:00:00.000Z"));
  reviewing.recordReview(answerVariant(initialState.decks[0], "card-0", null, "good", { now: "2026-08-21T10:00:00.000Z" }));
  await Promise.all([variantSaved, varying.flush(), reviewing.flush()]);

  const reopened = await openRepository(initialState, userId);
  const body = await reopened.loadCardBody("card-0");
  assert.deepEqual([body?.card.studyRevision, body?.card.variants.map((variant) => variant.front)], [1, ["Umformuliert"]]);
  [varying, reviewing, reopened].forEach((repository) => repository.close());
});

test("eine Bewertung übernimmt nur die Leistung der gezeigten Variante, nicht ihren alten Text", async () => {
  const base = workspaceState(1);
  const card = addCardVariant(base.decks[0].cards[0], { front: "Alt", back: "Antwort" }, "2026-08-20T10:00:00.000Z");
  const initialState = { ...base, decks: [{ ...base.decks[0], cards: [card] }] };
  const repository = await openRepository(initialState);
  await repository.updateCard("card-0", (stored) => ({ ...stored, variants: stored.variants.map((variant) => ({ ...variant, front: "Geändert" })) }));
  const result = answerVariant(initialState.decks[0], "card-0", card.variants[0].id, "good", { now: "2026-08-21T10:00:00.000Z" });
  assert.ok(result.variant);
  repository.recordReview(result);
  await repository.flush();

  const [stored] = (await repository.loadCardBody("card-0"))!.card.variants;
  assert.deepEqual([stored.front, stored.performance], ["Geändert", result.variant.performance]);
  repository.close();
});

test("eine Bewertung meldet eine von einem anderen Tab verdrängte Karte nicht als vollständig vorhanden", async () => {
  const userId = randomUUID();
  const { note, cards: [plain, sibling] } = basicGraph("deck-idb", 0, { reverseDeckId: "deck-idb" });
  const card = addCardVariant(plain, { front: "Umformuliert", back: "Antwort" }, "2026-08-20T10:00:00.000Z");
  const initialState = state([createCoreDeck({ id: "deck-idb", name: "IndexedDB", source: "manual", cards: [card, sibling] })], [note]);
  const reviewing = await openRepository(initialState, userId);
  const evicting = await openRepository(initialState, userId);
  await reviewing.markCardBodiesResident([card.id, sibling.id], "cached");
  assert.equal((await evicting.evictCachedCardBodies(Number.MAX_SAFE_INTEGER, [sibling.id])).evictedCount, 1);

  reviewing.recordReview(answerVariant(initialState.decks[0], card.id, card.variants[0].id, "good", { now: "2026-08-21T10:00:00.000Z" }));
  await reviewing.flush();

  assert.deepEqual(await reviewing.missingCardBodyIds([card.id]), [card.id], "die Karte lädt samt Varianten nach");
  assert.equal((await reviewing.loadCatalogEntries([card.id])).get(card.id)?.studyRevision, 1);
  reviewing.close();
  evicting.close();
});

test("zusammengelegte Änderungen bauen auf der Revision auf, die die Cloud kennt", async () => {
  const repository = await openRepository(workspaceState(3));
  const flag = (cardId: string, ankiFlag: number) => repository.updateCard(cardId, (card) => ({ ...card, ankiFlag, revision: card.revision + 1, updatedAt: "2026-08-21T10:00:00.000Z" }));
  await flag("card-0", 1);
  await flag("card-0", 2);
  const [graph] = (await repository.loadNoteGraphs(["note-1"])).filter((candidate) => candidate !== null);
  await flag("card-1", 1);
  const deletion = planNoteDeletion(graph.note, graph.cards, "2026-08-21T10:01:00.000Z");
  await repository.saveNoteGraphs([{ previous: (await repository.loadNoteGraph("note-1"))!, next: { note: deletion.note, cards: deletion.cards } }]);

  const pending = new Map((await pendingEntityMutations(repository)).map((mutation) => [mutation.entityId, mutation]));
  assert.deepEqual([pending.get("card-0")?.baseRevision, pending.get("card-0")?.entity.ankiFlag], [1, 2], "zwei ungesendete Änderungen: eine Mutation auf Revision 1");
  assert.deepEqual([pending.get("card-1")?.baseRevision, pending.get("card-1")?.deletedAt], [1, "2026-08-21T10:01:00.000Z"], "Löschen nach Änderung bleibt auf der Revision vor beiden");
  repository.close();
});

test("eine bestätigte Bewertung bringt nur ihren Lernstand in eine Karte mit wartender Änderung", async () => {
  const repository = await openRepository(workspaceState(1));
  await repository.updateCard("card-0", (card) => ({ ...card, ankiFlag: 3, revision: card.revision + 1, updatedAt: "2026-08-21T10:00:00.000Z" }));
  const [pending] = await pendingEntityMutations(repository);
  const reviewed = { ...pending.entity, ankiFlag: 0, studyRevision: 7, variants: [] };
  await repository.persistMutationAcknowledgements([{ table: "cards", row: { id: "card-0", revision: 1, updated_at: "2026-08-21T10:00:01.000Z", deleted_at: null, updated_by_device_id: "device-b" }, entity: reviewed }]);

  const [after] = await pendingEntityMutations(repository);
  assert.deepEqual([after.entity.ankiFlag, after.entity.studyRevision], [3, 7], "die wartende Flagge geht weiter hinaus");
  repository.close();
});

test("eine Änderung während des Sendens ihrer Vorgängerin baut auf deren bestätigter Revision auf", async () => {
  const repository = await openRepository(workspaceState(1));
  const flag = (ankiFlag: number) => repository.updateCard("card-0", (card) => ({ ...card, ankiFlag, revision: card.revision + 1, updatedAt: "2026-08-21T10:00:00.000Z" }));
  await flag(1);
  const engine = createSyncEngine({
    adapter: {
      async registerDevice() {},
      async applyMutationBatch(mutations: SyncOutboxMutation[]) {
        if (mutations.some((mutation) => mutation.baseRevision === 1)) await flag(2);
        return {
          acknowledgedMutationIds: mutations.map((mutation) => mutation.id),
          failedMutationIds: [],
          persistedRows: mutations.map((mutation) => ({ table: "cards", mutationId: mutation.id, row: { id: "card-0", revision: (mutation.baseRevision ?? 0) + 1, updated_at: "2026-08-21T10:00:00.000Z", deleted_at: null, updated_by_device_id: "device-a" } })),
        };
      },
    },
    outbox: repository.outbox,
    device: { id: "device-a", label: "Test", userAgent: "Test" },
    persistMutationAcknowledgements: repository.persistMutationAcknowledgements,
  });
  await engine.flush();

  const [successor] = await pendingEntityMutations(repository);
  assert.deepEqual([successor.baseRevision, successor.entity.ankiFlag], [2, 2]);
  repository.close();
});

test("ein Reimport ersetzt die Mutation eines Inhalts aus einer Massenaktion auch in der gespeicherten Gruppe", async () => {
  const userId = randomUUID();
  const plain = importedNote("note-plain", "guid-plain", "Alte Paketfrage");
  plain.cards = plain.cards.map((card) => ({ ...card, id: "card-plain", ankiCardId: "anki-p1" }));
  const other = importedNote("note-other", "guid-other", "Andere Frage");
  other.cards = other.cards.map((card) => ({ ...card, id: "card-other", ankiCardId: "anki-o1" }));
  const deck = createCoreDeck({ id: "deck-anki", name: "Anki", source: "anki-apkg", ankiDeckId: "anki-deck-1", cards: [...plain.cards, ...other.cards] });
  const repository = await openRepository(state([deck], [plain.note, other.note]), userId);
  const graphs = (await repository.loadNoteGraphs(["note-plain", "note-other"])).filter((graph) => graph !== null);
  await repository.saveNoteGraphs(planCardBatchEdit(graphs, new Set(["card-plain", "card-other"]), { kind: "tags", add: ["markiert"], remove: [] }, "2026-08-21T10:00:00.000Z").changes);

  const incoming = importedNote("incoming-plain", "guid-plain", "Neue Paketfrage");
  await repository.commitImportGraph(importGraph([
    { kind: "decks", decks: [{ id: "import-deck", ankiDeckId: "anki-deck-1", name: "Anki", hierarchyPath: ["Anki"], parentDeckId: null }] },
    { kind: "notes", notes: [incoming.note], noteSources: [], cards: incoming.cards.map((card) => ({ ...card, id: "incoming-p1", deckId: "import-deck", ankiCardId: "anki-p1" })) },
  ]), { deckSettings: {}, reimportTargets: { notes: [], cards: [], noteTypeSources: [] } });
  await repository.flush();
  const pendingNotes = async (current: Repository) => (await pendingEntityMutations(current)).filter((mutation) => mutation.table === "notes").map((mutation) => [mutation.entityId, mutation.entity.content.fields[0].html]).sort();
  const expected = [["note-other", "Andere Frage"], ["note-plain", "Neue Paketfrage"]];
  assert.deepEqual(await pendingNotes(repository), expected);
  repository.close();

  const reopened = await openRepository(workspaceState(0), userId);
  assert.deepEqual(await pendingNotes(reopened), expected, "die ersetzte Mutation bleibt nach dem Neustart weg");
  const [group] = (await storedOutboxRows(userId)).filter((row) => row.mutations?.some((mutation: any) => mutation.entityId === "note-other"));
  assert.deepEqual(group.mutations.map((mutation: any) => mutation.entityId), ["note-other"]);
  reopened.close();
});

test("verschobene Karten nehmen ihre Varianten ohne Schlüsselabfrage in den neuen Stapel mit", async () => {
  const userId = randomUUID();
  const graph = basicGraph("deck-a", 0);
  graph.cards = graph.cards.map((card) => addCardVariant(card, { id: "variant-0", front: "Umformuliert", back: "Antwort" }));
  const repository = await openRepository(state([
    createCoreDeck({ id: "deck-a", name: "A", source: "manual", cards: graph.cards }),
    createCoreDeck({ id: "deck-b", name: "B", source: "manual", cards: [] }),
  ], [graph.note]), userId);
  const graphs = (await repository.loadNoteGraphs(["note-0"])).filter((loaded) => loaded !== null);
  await repository.saveNoteGraphs(planCardBatchEdit(graphs, new Set(["card-0"]), { kind: "deck", deckId: "deck-b" }, "2026-08-21T10:00:00.000Z").changes);
  await repository.flush();
  assert.deepEqual((await repository.loadNoteGraph("note-0"))?.cards[0].variants.map((variant) => variant.id), ["variant-0"]);
  repository.close();
  const database = await openDatabase(indexedDB as unknown as IDBFactory, userId);
  const stored = await new Promise<any[]>((resolve) => {
    const request = database.transaction(STORE.variants, "readonly").objectStore(STORE.variants).getAll();
    request.onsuccess = () => resolve(request.result);
  });
  database.close();
  assert.deepEqual(stored.map((variant) => [variant.id, variant.deckId]), [["variant-0", "deck-b"]]);
});

/** Two repositories on one account database, as two open tabs have them; the card carries a variant. */
async function twoTabs() {
  const userId = randomUUID();
  const graph = basicGraph("deck-a", 0);
  graph.cards = graph.cards.map((card) => addCardVariant(card, { id: "variant-0", front: "Umformuliert", back: "Antwort 0" }, CREATED_AT));
  const decks = [
    createCoreDeck({ id: "deck-a", name: "A", source: "manual", cards: graph.cards }),
    createCoreDeck({ id: "deck-b", name: "B", source: "manual", cards: [] }),
  ];
  const editing = await openRepository(state(decks, [graph.note]), userId);
  const learning = await openRepository(state([], []), userId);
  return {
    editing,
    learning,
    async answer() {
      const card = (await learning.loadCardBody("card-0"))!.card;
      const answered = answerVariant({ ...decks[0], id: card.deckId, cards: [card] }, "card-0", "variant-0", "good", { now: "2026-08-20T08:00:00.000Z" });
      learning.recordReview(answered);
      await learning.flush();
      assert.equal(answered.updatedCard.studyRevision, 1);
      return { study: answered.updatedCard.study, performance: answered.variant!.performance };
    },
    close() { editing.close(); learning.close(); },
  };
}

test("zwei Tabs: Speichern einer vor der Bewertung geöffneten Notiz behält Lernstand und Variantenleistung", async () => {
  const { editing, learning, answer, close } = await twoTabs();
  const opened = (await editing.loadNoteGraph("note-0"))!;
  const { study, performance } = await answer();

  const plan = planNoteContentChange(opened, { ...opened.note.content, fields: opened.note.content.fields.map((field, index) => index === 0 ? { ...field, html: "Neue Frage" } : field) });
  await editing.saveNoteGraphs([{ previous: opened, next: { note: plan.note, cards: plan.keptCards } }]);

  const saved = (await learning.loadNoteGraph("note-0"))!;
  assert.equal(saved.note.content.fields[0].html, "Neue Frage");
  assert.deepEqual([saved.cards[0].study, saved.cards[0].studyRevision], [study, 1]);
  assert.deepEqual([saved.cards[0].variants[0].performance, saved.cards[0].variants[0].meta.outdated], [performance, true]);
  const [catalog] = (await learning.listCatalogPage("deck-a")).items;
  assert.deepEqual([catalog.studyRevision, catalog.dueAt, catalog.frontPreview], [1, study.dueAt, "Neue Frage"]);
  close();
});

test("zwei Tabs: eine Änderung nur am Inhalt merkt neben einer fremden Bewertung keine Kartenänderung vor", async () => {
  const { editing, learning, answer, close } = await twoTabs();
  const opened = (await editing.loadNoteGraph("note-0"))!;
  const { study } = await answer();

  await editing.saveNoteGraphs([{ previous: opened, next: { note: { ...opened.note, marked: true, revision: opened.note.revision + 1 }, cards: opened.cards } }]);

  assert.deepEqual((await pendingEntityMutations(editing)).map((mutation) => mutation.table), ["notes"]);
  assert.deepEqual((await learning.loadCardBody("card-0"))?.card.study, study);
  assert.equal((await learning.listCatalogPage("deck-a")).items[0].studyRevision, 1, "auch die Katalogzeile der unveränderten Karte trägt den neuen Lernstand");
  close();
});

test("zwei Tabs: Rückgängig einer Stapelaktion nimmt nur sie zurück, nicht die Bewertung danach", async () => {
  const { editing, learning, answer, close } = await twoTabs();
  const before = (await editing.loadNoteGraph("note-0"))!;
  const move = { kind: "deck" as const, deckId: "deck-b" };
  await editing.saveNoteGraphs(planCardBatchEdit([before], new Set(["card-0"]), move, "2026-08-20T07:00:00.000Z").changes);
  const moved = (await editing.loadNoteGraph("note-0"))!;
  const { study, performance } = await answer();

  await editing.saveNoteGraphs(planCardBatchUndo([moved], [before], new Set(["card-0"]), move, "2026-08-20T09:00:00.000Z").changes);

  const restored = (await learning.loadNoteGraph("note-0"))!.cards[0];
  assert.deepEqual([restored.deckId, restored.study, restored.studyRevision], ["deck-a", study, 1]);
  assert.deepEqual(restored.variants[0].performance, performance);
  assert.deepEqual(await summaryTotals(learning), { "deck-a": 1, "deck-b": 0 });
  close();
});

test("zwei Tabs: ein Reimport behält eine Bewertung, die zwischen seinem Lesen und Schreiben eintrifft", async () => {
  const { editing, learning, answer, close } = await twoTabs();
  const opened = (await editing.loadNoteGraph("note-0"))!;
  await editing.saveNoteGraphs([{ previous: opened, next: { note: { ...opened.note, ankiGuid: "guid-0", source: "anki-apkg", importedContentRevision: opened.note.contentRevision, revision: opened.note.revision + 1 }, cards: opened.cards } }]);
  const incoming = basicGraph("import-deck", 0);
  const note = { ...incoming.note, id: "incoming-note", ankiGuid: "guid-0", source: "anki-apkg" as const, content: { ...incoming.note.content, fields: incoming.note.content.fields.map((field, index) => index === 0 ? { ...field, html: "Paketfrage" } : field) } };
  const graph = importGraph([{ kind: "notes", notes: [note], noteSources: [], cards: incoming.cards.map((card) => ({ ...card, id: "incoming-card", noteId: note.id })) }]);
  let answered: Awaited<ReturnType<typeof answer>> | null = null;

  const answeredMeanwhile: ImportCommitGraph = { ...graph, commit: (target, settings) => graph.commit({ ...target, lockWrites: async () => {
    answered ??= await answer();
    return target.lockWrites();
  } }, settings) };
  await editing.commitImportGraph(answeredMeanwhile, { deckSettings: {} });

  const saved = (await learning.loadNoteGraph("note-0"))!;
  assert.equal(saved.note.content.fields[0].html, "Paketfrage");
  assert.deepEqual([saved.cards[0].study, saved.cards[0].studyRevision, saved.cards[0].variants[0].performance], [answered!.study, 1, answered!.performance]);
  assert.equal(saved.cards[0].variants[0].meta.outdated, true);
  close();
});
