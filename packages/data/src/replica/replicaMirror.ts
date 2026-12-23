import type { SyncOutboxMutation } from "../syncEngine.ts";
import type { ReplicaStatus } from "#core/workspaceReplica.ts";
import type { WorkspaceDeckSummary, WorkspaceShell } from "../workspaceRepository.ts";
import { outboxTarget, planOutbox, rebased, type identified, type RevisionConfirmation } from "./outboxMutations.ts";
import type { ReplicaDelta, ReplicaSnapshot } from "./replicaSnapshot.ts";

interface PendingRow { seq: number; mutation: SyncOutboxMutation }

/** Rows of changes not yet stored sort behind every stored one, in the order they were made. */
const SHOWN_SEQ = 2 ** 50;

/** The stored state with the changes on top that the app already shows and the database does not hold yet. */
export interface ReplicaView {
  patchShell(patch: Partial<WorkspaceShell>): void;
  patchStatus(patch: Partial<ReplicaStatus>): void;
  putDecks(decks: readonly WorkspaceDeckSummary[]): void;
  stage(inputs: ReturnType<typeof identified>): void;
  remove(ids: readonly string[]): void;
  confirm(confirmations: readonly RevisionConfirmation[]): void;
  fail(ids: readonly string[], lastError: string | null): void;
}

/**
 * The copy of shell, status and outbox that lets the main thread answer at once. Stored state only follows the deltas
 * of the database, whichever tab wrote them; changes under way are applied anew on top of it.
 */
export function createReplicaMirror(userId: string, initial: ReplicaSnapshot) {
  let stored: ReplicaSnapshot;
  let pending: Map<string, PendingRow>;
  let targets: Map<string, string>;
  let changes: Array<(view: ReplicaView) => void> = [];
  let shell: WorkspaceShell;
  let status: ReplicaStatus;
  let shown: Map<string, PendingRow | null>;
  let nextSeq = SHOWN_SEQ;

  const rowOf = (target: string) => shown.has(target) ? shown.get(target) ?? undefined : pending.get(target);
  const rowById = (id: string): [string, PendingRow] | null => {
    const target = targets.get(id);
    const row = target === undefined ? undefined : rowOf(target);
    if (row?.mutation.id === id) return [target!, row];
    for (const [shownTarget, shownRow] of shown) if (shownRow?.mutation.id === id) return [shownTarget, shownRow];
    return null;
  };
  const view: ReplicaView = {
    patchShell: (patch) => { shell = { ...shell, ...patch }; },
    patchStatus: (patch) => { status = { ...status, ...patch }; },
    putDecks(decks) {
      const replacements = new Map(decks.map((deck) => [deck.id, deck]));
      const kept = shell.decks.map((deck) => replacements.get(deck.id) ?? deck);
      const known = new Set(kept.map((deck) => deck.id));
      shell = { ...shell, decks: [...decks.filter((deck) => !known.has(deck.id)), ...kept] };
    },
    stage(inputs) {
      for (const mutation of planOutbox(userId, inputs, (target) => rowOf(target)?.mutation).put) shown.set(outboxTarget(mutation), { seq: nextSeq += 1, mutation });
    },
    remove(ids) {
      for (const id of ids) {
        const found = rowById(id);
        if (found) shown.set(found[0], null);
      }
    },
    confirm(confirmations) {
      for (const confirmed of confirmations) {
        const target = outboxTarget({ type: "entity-mutation", table: confirmed.table, entityId: confirmed.entityId });
        const row = rowOf(target);
        const mutation = rebased(row?.mutation, confirmed);
        if (mutation) shown.set(target, { seq: row!.seq, mutation });
      }
    },
    fail(ids, lastError) {
      for (const id of ids) {
        const found = rowById(id);
        if (found) shown.set(found[0], { seq: found[1].seq, mutation: { ...found[1].mutation, retryCount: found[1].mutation.retryCount + 1, lastError } });
      }
    },
  };

  const refresh = () => {
    shell = stored.shell;
    status = stored.status;
    shown = new Map();
    nextSeq = SHOWN_SEQ;
    for (const change of changes) change(view);
  };
  const replace = (snapshot: ReplicaSnapshot) => {
    stored = snapshot;
    pending = new Map(snapshot.outbox.map(([seq, mutation]) => [outboxTarget(mutation), { seq, mutation }]));
    targets = new Map(snapshot.outbox.map(([, mutation]) => [mutation.id, outboxTarget(mutation)]));
    refresh();
  };
  replace(initial);

  return {
    replace,
    version: () => stored.version,
    /** Only the delta after the stored version fits; false asks for a new snapshot. */
    apply(delta: ReplicaDelta) {
      if (delta.version !== stored.version + 1) return false;
      for (const id of delta.removed) {
        const target = targets.get(id);
        if (target === undefined) continue;
        targets.delete(id);
        if (pending.get(target)?.mutation.id === id) pending.delete(target);
      }
      for (const [seq, mutation] of delta.put) {
        const target = outboxTarget(mutation);
        pending.set(target, { seq, mutation });
        targets.set(mutation.id, target);
      }
      stored = {
        ...stored,
        version: delta.version,
        shell: { ...stored.shell, ...delta.shell },
        status: delta.status ?? stored.status,
        conflictCardIds: delta.conflictCardIds ?? stored.conflictCardIds,
      };
      refresh();
      return true;
    },
    show(change: (view: ReplicaView) => void) {
      changes.push(change);
      change(view);
    },
    /** The database holds the change now. */
    settle(change: (view: ReplicaView) => void) {
      changes = changes.filter((candidate) => candidate !== change);
      refresh();
    },
    shell: () => shell,
    status: () => status,
    conflictCardIds: () => stored.conflictCardIds,
    listPending(): SyncOutboxMutation[] {
      const rows = [...pending].flatMap(([target, row]) => shown.has(target) ? [] : [row]);
      for (const row of shown.values()) if (row) rows.push(row);
      // Stored rows are nearly in order: only a retried or rebased one was written again.
      return rows.sort((left, right) => left.seq - right.seq).map((row) => row.mutation);
    },
    count: () => {
      let count = pending.size;
      for (const [target, row] of shown) count += (row ? 1 : 0) - (pending.has(target) ? 1 : 0);
      return count;
    },
  };
}
