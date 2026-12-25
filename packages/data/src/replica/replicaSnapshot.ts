import type { Deck } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import type { ReplicaStatus } from "#core/workspaceReplica.ts";
import type { WorkspaceDeckSummary, WorkspaceShell } from "../workspaceRepository.ts";
import type { DeckSummariesResult } from "./deckSummaries.ts";
import type { OutboxChanges } from "./outboxMutations.ts";

// Loads with the app; the modules around the database stay in its worker.

export const deckRecord = (deck: Deck | WorkspaceDeckSummary): WorkspaceDeckSummary => {
  const { cards: _cards, reviewEvents: _reviewEvents, ...record } = deck as Deck;
  return record;
};

/** What the main thread keeps in memory; `version` counts the logged writes of every tab. */
export interface ReplicaSnapshot {
  version: number;
  shell: WorkspaceShell;
  status: ReplicaStatus;
  conflictCardIds: string[];
  outbox: OutboxChanges["put"];
}

export interface OpenedReplica extends ReplicaSnapshot {
  /** Missing on a device without decks; `readMs` is what reading them took next to the database. */
  startSummaries?: DeckSummariesResult & { readMs: number };
}

/** The part of a snapshot one write changed; it turns version - 1 into `version`. */
export interface ReplicaDelta extends OutboxChanges {
  version: number;
  shell: Partial<WorkspaceShell>;
  status: ReplicaStatus | null;
  conflictCardIds: string[] | null;
}

const INITIAL_STATUS: ReplicaStatus = { accountBaselineState: "uninitialized", catalogCompleteness: "empty", catalogCursor: 0, catalogServerCursor: 0 };

/** What a new device shows before its database exists. */
export const initialSnapshot = ({ profile, decks, updatedAt }: WorkspaceState): ReplicaSnapshot => ({
  version: 0,
  shell: { version: 6, profile, decks: decks.map(deckRecord), updatedAt },
  status: { ...INITIAL_STATUS, ...(decks.length ? { accountBaselineState: "nonempty" as const } : {}) },
  conflictCardIds: [],
  outbox: [],
});
