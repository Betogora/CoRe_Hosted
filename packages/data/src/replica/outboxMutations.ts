import type { Card, CardStudyState, CardVariant, ReviewEvent } from "#core/coreTypes.ts";
import type { SyncOutboxMutation } from "../syncEngine.ts";
import type { EntityMutationPayload } from "../syncMutationPlanner.ts";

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

export const entityPayload = (mutation: Pick<SyncOutboxMutation, "payload">) => mutation.payload as EntityMutationPayload;

/**
 * The mutations to store for new changes and the pending ones they replace: one per target. A change replacing a pending
 * change of its entity builds on the same cloud revision and values, as the cloud has seen neither; a replaced insert so
 * stays an insert.
 */
export function planOutbox(userId: string, inputs: ReadonlyArray<ReturnType<typeof identified>[number]>, pending: (target: string) => SyncOutboxMutation | undefined) {
  const planned = new Map<string, SyncOutboxMutation>();
  const removed = new Set<string>();
  for (const input of inputs) {
    const target = outboxTarget(input);
    const replaced = planned.get(target) ?? pending(target);
    if (replaced && !planned.delete(target)) removed.add(replaced.id);
    const replacedEntity = replaced?.type === "entity-mutation" ? replaced : null;
    const removal = replacedEntity && entityPayload(replacedEntity);
    // Something removed and made again: the removal may have reached the cloud already.
    const returned = removal?.tombstone && !entityPayload({ payload: input.payload ?? {} }).tombstone ? { deletedAt: removal.deletedAt } : {};
    const base = removal && { ...returned, ...entityPayload({ payload: input.payload }).base, ...removal.base };
    planned.set(target, {
      id: input.id,
      userId,
      deviceId: null,
      type: input.type,
      table: input.table ?? null,
      entityId: input.entityId ?? null,
      baseRevision: replacedEntity ? replacedEntity.baseRevision : input.baseRevision ?? null,
      payload: base ? { ...input.payload, base } : input.payload ?? {},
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

export interface RevisionConfirmation { id: string; table: string | null; entityId: string | null; baseRevision: number | null; revision: number }

/**
 * A change made while its predecessor was being sent replaced it and kept its base revision; once the cloud confirms the
 * predecessor's revision, the change builds on that one.
 */
export const rebased = (successor: SyncOutboxMutation | undefined, confirmed: RevisionConfirmation) => (
  !successor || successor.id === confirmed.id || successor.baseRevision !== confirmed.baseRevision ? null : { ...successor, baseRevision: confirmed.revision }
);
