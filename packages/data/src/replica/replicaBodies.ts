import { deriveNotePromptKeys } from "#core/coreModel.ts";
import type { Card, Note } from "#core/coreTypes.ts";
import type { NoteGraph, OfflineCardManifestEntry, OfflineMediaManifestEntry } from "#core/workspaceReplica.ts";
import type { CardBody, WorkspaceRepository } from "../workspaceRepository.ts";
import type { ReplicaWrite } from "./replicaCatalog.ts";
import { pendingIdsOfTable, pendingMutations } from "./replicaOutbox.ts";
import { BODY_IS_CURRENT, cardEntry, deleteAbandonedNotes, entryDiffers, putCards, putNotes, putVariants, readCards, readEntries, readNotes, readVariants, RESIDENT, type CardRow } from "./replicaRows.ts";
import { applyCatalogChanges, type CatalogChange } from "./replicaStudyOverview.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";

type ResidentState = "cached" | "downloaded";

const WITH_NOTE = "FROM cards c JOIN notes n ON n.id = c.note_id";

/** Current cards with their contents in the given order; null where the body is missing or an older one. */
export async function readCurrentBodies(session: SqlSession, cardIds: readonly string[]): Promise<Array<CardBody | null>> {
  const rows = await session.all(`SELECT c.id, c.body, n.id, n.body ${WITH_NOTE} WHERE c.id IN (SELECT value FROM json_each(?)) AND ${BODY_IS_CURRENT}`, [idList(cardIds)]);
  const variants = await readVariants(session, rows.map(([id]) => id as string));
  const notes = new Map<string, Note>();
  const bodies = new Map(rows.map(([id, card, noteId, note]) => {
    if (!notes.has(noteId as string)) notes.set(noteId as string, JSON.parse(note as string) as Note);
    return [id as string, { card: { ...JSON.parse(card as string) as CardRow, variants: variants.get(id as string) ?? [] }, note: notes.get(noteId as string)! }];
  }));
  return cardIds.map((id) => bodies.get(id) ?? null);
}

export async function missingCardBodyIds(session: SqlSession, cardIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(cardIds.filter(Boolean))];
  const current = new Set((await session.all(`SELECT c.id ${WITH_NOTE} WHERE c.id IN (SELECT value FROM json_each(?)) AND ${BODY_IS_CURRENT}`, [idList(ids)])).map(([id]) => id));
  return ids.filter((id) => !current.has(id));
}

/** Every card this device cannot show without the cloud, the next due ones first. */
export async function listCardIdsWithoutBody(session: SqlSession): Promise<string[]> {
  // The condition is NULL, not false, where the revisions are unknown.
  return (await session.all(`SELECT c.id ${WITH_NOTE} WHERE (${BODY_IS_CURRENT}) IS NOT 1 ORDER BY c.due, c.id`)).map(([id]) => id as string);
}

/** Cards that may come up by then: all in learning or review, and of the new ones the given number per deck. */
export async function listUpcomingCardIds(session: SqlSession, newCards: ReadonlyArray<readonly [deckId: string, count: number]>, until: string): Promise<string[]> {
  const ids: string[] = [];
  for (const [deckId, count] of newCards) {
    const known = await session.all("SELECT id FROM cards WHERE deck_id = ? AND reviewable = 1 AND due <= ? AND state <> 'new' ORDER BY due, id", [deckId, until]);
    const fresh = await session.all("SELECT id FROM cards WHERE deck_id = ? AND reviewable = 1 AND due <= ? AND state = 'new' ORDER BY due, id LIMIT ?", [deckId, until, count]);
    ids.push(...[...known, ...fresh].map(([id]) => id as string));
  }
  return ids;
}

/** Contents with all their cards in the given order; null where a card has no body here. */
export async function readNoteGraphs(session: SqlSession, noteIds: readonly string[]): Promise<Array<NoteGraph | null>> {
  const notes = await readNotes(session, noteIds);
  const rows = await session.all("SELECT note_id, id FROM cards WHERE note_id IN (SELECT value FROM json_each(?)) ORDER BY id", [idList(notes.keys())]);
  const cards = await readCards(session, rows.map(([, id]) => id as string));
  const byNote = new Map<string, Array<Card | undefined>>();
  for (const [noteId, id] of rows) byNote.set(noteId as string, [...byNote.get(noteId as string) ?? [], cards.get(id as string)]);
  return noteIds.map((id) => {
    const note = notes.get(id);
    const noteCards = byNote.get(id) ?? [];
    return note && noteCards.every((card) => card !== undefined) ? { note, cards: noteCards as Card[] } : null;
  });
}

