import { type NoteTextIndex, noteTextIndex, tagSearchKeys } from "#core/coreModel.ts";
import type { Card, CardVariant, Note } from "#core/coreTypes.ts";
import { sanitizedHtmlText } from "#core/htmlText.ts";
import {
  catalogEntryFromCard,
  catalogEntryWithNote,
  catalogFieldsOfNote,
  NO_DUE_DATE,
  type CardCatalogEntry,
  type CatalogNoteFields,
  type CatalogReviewHistory,
} from "#core/workspaceReplica.ts";
import { idList, type SqlRow, type SqlSession, type SqlValue } from "./sqlDatabase.ts";

/**
 * A content is stored once and its cards join it, so an edited content rewrites one row however many cards it has.
 * `notes.deleted` marks a content the cloud deleted while cards of it are still here; it leaves with the last of them.
 * `cards.revisions` changes with everything a card body depends on; the stored body is current while `resident_revisions`
 * still equals it.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS decks(id TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS notes(
  rid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, revision INTEGER NOT NULL, content_revision INTEGER, preview TEXT NOT NULL,
  sort_text TEXT NOT NULL, marked INTEGER NOT NULL, tag_keys TEXT NOT NULL, content_kind TEXT, note_type_id TEXT, edited_at TEXT,
  search_text TEXT NOT NULL, search_fields TEXT, deleted INTEGER NOT NULL DEFAULT 0, anki_guid TEXT, body_revision INTEGER, body TEXT);
CREATE INDEX IF NOT EXISTS notes_guid ON notes(anki_guid) WHERE anki_guid IS NOT NULL;
CREATE INDEX IF NOT EXISTS notes_deleted ON notes(id) WHERE deleted = 1;
CREATE TABLE IF NOT EXISTS cards(
  rid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, deck_id TEXT NOT NULL, note_id TEXT NOT NULL, due TEXT NOT NULL, state TEXT NOT NULL,
  reviewable INTEGER NOT NULL, entry TEXT NOT NULL, revisions TEXT NOT NULL, resident INTEGER NOT NULL DEFAULT 0, resident_revisions TEXT, accessed_at TEXT,
  protected_until TEXT, body TEXT);
CREATE INDEX IF NOT EXISTS cards_note ON cards(note_id);
CREATE INDEX IF NOT EXISTS cards_due ON cards(deck_id, reviewable, due, id, state);
CREATE TABLE IF NOT EXISTS variants(id TEXT PRIMARY KEY, card_id TEXT NOT NULL, body TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS variants_card ON variants(card_id);
CREATE TABLE IF NOT EXISTS review_events(id TEXT PRIMARY KEY, deck_id TEXT NOT NULL, card_id TEXT NOT NULL, answered_at TEXT NOT NULL, body TEXT NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS review_events_card ON review_events(card_id, answered_at);
CREATE INDEX IF NOT EXISTS review_events_deck ON review_events(deck_id, answered_at);
CREATE TABLE IF NOT EXISTS note_type_sources(id TEXT PRIMARY KEY, anki_id TEXT, body TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS note_sources(note_id TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS deck_study_summaries(deck_id TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS offline_decks(deck_id TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS offline_manifests(deck_id TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(deck_id, kind, id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS statistics_snapshots(id TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS outbox(seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, target TEXT NOT NULL UNIQUE, review_card TEXT, review_variant TEXT, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS outbox_review_card ON outbox(review_card) WHERE review_card IS NOT NULL;
CREATE INDEX IF NOT EXISTS outbox_review_variant ON outbox(review_variant) WHERE review_variant IS NOT NULL;`;

export async function createSchema(session: SqlSession) {
  for (const statement of SCHEMA.split(";").filter((part) => part.trim())) await session.all(statement);
}

export type CardRow = Omit<Card, "variants">;

/** Residency of a card body as stored in `cards.resident`. */
export const RESIDENT = { "catalog-only": 0, cached: 1, downloaded: 2 } as const;

// Stored by position, as columns would be, without repeating the names in every row. Append new fields at the end.
const ENTRY_FIELDS = [
  "maturityBand", "ankiFlag", "leeched", "hasActiveVariants", "activeVariantCount", "activeVariantId", "createdAt", "intervalDays",
  "difficulty", "reps", "lapses", "durabilityDays", "firstReviewedAt", "lastAgainAt", "lastHardAt", "lastGoodAt", "lastEasyAt",
  "lastRescheduledAt", "hasOutdatedVariants", "promptOrdinal", "lastBuriedAt", "lastUnburiedAt", "variantRefused", "variantRevision",
  "variantRefusalRevision", "bodyRevision", "studyRevision",
] as const satisfies ReadonlyArray<keyof CardCatalogEntry>;
/** Fields whose entry type has no `null`; a stored null means absent. */
const NEVER_NULL = new Set<string>(["createdAt", "intervalDays", "difficulty", "reps", "lapses", "variantRevision"]);

