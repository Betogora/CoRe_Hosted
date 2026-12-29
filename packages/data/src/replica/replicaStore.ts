import type { Card, CardVariant, Deck, ImportVerificationRepairScope, ImportVerificationScope, Note, Profile, ReviewEvent } from "#core/coreTypes.ts";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { createTagDirectoryBuilder } from "#core/tagDirectory.ts";
import { withStudyEvents, type AccountStatisticsSnapshot, type CardCatalogEntry, type CatalogReviewHistory, type OfflineCardManifestEntry, type OfflineDeckRecord, type OfflineMediaManifestEntry, type ReplicaStatus } from "#core/workspaceReplica.ts";
import type { CloudCatalogPage } from "../cloudRepository.ts";
import type { SyncOutboxMutation } from "../syncEngine.ts";
import { tombstoneMutation } from "../syncMutationPlanner.ts";
import type { AccountBootstrap, CardPageRequest, CatalogCursor, NoteGraphChange, WorkspaceDeckSummary, WorkspaceRepository } from "../workspaceRepository.ts";
import {
  appendOfflineManifest, applyHydratedBodies, clearOfflineManifest, deckBodyResidency, evictCachedCardBodies, listCardIdsWithoutBody, listUpcomingCardIds, markCardBodiesResident, missingCardBodyIds,
  readCurrentBodies, readNoteGraphs, readOfflineManifest, removeOfflineDeck, touchCardBodies,
} from "./replicaBodies.ts";
import { applyCloudCatalogPages, catalogSteps, patchReplicaStatus, putDecks, putOfflineDecks, readDecks, readShell, touchShell, type ReplicaChanges, type ReplicaWrite } from "./replicaCatalog.ts";
import { renameAnkiReviews } from "./ankiReviewIds.ts";
import type { DeckSummariesRequest } from "./deckSummaries.ts";
import { readInterruptedImport, requeueImport, runImportCommit, type ImportCommitSettings, type ImportGraphChunk } from "./replicaImport.ts";
import { applyCloudVersions, forgetAnswersOfGoneCards, type CloudVersion } from "./replicaMerge.ts";
import { writeCardIfCurrent, writeNoteGraphs } from "./replicaNotes.ts";
import { identified, type RevisionConfirmation, type StudyAnswer } from "./outboxMutations.ts";
import { confirmMutationRevisions, ENTITY_TABLES, markMutationsFailed, pendingIdsOfTable, pendingMutations, promptRemovals, readEntities, readOutbox, removeMutations, stageMutations } from "./replicaOutbox.ts";
import { cardEntry, createSchema, editedCardEntry, jsonRows, putCards, putMeta, putNotes, putVariants, readCards, readEntries, readMeta, readNotes } from "./replicaRows.ts";
import { changeStudies, loadReviewSession, putReviewEvents, writeStudyAnswer, type StudyChange } from "./replicaReviews.ts";
import { createReplicaSearch, readDeckPage } from "./replicaSearch.ts";
import { initialSnapshot, type OpenedReplica, type ReplicaDelta, type ReplicaSnapshot } from "./replicaSnapshot.ts";
import { applyAccountStudyOverview, applyCatalogChanges, applyDueForecast, countsReviewDaysIn, isAheadOfCloud, listDeckSummaries, loadDueForecast, putDeckStudySummaries, startReviewDayCounts, type CatalogChange } from "./replicaStudyOverview.ts";
import { idList, type SqlDatabase, type SqlSession } from "./sqlDatabase.ts";

/** Everything another tab has to follow: its copy in memory and its search index. */
export interface ReplicaMessage {
  delta: ReplicaDelta;
  cardIds: string[];
  noteIds: string[];
}

type ConfirmedRow = NonNullable<Parameters<WorkspaceRepository["persistMutationAcknowledgements"]>[0]>[number];
type MutationInputs = ReturnType<typeof identified>;

const CONFLICT_CARDS_KEY = "syncConflictCardIds";
type EntityTable = keyof typeof ENTITY_TABLES;

const emptyChanges = (): ReplicaChanges => ({ put: [], removed: [], cardIds: new Set(), noteIds: new Set(), decks: false, profile: null, updatedAt: null, status: null, conflictCardIds: null });

