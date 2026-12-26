import { createSyncIdleStatus } from "./accountSession.ts";
import type { CardSearchContext } from "#core/cardSearchQuery.ts";
import type { SyncStatus } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import type { CardTableSort, DeckLibrarySummary } from "#core/libraryModel.ts";
import { isSameContent } from "#core/sameContent.ts";
import type { StudyHeatmapModel } from "#core/studyHeatmapModel.ts";
import type { ImportVariantProgress } from "./variantSupply.ts";
import type { CardCatalogEntry, NoteGraph, OfflineDeckRecord } from "#core/workspaceReplica.ts";
import type { WorkspaceStorageStatus } from "./workspaceStorage.ts";

export interface DecksCardPageRequest {
  /** A deck id, or `HIT_LIST_KEY` for the flat hit list over `deckIds`. */
  deckId: string;
  deckIds?: string[];
  page: number;
  pageSize: 50;
  query: string;
  sort: CardTableSort;
  selectedCardId: string | null;
  searchContext: CardSearchContext;
}

export interface DecksCardPage {
  deckId: string;
  pages: Readonly<Record<number, CardCatalogEntry[]>>;
  pageSize: number;
  totalCount: number;
  query: string;
  sort: CardTableSort;
  deckIds?: string[];
  selected?: (NoteGraph & { cardId: string }) | null;
  /** The card the last answered request asked for; while it differs from the selection, the selection is still loading. */
  requestedCardId?: string | null;
  loadError?: string | null;
  limitedToLocalCatalog?: boolean;
  /** Changes came in from elsewhere since; the list stays shown until its visible pages are read again. */
  outdated?: boolean;
}

export interface WorkspaceSnapshot {
  state: WorkspaceState | null;
  /** Counts every applied shell state (each local write and sync), also when its content stays the same. */
  revision: number;
  /** Absent until the first load; screens then count from the decks they were given. */
  deckSummaries: ReadonlyMap<string, DeckLibrarySummary> | undefined;
  studyHeatmap: StudyHeatmapModel | undefined;
  syncStatus: SyncStatus;
  lastSyncedAt: string | null;
  syncConflictCardIds: ReadonlySet<string>;
  cardPages: Readonly<Record<string, DecksCardPage | undefined>>;
  offlineDecks: Readonly<Record<string, OfflineDeckRecord>>;
  storageStatus: WorkspaceStorageStatus | null;
  importVariants: ImportVariantProgress | null;
  /** Imported root decks whose due cards all get a variant. */
  allDueVariantDeckIds: readonly string[];
}

type WorkspaceUpdate = Partial<Omit<WorkspaceSnapshot, "revision" | "lastSyncedAt">>;

export interface WorkspaceStore {
  get: () => WorkspaceSnapshot;
  /** Merges the changed parts; a new shell state counts up the revision, a saved sync status sets `lastSyncedAt`. */
  set: (update: WorkspaceUpdate | ((current: WorkspaceSnapshot) => WorkspaceUpdate)) => void;
  subscribe: (listener: () => void) => () => void;
  clear: () => void;
}

function emptySnapshot(revision: number): WorkspaceSnapshot {
  return {
    state: null,
    revision,
    deckSummaries: undefined,
    studyHeatmap: undefined,
    syncStatus: createSyncIdleStatus(),
    lastSyncedAt: null,
    syncConflictCardIds: new Set(),
    cardPages: {},
    offlineDecks: {},
    storageStatus: null,
    importVariants: null,
    allDueVariantDeckIds: [],
  };
}

export function createWorkspaceStore(): WorkspaceStore {
  let snapshot = emptySnapshot(0);
  const listeners = new Set<() => void>();
  const publish = (next: WorkspaceSnapshot) => {
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: () => snapshot,
    set(update) {
      const patch = typeof update === "function" ? update(snapshot) : update;
      const changed = (Object.keys(patch) as (keyof WorkspaceUpdate)[]).filter((key) => !Object.is(patch[key], snapshot[key]));
      if (changed.length === 0) return;
      const { syncStatus } = patch;
      publish({
        ...snapshot,
        ...patch,
        revision: "state" in patch ? snapshot.revision + 1 : snapshot.revision,
        lastSyncedAt: syncStatus?.status === "saved" ? syncStatus.savedAt : snapshot.lastSyncedAt,
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    // The revision keeps counting, so a summary loaded for the previous account never counts as current.
    clear: () => publish(emptySnapshot(snapshot.revision + 1)),
  };
}

/**
 * Reads a selected part of a store. While the selection keeps its content, the reader returns the value it returned
 * before, also for a new but equal set, map or object, so a subscriber comparing by identity does not render again.
 */
export function createSelectionReader<T>() {
  let cached: { snapshot: WorkspaceSnapshot; select: (snapshot: WorkspaceSnapshot) => T; value: T } | null = null;
  return (store: WorkspaceStore, select: (snapshot: WorkspaceSnapshot) => T): T => {
    const snapshot = store.get();
    if (cached?.snapshot === snapshot && cached.select === select) return cached.value;
    const selected = select(snapshot);
    const value = cached && isSameContent(cached.value, selected) ? cached.value : selected;
    cached = { snapshot, select, value };
    return value;
  };
}
