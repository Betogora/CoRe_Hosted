import type { NoteTextIndex } from "#core/coreModel.ts";
import type { Card, CardVariant, Note } from "#core/coreTypes.ts";
import type { NoteGraph } from "#core/workspaceReplica.ts";
import { planNoteGraphMutations } from "../syncMutationPlanner.ts";
import type { NoteGraphChange } from "../workspaceRepository.ts";
import { reloadNotes, touchShell, type ReplicaWrite } from "./replicaCatalog.ts";
import { pendingIdsOfTable, stageMutations } from "./replicaOutbox.ts";
import { deleteAbandonedNotes, deleteCards, editedCardEntry, putCards, putNotes, putVariants, readCards, readEntries, readNotes } from "./replicaRows.ts";
import { applyCatalogChanges, type CatalogChange } from "./replicaStudyOverview.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";

const later = (left: string, right: string) => Date.parse(right) > Date.parse(left) ? right : left;

/** Same input object, same result: an unchanged part keeps its identity on both sides of a change. */
function memoized<T extends object>(map: (value: T) => T) {
  const results = new Map<T, T>();
  return (value: T) => {
    if (!results.has(value)) results.set(value, map(value));
    return results.get(value)!;
  };
}

/**
 * The caller planned its changes on loaded cards, which another tab or the running session may have answered since.
 * Both sides of such a change take over the newer study state, so what the change itself edits stays the same.
 */
async function withStoredStudies(session: SqlSession, changes: readonly NoteGraphChange[]): Promise<readonly NoteGraphChange[]> {
  const loaded = changes.flatMap(({ previous }) => previous?.cards ?? []);
  if (!loaded.length) return changes;
  const revisions = new Map((await session.all("SELECT id, CAST(substr(revisions, instr(revisions, ':') + 1) AS INTEGER) FROM cards WHERE body IS NOT NULL AND id IN (SELECT value FROM json_each(?))", [idList(loaded.map((card) => card.id))])).map(([id, revision]) => [id, revision as number]));
  const answered = await readCards(session, loaded.filter((card) => (revisions.get(card.id) ?? 0) > card.studyRevision).map((card) => card.id));
  if (!answered.size) return changes;
  const storedVariants = new Map([...answered.values()].flatMap((card) => card.variants).map((variant) => [variant.id, variant]));
  const currentVariants = memoized((variants: CardVariant[]) => variants.map((variant) => {
    const stored = storedVariants.get(variant.id);
    return stored ? { ...variant, performance: stored.performance, updatedAt: later(variant.updatedAt, stored.updatedAt) } : variant;
  }));
  const currentCard = memoized((card: Card) => {
    const stored = answered.get(card.id);
    return stored ? { ...card, study: stored.study, studyRevision: stored.studyRevision, updatedAt: later(card.updatedAt, stored.updatedAt), variants: currentVariants(card.variants) } : card;
  });
  const current = (graph: NoteGraph): NoteGraph => ({ note: graph.note, cards: graph.cards.map(currentCard) });
  return changes.map(({ previous, next }) => ({ previous: previous && current(previous), next: current(next) }));
}

/** A removed content that another device's edit brought back stays as it came; taking the removal back would undo that edit. */
async function withoutReturned(session: SqlSession, changes: readonly NoteGraphChange[]) {
  const restored = changes.filter(({ previous, next }) => previous?.note.deletedAt && !next.note.deletedAt).map(({ next }) => next.note.id);
  if (!restored.length) return changes;
  const returned = new Set((await session.all("SELECT id FROM notes WHERE deleted = 0 AND id IN (SELECT value FROM json_each(?))", [idList(restored)])).map(([id]) => id));
  return returned.size ? changes.filter(({ next }) => !returned.has(next.note.id)) : changes;
}

/**
 * Contents, cards, search texts, deck summaries and outbox change together. A card handed back as the same object is not
 * written again. Deleted contents and cards leave the replica; their soft-delete travels through the outbox.
 */
