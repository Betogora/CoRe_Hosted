import { deriveNotePromptKeys, noteTextIndex } from "#core/coreModel.ts";
import type { Card, CardVariant, Deck, Note, ReviewEvent } from "#core/coreTypes.ts";
import { nowIso, toArray, toJson, toObject, normalizeRevision, uniqueRowsById } from "./cloudQueries.ts";
import { REVIEW_SNAPSHOT_FIELDS } from "./cloudRepositoryValidation.ts";

function syncFields(entity: { revision?: unknown; deletedAt?: string | null; updatedByDeviceId?: string | null } = {}) {
  return {
    revision: normalizeRevision(entity.revision),
    deleted_at: entity.deletedAt ?? null,
    updated_by_device_id: entity.updatedByDeviceId ?? null,
  };
}

export function deckToCloudRow(deck: Omit<Deck, "cards" | "reviewEvents">, userId: string) {
  return {
    id: deck.id,
    user_id: userId,
    parent_deck_id: deck.parentDeckId ?? null,
    name: deck.name,
    description: deck.description ?? "",
    source: deck.source === "anki-apkg" ? "anki-apkg" : "manual",
    anki_deck_id: deck.ankiDeckId ?? null,
    hierarchy_path: toArray(deck.hierarchyPath),
    deck_settings: toJson(deck.deckSettings, {}),
    created_at: deck.createdAt,
    updated_at: deck.updatedAt,
    ...syncFields(deck),
  };
}

export function noteToCloudRow(note: Note, userId: string) {
  const text = noteTextIndex(note.content);
  return {
    id: note.id,
    user_id: userId,
    content: note.content,
    media: note.media ?? {},
    search_text: text.searchText,
    // A field found in the search text keeps only its place there, in characters as Postgres counts them.
    search_fields: text.searchFields.map((field) => {
      const index = text.searchText.indexOf(field.text);
      return index < 0 ? { n: field.name, t: field.text } : { n: field.name, s: [...text.searchText.slice(0, index)].length, l: [...field.text].length };
    }),
    sort_text: text.sortText,
    prompt_keys: deriveNotePromptKeys(note.content),
    source: note.source,
    anki_guid: note.ankiGuid,
    note_type_source_id: note.noteTypeSourceId,
    translator_id: note.translator?.id ?? null,
    translator_version: note.translator?.version ?? null,
    marked: note.marked,
    content_revision: normalizeRevision(note.contentRevision),
    imported_content_revision: note.importedContentRevision,
    imported_tags: note.importedTags,
    imported_anki_modified_at: note.importedAnkiModifiedAt ?? null,
    created_at: note.createdAt,
    updated_at: note.updatedAt,
    ...syncFields(note),
  };
}

export function studyToCloudColumns(study: Card["study"]) {
  const { extra } = study;
  return {
    state: study.state,
    due_at: study.dueAt,
    stability: study.stability,
    difficulty: study.difficulty,
    reps: study.reps,
    lapses: study.lapses,
    interval_days: study.intervalDays,
    learning_step_index: study.learningStepIndex,
    last_reviewed_at: study.lastReviewedAt,
    last_rating: study.lastRating,
    leeched_at: study.leechedAt,
    stability_fast: extra.stabilityFast,
    desired_retention: extra.desiredRetention,
    maturity_band: extra.maturityBand,
    durability_days: extra.durabilityDays,
    interval_minutes: extra.intervalMinutes,
    learning_success_count: extra.learningSuccessCount,
    first_learning_at: extra.firstLearningAt,
    last_learning_step_at: extra.lastLearningStepAt,
    graduated_at: extra.graduatedAt,
    is_graduated: extra.isGraduated,
    learning_day_key: extra.learningDayKey,
    variant_stage: extra.variantStage,
  };
}

export function cardToCloudRow(card: Card, userId: string) {
  return {
    id: card.id,
    user_id: userId,
    note_id: card.noteId,
    deck_id: card.deckId,
    prompt_key: card.promptKey,
    anki_card_id: card.ankiCardId,
    status: card.status,
    anki_flag: card.ankiFlag,
    ...studyToCloudColumns(card.study),
    source_scheduler: card.study.extra.sourceSchedulerData ?? null,
    study_revision: card.studyRevision,
    variant_refusal: card.variantRefusal ?? null,
    created_at: card.createdAt,
    updated_at: card.updatedAt,
    ...syncFields(card),
  };
}

