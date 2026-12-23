import type { Deck, Profile } from "#core/coreTypes.ts";
import type { CardCatalogEntry, DeckStudySummary, NoteIndexEntry, OfflineDeckRecord, ReplicaStatus } from "#core/workspaceReplica.ts";
import { catalogNoteFields, pickCatalogNoteFields } from "#core/workspaceReplica.ts";
import { normalizeUiPreferences } from "#core/uiPreferences.ts";
import type { CloudCatalogPage } from "../cloudRepository.ts";
import type { ReplicatedNoteTypeSource } from "../cloudRepositoryValidation.ts";
import type { WorkspaceDeckSummary, WorkspaceShell } from "../workspaceRepository.ts";
import { pendingMutations, type OutboxChanges } from "./replicaOutbox.ts";
import { deleteAbandonedNotes, deleteCards, jsonRows, putEntries, putMeta, putNoteFields, readEntries, readMeta } from "./replicaRows.ts";
import { deckRecord } from "./replicaSnapshot.ts";
import { applyCatalogChanges, putDeckStudySummaries, type CatalogChange } from "./replicaStudyOverview.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";

/** What one transaction changed beyond its rows; the search index and the main thread's copy follow it. */
export interface ReplicaChanges extends OutboxChanges {
  cardIds: Set<string>;
  /** Contents whose text or tags changed; the index reads all their cards again. */
  noteIds: Set<string>;
  decks: boolean;
  profile: Profile | null;
  updatedAt: string | null;
  status: ReplicaStatus | null;
  conflictCardIds: string[] | null;
}

export interface ReplicaWrite extends SqlSession {
  userId: string;
  changes: ReplicaChanges;
}

export const readDecks = async (session: SqlSession) => jsonRows<WorkspaceDeckSummary>(await session.all("SELECT body FROM decks ORDER BY id"));

export async function putDecks(write: ReplicaWrite, decks: ReadonlyArray<Deck | WorkspaceDeckSummary>) {
  if (!decks.length) return;
  write.changes.decks = true;
  await write.run("INSERT INTO decks(id, body) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body", decks.map((deck) => [deck.id, JSON.stringify(deckRecord(deck))]));
}

/** Cloud decks as they are now: a deleted one leaves. */
export async function applyCloudDecks(write: ReplicaWrite, decks: readonly Deck[]) {
  await putDecks(write, decks.filter((deck) => !deck.deletedAt));
  const deleted = decks.filter((deck) => deck.deletedAt);
  if (!deleted.length) return;
  write.changes.decks = true;
  await write.all("DELETE FROM decks WHERE id IN (SELECT value FROM json_each(?))", [idList(deleted.map((deck) => deck.id))]);
}

export async function readShell(session: SqlSession): Promise<WorkspaceShell> {
  const profile = (await readMeta<WorkspaceShell["profile"]>(session, "profile"))!;
  // A profile stored before a UI preference existed lacks it until the next cloud profile replaces it.
  return { version: 6, profile: { ...profile, uiPreferences: normalizeUiPreferences(profile.uiPreferences) }, updatedAt: (await readMeta<string>(session, "updatedAt"))!, decks: await readDecks(session) };
}

export async function touchShell(write: ReplicaWrite, updatedAt: string) {
  write.changes.updatedAt = updatedAt;
  await putMeta(write, { updatedAt });
}

export async function patchReplicaStatus(write: ReplicaWrite, change: (status: ReplicaStatus) => Partial<ReplicaStatus>) {
  const status = (await readMeta<ReplicaStatus>(write, "replicaStatus"))!;
  const next = { ...status, ...change(status) };
  await putMeta(write, { replicaStatus: next });
  write.changes.status = next;
  return next;
}

/** An offline deck with changed cards or contents needs a new download. */
async function outdateDownloads(write: ReplicaWrite, changedDeckIds: () => Promise<Iterable<string>>) {
  const downloads = jsonRows<OfflineDeckRecord>(await write.all("SELECT body FROM offline_decks")).filter((download) => download.state === "available");
  if (!downloads.length) return;
  const changed = new Set(await changedDeckIds());
  await putOfflineDecks(write, downloads.filter((download) => changed.has(download.deckId)).map((download) => ({ ...download, state: "outdated", updatedAt: new Date().toISOString() })));
}

export const putOfflineDecks = (session: SqlSession, records: readonly OfflineDeckRecord[]) => (
  session.run("INSERT INTO offline_decks(deck_id, body) VALUES(?, ?) ON CONFLICT(deck_id) DO UPDATE SET body = excluded.body", records.map((record) => [record.deckId, JSON.stringify({ ...record, id: record.deckId })]))
);