const variantRevisionOf = (entry: CardCatalogEntry) => entry.variantRevision ?? Math.max(0, entry.dependencyRevision - (entry.noteRevision ?? 1));

const CARD_COLUMNS = "c.id, c.deck_id, c.note_id, c.due, c.state, c.reviewable, c.entry";
const NOTE_COLUMNS = "n.revision, n.content_revision, n.preview, n.sort_text, n.marked, n.tag_keys, n.content_kind, n.note_type_id, n.edited_at, n.search_text, n.search_fields";
export const ENTRY_SELECT = `SELECT ${CARD_COLUMNS}, ${NOTE_COLUMNS} FROM cards c LEFT JOIN notes n ON n.id = c.note_id`;
/** True for a card row `c` with its content `n` when the stored body still matches both. */
export const BODY_IS_CURRENT = `c.resident > 0 AND c.body IS NOT NULL AND n.body IS NOT NULL AND n.body_revision = n.revision
  AND c.resident_revisions = c.revisions`;

const EMPTY_NOTE_FIELDS: CatalogNoteFields = { frontPreview: "", normalizedSearchText: "", sortText: "", marked: false, tagKeys: [], noteRevision: 1 };

/**
 * A search text ends with the content's tags, which `tag_keys` holds already: a line break in their place stands for
 * them, as no search text contains one. Rows of earlier versions still hold the whole text.
 */
const TAGS_FOLLOW = "\n";
function withoutTags(searchText: string, tagKeys: readonly string[]) {
  const tags = tagKeys.join(" ");
  return tags && (searchText === tags || searchText.endsWith(` ${tags}`)) ? `${searchText.slice(0, -tags.length)}${TAGS_FOLLOW}` : searchText;
}
/** `join` copies the text at once; the engine would assemble a concatenated one only in the first search, which then waits for it. */
const withTags = (searchText: string, tagKeys: readonly string[]) => searchText.endsWith(TAGS_FOLLOW) ? [searchText.slice(0, -1), tagKeys.join(" ")].join("") : searchText;

export function entryFromRow(row: SqlRow): CardCatalogEntry {
  const [id, deckId, noteId, due, state, reviewable, packed, revision, contentRevision, preview, sortText, marked, tagKeys, contentKind, noteTypeId, editedAt, searchText, searchFields] = row;
  const values = JSON.parse(packed as string) as unknown[];
  const entry: Record<string, unknown> = {
    id, deckId, noteId, dueAt: due === NO_DUE_DATE ? null : due, scheduleState: state, reviewable: reviewable === 1, dependencyRevision: 1, deletedAt: null,
  };
  ENTRY_FIELDS.forEach((field, index) => {
    const value = values[index] ?? null;
    if (value !== null || !NEVER_NULL.has(field)) entry[field] = value;
  });
  const tags: string[] = revision === null ? [] : JSON.parse(tagKeys as string);
  const fields: CatalogNoteFields = revision === null ? EMPTY_NOTE_FIELDS : {
    frontPreview: preview as string,
    normalizedSearchText: withTags(searchText as string, tags),
    ...(searchFields === null ? {} : { searchFields: JSON.parse(searchFields as string) }),
    sortText: sortText as string,
    marked: marked === 1,
    tagKeys: tagSearchKeys(tags),
    editedAt: editedAt as string | null,
    contentKind: (contentKind as string | null) ?? undefined,
    noteTypeId: noteTypeId as string | null,
    noteRevision: revision as number,
    noteContentRevision: (contentRevision as number | null) ?? undefined,
  };
  return catalogEntryWithNote(entry as unknown as CardCatalogEntry, fields);
}

export async function readEntries(session: SqlSession, cardIds: Iterable<string>): Promise<Map<string, CardCatalogEntry>> {
  const rows = await session.all(`${ENTRY_SELECT} WHERE c.id IN (SELECT value FROM json_each(?))`, [idList(cardIds)]);
  return new Map(rows.map((row) => [row[0] as string, entryFromRow(row)]));
}

/** Whether `after` holds another state of the card than `before`. */
export const entryDiffers = (before: CardCatalogEntry | null | undefined, after: CardCatalogEntry) => (
  !before || before.bodyRevision !== after.bodyRevision || before.studyRevision !== after.studyRevision || before.variantRevision !== after.variantRevision
);

export async function readEntriesOfNotes(session: SqlSession, noteIds: Iterable<string>): Promise<CardCatalogEntry[]> {
  return (await session.all(`${ENTRY_SELECT} WHERE c.note_id IN (SELECT value FROM json_each(?))`, [idList(noteIds)])).map(entryFromRow);
}

