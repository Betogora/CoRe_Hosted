import { createDefaultDeckSettings, makeId, rescheduleCard, resetCardStudy, restoreCardStudy, setCardLeech } from "./coreModel.ts";
import { normalizeWorkspaceState } from "./coreRepository.ts";
import type {
  Card,
  CardVariant,
  Deck,
  ImportVerificationRepairScope,
  ImportVerificationScope,
  Note,
  Profile,
  ReviewEvent,
} from "./coreTypes.ts";
import type { WorkspaceState } from "./coreWorkspace.ts";
import type { CloudCatalogPage, CloudEntityPage } from "./cloudRepository.ts";
import type { ReviewAnswerResult } from "./reviewService.ts";
import type { ImportCommitGraph, NoteTypeSource } from "./apkgImport.ts";
import { getLearningDayKey, getLearningDayRange } from "./learningDay.ts";
import { insertEntityMutation, planEntityMutations, tombstoneMutation } from "./syncMutationPlanner.ts";
import { MANUAL_BURY_KIND, MANUAL_UNBURY_KIND } from "./siblingBurying.ts";
import { createTagDirectoryBuilder } from "./tagDirectory.ts";
import type { StatisticsSelection } from "./statisticsModel.ts";
import { changeProfile, requireCompleteProfile, type ProfileChange } from "./profileIntegrity.ts";
import { markStartupPhaseReady, markStartupPhaseStarted } from "./appPerformance.ts";
import {
  catalogEntryFromCard,
  withStudyEvents,
  MANUAL_RESCHEDULE_KIND,
  type AccountBaselineState,
  type AccountStatisticsSnapshot,
  type AccountStudyOverview,
  type CardBodyResidencyRecord,
  type DeckStudySummary,
  type ReplicaStatus,
} from "./workspaceReplica.ts";
import {
  STORE,
  type NoteGraphChange,
  type StoredCard,
  type StoredCardCatalog,
  type StoredReviewDayCounts,
  type WorkspaceDeckSummary,
  requestResult,
  transactionDone,
  iterateCursor,
  deleteCursor,
  openDatabase,
  cardRecord,
  variantRecord,
  hydrateCard,
  storedCatalogRecord,
  catalogRecordFor, deckCatalogRange,
  readNoteGraphWrites, noteGraphCatalogChanges, putNoteGraphs, readInterruptedImport,
  rewriteResidency,
  deckRecord,
  mutationId,
  loadShell,
  writeState,
  emptyDeckStudySummary,
} from "./indexedDbStore.ts";
import { loadAnsweredTodayFrom } from "./indexedDbStudyCounts.ts";
import { createReplicaOutbox, type StoredOutboxRow } from "./indexedDbOutbox.ts";
import { createCatalogSearch, type CardPageRequest } from "./indexedDbCatalogSearch.ts";
import { createStudyOverview } from "./indexedDbStudyOverview.ts";
import { createReviewWrites } from "./indexedDbReviews.ts";
import { writeCloudCatalogPages } from "./indexedDbCatalogSync.ts";
import { createCardBodies, readCardBodies, readNotes } from "./indexedDbCardBodies.ts";
import type { ImportCommitOptions, ImportWriteLease } from "./indexedDbImportCommit.ts";

export type { NoteGraphChange, WorkspaceDeckSummary } from "./indexedDbStore.ts";
export type { ReimportTargets } from "./indexedDbImportCommit.ts";

interface IndexedDbRepositoryOptions {
  userId: string;
  initialState: WorkspaceState;
  indexedDb?: IDBFactory | null;
}