/** Contents that no longer ask for a card this device still shows: they come with the sync that removes it. */
async function notesAheadOfTheirCards(write: ReplicaWrite, notes: readonly Note[], freshCards: readonly Card[]) {
  const promptKeys = new Map(notes.map((note) => [note.id, deriveNotePromptKeys(note.content)]));
  const newKeys = new Map(freshCards.map((card) => [card.id, card.promptKey]));
  const rows = await write.all("SELECT c.note_id, c.id, json_extract(c.body, '$.promptKey') FROM cards c JOIN notes n ON n.id = c.note_id WHERE c.body IS NOT NULL AND n.body IS NOT NULL AND c.note_id IN (SELECT value FROM json_each(?))", [idList(promptKeys.keys())]);
  return new Set(rows.flatMap(([noteId, cardId, promptKey]) => promptKeys.get(noteId as string)!.includes(newKeys.get(cardId as string) ?? promptKey as string) ? [] : [noteId as string]));
}

/**
 * Bodies from the cloud. Local changes still waiting for sync win, and so does anything newer the device already knows.
 * What another device deleted stays unloaded until the next sync removes it here.
 * Returns whether they brought something this device did not hold.
 */
export async function applyHydratedBodies(write: ReplicaWrite, { cards, notes }: { cards: Card[]; notes: Note[] }, state: ResidentState = "cached") {
  const pendingCards = await pendingMutations(write, "cards", cards.map((card) => card.id));
  const stored = await readEntries(write, cards.map((card) => card.id));
  const freshCards = cards.filter((card) => {
    const entry = stored.get(card.id);
    return !card.deletedAt && !pendingCards.has(card.id) && (!entry || (entry.bodyRevision <= card.revision && entry.studyRevision <= card.studyRevision));
  });

  const pendingNotes = await pendingMutations(write, "notes", notes.map((note) => note.id));
  const noteRevisions = new Map((await write.all("SELECT id, revision FROM notes WHERE id IN (SELECT value FROM json_each(?))", [idList(notes.map((note) => note.id))])).map(([id, revision]) => [id, revision as number]));
  const ahead = await notesAheadOfTheirCards(write, notes, freshCards);
  const freshNotes = notes.filter((note) => !note.deletedAt && !ahead.has(note.id) && !pendingNotes.has(note.id) && (noteRevisions.get(note.id) ?? 0) <= note.revision);
  await putNotes(write, freshNotes);
  for (const note of freshNotes) write.changes.noteIds.add(note.id);

  let changed = freshNotes.some((note) => (noteRevisions.get(note.id) ?? note.revision) < note.revision);
  if (freshCards.length) {
    // Variants still waiting for sync, such as a freshly generated one, win over those of the cloud body.
    const storedVariants = await readVariants(write, freshCards.map((card) => card.id));
    const pendingVariants = await pendingMutations(write, "card_variants", [...storedVariants.values()].flat().map((variant) => variant.id));
    const written = freshCards.map((hydrated) => {
      const card: Card = {
        ...hydrated,
        variants: [...hydrated.variants.filter((variant) => !pendingVariants.has(variant.id)), ...(storedVariants.get(hydrated.id) ?? []).filter((variant) => pendingVariants.has(variant.id))],
      };
      return { card, entry: cardEntry(card, stored.get(card.id)) };
    });
    await write.all("DELETE FROM variants WHERE card_id IN (SELECT value FROM json_each(?))", [idList(freshCards.map((card) => card.id))]);
    await putVariants(write, written.flatMap(({ card }) => card.variants));
    await putCards(write, written, state);
    await applyCatalogChanges(write, written.map(({ card, entry }): CatalogChange => ({ before: stored.get(card.id) ?? null, after: entry })));
    for (const card of freshCards) write.changes.cardIds.add(card.id);
    changed ||= written.some(({ card, entry }) => entryDiffers(stored.get(card.id), entry));
  }
  await deleteAbandonedNotes(write);
  return changed;
}

export async function markCardBodiesResident(session: SqlSession, cardIds: readonly string[], state: ResidentState) {
  await session.all("UPDATE cards SET resident = ?, resident_revisions = revisions, accessed_at = ?, protected_until = NULL WHERE body IS NOT NULL AND id IN (SELECT value FROM json_each(?))",
    [RESIDENT[state], new Date().toISOString(), idList(cardIds)]);
}

export async function touchCardBodies(session: SqlSession, cardIds: readonly string[], protectedUntil: string | null = null) {
  await session.all("UPDATE cards SET accessed_at = ?, protected_until = coalesce(?, protected_until) WHERE body IS NOT NULL AND id IN (SELECT value FROM json_each(?))",
    [new Date().toISOString(), protectedUntil, idList(cardIds)]);
}

