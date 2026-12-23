import { createDefaultDeckSettings } from "#core/coreModel.ts";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import type { Card, CardStudyState, Deck, Note, Profile } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { markStartupPhaseReady, markStartupPhaseStarted, measureReviewPersisted } from "../appPerformance.ts";
import { changeProfile, requireCompleteProfile, type ProfileChange } from "../profileIntegrity.ts";
import type { SyncOutboxMutation } from "../syncEngine.ts";
import { planEntityMutations } from "../syncMutationPlanner.ts";
import type { AccountBootstrap, ImportCommitOptions, ImportGraph, WorkspaceDeckSummary, WorkspaceRepository } from "../workspaceRepository.ts";
import { summarizeDecks } from "./deckSummaries.ts";
import type { ImportCommitResult, ImportCommitSettings } from "./replicaImport.ts";
import { createReplicaMirror, type ReplicaView } from "./replicaMirror.ts";
import { answerMutation, identified, reviewPayload, type StudyAnswer } from "./replicaOutbox.ts";
import type { StudyChange } from "./replicaReviews.ts";
import { deckRecord, type ReplicaDelta, type ReplicaSnapshot } from "./replicaSnapshot.ts";
import type { ReplicaOperations } from "./replicaStore.ts";

/** The database as the app reaches it: next to it in tests, in a worker on the web. */
export interface ReplicaConnection {
  open(): Promise<ReplicaSnapshot>;
  /** Calls run in the order they were made. The deltas of a write arrive before its result. */
  call<Name extends keyof ReplicaOperations>(operation: Name, ...args: Parameters<ReplicaOperations[Name]>): Promise<Awaited<ReturnType<ReplicaOperations[Name]>>>;
  importGraph(graph: ImportGraph, settings: ImportCommitSettings, options: Pick<ImportCommitOptions, "onMedia" | "onCommittedCards">): Promise<ImportCommitResult>;
  /** Deltas of this tab (`elsewhere` false) and of the account's other tabs. */
  onDelta(listener: (delta: ReplicaDelta, elsewhere: boolean) => void): void;
  /** Runs `work` while no other tab of the account runs its own. */
  exclusive<T>(work: () => Promise<T>): Promise<T>;
  close(): void;
}

/** A change the app shows at once; `send` stores it, again and in order when the device was full. */
interface ShownChange {
  apply: (view: ReplicaView) => void;
  send: (retry: boolean) => Promise<unknown>;
}

const RETRY_DELAY_MS = 5_000;

