import { changedFields, createNoteCard, deriveNotePromptKeys, mergeEntity, type MergeTable, type ShelvedText } from "#core/coreModel.ts";
import type { Card, CardVariant, Deck, Note } from "#core/coreTypes.ts";
import { stableId } from "#core/ids.ts";
import type { SyncOutboxMutation } from "../syncEngine.ts";
import { insertEntityMutation, SYNC_MUTATION_TYPES, tombstoneMutation } from "../syncMutationPlanner.ts";
import { applyCloudDecks, pendingDeckRemovals, reloadNotes, putDecks, type ReplicaWrite } from "./replicaCatalog.ts";
import { entityPayload, outboxTarget, type OutboxMutationInput } from "./outboxMutations.ts";
import { ENTITY_TABLES, promptRemovals, removeMutations, stageMutations, updateMutations } from "./replicaOutbox.ts";
import { deleteAbandonedNotes, deleteCards, editedCardEntry, putCards, putNotes, putVariants, readCards, readEntries } from "./replicaRows.ts";
import { applyCatalogChanges, type CatalogChange } from "./replicaStudyOverview.ts";
import { idList } from "./sqlDatabase.ts";

/** The cloud holds another version of an entity than the change of this device was made on. */
export interface CloudVersion {
  table: MergeTable;
  /** The entity this device sent; the cloud's has another id when another device created the same card. */
  entityId: string;
  entity: Deck | Note | Card | CardVariant;
  /** False when a deleted card's content no longer asks for it. */
  promptExists: boolean;
  /** Where the cards of a deleted content were; this device may have dropped its own already. */
  deckId?: string;
}

/** Card bodies written outside an edit enter the catalog and its summaries. */
export async function putMergedCards(write: ReplicaWrite, cards: readonly Card[]) {
  const before = await readEntries(write, cards.map((card) => card.id));
  const written = cards.map((card) => ({ card, entry: editedCardEntry(card, before.get(card.id)) }));
  await putCards(write, written);
  await applyCatalogChanges(write, written.map(({ card, entry }): CatalogChange => ({ before: before.get(card.id) ?? null, after: entry })));
  for (const card of cards) write.changes.cardIds.add(card.id);
}

async function dropCards(write: ReplicaWrite, cardIds: readonly string[]) {
  const before = await readEntries(write, cardIds);
  await deleteCards(write, cardIds);
  await applyCatalogChanges(write, [...before.values()].map((entry): CatalogChange => ({ before: entry, after: null })));
  for (const id of cardIds) write.changes.cardIds.add(id);
}

async function dropEntity(write: ReplicaWrite, table: MergeTable, id: string) {
  if (table === "decks") await applyCloudDecks(write, [{ id, deletedAt: "deleted" } as Deck]);
  else if (table === "cards") await dropCards(write, [id]);
  else if (table === "card_variants") {
    const [row] = await write.all("DELETE FROM variants WHERE id = ? RETURNING card_id", [id]);
    if (row) await putMergedCards(write, [...(await readCards(write, [row[0] as string])).values()]);
  } else {
    // A card with a change of its own is decided by itself and may bring the content back.
    await dropCards(write, (await write.all("SELECT id FROM cards WHERE note_id = ? AND NOT EXISTS (SELECT 1 FROM outbox WHERE target = 'entity-mutation:cards:' || cards.id)", [id])).map(([cardId]) => cardId as string));
    await write.all("UPDATE notes SET deleted = 1, body = NULL WHERE id = ?", [id]);
    write.changes.noteIds.add(id);
  }
}

/** A card another device created for the same prompt takes over the answers, variants and changes of this device's card. */
async function moveToCard(write: ReplicaWrite, fromId: string, card: Card) {
  await write.all("UPDATE variants SET card_id = ?, body = json_set(body, '$.cardId', ?) WHERE card_id = ?", [card.id, card.id, fromId]);
  await write.all("UPDATE review_events SET card_id = ?, body = json_set(body, '$.cardId', ?) WHERE card_id = ?", [card.id, card.id, fromId]);
  const waiting = await write.all("UPDATE outbox SET review_card = ?, body = json_set(body, '$.payload.card.id', ?, '$.payload.event.cardId', ?) WHERE review_card = ? RETURNING seq, body", [card.id, card.id, card.id, fromId]);
  write.changes.put.push(...waiting.map(([seq, body]): [number, SyncOutboxMutation] => [seq as number, JSON.parse(body as string)]));
  await dropCards(write, [fromId]);
}

