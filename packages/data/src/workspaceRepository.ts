import type { CardSearch, CardSearchContext } from "#core/cardSearchQuery.ts";
import type { CloudCatalogPage } from "./cloudRepository.ts";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import type { Card, CardStudyState, CoreMode, Deck, DeckSettings, ImportVerificationRepairScope, ImportVerificationScope, Note, Profile, ReviewEvent } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import type { CardTableSort, DeckLibrarySummary } from "#core/libraryModel.ts";
import type { ProfileChange } from "./profileIntegrity.ts";
import type { AnsweredTodayCard, ReviewAnswerResult } from "#core/reviewService.ts";
import type { StatisticsProjection, StatisticsSelection } from "#core/statisticsModel.ts";
import type { StudyHeatmapModel } from "#core/studyHeatmapModel.ts";
import type { CloudVersion } from "./replica/replicaMerge.ts";
import type { SyncOutboxMutation } from "./syncEngine.ts";
import type { TagDirectoryEntry } from "#core/tagDirectory.ts";
import type {
  AccountStatisticsSnapshot, AccountStudyOverview, BodyResidency, CardCatalogEntry, DeckStudySummary, NoteGraph,
  OfflineCardManifestEntry, OfflineDeckRecord, OfflineMediaManifestEntry, ReplicaStatus,
} from "#core/workspaceReplica.ts";

export type WorkspaceDeckSummary = Omit<Deck, "cards" | "reviewEvents">;

export interface WorkspaceShell {
  version?: number;
  profile: WorkspaceState["profile"];
  decks: WorkspaceDeckSummary[];
  updatedAt: string;
}

/** What the account's first answer brings: enough for the first screen, before any card is loaded. */
export interface AccountBootstrap {
  decks: Deck[];
  summaries: DeckStudySummary[];
  studyOverview: AccountStudyOverview | null;
  profile: Profile;
  status: Pick<ReplicaStatus, "accountBaselineState" | "catalogServerCursor">;
}

export interface NoteGraphChange {
  previous: NoteGraph | null;
  next: NoteGraph;
}

export interface CardBody {
  card: Card;
  note: Note;
}

export interface ReimportTargets {
  notes: Note[];
  cards: Array<{ id: string; noteId: string; deckId: string; promptKey: string; ankiCardId: string | null }>;
  noteTypeSources: Array<{ id: string; ankiNotetypeId: string }>;
}

/** Its bytes are already checked against the SHA-1. */
export interface ImportMediaFile {
  name: string;
  sha1: string;
  size: number;
  mimeType: string;
  bytes: Uint8Array;
}

/** One end of a message channel; a package read in a worker is stored from there without passing the main thread. */
export interface ImportGraphPort {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  close(): void;
}

/** A translated package. */
export interface ImportGraph {
  deckCount: number;
  noteCount: number;
  cardCount: number;
  reviewEventCount: number;
  mediaCount: number;
  ankiGuids: string[];
  /**
   * Hands out the content over the port as its reader asks for it and saves the media. Rejects only when the reader can
   * no longer hear of a failure, such as after a cancelled import.
   */
  serve(port: ImportGraphPort, saveMedia: (files: ImportMediaFile[]) => Promise<void>): Promise<void>;
  dispose(): void;
}

export interface ImportSource { fileName: string; fileSize: number }

export interface InterruptedImport extends ImportSource {
  /** Decks the takeover created or matched; once none of them is left, there is nothing to complete. */
  deckIds: string[];
  cardCount: number;
  /** Cards of the package already present after the last finished chunk. */
  committedCards: number;
}

export interface ImportCoreMode {
  value: CoreMode;
  /** Chosen by hand, so decks that already exist take it over as well. */
  chosen: boolean;
}

export interface ImportCommitOptions {
  deckSettings: Partial<DeckSettings>;
  reimportTargets?: ReimportTargets;
  onMedia?: (files: ImportMediaFile[]) => Promise<void>;
  onCommittedCards?: (count: number) => void;
  source?: ImportSource;
  resume?: boolean;
}

export interface CardPageRequest {
  page?: number;
  pageSize?: number;
  query?: string;
  sort?: CardTableSort;
  searchContext?: CardSearchContext;
}

export interface CatalogCursor {
  sortValue: string;
  id: string;
}

interface LearningDayOptions {
  now?: string;
  dayStartHour?: number;
  timeZone?: string;
}

interface ReviewCursor {
  dueAt: string;
  id: string;
}

type ResidentState = Exclude<BodyResidency, "catalog-only">;

