import * as v from "valibot";
import { cardStudyFromReviewState, createCardVariant, createCoreDeck, createReviewState, normalizeTags, parseNoteContent, tagSearchKeys } from "./coreModel.ts";
import type { Card, CardStudyState, CardVariant, CardVariantRefusal, Deck, MediaFileReference, Note, ReviewEvent } from "./coreTypes.ts";
import type { NoteSource, NoteTypeSource } from "./apkgNoteTranslation.ts";
import type { TagDirectoryEntry } from "./tagDirectory.ts";
import { createMainThreadBudget } from "./mainThreadBudget.ts";
import {
  promptOrdinal,
  type AccountStatisticsSnapshot,
  type AccountStudyOverview,
  type CardCatalogEntry,
  type DeckStudySummary,
  type NoteIndexEntry,
  type OfflineCardManifestEntry,
  type OfflineMediaManifestEntry,
} from "./workspaceReplica.ts";

export type AccountTable = "decks" | "note_type_sources" | "notes" | "note_sources" | "cards" | "card_variants" | "review_events";
type AccountRow = Record<string, unknown>;

interface StoredNoteTypeSource {
  id: string;
  ankiNotetypeId: string;
  name: string;
  definition: Record<string, unknown>;
  revision: number;
  updatedAt: string;
  deletedAt: string | null;
}

interface StoredNoteSource {
  id: string;
  noteTypeSourceId: string;
  fields: string[];
  revision: number;
  updatedAt: string;
  deletedAt: string | null;
}

const jsonObjectSchema = v.pipe(v.unknown(), v.check((value) => value !== null && typeof value === "object" && !Array.isArray(value)), v.record(v.string(), v.unknown()));
const nonNegativeIntegerSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(0));
const cardStudyColumnsSchema = {
  status: v.picklist(["active", "suspended"]),
  state: v.picklist(["new", "learning", "review", "relearning"]),
  due_at: v.string(),
  stability: v.pipe(v.number(), v.minValue(0)),
  difficulty: v.pipe(v.number(), v.minValue(0)),
  reps: nonNegativeIntegerSchema,
  lapses: nonNegativeIntegerSchema,
  interval_days: v.pipe(v.number(), v.minValue(0)),
  learning_step_index: nonNegativeIntegerSchema,
  last_reviewed_at: v.nullable(v.string()),
  last_rating: v.nullable(v.picklist(["again", "hard", "good", "easy"])),
  study_revision: nonNegativeIntegerSchema,
};
const positiveIntegerSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const cardVariantRefusalSchema = v.object({
  state: v.nullable(v.picklist(["not_rephrasable", "failing"])),
  failures: nonNegativeIntegerSchema,
  promptVersion: v.string(),
  contentRevision: positiveIntegerSchema,
  updatedAt: v.string(),
});
const sha1Schema = v.pipe(v.string(), v.regex(/^[a-f0-9]{40}$/));
const syncRowSchema = {
  id: v.string(),
  user_id: v.string(),
  created_at: v.string(),
  updated_at: v.string(),
  revision: positiveIntegerSchema,
  deleted_at: v.nullable(v.string()),
  updated_by_device_id: v.nullable(v.string()),
};
const reviewSnapshotColumnSchemas = {
  state: v.picklist(["new", "learning", "review", "relearning"]),
  due_at: v.string(),
  interval_days: v.number(),
  interval_minutes: v.number(),
  stability: v.number(),
  difficulty: v.number(),
  reps: v.number(),
  lapses: v.number(),
  learning_step: v.number(),
  last_reviewed_at: v.string(),
};
/** Field of `ReviewEvent.schedulerBefore/After.card` per column suffix of `review_events.before_*`/`after_*`. */
export const REVIEW_SNAPSHOT_FIELDS: Record<keyof typeof reviewSnapshotColumnSchemas, string> = {
  state: "state",
  due_at: "dueAt",
  interval_days: "intervalDays",
  interval_minutes: "intervalMinutes",
  stability: "stability",
  difficulty: "difficulty",
  reps: "reps",
  lapses: "lapses",
  learning_step: "learningStepIndex",
  last_reviewed_at: "lastReviewedAt",
};

function reviewSnapshotColumnsSchema(prefix: "before" | "after") {
  return Object.fromEntries(Object.entries(reviewSnapshotColumnSchemas).map(([column, schema]) => [`${prefix}_${column}`, v.nullable(schema)]));
}

