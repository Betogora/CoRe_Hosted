import type { SyncOutboxMutation } from "../syncEngine.ts";
import { changedFields } from "#core/coreModel.ts";
import type { ReplicaStatus } from "#core/workspaceReplica.ts";
import { reviewPayload, outboxTarget, identified, entityPayload, planOutbox, rebased, type OutboxMutationInput, type OutboxChanges, type RevisionConfirmation } from "./outboxMutations.ts";
import { readMeta } from "./replicaRows.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";

export async function readOutbox(session: SqlSession): Promise<OutboxChanges["put"]> {
  return (await session.all("SELECT seq, body FROM outbox ORDER BY seq")).map(([seq, body]) => [seq as number, JSON.parse(body as string) as SyncOutboxMutation]);
}

export async function removeMutations(session: SqlSession, ids: readonly string[], changes: OutboxChanges) {
  if (!ids.length) return;
  await session.all("DELETE FROM outbox WHERE id IN (SELECT value FROM json_each(?))", [idList(ids)]);
  changes.removed.push(...ids);
}

/** The waiting removals of cards whose content no longer asks for them; the cloud carries them out with that content. */
export async function promptRemovals(session: SqlSession): Promise<Array<{ mutation: SyncOutboxMutation; noteId: string; promptKey: string }>> {
  const rows = await session.all("SELECT body FROM outbox WHERE target >= 'entity-mutation:cards:' AND target < 'entity-mutation:cards;' AND json_extract(body, '$.payload.promptGone') IS NOT NULL");
  return rows.map(([body]) => {
    const mutation = JSON.parse(body as string) as SyncOutboxMutation;
    return { mutation, ...entityPayload(mutation).promptGone! };
  });
}

/**
 * A removal reaches as far as this device knew the account: until the catalog is complete, as far as the bootstrap, and
 * not beyond a change it passed over.
 */
async function withSeenCatalog(session: SqlSession, inputs: readonly OutboxMutationInput[]) {
  const isRemoval = ({ payload }: OutboxMutationInput) => {
    const { tombstone, promptGone } = entityPayload({ payload: payload ?? {} });
    return tombstone && !promptGone;
  };
  if (!inputs.some(isRemoval)) return inputs;
  const { catalogCompleteness, catalogCursor, catalogServerCursor, passedOver } = (await readMeta<ReplicaStatus>(session, "replicaStatus"))!;
  const seen = Math.min(catalogCompleteness === "complete" ? catalogCursor : Math.max(catalogCursor, catalogServerCursor), passedOver?.since ?? Infinity);
  return inputs.map((input) => isRemoval(input) ? { ...input, payload: { ...input.payload, seen } } : input);
}

/**
 * What a removed entity had not sent yet. Its removal takes that along and leaves the outbox, but an undo still has to
 * send it. In memory, because the undo is as well.
 */
const unsentAtRemoval = new Map<string, Record<string, unknown>>();

function withUnsentAtRemoval(inputs: readonly OutboxMutationInput[]) {
  return inputs.map((input) => {
    const unsent = input.baseRevision === 0 && unsentAtRemoval.get(outboxTarget(input));
    return unsent ? { ...input, payload: { ...input.payload, base: { ...entityPayload({ payload: input.payload! }).base, ...unsent } } } : input;
  });
}

function rememberUnsentAtRemoval(mutations: readonly SyncOutboxMutation[]) {
  for (const mutation of mutations) {
    const { tombstone, base } = entityPayload(mutation);
    if (!tombstone) continue;
    if (base && Object.keys(base).length) unsentAtRemoval.set(outboxTarget(mutation), base);
    else unsentAtRemoval.delete(outboxTarget(mutation));
  }
}

/** Returns the ids of the stored mutations. */
export async function stageMutations(session: SqlSession, userId: string, inputs: readonly OutboxMutationInput[], changes: OutboxChanges): Promise<string[]> {
  if (!inputs.length) return [];
  const withIds = identified(withUnsentAtRemoval(await withSeenCatalog(session, inputs)));
  const targets = idList(withIds.map(outboxTarget));
  const pending = new Map((await session.all("SELECT target, body FROM outbox WHERE target IN (SELECT value FROM json_each(?))", [targets]))
    .map(([target, body]) => [target as string, JSON.parse(body as string) as SyncOutboxMutation]));
  const { removed, put } = planOutbox(userId, withIds, (target) => pending.get(target));
  rememberUnsentAtRemoval(put);
  await removeMutations(session, removed, changes);
  const [[last]] = await session.all("SELECT coalesce(max(seq), 0) FROM outbox");
  const rows = put.map((mutation, index) => [(last as number) + index + 1, mutation] as [number, SyncOutboxMutation]);
  await session.run("INSERT INTO outbox(seq, id, target, review_card, review_variant, body) VALUES(?, ?, ?, ?, ?, ?)", rows.map(([seq, mutation]) => {
    const review = reviewPayload(mutation);
    return [seq, mutation.id, outboxTarget(mutation), review?.card.id ?? null, review?.variant?.id ?? null, JSON.stringify(mutation)];
  }));
  changes.put.push(...rows);
  return put.map((mutation) => mutation.id);
}

export async function updateMutations(session: SqlSession, rows: ReadonlyArray<[number, SyncOutboxMutation]>, changes: OutboxChanges) {
  if (!rows.length) return;
  await session.run("UPDATE outbox SET body = ? WHERE seq = ?", rows.map(([seq, mutation]) => [JSON.stringify(mutation), seq]));
  changes.put.push(...rows);
}