/** Local changes waiting for the cloud, in the order they were made. */
export interface WorkspaceOutbox {
  listPending: () => SyncOutboxMutation[];
  pendingStudyStates(): Map<string, CardStudyState>;
  takenBackReviewEventIds(): Set<string>;
  pendingReviewEvents(): ReviewEvent[];
  confirmRevisions(confirmations: ReadonlyArray<{ id: string; table: string | null; entityId: string | null; baseRevision: number | null; revision: number }>): void;
  readEntities(mutations: readonly SyncOutboxMutation[]): Promise<Map<string, unknown>>;
  /** Brings waiting changes onto the versions the cloud holds instead. */
  applyCloudVersions(versions: readonly CloudVersion[]): Promise<string[]>;
  /** Of these answers, removes the ones whose card neither this device nor the cloud has; returns their ids. */
  forgetAnswersOfGoneCards(mutationIds: readonly string[]): Promise<string[]>;
  markFailed(ids?: string[], error?: unknown): void;
  remove(ids?: string[]): void;
  count: () => number;
  /** Whether changes are only in memory because the device could not store them; closing the app loses what was not sent. */
  hasUnsaved: () => boolean;
  flushPersistence: () => Promise<void>;
  /** Runs `work` while no other tab of the account sends its changes, and with the changes left to send. */
  exclusive<T>(work: () => Promise<T>): Promise<T>;
}

/** The account's data on this device. Every platform brings its own implementation. */
export interface WorkspaceRepository {
  outbox: WorkspaceOutbox;
  /** The counts as the device held them on opening, for the day and time zone of its profile; null without decks. */
  startDeckSummaries: Awaited<ReturnType<WorkspaceRepository["listDeckSummaries"]>> | null;
  flush: () => Promise<unknown>;
  close: () => void;

  /** Whether another tab changed the account's data here since the last call. */
  takeChangesElsewhere(): boolean;
  /** Whether another tab or device changed cards since the last call, so lists read before lack that. */
  takeOutdatedLists(): boolean;

  getShellState(): WorkspaceState;
  patchProfile(change: ProfileChange | ((profile: Profile) => ProfileChange | null)): Profile;
  saveDeckMetadata: (decks: Array<Deck | WorkspaceDeckSummary>) => Deck[];
  updateDeckSettings(deckId: string, settings: any): Deck | null;
  deleteDeckTree(deckId: string): Promise<{ deletedDeckIds: string[]; deletedDecks: WorkspaceDeckSummary[]; nextSelectedDeckId: string }>;
  listDeckSummaries: (options?: LearningDayOptions & { learnAheadMinutes?: number }) => Promise<{ summaries: Map<string, DeckLibrarySummary>; studyHeatmap: StudyHeatmapModel }>;

  prepareCardSearch: () => Promise<void>;
  loadCatalogEntries: (cardIds: readonly string[]) => Promise<Map<string, CardCatalogEntry>>;
  listCardIds: (scope: readonly string[], options?: { query?: CardSearch; searchContext?: CardSearchContext; sort?: CardTableSort }) => Promise<string[]>;
  listSurplusDuplicateIds: (scope: readonly string[], options: { query: string; searchContext?: CardSearchContext }) => Promise<string[]>;
  listCardPage(scope: string | readonly string[], request?: CardPageRequest & { selectedCardId?: string | null }): Promise<{
    selected: (NoteGraph & { cardId: string }) | null;
    items: CardCatalogEntry[];
    page: number;
    pageSize: number;
    totalCount: number;
    hasMore: boolean;
  }>;
  /** Whether these decks hold new cards the cloud still waits for and lack none it knows, as right after an import. */
  isAheadOfCloud(deckIds: string[]): Promise<boolean>;
  listCatalogPage: (deckId: string, options?: {
    cursor?: CatalogCursor | null;
    limit?: number;
    sort?: CardTableSort;
  }) => Promise<{ items: CardCatalogEntry[]; hasMore: boolean; nextCursor: CatalogCursor | null }>;
  listTagDirectory(): Promise<TagDirectoryEntry[]>;
  listNoteTypes(): Promise<{ id: string; name: string }[]>;

  loadCardBody: (cardId: string) => Promise<CardBody | null>;
  loadCardBodies: (cardIds: string[]) => Promise<(CardBody | null)[]>;
  loadNotes: (noteIds: string[]) => Promise<Note[]>;
  loadNoteGraph: (noteId: string) => Promise<NoteGraph | null>;
  loadNoteGraphs: (noteIds: string[]) => Promise<Array<NoteGraph | null>>;
  loadNoteTypeSource: (id: string) => Promise<NoteTypeSource | null>;
  saveNoteGraphs: (changes: NoteGraphChange[]) => Promise<void>;
  updateCard: (cardId: string, updater: (card: Card, note: Note) => Card) => Promise<CardBody | null>;
  rescheduleCards(cardIds: string[], dueAt: ReadonlyMap<string, string>, occurredAt?: string): Promise<Card[]>;
  resetCards(cardIds: string[], occurredAt?: string): Promise<Card[]>;
  /** `null` lifts the leech state; a date puts it back. */
  setCardsLeech(cardIds: string[], leechedAt: string | null, occurredAt?: string): Promise<Card[]>;
  restoreCardStudies(studies: ReadonlyMap<string, Card["study"]>, occurredAt?: string): Promise<Card[]>;
  buryCards(cardIds: string[], buried: boolean, occurredAt?: string): Promise<Card[]>;