export function variantToCloudRow(variant: CardVariant, userId: string) {
  return {
    id: variant.id,
    user_id: userId,
    card_id: variant.cardId,
    front: variant.front ?? "",
    back: variant.back ?? "",
    variant_level: variant.variantLevel ?? 2,
    is_active: variant.isActive !== false,
    quality_status: variant.qualityStatus ?? "active",
    content_hash: variant.contentHash ?? null,
    performance: toJson(variant.performance, {}),
    feedback: toJson(variant.feedback, []),
    meta: toJson(variant.meta, {}),
    created_at: variant.createdAt,
    updated_at: variant.updatedAt,
    ...syncFields(variant),
  };
}

export function reviewEventToCloudRow(event: ReviewEvent, userId: string, { deviceId = null }: { deviceId?: string | null } = {}) {
  return {
    id: event.id,
    user_id: userId,
    card_id: event.cardId,
    deck_id: event.deckId,
    variant_id: event.variantId ?? null,
    rating: event.rating,
    answered_at: event.answeredAt ?? event.createdAt,
    response_time_ms: event.responseTimeMs ?? null,
    ...reviewSnapshotColumns("before", event.schedulerBefore),
    ...reviewSnapshotColumns("after", event.schedulerAfter),
    flags: toJson(event.flags, {}),
    created_at: event.createdAt ?? event.answeredAt,
    created_by_device_id: event.createdByDeviceId ?? deviceId,
  };
}

function reviewSnapshotColumns<Prefix extends "before" | "after">(prefix: Prefix, snapshot: unknown) {
  const outer = toObject(snapshot);
  const card = "card" in outer ? toObject(outer.card) : outer;
  return Object.fromEntries(Object.entries(REVIEW_SNAPSHOT_FIELDS).map(([column, field]) => {
    const value = card[field];
    return [`${prefix}_${column}`, typeof value === "string" || (typeof value === "number" && Number.isFinite(value)) ? value : null];
  })) as Record<`${Prefix}_${keyof typeof REVIEW_SNAPSHOT_FIELDS}`, string | number | null>;
}

export function noteTypeSourceToCloudRow(source: unknown, userId: string) {
  const { id, ankiNotetypeId, name, revision, createdAt, updatedAt, deletedAt, updatedByDeviceId, ...definition } = toObject(source);
  const timestamp = updatedAt ?? createdAt ?? nowIso();
  return {
    id,
    user_id: userId,
    anki_notetype_id: String(ankiNotetypeId),
    name: String(name ?? "Notiztyp"),
    definition,
    created_at: createdAt ?? timestamp,
    updated_at: timestamp,
    revision: normalizeRevision(revision),
    deleted_at: deletedAt ?? null,
    updated_by_device_id: updatedByDeviceId ?? null,
  };
}

interface NoteSourceEntity {
  id?: string;
  noteId?: string;
  noteTypeSourceId?: string;
  fields?: unknown;
  createdAt?: string;
  updatedAt?: string;
  revision?: unknown;
  deletedAt?: string | null;
  updatedByDeviceId?: string | null;
}

export function noteSourceToCloudRow(source: NoteSourceEntity, userId: string) {
  const timestamp = source.updatedAt ?? source.createdAt ?? nowIso();
  return {
    id: source.noteId ?? source.id,
    user_id: userId,
    note_type_source_id: source.noteTypeSourceId,
    fields: toArray(source.fields),
    created_at: source.createdAt ?? timestamp,
    updated_at: timestamp,
    revision: normalizeRevision(source.revision),
    deleted_at: source.deletedAt ?? null,
    updated_by_device_id: source.updatedByDeviceId ?? null,
  };
}

export function createCloudStateRows(
  state: { decks?: Deck[]; notes?: Note[]; noteTypeSources?: unknown[]; noteSources?: NoteSourceEntity[] },
  userId: string,
  { deviceId = null }: { deviceId?: string | null } = {},
) {
  const decks = toArray(state.decks) as Deck[];
  const cards = decks.flatMap((deck) => deck.cards);
  return {
    decks: uniqueRowsById(decks.map((deck) => deckToCloudRow(deck, userId))),
    note_type_sources: uniqueRowsById(toArray(state.noteTypeSources).map((source) => noteTypeSourceToCloudRow(source, userId))),
    notes: uniqueRowsById(toArray<Note>(state.notes).map((note) => noteToCloudRow(note, userId))),
    note_sources: uniqueRowsById(toArray<NoteSourceEntity>(state.noteSources).map((source) => noteSourceToCloudRow(source, userId))),
    cards: uniqueRowsById(cards.map((card) => cardToCloudRow(card, userId))),
    card_variants: uniqueRowsById(cards.flatMap((card) => card.variants.map((variant) => variantToCloudRow(variant, userId)))),
    review_events: uniqueRowsById(decks.flatMap((deck) => deck.reviewEvents.map((event) => reviewEventToCloudRow(event, userId, { deviceId })))),
  };
}
