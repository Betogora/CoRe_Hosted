import { parseCardSearchQuery, searchesDuplicates, type CardSearch, type CardSearchContext } from "#core/cardSearchQuery.ts";
import type { Card, CardStudyState, Deck, Note } from "#core/coreTypes.ts";
import type { CardTableSort } from "#core/libraryModel.ts";
import { requestPersistentWorkspaceStorage } from "./workspaceStorage.ts";
import { NO_DUE_DATE, type CardCatalogEntry, type NoteGraph, type OfflineDeckRecord, type OfflineMediaManifestEntry } from "#core/workspaceReplica.ts";
import type { ReimportTargets, WorkspaceRepository } from "./workspaceRepository.ts";
import { beforeCatalog } from "./catalogPriority.ts";
import { markReplicaStartupGate } from "./appPerformance.ts";
import { getLearningDayKey, getLearningDayRange } from "#core/learningDay.ts";
import type { StatisticsSelection } from "#core/statisticsModel.ts";
import { host, isOnline } from "#core/host.ts";

interface CardPageRequest {
  /** The list: a deck id, or a key of its own for `deckIds` read as one list (the flat hit list). */
  deckId: string;
  deckIds?: readonly string[];
  page?: number;
  pageSize?: number;
  query?: string;
  sort?: CardTableSort;
  selectedCardId?: string | null;
  searchContext?: CardSearchContext;
  signal?: AbortSignal;
}

interface StudyWindowOptions {
  now?: string;
  dayStartHour?: number;
  timeZone?: string;
  cursorByDeck?: Record<string, StudyWindowCursor>;
  answeredSiblings?: boolean;
}

export interface StudyWindowCursor {
  dueAt: string;
  id: string;
  queueRank?: number;
}

function studyCatalogOrder(entry: CardCatalogEntry, currentTime: number) {
  const dueAt = entry.dueAt ? Date.parse(entry.dueAt) : Number.POSITIVE_INFINITY;
  if (entry.scheduleState !== "new" && Number.isFinite(dueAt) && dueAt <= currentTime) return [0, dueAt, entry.id] as const;
  if (entry.scheduleState === "new") return [1, dueAt, entry.id] as const;
  return [2, dueAt, entry.id] as const;
}

function isAfterStudyCursor(entry: CardCatalogEntry, cursor: StudyWindowCursor, currentTime: number, cursorDueAt: number) {
  const [queueRank, dueAt, id] = studyCatalogOrder(entry, currentTime);
  if (cursor.queueRank == null) {
    const entryDueAt = entry.dueAt ?? "9999-12-31T23:59:59.999Z";
    return entryDueAt > cursor.dueAt || (entryDueAt === cursor.dueAt && entry.id > cursor.id);
  }
  if (queueRank !== cursor.queueRank) return queueRank > cursor.queueRank;
  return dueAt > cursorDueAt || (dueAt === cursorDueAt && id > cursor.id);
}

function studyCursorFor(entry: CardCatalogEntry, currentTime: number): StudyWindowCursor {
  return {
    dueAt: entry.dueAt ?? NO_DUE_DATE,
    id: entry.id,
    queueRank: studyCatalogOrder(entry, currentTime)[0],
  };
}

function isCatalogEntryAvailable(entry: CardCatalogEntry, currentDayKey: string | null, options: Pick<StudyWindowOptions, "dayStartHour" | "timeZone">) {
  const dueKey = getLearningDayKey(entry.dueAt ?? Number.NaN, options);
  return Boolean(entry.reviewable && dueKey && currentDayKey && dueKey <= currentDayKey);
}

interface DownloadProgress {
  state: OfflineDeckRecord["state"];
  completedCards: number;
  totalCards: number;
  completedMedia: number;
  totalMedia: number;
  downloadedBytes: number;
  expectedBytes: number;
}

function constrainedConnection() {
  const connection = host.navigator?.connection;
  return connection?.saveData === true || ["slow-2g", "2g"].includes(connection?.effectiveType ?? "");
}

function chunk<T>(values: T[], size = 50): T[][] {
  const result: T[][] = [];
  for (let offset = 0; offset < values.length; offset += size) result.push(values.slice(offset, offset + size));
  return result;
}

