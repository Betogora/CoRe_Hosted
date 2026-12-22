import type { CardSearchContext } from "./cardSearchQuery.ts";
import type { Card, CardStudyState, Note, ReviewEvent, ReviewRating } from "./coreTypes.ts";
import { activeVariantRefusal, getActiveVariants, isCardReviewBlocked, noteTextIndex, tagSearchKeys, type NoteTextIndex } from "./coreModel.ts";
import { MANUAL_BURY_KIND, MANUAL_UNBURY_KIND } from "./siblingBurying.ts";
import type { CardTableSort } from "./libraryModel.ts";

export type AccountBaselineState = "uninitialized" | "nonempty" | "confirmed-empty";
export type BodyResidency = "catalog-only" | "cached" | "downloaded";
type OfflineDeckState = "none" | "downloading" | "available" | "outdated" | "error";

/** A loaded content with all its (non-deleted) cards, including siblings in other decks. */
export interface NoteGraph {
  note: Note;
  cards: Card[];
}

/** Text of one named field for `Feld:Text` searches; `name` is the `fieldSearchKey` of the field name. */
export interface NoteSearchField {
  name: string;
  text: string;
}

/** Catalog fields of one content from the cloud delta; its cards take them over. */
export interface NoteIndexEntry {
  noteId: string;
  revision: number;
  contentRevision: number;
  /** Start of the sort field, at most 240 characters. */
  preview: string;
  tagKeys: string[];
  contentKind: string;
  marked: boolean;
  noteTypeId: string | null;
  editedAt: string;
  searchText: string;
  searchFields: NoteSearchField[];
  deletedAt: string | null;
}

/**
 * Per-card list and delta entry. Entries from a cloud list page search their preview only; all others search the
 * text of their content.
 */
export interface CardCatalogEntry {
  id: string;
  deckId: string;
  noteId: string;
  frontPreview: string;
  normalizedSearchText: string;
  /** Field texts of the content; known once its body or its replicated search text is local. */
  searchFields?: NoteSearchField[];
  sortText: string;
  dueAt: string | null;
  scheduleState: string;
  maturityBand: string;
  reviewable: boolean;
  marked: boolean;
  ankiFlag: number;
  leeched: boolean;
  tagKeys: string[];
  hasActiveVariants: boolean;
  activeVariantCount: number;
  activeVariantId: string | null;
  /**
   * Learning history and values for `added:`, `edited:`, `rated:`, `introduced:`, `prop:` and the content form
   * (`is:cloze` …). Entries stored before these fields existed lack them until the catalog delta brings them.
   */
  createdAt?: string;
  editedAt?: string | null;
  contentKind?: string;
  intervalDays?: number;
  difficulty?: number;
  reps?: number;
  lapses?: number;
  /** Durability in days for `prop:s`; null until the card is answered again, absent in older entries. */
  durabilityDays?: number | null;
  /** Times of the first answer, the last answer per rating and the last manual reschedule; other manual events do not count. */
  firstReviewedAt?: string | null;
  lastAgainAt?: string | null;
  lastHardAt?: string | null;
  lastGoodAt?: string | null;
  lastEasyAt?: string | null;
  lastRescheduledAt?: string | null;
  noteTypeId?: string | null;
  hasOutdatedVariants?: boolean;
  /** Number of the prompt as in Anki's `card:N` (template, cloze or mask); null for an unknown prompt key. */
  promptOrdinal?: number | null;
  /** Last manual bury and unbury (`is:buried`: buried today when the bury is the later one). */
  lastBuriedAt?: string | null;
  lastUnburiedAt?: string | null;
  /** A refusal of any prompt version (`is:unrephrasable`); false without the note. */
  variantRefused?: boolean;
  bodyRevision: number;
  studyRevision: number;
  /** Revision of the content plus those of all variants; the body cache compares it. */
  dependencyRevision: number;
  /** Revisions behind `dependencyRevision` and `variantRefused`; absent in entries of a cloud list page. */
  noteRevision?: number;
  noteContentRevision?: number;
  variantRevision?: number;
  /** Content revision of a refusal that has a state; null without one. */
  variantRefusalRevision?: string | null;
  deletedAt: string | null;
}