/** Cards follow the prompts of a merged content; a prompt of the other device brings its card with the next pull, unless that device deleted the content. */
async function mergeNoteCards(write: ReplicaWrite, local: Note, remote: Note, merged: Note, cloudDeckId: string | undefined, removedByPrompt: ReadonlyMap<string, SyncOutboxMutation>, notesToReload: Set<string>): Promise<OutboxMutationInput[]> {
  const ids = (await write.all("SELECT id FROM cards WHERE note_id = ?", [local.id])).map(([id]) => id as string);
  const cards = [...(await readCards(write, ids)).values()];
  const wanted = new Set(deriveNotePromptKeys(merged.content));
  const gone = cards.filter((card) => !wanted.has(card.promptKey));
  await dropCards(write, gone.map((card) => card.id));
  const remoteKeys = new Set(deriveNotePromptKeys(remote.content));
  // The cloud removed this device's card together with its prompt, which the merged content asks for again.
  const revived = cards.filter((card) => wanted.has(card.promptKey) && !remoteKeys.has(card.promptKey));
  const known = new Set([...cards.map((card) => card.promptKey), ...deriveNotePromptKeys(local.content), ...(remote.deletedAt ? [] : remoteKeys)]);
  const deckId = cards[0]?.deckId ?? cloudDeckId;
  const created = deckId ? [...wanted].filter((key) => !known.has(key)).map((key) => createNoteCard(merged, deckId, key, merged.updatedAt)) : [];
  if (created.length) await putMergedCards(write, created);
  const kept = [...wanted].flatMap((key) => removedByPrompt.get(`${local.id} ${key}`) ?? []);
  await removeMutations(write, kept.map((mutation) => mutation.id), write.changes);
  if (kept.length) notesToReload.add(local.id);
  return [
    ...gone.map((card) => tombstoneMutation("cards", card, undefined, undefined, { promptGone: { noteId: card.noteId, promptKey: card.promptKey } })),
    ...revived.map((card): OutboxMutationInput => ({ type: SYNC_MUTATION_TYPES.entityMutation, table: "cards", entityId: card.id, baseRevision: card.revision, payload: { base: { deletedAt: merged.updatedAt } } })),
    ...created.map((card) => insertEntityMutation("cards", card.id)),
  ];
}

/**
 * An edited content, card or variant returns after another device deleted it; a deleted deck only for what was put into
 * it. What learning leaves behind is no edit: a variant by the AI, or the note that a card cannot be rephrased.
 */
function survivesDeletion(version: CloudVersion, mutation: SyncOutboxMutation, local: Deck | Note | Card | CardVariant, deletedAt: string) {
  const base = entityPayload(mutation).base ?? {};
  // A row sent before the deletion whose answer got lost is no new one; a card both devices created is this one's own.
  const createdSince = mutation.baseRevision === null
    && (Date.parse(local.updatedAt) > Date.parse(deletedAt) || Date.parse(local.createdAt) !== Date.parse(version.entity.createdAt));
  if (version.table === "decks") return createdSince || "parentDeckId" in base || "deletedAt" in base;
  const { generationSource, editedAt } = version.table === "card_variants" ? (local as CardVariant).meta : {};
  const generated = generationSource === "ai_generated" && !editedAt;
  return version.promptExists && (createdSince && !generated || Object.keys(base).some((key) => key !== "variantRefusal"));
}

/** The card's own change is sent before its variants' and would take them along. */
async function editedVariantWaits(write: ReplicaWrite, version: CloudVersion, deletedAt: string) {
  const waiting = await write.all("SELECT v.body, o.body FROM variants v JOIN outbox o ON o.target = 'entity-mutation:card_variants:' || v.id WHERE v.card_id = ?", [version.entityId]);
  return waiting.some(([variant, mutation]) => survivesDeletion({ ...version, table: "card_variants" }, JSON.parse(mutation as string), JSON.parse(variant as string), deletedAt));
}

const shelvedMutation = (table: MergeTable, entityId: string, { field, text }: ShelvedText): OutboxMutationInput => {
  const id = stableId(JSON.stringify([table, entityId, field, text]));
  return { type: SYNC_MUTATION_TYPES.shelvedText, table: "sync_conflicts", entityId: id, payload: { entityTable: table, entityId, field, text } };
};

/**
 * Brings the waiting changes of these entities onto the cloud's versions. What still differs is sent again; a change the
 * cloud already holds, or one to something another device deleted for good, ends here. Returns the changes to send again.
 */
