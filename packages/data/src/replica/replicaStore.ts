import type { Card, CardVariant, Deck, ImportVerificationRepairScope, ImportVerificationScope, Note, Profile, ReviewEvent } from "#core/coreTypes.ts";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { createTagDirectoryBuilder } from "#core/tagDirectory.ts";
import { withStudyEvents, type AccountStatisticsSnapshot, type CardCatalogEntry, type CatalogReviewHistory, type OfflineCardManifestEntry, type OfflineDeckRecord, type OfflineMediaManifestEntry, type ReplicaStatus } from "#core/workspaceReplica.ts";
import type { CloudCatalogPage, CloudEntityPage } from "../cloudRepository.ts";
import type { SyncOutboxMutation } from "../syncEngine.ts";
import { tombstoneMutation } from "../syncMutationPlanner.ts";
import type { AccountBootstrap, CardPageRequest, CatalogCursor, NoteGraphChange, WorkspaceDeckSummary, WorkspaceRepository } from "../workspaceRepository.ts";
import {
  appendOfflineManifest, applyHydratedBodies, clearOfflineManifest, deckBodyResidency, evictCachedCardBodies, markCardBodiesResident, missingCardBodyIds,
  readCurrentBodies, readNoteGraphs, readOfflineManifest, removeOfflineDeck, touchCardBodies,
} from "./replicaBodies.ts";
import { applyCloudCatalogPages, applyCloudDecks, patchReplicaStatus, putDecks, putOfflineDecks, readDecks, readShell, touchShell, type ReplicaChanges, type ReplicaWrite } from "./replicaCatalog.ts";
import type { DeckSummariesRequest } from "./deckSummaries.ts";
import { readInterruptedImport, requeueImport, runImportCommit, type ImportCommitSettings, type ImportGraphChunk } from "./replicaImport.ts";
import { writeCardIfCurrent, writeNoteGraphs } from "./replicaNotes.ts";
import {
  confirmMutationRevisions, identified, markMutationsFailed, outboxTarget, pendingIdsOfTable, pendingMutations, readOutbox, removeMutations, stageMutations,
  type RevisionConfirmation, type StudyAnswer,
} from "./replicaOutbox.ts";
import { cardEntry, createSchema, jsonRows, putCards, putMeta, putNotes, putVariants, readCards, readEntries, readMeta, readNotes } from "./replicaRows.ts";
import { changeStudies, loadReviewSession, putReviewEvents, writeStudyAnswer, type StudyChange } from "./replicaReviews.ts";
import { createReplicaSearch, readDeckPage } from "./replicaSearch.ts";
import { initialSnapshot, type ReplicaDelta, type ReplicaSnapshot } from "./replicaSnapshot.ts";
import { applyAccountStudyOverview, applyCatalogChanges, applyDueForecast, countsReviewDaysIn, listDeckSummaries, loadDueForecast, putDeckStudySummaries, startReviewDayCounts, type CatalogChange } from "./replicaStudyOverview.ts";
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
const ENTITY_TABLES = { decks: "decks", notes: "notes", cards: "cards", card_variants: "variants" } as const;
type EntityTable = keyof typeof ENTITY_TABLES;
const BODY_TABLES: Record<string, [table: string, key: string]> = {
  ...Object.fromEntries(Object.entries(ENTITY_TABLES).map(([name, table]) => [name, [table, "id"]])),
  review_events: ["review_events", "id"],
  note_type_sources: ["note_type_sources", "id"],
  note_sources: ["note_sources", "note_id"],
};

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
    for (const { row, entity } of confirmed) {
      const current = stored.get(row.id);
      const waiting = pending.get(row.id);
      const payload = waiting?.payload as { tombstone?: unknown; card?: { updatedAt?: string }; variant?: { updatedAt?: string } } | undefined;
      if (waiting && (Boolean(payload?.tombstone) !== Boolean(row.deleted_at) || waiting.type === "review-undo" && Date.parse(row.updated_at) !== Date.parse(payload?.[table === "cards" ? "card" : "variant"]?.updatedAt ?? ""))) continue;
      if (!current || !entity && Number(row.revision) === current.revision && (row.deleted_at ?? null) === (current.deletedAt ?? null)) continue;
      // A card change waiting to be sent is read from this row; a review confirmed meanwhile brings only its study state.
      const next = table === "cards" && entity
        ? waiting?.type === "entity-mutation" ? { ...current, study: entity.study, studyRevision: entity.studyRevision } : entity
        : {
            ...current,
            revision: Number(row.revision ?? current.revision ?? 1),
            ...(table === "decks" ? {} : { updatedAt: row.updated_at ?? current.updatedAt }),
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
  const cards = [...(await readCards(write, [...touchedCards])).values()].map((card) => ({ card, entry: cardEntry(card, before.get(card.id)) }));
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
  // An unsent move into the tree lives only in the rows deleted here, the cloud has the card elsewhere; one with an
  // unsent answer stays there, as the answer would fail after the deletion.
  const movedCards = jsonRows<Card>(await write.all(`SELECT c.body FROM cards c JOIN outbox o ON o.target = 'entity-mutation:cards:' || c.id
    WHERE c.body IS NOT NULL AND c.deck_id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM outbox r WHERE r.review_card = c.id)`, [ids]));
  const unsentDecks = await pendingIdsOfTable(write, "decks");
  await stageMutations(write, write.userId, [
    ...movedCards.map((card) => tombstoneMutation("cards", card, deletedAt)),
    ...[deckId, ...[...unsentDecks].filter((id) => id !== deckId && deletedIds.has(id))].map((id) => ({ type: "deck-command", table: "decks", entityId: id, payload: { deckId: id, deletedAt } })),
  ], write.changes);
  write.changes.decks = true;
  await write.all("DELETE FROM variants WHERE card_id IN (SELECT id FROM cards WHERE deck_id IN (SELECT value FROM json_each(?)))", [ids]);
  for (const [id] of await write.all("DELETE FROM cards WHERE deck_id IN (SELECT value FROM json_each(?)) RETURNING id", [ids])) write.changes.cardIds.add(id as string);
  for (const table of ["review_events", "deck_study_summaries", "offline_decks", "offline_manifests"]) await write.all(`DELETE FROM ${table} WHERE deck_id IN (SELECT value FROM json_each(?))`, [ids]);
  await write.all("DELETE FROM decks WHERE id IN (SELECT value FROM json_each(?))", [ids]);
  await write.all("DELETE FROM statistics_snapshots");
  await touchShell(write, deletedAt);
  return { deletedDeckIds: [...deletedIds], deletedDecks, nextSelectedDeckId };
}

/** Before a conflict is settled its waiting change goes; the cloud's version replaces the local row, or it loads again. */
async function prepareConflictResolution(write: ReplicaWrite, target: { table: string; entityId: string }, takeCloudVersion: boolean) {
  const { table, entityId } = target;
  const [waiting] = await write.all("SELECT id FROM outbox WHERE target = ?", [outboxTarget({ type: "entity-mutation", table, entityId })]);
  if (waiting) await removeMutations(write, [waiting[0] as string], write.changes);
  if (!takeCloudVersion) return;
  if (table === "decks") {
    await write.all("DELETE FROM decks WHERE id = ?", [entityId]);
    write.changes.decks = true;
  } else if (table === "notes") {
    await write.all("UPDATE notes SET body = NULL, body_revision = NULL WHERE id = ?", [entityId]);
  } else if (table === "cards") {
    const variants = [...await pendingIdsOfTable(write, "card_variants")];
    await write.all("UPDATE cards SET body = NULL, resident = 0 WHERE id = ?", [entityId]);
    await write.all("DELETE FROM variants WHERE card_id = ? AND id NOT IN (SELECT value FROM json_each(?))", [entityId, idList(variants)]);
  } else if (table === "card_variants") {
    await write.all("DELETE FROM variants WHERE id = ?", [entityId]);
  }
}

/** Conflicts on a deck or content mark all their cards. */
async function setSyncConflicts(write: ReplicaWrite, conflicts: readonly any[]) {
  const ids = (values: unknown[]) => idList(values.filter(Boolean).map(String));
  const rows = await write.all("SELECT id FROM cards WHERE deck_id IN (SELECT value FROM json_each(?)) OR note_id IN (SELECT value FROM json_each(?))", [
    ids(conflicts.map((conflict) => conflict?.entityTable === "decks" && conflict.entityId)),
    ids(conflicts.map((conflict) => conflict?.noteId)),
  ]);
  const cardIds = [...new Set([...conflicts.flatMap((conflict) => conflict?.cardId ? [String(conflict.cardId)] : []), ...rows.map(([id]) => id as string)])].sort();
  if (JSON.stringify(cardIds) === JSON.stringify(await readMeta(write, CONFLICT_CARDS_KEY))) return;
  await putMeta(write, { [CONFLICT_CARDS_KEY]: cardIds });
  write.changes.conflictCardIds = cardIds;
}

async function applyCloudPage(write: ReplicaWrite, page: CloudEntityPage) {
  if (page.table === "decks") await applyCloudDecks(write, page.entities as Deck[]);
  else if (page.table === "notes") await applyHydratedBodies(write, { cards: [], notes: page.entities as Note[] }, "cached", { resolved: true });
  else if (page.table === "cards") await applyHydratedBodies(write, { cards: page.entities as Card[], notes: [] }, "cached", { resolved: true });
  else if (page.table === "card_variants") {
    const variants = page.entities as CardVariant[];
    const cards = await readCards(write, variants.map((variant) => variant.cardId));
    await putVariants(write, variants.filter((variant) => cards.has(variant.cardId)));
  }
}

/** The bodies a sync sends for these changes; a removal or a vanished entity has none. */
async function readEntities(session: SqlSession, mutations: ReadonlyArray<Pick<SyncOutboxMutation, "id" | "table" | "entityId">>) {
  const entities = new Map<string, unknown>();
  const byTable = new Map<string, typeof mutations[number][]>();
  for (const mutation of mutations) if (BODY_TABLES[mutation.table ?? ""]) byTable.set(mutation.table!, [...byTable.get(mutation.table!) ?? [], mutation]);
  for (const [name, wanted] of byTable) {
    const [table, key] = BODY_TABLES[name];
    const bodies = new Map((await session.all(`SELECT ${key}, body FROM ${table} WHERE body IS NOT NULL AND ${key} IN (SELECT value FROM json_each(?))`, [idList(wanted.map((mutation) => mutation.entityId!))])).map(([id, body]) => [id as string, body as string]));
    for (const mutation of wanted) if (bodies.has(mutation.entityId!)) entities.set(mutation.id, JSON.parse(bodies.get(mutation.entityId!)!));
  }
  return entities;
}

/**
 * The account's data behind one database. It runs next to the database (in a worker on the web); every method takes and
 * returns plain values, and `publish` hears about each logged write before the write's own caller does.
 */
export function createReplicaStore({ database, userId, publish }: { database: SqlDatabase; userId: string; publish: (message: ReplicaMessage) => void }) {
  const search = createReplicaSearch(database);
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
    confirmRevisions: (retry: boolean, confirmations: RevisionConfirmation[]) => writeShown(retry, (session) => confirmMutationRevisions(session, confirmations, session.changes)),
    markMutationsFailed: (retry: boolean, ids: string[], lastError: string | null) => writeShown(retry, (session) => markMutationsFailed(session, ids, lastError, session.changes)),

    readEntities: (mutations: Array<Pick<SyncOutboxMutation, "id" | "table" | "entityId">>) => read((session) => readEntities(session, mutations)),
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
    }))),
    applyCloudCatalogPages: (pages: CloudCatalogPage[], options: { keepComplete?: boolean }) => write((session) => applyCloudCatalogPages(session, pages, options)),
    applyCloudPage: (page: CloudEntityPage) => write((session) => applyCloudPage(session, page)),
    applyHydratedBodies: (bodies: { cards: Card[]; notes: Note[] }, state: "cached" | "downloaded", options: { resolved?: boolean }) => write((session) => applyHydratedBodies(session, bodies, state, options)),
    applyDueForecast: (forecast: { contextKey: string; forecastByDay: Record<string, number> }) => write((session) => applyDueForecast(session, forecast)),
    setSyncConflicts: (conflicts: any[]) => write((session) => setSyncConflicts(session, conflicts)),
    prepareConflictResolution: (target: { table: string; entityId: string }, takeCloudVersion: boolean) => write((session) => prepareConflictResolution(session, target, takeCloudVersion)),

    listDeckSummaries: async (request: DeckSummariesRequest) => {
      // The counting context rarely changes, so the frequent call stays a read.
      if (!await read((session) => countsReviewDaysIn(session, request))) await write((session) => startReviewDayCounts(session, request));
      return read(async (session) => listDeckSummaries(session, await readDecks(session), (await readMeta<ReplicaStatus>(session, "replicaStatus"))!.catalogCompleteness, request));
    },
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
    open: (initialState: WorkspaceState) => database.write(async (session) => {
      await createSchema(session);
      if (await readMeta(session, "version") === null) await writeInitialState({ all: session.all, run: session.run, userId, changes: emptyChanges() }, initialState);
      const opened = await snapshot(session);
      knownVersion = opened.version;
      return opened;
    }),
    /** `chunks` are read one at a time, each only after the one before is stored. */
    commitImport: (chunks: AsyncIterable<ImportGraphChunk>, settings: ImportCommitSettings, onCommittedCards: (count: number) => void) => runImportCommit(write, chunks, settings, onCommittedCards),
    /** Another tab changed the database. */
    changedElsewhere: followSearch,
    close: () => database.close(),
  };
}

export type ReplicaStore = ReturnType<typeof createReplicaStore>;
export type ReplicaOperations = ReplicaStore["operations"];
