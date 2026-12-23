import type { Card, CardStudyState, CardVariant, ReviewEvent } from "#core/coreTypes.ts";
import type { SyncOutboxMutation } from "../syncEngine.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";

/** A local change for the cloud; the outbox adds identity, account and retry bookkeeping. */
export interface OutboxMutationInput {
  type: string;
  table?: string | null;
  entityId?: string | null;
  baseRevision?: number | null;
  payload?: object;
  /** Only for mutations whose id the cloud recognizes again, such as an answer. */
  id?: string;
  createdAt?: string;
}

type ReviewPayload = { event: ReviewEvent; card: { id: string; study: CardStudyState; updatedAt: string }; variant: { id: string } | null };

/** An answer, or its take-back, as the study session decided it. */
export interface StudyAnswer {
  event: ReviewEvent;
  deckId: string;
  /** The card after the change; only its study state is taken over. */
  card: Card;
  /** The shown variant after the change; only its performance is taken over. */
  variant: CardVariant | null;
  takenBack: boolean;
  at: string;
}

/** Built once for memory and database, so both hold the same mutation. */
export const answerMutation = ({ event, card, variant, takenBack, at }: StudyAnswer): OutboxMutationInput => ({
  id: takenBack ? `review_undo_${event.id}` : `review_${event.id}`,
  type: takenBack ? "review-undo" : "review-atomic",
  table: "review_events",
  entityId: event.id,
  payload: {
    event,
    card: { id: card.id, study: card.study, updatedAt: card.updatedAt },
    variant: variant ? { id: variant.id, performance: variant.performance, updatedAt: variant.updatedAt } : null,
  },
  createdAt: at,
});

/** An answer and its take-back both carry the event, the card and the variant they change. */
export const reviewPayload = (mutation: Pick<SyncOutboxMutation, "type" | "payload">) => (
  mutation.type === "review-atomic" || mutation.type === "review-undo" ? mutation.payload as ReviewPayload : null
);

export const outboxTarget = (mutation: Pick<OutboxMutationInput, "type" | "table" | "entityId">) => (
  mutation.type === "profile-patch" ? "profile" : `${mutation.type}:${mutation.table ?? null}:${mutation.entityId ?? null}`
);

const mutationId = () => `mutation_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/** Fixes id and time of a change, so that applying it in memory and in the database yields the same mutation. */
export const identified = (inputs: readonly OutboxMutationInput[]) => inputs.map((input) => ({
  ...input, id: input.id ?? mutationId(), createdAt: input.createdAt ?? new Date().toISOString(),
}));

/**
 * The mutations to store for new changes and the pending ones they replace: one per target. A change replacing a pending
 * change of its entity builds on the same cloud revision, as the cloud has seen neither; a replaced insert so stays an
 * insert.
 */
export function planOutbox(userId: string, inputs: ReadonlyArray<ReturnType<typeof identified>[number]>, pending: (target: string) => SyncOutboxMutation | undefined) {
  const planned = new Map<string, SyncOutboxMutation>();
  const removed = new Set<string>();
  for (const input of inputs) {
    const target = outboxTarget(input);
    const replaced = planned.get(target) ?? pending(target);
    if (replaced && !planned.delete(target)) removed.add(replaced.id);
    planned.set(target, {
      id: input.id,
      userId,
      deviceId: null,
      type: input.type,
      table: input.table ?? null,
      entityId: input.entityId ?? null,
      baseRevision: replaced?.type === "entity-mutation" ? replaced.baseRevision : input.baseRevision ?? null,
      payload: input.payload ?? {},
      createdAt: input.createdAt,
      flushedAt: null,
      retryCount: 0,
      lastError: null,
    });
  }
  return { removed: [...removed], put: [...planned.values()] };
}

/** Outbox rows a write stored (with their order) and removed; the main thread's copy follows them. */
export interface OutboxChanges {
  put: Array<[seq: number, mutation: SyncOutboxMutation]>;
  removed: string[];
}

export async function readOutbox(session: SqlSession): Promise<OutboxChanges["put"]> {
  return (await session.all("SELECT seq, body FROM outbox ORDER BY seq")).map(([seq, body]) => [seq as number, JSON.parse(body as string) as SyncOutboxMutation]);
}

export async function removeMutations(session: SqlSession, ids: readonly string[], changes: OutboxChanges) {
  if (!ids.length) return;
  await session.all("DELETE FROM outbox WHERE id IN (SELECT value FROM json_each(?))", [idList(ids)]);
  changes.removed.push(...ids);
}

export async function stageMutations(session: SqlSession, userId: string, inputs: readonly OutboxMutationInput[], changes: OutboxChanges) {
  if (!inputs.length) return;
  const withIds = identified(inputs);
  const targets = idList(withIds.map(outboxTarget));
  const pending = new Map((await session.all("SELECT target, body FROM outbox WHERE target IN (SELECT value FROM json_each(?))", [targets]))
    .map(([target, body]) => [target as string, JSON.parse(body as string) as SyncOutboxMutation]));
  const { removed, put } = planOutbox(userId, withIds, (target) => pending.get(target));
  await removeMutations(session, removed, changes);
  const [[last]] = await session.all("SELECT coalesce(max(seq), 0) FROM outbox");
  const rows = put.map((mutation, index) => [(last as number) + index + 1, mutation] as [number, SyncOutboxMutation]);
  await session.run("INSERT INTO outbox(seq, id, target, review_card, review_variant, body) VALUES(?, ?, ?, ?, ?, ?)", rows.map(([seq, mutation]) => {
    const review = reviewPayload(mutation);
    return [seq, mutation.id, outboxTarget(mutation), review?.card.id ?? null, review?.variant?.id ?? null, JSON.stringify(mutation)];
  }));
  changes.put.push(...rows);
}

async function updateMutations(session: SqlSession, rows: ReadonlyArray<[number, SyncOutboxMutation]>, changes: OutboxChanges) {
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

export interface RevisionConfirmation { id: string; table: string | null; entityId: string | null; baseRevision: number | null; revision: number }

/**
 * A change made while its predecessor was being sent replaced it and kept its base revision; once the cloud confirms the
 * predecessor's revision, the change builds on that one.
 */
export const rebased = (successor: SyncOutboxMutation | undefined, confirmed: RevisionConfirmation) => (
  !successor || successor.id === confirmed.id || successor.baseRevision !== confirmed.baseRevision ? null : { ...successor, baseRevision: confirmed.revision }
);

export async function confirmMutationRevisions(session: SqlSession, confirmations: readonly RevisionConfirmation[], changes: OutboxChanges) {
  const byTarget = new Map(confirmations.map((confirmed) => [outboxTarget({ type: "entity-mutation", table: confirmed.table, entityId: confirmed.entityId }), confirmed]));
  const rows = await session.all("SELECT seq, target, body FROM outbox WHERE target IN (SELECT value FROM json_each(?))", [idList(byTarget.keys())]);
  await updateMutations(session, rows.flatMap(([seq, target, body]) => {
    const next = rebased(JSON.parse(body as string) as SyncOutboxMutation, byTarget.get(target as string)!);
    return next ? [[seq as number, next] as [number, SyncOutboxMutation]] : [];
  }), changes);
}

type EntityTable = "decks" | "notes" | "cards" | "card_variants" | "note_type_sources";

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