export async function createIndexedDbCoreRepository({ userId, initialState, indexedDb = globalThis.indexedDB }: IndexedDbRepositoryOptions) {
  if (!userId) throw new Error("IndexedDB-Repository braucht eine Account-ID.");
  if (!indexedDb) throw new Error("IndexedDB ist in diesem Browser nicht verfügbar.");
  markStartupPhaseStarted("indexedDbOpen");
  const database = await openDatabase(indexedDb, userId);
  markStartupPhaseReady("indexedDbOpen");
  markStartupPhaseStarted("indexedDbShell");
  let shell = await loadShell(database);
  markStartupPhaseReady("indexedDbShell", { deckCount: shell?.decks.length ?? 0 });
  let writeChain: Promise<void> = Promise.resolve();
  // A sync waits for a running import; otherwise it uploads and pulls back the import chunk by chunk while it grows.
  let importCommit: Promise<unknown> = Promise.resolve();
  // Tabs of one account share the database, so a write that reads first must not interleave with another tab's write.
  const enqueueWrite = <T,>(write: () => Promise<T>): Promise<T> => {
    const result = writeChain.catch(() => undefined).then(typeof navigator !== "undefined" && navigator.locks ? async () => await navigator.locks.request(`core-write-${userId}`, write) : write);
    writeChain = result.then(() => undefined, () => undefined);
    return result;
  };

  if (!shell) {
    const initializedState = normalizeWorkspaceState(initialState);
    await writeState(database, initializedState);
    shell = await loadShell(database);
  }

  markStartupPhaseStarted("indexedDbStartupMetadata");
  const startupTransaction = database.transaction([STORE.outbox, STORE.syncMetadata], "readonly");
  const startupSyncMetadata = startupTransaction.objectStore(STORE.syncMetadata);
  const [outboxRows, reviewHourCountRow, reviewDayCountRow, syncConflictCardIdRow, replicaStatusRow, studyOverviewRow] = await Promise.all([
    requestResult<StoredOutboxRow[]>(startupTransaction.objectStore(STORE.outbox).index("createdAt").getAll()),
    requestResult<{ value?: Record<string, number> } | undefined>(startupSyncMetadata.get("reviewHourCounts")),
    requestResult<{ value?: StoredReviewDayCounts } | undefined>(startupSyncMetadata.get("reviewDayCounts")),
    requestResult<{ value?: string[] } | undefined>(startupSyncMetadata.get("syncConflictCardIds")),
    requestResult<{ value?: ReplicaStatus } | undefined>(startupSyncMetadata.get("replicaStatus")),
    requestResult<{ value?: AccountStudyOverview } | undefined>(startupSyncMetadata.get("accountStudyOverview")),
  ]);
  await transactionDone(startupTransaction);

  const flushWrites = () => writeChain;
  const { outbox, pendingEntityMutation, pendingEntityIdsForTable, pendingEntityMutationIds, stageMutations } = createReplicaOutbox({ userId, database, outboxRows, enqueueWrite, flushWrites });
  markStartupPhaseReady("indexedDbStartupMetadata", { outboxCount: outbox.count() });
  // The shell changes before the queued write, so a profile patch made meanwhile builds on this profile.
  const storeProfile = (profile: Profile, mutationBatch?: ReturnType<typeof stageMutations>) => {
    const updatedAt = new Date().toISOString();
    shell = { ...shell!, profile, updatedAt };
    return enqueueWrite(async () => {
      const transaction = database.transaction([STORE.meta, STORE.outbox], "readwrite");
      transaction.objectStore(STORE.meta).put({ key: "profile", value: profile });
      transaction.objectStore(STORE.meta).put({ key: "updatedAt", value: updatedAt });
      mutationBatch?.write(transaction);
      await transactionDone(transaction);
    });
  };
  let syncConflictCardIds = new Set<string>(syncConflictCardIdRow?.value ?? []);
  let replicaStatus: ReplicaStatus = replicaStatusRow?.value ?? {
    accountBaselineState: shell!.decks.length > 0 ? "nonempty" : "uninitialized",
    catalogCompleteness: "empty",
    catalogCursor: 0, catalogServerCursor: 0,
  };
  const catalogSearch = createCatalogSearch(database, flushWrites);
  const { markCatalogChanged, ensureSearchIndex } = catalogSearch;

  const putSyncMetadata = async (key: string, value: unknown) => {
    const transaction = database.transaction(STORE.syncMetadata, "readwrite");
    transaction.objectStore(STORE.syncMetadata).put({ key, value });
    await transactionDone(transaction);
  };

  const studyOverview = createStudyOverview({
    database,
    flushWrites,
    decks: () => shell!.decks,
    isCatalogComplete: () => replicaStatus.catalogCompleteness === "complete",
    putSyncMetadata,
    initial: {
      studyOverview: studyOverviewRow?.value ?? null,
      reviewHourCounts: reviewHourCountRow?.value ?? null,
      reviewDayCounts: reviewDayCountRow?.value ?? null,
    },
  });
  const { applyReplicaCatalogChanges, applyReplicaCatalogChange } = studyOverview;
  const reviewWrites = createReviewWrites({ database, enqueueWrite, stageMutations, studyOverview, markCatalogChanged });
  const cardBodies = createCardBodies(database, {
    flushWrites,
    pendingEntityMutation,
    pendingEntityIdsForTable,
    markCatalogChanged,
    applyReplicaCatalogChange,
  });
  const { loadCardBody, loadCardBodies, readResidentBodies, loadNoteGraph, applyHydratedBodies } = cardBodies;

  const replaceShellDecks = (decks: WorkspaceDeckSummary[], updatedAt = new Date().toISOString()) => {
    const replacements = new Map(decks.map((deck) => [deck.id, deck]));
    shell = { ...shell!, decks: [...decks, ...shell!.decks.filter((deck) => !replacements.has(deck.id))], updatedAt };
  };

  /**
   * Manual study changes (reschedule, reset, leech, bury, undo) travel as idempotent manual review events, so they
   * never conflict with reviews or card edits on other devices; statistics and FSRS ignore them.
   */
  const applyManualStudyChanges = (cardIds: string[], kind: string, change: (card: Card) => Card, occurredAt: string) => {
    const idsToUpdate = [...new Set(cardIds.filter(Boolean))];
    if (!idsToUpdate.length) return Promise.resolve([] as Card[]);
    return enqueueWrite(async () => {
      const transaction = database.transaction([STORE.cards, STORE.variants, STORE.notes, STORE.reviewEvents, STORE.cardCatalog, STORE.bodyResidency, STORE.deckStudySummaries, STORE.outbox, STORE.meta, STORE.syncMetadata], "readwrite");
      const completed = transactionDone(transaction);
      const cards = await readCardBodies(transaction, idsToUpdate);
      if (cards.some((card) => !card || card.deletedAt)) {
        transaction.abort();
        await completed.catch(() => undefined);
        throw new Error("Mindestens eine Karte wurde nicht gefunden.");
      }
      const notes = await readNotes(transaction, cards.map((card) => card!.noteId));
      const changes = (cards as Card[]).flatMap((previous) => {
        const card = change(previous);
        if (card === previous) return [];
        const event: ReviewEvent = {
          id: makeId(),
          userId,
          deckId: card.deckId,
          cardId: card.id,
          variantId: null,
          rating: "manual",
          answeredAt: occurredAt,
          responseTimeMs: null,
          schedulerBefore: { card: { state: previous.study.state, dueAt: previous.study.dueAt, intervalDays: previous.study.intervalDays } },
          schedulerAfter: { card: { state: card.study.state, dueAt: card.study.dueAt, intervalDays: card.study.intervalDays } },
          flags: { kind },
          createdAt: occurredAt,
        };
        return [{ previous, card, event }];
      });
      if (!changes.length) {
        await completed;
        return cards as Card[];
      }
      const mutationBatch = stageMutations(changes.map(({ card, event }) => ({
        type: "review-atomic",
        table: "review_events",
        entityId: event.id,
        payload: { event, card: { id: card.id, study: card.study, updatedAt: card.updatedAt }, variant: null },
      })));
      const storedCatalogs = await Promise.all(changes.map(({ card }) => requestResult<StoredCardCatalog | undefined>(transaction.objectStore(STORE.cardCatalog).get(card.id))));
      const catalogChanges = changes.map(({ previous, card, event }, index) => {
        const note = notes.get(card.noteId) ?? null;
        const previousCatalog = storedCatalogs[index] ?? catalogRecordFor(previous, note);
        const nextCatalog = catalogRecordFor(card, note, withStudyEvents(previousCatalog, [event]));
        transaction.objectStore(STORE.cards).put(cardRecord(card));
        transaction.objectStore(STORE.reviewEvents).put(event);
        transaction.objectStore(STORE.cardCatalog).put(nextCatalog); markCatalogChanged(nextCatalog.id);
        rewriteResidency(transaction, nextCatalog);
        return { deckId: card.deckId, before: previousCatalog, after: nextCatalog };
      });
      await applyReplicaCatalogChanges(transaction, catalogChanges, occurredAt);
      mutationBatch.write(transaction);
      transaction.objectStore(STORE.meta).put({ key: "updatedAt", value: occurredAt });
      await completed;
      shell = { ...shell!, updatedAt: occurredAt };
      return changes.map((change) => change.card);
    });
  };

  /** Stores, catalog, deck summaries and outbox change in one transaction. */
  const writeNoteGraphsNow = async (changes: NoteGraphChange[]) => {
    if (!changes.length) return;
    const updatedAt = new Date().toISOString();
    const mutationBatch = stageMutations(planEntityMutations(
      { notes: changes.flatMap((change) => change.previous ? [change.previous.note] : []), cards: changes.flatMap((change) => change.previous?.cards ?? []) },
      { notes: changes.map((change) => change.next.note), cards: changes.flatMap((change) => change.next.cards) },
    ));
    const stores = [STORE.notes, STORE.cards, STORE.variants, STORE.cardCatalog, STORE.bodyResidency, STORE.deckStudySummaries, STORE.outbox, STORE.meta, STORE.syncMetadata];
    const transaction = database.transaction(stores, "readwrite");
    const done = transactionDone(transaction);
    const writes = await readNoteGraphWrites(transaction, changes);
    putNoteGraphs(transaction, changes, writes, markCatalogChanged);
    await applyReplicaCatalogChanges(transaction, noteGraphCatalogChanges(writes), updatedAt);
    mutationBatch.write(transaction);
    transaction.objectStore(STORE.meta).put({ key: "updatedAt", value: updatedAt });
    await done;
    shell = { ...shell!, updatedAt };
  };
  const writeNoteGraphs = (changes: NoteGraphChange[]) => enqueueWrite(() => writeNoteGraphsNow(changes));

  const persistReplicaStatus = async (patch: Partial<ReplicaStatus>) => {
    replicaStatus = { ...replicaStatus, ...patch };
    await putSyncMetadata("replicaStatus", replicaStatus);
    return replicaStatus;
  };

  /**
   * Applies one catalog delta page per transaction, in order; search texts join their catalog rows before the write.
   * Account deltas (`keepComplete`) only advance a complete replica, which stays searchable while the pull catches up.
   */
  const applyCloudCatalogPages = async (pages: CloudCatalogPage[], { keepComplete = false } = {}) => {
    await writeChain;
    await writeCloudCatalogPages(database, pages, {
      pendingEntityMutation,
      pendingEntityIdsForTable,
      markCatalogChanged,
      markCatalogReset: catalogSearch.markCatalogReset,
      applyReplicaCatalogChanges,
    });
    if (pages.some((page) => page.table === "decks")) shell = await loadShell(database);
    await persistReplicaStatus({
      catalogCursor: Math.max(replicaStatus.catalogCursor, ...pages.map((page) => page.cursor)),
      catalogCompleteness: keepComplete && replicaStatus.catalogCompleteness === "complete" ? "complete" : "partial",
    });
  };

  /** Reads and writes in one turn of the write queue, so an answer recorded meanwhile is never overwritten. */
  const updateCard = (cardId: string, updater: (card: Card, note: Note) => Card) => enqueueWrite(async () => {
    const [body] = await readResidentBodies([cardId]);
    if (!body) return null;
    const next = updater(body.card, body.note);
    if (next === body.card) return body;
    await writeNoteGraphsNow([{ previous: { note: body.note, cards: [body.card] }, next: { note: body.note, cards: [next] } }]);
    return { card: next, note: body.note };
  });

  const saveDeckMetadata = (decks: Array<Deck | WorkspaceDeckSummary>) => {
    const previous = new Map(shell!.decks.map((deck) => [deck.id, deck]));
    const next = decks.map(deckRecord);
    const updatedAt = new Date().toISOString();
    const mutationBatch = stageMutations(planEntityMutations(
      { decks: next.flatMap((deck) => previous.has(deck.id) ? [{ ...previous.get(deck.id)!, cards: [], reviewEvents: [] } as Deck] : []) },
      { decks: next.map((deck) => ({ ...deck, cards: [], reviewEvents: [] } as Deck)) },
    ));
    replaceShellDecks(next, updatedAt);
    void enqueueWrite(async () => {
      const transaction = database.transaction([STORE.decks, STORE.outbox, STORE.meta, STORE.deckStudySummaries], "readwrite");
      for (const deck of next) {
        transaction.objectStore(STORE.decks).put(deck);
        if (!previous.has(deck.id)) transaction.objectStore(STORE.deckStudySummaries).put(emptyDeckStudySummary(deck.id));
      }
      mutationBatch.write(transaction);
      transaction.objectStore(STORE.meta).put({ key: "updatedAt", value: updatedAt });
      await transactionDone(transaction);
    });
    return next.map((deck) => ({ ...deck, cards: [], reviewEvents: [] } as Deck));
  };

  return {
    loadShell: async () => shell!,
    getShellState(): WorkspaceState {
      return {
        version: 6,
        profile: shell!.profile,
        decks: shell!.decks.map((deck) => ({ ...deck, cards: [], reviewEvents: [] } as Deck)),
        notes: [],
        updatedAt: shell!.updatedAt,
      };
    },
    getReplicaStatus: () => ({ ...replicaStatus }),
    setAccountBaselineState(state: AccountBaselineState, serverCatalogCursor = replicaStatus.catalogServerCursor) {
      return persistReplicaStatus({ accountBaselineState: state, catalogServerCursor: Math.max(0, serverCatalogCursor) });
    },
    async completeCatalogReconciliation(serverCatalogCursor = replicaStatus.catalogCursor) {
      await writeChain;
      return persistReplicaStatus({
        catalogCompleteness: "complete",
        catalogCursor: Math.max(replicaStatus.catalogCursor, serverCatalogCursor),
        catalogServerCursor: Math.max(replicaStatus.catalogServerCursor, serverCatalogCursor),
      });
    },
    applyAccountStudyOverview: studyOverview.applyAccountStudyOverview,
    loadDueForecast: studyOverview.loadDueForecast,
    applyDueForecast: studyOverview.applyDueForecast,
    applyCloudCatalogPages,
    listCatalogPage: catalogSearch.listCatalogPage,
    missingCardBodyIds: cardBodies.missingCardBodyIds,
    markCardBodiesResident: cardBodies.markCardBodiesResident,
    touchCardBodies: cardBodies.touchCardBodies,
    loadCardBody,
    loadCardBodies,
    loadNotes: cardBodies.loadNotes,
    loadNoteGraph,
    loadNoteGraphs: cardBodies.loadNoteGraphs,
    loadNoteTypeSource: cardBodies.loadNoteTypeSource,
    applyHydratedBodies,
    saveNoteGraphs: writeNoteGraphs,
    updateCard,
    saveOfflineDeck: cardBodies.saveOfflineDeck,
    getOfflineDeck: cardBodies.getOfflineDeck,
    listOfflineDecks: cardBodies.listOfflineDecks,
    appendOfflineManifest: cardBodies.appendOfflineManifest,
    readOfflineManifest: cardBodies.readOfflineManifest,
    clearOfflineManifest: cardBodies.clearOfflineManifest,
    removeOfflineDeck: cardBodies.removeOfflineDeck,
    evictCachedCardBodies: cardBodies.evictCachedCardBodies,
    async cacheStatisticsSnapshot(id: string, snapshot: AccountStatisticsSnapshot) {
      const transaction = database.transaction(STORE.statisticsSnapshots, "readwrite");
      transaction.objectStore(STORE.statisticsSnapshots).put({ id, ...snapshot });
      await transactionDone(transaction);
    },
    async readStatisticsSnapshot(id: string) {
      const transaction = database.transaction(STORE.statisticsSnapshots, "readonly");
      const snapshot = await requestResult<(AccountStatisticsSnapshot & { id: string }) | undefined>(transaction.objectStore(STORE.statisticsSnapshots).get(id));
      await transactionDone(transaction);
      if (!snapshot) return null;
      const { id: _id, ...value } = snapshot;
      return value;
    },
    async listDeckStudySummaries() {
      const transaction = database.transaction(STORE.deckStudySummaries, "readonly");
      const summaries = await requestResult<DeckStudySummary[]>(transaction.objectStore(STORE.deckStudySummaries).getAll());
      await transactionDone(transaction);
      return summaries;
    },
    getDeckBodyResidencySummary: cardBodies.getDeckBodyResidencySummary,
    async listCardReviewEvents(cardId: string) {
      await writeChain;
      const transaction = database.transaction(STORE.reviewEvents, "readonly");
      const events = await requestResult<ReviewEvent[]>(transaction.objectStore(STORE.reviewEvents).index("cardAnswered").getAll(IDBKeyRange.bound([cardId, "", ""], [cardId, "￿", "￿"])));
      await transactionDone(transaction);
      return events;
    },
    async listTagDirectory() {
      await writeChain;
      const builder = createTagDirectoryBuilder();
      const transaction = database.transaction(STORE.notes, "readonly");
      await iterateCursor<Note>(transaction.objectStore(STORE.notes).openCursor(), (note) => builder.add(note));
      await transactionDone(transaction);
      return builder.entries();
    },
    async listNoteTypes() {
      await writeChain;
      const transaction = database.transaction(STORE.noteTypeSources, "readonly");
      const sources = await requestResult<NoteTypeSource[]>(transaction.objectStore(STORE.noteTypeSources).getAll());
      await transactionDone(transaction);
      return sources.map(({ id, name }) => ({ id, name })).sort((left, right) => left.name.localeCompare(right.name, "de"));
    },
    rescheduleCards(cardIds: string[], dueAt: ReadonlyMap<string, string>, occurredAt = new Date().toISOString()) {
      return applyManualStudyChanges(cardIds, MANUAL_RESCHEDULE_KIND, (card) => rescheduleCard(card, dueAt.get(card.id)!, occurredAt), occurredAt);
    },
    resetCards(cardIds: string[], occurredAt = new Date().toISOString()) {
      return applyManualStudyChanges(cardIds, "manual_reset", (card) => resetCardStudy(card, occurredAt), occurredAt);
    },
    /** `null` lifts the leech state; a date puts it back. */
    setCardsLeech(cardIds: string[], leechedAt: string | null, occurredAt = new Date().toISOString()) {
      return applyManualStudyChanges(cardIds, "manual_leech", (card) => setCardLeech(card, leechedAt, occurredAt), occurredAt);
    },
    restoreCardStudies(studies: ReadonlyMap<string, Card["study"]>, occurredAt = new Date().toISOString()) {
      return applyManualStudyChanges([...studies.keys()], "manual_restore", (card) => restoreCardStudy(card, studies.get(card.id)!, occurredAt), occurredAt);
    },
    buryCards(cardIds: string[], buried: boolean, occurredAt = new Date().toISOString()) {
      return applyManualStudyChanges(cardIds, buried ? MANUAL_BURY_KIND : MANUAL_UNBURY_KIND, (card) => ({ ...card, studyRevision: card.studyRevision + 1, updatedAt: occurredAt }), occurredAt);
    },
    ...reviewWrites,
    /** The graph writes the replica itself, in its worker; each of its writes holds this replica's write queue. */
    async commitImportGraph(graph: ImportCommitGraph, { deckSettings, reimportTargets, onMedia = async () => {}, source, resume = false }: ImportCommitOptions) {
      await writeChain;
      let staged: ReturnType<typeof stageMutations> | null = null;
      const lockWrites = () => new Promise<ImportWriteLease>((granted) => void enqueueWrite(() => new Promise<void>((free) => granted({
        shellDecks: shell!.decks,
        async stage(inputs, overviewChanges, referenceAt) {
          staged = stageMutations(inputs);
          return { replacedRows: staged.releaseReplaced(), groupId: staged.groupId, inheritedBaseRevisions: staged.inheritedBaseRevisions, studyOverview: studyOverview.shiftStudyOverview(overviewChanges, referenceAt) };
        },
        async release(written) {
          if (!written) staged?.restoreReplaced();
          staged = null;
          if (written?.decks) replaceShellDecks(written.decks, written.updatedAt);
          else if (written?.updatedAt) shell = { ...shell!, updatedAt: written.updatedAt };
          for (const id of written?.catalogIds ?? []) markCatalogChanged(id);
          free();
        },
      }))));
      const targets = reimportTargets ?? { notes: [], cards: [], noteTypeSources: [] };
      const notesByGuid = new Map<string, Note[]>();
      for (const note of targets.notes) if (note.ankiGuid) notesByGuid.set(note.ankiGuid, [...notesByGuid.get(note.ankiGuid) ?? [], note]);
      const cardsByNote = new Map<string, typeof targets.cards>();
      for (const card of targets.cards) cardsByNote.set(card.noteId, [...cardsByNote.get(card.noteId) ?? [], card]);
      const committing = graph.commit({
        database,
        lockWrites,
        async reimportMatches(ankiGuids, noteIds) {
          const notes = ankiGuids.flatMap((guid) => notesByGuid.get(guid) ?? []);
          return { notes, cards: [...new Set([...notes.map((note) => note.id), ...noteIds])].flatMap((id) => cardsByNote.get(id) ?? []) };
        },
        saveMedia: onMedia,
        committedCards: async () => {},
      }, { userId, deckSettings, noteTypeSourceTargets: targets.noteTypeSources, source, resume });
      importCommit = committing.catch(() => undefined);
      const result = await committing;
      return { ...result, decks: result.scope.deckIds.flatMap((id) => shell!.decks.filter((deck) => deck.id === id)) };
    },
    getInterruptedImport: () => writeChain.then(() => readInterruptedImport(database)),
    /** Safe to re-queue: the cloud matches existing rows idempotently. */
    async requeueImportVerificationScope(scope: ImportVerificationScope, repairScope: ImportVerificationRepairScope | null = null) {
      await writeChain;
      const target = (key: keyof ImportVerificationScope) => repairScope ? repairScope[key] ?? [] : scope[key];
      const read = database.transaction([STORE.notes, STORE.cards, STORE.variants, STORE.reviewEvents, STORE.noteTypeSources, STORE.noteSources], "readonly");
      const [notes, cards, reviews, noteTypeSources, noteSources] = await Promise.all([
        Promise.all(target("noteIds").map((id) => requestResult<Note | undefined>(read.objectStore(STORE.notes).get(id)))),
        readCardBodies(read, target("cardIds")),
        Promise.all(target("reviewEventIds").map((id) => requestResult<ReviewEvent | undefined>(read.objectStore(STORE.reviewEvents).get(id)))),
        Promise.all(target("noteTypeSourceIds").map((id) => requestResult<any>(read.objectStore(STORE.noteTypeSources).get(id)))),
        Promise.all(target("noteIds").map((id) => requestResult<any>(read.objectStore(STORE.noteSources).get(id)))),
      ]);
      await transactionDone(read);
      const decks = target("deckIds").map((id) => shell!.decks.find((deck) => deck.id === id) ?? null);
      if ([...decks, ...notes, ...cards, ...reviews, ...noteTypeSources].some((entity) => !entity)) {
        throw new Error("Der unvollständige Import kann lokal nicht mehr vollständig rekonstruiert werden.");
      }
      const inputs = [
        ...noteTypeSources.map((source) => insertEntityMutation("note_type_sources", source.id)),
        ...(decks as WorkspaceDeckSummary[]).map((deck) => insertEntityMutation("decks", deck.id)),
        ...(notes as Note[]).map((note) => insertEntityMutation("notes", note.id)),
        ...noteSources.filter(Boolean).map((source) => insertEntityMutation("note_sources", source.noteId)),
        ...(cards as Card[]).map((card) => insertEntityMutation("cards", card.id)),
        ...(cards as Card[]).flatMap((card) => card.variants.map((variant) => insertEntityMutation("card_variants", variant.id))),
        ...(reviews as ReviewEvent[]).map((review) => insertEntityMutation("review_events", review.id)),
      ];
      const batch = stageMutations(inputs);
      const write = database.transaction(STORE.outbox, "readwrite");
      batch.write(write);
      await transactionDone(write);
      return batch.count;
    },
    getSyncConflictCardIds: (): ReadonlySet<string> => new Set(syncConflictCardIds),
    async readSyncMetadata(key: string): Promise<unknown> {
      const transaction = database.transaction(STORE.syncMetadata, "readonly");
      const row = await requestResult<{ value?: unknown } | undefined>(transaction.objectStore(STORE.syncMetadata).get(key));
      return row?.value;
    },
    writeSyncMetadata: putSyncMetadata,
    async setSyncConflicts(conflicts: any[] = []) {
      syncConflictCardIds = new Set(conflicts.flatMap((conflict) => conflict?.cardId ? [String(conflict.cardId)] : []));
      const conflictedDeckIds = [...new Set(conflicts.filter((conflict) => conflict?.entityTable === "decks" && conflict?.entityId).map((conflict) => String(conflict.entityId)))];
      const conflictedNoteIds = [...new Set(conflicts.flatMap((conflict) => conflict?.noteId ? [String(conflict.noteId)] : []))];
      if (conflictedDeckIds.length || conflictedNoteIds.length) {
        const read = database.transaction(STORE.cardCatalog, "readonly");
        const catalog = read.objectStore(STORE.cardCatalog);
        const rows = await Promise.all([
          ...conflictedDeckIds.map((deckId) => requestResult<IDBValidKey[]>(catalog.index("deckSort").getAllKeys(deckCatalogRange(deckId)))),
          ...conflictedNoteIds.map((noteId) => requestResult<IDBValidKey[]>(catalog.index("noteId").getAllKeys(noteId))),
        ]);
        await transactionDone(read);
        for (const id of rows.flat()) syncConflictCardIds.add(String(id));
      }
      await putSyncMetadata("syncConflictCardIds", [...syncConflictCardIds]);
    },
    async prepareConflictResolution(result: any, decision: any) {
      const target = result?.resolutionTarget;
      if (!target || !["keep-local", "keep-remote", "merge-fields"].includes(decision?.action)) return;
      const mutationIds = pendingEntityMutationIds(target.table, target.entityId);
      outbox.remove(mutationIds);
      await outbox.flushPersistence();
      if (decision.action !== "keep-remote" || result.resolvedPage) return;
      const storeName = ({ decks: STORE.decks, notes: STORE.notes, cards: STORE.cards, card_variants: STORE.variants } as Record<string, string>)[target.table];
      if (!storeName) return;
      const stores = target.table === "cards" ? [STORE.cards, STORE.variants, STORE.bodyResidency] : [storeName];
      const transaction = database.transaction(stores, "readwrite");
      transaction.objectStore(storeName).delete(target.entityId);
      if (target.table === "cards") {
        for (const key of await requestResult<IDBValidKey[]>(transaction.objectStore(STORE.variants).index("cardId").getAllKeys(target.entityId))) if (!pendingEntityMutation("card_variants", String(key))) transaction.objectStore(STORE.variants).delete(key);
        const residency = await requestResult<CardBodyResidencyRecord | undefined>(transaction.objectStore(STORE.bodyResidency).get(target.entityId));
        if (residency) transaction.objectStore(STORE.bodyResidency).put({ ...residency, state: "catalog-only" });
      }
      await transactionDone(transaction);
      shell = await loadShell(database);
    },
    async applyCloudPage(page: CloudEntityPage) {
      await writeChain;
      if (page.table === "decks") {
        const transaction = database.transaction(STORE.decks, "readwrite");
        for (const deck of page.entities as Deck[]) {
          if (deck.deletedAt) transaction.objectStore(STORE.decks).delete(deck.id);
          else transaction.objectStore(STORE.decks).put(deckRecord(deck));
        }
        await transactionDone(transaction);
        shell = await loadShell(database);
        return;
      }
      if (page.table === "notes") return applyHydratedBodies({ cards: [], notes: page.entities as Note[] }, "cached", { resolved: true });
      if (page.table === "cards") return applyHydratedBodies({ cards: page.entities as Card[], notes: [] }, "cached", { resolved: true });
      if (page.table === "card_variants") {
        const transaction = database.transaction([STORE.variants, STORE.cards], "readwrite");
        for (const variant of page.entities as CardVariant[]) {
          const card = await requestResult<StoredCard | undefined>(transaction.objectStore(STORE.cards).get(variant.cardId));
          if (card) transaction.objectStore(STORE.variants).put(variantRecord(variant, card.deckId));
        }
        await transactionDone(transaction);
      }
    },
    async applyCloudProfile(profile: Profile) {
      await storeProfile(requireCompleteProfile(profile, userId));
    },
    saveDeckMetadata,
    async deleteDeckTree(deckId: string) {
      await writeChain;
      const deletedIds = new Set<string>([deckId]);
      for (let size = -1; size !== deletedIds.size;) {
        size = deletedIds.size;
        for (const deck of shell!.decks) if (deck.parentDeckId && deletedIds.has(deck.parentDeckId)) deletedIds.add(deck.id);
      }
      const deletedDecks = shell!.decks.filter((deck) => deletedIds.has(deck.id));
      if (!deletedDecks.length) return { deletedDeckIds: [] as string[], deletedDecks, nextSelectedDeckId: shell!.decks[0]?.id ?? null };
      const deletedAt = new Date().toISOString();
      // An unsent move into the tree lives only in the replica rows deleted here, the cloud has the card elsewhere; one with an unsent answer stays there, as the answer would fail after the deletion.
      const cardStore = database.transaction(STORE.cards).objectStore(STORE.cards), answered = new Set(outbox.listPending().flatMap((mutation) => mutation.type === "entity-mutation" ? [] : [(mutation.payload as { card?: { id?: string } } | null)?.card?.id]));
      const movedCards = (await Promise.all(pendingEntityIdsForTable("cards").filter((id) => !answered.has(id)).map((id) => requestResult<StoredCard | undefined>(cardStore.get(id))))).filter((card) => card && deletedIds.has(card.deckId));
      const mutationBatch = stageMutations([
        ...movedCards.map((card) => tombstoneMutation("cards", card!, deletedAt)),
        ...[deckId, ...pendingEntityIdsForTable("decks").filter((id) => id !== deckId && deletedIds.has(id))].map((id) => ({ type: "deck-command", table: "decks", entityId: id, payload: { deckId: id, deletedAt } })),
      ]);
      shell = { ...shell!, decks: shell!.decks.filter((deck) => !deletedIds.has(deck.id)), updatedAt: deletedAt };
      await enqueueWrite(async () => {
        const stores = [STORE.decks, STORE.cards, STORE.variants, STORE.reviewEvents, STORE.cardCatalog, STORE.bodyResidency, STORE.deckStudySummaries, STORE.offlineDecks, STORE.offlineManifests, STORE.statisticsSnapshots, STORE.outbox, STORE.meta];
        const transaction = database.transaction(stores, "readwrite");
        const deletions: Promise<void>[] = [];
        for (const id of deletedIds) {
          transaction.objectStore(STORE.decks).delete(id);
          transaction.objectStore(STORE.deckStudySummaries).delete(id);
          transaction.objectStore(STORE.offlineDecks).delete(id);
          deletions.push(
            deleteCursor(transaction.objectStore(STORE.variants).index("deckId").openCursor(IDBKeyRange.only(id))),
            deleteCursor(transaction.objectStore(STORE.reviewEvents).index("deckId").openCursor(IDBKeyRange.only(id))),
            // Every card body has a catalog row in its deck.
            deleteCursor(transaction.objectStore(STORE.cardCatalog).index("deckSort").openCursor(deckCatalogRange(id)), (cardId) => transaction.objectStore(STORE.cards).delete(cardId)),
            deleteCursor(transaction.objectStore(STORE.bodyResidency).index("deckAccess").openCursor(IDBKeyRange.bound([id, "", ""], [id, "￿", "￿"]))),
            deleteCursor(transaction.objectStore(STORE.offlineManifests).index("deckId").openCursor(IDBKeyRange.only(id))),
          );
        }
        transaction.objectStore(STORE.statisticsSnapshots).clear();
        mutationBatch.write(transaction);
        transaction.objectStore(STORE.meta).put({ key: "updatedAt", value: deletedAt });
        await Promise.all(deletions);
        await transactionDone(transaction);
      });
      return { deletedDeckIds: [...deletedIds], deletedDecks, nextSelectedDeckId: shell!.decks[0]?.id ?? null };
    },
    updateDeckSettings(deckId: string, settings: any) {
      const summary = shell!.decks.find((deck) => deck.id === deckId);
      if (!summary) return null;
      return saveDeckMetadata([{
        ...summary,
        updatedAt: new Date().toISOString(),
        deckSettings: createDefaultDeckSettings({
          ...summary.deckSettings,
          ...settings,
          appearance: { ...(summary.deckSettings?.appearance ?? {}), ...(settings.appearance ?? {}) },
        }),
      }])[0] ?? null;
    },
    patchProfile(change: ProfileChange | ((profile: Profile) => ProfileChange | null)) {
      const { profile, patch } = changeProfile(shell!.profile, change, outbox.listPending(), userId);
      if (patch) void storeProfile(profile, stageMutations([{ type: "profile-patch", table: "profiles", entityId: userId, payload: { patch, profile } }]));
      return profile;
    },
    listDeckSummaries: studyOverview.listDeckSummaries,
    prepareCardSearch: () => ensureSearchIndex(),
    loadCatalogEntries: catalogSearch.loadCatalogEntries,
    listSurplusDuplicateIds: catalogSearch.listSurplusDuplicateIds,
    listCardIds: catalogSearch.listCardIds,
    async listCardPage(scope: string | readonly string[], { selectedCardId = null, ...request }: CardPageRequest & { selectedCardId?: string | null } = {}) {
      const deckIds = typeof scope === "string" ? [scope] : scope;
      const page = await catalogSearch.listCardPage(deckIds, request);
      const selectedBody = selectedCardId ? await loadCardBody(selectedCardId) : null;
      const selectedGraph = selectedBody && deckIds.includes(selectedBody.card.deckId) ? await loadNoteGraph(selectedBody.note.id) : null;
      return { ...page, selected: selectedGraph && selectedBody ? { ...selectedGraph, cardId: selectedBody.card.id } : null };
    },
    async loadReviewSession(deckIds: string[], options: {
      now?: string;
      dayStartHour?: number;
      timeZone?: string;
      limit?: number;
      cursorByDeck?: Record<string, { dueAt: string; id: string }>;
      cardIds?: string[];
      /** Also returns the cards answered today that sibling burying needs; only set while a burying option is on. */
      answeredSiblings?: boolean;
    } = {}) {
      await writeChain;
      const limit = Math.min(50, Math.max(1, Math.floor(options.limit ?? 50)));
      const perDeckLimit = limit + 1;
      const transaction = database.transaction([STORE.cardCatalog, STORE.reviewEvents], "readonly");
      const catalogStore = transaction.objectStore(STORE.cardCatalog);
      const dueIndex = catalogStore.index("deckDue");
      const requestedIds = [...new Set(options.cardIds ?? [])];
      const requestedCatalog = requestedIds.length > 0
        ? Promise.all(requestedIds.map((id) => requestResult<StoredCardCatalog | undefined>(catalogStore.get(id))))
        : null;
      const learningDayOptions = { dayStartHour: options.dayStartHour, timeZone: options.timeZone };
      const currentDayKey = getLearningDayKey(options.now ?? new Date(), learningDayOptions);
      const catalogPagePromises = requestedCatalog ? [] : deckIds.map((deckId) => new Promise<StoredCardCatalog[]>((resolve, reject) => {
        const cursor = options.cursorByDeck?.[deckId];
        const lower = cursor ? [deckId, cursor.dueAt, cursor.id] : [deckId, "", ""];
        const range = IDBKeyRange.bound(lower, [deckId, "￿", "￿"], Boolean(cursor), false);
        const rows: StoredCardCatalog[] = [];
        const request = dueIndex.openCursor(range);
        request.onerror = () => reject(request.error ?? new Error("Lernkarten konnten nicht gelesen werden."));
        request.onsuccess = () => {
          const entry = request.result;
          if (!entry || rows.length >= perDeckLimit) { resolve(rows); return; }
          const row = entry.value as StoredCardCatalog;
          const dueKey = getLearningDayKey(row.dueAt ?? Number.NaN, learningDayOptions);
          if (row.reviewable === 1 && !row.deletedAt && dueKey && currentDayKey && dueKey <= currentDayKey && !syncConflictCardIds.has(row.id)) rows.push(row);
          entry.continue();
        };
      }));
      const range = getLearningDayRange(options.now ?? new Date(), learningDayOptions);
      const reviewEventPromises = range
        ? deckIds.map((deckId) => requestResult<ReviewEvent[]>(transaction.objectStore(STORE.reviewEvents).index("deckAnswered").getAll(IDBKeyRange.bound(
          [deckId, new Date(range.start).toISOString(), ""],
          [deckId, new Date(range.end).toISOString(), ""],
          false,
          true,
        ))))
        : [];
      const [catalogByDeck, reviewEventsByDeck] = await Promise.all([
        // Requested cards follow the same rule as the scan: a sync conflict keeps a card out of the session.
        requestedCatalog ? requestedCatalog.then((rows) => [rows.filter((row): row is StoredCardCatalog => Boolean(row) && !syncConflictCardIds.has(row!.id))]) : Promise.all(catalogPagePromises),
        Promise.all(reviewEventPromises),
      ]);
      await transactionDone(transaction);
      const candidates = requestedCatalog
        ? catalogByDeck.flat().sort((left, right) => requestedIds.indexOf(left.id) - requestedIds.indexOf(right.id))
        : catalogByDeck.flat().sort((left, right) => left.dueSort.localeCompare(right.dueSort) || left.id.localeCompare(right.id));
      const selectedCatalog = candidates.slice(0, limit);
      const bodies = (await loadCardBodies(selectedCatalog.map((entry) => entry.id))).filter((body): body is { card: Card; note: Note } => Boolean(body));
      const cursorByDeck = { ...(options.cursorByDeck ?? {}) };
      for (const { card } of bodies) {
        const catalog = selectedCatalog.find((entry) => entry.id === card.id)!;
        cursorByDeck[card.deckId] = { dueAt: catalog.dueSort, id: card.id };
      }
      const reviewEvents = reviewEventsByDeck.flat();
      return {
        cards: bodies.map(({ card }) => ({ deckId: card.deckId, card })),
        notes: [...new Map(bodies.map(({ note }) => [note.id, note])).values()],
        reviewEvents,
        answeredToday: options.answeredSiblings && range
          ? await loadAnsweredTodayFrom(database, reviewEvents, bodies.map(({ card }) => card.noteId), deckIds, range)
          : [],
        cursorByDeck,
        hasMore: candidates.length > bodies.length || catalogByDeck.some((rows) => rows.length >= perDeckLimit),
      };
    },
    async queryStatistics(input: StatisticsSelection) {
      await writeChain;
      const { createStatisticsAccumulator } = await import("./statisticsModel.ts");
      return createStatisticsAccumulator(shell!.decks.map((deck) => ({ ...deck, cards: [], reviewEvents: [] } as Deck)), input).finish();
    },
    outbox,
    flush: () => Promise.all([writeChain, importCommit]).then(() => undefined),
    /** Takes over revisions the cloud confirmed; a pending later change (deletion, taken-back answer) keeps the local state. */
    persistMutationAcknowledgements(persistedRows: Array<{ table: string; row: any; entity?: any }> = []) {
      return enqueueWrite(async () => {
        const relevant = persistedRows.filter(({ table, row }) => row?.id && ["decks", "notes", "cards", "card_variants"].includes(table));
        if (!relevant.length) return;
        const transaction = database.transaction([STORE.decks, STORE.notes, STORE.cards, STORE.variants, STORE.cardCatalog, STORE.bodyResidency, STORE.deckStudySummaries, STORE.syncMetadata], "readwrite");
        const touchedCards = new Set<string>();
        const storeFor = (table: string) => transaction.objectStore(({ decks: STORE.decks, notes: STORE.notes, cards: STORE.cards, card_variants: STORE.variants } as Record<string, string>)[table]);
        const keyOf = (table: string, id: string) => `${table}\u0000${id}`;
        // Read at once; a row acknowledged twice continues from what the first acknowledgement stored.
        const stored = new Map<string, any>(await Promise.all(relevant.map(async ({ table, row }) => [keyOf(table, row.id), await requestResult<any>(storeFor(table).get(row.id))] as const)));
        for (const { table, row, entity } of relevant) {
          const current = stored.get(keyOf(table, row.id));
          const pending = pendingEntityMutation(table, row.id);
          if (pending && (Boolean((pending.payload as any)?.tombstone) !== Boolean(row.deleted_at) || pending.type === "review-undo" && Date.parse(row.updated_at) !== Date.parse((pending.payload as any)?.[table === "cards" ? "card" : "variant"]?.updatedAt))) continue;
          // Rewriting a row and its catalog entry costs a structured clone and the note text; a confirmed insert changes neither.
          if (!current || !entity && Number(row.revision) === current.revision && (row.deleted_at ?? null) === (current.deletedAt ?? null)) continue;
          // A card change waiting to be sent is read from this row; a review confirmed meanwhile brings only its study state.
          const next = table === "cards" && entity ? (pending?.type === "entity-mutation" ? { ...current, study: entity.study, studyRevision: entity.studyRevision } : cardRecord({ ...entity, variants: [] })) : {
            ...current,
            revision: Number(row.revision ?? current.revision ?? 1),
            ...(table === "decks" ? {} : { updatedAt: row.updated_at ?? current.updatedAt }),
            deletedAt: row.deleted_at ?? current.deletedAt ?? null,
            updatedByDeviceId: row.updated_by_device_id ?? current.updatedByDeviceId ?? null,
          };
          storeFor(table).put(next);
          stored.set(keyOf(table, row.id), next);
          if (table === "cards" || table === "card_variants") touchedCards.add(table === "cards" ? row.id : current.cardId);
        }
        // Keep local catalog revisions equal to the cloud so resident bodies stay current.
        const touchedIds = [...touchedCards], cards = await readCardBodies(transaction, touchedIds);
        const read = <T,>(store: string, ids: Array<string | undefined>) => Promise.all(ids.map((id) => id === undefined ? undefined : requestResult<T | undefined>(transaction.objectStore(store).get(id))));
        const [notes, catalogs, residencies] = await Promise.all([read<Note>(STORE.notes, cards.map((card) => card?.noteId)), read<StoredCardCatalog>(STORE.cardCatalog, touchedIds), read<CardBodyResidencyRecord>(STORE.bodyResidency, touchedIds)]);
        const catalogChanges: Array<{ deckId: string; before: StoredCardCatalog | null; after: StoredCardCatalog }> = [];
        for (const [index, card] of cards.entries()) {
          const before = catalogs[index] ?? null;
          const catalog = !card ? null : notes[index] ? catalogRecordFor(card, notes[index], before) : before ? { ...before, bodyRevision: card.revision, studyRevision: card.studyRevision } : null;
          if (!card || !catalog) continue;
          catalogChanges.push({ deckId: card.deckId, before, after: catalog });
          transaction.objectStore(STORE.cardCatalog).put(catalog); markCatalogChanged(catalog.id);
          const residency = residencies[index];
          if (residency && residency.state !== "catalog-only") transaction.objectStore(STORE.bodyResidency).put({ ...residency, bodyRevision: catalog.bodyRevision, studyRevision: catalog.studyRevision, dependencyRevision: catalog.dependencyRevision });
        }
        await applyReplicaCatalogChanges(transaction, catalogChanges);
        await transactionDone(transaction);
        shell = await loadShell(database);
      });
    },
    close: () => database.close(),
  };
}

export type IndexedDbCoreRepository = Awaited<ReturnType<typeof createIndexedDbCoreRepository>>;
