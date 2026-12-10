import type { CardStudyState, ReviewEvent } from "./coreTypes.ts";
import type { SyncOutboxMutation } from "./syncEngine.ts";
import { STORE, mutationId, transactionDone } from "./indexedDbStore.ts";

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

/** Staged mutations are pending at once; `write` stores them in the transaction of the change they describe. */
export interface StagedMutations {
  readonly count: number;
  /** Key of the row holding all staged mutations; null when the only one is stored under its own id. */
  readonly groupId: string | null;
  /** Staged mutations that stay inserts because they replace a pending insert. */
  readonly keptInsertIds: readonly string[];
  /** The rows that held a replaced mutation, without it; called by the write that stores the replacement. */
  releaseReplaced(): OutboxRowWrite[];
  /** After that write failed, the replaced mutations stay stored again. */
  restoreReplaced(): void;
  write(transaction: IDBTransaction): void;
}

/** Replacing a pending insert keeps it an insert; the cloud then matches it to the device's own row. */
export function outboxMutation(userId: string, input: OutboxMutationInput, keepsPendingInsert: boolean): SyncOutboxMutation {
  return {
    id: input.id ?? mutationId(),
    userId,
    deviceId: null,
    type: input.type,
    table: input.table ?? null,
    entityId: input.entityId ?? null,
    baseRevision: keepsPendingInsert ? null : input.baseRevision ?? null,
    payload: keepsPendingInsert ? { ...input.payload, baseRevision: null } : input.payload ?? {},
    createdAt: input.createdAt ?? new Date().toISOString(),
    flushedAt: null,
    retryCount: 0,
    lastError: null,
  };
}

/**
 * One outbox row: a single mutation, or all mutations staged together (a mass action) under one key, so the row costs
 * one write instead of one per card. Sync, replacement and acknowledgement still work per mutation.
 */
export type StoredOutboxRow = SyncOutboxMutation | { id: string; createdAt: string; mutations: SyncOutboxMutation[] };

/** A row to store under its key; null deletes it. */
export type OutboxRowWrite = [key: string, row: StoredOutboxRow | null];

/** The rows of newly staged mutations: one group row under `groupId`, else each under its own id. */
export function stagedOutboxRows(groupId: string | null, mutations: readonly SyncOutboxMutation[]): OutboxRowWrite[] {
  return groupId
    ? [[groupId, { id: groupId, createdAt: mutations[0].createdAt, mutations: [...mutations] }]]
    : mutations.map((mutation) => [mutation.id, mutation]);
}

export function writeOutboxRows(store: IDBObjectStore, rows: readonly OutboxRowWrite[]) {
  for (const [key, row] of rows) {
    if (row) store.put(row);
    else store.delete(key);
  }
}

type ReviewPayload = { event: ReviewEvent; card: { id: string; study: CardStudyState; updatedAt: string }; variant: { id: string } | null };
// An answer and its take-back both carry the event, the card and the variant they change.
const reviewPayload = (mutation: SyncOutboxMutation) => (mutation.type === "review-atomic" || mutation.type === "review-undo" ? mutation.payload as ReviewPayload : null);