async function writeInitialState(write: ReplicaWrite, state: WorkspaceState) {
  const cards = state.decks.flatMap((deck) => deck.cards);
  const events = state.decks.flatMap((deck) => deck.reviewEvents);
  const { status } = initialSnapshot(state);
  await putMeta(write, { version: 0, profile: state.profile, updatedAt: state.updatedAt, replicaStatus: { ...status, catalogCompleteness: cards.length ? "complete" : "empty" }, [CONFLICT_CARDS_KEY]: [] });
  await putDecks(write, state.decks);
  await putDeckStudySummaries(write, state.decks.map((deck) => ({ deckId: deck.id, totalCount: 0, newCount: 0, learningCount: 0, matureCount: 0, suspendedCount: 0, activeVariantCount: 0, updatedAt: deck.updatedAt })));
  await putNotes(write, state.notes);
  const written = cards.map((card) => ({ card, entry: cardEntry(card, withStudyEvents(null, events.filter((event) => event.cardId === card.id))) }));
  await putCards(write, written);
  await putVariants(write, cards.flatMap((card) => card.variants));
  await putReviewEvents(write, events);
  await applyCatalogChanges(write, written.map(({ entry }): CatalogChange => ({ before: null, after: entry })));
}

/** Takes over revisions the cloud confirmed; a pending later change (deletion, taken-back answer) keeps the local state. */
async function applyConfirmedRows(write: ReplicaWrite, rows: readonly ConfirmedRow[]) {
  const touchedCards = new Set<string>();
  for (const table of Object.keys(ENTITY_TABLES) as EntityTable[]) {
    const confirmed = rows.filter((row) => row.table === table && row.row?.id);
    if (!confirmed.length) continue;
    const ids = confirmed.map(({ row }) => row.id as string);
    const stored = new Map((await write.all(`SELECT id, body FROM ${ENTITY_TABLES[table]} WHERE body IS NOT NULL AND id IN (SELECT value FROM json_each(?))`, [idList(ids)])).map(([id, body]) => [id as string, JSON.parse(body as string)]));
    const pending = await pendingMutations(write, table, ids);
    const changed = new Map<string, any>();
    // A row confirmed twice continues from what the first confirmation stored.
    for (const { row, entity, mutationId } of confirmed) {
      const current = stored.get(row.id);
      const waiting = pending.get(row.id);
      const removed = Boolean((waiting?.payload as { tombstone?: unknown } | undefined)?.tombstone);
      // A later answer or take-back already moved the card on.
      if (waiting && (removed !== Boolean(row.deleted_at) || waiting.type !== "entity-mutation" && waiting.id !== mutationId)) continue;
      // A later edit still waiting keeps its own time, by which the last change wins.
      const updatedAt = waiting && waiting.id !== mutationId ? current?.updatedAt : row.updated_at ?? current?.updatedAt;
      const sameState = () => Number(row.revision) === current.revision && (row.deleted_at ?? null) === (current.deletedAt ?? null)
        && Date.parse(updatedAt) === Date.parse(current.updatedAt);
      if (!current || !entity && sameState()) continue;
      // A card change waiting to be sent is read from this row; a review confirmed meanwhile brings only its study state.
      const next = table === "cards" && entity
        ? waiting?.type === "entity-mutation" ? { ...current, study: entity.study, studyRevision: entity.studyRevision } : entity
        : {
            ...current,
            revision: Number(row.revision ?? current.revision ?? 1),
            updatedAt,
            deletedAt: row.deleted_at ?? current.deletedAt ?? null,
            updatedByDeviceId: row.updated_by_device_id ?? current.updatedByDeviceId ?? null,
          };
      stored.set(row.id, next);
      changed.set(row.id, next);
    }
    if (!changed.size) continue;
    if (table === "decks") await putDecks(write, [...changed.values()]);
    else if (table === "notes") {
      await write.run("UPDATE notes SET revision = ?, body_revision = ?, edited_at = ?, body = ? WHERE id = ?", [...changed.values()].map((note: Note) => [note.revision, note.revision, note.updatedAt, JSON.stringify(note), note.id]));
      for (const id of changed.keys()) write.changes.noteIds.add(id);
    } else if (table === "card_variants") {
      await putVariants(write, [...changed.values()]);
      for (const variant of changed.values() as Iterable<CardVariant>) touchedCards.add(variant.cardId);
    } else {
      await write.run("UPDATE cards SET body = ? WHERE id = ?", [...changed].map(([id, { variants: _variants, ...card }]) => [JSON.stringify(card), id]));
      for (const id of changed.keys()) touchedCards.add(id);
    }
  }
  if (!touchedCards.size) return;
  // The catalog follows, so a body equal to the cloud's stays current.
  const before = await readEntries(write, touchedCards);
  const reviewed = new Set(rows.flatMap(({ table, row, entity }) => table === "cards" && entity ? [row.id as string] : []));
  const cards = [...(await readCards(write, [...touchedCards])).values()].map((card) => ({ card, entry: (reviewed.has(card.id) ? cardEntry : editedCardEntry)(card, before.get(card.id)) }));
  await putCards(write, cards);
  await applyCatalogChanges(write, cards.map(({ card, entry }): CatalogChange => ({ before: before.get(card.id) ?? null, after: entry })));
  for (const { card } of cards) write.changes.cardIds.add(card.id);
}