const accountRowSchemas = {
  decks: v.looseObject({
    ...syncRowSchema,
    parent_deck_id: v.nullable(v.string()),
    name: v.string(),
    description: v.string(),
    source: v.picklist(["manual", "anki-apkg"]),
    anki_deck_id: v.nullable(v.string()),
    hierarchy_path: v.array(v.string()),
    deck_settings: jsonObjectSchema,
    sync_change_id: positiveIntegerSchema,
  }),
  note_type_sources: v.looseObject({
    ...syncRowSchema,
    anki_notetype_id: v.string(),
    name: v.string(),
    definition: jsonObjectSchema,
  }),
  notes: v.looseObject({
    ...syncRowSchema,
    content: jsonObjectSchema,
    media: v.record(v.string(), sha1Schema),
    source: v.picklist(["manual", "anki-apkg"]),
    anki_guid: v.nullable(v.string()),
    note_type_source_id: v.nullable(v.string()),
    translator_id: v.nullable(v.string()),
    translator_version: v.nullable(positiveIntegerSchema),
    marked: v.boolean(),
    content_revision: positiveIntegerSchema,
    imported_content_revision: v.nullable(positiveIntegerSchema),
    imported_tags: v.nullable(v.array(v.string())),
    imported_anki_modified_at: v.optional(v.nullable(v.string())),
  }),
  note_sources: v.looseObject({
    ...syncRowSchema,
    note_type_source_id: v.string(),
    fields: v.array(v.string()),
  }),
  cards: v.looseObject({
    ...syncRowSchema,
    note_id: v.string(),
    deck_id: v.string(),
    prompt_key: v.string(),
    anki_card_id: v.nullable(v.string()),
    ...cardStudyColumnsSchema,
    anki_flag: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(7)),
    leeched_at: v.nullable(v.string()),
    stability_fast: v.pipe(v.number(), v.minValue(0)),
    desired_retention: v.number(),
    maturity_band: v.picklist(["new", "learning", "young", "mature"]),
    durability_days: v.nullable(v.number()),
    interval_minutes: v.nullable(nonNegativeIntegerSchema),
    learning_success_count: nonNegativeIntegerSchema,
    first_learning_at: v.nullable(v.string()),
    last_learning_step_at: v.nullable(v.string()),
    graduated_at: v.nullable(v.string()),
    is_graduated: v.boolean(),
    learning_day_key: v.nullable(v.string()),
    variant_stage: nonNegativeIntegerSchema,
    source_scheduler: v.optional(v.unknown()),
    variant_refusal: v.optional(v.nullable(cardVariantRefusalSchema)),
  }),
  card_variants: v.looseObject({
    ...syncRowSchema,
    card_id: v.string(),
    performance: jsonObjectSchema,
    feedback: v.array(v.unknown()),
    meta: jsonObjectSchema,
  }),
  review_events: v.looseObject({
    id: v.string(),
    user_id: v.string(),
    card_id: v.string(),
    deck_id: v.string(),
    variant_id: v.nullable(v.string()),
    rating: v.picklist(["again", "hard", "good", "easy", "manual"]),
    answered_at: v.string(),
    response_time_ms: v.nullable(nonNegativeIntegerSchema),
    ...reviewSnapshotColumnsSchema("before"),
    ...reviewSnapshotColumnsSchema("after"),
    flags: jsonObjectSchema,
    created_at: v.string(),
    created_by_device_id: v.nullable(v.string()),
  }),
} satisfies Record<AccountTable, v.GenericSchema>;

const profileRowSchema = v.looseObject({
  id: v.string(),
  scheduler_preferences: v.optional(jsonObjectSchema),
  ui_preferences: v.optional(jsonObjectSchema),
});
const mediaFileRowSchema = v.looseObject({
  sha1: sha1Schema,
  size: nonNegativeIntegerSchema,
  mime_type: v.string(),
  original_name: v.pipe(v.string(), v.minLength(1)),
  storage_path: v.pipe(v.string(), v.minLength(1)),
  created_at: v.string(),
});
const cardCatalogRowSchema = v.looseObject({
  id: v.string(),
  deck_id: v.string(),
  note_id: v.string(),
  front_preview: v.string(),
  sort_text: v.string(),
  due_at: v.nullable(v.string()),
  schedule_state: v.string(),
  maturity_band: v.string(),
  reviewable: v.boolean(),
  marked: v.boolean(),
  anki_flag: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(7)),
  leeched: v.boolean(),
  tags: v.array(v.string()),
  has_active_variants: v.boolean(),
  active_variant_count: nonNegativeIntegerSchema,
  active_variant_id: v.nullable(v.string()),
  body_revision: positiveIntegerSchema,
  study_revision: nonNegativeIntegerSchema,
  dependency_revision: positiveIntegerSchema,
  deleted_at: v.nullable(v.string()),
  created_at: v.string(),
  edited_at: v.nullable(v.string()),
  content_kind: v.string(),
  interval_days: v.number(),
  difficulty: v.number(),
  reps: nonNegativeIntegerSchema,
  lapses: nonNegativeIntegerSchema,
  durability_days: v.nullable(v.number()),
  first_reviewed_at: v.nullable(v.string()),
  last_again_at: v.nullable(v.string()),
  last_hard_at: v.nullable(v.string()),
  last_good_at: v.nullable(v.string()),
  last_easy_at: v.nullable(v.string()),
  last_rescheduled_at: v.nullable(v.string()),
  note_type_id: v.nullable(v.string()),
  has_outdated_variants: v.boolean(),
  prompt_ordinal: v.nullable(v.number()),
  last_buried_at: v.nullable(v.string()),
  last_unburied_at: v.nullable(v.string()),
  variant_refused: v.boolean(),
  note_revision: positiveIntegerSchema,
  note_content_revision: positiveIntegerSchema,
  variant_revision: nonNegativeIntegerSchema,
  variant_refusal_revision: v.nullable(v.string()),
});
const catalogCardRowSchema = v.object({
  id: v.string(),
  deck_id: v.string(),
  note_id: v.string(),
  prompt_key: v.string(),
  status: v.string(),
  state: v.string(),
  maturity_band: v.string(),
  due_at: v.nullable(v.string()),
  anki_flag: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(7)),
  leeched: v.boolean(),
  interval_days: v.number(),
  difficulty: v.number(),
  reps: nonNegativeIntegerSchema,
  lapses: nonNegativeIntegerSchema,
  durability_days: v.nullable(v.number()),
  active_variant_count: nonNegativeIntegerSchema,
  active_variant_id: v.nullable(v.string()),
  variant_revision: nonNegativeIntegerSchema,
  has_outdated_variants: v.boolean(),
  variant_refusal_revision: v.nullable(v.string()),
  revision: positiveIntegerSchema,
  study_revision: nonNegativeIntegerSchema,
  first_reviewed_at: v.nullable(v.string()),
  last_again_at: v.nullable(v.string()),
  last_hard_at: v.nullable(v.string()),
  last_good_at: v.nullable(v.string()),
  last_easy_at: v.nullable(v.string()),
  last_rescheduled_at: v.nullable(v.string()),
  last_buried_at: v.nullable(v.string()),
  last_unburied_at: v.nullable(v.string()),
  created_at: v.string(),
  deleted_at: v.nullable(v.string()),
});
const noteIndexRowSchema = v.object({
  id: v.string(),
  revision: positiveIntegerSchema,
  content_revision: positiveIntegerSchema,
  preview: v.string(),
  tags: v.array(v.string()),
  content_kind: v.string(),
  marked: v.boolean(),
  note_type_source_id: v.nullable(v.string()),
  search_text: v.string(),
  search_fields: v.array(v.union([v.object({ n: v.string(), t: v.string() }), v.object({ n: v.string(), s: nonNegativeIntegerSchema, l: positiveIntegerSchema })])),
  updated_at: v.string(),
  deleted_at: v.nullable(v.string()),
});
const cardStudyStateRowSchema = v.object({
  card_id: v.string(),
  deck_id: v.string(),
  note_id: v.string(),
  ...cardStudyColumnsSchema,
  active_variant_count: nonNegativeIntegerSchema,
  created_at: v.string(),
  stability_fast: v.pipe(v.number(), v.minValue(0)),
});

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