  loadReviewSession(deckIds: string[], options?: LearningDayOptions & {
    limit?: number;
    cursorByDeck?: Record<string, ReviewCursor>;
    cardIds?: string[];
    /** Also returns the cards answered today that sibling burying needs; only set while a burying option is on. */
    answeredSiblings?: boolean;
  }): Promise<{
    cards: { deckId: string; card: Card }[];
    notes: Note[];
    reviewEvents: ReviewEvent[];
    answeredToday: AnsweredTodayCard[];
    cursorByDeck: Record<string, ReviewCursor>;
    hasMore: boolean;
  }>;
  recordReview(result: ReviewAnswerResult): ReviewAnswerResult;
  undoReview(result: ReviewAnswerResult, previous: Card): Card;
  listCardReviewEvents(cardId: string): Promise<ReviewEvent[]>;

  queryStatistics(input: StatisticsSelection): Promise<StatisticsProjection>;
  cacheStatisticsSnapshot(id: string, snapshot: AccountStatisticsSnapshot): Promise<void>;
  readStatisticsSnapshot(id: string): Promise<AccountStatisticsSnapshot | null>;
  loadDueForecast: (options?: LearningDayOptions) => Promise<Map<string, number> | null>;

  commitImportGraph(graph: ImportGraph, options: ImportCommitOptions): Promise<{
    decks: WorkspaceDeckSummary[];
    scope: ImportVerificationScope;
    keptLocalEdits: number;
    olderInPackage: number;
    missingInPackage: number;
  }>;
  getInterruptedImport: () => Promise<InterruptedImport | null>;
  /** Safe to re-queue: the cloud matches existing rows idempotently. */
  requeueImportVerificationScope(scope: ImportVerificationScope, repairScope?: ImportVerificationRepairScope | null): Promise<number>;

  getReplicaStatus: () => ReplicaStatus;
  /** Once it settles the app can open the account; a new device then still stores it. */
  applyAccountBootstrap(bootstrap: AccountBootstrap): Promise<void>;
  completeCatalogReconciliation(serverCatalogCursor?: number): Promise<ReplicaStatus>;
  applyCloudCatalogPages: (pages: CloudCatalogPage[], options?: { keepComplete?: boolean }) => Promise<void>;
  applyCloudProfile(profile: Profile): Promise<void>;
  applyDueForecast: (forecast: { contextKey: string; forecastByDay: Record<string, number> }) => Promise<void>;
  /** `reloadedNoteIds` end their wait in `ReplicaStatus.notesToReload`, also when the cloud no longer has them. */
  applyHydratedBodies: (bodies: { cards: Card[]; notes: Note[] }, state?: ResidentState, reloadedNoteIds?: readonly string[]) => Promise<void>;
  /** Takes over revisions the cloud confirmed; a pending later change (deletion, taken-back answer) keeps the local state. */
  persistMutationAcknowledgements(persistedRows?: Array<{ table: string; row: any; entity?: any; mutationId?: string }>): Promise<void>;
  getSyncConflictCardIds: () => ReadonlySet<string>;
  setSyncConflicts(conflicts?: ReadonlyArray<{ noteId: string | null; cardId: string | null }>): Promise<void>;
  readSyncMetadata(key: string): Promise<unknown>;
  writeSyncMetadata: (key: string, value: unknown) => Promise<void>;

  missingCardBodyIds: (cardIds: string[]) => Promise<string[]>;
  /** Every card this device cannot show without the cloud, the next due ones first. */
  listCardIdsWithoutBody: () => Promise<string[]>;
  /** Cards that may come up by then: all in learning or review, and of the new ones the given number per deck. */
  listUpcomingCardIds: (newCards: Array<[deckId: string, count: number]>, until: string) => Promise<string[]>;
  markCardBodiesResident: (cardIds: string[], state: ResidentState) => Promise<void>;
  touchCardBodies: (cardIds: string[], protectedUntil?: string | null) => Promise<void>;
  evictCachedCardBodies: (bytesToFree: number, protectedCardIds?: string[]) => Promise<{ freedBytes: number; evictedCount: number }>;
  getDeckBodyResidencySummary: (deckId: string) => Promise<{ total: number; cached: number; downloaded: number }>;
  saveOfflineDeck: (record: OfflineDeckRecord) => Promise<void>;
  getOfflineDeck: (deckId: string) => Promise<OfflineDeckRecord | null>;
  listOfflineDecks: () => Promise<OfflineDeckRecord[]>;
  removeOfflineDeck: (deckId: string) => Promise<void>;
  appendOfflineManifest: (deckId: string, cards: OfflineCardManifestEntry[], media: OfflineMediaManifestEntry[], options?: { reset?: boolean }) => Promise<void>;
  readOfflineManifest: (deckId: string) => Promise<{ cards: OfflineCardManifestEntry[]; media: OfflineMediaManifestEntry[] }>;
  clearOfflineManifest: (deckId: string) => Promise<void>;
}