async function deleteDeckTree(write: ReplicaWrite, deckId: string): ReturnType<WorkspaceRepository["deleteDeckTree"]> {
  const decks = await readDecks(write);
  const deletedIds = new Set([deckId]);
  for (let size = -1; size !== deletedIds.size;) {
    size = deletedIds.size;
    for (const deck of decks) if (deck.parentDeckId && deletedIds.has(deck.parentDeckId)) deletedIds.add(deck.id);
  }
  const [deletedDecks, left] = [decks.filter((deck) => deletedIds.has(deck.id)), decks.filter((deck) => !deletedIds.has(deck.id))];
  const nextSelectedDeckId = left[0]?.id ?? null!;
  if (!deletedDecks.length) return { deletedDeckIds: [], deletedDecks, nextSelectedDeckId };
  const deletedAt = new Date().toISOString();
  const ids = idList(deletedIds);
  // An unsent move into the tree lives only in the rows deleted here, the cloud has the card or deck elsewhere.
  const movedCards = jsonRows<Card>(await write.all(`SELECT c.body FROM cards c JOIN outbox o ON o.target = 'entity-mutation:cards:' || c.id
    WHERE c.body IS NOT NULL AND c.deck_id IN (SELECT value FROM json_each(?))`, [ids]));
  const unsentDecks = await pendingIdsOfTable(write, "decks");
  await stageMutations(write, write.userId, [
    ...movedCards.map((card) => tombstoneMutation("cards", card, deletedAt)),
    ...deletedDecks.filter(({ id }) => id === deckId || unsentDecks.has(id)).map((deck) => tombstoneMutation("decks", deck, deletedAt, deck.revision, { deckIds: [...deletedIds] })),
  ], write.changes);
  write.changes.decks = true;
  await write.all("DELETE FROM variants WHERE card_id IN (SELECT id FROM cards WHERE deck_id IN (SELECT value FROM json_each(?)))", [ids]);
  const deletedCards = await write.all("DELETE FROM cards WHERE deck_id IN (SELECT value FROM json_each(?)) RETURNING id, note_id", [ids]);
  for (const [id] of deletedCards) write.changes.cardIds.add(id as string);
  // An unsent content without cards would otherwise still reach the cloud.
  const deletedNotes = new Set((await write.all("DELETE FROM notes WHERE id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM cards WHERE note_id = notes.id) RETURNING id", [idList(deletedCards.map(([, noteId]) => noteId as string))])).map(([id]) => id));
  // Such a content no longer takes the cards along whose prompt it lost before.
  await stageMutations(write, write.userId, (await promptRemovals(write)).filter(({ noteId }) => deletedNotes.has(noteId))
    .map(({ mutation }) => tombstoneMutation("cards", { id: mutation.entityId! }, deletedAt, mutation.baseRevision)), write.changes);
  for (const table of ["review_events", "deck_study_summaries", "offline_decks", "offline_manifests"]) await write.all(`DELETE FROM ${table} WHERE deck_id IN (SELECT value FROM json_each(?))`, [ids]);
  await write.all("DELETE FROM decks WHERE id IN (SELECT value FROM json_each(?))", [ids]);
  await write.all("DELETE FROM statistics_snapshots");
  await touchShell(write, deletedAt);
  return { deletedDeckIds: [...deletedIds], deletedDecks, nextSelectedDeckId };
}