export async function markMutationsFailed(session: SqlSession, ids: readonly string[], lastError: string | null, changes: OutboxChanges) {
  const rows = await session.all("SELECT seq, body FROM outbox WHERE id IN (SELECT value FROM json_each(?))", [idList(ids)]);
  await updateMutations(session, rows.map(([seq, body]) => {
    const mutation = JSON.parse(body as string) as SyncOutboxMutation;
    return [seq as number, { ...mutation, retryCount: mutation.retryCount + 1, lastError }];
  }), changes);
}

/** `sent` holds the values the cloud took over; what the change since then differs in is now its base. */
export async function confirmMutationRevisions(session: SqlSession, confirmations: readonly RevisionConfirmation[], sent: ReadonlyMap<string, unknown>, changes: OutboxChanges) {
  const byTarget = new Map(confirmations.map((confirmed) => [outboxTarget({ type: "entity-mutation", table: confirmed.table, entityId: confirmed.entityId }), confirmed]));
  const rows = await session.all("SELECT seq, target, body FROM outbox WHERE target IN (SELECT value FROM json_each(?))", [idList(byTarget.keys())]);
  const successors = rows.flatMap(([seq, target, body]) => {
    const confirmed = byTarget.get(target as string)!;
    const next = rebased(JSON.parse(body as string) as SyncOutboxMutation, confirmed);
    return next ? [{ seq: seq as number, next, confirmedValue: sent.get(confirmed.id) }] : [];
  });
  const values = await readEntities(session, successors.map(({ next }) => next));
  await updateMutations(session, successors.map(({ seq, next, confirmedValue }) => {
    const value = values.get(next.id);
    if (!confirmedValue || !value || !isMergeTable(next.table)) return [seq, next];
    return [seq, { ...next, payload: { ...entityPayload(next), base: changedFields(next.table, confirmedValue as never, value as never) } }];
  }), changes);
}

export const ENTITY_TABLES = { decks: "decks", notes: "notes", cards: "cards", card_variants: "variants" } as const;
const isMergeTable = (table: string | null): table is keyof typeof ENTITY_TABLES => Object.hasOwn(ENTITY_TABLES, table ?? "");
const BODY_TABLES: Record<string, [table: string, key: string]> = {
  ...Object.fromEntries(Object.entries(ENTITY_TABLES).map(([name, table]) => [name, [table, "id"]])),
  review_events: ["review_events", "id"],
  note_type_sources: ["note_type_sources", "id"],
  note_sources: ["note_sources", "note_id"],
};

/** The bodies a sync sends for these changes; a removal or a vanished entity has none. */
export async function readEntities(session: SqlSession, mutations: ReadonlyArray<Pick<SyncOutboxMutation, "id" | "table" | "entityId">>) {
  const entities = new Map<string, unknown>();
  const byTable = new Map<string, typeof mutations[number][]>();
  for (const mutation of mutations) {
    if (!BODY_TABLES[mutation.table ?? ""]) continue;
    const group = byTable.get(mutation.table!);
    if (group) group.push(mutation);
    else byTable.set(mutation.table!, [mutation]);
  }
  for (const [name, wanted] of byTable) {
    const [table, key] = BODY_TABLES[name];
    const bodies = new Map((await session.all(`SELECT ${key}, body FROM ${table} WHERE body IS NOT NULL AND ${key} IN (SELECT value FROM json_each(?))`, [idList(wanted.map((mutation) => mutation.entityId!))])).map(([id, body]) => [id as string, body as string]));
    for (const mutation of wanted) if (bodies.has(mutation.entityId!)) entities.set(mutation.id, JSON.parse(bodies.get(mutation.entityId!)!));
  }
  return entities;
}

type EntityTable = keyof typeof ENTITY_TABLES | "note_type_sources";

/** The pending change of each of these entities: its own, else the latest answer or take-back that changes it. */
export async function pendingMutations(session: SqlSession, table: EntityTable, ids: Iterable<string>): Promise<Map<string, SyncOutboxMutation>> {
  const list = idList(ids);
  const result = new Map<string, SyncOutboxMutation>();
  const add = async (sql: string, params: string[]) => {
    for (const [id, body] of await session.all(sql, params)) result.set(id as string, JSON.parse(body as string) as SyncOutboxMutation);
  };
  const reviewColumn = table === "cards" ? "review_card" : table === "card_variants" ? "review_variant" : null;
  if (reviewColumn) await add(`SELECT ${reviewColumn}, body FROM outbox WHERE ${reviewColumn} IN (SELECT value FROM json_each(?)) ORDER BY seq`, [list]);
  await add("SELECT e.value, o.body FROM json_each(?) e JOIN outbox o ON o.target = 'entity-mutation:' || ? || ':' || e.value", [list, table]);
  return result;
}

/** Every entity of a table with a pending change, answers included. */
export async function pendingIdsOfTable(session: SqlSession, table: EntityTable): Promise<Set<string>> {
  const prefix = `entity-mutation:${table}:`;
  const rows = await session.all("SELECT substr(target, ?) FROM outbox WHERE target >= ? AND target < ?", [prefix.length + 1, prefix, `${prefix}\uffff`]);
  if (table === "cards") rows.push(...await session.all("SELECT DISTINCT review_card FROM outbox WHERE review_card IS NOT NULL"));
  return new Set(rows.map(([id]) => id as string));
}