/** Drops the bodies used longest ago. An unsent change is sent from these rows, so none of them may go. */
export async function evictCachedCardBodies(session: SqlSession, bytesToFree: number, protectedCardIds: readonly string[] = []) {
  const [pendingCards, pendingVariants, pendingNotes] = [await pendingIdsOfTable(session, "cards"), await pendingIdsOfTable(session, "card_variants"), idList(await pendingIdsOfTable(session, "notes"))];
  const candidates = await session.all(`SELECT c.id, c.note_id, length(c.body) + coalesce((SELECT sum(length(v.body)) FROM variants v WHERE v.card_id = c.id), 0) FROM cards c
    WHERE c.resident = 1 AND c.body IS NOT NULL AND (c.protected_until IS NULL OR c.protected_until <= ?)
    AND c.id NOT IN (SELECT value FROM json_each(?)) AND c.note_id NOT IN (SELECT value FROM json_each(?))
    AND NOT EXISTS (SELECT 1 FROM variants v WHERE v.card_id = c.id AND v.id IN (SELECT value FROM json_each(?)))
    ORDER BY c.accessed_at, c.id`, [new Date().toISOString(), idList([...protectedCardIds, ...pendingCards]), pendingNotes, idList(pendingVariants)]);
  let freedBytes = 0;
  const evicted: string[] = [];
  const noteIds = new Set<string>();
  for (const [id, noteId, bytes] of candidates) {
    if (freedBytes >= Math.max(0, bytesToFree)) break;
    freedBytes += bytes as number;
    evicted.push(id as string);
    noteIds.add(noteId as string);
  }
  if (!evicted.length) return { freedBytes, evictedCount: 0 };
  await session.all("UPDATE cards SET body = NULL, resident = 0 WHERE id IN (SELECT value FROM json_each(?))", [idList(evicted)]);
  await session.all("DELETE FROM variants WHERE card_id IN (SELECT value FROM json_each(?))", [idList(evicted)]);
  const unused = idList((await session.all(`SELECT id, length(body) FROM notes WHERE body IS NOT NULL AND id IN (SELECT value FROM json_each(?))
    AND NOT EXISTS (SELECT 1 FROM cards WHERE note_id = notes.id AND body IS NOT NULL)`, [idList(noteIds)])).map(([id, bytes]) => {
    freedBytes += bytes as number;
    return id as string;
  }));
  await session.all("UPDATE notes SET body = NULL, body_revision = NULL WHERE id IN (SELECT value FROM json_each(?))", [unused]);
  return { freedBytes, evictedCount: evicted.length };
}

export async function deckBodyResidency(session: SqlSession, deckId: string): ReturnType<WorkspaceRepository["getDeckBodyResidencySummary"]> {
  const rows = await session.all(`SELECT CASE WHEN ${BODY_IS_CURRENT} THEN c.resident ELSE 0 END, count(*) FROM cards c LEFT JOIN notes n ON n.id = c.note_id WHERE c.deck_id = ? GROUP BY 1`, [deckId]);
  const counts = new Map(rows.map(([state, count]) => [state, count as number]));
  return { total: [...counts.values()].reduce((sum, count) => sum + count, 0), cached: counts.get(RESIDENT.cached) ?? 0, downloaded: counts.get(RESIDENT.downloaded) ?? 0 };
}

export const clearOfflineManifest = async (session: SqlSession, deckId: string) => { await session.all("DELETE FROM offline_manifests WHERE deck_id = ?", [deckId]); };

export async function appendOfflineManifest(session: SqlSession, deckId: string, cards: OfflineCardManifestEntry[], media: OfflineMediaManifestEntry[], { reset = false } = {}) {
  if (reset) await clearOfflineManifest(session, deckId);
  await session.run("INSERT INTO offline_manifests(deck_id, kind, id, body) VALUES(?, ?, ?, ?) ON CONFLICT(deck_id, kind, id) DO UPDATE SET body = excluded.body", [
    ...cards.map((card) => [deckId, "card", card.id, JSON.stringify(card)]),
    ...media.map((entry) => [deckId, "media", entry.sha1, JSON.stringify(entry)]),
  ]);
}

export async function readOfflineManifest(session: SqlSession, deckId: string) {
  const rows = await session.all("SELECT kind, body FROM offline_manifests WHERE deck_id = ? ORDER BY kind, id", [deckId]);
  const ofKind = <T>(kind: string) => rows.filter((row) => row[0] === kind).map((row) => JSON.parse(row[1] as string) as T);
  return { cards: ofKind<OfflineCardManifestEntry>("card"), media: ofKind<OfflineMediaManifestEntry>("media") };
}

export async function removeOfflineDeck(session: SqlSession, deckId: string) {
  await session.all("DELETE FROM offline_decks WHERE deck_id = ?", [deckId]);
  await clearOfflineManifest(session, deckId);
  await session.all("UPDATE cards SET resident = 1 WHERE deck_id = ? AND resident = 2", [deckId]);
}