/** Fields of a catalog entry that its content decides. */
export type CatalogNoteFields = Pick<CardCatalogEntry,
  "frontPreview" | "normalizedSearchText" | "searchFields" | "sortText" | "marked" | "tagKeys" | "editedAt" | "contentKind"
  | "noteTypeId" | "noteRevision" | "noteContentRevision">;

export function catalogNoteFields(note: NoteIndexEntry): CatalogNoteFields {
  return {
    frontPreview: note.preview,
    normalizedSearchText: note.searchText,
    searchFields: note.searchFields,
    sortText: note.preview.toLocaleLowerCase("de").slice(0, 128),
    marked: note.marked,
    tagKeys: note.tagKeys,
    editedAt: note.editedAt,
    contentKind: note.contentKind,
    noteTypeId: note.noteTypeId,
    noteRevision: note.revision,
    noteContentRevision: note.contentRevision,
  };
}

export function pickCatalogNoteFields(entry: CardCatalogEntry): CatalogNoteFields {
  const { frontPreview, normalizedSearchText, searchFields, sortText, marked, tagKeys, editedAt, contentKind, noteTypeId, noteRevision, noteContentRevision } = entry;
  return { frontPreview, normalizedSearchText, searchFields, sortText, marked, tagKeys, editedAt, contentKind, noteTypeId, noteRevision, noteContentRevision };
}

/** The entry with the fields of a content; its dependency revision and refusal follow them. */
export function catalogEntryWithNote(entry: CardCatalogEntry, note: CatalogNoteFields): CardCatalogEntry {
  return {
    ...entry,
    ...note,
    dependencyRevision: (note.noteRevision ?? 1) + (entry.variantRevision ?? 0),
    variantRefused: entry.variantRefusalRevision != null && entry.variantRefusalRevision === String(note.noteContentRevision),
  };
}

export interface CardStudySnapshot {
  cardId: string;
  deckId: string;
  noteId: string;
  status: Card["status"];
  study: Omit<CardStudyState, "extra" | "leechedAt">;
  studyRevision: number;
  activeVariantCount: number;
  createdAt: string;
  /** FSRS-7 fast memory trace from the study extras; the planning RPC carries it without the card body. */
  stabilityFast: number;
}

export interface DeckStudySummary {
  deckId: string;
  totalCount: number;
  newCount: number;
  learningCount: number;
  matureCount: number;
  suspendedCount: number;
  activeVariantCount: number;
  syncChangeId?: number;
  updatedAt: string | null;
}

export interface AccountStudyOverview {
  contextKey: string;
  dayKey: string;
  introducedTodayByDeck: Record<string, number>;
  reviewedTodayByDeck: Record<string, number>;
  availableNewByDeck: Record<string, number>;
  availableLearningByDeck: Record<string, number>;
  dueByDeck: Record<string, number>;
  forecastByDay: Record<string, number>;
  generatedAt: string;
}

export interface CardBodyResidencyRecord {
  id: string;
  deckId: string;
  state: BodyResidency;
  bodyRevision: number;
  studyRevision: number;
  dependencyRevision: number;
  lastAccessedAt: string;
  protectedUntil?: string | null;
}

export interface OfflineMediaManifestEntry {
  sha1: string;
  size: number;
  mimeType: string;
  originalName: string;
  storagePath: string;
  createdAt: string;
}

export interface OfflineCardManifestEntry {
  id: string;
  bodyRevision: number;
  studyRevision: number;
  dependencyRevision: number;
  bodyBytes: number;
  updatedAt: string;
}

export interface OfflineDeckRecord {
  id: string;
  deckId: string;
  state: OfflineDeckState;
  expectedCardCount: number;
  verifiedCardCount: number;
  expectedMediaCount: number;
  verifiedMediaCount: number;
  expectedBytes: number;
  downloadedBytes: number;
  manifestCursor: string;
  failureMessage: string | null;
  updatedAt: string;
}

export interface ReplicaStatus {
  accountBaselineState: AccountBaselineState;
  catalogCompleteness: "empty" | "partial" | "complete";
  catalogCursor: number;
  catalogServerCursor: number;
}

/** Sort key of a card without a due date; it comes last. */
export const NO_DUE_DATE = "9999-12-31T23:59:59.999Z";

export interface CatalogPageRequest {
  /** One deck, or null for the decks of `deckIds` as one list. */
  deckId: string | null;
  deckIds?: readonly string[];
  query?: string;
  searchContext?: CardSearchContext;
  sort?: CardTableSort;
  cursor?: { sortValue: string; id: string } | null;
  offset?: number;
  limit?: number;
  knownTotalCount?: number;
  signal?: AbortSignal;
}