const deckStudySummarySchema = v.looseObject({
  deckId: v.string(),
  totalCount: nonNegativeIntegerSchema,
  newCount: nonNegativeIntegerSchema,
  learningCount: nonNegativeIntegerSchema,
  matureCount: nonNegativeIntegerSchema,
  suspendedCount: nonNegativeIntegerSchema,
  activeVariantCount: nonNegativeIntegerSchema,
  updatedAt: v.nullable(v.string()),
});
const deckStudySummaryRowSchema = v.looseObject({
  deck_id: v.string(),
  total_count: nonNegativeIntegerSchema,
  new_count: nonNegativeIntegerSchema,
  learning_count: nonNegativeIntegerSchema,
  mature_count: nonNegativeIntegerSchema,
  suspended_count: nonNegativeIntegerSchema,
  active_variant_count: nonNegativeIntegerSchema,
  sync_change_id: positiveIntegerSchema,
  updated_at: v.string(),
});
const accountStudyOverviewSchema = v.object({
  contextKey: v.string(),
  dayKey: v.string(),
  introducedTodayByDeck: v.record(v.string(), nonNegativeIntegerSchema),
  reviewedTodayByDeck: v.record(v.string(), nonNegativeIntegerSchema),
  availableNewByDeck: v.record(v.string(), nonNegativeIntegerSchema),
  availableLearningByDeck: v.record(v.string(), nonNegativeIntegerSchema),
  dueByDeck: v.record(v.string(), nonNegativeIntegerSchema),
  forecastByDay: v.record(v.string(), nonNegativeIntegerSchema),
  generatedAt: v.string(),
});
const dueForecastSchema = v.object({
  contextKey: v.string(),
  forecastByDay: v.record(v.string(), nonNegativeIntegerSchema),
  generatedAt: v.string(),
});
const offlineCardManifestSchema = v.object({
  id: v.string(),
  bodyRevision: positiveIntegerSchema,
  studyRevision: nonNegativeIntegerSchema,
  dependencyRevision: positiveIntegerSchema,
  bodyBytes: nonNegativeIntegerSchema,
  updatedAt: v.string(),
});
const offlineMediaManifestSchema = v.object({
  sha1: sha1Schema,
  size: nonNegativeIntegerSchema,
  mimeType: v.string(),
  originalName: v.string(),
  storagePath: v.string(),
  createdAt: v.string(),
});

function parseValue<T>(schema: v.GenericSchema<unknown, T>, input: unknown, message: string): T {
  const result = v.safeParse(schema, input);
  if (!result.success) throw new Error(message);
  return result.output;
}

function parseRows<T>(schema: v.GenericSchema<unknown, T>, input: unknown, message: string): T[] {
  return parseValue(v.array(schema), input, message);
}

export function requireJsonRecord(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(message);
  return value as Record<string, unknown>;
}