export async function createReplicaRepository({ userId, connection }: { userId: string; connection: ReplicaConnection }): Promise<WorkspaceRepository> {
  markStartupPhaseStarted("databaseOpen");
  const opened = await connection.open();
  markStartupPhaseReady("databaseOpen", { deckCount: opened.shell.decks.length, outboxCount: opened.outbox.length });
  const mirror = createReplicaMirror(userId, opened);

  let changedElsewhere = false;
  let newestVersion = opened.version;
  let catchingUp: Promise<void> | null = null;
  const catchUp = () => catchingUp ??= (async () => {
    do {
      const snapshot = await connection.call("snapshotSince", mirror.version());
      if (snapshot) mirror.replace(snapshot);
      newestVersion = Math.max(newestVersion, mirror.version());
    } while (mirror.version() < newestVersion);
  })().finally(() => { catchingUp = null; });
  connection.onDelta((delta, elsewhere) => {
    changedElsewhere ||= elsewhere;
    if (delta.version <= mirror.version()) return;
    newestVersion = Math.max(newestVersion, delta.version);
    if (!catchingUp && !mirror.apply(delta)) catchUp().catch(() => undefined);
  });
  // Until its first write a new device answers from memory, so its first screen does not wait for the database to load.
  const holdsNothing = () => mirror.version() === 0 && !opened.shell.decks.length;
  let firstBootstrap: AccountBootstrap | null = null;
  const call = (async (operation, ...args) => {
    const result = await connection.call(operation, ...args);
    if (catchingUp) await catchingUp;
    return result;
  }) as ReplicaConnection["call"];

  // Changes on their way to the database. One that could not be stored (a full device) stays shown and uploads like any
  // other; it and every later one wait here in their order until the database takes them.
  const underWay = new Set<Promise<void>>();
  const unsaved: ShownChange[] = [];
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retrying: Promise<void> | null = null;
  let closed = false;
  const settled = async (change: ShownChange) => {
    if (catchingUp) await catchingUp.catch(() => undefined);
    mirror.settle(change.apply);
  };
  const retryUnsaved = () => retrying ??= (async () => {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    try {
      while (unsaved.length) {
        await unsaved[0].send(true);
        // The failed call may have been stored after all, with only its delta lost.
        await catchUp();
        await settled(unsaved.shift()!);
      }
    } catch {
      scheduleRetry();
    }
  })().finally(() => { retrying = null; });
  function scheduleRetry() {
    if (closed) return;
    retryTimer ??= setTimeout(() => { retryTimer = null; void retryUnsaved(); }, RETRY_DELAY_MS);
    (retryTimer as unknown as { unref?: () => void }).unref?.();
  }
  /** Shown and queued at once; settles when the change is stored or waits for room. */
  const show = (change: ShownChange): Promise<void> => {
    mirror.show(change.apply);
    if (unsaved.length) {
      unsaved.push(change);
      return Promise.resolve();
    }
    const sending = change.send(false).then(() => settled(change), () => {
      unsaved.push(change);
      scheduleRetry();
    });
    underWay.add(sending);
    void sending.finally(() => underWay.delete(sending));
    return sending;
  };

  // A sync waits for a running import; otherwise it uploads and pulls back the import chunk by chunk while it grows.
  let importing: Promise<unknown> = Promise.resolve();
  let firstSummariesAsked = false;
  const flushChanges = async () => {
    await Promise.all(underWay);
    if (unsaved.length) await retryUnsaved();
  };

  const deckState = (deck: WorkspaceDeckSummary): Deck => ({ ...deck, cards: [], reviewEvents: [] } as Deck);
  const findDeck = (deckId: string) => mirror.shell().decks.find((deck) => deck.id === deckId);
  const storeProfile = (profile: Profile, patch: object | null) => {
    const updatedAt = new Date().toISOString();
    const mutations = identified(patch ? [{ type: "profile-patch", table: "profiles", entityId: userId, payload: { patch, profile } }] : []);
    return show({
      apply(view) { view.patchShell({ profile, updatedAt }); view.stage(mutations); },
      send: (retry) => call("storeProfile", retry, profile, mutations, updatedAt),
    });
  };
  const saveDeckMetadata = (decks: Array<Deck | WorkspaceDeckSummary>) => {
    const next = decks.map(deckRecord);
    const updatedAt = new Date().toISOString();
    const mutations = identified(planEntityMutations(
      { decks: next.flatMap((deck) => findDeck(deck.id) ?? []).map(deckState) },
      { decks: next.map(deckState) },
    ));
    void show({
      apply(view) { view.putDecks(next); view.patchShell({ updatedAt }); view.stage(mutations); },
      send: (retry) => call("saveDecks", retry, next, mutations, updatedAt),
    });
    return next.map(deckState);
  };
  const answerStudy = (answer: StudyAnswer) => show({
    apply(view) { view.stage(identified([answerMutation(answer)])); view.patchShell({ updatedAt: answer.at }); },
    send: (retry) => call("recordAnswer", retry, answer),
  });
  const changeStudies = (cardIds: string[], change: StudyChange, occurredAt = new Date().toISOString()) => call("changeStudies", cardIds, change, occurredAt);
  const loadCardBodies = (cardIds: string[]) => call("loadCardBodies", cardIds);
  const loadNoteGraphs = (noteIds: string[]) => call("loadNoteGraphs", noteIds);
  const listOfflineDecks = async () => holdsNothing() ? [] : call("listOfflineDecks");
  // Rendering compares note types by identity, so an unchanged one stays the same object.
  const noteTypeSources = new Map<string, NoteTypeSource>();

  const listPending = () => mirror.listPending();
  const takenBackReviewEventIds = () => new Set(listPending().flatMap((mutation) => mutation.type === "review-undo" && mutation.entityId ? [mutation.entityId] : []));
  const outbox: WorkspaceRepository["outbox"] = {
    listPending,
    count: () => mirror.count(),
    hasUnsaved: () => unsaved.length > 0,
    /** Cards and contents whose local change has not reached the cloud; `createdCardIds` were created here. */
    pendingChangeIds() {
      const cardIds = new Set<string>();
      const noteIds = new Set<string>();
      const createdCardIds = new Set<string>();
      for (const mutation of listPending()) {
        const review = reviewPayload(mutation);
        if (review) cardIds.add(review.card.id);
        else if (mutation.table === "cards" && mutation.entityId) {
          cardIds.add(mutation.entityId);
          if (mutation.baseRevision === null) createdCardIds.add(mutation.entityId);
        } else if (mutation.table === "notes" && mutation.entityId) noteIds.add(mutation.entityId);
      }
      return { cardIds, noteIds, createdCardIds };
    },
    /** The study state of each card after its latest answer or take-back that has not reached the cloud. */
    pendingStudyStates() {
      const states = new Map<string, CardStudyState>();
      for (const mutation of listPending()) {
        const review = reviewPayload(mutation);
        if (review) states.set(review.card.id, review.card.study);
      }
      return states;
    },
    takenBackReviewEventIds,
    /** Answers that have not reached the cloud and were not taken back. */
    pendingReviewEvents() {
      const takenBack = takenBackReviewEventIds();
      return listPending().flatMap((mutation) => {
        const review = mutation.type === "review-atomic" ? reviewPayload(mutation) : null;
        return review && !takenBack.has(review.event.id) ? [review.event] : [];
      });
    },
    confirmRevisions(confirmations) {
      if (!confirmations.length) return;
      const rows = confirmations.map(({ id, table, entityId, baseRevision, revision }) => ({ id, table, entityId, baseRevision, revision }));
      void show({ apply: (view) => view.confirm(rows), send: (retry) => call("confirmRevisions", retry, rows) });
    },
    /** The current replica values of the entities these mutations name; a removal or a vanished entity has none. */
    async readEntities(mutations: readonly SyncOutboxMutation[]) {
      const wanted = mutations.filter((mutation) => mutation.type === "entity-mutation" && mutation.entityId && !(mutation.payload as { tombstone?: unknown } | null)?.tombstone);
      if (!wanted.length) return new Map();
      const entities = await call("readEntities", wanted.map(({ id, table, entityId }) => ({ id, table, entityId })));
      // A deck change waiting for room is only in memory.
      for (const mutation of wanted) if (mutation.table === "decks" && findDeck(mutation.entityId!)) entities.set(mutation.id, findDeck(mutation.entityId!));
      return entities;
    },
    markFailed(ids = [], error = null) {
      if (!ids.length) return;
      const lastError = error ? String((error as Error).message ?? error).slice(0, 300) : null;
      void show({ apply: (view) => view.fail(ids, lastError), send: (retry) => call("markMutationsFailed", retry, ids, lastError) });
    },
    remove(ids = []) {
      if (!ids.length) return;
      void show({ apply: (view) => view.remove(ids), send: (retry) => call("removeMutations", retry, ids) });
    },
    flushPersistence: flushChanges,
    /** Another tab may have sent some of them while this one waited. */
    exclusive: (work) => connection.exclusive(async () => {
      // Without its database the app still sends what it holds in memory.
      await catchUp().catch(() => undefined);
      return work();
    }),
  };

  return {
    outbox,
    flush: async () => { await Promise.all([flushChanges(), importing.catch(() => undefined)]); },
    close: () => {
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      connection.close();
    },
    takeChangesElsewhere() {
      const changed = changedElsewhere;
      changedElsewhere = false;
      return changed;
    },

    getShellState(): WorkspaceState {
      const shell = mirror.shell();
      return { version: 6, profile: shell.profile, decks: shell.decks.map(deckState), notes: [], updatedAt: shell.updatedAt };
    },
    patchProfile(change: ProfileChange | ((profile: Profile) => ProfileChange | null)) {
      const { profile, patch } = changeProfile(mirror.shell().profile, change, listPending(), userId);
      if (patch) void storeProfile(profile, patch);
      return profile;
    },
    applyCloudProfile: async (profile) => { await storeProfile(requireCompleteProfile(profile, userId), null); },
    saveDeckMetadata,
    updateDeckSettings(deckId, settings) {
      const deck = findDeck(deckId);
      if (!deck) return null;
      return saveDeckMetadata([{
        ...deck,
        updatedAt: new Date().toISOString(),
        deckSettings: createDefaultDeckSettings({
          ...deck.deckSettings,
          ...settings,
          appearance: { ...(deck.deckSettings?.appearance ?? {}), ...(settings.appearance ?? {}) },
        }),
      }])[0] ?? null;
    },
    deleteDeckTree: (deckId) => call("deleteDeckTree", deckId),
    async listDeckSummaries(options = {}) {
      const measured = !firstSummariesAsked;
      firstSummariesAsked = true;
      if (measured) markStartupPhaseStarted("firstDeckSummaries");
      const result = holdsNothing()
        ? summarizeDecks(mirror.shell().decks, { studySummaries: firstBootstrap?.summaries ?? [], overview: firstBootstrap?.studyOverview ?? null, reviewedByDay: {} }, { ...options, now: options.now ?? new Date().toISOString() })
        : await call("listDeckSummaries", options);
      if (measured) markStartupPhaseReady("firstDeckSummaries", { deckCount: result.summaries.size });
      return result;
    },

    prepareCardSearch: () => call("prepareSearch"),
    loadCatalogEntries: (cardIds) => call("loadCatalogEntries", [...cardIds]),
    listCardIds: (scope, options = {}) => call("listCardIds", [...scope], options),
    listSurplusDuplicateIds: (scope, { query, searchContext }) => call("listSurplusDuplicateIds", [...scope], { query, searchContext }),
    async listCardPage(scope, { selectedCardId = null, page, pageSize, query, sort, searchContext } = {}) {
      const deckIds = typeof scope === "string" ? [scope] : [...scope];
      const result = await call("listCardPage", deckIds, { page, pageSize, query, sort, searchContext });
      const [body] = selectedCardId ? await loadCardBodies([selectedCardId]) : [null];
      const [graph] = body && deckIds.includes(body.card.deckId) ? await loadNoteGraphs([body.note.id]) : [null];
      return { ...result, selected: graph && body ? { ...graph, cardId: body.card.id } : null };
    },
    listCatalogPage: (deckId, { cursor, limit, sort } = {}) => call("listCatalogPage", deckId, { cursor, limit, sort }),
    listTagDirectory: () => call("listTagDirectory"),
    listNoteTypes: () => call("listNoteTypes"),

    loadCardBody: async (cardId) => (await loadCardBodies([cardId]))[0],
    loadCardBodies,
    loadNotes: (noteIds) => call("loadNotes", noteIds),
    loadNoteGraph: async (noteId) => (await loadNoteGraphs([noteId]))[0],
    loadNoteGraphs,
    async loadNoteTypeSource(id) {
      const source = await call("loadNoteTypeSource", id);
      if (!source) return null;
      const known = noteTypeSources.get(id);
      if (JSON.stringify(known) === JSON.stringify(source)) return known!;
      noteTypeSources.set(id, source);
      return source;
    },
    saveNoteGraphs: (changes) => call("writeNoteGraphs", changes),
    /** The change is made on the stored card, again when an answer or another tab changed it in between. */
    async updateCard(cardId: string, updater: (card: Card, note: Note) => Card) {
      while (true) {
        const [body] = await loadCardBodies([cardId]);
        if (!body) return null;
        const card = updater(body.card, body.note);
        if (card === body.card) return body;
        if (await call("writeCardIfCurrent", { previous: { note: body.note, cards: [body.card] }, next: { note: body.note, cards: [card] } })) return { card, note: body.note };
      }
    },
    rescheduleCards: (cardIds, dueAt, occurredAt) => changeStudies(cardIds, { kind: "reschedule", dueAt }, occurredAt),
    resetCards: (cardIds, occurredAt) => changeStudies(cardIds, { kind: "reset" }, occurredAt),
    setCardsLeech: (cardIds, leechedAt, occurredAt) => changeStudies(cardIds, { kind: "leech", leechedAt }, occurredAt),
    restoreCardStudies: (studies, occurredAt) => changeStudies([...studies.keys()], { kind: "restore", studies }, occurredAt),
    buryCards: (cardIds, buried, occurredAt) => changeStudies(cardIds, { kind: "bury", buried }, occurredAt),

    loadReviewSession: (deckIds, options) => call("loadReviewSession", deckIds, options),
    recordReview(result) {
      const startedAt = performance.now();
      const { event, updatedCard, variant, deck } = result;
      void answerStudy({ event, deckId: deck.id, card: updatedCard, variant, takenBack: false, at: event.answeredAt }).then(() => measureReviewPersisted(startedAt));
      return result;
    },
    /**
     * Takes back an answer of this app session; `previous` is the card as it was before the answer, and
     * `undo_review_atomic` removes the event in the account.
     */
    undoReview({ event, updatedCard, variant, deck }, previous) {
      // Never before the answer (a simulated clock runs ahead), so the take-back follows it in the outbox.
      const at = new Date(Math.max(Date.now(), Date.parse(event.answeredAt))).toISOString();
      const card: Card = { ...previous, studyRevision: updatedCard.studyRevision + 1, updatedAt: at };
      const shownVariant = previous.variants.find((candidate) => candidate.id === variant?.id);
      void answerStudy({ event, deckId: deck.id, card, variant: shownVariant ? { ...shownVariant, updatedAt: at } : null, takenBack: true, at });
      return card;
    },
    listCardReviewEvents: (cardId) => call("listCardReviewEvents", cardId),

    async queryStatistics(input) {
      const { createStatisticsAccumulator } = await import("#core/statisticsModel.ts");
      return createStatisticsAccumulator(mirror.shell().decks.map(deckState), input).finish();
    },
    cacheStatisticsSnapshot: (id, snapshot) => call("cacheStatisticsSnapshot", id, snapshot),
    readStatisticsSnapshot: (id) => call("readStatisticsSnapshot", id),
    loadDueForecast: (options = {}) => call("loadDueForecast", options),

    async commitImportGraph(graph, { onMedia, onCommittedCards, ...settings }) {
      const committing = connection.importGraph(graph, { ...settings, cardCount: graph.cardCount, resume: settings.resume ?? false }, { onMedia, onCommittedCards });
      importing = committing;
      const result = await committing;
      if (catchingUp) await catchingUp;
      return { ...result, decks: result.scope.deckIds.flatMap((id) => findDeck(id) ?? []) };
    },
    getInterruptedImport: () => call("interruptedImport"),
    requeueImportVerificationScope: (scope, repairScope = null) => call("requeueImport", scope, repairScope),

    getReplicaStatus: () => ({ ...mirror.status() }),
    async applyAccountBootstrap(bootstrap) {
      const updatedAt = new Date().toISOString();
      const nothingStored = holdsNothing();
      const stored = show({
        apply(view) {
          // A device with data keeps showing its decks: some may be deleted or changed here and not sent yet.
          if (nothingStored) view.putDecks(bootstrap.decks.map(deckRecord));
          view.patchShell({ profile: bootstrap.profile, updatedAt });
          view.patchStatus(bootstrap.status);
        },
        send: (retry) => call("applyAccountBootstrap", retry, bootstrap, updatedAt),
      });
      if (nothingStored) firstBootstrap = bootstrap;
      else await stored;
    },
    completeCatalogReconciliation: (serverCatalogCursor) => call("completeCatalog", serverCatalogCursor ?? null),
    applyCloudCatalogPages: (pages, options = {}) => call("applyCloudCatalogPages", pages, options),
    applyCloudPage: (page) => call("applyCloudPage", page),
    applyDueForecast: (forecast) => call("applyDueForecast", forecast),
    applyHydratedBodies: (bodies, state = "cached", options = {}) => call("applyHydratedBodies", bodies, state, options),
    /** Waits for room like any shown change, so the sync can go on and later deck changes build on the new revision. */
    persistMutationAcknowledgements: (rows = []) => show({
      apply(view) {
        view.putDecks(rows.flatMap(({ table, row }) => {
          const deck = table === "decks" ? findDeck(String(row.id)) : undefined;
          return deck && Number(row.revision) > deck.revision ? [{ ...deck, revision: Number(row.revision) }] : [];
        }));
      },
      send: (retry) => call("applyConfirmedRows", retry, rows),
    }),
    getSyncConflictCardIds: () => new Set(mirror.conflictCardIds()),
    setSyncConflicts: (conflicts = []) => call("setSyncConflicts", conflicts),
    async prepareConflictResolution(result, decision) {
      const target = result?.resolutionTarget;
      if (!target || !["keep-local", "keep-remote", "merge-fields"].includes(decision?.action)) return;
      await call("prepareConflictResolution", { table: target.table, entityId: target.entityId }, decision.action === "keep-remote" && !result.resolvedPage);
    },
    readSyncMetadata: (key) => call("readSyncMetadata", key),
    writeSyncMetadata: (key, value) => call("writeSyncMetadata", key, value),

    missingCardBodyIds: (cardIds) => call("missingCardBodyIds", cardIds),
    markCardBodiesResident: (cardIds, state) => call("markCardBodiesResident", cardIds, state),
    touchCardBodies: (cardIds, protectedUntil = null) => call("touchCardBodies", cardIds, protectedUntil),
    evictCachedCardBodies: (bytesToFree, protectedCardIds = []) => call("evictCachedCardBodies", bytesToFree, protectedCardIds),
    getDeckBodyResidencySummary: (deckId) => call("deckBodyResidency", deckId),
    saveOfflineDeck: (record) => call("saveOfflineDeck", record),
    getOfflineDeck: async (deckId) => (await listOfflineDecks()).find((record) => record.deckId === deckId) ?? null,
    listOfflineDecks,
    removeOfflineDeck: (deckId) => call("removeOfflineDeck", deckId),
    appendOfflineManifest: (deckId, cards, media, options = {}) => call("appendOfflineManifest", deckId, cards, media, options),
    readOfflineManifest: (deckId) => call("readOfflineManifest", deckId),
    clearOfflineManifest: (deckId) => call("clearOfflineManifest", deckId),
  };
}