export interface CatalogPage {
  items: CardCatalogEntry[];
  totalCount: number;
  hasMore: boolean;
  nextCursor: { sortValue: string; id: string } | null;
}

export interface AccountStatisticsSnapshot {
  cards: {
    total: number;
    new: number;
    learning: number;
    mature: number;
    suspended: number;
  };
  reviewsByDay: Record<string, {
    total: number;
    learning: number;
    relearning: number;
    young: number;
    mature: number;
    successful: number;
    timedCount: number;
    durationMs: number;
    durationLearningMs: number;
    durationRelearningMs: number;
    durationYoungMs: number;
    durationMatureMs: number;
  }>;
  heatmapByDay: Record<string, number>;
  addedCardsByDay: Record<string, number>;
  forecastByDay: Record<string, { learning: number; relearning: number; young: number; mature: number; total: number }>;
  overdue: number;
  dueTomorrow: number;
  dailyWorkload: number;
  status: { activeVariants: number; deletedItems: number };
  // Card counts by value floored to an integer: days for intervals and stability, percent for difficulty and retrievability.
  intervals: {
    histogram: Record<string, number>;
    averageDays: number;
    medianDays: number;
    percentile95Days: number;
  };
  fsrs: {
    difficulty: Record<string, number>;
    stability: Record<string, number>;
    retrievability: Record<string, number>;
  };
  retention: Array<{
    key: "selected" | "previous" | "all";
    youngRemembered: number;
    youngTotal: number;
    matureRemembered: number;
    matureTotal: number;
  }>;
  hourly: Array<{ hour: number; reviews: number; successful: number }>;
  ratings: Array<{ category: "learning" | "relearning" | "young" | "mature"; rating: "again" | "hard" | "good" | "easy"; count: number }>;
  deckReviews: Record<string, { reviews: number; successful: number; again: number; remembered: number; retentionTotal: number; intervalTotal: number; intervalCount: number; nextDueAt: string | null }>;
  generatedAt: string;
}

export function bodyResidencyForRevision(
  residency: CardBodyResidencyRecord | undefined,
  catalog: Pick<CardCatalogEntry, "bodyRevision" | "studyRevision" | "dependencyRevision">,
): BodyResidency {
  if (!residency) return "catalog-only";
  if (residency.bodyRevision !== catalog.bodyRevision
    || residency.studyRevision !== catalog.studyRevision
    || residency.dependencyRevision !== catalog.dependencyRevision) {
    return "catalog-only";
  }
  return residency.state;
}

/** Local catalog entry with the same revisions as the cloud projection (`private.refresh_card_catalog`). */
/** The answer history a catalog entry keeps; the card body has no complete history, the cloud derives it from all answers. */
export type CatalogReviewHistory = Pick<CardCatalogEntry, "firstReviewedAt" | "lastAgainAt" | "lastHardAt" | "lastGoodAt" | "lastEasyAt" | "lastRescheduledAt" | "lastBuriedAt" | "lastUnburiedAt">;

/** `card:N` of a prompt key, the same mapping as `list_account_card_catalog`. */
export function promptOrdinal(promptKey: string): number | null {
  if (promptKey === "forward" || promptKey === "choice") return 1;
  if (promptKey === "reverse") return 2;
  const anki = /^anki-(\d{1,6})$/.exec(promptKey);
  if (anki) return Number(anki[1]) + 1;
  const numbered = /^(?:cloze|io):(\d{1,6})$/.exec(promptKey);
  return numbered ? Number(numbered[1]) : null;
}

export const MANUAL_RESCHEDULE_KIND = "manual_reschedule";

const LAST_RATED_FIELD: Record<ReviewRating, keyof CatalogReviewHistory> = {
  again: "lastAgainAt",
  hard: "lastHardAt",
  good: "lastGoodAt",
  easy: "lastEasyAt",
};