export function validateAccountRows(table: AccountTable, input: unknown): AccountRow[] {
  return parseRows(accountRowSchemas[table] as v.GenericSchema<unknown, AccountRow>, input, `Cloud-Daten für ${table} hatten ein ungültiges Format.`);
}

// Postgres returns `+00:00` offsets, local writes `toISOString()`; one instant must keep one spelling in the model.
function isoTimestamp(value: unknown): string {
  return new Date(String(value)).toISOString();
}

function nullableIsoTimestamp(value: unknown): string | null {
  return value == null ? null : isoTimestamp(value);
}

function syncMetadata(row: AccountRow) {
  return {
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    revision: Number(row.revision),
    deletedAt: (row.deleted_at as string | null) ?? null,
    updatedByDeviceId: (row.updated_by_device_id as string | null) ?? null,
  };
}

export function deckFromRow(row: AccountRow): Deck {
  return createCoreDeck({
    id: String(row.id),
    ownerId: String(row.user_id),
    parentDeckId: (row.parent_deck_id as string | null) ?? null,
    name: String(row.name),
    description: String(row.description ?? ""),
    source: row.source as Deck["source"],
    ankiDeckId: (row.anki_deck_id as string | null) ?? null,
    hierarchyPath: row.hierarchy_path as string[],
    deckSettings: row.deck_settings as Record<string, never>,
    ...syncMetadata(row),
  });
}

export function noteFromRow(row: AccountRow): Note {
  const parsed = parseNoteContent(row.content);
  if (!parsed.ok) throw new Error(`Inhalt ${String(row.id)} aus der Cloud ist ungültig: ${parsed.errors[0]}`);
  return {
    id: String(row.id),
    userId: String(row.user_id),
    content: parsed.value,
    media: row.media as Record<string, string>,
    source: row.source as Note["source"],
    ankiGuid: (row.anki_guid as string | null) ?? null,
    noteTypeSourceId: (row.note_type_source_id as string | null) ?? null,
    translator: row.translator_id ? { id: String(row.translator_id), version: Number(row.translator_version) } : null,
    marked: row.marked === true,
    contentRevision: Number(row.content_revision),
    importedContentRevision: row.imported_content_revision == null ? null : Number(row.imported_content_revision),
    importedTags: Array.isArray(row.imported_tags) ? normalizeTags(row.imported_tags) : null,
    importedAnkiModifiedAt: typeof row.imported_anki_modified_at === "string" && !Number.isNaN(Date.parse(row.imported_anki_modified_at)) ? new Date(row.imported_anki_modified_at).toISOString() : null,
    ...syncMetadata(row),
  };
}

export function cardFromRow(row: AccountRow, variants: CardVariant[] = []): Card {
  const study = cardStudyFromReviewState(createReviewState({
    state: row.state,
    dueAt: isoTimestamp(row.due_at),
    stability: row.stability,
    difficulty: row.difficulty,
    reps: row.reps,
    lapses: row.lapses,
    intervalDays: row.interval_days,
    learningStepIndex: row.learning_step_index,
    lastReviewedAt: nullableIsoTimestamp(row.last_reviewed_at),
    lastRating: row.last_rating,
    leechedAt: nullableIsoTimestamp(row.leeched_at),
    stabilityFast: row.stability_fast,
    desiredRetention: row.desired_retention,
    maturityBand: row.maturity_band,
    durabilityDays: row.durability_days,
    intervalMinutes: row.interval_minutes,
    learningSuccessCount: row.learning_success_count,
    firstLearningAt: nullableIsoTimestamp(row.first_learning_at),
    lastLearningStepAt: nullableIsoTimestamp(row.last_learning_step_at),
    graduatedAt: nullableIsoTimestamp(row.graduated_at),
    isGraduated: row.is_graduated,
    learningDayKey: row.learning_day_key,
    variantStage: row.variant_stage,
    sourceSchedulerData: row.source_scheduler ?? null,
  }));
  return {
    id: String(row.id),
    noteId: String(row.note_id),
    deckId: String(row.deck_id),
    promptKey: String(row.prompt_key),
    ankiCardId: (row.anki_card_id as string | null) ?? null,
    status: row.status as Card["status"],
    ankiFlag: Number(row.anki_flag),
    study,
    studyRevision: Number(row.study_revision),
    variants,
    ...(row.variant_refusal ? { variantRefusal: row.variant_refusal as CardVariantRefusal } : {}),
    ...syncMetadata(row),
  };
}

export function reviewEventFromRow(row: AccountRow): ReviewEvent {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    deckId: String(row.deck_id),
    cardId: String(row.card_id),
    variantId: (row.variant_id as string | null) ?? null,
    rating: row.rating as ReviewEvent["rating"],
    answeredAt: String(row.answered_at),
    responseTimeMs: (row.response_time_ms as number | null) ?? null,
    schedulerBefore: reviewSnapshotFromRow(row, "before"),
    schedulerAfter: reviewSnapshotFromRow(row, "after"),
    flags: row.flags as Record<string, unknown>,
    createdAt: String(row.created_at),
  };
}

