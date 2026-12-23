import type { ReplicaRequest } from "./replicaWorker.ts";

// Part of the login bundle: a known device opens its database while the app still loads.

/** Raised when the tables change; the data then loads from the account again. */
const FILE_VERSION = 1;
/** The account whose database this device opened last. Only a hint, but one that is readable before any wait. */
const LAST_ACCOUNT_KEY = "core.replica.account";

export const replicaFileName = (userId: string) => `core-v${FILE_VERSION}-${userId}.db`;

export const createReplicaWorker = () => new Worker(new URL("./replicaWorker.ts", import.meta.url), { type: "module" });

let early: { userId: string; worker: Worker; failed: boolean } | null = null;

/** Called before the app's code runs, which would hold back anything that waits for a promise. */
export function startReplicaEarly(userId: string) {
  if (window.localStorage.getItem(LAST_ACCOUNT_KEY) !== userId) return;
  const started = { userId, worker: createReplicaWorker(), failed: false };
  started.worker.addEventListener("error", () => { started.failed = true; });
  started.worker.postMessage({ kind: "prepare", fileName: replicaFileName(userId) } satisfies ReplicaRequest);
  early = started;
}

/** The worker that already opens this account's database. */
export function takeReplicaWorker(userId: string): Worker | null {
  const taken = early;
  early = null;
  if (taken?.userId === userId && !taken.failed) return taken.worker;
  taken?.worker.terminate();
  return null;
}

export function rememberReplica(userId: string) {
  try {
    window.localStorage.setItem(LAST_ACCOUNT_KEY, userId);
  } catch {
    // Without the hint the next start only opens the database later.
  }
}