/** The entry of a card as `cards` stores it: the fields of its content come from `notes`. */
export const cardEntry = (card: Card, history: CatalogReviewHistory | null | undefined) => catalogEntryFromCard(card, null, history);

/**
 * The entry of an edited card. The catalog may already know a review of another device that the edited body lacks; the
 * entry keeps that study state, and the body counts as outdated until it loads again.
 */
export function editedCardEntry(card: Card, stored: CardCatalogEntry | undefined): CardCatalogEntry {
  const entry = cardEntry(card, stored);
  if (!stored || stored.studyRevision <= entry.studyRevision) return entry;
  const { dueAt, scheduleState, maturityBand, leeched, intervalDays, difficulty, reps, lapses, durabilityDays, studyRevision } = stored;
  return { ...entry, dueAt, scheduleState, maturityBand, leeched, intervalDays, difficulty, reps, lapses, durabilityDays, studyRevision };
}

const CARD_UPSERT = `INSERT INTO cards(id, deck_id, note_id, due, state, reviewable, entry, revisions) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET deck_id = excluded.deck_id, note_id = excluded.note_id, due = excluded.due, state = excluded.state,
  reviewable = excluded.reviewable, entry = excluded.entry, revisions = excluded.revisions`;

const revisionsOf = (bodyRevision: number, studyRevision: number, variantRevision: number) => `${bodyRevision}:${studyRevision}:${variantRevision}`;

const cardColumns = (entry: CardCatalogEntry): SqlValue[] => {
  const variantRevision = variantRevisionOf(entry);
  return [
    entry.id, entry.deckId, entry.noteId, entry.dueAt ?? NO_DUE_DATE, entry.scheduleState, entry.reviewable ? 1 : 0,
    JSON.stringify(ENTRY_FIELDS.map((field) => field === "variantRevision" ? variantRevision : entry[field])),
    revisionsOf(entry.bodyRevision, entry.studyRevision, variantRevision),
  ];
};

/** Entries without their content's fields; those live in `notes`. */
export async function putEntries(session: SqlSession, entries: readonly CardCatalogEntry[]) {
  if (entries.length) await session.run(CARD_UPSERT, entries.map(cardColumns));
}

/**
 * Card bodies with their entries. A download within its deck and a study protection stay, as the eviction relies on both;
 * removing a deck download only finds the cards still in that deck.
 */
export async function putCards(session: SqlSession, cards: ReadonlyArray<{ card: Card; entry: CardCatalogEntry }>, state: "cached" | "downloaded" = "cached") {
  if (!cards.length) return;
  const accessedAt = new Date().toISOString();
  await session.run(`INSERT INTO cards(id, deck_id, note_id, due, state, reviewable, entry, revisions, resident, resident_revisions, accessed_at, body)
    VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET resident = CASE WHEN resident = 2 AND deck_id = excluded.deck_id THEN 2 ELSE excluded.resident END,
    deck_id = excluded.deck_id, note_id = excluded.note_id, due = excluded.due, state = excluded.state, reviewable = excluded.reviewable,
    entry = excluded.entry, revisions = excluded.revisions, resident_revisions = excluded.resident_revisions, accessed_at = excluded.accessed_at, body = excluded.body`,
  cards.map(({ card, entry }) => {
    const { variants: _variants, ...body } = card;
    return [...cardColumns(entry), RESIDENT[state], revisionsOf(entry.bodyRevision, card.studyRevision, variantRevisionOf(entry)), accessedAt, JSON.stringify(body)];
  }));
}

export async function deleteCards(session: SqlSession, cardIds: readonly string[]) {
  if (!cardIds.length) return;
  const ids = idList(cardIds);
  await session.all("DELETE FROM variants WHERE card_id IN (SELECT value FROM json_each(?))", [ids]);
  await session.all("DELETE FROM cards WHERE id IN (SELECT value FROM json_each(?))", [ids]);
}

/** Deleted contents leave once none of their cards is left. */
export async function deleteAbandonedNotes(session: SqlSession) {
  await session.all("DELETE FROM notes WHERE deleted = 1 AND NOT EXISTS (SELECT 1 FROM cards WHERE note_id = notes.id)");
}

const NOTE_FIELD_COLUMNS = "id, revision, content_revision, preview, sort_text, marked, tag_keys, content_kind, note_type_id, edited_at, search_text, search_fields";
const NOTE_FIELD_UPDATES = NOTE_FIELD_COLUMNS.split(", ").slice(1).map((column) => `${column} = excluded.${column}`).join(", ");