function reviewSnapshotFromRow(row: AccountRow, prefix: "before" | "after") {
  const card = Object.fromEntries(Object.entries(REVIEW_SNAPSHOT_FIELDS).flatMap(([column, field]) => {
    const value = row[`${prefix}_${column}`];
    if (value == null) return [];
    return [[field, column.endsWith("_at") ? isoTimestamp(value) : value]];
  }));
  return Object.keys(card).length ? { card } : null;
}

const accountTagRowSchema = v.object({ tag: v.string(), note_count: nonNegativeIntegerSchema, imported_count: nonNegativeIntegerSchema });
const similarNoteRowSchema = v.object({ note_id: v.string(), card_id: v.string(), deck_id: v.string(), preview: v.string(), similarity: v.number() });

export interface SimilarNote {
  noteId: string;
  cardId: string;
  deckId: string;
  preview: string;
  similarity: number;
}

export function validateAccountTagRows(input: unknown): TagDirectoryEntry[] {
  return parseRows(accountTagRowSchema, input, "Das Tag-Verzeichnis hatte ein ungültiges Format.")
    .map((row) => ({ tag: row.tag, noteCount: row.note_count, importedCount: row.imported_count }));
}

export function validateSimilarNoteRows(input: unknown): SimilarNote[] {
  return parseRows(similarNoteRowSchema, input, "Ähnliche Inhalte hatten ein ungültiges Format.")
    .map((row) => ({ noteId: row.note_id, cardId: row.card_id, deckId: row.deck_id, preview: row.preview, similarity: row.similarity }));
}

export function variantFromRow(row: AccountRow): CardVariant {
  return {
    ...createCardVariant({
      id: String(row.id),
      cardId: String(row.card_id),
      front: String(row.front ?? ""),
      back: String(row.back ?? ""),
      variantLevel: Number(row.variant_level ?? 2),
      isActive: row.is_active !== false,
      qualityStatus: row.quality_status as CardVariant["qualityStatus"],
      performance: row.performance as Record<string, never>,
      feedback: row.feedback as CardVariant["feedback"],
      meta: row.meta as Record<string, unknown>,
      ...syncMetadata(row),
    }),
    contentHash: String(row.content_hash ?? ""),
  };
}

export function noteTypeSourceFromRow(row: AccountRow): StoredNoteTypeSource {
  return {
    id: String(row.id),
    ankiNotetypeId: String(row.anki_notetype_id),
    name: String(row.name),
    definition: row.definition as Record<string, unknown>,
    revision: Number(row.revision),
    updatedAt: String(row.updated_at),
    deletedAt: (row.deleted_at as string | null) ?? null,
  };
}

const noteTypeDefinitionSchema = v.object({
  translator: v.object({ id: v.string(), version: positiveIntegerSchema }),
  kind: v.number(),
  originalStockKind: v.number(),
  css: v.string(),
  fields: v.array(v.object({ name: v.string(), ordinal: nonNegativeIntegerSchema, tag: v.optional(v.nullable(v.number())) })),
  templates: v.array(v.object({ name: v.string(), ordinal: nonNegativeIntegerSchema, front: v.string(), back: v.string(), targetDeckId: v.nullable(v.string()) })),
  config: v.unknown(),
});

/** Null when the cloud definition does not have the expected shape. */
export function noteTypeSourceForTranslation(source: StoredNoteTypeSource): NoteTypeSource | null {
  const parsed = v.safeParse(noteTypeDefinitionSchema, source.definition);
  return parsed.success ? { id: source.id, ankiNotetypeId: source.ankiNotetypeId, name: source.name, ...parsed.output } : null;
}

export type ReplicatedNoteTypeSource = NoteTypeSource & { revision: number; updatedAt: string; deletedAt: string | null };

export function replicatedNoteTypeSourceFromRow(row: AccountRow): ReplicatedNoteTypeSource | null {
  const stored = noteTypeSourceFromRow(row);
  const source = noteTypeSourceForTranslation(stored);
  return source && { ...source, revision: stored.revision, updatedAt: stored.updatedAt, deletedAt: stored.deletedAt };
}

export function noteSourceForTranslation(source: StoredNoteSource): NoteSource | null {
  return Array.isArray(source.fields) && source.fields.every((field) => typeof field === "string")
    ? { noteId: source.id, noteTypeSourceId: source.noteTypeSourceId, fields: source.fields }
    : null;
}

export function noteSourceFromRow(row: AccountRow): StoredNoteSource {
  return {
    id: String(row.id),
    noteTypeSourceId: String(row.note_type_source_id),
    fields: row.fields as string[],
    revision: Number(row.revision),
    updatedAt: String(row.updated_at),
    deletedAt: (row.deleted_at as string | null) ?? null,
  };
}

/**
 * The fields of a written row the local replica takes over as confirmation; the rest of the row passes along
 * unchanged. Import sources answer with exactly these columns.
 */
const revisionAcknowledgementSchema = v.looseObject({
  id: v.string(),
  revision: positiveIntegerSchema,
  updated_at: v.string(),
  deleted_at: v.nullable(v.string()),
  updated_by_device_id: v.nullable(v.string()),
});

export function validateRevisionAcknowledgements(input: unknown): AccountRow[] {
  return parseRows(revisionAcknowledgementSchema, input, "Die Cloud-Bestätigung einer Änderung hatte ein ungültiges Format.");
}