export async function applyCloudVersions(write: ReplicaWrite, versions: readonly CloudVersion[]): Promise<string[]> {
  const mutationIds: string[] = [];
  const notesToReload = new Set<string>();
  const removals = versions.some((version) => version.table === "notes") ? await promptRemovals(write) : [];
  const removedByPrompt = new Map(removals.map(({ mutation, noteId, promptKey }) => [`${noteId} ${promptKey}`, mutation]));
  for (const version of versions) {
    const { table, entityId } = version;
    const [waiting] = await write.all("SELECT seq, body FROM outbox WHERE target = ?", [outboxTarget({ type: "entity-mutation", table, entityId })]);
    if (!waiting) continue;
    const mutation = JSON.parse(waiting[1] as string) as SyncOutboxMutation;
    if (entityPayload(mutation).tombstone) continue;
    const [stored] = table === "cards" ? [...(await readCards(write, [entityId])).values()]
      : (await write.all(`SELECT body FROM ${ENTITY_TABLES[table]} WHERE body IS NOT NULL AND id = ?`, [entityId])).map(([body]) => JSON.parse(body as string) as Deck | Note | CardVariant);
    const remote = version.entity;
    const deletedAt = remote.deletedAt;
    if (!stored || deletedAt && !survivesDeletion(version, mutation, stored, deletedAt) && !(table === "cards" && await editedVariantWaits(write, version, deletedAt))) {
      await removeMutations(write, [mutation.id], write.changes);
      if (deletedAt) await dropEntity(write, table, entityId);
      continue;
    }
    // Its own time: an answer since then moves the card's as well.
    const localIsNewer = Date.parse(mutation.createdAt) > Date.parse(remote.updatedAt);
    const mergeBase = { ...entityPayload(mutation).base };
    // The cloud has the card in a deck this device removed without knowing that; it stays where this device has it.
    if (table === "cards" && (await pendingDeckRemovals(write)).has((remote as Card).deckId)) mergeBase.deckId = (remote as Card).deckId;
    const { merged: values, shelved } = mergeEntity(table, { base: mergeBase, local: stored as never, remote: remote as never, localIsNewer });
    const base = { ...changedFields(table, remote as never, values as never), ...(deletedAt ? { deletedAt } : {}) };
    const differs = Object.keys(base).length > 0;
    const merged = { ...values, updatedAt: differs ? stored.updatedAt : remote.updatedAt, revision: remote.revision + (differs ? 1 : 0) } as Deck | Note | Card | CardVariant;

    if (table === "cards" && remote.id !== entityId) {
      await moveToCard(write, entityId, remote as Card);
      notesToReload.add((remote as Card).noteId);
    }
    const staged: OutboxMutationInput[] = shelved.map((text) => shelvedMutation(table, remote.id, text));
    if (table === "decks") await putDecks(write, [merged as Deck]);
    else if (table === "notes") {
      await putNotes(write, [merged as Note]);
      write.changes.noteIds.add(entityId);
      staged.push(...await mergeNoteCards(write, stored as Note, remote as Note, merged as Note, version.deckId, removedByPrompt, notesToReload));
    } else {
      const reviewColumn = table === "cards" ? "review_card" : "review_variant";
      const answered = (await write.all(`SELECT 1 FROM outbox WHERE ${reviewColumn} = ? LIMIT 1`, [remote.id])).length > 0;
      if (table === "cards") {
        const [local, cloud] = [stored as Card, remote as Card];
        const { study, studyRevision } = answered || local.studyRevision > cloud.studyRevision ? local : cloud;
        const variants = (await write.all("SELECT body FROM variants WHERE card_id = ?", [remote.id])).map(([body]) => JSON.parse(body as string) as CardVariant);
        await putMergedCards(write, [{ ...merged as Card, study, studyRevision, variants }]);
      } else {
        const variant = merged as CardVariant;
        await putVariants(write, [answered ? { ...variant, performance: (stored as CardVariant).performance } : variant]);
        await putMergedCards(write, [...(await readCards(write, [variant.cardId])).values()]);
      }
    }

    if (!differs) await removeMutations(write, [mutation.id], write.changes);
    else if (remote.id === entityId) {
      await updateMutations(write, [[waiting[0] as number, { ...mutation, baseRevision: remote.revision, payload: { base } }]], write.changes);
      mutationIds.push(mutation.id);
    } else {
      await removeMutations(write, [mutation.id], write.changes);
      staged.push({ type: "entity-mutation", table, entityId: remote.id, baseRevision: remote.revision, payload: { base } });
    }
    mutationIds.push(...await stageMutations(write, write.userId, staged, write.changes));
  }
  await deleteAbandonedNotes(write);
  await reloadNotes(write, notesToReload);
  return mutationIds;
}

/**
 * Answers to a card neither this device nor the cloud has any more: it was created and removed again before it was ever
 * sent, so nothing is left to count them for; its removal may still wait. Returns the ids of those answers.
 */
export async function forgetAnswersOfGoneCards(write: ReplicaWrite, mutationIds: readonly string[]) {
  const ids = (await write.all(`SELECT o.id FROM outbox o WHERE o.id IN (SELECT value FROM json_each(?)) AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.id = o.review_card)
    AND NOT EXISTS (SELECT 1 FROM outbox e WHERE e.target = 'entity-mutation:cards:' || o.review_card AND json_extract(e.body, '$.payload.tombstone') IS NULL)`, [idList(mutationIds)])).map(([id]) => id as string);
  await removeMutations(write, ids, write.changes);
  return ids;
}