export async function writeNoteGraphs(write: ReplicaWrite, planned: readonly NoteGraphChange[], textOf?: (note: Note) => NoteTextIndex) {
  const changes = await withStoredStudies(write, await withoutReturned(write, planned));
  if (!changes.length) return;
  const updatedAt = new Date().toISOString();
  const entries = changes.flatMap(({ previous, next }) => next.cards.flatMap((card) => {
    const before = previous?.cards.find((candidate) => candidate.id === card.id);
    return before === card && !next.note.deletedAt ? [] : [{ card, before, deleted: Boolean(card.deletedAt || next.note.deletedAt) }];
  }));
  const stored = await readEntries(write, entries.map(({ card }) => card.id));
  const kept = entries.filter((entry) => !entry.deleted).map((entry) => ({ ...entry, entry: editedCardEntry(entry.card, stored.get(entry.card.id)) }));
  const catalogChanges: CatalogChange[] = [
    ...kept.map(({ card, entry }) => ({ before: stored.get(card.id) ?? null, after: entry })),
    ...entries.flatMap(({ card, deleted }) => deleted && stored.has(card.id) ? [{ before: stored.get(card.id)!, after: null }] : []),
  ];

  const notes = changes.filter(({ previous, next }) => previous?.note !== next.note).map(({ next }) => next.note);
  await putNotes(write, notes.filter((note) => !note.deletedAt), textOf);
  const deletedNotes = notes.filter((note) => note.deletedAt);
  if (deletedNotes.length) await write.all("UPDATE notes SET deleted = 1, body = NULL WHERE id IN (SELECT value FROM json_each(?))", [idList(deletedNotes.map((note) => note.id))]);
  await putCards(write, kept);
  // A deleted card's variants left the store, so a restored one writes them again.
  const changedVariants = kept.filter(({ card, before }) => before?.deletedAt || before?.variants !== card.variants);
  await write.run("DELETE FROM variants WHERE card_id = ? AND id NOT IN (SELECT value FROM json_each(?))", changedVariants.filter(({ card, before }) => before ? before.variants.length > 0 : stored.has(card.id)).map(({ card }) => [card.id, idList(card.variants.map((variant) => variant.id))]));
  await putVariants(write, changedVariants.flatMap(({ card, before }) => card.variants.filter((variant) => before?.deletedAt || !before?.variants.includes(variant))));
  await deleteCards(write, entries.filter((entry) => entry.deleted).map(({ card }) => card.id));
  await deleteAbandonedNotes(write);
  await applyCatalogChanges(write, catalogChanges, updatedAt);
  // Once a removal was sent, another device's answers no longer reached this one; the restored cards would keep hiding them.
  const restored = notes.filter((note) => !note.deletedAt && changes.some(({ previous }) => previous?.note.id === note.id && previous.note.deletedAt));
  if (restored.length) {
    const unsent = await pendingIdsOfTable(write, "notes");
    await reloadNotes(write, restored.flatMap(({ id }) => unsent.has(id) ? [] : [id]));
  }
  await stageMutations(write, write.userId, planNoteGraphMutations(changes), write.changes);
  await touchShell(write, updatedAt);
  for (const { card } of entries) write.changes.cardIds.add(card.id);
  for (const note of notes) write.changes.noteIds.add(note.id);
}

/** Writes one changed card unless it or its content changed since the caller loaded them; false asks to load again. */
export async function writeCardIfCurrent(write: ReplicaWrite, change: NoteGraphChange) {
  const { note, cards: [card] } = change.previous!;
  const [storedCard, storedNote] = [(await readCards(write, [card.id])).get(card.id), (await readNotes(write, [note.id])).get(note.id)];
  if (storedCard?.revision !== card.revision || storedCard.studyRevision !== card.studyRevision || storedNote?.revision !== note.revision) return false;
  await writeNoteGraphs(write, [change]);
  return true;
}