async function applyNotes(write: ReplicaWrite, entries: readonly NoteIndexEntry[]) {
  // A pending local edit keeps its own, newer text until its upload comes back.
  const pending = await pendingMutations(write, "notes", entries.map((entry) => entry.noteId));
  const incoming = entries.filter((entry) => !pending.has(entry.noteId));
  const current = incoming.filter((entry) => !entry.deletedAt);
  await outdateDownloads(write, async () => {
    const revisions = new Map((await write.all("SELECT id, revision FROM notes WHERE id IN (SELECT value FROM json_each(?))", [idList(current.map((entry) => entry.noteId))])).map(([id, revision]) => [id, revision as number]));
    const changed = current.filter((entry) => entry.revision > (revisions.get(entry.noteId) ?? entry.revision));
    return (await write.all("SELECT DISTINCT deck_id FROM cards WHERE note_id IN (SELECT value FROM json_each(?))", [idList(changed.map((entry) => entry.noteId))])).map(([id]) => id as string);
  });
  await putNoteFields(write, current.map((entry) => ({ id: entry.noteId, fields: catalogNoteFields(entry) })));
  for (const entry of current) write.changes.noteIds.add(entry.noteId);
  const deleted = incoming.filter((entry) => entry.deletedAt);
  if (deleted.length) await write.all("UPDATE notes SET deleted = 1 WHERE id IN (SELECT value FROM json_each(?))", [idList(deleted.map((entry) => entry.noteId))]);
}

async function applyCards(write: ReplicaWrite, entries: readonly CardCatalogEntry[], withTexts: boolean) {
  const pending = await pendingMutations(write, "cards", entries.map((entry) => entry.id));
  // A card changed twice within the page counts once, in its last state.
  const incoming = [...new Map(entries.filter((entry) => !pending.has(entry.id)).map((entry) => [entry.id, entry])).values()];
  if (!incoming.length) return;
  const stored = await readEntries(write, incoming.map((entry) => entry.id));
  const changes: CatalogChange[] = [];
  const changedDeckIds = new Set<string>();
  for (const entry of incoming) {
    const before = stored.get(entry.id) ?? null;
    changes.push({ before, after: entry.deletedAt ? null : entry });
    if (entry.deletedAt || !before || before.bodyRevision !== entry.bodyRevision || before.studyRevision !== entry.studyRevision || before.variantRevision !== entry.variantRevision) changedDeckIds.add(entry.deckId);
    write.changes.cardIds.add(entry.id);
  }
  if (withTexts) {
    // A list page carries the preview only, so the full text of the same or a later content revision stays.
    const notes = new Map(incoming.filter((entry) => !entry.deletedAt).map((entry) => [entry.noteId, pickCatalogNoteFields(entry)]));
    const pendingNotes = await pendingMutations(write, "notes", notes.keys());
    await putNoteFields(write, [...notes].filter(([id]) => !pendingNotes.has(id)).map(([id, fields]) => ({ id, fields })), "excluded.revision > notes.revision");
    for (const id of notes.keys()) write.changes.noteIds.add(id);
  }
  await putEntries(write, incoming.filter((entry) => !entry.deletedAt));
  await deleteCards(write, incoming.filter((entry) => entry.deletedAt).map((entry) => entry.id));
  await applyCatalogChanges(write, changes);
  await outdateDownloads(write, async () => changedDeckIds);
}

/**
 * Applies the tables of one catalog delta page in the given order. Account deltas (`keepComplete`) only advance a complete
 * replica, which stays searchable while the pull catches up.
 */
export async function applyCloudCatalogPages(write: ReplicaWrite, pages: readonly CloudCatalogPage[], { keepComplete = false } = {}) {
  for (const page of pages) {
    if (!page.entities.length) continue;
    if (page.table === "decks") {
      const decks = page.entities as Deck[];
      const pending = await pendingMutations(write, "decks", decks.map((deck) => deck.id));
      await applyCloudDecks(write, decks.filter((deck) => !pending.has(deck.id)));
    } else if (page.table === "note_type_sources") {
      const sources = page.entities as ReplicatedNoteTypeSource[];
      const pending = await pendingMutations(write, "note_type_sources", sources.map((source) => source.id));
      const incoming = sources.filter((source) => !pending.has(source.id));
      await write.all("DELETE FROM note_type_sources WHERE id IN (SELECT value FROM json_each(?))", [idList(incoming.filter((source) => source.deletedAt).map((source) => source.id))]);
      await putNoteTypeSources(write, incoming.filter((source) => !source.deletedAt));
    } else if (page.table === "deck_study_summaries") {
      await putDeckStudySummaries(write, page.entities as DeckStudySummary[]);
    } else if (page.table === "notes") {
      await applyNotes(write, page.entities as NoteIndexEntry[]);
    } else {
      await applyCards(write, page.entities as CardCatalogEntry[], page.table === "card_catalog");
    }
  }
  await deleteAbandonedNotes(write);
  await patchReplicaStatus(write, (status) => ({
    catalogCursor: Math.max(status.catalogCursor, ...pages.map((page) => page.cursor)),
    catalogCompleteness: keepComplete && status.catalogCompleteness === "complete" ? "complete" : "partial",
  }));
}

export const putNoteTypeSources = (session: SqlSession, sources: ReadonlyArray<{ id: string; ankiNotetypeId?: string | null }>) => (
  session.run("INSERT INTO note_type_sources(id, anki_id, body) VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET anki_id = excluded.anki_id, body = excluded.body",
    sources.map((source) => [source.id, source.ankiNotetypeId ?? null, JSON.stringify(source)]))
);