const conflictRevisionSchema = v.nullable(v.pipe(v.number(), v.safeInteger()));
/** The compared rows are JSON objects as `markConflictForUser` writes them; any other JSON value counts as no row. */
const conflictValueSchema = v.pipe(v.unknown(), v.transform((value): AccountRow => (
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as AccountRow : {}
)));
const syncConflictRowSchema = v.looseObject({
  id: v.string(),
  user_id: v.string(),
  entity_table: v.string(),
  entity_id: v.string(),
  base_revision: conflictRevisionSchema,
  local_revision: conflictRevisionSchema,
  remote_revision: conflictRevisionSchema,
  local_value: conflictValueSchema,
  remote_value: conflictValueSchema,
  status: v.picklist(["open", "resolved", "ignored"]),
  resolution: v.unknown(),
  updated_by_device_id: v.nullable(v.string()),
  created_at: v.string(),
  resolved_at: v.nullable(v.string()),
});
export type SyncConflictRow = v.InferOutput<typeof syncConflictRowSchema>;

export function validateSyncConflictRows(input: unknown): SyncConflictRow[] {
  return parseRows(syncConflictRowSchema, input, "Synchronisierungskonflikte aus der Cloud hatten ein ungültiges Format.");
}

export function validateProfileRows(input: unknown) {
  return parseRows(profileRowSchema, input, "Cloud-Profildaten hatten ein ungültiges Format.");
}

export function validateMediaFileRows(input: unknown): MediaFileReference[] {
  return parseRows(mediaFileRowSchema, input, "Cloud-Mediendaten hatten ein ungültiges Format.").map((row) => ({
    sha1: row.sha1,
    size: row.size,
    mimeType: row.mime_type,
    originalName: row.original_name,
    storagePath: row.storage_path,
    createdAt: row.created_at,
  }));
}

const learningDocumentRowSchema = v.looseObject({
  id: v.pipe(v.string(), v.minLength(1)),
  deck_id: v.pipe(v.string(), v.minLength(1)),
  document: jsonObjectSchema,
  revision: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
  deleted_at: v.nullable(v.string()),
});
export interface LearningDocumentRow { id: string; deckId: string; document: Record<string, unknown>; revision: number; deleted: boolean }

export function validateLearningDocumentRows(input: unknown): LearningDocumentRow[] {
  return parseRows(learningDocumentRowSchema, input, "Cloud-Lerndokumente hatten ein ungültiges Format.")
    .map((row) => ({ id: row.id, deckId: row.deck_id, document: row.document, revision: row.revision, deleted: row.deleted_at !== null }));
}

/** Cloud catalog rows carry no full text; their search text is the preview. */
export function validateCardCatalogRows(input: unknown): CardCatalogEntry[] {
  return parseRows(cardCatalogRowSchema, input, "Cloud-Kartenkatalog hatte ein ungültiges Format.").map((row) => ({
    id: row.id,
    deckId: row.deck_id,
    noteId: row.note_id,
    frontPreview: row.front_preview,
    normalizedSearchText: row.front_preview.toLocaleLowerCase("de"),
    sortText: row.sort_text,
    dueAt: row.due_at,
    scheduleState: row.schedule_state,
    maturityBand: row.maturity_band,
    reviewable: row.reviewable,
    marked: row.marked,
    ankiFlag: row.anki_flag,
    leeched: row.leeched,
    tagKeys: tagSearchKeys(row.tags),
    hasActiveVariants: row.has_active_variants,
    activeVariantCount: row.active_variant_count,
    activeVariantId: row.active_variant_id,
    createdAt: row.created_at,
    editedAt: row.edited_at,
    contentKind: row.content_kind,
    intervalDays: row.interval_days,
    difficulty: row.difficulty,
    reps: row.reps,
    lapses: row.lapses,
    durabilityDays: row.durability_days,
    firstReviewedAt: row.first_reviewed_at,
    lastAgainAt: row.last_again_at,
    lastHardAt: row.last_hard_at,
    lastGoodAt: row.last_good_at,
    lastEasyAt: row.last_easy_at,
    lastRescheduledAt: row.last_rescheduled_at,
    noteTypeId: row.note_type_id,
    hasOutdatedVariants: row.has_outdated_variants,
    promptOrdinal: row.prompt_ordinal,
    lastBuriedAt: row.last_buried_at,
    lastUnburiedAt: row.last_unburied_at,
    variantRefused: row.variant_refused,
    bodyRevision: row.body_revision,
    studyRevision: row.study_revision,
    dependencyRevision: row.dependency_revision,
    noteRevision: row.note_revision,
    noteContentRevision: row.note_content_revision,
    variantRevision: row.variant_revision,
    variantRefusalRevision: row.variant_refusal_revision,
    deletedAt: row.deleted_at,
  }));
}

