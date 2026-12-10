import { parseCardSearchQuery, searchesDuplicates, type CardSearchContext } from "./cardSearchQuery.ts";
import { compareCatalogEntries } from "./catalogSearchIndex.ts";
import type { Card, CardStudyState, Deck, Note } from "./coreTypes.ts";
import type { IndexedDbCoreRepository, ReimportTargets } from "./indexedDbCoreRepository.ts";
import type { CardTableSort } from "./libraryModel.ts";
import type { AccountMediaStore } from "./mediaStore.ts";
import { requestPersistentWorkspaceStorage } from "./workspaceStorage.ts";
import type { CardCatalogEntry, CatalogPage, NoteGraph, OfflineDeckRecord } from "./workspaceReplica.ts";
import { markReplicaStartupGate } from "./appPerformance.ts";
import { getLearningDayKey, getLearningDayRange } from "./learningDay.ts";
import type { StatisticsSelection } from "./statisticsModel.ts";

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
    dueAt: entry.dueAt ?? "9999-12-31T23:59:59.999Z",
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

function isOnline() {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function constrainedConnection() {
  const connection = typeof navigator === "undefined"
    ? null
    : (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return connection?.saveData === true || ["slow-2g", "2g"].includes(connection?.effectiveType ?? "");
}

function chunk<T>(values: T[], size = 50): T[][] {
  const result: T[][] = [];
  for (let offset = 0; offset < values.length; offset += size) result.push(values.slice(offset, offset + size));
  return result;
}

export function createWorkspaceHydrationService({
  client,
  repository,
  mediaStore,
}: {
  client: any;
  repository: IndexedDbCoreRepository;
  mediaStore: AccountMediaStore | null;
}) {
  // Paging state per deck, query and sort, so parallel deck pages never overwrite each other's cursors.
  const pageCursors = new Map<string, Map<number, { sortValue: string; id: string } | null>>();
  const totalCounts = new Map<string, number>();
  const MAX_TRACKED_PAGE_KEYS = 256;
  let pendingSearch: { key: string; deckIds: Set<string>; pages: Promise<Map<string, CatalogPage>> } | null = null;
  const pageKey = (request: CardPageRequest) => JSON.stringify([
    request.deckId,
    request.deckIds ?? null,
    request.query ?? "",
    request.sort?.field ?? "sortField",
    request.sort?.direction ?? "asc",
    request.searchContext ?? null,
  ]);

  const hydrateCards = async (cardIds: string[], residency: "cached" | "downloaded" = "cached", { allowMissing = false } = {}) => {
    const ids = [...new Set(cardIds.filter(Boolean))];
    if (!ids.length) return [];
    const missing = await repository.missingCardBodyIds(ids);
    if (missing.length > 0) {
      if (!isOnline()) throw new Error("Diese Karten sind noch nicht offline verfügbar.");
      const { hydrateAccountCards } = await import("./cloudRepository.ts");
      // Up to four requests at once: a long list (an exam unit) waits for a quarter of the round trips.
      for (const group of chunk(chunk(missing), 4)) {
        await Promise.all(group.map(async (batch) => {
          const result = await hydrateAccountCards(client, batch);
          const returnedIds = new Set(result.cards.map((card) => card.id));
          if (!allowMissing && batch.some((id) => !returnedIds.has(id))) throw new Error("Mindestens eine Karte ist in der Cloud nicht mehr verfügbar.");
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
        throw new Error("Der Inhalt ist in der Cloud nicht mehr verfügbar.");
      }
      await repository.applyHydratedBodies(result);
      await repository.markCardBodiesResident(result.cards.map((card) => card.id), "cached");
    }
    const graph = await repository.loadNoteGraph(noteId);
    if (!graph || (!isOnline() && repository.getReplicaStatus().catalogCompleteness !== "complete")) {
      throw new Error("Dieser Inhalt ist offline nicht vollständig verfügbar. Bitte verbinde dich mit dem Internet.");
    }
    return graph;
  };

  /**
   * First search pages of all decks requested in the same turn travel in one request;
   * the card management asks per deck, so this replaces one round trip per expanded deck.
   */
  const searchFirstPage = (request: CardPageRequest): Promise<CatalogPage> => {
    const query = request.query!.trim();
    const limit = Math.min(50, Math.max(1, request.pageSize ?? 50));
    const key = JSON.stringify([query, request.sort?.field ?? "sortField", request.sort?.direction ?? "asc", limit, request.searchContext ?? null]);
    if (!pendingSearch || pendingSearch.key !== key) {
      const batch: NonNullable<typeof pendingSearch> = { key, deckIds: new Set(), pages: Promise.resolve(new Map()) };
      batch.pages = new Promise<void>((resolve) => setTimeout(resolve, 0)).then(async () => {
        if (pendingSearch === batch) pendingSearch = null;
        const { searchAccountCardCatalog } = await import("./cloudRepository.ts");
        const pages = await searchAccountCardCatalog(client, { deckIds: [...batch.deckIds], query, searchContext: request.searchContext, sort: request.sort, limit });
        const entities = [...pages.values()].flatMap((page) => page.items);
        if (entities.length) await repository.applyCloudCatalogPages([{ table: "card_catalog", entities, reset: false, cursor: repository.getReplicaStatus().catalogCursor }]);
        return pages;
      });
      pendingSearch = batch;
    }
    pendingSearch.deckIds.add(request.deckId);
    return pendingSearch.pages.then((pages) => pages.get(request.deckId) ?? { items: [], totalCount: 0, hasMore: false, nextCursor: null });
  };

  const fetchCatalogPage = async (request: CardPageRequest) => {
    const key = pageKey(request);
    if (!pageCursors.has(key) && pageCursors.size >= MAX_TRACKED_PAGE_KEYS) {
      const oldest = pageCursors.keys().next().value!;
      pageCursors.delete(oldest);
      totalCounts.delete(oldest);
    }
    const requestedPage = Math.max(0, Math.floor(request.page ?? 0));
    const cursors = pageCursors.get(key) ?? new Map([[0, null]]);
    pageCursors.set(key, cursors);
    if (requestedPage === 0 && request.query?.trim() && !request.deckIds) {
      const page = await searchFirstPage(request);
      request.signal?.throwIfAborted();
      totalCounts.set(key, page.totalCount);
      if (page.hasMore && page.nextCursor) cursors.set(1, page.nextCursor);
      return page;
    }
    const { listAccountCardCatalog } = await import("./cloudRepository.ts");
    const limit = Math.min(50, Math.max(1, request.pageSize ?? 50));
    // A page without a known cursor opens by offset: the continuous list jumps far without walking every page before.
    const cursor = cursors.get(requestedPage);
    const cloudPage = await listAccountCardCatalog(client, {
      deckId: request.deckIds ? null : request.deckId,
      deckIds: request.deckIds,
      query: request.query,
      searchContext: request.searchContext,
      sort: request.sort,
      cursor: cursor ?? null,
      offset: cursor === undefined ? requestedPage * limit : 0,
      limit,
      knownTotalCount: totalCounts.get(key),
      signal: request.signal,
    });
    request.signal?.throwIfAborted();
    totalCounts.set(key, cloudPage.totalCount);
    // A cloud page only adds or updates rows; deletions still arrive with the delta, so a complete catalog stays complete.
    await repository.applyCloudCatalogPages([{
      table: "card_catalog",
      entities: cloudPage.items,
      reset: false,
      cursor: repository.getReplicaStatus().catalogCursor,
    }], { keepComplete: true });
    if (cloudPage.hasMore && cloudPage.nextCursor) cursors.set(requestedPage + 1, cloudPage.nextCursor);
    for (const storedPage of [...cursors.keys()].sort((a, b) => a - b).slice(0, -32)) {
      if (storedPage !== 0 && storedPage !== requestedPage) cursors.delete(storedPage);
    }
    return cloudPage;
  };

  /**
   * Graphs of the editor's neighbouring cards, loaded ahead so prev/next opens at once. A selection takes its graph out;
   * any local write empties the store, so it never shows an older version than the replica.
   */
  const preparedGraphs = new Map<string, Promise<NoteGraph | null>>();
  const PREPARED_GRAPH_LIMIT = 4;
  const fetchCardGraph = async (cardId: string): Promise<NoteGraph | null> => {
    // A linked card the cloud no longer has is "not found", not a load error.
    const [body] = await hydrateCards([cardId], "cached", { allowMissing: true });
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

  /**
   * Cards and contents whose local change still waits in the outbox, so the cloud does not show it yet. A cloud answer
   * passes the ids pending when it was asked: a change uploaded while the answer travels is in neither of them.
   */
  const pendingOutboxIds = (askedWhilePending?: { cardIds: ReadonlySet<string>; noteIds: ReadonlySet<string>; createdCardIds: ReadonlySet<string> }) => {
    const cardIds = new Set<string>(askedWhilePending?.cardIds);
    const noteIds = new Set<string>(askedWhilePending?.noteIds);
    // A first write (no base revision) means a card created here, which no cloud page can show yet.
    const createdCardIds = new Set<string>(askedWhilePending?.createdCardIds);
    const pending = repository.outbox.pendingChangeIds();
    for (const id of pending.cardIds) cardIds.add(id);
    for (const id of pending.noteIds) noteIds.add(id);
    for (const id of pending.createdCardIds) createdCardIds.add(id);
    return { cardIds, noteIds, createdCardIds };
  };
  const pendingCreatedIds = async (scope: readonly string[], request: Pick<CardPageRequest, "query" | "searchContext">, created: ReadonlySet<string>, known: ReadonlySet<string>) =>
    (await repository.listCardIds(scope, { query: request.query, searchContext: request.searchContext })).filter((id) => created.has(id) && !known.has(id));

  /**
   * A cloud page shows cards whose local change still waits in the outbox (a mass action, an edit) in their local state;
   * a card deleted here leaves the page. Cards created here that match the request join the page whose range they sort
   * into, so a new card appears at its place before its upload; the count includes them on every page.
   */
  const withPendingLocalRows = async (page: { items: CardCatalogEntry[]; hasMore: boolean; totalCount: number }, request: CardPageRequest, askedWhilePending: ReturnType<typeof pendingOutboxIds>) => {
    const { items } = page;
    const { cardIds, noteIds, createdCardIds } = pendingOutboxIds(askedWhilePending);
    if (!cardIds.size && !noteIds.size) return page;
    const changed = items.filter((entry) => cardIds.has(entry.id) || noteIds.has(entry.noteId));
    const local = changed.length ? await repository.loadCatalogEntries(changed.map((entry) => entry.id)) : new Map<string, CardCatalogEntry>();
    const shown = items.flatMap((entry) => {
      if (!cardIds.has(entry.id) && !noteIds.has(entry.noteId)) return [entry];
      const row = local.get(entry.id);
      return row ? [{ ...row, syncChangeId: entry.syncChangeId }] : [];
    });
    const totalCount = page.totalCount - (items.length - shown.length);
    const created = createdCardIds.size ? await pendingCreatedIds(request.deckIds ?? [request.deckId], request, createdCardIds, new Set(items.map((entry) => entry.id))) : [];
    if (!created.length) return { ...page, items: shown, totalCount };
    const compare = compareCatalogEntries(request.sort ?? { field: "sortField", direction: "asc" });
    const [first, last] = [items[0], items.at(-1)];
    const onThisPage = [...(await repository.loadCatalogEntries(created)).values()].filter((row) =>
      (!first || !request.page || compare(row, first) >= 0) && (!last || !page.hasMore || compare(row, last) <= 0));
    // The cloud's rows keep their order; a new card goes before the first row that sorts after it.
    const merged = [...shown];
    for (const row of onThisPage.sort(compare)) {
      const at = merged.findIndex((entry) => compare(row, entry) < 0);
      merged.splice(at < 0 ? merged.length : at, 0, row);
    }
    return { ...page, items: merged, totalCount: totalCount + created.length };
  };

  /**
   * `is:duplicate` compares every card of the account, so only the complete local catalog answers it (the cloud has no
   * such search); words and fields beside it also need the search texts.
   */
  const searchesDuplicatesLocally = (query: string | undefined) => {
    const search = parseCardSearchQuery(query);
    if (!searchesDuplicates(search)) return false;
    const status = repository.getReplicaStatus();
    const usesTexts = Boolean(search.text) || search.terms.some((clause) => (clause.kind === "any" ? clause.terms : [clause]).some((term) => term.kind === "text" || term.kind === "field"));
    if (status.catalogCompleteness !== "complete" || (usesTexts && status.searchTextsReady !== true)) throw new Error("Duplikate lassen sich finden, sobald alle Karten auf diesem Gerät durchsuchbar sind.");
    return true;
  };

  const queryCardPage = async (request: CardPageRequest) => {
    const status = repository.getReplicaStatus();
    // A complete local catalog with search texts serves every page itself; otherwise searches ask the cloud.
    const searchesLocally = (status.catalogCompleteness === "complete" && status.searchTextsReady === true) || searchesDuplicatesLocally(request.query);
    const query = request.query?.trim() ?? "";
    if (status.catalogCompleteness === "complete" && (searchesLocally || !query)) {
      pageCursors.clear();
      totalCounts.clear();
      if (searchesLocally && !query) void repository.prepareCardSearch().catch(() => undefined);
    }
    let cloudPage = null;
    let cloudError: unknown = null;
    let askedWhilePending: ReturnType<typeof pendingOutboxIds> | null = null;
    if (isOnline() && (status.catalogCompleteness !== "complete" || (Boolean(query) && !searchesLocally))) {
      askedWhilePending = pendingOutboxIds();
      try {
        cloudPage = await fetchCatalogPage(request);
      } catch (error) {
        // A replaced request is no cloud failure: it must not fall back to the local catalog or flag it as limited.
        if (request.signal?.aborted) throw error;
        cloudError = error;
      }
    }
    const local = cloudPage ? null : await repository.listCardPage(request.deckIds ?? request.deckId, { ...request, selectedCardId: null });
    const shownCloudPage = cloudPage && askedWhilePending ? await withPendingLocalRows(cloudPage, request, askedWhilePending) : null;
    const entries = shownCloudPage?.items ?? local!.items;
    markReplicaStartupGate("catalogUsable", { itemCount: entries.length });
    if (entries.length === 0 && cloudError) throw cloudError;
    const selected = request.selectedCardId ? await querySelectedCard(request.deckIds ?? request.deckId, request.selectedCardId) : null;
    return {
      items: entries,
      page: Math.max(0, Math.floor(request.page ?? 0)),
      pageSize: Math.min(50, Math.max(1, request.pageSize ?? 50)),
      totalCount: shownCloudPage?.totalCount ?? local!.totalCount,
      hasMore: cloudPage?.hasMore ?? local!.hasMore,
      selected,
      limitedToLocalCatalog: Boolean(cloudError) || (!isOnline() && status.catalogCompleteness !== "complete"),
    };
  };

  const openCard = async (cardId: string): Promise<{ card: Card; note: Note }> => {
    const [body] = await hydrateCards([cardId]);
    if (!body) throw new Error("Die Karte konnte nicht geladen werden.");
    return body;
  };

  const openCards = (cardIds: string[]) => hydrateCards(cardIds);
  /** Bodies for a change: stored ones skip the access stamp, which the change's own write renews; missing ones hydrate. */
  const openCardsForChange = async (cardIds: string[]) => {
    const stored = await repository.loadCardBodies(cardIds);
    const missing = cardIds.filter((_id, index) => !stored[index]);
    if (!missing.length) return stored;
    const hydrated = new Map((await hydrateCards(missing)).flatMap((body) => body ? [[body.card.id, body] as const] : []));
    return cardIds.map((id, index) => stored[index] ?? hydrated.get(id) ?? null);
  };
  const listCardIds = async (request: Pick<CardPageRequest, "deckIds" | "query" | "searchContext" | "sort" | "signal"> & { deckIds: readonly string[] }) => {
    const status = repository.getReplicaStatus();
    if (searchesDuplicatesLocally(request.query) || (status.catalogCompleteness === "complete" && (status.searchTextsReady === true || !request.query?.trim()))) {
      return repository.listCardIds(request.deckIds, { query: request.query, searchContext: request.searchContext, sort: request.sort });
    }
    const ids: string[] = [];
    const askedWhilePending = pendingOutboxIds();
    for (let page = 0; ; page += 1) {
      // The list key only names the cursor cache of this walk; the scope comes from `deckIds`.
      const result = await fetchCatalogPage({ ...request, deckId: "__ids__", page, pageSize: 50 });
      request.signal?.throwIfAborted();
      ids.push(...result.items.map((entry) => entry.id));
      if (!result.hasMore || !result.items.length) break;
    }
    const { cardIds, createdCardIds } = pendingOutboxIds(askedWhilePending);
    if (!cardIds.size) return ids;
    const pendingKnown = ids.filter((id) => cardIds.has(id));
    const stillLocal = pendingKnown.length ? await repository.loadCatalogEntries(pendingKnown) : new Map<string, CardCatalogEntry>();
    return [...ids.filter((id) => !cardIds.has(id) || stillLocal.has(id)), ...await pendingCreatedIds(request.deckIds, request, createdCardIds, new Set(ids))];
  };
  const listSurplusDuplicateIds = async (request: { deckIds: readonly string[]; query: string; searchContext?: CardSearchContext }) => {
    if (!searchesDuplicatesLocally(request.query)) return [];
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
    // A complete replica follows the delta pull. Otherwise fresh first pages carry reviews from other devices; up to
    // four requests at once, like the card hydration.
    if (isOnline() && repository.getReplicaStatus().catalogCompleteness !== "complete") {
      for (const group of chunk(deckIds, 4)) {
        await Promise.all(group.map((deckId) => fetchCatalogPage({ deckId, page: 0, pageSize: catalogPageSize, sort: { field: "nextStudyDate", direction: "asc" } })
          // A locally available study window remains usable while catalog refresh waits for retry.
          .catch(() => undefined)));
      }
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
      if (loaded.length === 0) throw new Error("Fällige Karten konnten nicht geladen werden; sie wurden nicht übersprungen.");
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
    if (!isOnline()) throw new Error("Der Stapel-Download benötigt eine Internetverbindung.");
    const storage = await requestPersistentWorkspaceStorage();
    if (!storage.supported) throw new Error("Dieser Browser bietet keinen verlässlichen Offline-Speicher.");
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
        throw new Error("Für diesen Stapel ist nicht genügend Browserspeicher frei.");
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
      if (mediaStore && manifest.media.length > 0) {
        const mediaResult = await mediaStore.cacheCloudManifestMedia(deckId, manifest.media, (progress) => {
          record = { ...record, verifiedMediaCount: progress.completed, downloadedBytes: verifiedBodyBytes + progress.downloadedBytes };
          notify();
        });
        record = { ...record, verifiedMediaCount: mediaResult.completed, downloadedBytes: verifiedBodyBytes + mediaResult.downloadedBytes };
      } else if (manifest.media.length > 0) {
        throw new Error("Der lokale Medienspeicher ist nicht bereit.");
      }
      const missing = await repository.missingCardBodyIds(manifest.cards.map((card) => card.id));
      if (missing.length > 0 || record.verifiedCardCount !== record.expectedCardCount || record.verifiedMediaCount !== record.expectedMediaCount) {
        throw new Error("Der Offline-Download konnte nicht vollständig verifiziert werden.");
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
    await mediaStore?.removeCachedDeckMedia(deckId);
  };

  let runningQuotaCheck: Promise<{ evictedCount: number; freedBytes: number }> | null = null;
  /** From 80 % browser quota, unpinned card bodies and then unpinned media are evicted until 70 % is reached. */
  const enforceQuota = (protectedCardIds: string[] = []) => {
    runningQuotaCheck ??= (async () => {
      const storage = typeof navigator === "undefined" ? null : navigator.storage;
      const estimate = await storage?.estimate?.();
      if (!storage || !estimate?.usage || !estimate.quota || estimate.usage / estimate.quota < 0.8) return { evictedCount: 0, freedBytes: 0 };
      const bodies = await repository.evictCachedCardBodies(Math.max(0, estimate.usage - estimate.quota * 0.7), protectedCardIds);
      const current = await storage.estimate();
      if (!mediaStore || !current.usage || !current.quota || current.usage / current.quota < 0.8) return bodies;
      const media = await mediaStore.evictUnpinnedMedia(Math.max(0, current.usage - current.quota * 0.7));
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
      if (!snapshot) throw new Error("Für diese Auswahl ist noch keine vollständige Offline-Statistik gespeichert.");
      const { mergeAccountStatisticsSnapshot } = await import("./statisticsModel.ts");
      return mergeAccountStatisticsSnapshot(projection, snapshot, repository.outbox.pendingReviewEvents());
    } catch (error) {
      throw error instanceof Error ? error : new Error("Statistik konnte nicht geladen werden.");
    }
  };

  /** Answers still waiting for sync replace the server's values. */
  const loadExamPlanningData = async (deckIds: string[], signal?: AbortSignal) => {
    if (!isOnline()) throw new Error("Die Prüfungsplanung braucht eine Verbindung.");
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
      if (!deck) throw new Error("Ein gewählter Stapel ist nicht mehr verfügbar.");
      const cards: Card[] = [];
      for (let page = 0; ; page += 1) {
        const result = await queryCardPage({ deckId, page, pageSize: 50 });
        if (result.limitedToLocalCatalog) throw new Error("Der gewählte Stapel ist noch nicht vollständig verfügbar.");
        const bodies = await hydrateCards(result.items.map((entry) => entry.id));
        for (const body of bodies) {
          if (!body) throw new Error("Ein Karteninhalt konnte nicht geladen werden.");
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
    prepareStudyWindow,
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