/** Without the parents of other keys, which reading derives again: in a deep tag tree they are two thirds of the text. */
function withoutParents(tagKeys: readonly string[]) {
  const parents = new Set(tagKeys.map((key) => key.slice(0, Math.max(key.lastIndexOf("::"), 0))));
  return tagKeys.filter((key) => !parents.has(key));
}

const noteColumns = (id: string, fields: CatalogNoteFields): SqlValue[] => {
  const tagKeys = withoutParents(fields.tagKeys);
  return [
    id, fields.noteRevision ?? 1, fields.noteContentRevision ?? null, fields.frontPreview, fields.sortText.slice(0, 128), fields.marked ? 1 : 0,
    JSON.stringify(tagKeys), fields.contentKind ?? null, fields.noteTypeId ?? null, fields.editedAt ?? null, withoutTags(fields.normalizedSearchText.slice(0, 4_000), tagKeys),
    fields.searchFields ? JSON.stringify(fields.searchFields) : null,
  ];
};

/** Search and list fields of contents without their bodies. */
export async function putNoteFields(session: SqlSession, notes: ReadonlyArray<{ id: string; fields: CatalogNoteFields }>) {
  if (!notes.length) return;
  await session.run(`INSERT INTO notes(${NOTE_FIELD_COLUMNS}) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET ${NOTE_FIELD_UPDATES}, deleted = 0 WHERE excluded.revision >= notes.revision`, notes.map(({ id, fields }) => noteColumns(id, fields)));
}

export const noteText = (note: Note): NoteTextIndex => noteTextIndex(note.content, sanitizedHtmlText);

export async function putNotes(session: SqlSession, notes: readonly Note[], textOf: (note: Note) => NoteTextIndex = noteText) {
  if (!notes.length) return;
  await session.run(`INSERT INTO notes(${NOTE_FIELD_COLUMNS}, anki_guid, body_revision, body) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET ${NOTE_FIELD_UPDATES}, deleted = 0, anki_guid = excluded.anki_guid, body_revision = excluded.body_revision, body = excluded.body`,
  notes.map((note) => [...noteColumns(note.id, catalogFieldsOfNote(note, textOf(note))), note.ankiGuid ?? null, note.revision, JSON.stringify(note)]));
}

export async function readNotes(session: SqlSession, noteIds: Iterable<string>): Promise<Map<string, Note>> {
  const rows = await session.all("SELECT id, body FROM notes WHERE body IS NOT NULL AND id IN (SELECT value FROM json_each(?))", [idList(noteIds)]);
  return new Map(rows.map(([id, body]) => [id as string, JSON.parse(body as string) as Note]));
}

export async function readVariants(session: SqlSession, cardIds: Iterable<string>): Promise<Map<string, CardVariant[]>> {
  const byCard = new Map<string, CardVariant[]>();
  for (const [cardId, body] of await session.all("SELECT card_id, body FROM variants WHERE card_id IN (SELECT value FROM json_each(?)) ORDER BY id", [idList(cardIds)])) {
    const variant = JSON.parse(body as string) as CardVariant;
    const list = byCard.get(cardId as string);
    if (list) list.push(variant);
    else byCard.set(cardId as string, [variant]);
  }
  return byCard;
}

export async function putVariants(session: SqlSession, variants: readonly CardVariant[]) {
  if (variants.length) {
    await session.run("INSERT INTO variants(id, card_id, body) VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET card_id = excluded.card_id, body = excluded.body",
      variants.map((variant) => [variant.id, variant.cardId, JSON.stringify(variant)]));
  }
}

/** Stored card bodies with their variants, current or not. */
export async function readCards(session: SqlSession, cardIds: readonly string[]): Promise<Map<string, Card>> {
  const rows = await session.all("SELECT id, body FROM cards WHERE body IS NOT NULL AND id IN (SELECT value FROM json_each(?))", [idList(cardIds)]);
  const variants = await readVariants(session, rows.map(([id]) => id as string));
  return new Map(rows.map(([id, body]) => [id as string, { ...JSON.parse(body as string) as CardRow, variants: variants.get(id as string) ?? [] }]));
}

export async function readMeta<T>(session: SqlSession, key: string): Promise<T | null> {
  const [row] = await session.all("SELECT value FROM meta WHERE key = ?", [key]);
  return row ? JSON.parse(row[0] as string) as T : null;
}

export async function putMeta(session: SqlSession, values: Readonly<Record<string, unknown>>) {
  await session.run("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    Object.entries(values).map(([key, value]) => [key, JSON.stringify(value ?? null)]));
}

export const jsonRows = <T>(rows: readonly SqlRow[]): T[] => rows.map(([body]) => JSON.parse(body as string) as T);