/** A shelved text of a content marks all its cards. */
async function setSyncConflicts(write: ReplicaWrite, conflicts: ReadonlyArray<{ noteId: string | null; cardId: string | null }>) {
  const noteIds = conflicts.flatMap(({ noteId }) => noteId ?? []);
  const rows = await write.all("SELECT id FROM cards WHERE note_id IN (SELECT value FROM json_each(?))", [idList(noteIds)]);
  const cardIds = [...new Set([...conflicts.flatMap(({ cardId }) => cardId ?? []), ...rows.map(([id]) => id as string)])].sort();
  if (JSON.stringify(cardIds) === JSON.stringify(await readMeta(write, CONFLICT_CARDS_KEY))) return;
  await putMeta(write, { [CONFLICT_CARDS_KEY]: cardIds });
  write.changes.conflictCardIds = cardIds;
}

/**
 * The account's data behind one database. It runs next to the database (in a worker on the web); every method takes and
 * returns plain values, and `publish` hears about each logged write before the write's own caller does.
 */
export function createReplicaStore({ database, userId, publish }: { database: SqlDatabase; userId: string; publish: (message: ReplicaMessage) => void }) {
  const search = createReplicaSearch(database);
  /** What the running sync read to send, so that a change made meanwhile knows the values it builds on. */
  let sent: ReadonlyMap<string, unknown> = new Map();
  /** Answer history of a card before each answer of this app session, so taking the answer back restores it. */
  const historyBeforeAnswer = new Map<string, CatalogReviewHistory>();
  // Once a change the app has already shown could not be stored, the later ones wait behind it: a full device might still
  // take a smaller one, which the repetition of the first would then overwrite.
  let shownChangeWaits = false;
  let knownVersion = 0;
  const followSearch = ({ delta: { version }, cardIds, noteIds }: ReplicaMessage) => {
    if (version > knownVersion + 1) search.reset();
    knownVersion = Math.max(knownVersion, version);
    search.changed(cardIds, noteIds);
  };

  const { read } = database;
  const write = async <T>(work: (write: ReplicaWrite) => Promise<T>): Promise<T> => {
    let message: ReplicaMessage | null = null;
    const result = await database.write(async (session) => {
      const changes = emptyChanges();
      const value = await work({ all: session.all, run: session.run, userId, changes });
      const { put, removed, cardIds, noteIds, decks, profile, updatedAt, status, conflictCardIds } = changes;
      if (put.length || removed.length || cardIds.size || noteIds.size || decks || profile || updatedAt || status || conflictCardIds) {
        const [[version]] = await session.all("UPDATE meta SET value = CAST(value AS INTEGER) + 1 WHERE key = 'version' RETURNING CAST(value AS INTEGER)");
        message = {
          delta: {
            version: version as number, put, removed, status, conflictCardIds,
            shell: { ...(decks ? { decks: await readDecks(session) } : {}), ...(profile ? { profile } : {}), ...(updatedAt ? { updatedAt } : {}) },
          },
          cardIds: [...cardIds],
          noteIds: [...noteIds],
        };
      }
      return value;
    });
    if (message) {
      followSearch(message);
      publish(message);
    }
    return result;
  };
  /** For changes the app has already shown: after a failure only a retry in their order gets through. */
  const writeShown = async <T>(retry: boolean, work: (write: ReplicaWrite) => Promise<T>) => {
    try {
      // Checked when its turn comes, as the earlier change may fail while this one is already queued.
      const result = await write((session) => {
        if (shownChangeWaits && !retry) throw new Error("Eine frühere Änderung wartet noch auf den Speicher.");
        return work(session);
      });
      shownChangeWaits = false;
      return result;
    } catch (error) {
      shownChangeWaits = true;
      throw error;
    }
  };

  const snapshot = async (session: SqlSession): Promise<ReplicaSnapshot> => ({
    version: (await readMeta<number>(session, "version"))!,
    shell: await readShell(session),
    status: (await readMeta<ReplicaStatus>(session, "replicaStatus"))!,
    conflictCardIds: await readMeta<string[]>(session, CONFLICT_CARDS_KEY) ?? [],
    outbox: await readOutbox(session),
  });
  /** The main thread is busy during a start, so a second call for the first counts would wait there twice. */
  const readStartSummaries = async (session: SqlSession, { shell: { profile, decks }, status }: ReplicaSnapshot) => {
    const startedAt = performance.now();
    const request = { dayStartHour: Number(profile.schedulerPreferences?.dayStartHour ?? 0), timeZone: profile.timezone };
    if (!await countsReviewDaysIn(session, request)) await startReviewDayCounts(session, request);
    const summaries = await listDeckSummaries(session, decks, status.catalogCompleteness, request);
    return { ...summaries, readMs: performance.now() - startedAt };
  };

  const operations = {
    /** Null while the caller's copy is current. */
    snapshotSince: (version: number) => read(async (session) => (await readMeta<number>(session, "version")) === version ? null : snapshot(session)),

    // Changes the app has already shown; `retry` marks the ordered repetition after a failure.
    recordAnswer: (retry: boolean, answer: StudyAnswer) => writeShown(retry, (session) => writeStudyAnswer(session, answer, historyBeforeAnswer)),
    saveDecks: (retry: boolean, decks: WorkspaceDeckSummary[], mutations: MutationInputs, updatedAt: string) => writeShown(retry, async (session) => {
      await putDecks(session, decks);
      await stageMutations(session, userId, mutations, session.changes);
      await touchShell(session, updatedAt);
    }),
    storeProfile: (retry: boolean, profile: Profile, mutations: MutationInputs, updatedAt: string) => writeShown(retry, async (session) => {
      await putMeta(session, { profile });
      session.changes.profile = profile;
      await stageMutations(session, userId, mutations, session.changes);
      await touchShell(session, updatedAt);
    }),
    removeMutations: (retry: boolean, ids: string[]) => writeShown(retry, (session) => removeMutations(session, ids, session.changes)),
    confirmRevisions: (retry: boolean, confirmations: RevisionConfirmation[]) => writeShown(retry, (session) => confirmMutationRevisions(session, confirmations, sent, session.changes)),
    markMutationsFailed: (retry: boolean, ids: string[], lastError: string | null) => writeShown(retry, (session) => markMutationsFailed(session, ids, lastError, session.changes)),

    readEntities: (mutations: Array<Pick<SyncOutboxMutation, "id" | "table" | "entityId">>) => read(async (session) => sent = await readEntities(session, mutations)),
    applyCloudVersions: (versions: CloudVersion[]) => write((session) => applyCloudVersions(session, versions)),
    forgetAnswersOfGoneCards: (mutationIds: string[]) => write((session) => forgetAnswersOfGoneCards(session, mutationIds)),
    applyConfirmedRows: (retry: boolean, rows: ConfirmedRow[]) => writeShown(retry, (session) => applyConfirmedRows(session, rows)),
    deleteDeckTree: (deckId: string) => write((session) => deleteDeckTree(session, deckId)),
    writeNoteGraphs: (changes: NoteGraphChange[]) => write((session) => writeNoteGraphs(session, changes)),
    writeCardIfCurrent: (change: NoteGraphChange) => write((session) => writeCardIfCurrent(session, change)),
    changeStudies: (cardIds: string[], change: StudyChange, occurredAt: string) => write((session) => changeStudies(session, cardIds, change, occurredAt)),

    applyAccountBootstrap: (retry: boolean, { decks, summaries, studyOverview, profile, status }: AccountBootstrap, updatedAt: string) => writeShown(retry, async (session) => {
      await applyCloudCatalogPages(session, [{ table: "decks", entities: decks, cursor: 0 }, { table: "deck_study_summaries", entities: summaries, cursor: 0 }], { keepComplete: true });
      if (studyOverview) await applyAccountStudyOverview(session, studyOverview);
      await putMeta(session, { profile });
      session.changes.profile = profile;
      await touchShell(session, updatedAt);
      await patchReplicaStatus(session, () => status);
    }),
    completeCatalog: (cursor: number | null) => write((session) => patchReplicaStatus(session, (status) => ({
      catalogCompleteness: "complete",
      catalogCursor: Math.max(status.catalogCursor, cursor ?? 0),
      catalogServerCursor: Math.max(status.catalogServerCursor, cursor ?? status.catalogCursor),
      passedOver: status.passedOver?.current ? { ...status.passedOver, current: false } : undefined,
    }))),
    // One transaction per page, as each one rewrites a large part of the indexes, unless something waits for its turn.
    async applyCloudCatalogPages(pages: CloudCatalogPage[], options: { keepComplete?: boolean }) {
      const steps = catalogSteps(pages);
      let changed = false;
      while (steps.length) {
        await write(async (session) => {
          do changed = await applyCloudCatalogPages(session, steps.shift()!, options) || changed;
          while (steps.length && !await database.isAwaited());
        });
      }
      return changed;
    },
    applyHydratedBodies: (bodies: { cards: Card[]; notes: Note[] }, state: "cached" | "downloaded", reloadedNoteIds: readonly string[]) => write(async (session) => {
      const changed = await applyHydratedBodies(session, bodies, state);
      if (reloadedNoteIds.length) await patchReplicaStatus(session, (status) => ({ notesToReload: status.notesToReload?.filter((id) => !reloadedNoteIds.includes(id)) }));
      return changed;
    }),
    applyDueForecast: (forecast: { contextKey: string; forecastByDay: Record<string, number> }) => write((session) => applyDueForecast(session, forecast)),
    setSyncConflicts: (conflicts: Parameters<typeof setSyncConflicts>[1]) => write((session) => setSyncConflicts(session, conflicts)),

    listDeckSummaries: async (request: DeckSummariesRequest) => {
      // The counting context rarely changes, so the frequent call stays a read.
      if (!await read((session) => countsReviewDaysIn(session, request))) await write((session) => startReviewDayCounts(session, request));
      return read(async (session) => listDeckSummaries(session, await readDecks(session), (await readMeta<ReplicaStatus>(session, "replicaStatus"))!.catalogCompleteness, request));
    },
    isAheadOfCloud: (deckIds: string[]) => read((session) => isAheadOfCloud(session, deckIds)),
    loadDueForecast: (request: DeckSummariesRequest) => read((session) => loadDueForecast(session, request)),
    loadReviewSession: (deckIds: string[], options: Parameters<typeof loadReviewSession>[2]) => read((session) => loadReviewSession(session, deckIds, options)),
    listCardReviewEvents: (cardId: string) => read(async (session) => jsonRows<ReviewEvent>(await session.all("SELECT body FROM review_events WHERE card_id = ? ORDER BY answered_at, id", [cardId]))),

    prepareSearch: () => search.prepare(),
    listCardPage: (deckIds: string[], request: CardPageRequest) => search.listPage(deckIds, request),
    listCardIds: (scope: string[], options: Parameters<typeof search.listCardIds>[1]) => search.listCardIds(scope, options),
    listSurplusDuplicateIds: (scope: string[], options: Parameters<typeof search.listSurplusDuplicateIds>[1]) => search.listSurplusDuplicateIds(scope, options),
    listCatalogPage: (deckId: string, request: { cursor?: CatalogCursor | null; limit?: number; sort?: CardPageRequest["sort"] }) => read((session) => readDeckPage(session, deckId, request)),
    loadCatalogEntries: (cardIds: string[]): Promise<Map<string, CardCatalogEntry>> => read((session) => readEntries(session, cardIds)),
    listTagDirectory: () => read(async (session) => {
      const builder = createTagDirectoryBuilder();
      for (const note of jsonRows<Note>(await session.all("SELECT json_object('importedTags', json_extract(body, '$.importedTags'), 'content', json_object('tags', json_extract(body, '$.content.tags'))) FROM notes WHERE deleted = 0 AND body IS NOT NULL"))) builder.add(note);
      return builder.entries();
    }),
    listNoteTypes: () => read(async (session) => (await session.all("SELECT id, json_extract(body, '$.name') FROM note_type_sources")).map(([id, name]) => ({ id: id as string, name: name as string }))
      .sort((left, right) => left.name.localeCompare(right.name, "de"))),
    loadNoteTypeSource: (id: string) => read(async (session) => jsonRows<NoteTypeSource>(await session.all("SELECT body FROM note_type_sources WHERE id = ?", [id]))[0] ?? null),

    loadCardBodies: (cardIds: string[]) => read((session) => readCurrentBodies(session, cardIds)),
    loadNotes: (noteIds: string[]) => read(async (session) => {
      const notes = await readNotes(session, noteIds);
      return noteIds.flatMap((id) => notes.get(id) ?? []);
    }),
    loadNoteGraphs: (noteIds: string[]) => read((session) => readNoteGraphs(session, noteIds)),
    missingCardBodyIds: (cardIds: string[]) => read((session) => missingCardBodyIds(session, cardIds)),
    listCardIdsWithoutBody: () => read(listCardIdsWithoutBody),
    listUpcomingCardIds: (newCards: Array<[string, number]>, until: string) => read((session) => listUpcomingCardIds(session, newCards, until)),
    markCardBodiesResident: (cardIds: string[], state: "cached" | "downloaded") => write((session) => markCardBodiesResident(session, cardIds, state)),
    touchCardBodies: (cardIds: string[], protectedUntil: string | null) => write((session) => touchCardBodies(session, cardIds, protectedUntil)),
    evictCachedCardBodies: (bytesToFree: number, protectedCardIds: string[]) => write((session) => evictCachedCardBodies(session, bytesToFree, protectedCardIds)),
    deckBodyResidency: (deckId: string) => read((session) => deckBodyResidency(session, deckId)),

    saveOfflineDeck: (record: OfflineDeckRecord) => write((session) => putOfflineDecks(session, [record])),
    listOfflineDecks: () => read(async (session) => jsonRows<OfflineDeckRecord>(await session.all("SELECT body FROM offline_decks ORDER BY deck_id"))),
    removeOfflineDeck: (deckId: string) => write((session) => removeOfflineDeck(session, deckId)),
    appendOfflineManifest: (deckId: string, cards: OfflineCardManifestEntry[], media: OfflineMediaManifestEntry[], options: { reset?: boolean }) => write((session) => appendOfflineManifest(session, deckId, cards, media, options)),
    readOfflineManifest: (deckId: string) => read((session) => readOfflineManifest(session, deckId)),
    clearOfflineManifest: (deckId: string) => write((session) => clearOfflineManifest(session, deckId)),

    cacheStatisticsSnapshot: (id: string, value: AccountStatisticsSnapshot) => write((session) => session.run("INSERT INTO statistics_snapshots(id, body) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body", [[id, JSON.stringify(value)]])),
    readStatisticsSnapshot: (id: string) => read(async (session) => jsonRows<AccountStatisticsSnapshot>(await session.all("SELECT body FROM statistics_snapshots WHERE id = ?", [id]))[0] ?? null),
    readSyncMetadata: (key: string) => read((session) => readMeta<unknown>(session, `sync:${key}`)),
    writeSyncMetadata: (key: string, value: unknown) => write((session) => putMeta(session, { [`sync:${key}`]: value })),

    interruptedImport: () => read(readInterruptedImport),
    requeueImport: (scope: ImportVerificationScope, repairScope: ImportVerificationRepairScope | null) => write((session) => requeueImport(session, scope, repairScope)),
  };

  return {
    operations,
    /** Creates the tables on first use; `initialState` only fills an empty database. */
    open: (initialState: WorkspaceState): Promise<OpenedReplica> => database.write(async (session) => {
      await createSchema(session);
      await renameAnkiReviews(session);
      if (await readMeta(session, "version") === null) await writeInitialState({ all: session.all, run: session.run, userId, changes: emptyChanges() }, initialState);
      const opened = await snapshot(session);
      knownVersion = opened.version;
      return opened.shell.decks.length ? { ...opened, startSummaries: await readStartSummaries(session, opened) } : opened;
    }),
    /** `chunks` are read one at a time, each only after the one before is stored. */
    commitImport: (chunks: AsyncIterable<ImportGraphChunk>, settings: ImportCommitSettings, onCommittedCards: (count: number) => void) => runImportCommit({ write, isAwaited: database.isAwaited }, chunks, settings, onCommittedCards),
    /** Another tab changed the database. */
    changedElsewhere: followSearch,
    close: () => database.close(),
  };
}

export type ReplicaStore = ReturnType<typeof createReplicaStore>;
export type ReplicaOperations = ReplicaStore["operations"];