/** Delta rows of cards; the fields of their content stay empty until the content is joined in. */
export function validateCatalogCardRows(input: unknown): CardCatalogEntry[] {
  return parseRows(catalogCardRowSchema, input, "Cloud-Karten des Katalogs hatten ein ungültiges Format.").map((row) => ({
    id: row.id,
    deckId: row.deck_id,
    noteId: row.note_id,
    frontPreview: "",
    normalizedSearchText: "",
    sortText: "",
    dueAt: row.due_at,
    scheduleState: row.state,
    maturityBand: row.maturity_band,
    reviewable: row.deleted_at === null && row.status === "active",
    marked: false,
    ankiFlag: row.anki_flag,
    leeched: row.leeched,
    tagKeys: [],
    hasActiveVariants: row.active_variant_count > 0,
    activeVariantCount: row.active_variant_count,
    activeVariantId: row.active_variant_id,
    createdAt: row.created_at,
    intervalDays: row.interval_days,
    difficulty: row.difficulty,
    reps: row.reps,
    lapses: row.lapses,
    durabilityDays: row.durability_days,
    firstReviewedAt: row.first_reviewed_at,
    lastAgainAt: row.last_again_at,
    lastHardAt: row.last_hard_at,
    lastGoodAt: row.last_good_at,
    lastEasyAt: row.last_easy_at,
    lastRescheduledAt: row.last_rescheduled_at,
    hasOutdatedVariants: row.has_outdated_variants,
    promptOrdinal: promptOrdinal(row.prompt_key),
    lastBuriedAt: row.last_buried_at,
    lastUnburiedAt: row.last_unburied_at,
    variantRefused: false,
    bodyRevision: row.revision,
    studyRevision: row.study_revision,
    dependencyRevision: 1 + row.variant_revision,
    variantRevision: row.variant_revision,
    variantRefusalRevision: row.variant_refusal_revision,
    deletedAt: row.deleted_at,
  }));
}

export function validateCardStudyStateRows(input: unknown): CardStudySnapshot[] {
  return parseRows(cardStudyStateRowSchema, input, "Cloud-Lernstände hatten ein ungültiges Format.").map((row) => ({
    cardId: row.card_id,
    deckId: row.deck_id,
    noteId: row.note_id,
    status: row.status,
    study: {
      state: row.state,
      dueAt: isoTimestamp(row.due_at),
      stability: row.stability,
      difficulty: row.difficulty,
      reps: row.reps,
      lapses: row.lapses,
      intervalDays: row.interval_days,
      learningStepIndex: row.learning_step_index,
      lastReviewedAt: nullableIsoTimestamp(row.last_reviewed_at),
      lastRating: row.last_rating,
    },
    studyRevision: row.study_revision,
    activeVariantCount: row.active_variant_count,
    createdAt: row.created_at,
    stabilityFast: row.stability_fast,
  }));
}

export function validateDeckStudySummary(input: unknown): DeckStudySummary {
  return parseValue(deckStudySummarySchema, input, "Cloud-Stapelstatistik hatte ein ungültiges Format.");
}

export function validateAccountStudyOverview(input: unknown): AccountStudyOverview {
  return parseValue(accountStudyOverviewSchema, input, "Cloud-Lernübersicht hatte ein ungültiges Format.");
}

export function validateDueForecast(input: unknown) {
  return parseValue(dueForecastSchema, input, "Cloud-Fälligkeitsprognose hatte ein ungültiges Format.");
}

/** Positions count characters like Postgres, not UTF-16 units. */
function characterSlice(text: string, start: number, length: number) {
  return /[\uD800-\uDFFF]/.test(text) ? Array.from(text).slice(start, start + length).join("") : text.slice(start, start + length);
}

export function validateNoteIndexRows(input: unknown): NoteIndexEntry[] {
  return parseRows(noteIndexRowSchema, input, "Cloud-Inhalte des Katalogs hatten ein ungültiges Format.").map((row) => ({
    noteId: row.id,
    revision: row.revision,
    contentRevision: row.content_revision,
    preview: row.preview,
    tagKeys: tagSearchKeys(row.tags),
    contentKind: row.content_kind,
    marked: row.marked,
    noteTypeId: row.note_type_source_id,
    editedAt: row.updated_at,
    searchText: row.search_text.toLocaleLowerCase("de"),
    searchFields: row.search_fields.map((field) => ({ name: field.n, text: ("t" in field ? field.t : characterSlice(row.search_text, field.s, field.l)).toLocaleLowerCase("de") })),
    deletedAt: row.deleted_at,
  }));
}

export function validateDeckStudySummaryRows(input: unknown): DeckStudySummary[] {
  return parseRows(deckStudySummaryRowSchema, input, "Cloud-Stapelstatistiken hatten ein ungültiges Format.").map((row) => ({
    deckId: row.deck_id,
    totalCount: row.total_count,
    newCount: row.new_count,
    learningCount: row.learning_count,
    matureCount: row.mature_count,
    suspendedCount: row.suspended_count,
    activeVariantCount: row.active_variant_count,
    syncChangeId: row.sync_change_id,
    updatedAt: row.updated_at,
  }));
}

// Validating a page's 1.000 rows in one task blocked input for up to 70 ms on slow devices.
const CATALOG_VALIDATION_CHUNK = 100;