export function catalogReviewHistory(entry: CatalogReviewHistory | null | undefined): CatalogReviewHistory {
  return {
    firstReviewedAt: entry?.firstReviewedAt ?? null,
    lastAgainAt: entry?.lastAgainAt ?? null,
    lastHardAt: entry?.lastHardAt ?? null,
    lastGoodAt: entry?.lastGoodAt ?? null,
    lastEasyAt: entry?.lastEasyAt ?? null,
    lastRescheduledAt: entry?.lastRescheduledAt ?? null,
    lastBuriedAt: entry?.lastBuriedAt ?? null,
    lastUnburiedAt: entry?.lastUnburiedAt ?? null,
  };
}

/** History after more study events, in any order; of the manual events only reschedules and (un)burying count. */
export function withStudyEvents(history: CatalogReviewHistory | null | undefined, events: Iterable<Pick<ReviewEvent, "rating" | "answeredAt" | "flags">>): CatalogReviewHistory {
  const next = catalogReviewHistory(history);
  const later = (field: keyof CatalogReviewHistory, at: string) => {
    if (!next[field] || Date.parse(at) > Date.parse(next[field]!)) next[field] = at;
  };
  for (const event of events) {
    if (event.rating === "manual") {
      const kind = event.flags?.kind;
      if (kind === MANUAL_RESCHEDULE_KIND) later("lastRescheduledAt", event.answeredAt);
      else if (kind === MANUAL_BURY_KIND) later("lastBuriedAt", event.answeredAt);
      else if (kind === MANUAL_UNBURY_KIND) later("lastUnburiedAt", event.answeredAt);
      continue;
    }
    if (!next.firstReviewedAt || Date.parse(event.answeredAt) < Date.parse(next.firstReviewedAt)) next.firstReviewedAt = event.answeredAt;
    later(LAST_RATED_FIELD[event.rating], event.answeredAt);
  }
  return next;
}

/** The fields a card's catalog entry takes from its content. */
export function catalogFieldsOfNote(note: Note, text: NoteTextIndex = noteTextIndex(note.content)): CatalogNoteFields {
  const preview = text.sortText;
  return {
    frontPreview: preview.slice(0, 240),
    normalizedSearchText: text.searchText,
    searchFields: text.searchFields,
    sortText: preview.toLocaleLowerCase("de").slice(0, 128),
    marked: note.marked,
    tagKeys: tagSearchKeys(note.content.tags),
    editedAt: note.updatedAt,
    contentKind: note.content.interaction.kind,
    noteTypeId: note.noteTypeSourceId,
    noteRevision: note.revision,
    noteContentRevision: note.contentRevision,
  };
}

export function catalogEntryFromCard(
  card: Card,
  note: Note | null,
  history?: CatalogReviewHistory | null,
  text?: NoteTextIndex,
): CardCatalogEntry {
  const activeVariants = getActiveVariants(card)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id));
  const noteFields: CatalogNoteFields = note
    ? catalogFieldsOfNote(note, text)
    : { frontPreview: "", normalizedSearchText: "", sortText: "", marked: false, tagKeys: [], noteRevision: 1 };
  const variantRevision = card.variants.reduce((total, variant) => total + variant.revision, 0);
  return {
    id: card.id,
    deckId: card.deckId,
    noteId: card.noteId,
    ...noteFields,
    dueAt: card.study.dueAt,
    scheduleState: card.study.state,
    maturityBand: card.study.extra.maturityBand,
    reviewable: !isCardReviewBlocked(card),
    ankiFlag: card.ankiFlag,
    leeched: card.study.leechedAt !== null,
    hasActiveVariants: activeVariants.length > 0,
    activeVariantCount: activeVariants.length,
    activeVariantId: activeVariants[0]?.id ?? null,
    createdAt: card.createdAt,
    hasOutdatedVariants: card.variants.some((variant) => !variant.deletedAt && variant.meta.outdated === true),
    promptOrdinal: promptOrdinal(card.promptKey),
    variantRefused: Boolean(note && activeVariantRefusal(note, card)),
    variantRevision,
    variantRefusalRevision: card.variantRefusal?.state ? String(card.variantRefusal.contentRevision) : null,
    intervalDays: card.study.intervalDays,
    difficulty: card.study.difficulty,
    reps: card.study.reps,
    lapses: card.study.lapses,
    durabilityDays: card.study.extra.durabilityDays,
    ...catalogReviewHistory(history),
    bodyRevision: card.revision,
    studyRevision: card.studyRevision,
    dependencyRevision: (noteFields.noteRevision ?? 1) + variantRevision,
    deletedAt: card.deletedAt,
  };
}