export interface OfflineMediaStore {
  cacheCloudManifestMedia(deckId: string, manifest: OfflineMediaManifestEntry[], onProgress: (progress: { completed: number; downloadedBytes: number }) => void): Promise<{ completed: number; downloadedBytes: number }>;
  removeCachedDeckMedia(deckId: string): Promise<unknown>;
  evictUnpinnedMedia(bytesToFree: number): Promise<{ freedBytes: number; evictedCount: number }>;
}

export function createWorkspaceHydrationService({
  client,
  repository,
  mediaStore,
}: {
  client: any;
  repository: WorkspaceRepository;
  /** It arrives after the workspace opened. */
  mediaStore: () => OfflineMediaStore | null;
}) {
  const hydrateCards = async (cardIds: string[], residency: "cached" | "downloaded" = "cached", { allowMissing = false } = {}) => {
    const ids = [...new Set(cardIds.filter(Boolean))];
    if (!ids.length) return [];
    const missing = await repository.missingCardBodyIds(ids);
    if (missing.length > 0) {
      if (!isOnline()) throw new Error("Für diese Karten brauchst du Internet.");
      const { hydrateAccountCards } = await import("./cloudRepository.ts");
      // Up to four requests at once: a long list (an exam unit) waits for a quarter of the round trips.
      for (const group of chunk(chunk(missing), 4)) {
        await Promise.all(group.map(async (batch) => {
          const result = await hydrateAccountCards(client, batch);
          const returnedIds = new Set(result.cards.map((card) => card.id));
          if (!allowMissing && batch.some((id) => !returnedIds.has(id))) throw new Error("Die Karte konnte nicht geladen werden. Vielleicht wurde sie gelöscht.");
          await repository.applyHydratedBodies(result, residency);
        }));
      }
    }
    const idsToMark = residency === "downloaded" ? ids : missing;
    if (idsToMark.length > 0) await repository.markCardBodiesResident(idsToMark, residency);
    await repository.touchCardBodies(ids);
    return repository.loadCardBodies(ids);
  };

  /** A content with all its cards; online it is refreshed from the cloud so no sibling in another deck is missed. */
  const loadNoteGraph = async (noteId: string): Promise<NoteGraph> => {
    if (isOnline()) {
      const { hydrateAccountCards } = await import("./cloudRepository.ts");
      const result = await hydrateAccountCards(client, [], [noteId]);
      if (!result.notes.some((note) => note.id === noteId)) {
        // A content created on this device stays local until its outbox entry reaches the cloud.
        const localGraph = await repository.loadNoteGraph(noteId);
        if (localGraph) return localGraph;
        throw new Error("Die Karte konnte nicht geladen werden. Vielleicht wurde sie gelöscht.");
      }
      await repository.applyHydratedBodies(result);
      await repository.markCardBodiesResident(result.cards.map((card) => card.id), "cached");
    }
    const graph = await repository.loadNoteGraph(noteId);
    if (!graph || (!isOnline() && repository.getReplicaStatus().catalogCompleteness !== "complete")) {
      throw new Error("Ein Teil des Inhalts fehlt auf diesem Gerät. Verbinde dich mit dem Internet.");
    }
    return graph;
  };

  /**
   * Graphs of the editor's neighbouring cards, loaded ahead so prev/next opens at once. A selection takes its graph out;
   * any local write empties the store, so it never shows an older version than the replica.
   */
  const preparedGraphs = new Map<string, Promise<NoteGraph | null>>();
  const PREPARED_GRAPH_LIMIT = 4;
  const fetchCardGraph = async (cardId: string): Promise<NoteGraph | null> => {
    // A linked card the cloud no longer has is "not found", not a load error; so is an ID from a link of the time
    // before UUIDs, which the database rejects as invalid (22P02).
    const [body] = await hydrateCards([cardId], "cached", { allowMissing: true })
      .catch((error: unknown) => { if ((error as { code?: string })?.code === "22P02") return []; throw error; });
    return body ? loadNoteGraph(body.note.id) : null;
  };
  const prefetchCardGraph = (cardId: string) => {
    if (!cardId || preparedGraphs.has(cardId)) return;
    preparedGraphs.set(cardId, fetchCardGraph(cardId).catch(() => null));
    while (preparedGraphs.size > PREPARED_GRAPH_LIMIT) preparedGraphs.delete(preparedGraphs.keys().next().value!);
  };
  const forgetPreparedGraphs = () => preparedGraphs.clear();
  const querySelectedCard = async (scope: string | readonly string[], cardId: string): Promise<(NoteGraph & { cardId: string }) | null> => {
    const prepared = preparedGraphs.get(cardId);
    preparedGraphs.delete(cardId);
    const graph = (prepared ? await prepared : null) ?? await fetchCardGraph(cardId);
    const deckIds = typeof scope === "string" ? [scope] : scope;
    return graph?.cards.some((card) => card.id === cardId && deckIds.includes(card.deckId)) ? { ...graph, cardId } : null;
  };

  /** `is:duplicate` compares every card of the account, so only the complete catalog answers it. */
  const requireCatalogFor = (query: CardSearch | undefined) => {
    if (searchesDuplicates(parseCardSearchQuery(query)) && repository.getReplicaStatus().catalogCompleteness !== "complete") throw new Error("Die Suche nach Duplikaten geht, sobald alle Karten geladen sind.");
  };

  /** Lists and searches the cards of this device; while its catalog still loads, those it already has. */
  const queryCardPage = async (request: CardPageRequest) => {
    requireCatalogFor(request.query);
    const scope = request.deckIds ?? request.deckId;
    const limitedToLocalCatalog = repository.getReplicaStatus().catalogCompleteness !== "complete";
    if (!limitedToLocalCatalog && !request.query?.trim()) void repository.prepareCardSearch().catch(() => undefined);
    const page = await repository.listCardPage(scope, { ...request, selectedCardId: null });
    request.signal?.throwIfAborted();
    markReplicaStartupGate("catalogUsable", { itemCount: page.items.length });
    return { ...page, selected: request.selectedCardId ? await querySelectedCard(scope, request.selectedCardId) : null, limitedToLocalCatalog };
  };

  const openCard = async (cardId: string): Promise<{ card: Card; note: Note }> => {
    const [body] = await hydrateCards([cardId]);
    if (!body) throw new Error("Die Karte konnte nicht geladen werden. Vielleicht wurde sie gelöscht.");
    return body;
  };

  const openCards = (cardIds: string[], options?: { allowMissing?: boolean }) => hydrateCards(cardIds, "cached", options);
  /** Bodies for a change: stored ones skip the access stamp, which the change's own write renews; missing ones hydrate. */
  const openCardsForChange = async (cardIds: string[]) => {
    const stored = await repository.loadCardBodies(cardIds);
    const missing = cardIds.filter((_id, index) => !stored[index]);
    if (!missing.length) return stored;
    const hydrated = new Map((await hydrateCards(missing)).flatMap((body) => body ? [[body.card.id, body] as const] : []));
    return cardIds.map((id, index) => stored[index] ?? hydrated.get(id) ?? null);
  };
  /** Every card of a list or search, so only a complete catalog answers. */
  const listCardIds = async ({ deckIds, query, searchContext, sort }: Pick<CardPageRequest, "searchContext" | "sort"> & { deckIds: readonly string[]; query?: CardSearch }) => {
    requireCatalogFor(query);
    if (repository.getReplicaStatus().catalogCompleteness !== "complete") throw new Error("Die Karten werden noch geladen. Versuche es gleich noch einmal.");
    return repository.listCardIds(deckIds, { query, searchContext, sort });
  };
  const listSurplusDuplicateIds = async (request: { deckIds: readonly string[]; query: string; searchContext?: CardSearchContext }) => {
    if (!searchesDuplicates(parseCardSearchQuery(request.query))) return [];
    requireCatalogFor(request.query);
    return repository.listSurplusDuplicateIds(request.deckIds, request);
  };
  const listLocalCardIds = async (cardIds: string[]) => {
    const missing = new Set(await repository.missingCardBodyIds(cardIds));
    return cardIds.filter((id) => !missing.has(id));
  };

  const prepareStudyWindow = async (deckIds: string[], options: StudyWindowOptions = {}) => {
    const bufferSize = constrainedConnection() ? 5 : 50;
    const catalogPageSize = 50;
    const now = options.now ?? new Date().toISOString();
    const currentTime = Date.parse(now);
    const catalogEntries: CardCatalogEntry[] = [];
    let catalogHasMore = false;
    // A complete replica follows the delta pull. Until then the cloud names the next cards, also as other devices left them, unless it still waits for them itself.
    if (isOnline() && repository.getReplicaStatus().catalogCompleteness !== "complete" && !await repository.isAheadOfCloud(deckIds)) {
      const { listStudyCatalog } = await import("./cloudRepository.ts");
      // A window available on this device remains usable while its catalog refresh waits for retry.
      await listStudyCatalog(client, deckIds, repository.getReplicaStatus().catalogCursor).then((pages) => repository.applyCloudCatalogPages(pages, { keepComplete: true }), () => undefined);
    }
    for (const deckId of deckIds) {
      const cursor = options.cursorByDeck?.[deckId];
      const cursorDueAt = cursor ? Date.parse(cursor.dueAt) : Number.NaN;
      let pageCursor: { sortValue: string; id: string } | null = null;
      while (catalogEntries.filter((entry) => entry.deckId === deckId).length < bufferSize) {
        const local = await repository.listCatalogPage(deckId, { cursor: pageCursor, limit: catalogPageSize, sort: { field: "nextStudyDate", direction: "asc" } });
        catalogEntries.push(...local.items.filter((entry) => !cursor || isAfterStudyCursor(entry, cursor, currentTime, cursorDueAt)));
        catalogHasMore ||= local.hasMore;
        if (!local.nextCursor) break;
        pageCursor = local.nextCursor;
      }
    }
    const currentDayKey = getLearningDayKey(now, options);
    const availableIds = catalogEntries
      .filter((entry) => isCatalogEntryAvailable(entry, currentDayKey, options))
      .sort((left, right) => {
        const leftOrder = studyCatalogOrder(left, currentTime);
        const rightOrder = studyCatalogOrder(right, currentTime);
        return leftOrder[0] - rightOrder[0] || leftOrder[1] - rightOrder[1] || leftOrder[2].localeCompare(rightOrder[2]);
      })
      .map((entry) => entry.id);
    const nextIds = availableIds.slice(0, bufferSize);
    const initialWindow = Object.keys(options.cursorByDeck ?? {}).length === 0;
    const hydrationIds = initialWindow ? nextIds.slice(0, 1) : nextIds;
    if (hydrationIds.length > 0) {
      try {
        await hydrateCards(hydrationIds);
      } catch (error) {
        if ((await repository.missingCardBodyIds(hydrationIds)).length > 0) throw error;
      }
    }
    let session = await repository.loadReviewSession(deckIds, { ...options, limit: bufferSize, cardIds: hydrationIds });
    if (hydrationIds.length > 0 && session.cards.length === 0) {
      const loaded = (await repository.loadCardBodies(hydrationIds)).filter((body): body is { card: Card; note: Note } => Boolean(body));
      if (loaded.length === 0) throw new Error("Einige fällige Karten konnten nicht geladen werden. Sie bleiben fällig.");
      session = {
        ...session,
        cards: loaded.map(({ card }) => ({ deckId: card.deckId, card })),
        notes: loaded.map(({ note }) => note),
      };
    }
    const catalogById = new Map(catalogEntries.map((entry) => [entry.id, entry]));
    const cursorByDeck = { ...(options.cursorByDeck ?? {}) };
    for (const { deckId, card } of session.cards) {
      const entry = catalogById.get(card.id);
      if (entry) cursorByDeck[deckId] = studyCursorFor(entry, currentTime);
    }
    await repository.touchCardBodies(session.cards.map(({ card }) => card.id), new Date(Date.now() + 60 * 60 * 1000).toISOString());
    markReplicaStartupGate("workingSetReady", { cardCount: session.cards.length, bufferSize });
    return {
      ...session,
      cursorByDeck,
      hasMore: session.hasMore || catalogHasMore || availableIds.length > hydrationIds.length,
      bufferSize,
    };
  };

  const downloadDeck = async (deckId: string, onProgress?: (progress: DownloadProgress) => void) => {
    if (!isOnline()) throw new Error("Zum Herunterladen brauchst du Internet.");
    const storage = await requestPersistentWorkspaceStorage();
    if (!storage.supported) throw new Error("Dieser Browser speichert Stapel offline nicht zuverlässig.");
    const previous = await repository.getOfflineDeck(deckId);
    const resetManifest = !previous || previous.state === "available" || previous.state === "outdated";
    let cursor = resetManifest ? "" : previous.manifestCursor;
    if (resetManifest) await repository.clearOfflineManifest(deckId);
    let record: OfflineDeckRecord = {
      id: deckId,
      deckId,
      state: "downloading",
      expectedCardCount: resetManifest ? 0 : previous?.expectedCardCount ?? 0,
      verifiedCardCount: resetManifest ? 0 : previous?.verifiedCardCount ?? 0,
      expectedMediaCount: resetManifest ? 0 : previous?.expectedMediaCount ?? 0,
      verifiedMediaCount: resetManifest ? 0 : previous?.verifiedMediaCount ?? 0,
      expectedBytes: resetManifest ? 0 : previous?.expectedBytes ?? 0,
      downloadedBytes: resetManifest ? 0 : previous?.downloadedBytes ?? 0,
      manifestCursor: cursor,
      failureMessage: null,
      updatedAt: new Date().toISOString(),
    };
    await repository.saveOfflineDeck(record);
    const notify = () => onProgress?.({
      state: record.state,
      completedCards: record.verifiedCardCount,
      totalCards: record.expectedCardCount,
      completedMedia: record.verifiedMediaCount,
      totalMedia: record.expectedMediaCount,
      downloadedBytes: record.downloadedBytes,
      expectedBytes: record.expectedBytes,
    });
    notify();
    try {
      const { loadDeckOfflineManifest } = await import("./cloudRepository.ts");
      let firstPage = resetManifest;
      while (true) {
        const page = await loadDeckOfflineManifest(client, deckId, cursor);
        await repository.appendOfflineManifest(deckId, page.cards, page.media, { reset: firstPage });
        firstPage = false;
        cursor = page.nextCursor;
        record = {
          ...record,
          expectedCardCount: page.totalCount ?? record.expectedCardCount,
          expectedMediaCount: record.expectedMediaCount + page.media.length,
          expectedBytes: record.expectedBytes
            + page.cards.reduce((sum, card) => sum + card.bodyBytes, 0)
            + page.media.reduce((sum, entry) => sum + entry.size, 0),
          manifestCursor: cursor,
          updatedAt: new Date().toISOString(),
        };
        await repository.saveOfflineDeck(record);
        notify();
        if (!page.hasMore) break;
      }
      const manifest = await repository.readOfflineManifest(deckId);
      record = {
        ...record,
        expectedMediaCount: manifest.media.length,
        expectedBytes: manifest.cards.reduce((sum, card) => sum + card.bodyBytes, 0)
          + manifest.media.reduce((sum, entry) => sum + entry.size, 0),
        updatedAt: new Date().toISOString(),
      };
      await repository.saveOfflineDeck(record);
      notify();
      const bodyBytesById = new Map(manifest.cards.map((card) => [card.id, card.bodyBytes]));
      let verifiedBodyBytes = 0;
      record = { ...record, verifiedCardCount: 0, verifiedMediaCount: 0, downloadedBytes: 0 };
      if (storage.quota != null && storage.usage != null && storage.usage + record.expectedBytes > storage.quota * 0.95) {
        throw new Error("Auf diesem Gerät ist nicht genug Platz für den Stapel.");
      }
      for (const batch of chunk(manifest.cards.map((card) => card.id))) {
        await hydrateCards(batch, "downloaded");
        verifiedBodyBytes += batch.reduce((sum, id) => sum + (bodyBytesById.get(id) ?? 0), 0);
        record = {
          ...record,
          verifiedCardCount: Math.min(record.expectedCardCount, record.verifiedCardCount + batch.length),
          downloadedBytes: verifiedBodyBytes,
          updatedAt: new Date().toISOString(),
        };
        await repository.saveOfflineDeck(record);
        notify();
      }
      const media = mediaStore();
      if (media && manifest.media.length > 0) {
        const mediaResult = await media.cacheCloudManifestMedia(deckId, manifest.media, (progress) => {
          record = { ...record, verifiedMediaCount: progress.completed, downloadedBytes: verifiedBodyBytes + progress.downloadedBytes };
          notify();
        });
        record = { ...record, verifiedMediaCount: mediaResult.completed, downloadedBytes: verifiedBodyBytes + mediaResult.downloadedBytes };
      } else if (manifest.media.length > 0) {
        throw new Error("Der Download ist unvollständig. Versuche es erneut.");
      }
      const missing = await repository.missingCardBodyIds(manifest.cards.map((card) => card.id));
      if (missing.length > 0 || record.verifiedCardCount !== record.expectedCardCount || record.verifiedMediaCount !== record.expectedMediaCount) {
        throw new Error("Der Download ist unvollständig. Versuche es erneut.");
      }
      record = { ...record, state: "available", failureMessage: null, updatedAt: new Date().toISOString() };
      await repository.saveOfflineDeck(record);
      notify();
      // A large download can push the browser over 80 %; unpinned data makes room right away.
      await enforceQuota(manifest.cards.map((card) => card.id));
      return record;
    } catch (error) {
      record = { ...record, state: "error", failureMessage: error instanceof Error ? error.message : String(error), updatedAt: new Date().toISOString() };
      await repository.saveOfflineDeck(record);
      notify();
      throw error;
    }
  };

  const removeDeckDownload = async (deckId: string) => {
    await repository.removeOfflineDeck(deckId);
    await mediaStore()?.removeCachedDeckMedia(deckId);
  };

  let runningQuotaCheck: Promise<{ evictedCount: number; freedBytes: number }> | null = null;
  /** From 80 % browser quota, unpinned card bodies and then unpinned media are evicted until 70 % is reached. */
  const enforceQuota = (protectedCardIds: string[] = []) => {
    runningQuotaCheck ??= (async () => {
      const storage = host.navigator?.storage;
      const estimate = await storage?.estimate?.();
      if (!storage || !estimate?.usage || !estimate.quota || estimate.usage / estimate.quota < 0.8) return { evictedCount: 0, freedBytes: 0 };
      const bodies = await repository.evictCachedCardBodies(Math.max(0, estimate.usage - estimate.quota * 0.7), protectedCardIds);
      const current = await storage.estimate!();
      const mediaCopies = mediaStore();
      if (!mediaCopies || !current.usage || !current.quota || current.usage / current.quota < 0.8) return bodies;
      const media = await mediaCopies.evictUnpinnedMedia(Math.max(0, current.usage - current.quota * 0.7));
      return { evictedCount: bodies.evictedCount + media.evictedCount, freedBytes: bodies.freedBytes + media.freedBytes };
    })().finally(() => { runningQuotaCheck = null; });
    return runningQuotaCheck;
  };

  const refreshStatistics = async (deckIds: string[] | null = null, from: string | null = null, to: string | null = null, timeZone = "UTC", dayStartHour = 0) => {
    const key = JSON.stringify([deckIds, from, to, timeZone, dayStartHour]);
    if (!isOnline()) {
      const cached = await repository.readStatisticsSnapshot(key);
      const { validateAccountStatistics } = await import("./cloudRepositoryValidation.ts");
      // Snapshots cached by an earlier app version may have another shape; they count as missing.
      try { return cached && validateAccountStatistics(cached); } catch { return null; }
    }
    const { loadAccountStatistics } = await import("./cloudRepository.ts");
    const snapshot = await loadAccountStatistics(client, { deckIds, from, to, timeZone, dayStartHour });
    await repository.cacheStatisticsSnapshot(key, snapshot);
    return snapshot;
  };

  /**
   * The local projection of the selection, completed by the account's statistics (cached offline) and the answers that
   * still wait for sync.
   */
  const queryStatistics = async (selection: StatisticsSelection) => {
    const projection = await repository.queryStatistics(selection);
    const { period, now, timeZone = "UTC", dayStartHour = 0 } = selection;
    const periodDays = period === "30d" ? 30 : period === "90d" ? 90 : period === "365d" ? 365 : null;
    const startReference = periodDays == null ? null : new Date(Date.parse(now) - (periodDays - 1) * 86_400_000).toISOString();
    const startRange = startReference ? getLearningDayRange(startReference, { timeZone, dayStartHour }) : null;
    const endRange = getLearningDayRange(now, { timeZone, dayStartHour });
    try {
      const snapshot = await refreshStatistics(
        projection.scopeDeckIds,
        startRange ? new Date(startRange.start).toISOString() : null,
        endRange ? new Date(endRange.end).toISOString() : null,
        timeZone,
        dayStartHour,
      );
      if (!snapshot) throw new Error("Zu dieser Auswahl fehlen offline noch Daten. Verbinde dich mit dem Internet.");
      const { mergeAccountStatisticsSnapshot } = await import("#core/statisticsModel.ts");
      return mergeAccountStatisticsSnapshot(projection, snapshot, repository.outbox.pendingReviewEvents());
    } catch (error) {
      throw error instanceof Error ? error : new Error("Statistik konnte nicht geladen werden.");
    }
  };

  /** Answers still waiting for sync replace the server's values. */
  const loadExamPlanningData = async (deckIds: string[], signal?: AbortSignal) => {
    if (!isOnline()) throw new Error("Zum Planen brauchst du Internet.");
    if (!deckIds.length) return { cards: [] };
    const { listAccountCardStudyStates } = await import("./cloudRepository.ts");
    const cards = new Map((await listAccountCardStudyStates(client, deckIds, signal)).map((card) => [card.cardId, card]));
    for (const [cardId, pendingStudy] of repository.outbox.pendingStudyStates()) {
      const snapshot = cards.get(cardId);
      if (!snapshot) continue;
      const { extra, ...study } = pendingStudy;
      cards.set(cardId, { ...snapshot, study, stabilityFast: extra.stabilityFast ?? snapshot.stabilityFast });
    }
    return { cards: [...cards.values()] };
  };

  const refreshDueForecast = async () => {
    if (!isOnline()) return;
    const { loadAccountDueForecast } = await import("./cloudRepository.ts");
    await repository.applyDueForecast(await loadAccountDueForecast(client));
  };

  const prepareReimport = async (ankiGuids: string[]): Promise<ReimportTargets> => {
    if (!isOnline() || !ankiGuids.length) return { notes: [], cards: [], noteTypeSources: [] };
    const { loadReimportTargets } = await import("./cloudRepository.ts");
    return loadReimportTargets(client, ankiGuids);
  };

  /** `budget` sees the running note count and may throw to stop early. */
  const prepareContentDecks = async (deckIds: string[], { signal, budget }: { signal?: AbortSignal; budget?: (noteCount: number) => void } = {}): Promise<{ decks: Deck[]; notes: Note[] }> => {
    const shell = repository.getShellState();
    const decks: Deck[] = [];
    const notes = new Map<string, Note>();
    for (const deckId of [...new Set(deckIds)]) {
      const deck = shell.decks.find((candidate) => candidate.id === deckId && !candidate.deletedAt);
      if (!deck) throw new Error("Diesen Stapel gibt es nicht mehr.");
      const cards: Card[] = [];
      for (let page = 0; ; page += 1) {
        const result = await queryCardPage({ deckId, page, pageSize: 50 });
        if (result.limitedToLocalCatalog) throw new Error("Der gewählte Stapel ist noch nicht vollständig verfügbar.");
        const bodies = await hydrateCards(result.items.map((entry) => entry.id));
        for (const body of bodies) {
          if (!body) throw new Error("Die Karte konnte nicht geladen werden. Vielleicht wurde sie gelöscht.");
          cards.push(body.card);
          notes.set(body.note.id, body.note);
        }
        signal?.throwIfAborted();
        budget?.(notes.size);
        if (!result.hasMore) break;
      }
      decks.push({ ...deck, cards });
    }
    return { decks, notes: [...notes.values()] };
  };

  return {
    queryCardPage,
    querySelectedCard,
    prefetchCardGraph,
    forgetPreparedGraphs,
    openCard,
    openCards,
    openCardsForChange,
    listCardIds,
    listSurplusDuplicateIds,
    listLocalCardIds,
    loadNoteGraph,
    prepareStudyWindow: (deckIds: string[], options?: StudyWindowOptions) => beforeCatalog(prepareStudyWindow(deckIds, options)),
    downloadDeck,
    removeDeckDownload,
    enforceQuota,
    refreshStatistics,
    queryStatistics,
    loadExamPlanningData,
    refreshDueForecast,
    prepareReimport,
    prepareContentDecks,
  };
}

export type WorkspaceHydrationService = ReturnType<typeof createWorkspaceHydrationService>;