/** Rows of one table of a catalog delta page, as columns and value arrays. */
export async function validateCatalogDeltaRows(
  table: "decks" | "note_type_sources" | "notes" | "cards" | "deck_study_summaries",
  { columns, values }: { columns: string[]; values: unknown[][] },
): Promise<Deck[] | CardCatalogEntry[] | DeckStudySummary[] | ReplicatedNoteTypeSource[] | NoteIndexEntry[]> {
  const pause = createMainThreadBudget();
  const entities: unknown[] = [];
  for (let start = 0; start < values.length; start += CATALOG_VALIDATION_CHUNK) {
    await pause();
    const rows = values.slice(start, start + CATALOG_VALIDATION_CHUNK).map((row) => Object.fromEntries(columns.map((column, index) => [column, row[index]])));
    entities.push(...table === "decks"
      ? validateAccountRows("decks", rows).map(deckFromRow)
      : table === "cards"
        ? validateCatalogCardRows(rows)
        : table === "deck_study_summaries"
          ? validateDeckStudySummaryRows(rows)
          : table === "notes"
            ? validateNoteIndexRows(rows)
            : validateAccountRows("note_type_sources", rows).flatMap((row) => replicatedNoteTypeSourceFromRow(row) ?? []));
  }
  return entities as Deck[] | CardCatalogEntry[] | DeckStudySummary[] | ReplicatedNoteTypeSource[] | NoteIndexEntry[];
}

export function validateOfflineManifestRows(input: unknown): {
  cards: OfflineCardManifestEntry[];
  media: OfflineMediaManifestEntry[];
} {
  return parseValue(v.object({
    cards: v.array(offlineCardManifestSchema),
    media: v.array(offlineMediaManifestSchema),
  }), input, "Offline-Manifest hatte ein ungültiges Format.");
}

export function validateAccountStatistics(input: unknown): AccountStatisticsSnapshot {
  const nonNegativeNumberSchema = v.pipe(v.number(), v.minValue(0));
  const dailySchema = v.object({
    total: nonNegativeIntegerSchema,
    learning: nonNegativeIntegerSchema,
    relearning: nonNegativeIntegerSchema,
    young: nonNegativeIntegerSchema,
    mature: nonNegativeIntegerSchema,
    successful: nonNegativeIntegerSchema,
    timedCount: nonNegativeIntegerSchema,
    durationMs: nonNegativeIntegerSchema,
    durationLearningMs: nonNegativeIntegerSchema,
    durationRelearningMs: nonNegativeIntegerSchema,
    durationYoungMs: nonNegativeIntegerSchema,
    durationMatureMs: nonNegativeIntegerSchema,
  });
  const histogramSchema = v.record(v.pipe(v.string(), v.regex(/^\d+$/)), nonNegativeIntegerSchema);
  return parseValue(v.object({
    cards: v.object({
      total: nonNegativeIntegerSchema,
      new: nonNegativeIntegerSchema,
      learning: nonNegativeIntegerSchema,
      mature: nonNegativeIntegerSchema,
      suspended: nonNegativeIntegerSchema,
    }),
    reviewsByDay: v.record(v.string(), dailySchema),
    heatmapByDay: v.record(v.string(), nonNegativeIntegerSchema),
    addedCardsByDay: v.record(v.string(), nonNegativeIntegerSchema),
    forecastByDay: v.record(v.string(), v.object({
      learning: nonNegativeIntegerSchema,
      relearning: nonNegativeIntegerSchema,
      young: nonNegativeIntegerSchema,
      mature: nonNegativeIntegerSchema,
      total: nonNegativeIntegerSchema,
    })),
    overdue: nonNegativeIntegerSchema,
    dueTomorrow: nonNegativeIntegerSchema,
    dailyWorkload: nonNegativeNumberSchema,
    status: v.object({ activeVariants: nonNegativeIntegerSchema, deletedItems: nonNegativeIntegerSchema }),
    intervals: v.object({ histogram: histogramSchema, averageDays: nonNegativeNumberSchema, medianDays: nonNegativeNumberSchema, percentile95Days: nonNegativeNumberSchema }),
    fsrs: v.object({ difficulty: histogramSchema, stability: histogramSchema, retrievability: histogramSchema }),
    retention: v.array(v.object({
      key: v.picklist(["selected", "previous", "all"]),
      youngRemembered: nonNegativeIntegerSchema,
      youngTotal: nonNegativeIntegerSchema,
      matureRemembered: nonNegativeIntegerSchema,
      matureTotal: nonNegativeIntegerSchema,
    })),
    hourly: v.array(v.object({ hour: nonNegativeIntegerSchema, reviews: nonNegativeIntegerSchema, successful: nonNegativeIntegerSchema })),
    ratings: v.array(v.object({
      category: v.picklist(["learning", "relearning", "young", "mature"]),
      rating: v.picklist(["again", "hard", "good", "easy"]),
      count: nonNegativeIntegerSchema,
    })),
    deckReviews: v.record(v.string(), v.object({
      reviews: nonNegativeIntegerSchema,
      successful: nonNegativeIntegerSchema,
      again: nonNegativeIntegerSchema,
      remembered: nonNegativeIntegerSchema,
      retentionTotal: nonNegativeIntegerSchema,
      intervalTotal: nonNegativeNumberSchema,
      intervalCount: nonNegativeIntegerSchema,
      nextDueAt: v.nullable(v.string()),
    })),
    generatedAt: v.string(),
  }), input, "Cloud-Statistik hatte ein ungültiges Format.");
}