export function createReplicaOutbox({ userId, database, outboxRows, enqueueWrite, flushWrites }: {
  userId: string;
  database: IDBDatabase;
  outboxRows: StoredOutboxRow[];
  enqueueWrite: <T>(write: () => Promise<T>) => Promise<T>;
  flushWrites: () => Promise<void>;
}) {
  const pendingOutbox = new Map<string, SyncOutboxMutation>();
  // A replaced mutation stays in its stored row until the write of its replacement runs, so no crash loses both.
  const superseded = new Map<string, SyncOutboxMutation>();
  const groups = new Map<string, { createdAt: string; ids: Set<string> }>();
  const groupOf = new Map<string, string>();
  const addGroup = (id: string, createdAt: string, mutations: readonly SyncOutboxMutation[]) => {
    groups.set(id, { createdAt, ids: new Set(mutations.map((mutation) => mutation.id)) });
    for (const mutation of mutations) groupOf.set(mutation.id, id);
  };
  for (const row of outboxRows) {
    const mutations = "mutations" in row ? row.mutations : [row];
    for (const mutation of mutations) pendingOutbox.set(mutation.id, mutation);
    if ("mutations" in row) addGroup(row.id, row.createdAt, mutations);
  }
  const mutationTargetKey = (mutation: Pick<OutboxMutationInput, "type" | "table" | "entityId">) => (
    mutation.type === "profile-patch" ? "profile" : `${mutation.type}:${mutation.table ?? null}:${mutation.entityId ?? null}`
  );
  const pendingByTarget = new Map<string, SyncOutboxMutation>();
  for (const mutation of pendingOutbox.values()) if (!mutation.flushedAt) pendingByTarget.set(mutationTargetKey(mutation), mutation);
  const rememberPending = (mutation: SyncOutboxMutation) => {
    pendingOutbox.set(mutation.id, mutation);
    if (!mutation.flushedAt) pendingByTarget.set(mutationTargetKey(mutation), mutation);
  };
  const forgetPending = (id: string) => {
    const mutation = pendingOutbox.get(id);
    if (!mutation) return;
    pendingOutbox.delete(id);
    const key = mutationTargetKey(mutation);
    if (pendingByTarget.get(key)?.id === id) pendingByTarget.delete(key);
  };
  const rowKey = (id: string) => groupOf.get(id) ?? id;
  const stored = (id: string) => pendingOutbox.get(id) ?? superseded.get(id);
  /** The rows holding these keys as they are now; null deletes. Taken when the write runs, as writes run in order. */
  const snapshotRows = (keys: Iterable<string>) => [...new Set(keys)].map((key): OutboxRowWrite => {
    const group = groups.get(key);
    if (!group) return [key, stored(key) ?? null];
    const mutations = [...group.ids].flatMap((id) => stored(id) ?? []);
    return [key, mutations.length ? { id: key, createdAt: group.createdAt, mutations } : null];
  });
  const reviewTargetId = (mutation: SyncOutboxMutation, table: string) => {
    const payload = reviewPayload(mutation);
    return table === "cards" ? payload?.card.id
      : table === "card_variants" ? payload?.variant?.id
        : table === "review_events" ? payload?.event.id
          : undefined;
  };
  const pendingEntityMutation = (table: string, entityId: string) => pendingByTarget.get(mutationTargetKey({ type: "entity-mutation", table, entityId }))
    ?? (table === "cards" || table === "card_variants" || table === "review_events"
      ? [...pendingByTarget.values()].reverse().find((mutation) => reviewTargetId(mutation, table) === entityId)
      : undefined);
  const pendingEntityIdsForTable = (table: string) => [...pendingByTarget.values()].flatMap((mutation) => {
    if (mutation.type === "entity-mutation" && mutation.table === table && mutation.entityId) return [mutation.entityId];
    const id = reviewTargetId(mutation, table);
    return id ? [id] : [];
  });
  const pendingEntityMutationIds = (table: string, entityId: string) => [...pendingByTarget.values()]
    .filter((mutation) => mutation.type === "entity-mutation" && mutation.table === table && mutation.entityId === entityId)
    .map((mutation) => mutation.id);

  const stageMutations = (inputs: readonly OutboxMutationInput[]): StagedMutations => {
    const queued: SyncOutboxMutation[] = [];
    const replacedIds: string[] = [];
    const keptInsertIds: string[] = [];
    for (const input of inputs) {
      const targetKey = mutationTargetKey(input);
      const replaced = pendingByTarget.get(targetKey);
      if (replaced) {
        replacedIds.push(replaced.id);
        superseded.set(replaced.id, replaced);
        forgetPending(replaced.id);
      }
      const tombstone = (payload: unknown) => Boolean((payload as { tombstone?: unknown } | undefined)?.tombstone);
      const keepsPendingInsert = replaced?.type === "entity-mutation" && replaced.baseRevision == null && !tombstone(replaced.payload) && !tombstone(input.payload);
      const mutation = outboxMutation(userId, input, keepsPendingInsert);
      if (keepsPendingInsert) keptInsertIds.push(mutation.id);
      rememberPending(mutation);
      queued.push(mutation);
    }
    const staged = queued.filter((mutation) => pendingOutbox.get(mutation.id) === mutation);
    const groupId = staged.length > 1 ? mutationId() : null;
    if (groupId) addGroup(groupId, staged[0].createdAt, staged);
    const released = new Map<string, SyncOutboxMutation>();
    const batch: StagedMutations = {
      count: queued.length,
      groupId,
      keptInsertIds,
      releaseReplaced() {
        for (const id of replacedIds) {
          const mutation = superseded.get(id);
          if (!mutation) continue;
          released.set(id, mutation);
          superseded.delete(id);
        }
        return snapshotRows([...released.keys()].map(rowKey));
      },
      restoreReplaced() {
        for (const [id, mutation] of released) superseded.set(id, mutation);
      },
      write(transaction) {
        transaction.addEventListener("abort", batch.restoreReplaced);
        writeOutboxRows(transaction.objectStore(STORE.outbox), [
          ...batch.releaseReplaced(),
          ...snapshotRows(groupId ? [groupId] : staged.map((mutation) => mutation.id)),
        ]);
      },
    };
    return batch;
  };
  const listPending = () => [...pendingOutbox.values()].filter((mutation) => !mutation.flushedAt).sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));

  const persistRows = (keys: readonly string[]) => {
    if (!keys.length) return;
    void enqueueWrite(async () => {
      const transaction = database.transaction(STORE.outbox, "readwrite");
      writeOutboxRows(transaction.objectStore(STORE.outbox), snapshotRows(keys));
      await transactionDone(transaction);
    });
  };

  const outbox = {
    listPending,
    /** Cards and contents whose local change has not reached the cloud; `createdCardIds` were created here. */
    pendingChangeIds() {
      const cardIds = new Set<string>();
      const noteIds = new Set<string>();
      const createdCardIds = new Set<string>();
      for (const mutation of listPending()) {
        const review = reviewPayload(mutation);
        if (review) cardIds.add(review.card.id);
        else if (mutation.table === "cards" && mutation.entityId) {
          cardIds.add(mutation.entityId);
          if (mutation.baseRevision === null) createdCardIds.add(mutation.entityId);
        } else if (mutation.table === "notes" && mutation.entityId) noteIds.add(mutation.entityId);
      }
      return { cardIds, noteIds, createdCardIds };
    },
    /** The study state of each card after its latest answer or take-back that has not reached the cloud. */
    pendingStudyStates() {
      const states = new Map<string, CardStudyState>();
      for (const mutation of listPending()) {
        const review = reviewPayload(mutation);
        if (review) states.set(review.card.id, review.card.study);
      }
      return states;
    },
    takenBackReviewEventIds() {
      return new Set(listPending().flatMap((mutation) => mutation.type === "review-undo" && mutation.entityId ? [mutation.entityId] : []));
    },
    /** Answers that have not reached the cloud and were not taken back. */
    pendingReviewEvents() {
      const takenBack = outbox.takenBackReviewEventIds();
      return listPending().flatMap((mutation) => {
        const review = mutation.type === "review-atomic" ? reviewPayload(mutation) : null;
        return review && !takenBack.has(review.event.id) ? [review.event] : [];
      });
    },
    markFlushed(idsToFlush: string[] = [], flushedAt = new Date().toISOString()) {
      const known = idsToFlush.filter((id) => pendingOutbox.has(id));
      for (const id of known) {
        const mutation = pendingOutbox.get(id)!;
        // Leaving the target index keeps the row membership: a flushed mutation stays stored until it is removed.
        const key = mutationTargetKey(mutation);
        if (pendingByTarget.get(key)?.id === id) pendingByTarget.delete(key);
        pendingOutbox.set(id, { ...mutation, flushedAt });
      }
      persistRows(known.map(rowKey));
      return [...pendingOutbox.values()];
    },
    markFailed(idsToFail: string[] = [], error: unknown = null) {
      const known = idsToFail.filter((id) => pendingOutbox.has(id));
      for (const id of known) {
        const mutation = pendingOutbox.get(id)!;
        pendingOutbox.set(id, {
          ...mutation,
          retryCount: mutation.retryCount + 1,
          lastError: error ? String((error as Error).message ?? error).slice(0, 300) : null,
        });
      }
      persistRows(known.map(rowKey));
      return [...pendingOutbox.values()];
    },
    remove(idsToRemove: string[] = []) {
      const keys = idsToRemove.map(rowKey);
      for (const id of idsToRemove) {
        forgetPending(id);
        superseded.delete(id);
        groups.get(rowKey(id))?.ids.delete(id);
        groupOf.delete(id);
      }
      persistRows(keys);
      return [...pendingOutbox.values()];
    },
    count: () => [...pendingOutbox.values()].filter((mutation) => !mutation.flushedAt).length,
    flushPersistence: flushWrites,
  };

  return { outbox, pendingEntityMutation, pendingEntityIdsForTable, pendingEntityMutationIds, stageMutations };
}
