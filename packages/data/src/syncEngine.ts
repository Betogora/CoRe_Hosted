import { host } from "#core/host.ts";
import { SYNC_MUTATION_TYPES } from "./syncMutationPlanner.ts";
import { readProfilePatch } from "./profileIntegrity.ts";
import { LocalStorageError } from "./replica/sqlDatabase.ts";
import type { SyncStatus } from "#core/coreTypes.ts";
import {
  applyEntityWrites,
  deleteAccountDeckTree,
  listAccountSyncConflicts,
  registerAccountSyncDevice,
  recordAtomicReviews,
  resolveAccountSyncConflict,
  undoAtomicReview,
  patchAccountCloudProfile,
  type AtomicReviewPayload,
  type CloudClient,
} from "./cloudRepository.ts";
import { sendNarrowing } from "./cloudQueries.ts";
import {
  createSyncConflictStatus,
  createSyncErrorStatus,
  createSyncIdleStatus,
  createSyncOfflineStatus,
  createSyncPendingStatus,
  createSyncSavedStatus,
  createSyncSavingStatus,
} from "./accountSession.ts";
const DEFAULT_RETRY_BASE_DELAY_MS = 1_000;
const DEFAULT_RETRY_MAX_DELAY_MS = 30_000;
const UNSAVED_OFFLINE = "Offline, und dieses Gerät kann gerade nichts speichern, etwa weil der Speicher voll ist. Lass CoRe geöffnet, bis wieder eine Verbindung besteht, sonst gehen die letzten Änderungen verloren.";
const RETRYABLE_HTTP_STATUSES = new Set([408, 429]);

type ThrownValue = { code?: unknown; status?: unknown; statusCode?: unknown; name?: unknown; message?: unknown; cause?: unknown; conflict?: unknown } | null | undefined;

function collectErrorValues(error: unknown) {
  const values: unknown[] = [];
  let current = error as ThrownValue;
  for (let depth = 0; current && depth < 4; depth += 1) {
    values.push(
      current?.code,
      current?.status,
      current?.statusCode,
      current?.name,
      current?.message,
    );
    current = current?.cause as ThrownValue;
  }
  return values.filter((value) => value !== undefined && value !== null);
}

function errorText(error: unknown) {
  return collectErrorValues(error).map((value) => String(value).toLowerCase()).join(" ");
}

function errorStatuses(error: unknown) {
  return collectErrorValues(error)
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value));
}

function isConnectivityError(error: unknown) {
  const combined = errorText(error);
  return (
    combined.includes("failed to fetch") ||
    combined.includes("fetch failed") ||
    combined.includes("networkerror") ||
    combined.includes("network request failed") ||
    combined.includes("err_network") ||
    combined.includes("internetdisconnected") ||
    combined.includes("offline")
  );
}

function isRetryableSyncError(error: unknown) {
  if ((error as ThrownValue)?.code === "sync_mutation_retry") return true;
  if (isConnectivityError(error)) return true;
  return errorStatuses(error).some((status) => RETRYABLE_HTTP_STATUSES.has(status) || status >= 500);
}

function isSyncConflictError(error: unknown) {
  return (error as ThrownValue)?.code === "cloud_revision_conflict" || Boolean((error as ThrownValue)?.conflict);
}

function createRetryableMutationError() {
  const error = new Error("Mindestens eine vorgemerkte Änderung konnte noch nicht synchronisiert werden.") as Error & { code: string };
  error.code = "sync_mutation_retry";
  return error;
}

function addMilliseconds(timestamp: string, milliseconds: number) {
  const parsed = Date.parse(timestamp);
  return new Date((Number.isFinite(parsed) ? parsed : Date.now()) + milliseconds).toISOString();
}

const ENTITY_UPSERT_ORDER: Record<string, number> = {
  note_type_sources: 0,
  decks: 1,
  notes: 2,
  note_sources: 3,
  cards: 4,
  card_variants: 5,
  review_events: 6,
};

/** Profile first, then entities parent before child, removals child before parent, then the rest in queue order. */
function orderMutationBatch(mutations: QueuedMutation[]) {
  const classes = new Map<number, QueuedMutation[]>();
  for (const mutation of mutations) {
    let rank = 20;
    if (mutation.type === SYNC_MUTATION_TYPES.profilePatch) rank = -10;
    else if (mutation.type === SYNC_MUTATION_TYPES.entityMutation) {
      const tableOrder = ENTITY_UPSERT_ORDER[String(mutation.table)] ?? 10;
      rank = mutation.payload?.tombstone ? 10 - tableOrder : tableOrder;
    }
    const members = classes.get(rank);
    if (members) members.push(mutation);
    else classes.set(rank, [mutation]);
  }
  return [...classes.keys()].sort((left, right) => left - right).flatMap((rank) => classes.get(rank)!);
}


export interface SyncOutboxMutation {
  id: string;
  userId: string;
  deviceId: string | null;
  type: string;
  table: string | null;
  entityId: string | null;
  baseRevision: number | null;
  payload: unknown;
  createdAt: string;
  flushedAt: string | null;
  retryCount: number;
  lastError?: string | null;
}

interface SyncMutationPayload extends AtomicReviewPayload {
  tombstone?: boolean;
  profile?: unknown;
  deckId?: string;
  deletedAt?: string;
}

type QueuedMutation = Omit<SyncOutboxMutation, "payload"> & { payload: SyncMutationPayload };

interface SyncFlushResult {
  mutations: number;
  conflicts: unknown[];
  saved: null;
  deviceId?: string;
  flushedAt?: string;
  pulledChanges?: boolean;
  syncStatus?: SyncStatus;
  deferred?: boolean;
  paused?: boolean;
  offline?: boolean;
  retryScheduled?: boolean;
}

const SYNC_SLICE_SIZE = 1_000;
const REVIEW_PAGE_SIZE = 500;

function nowIso() {
  return new Date().toISOString();
}

function normalizeDevice(device: { id?: unknown; label?: unknown; userAgent?: unknown } = {}) {
  const id = String(device?.id ?? "").trim();
  if (!id) throw new Error("Sync-Engine braucht eine Geräte-ID.");
  return {
    id,
    label: String(device?.label ?? "Browser").trim() || "Browser",
    userAgent: typeof device?.userAgent === "string" ? device.userAgent : "",
  };
}

function createDeviceRegistrationError(error: unknown) {
  const registrationError = new Error("Dieses Gerät konnte nicht für die Synchronisierung registriert werden.", { cause: error }) as Error & { code: string };
  registrationError.name = "SyncDeviceRegistrationError";
  registrationError.code = "sync_device_registration_failed";
  return registrationError;
}

function createDefaultAdapter(client: CloudClient, userId: string) {
  return {
    registerDevice(device: ReturnType<typeof normalizeDevice>, context: { lastSeenAt?: string } = {}) {
      return registerAccountSyncDevice(client, device, { lastSeenAt: context.lastSeenAt, userId });
    },
    listConflicts(options: { refreshRemote?: boolean } = {}) {
      return listAccountSyncConflicts(client, { ...options, userId });
    },
    resolveConflict(conflictId: string, decision: Record<string, unknown>, context: { deviceId?: string; resolvedAt?: string } = {}) {
      return resolveAccountSyncConflict(client, conflictId, decision, { ...context, userId });
    },
    /** `entities` holds the replica values of the entity mutations; one without a value names an entity that is gone. */
    async applyMutationBatch(mutations: QueuedMutation[], context: { deviceId?: string; flushedAt?: string; entities?: ReadonlyMap<string, unknown> } = {}) {
      const acknowledgedMutationIds: string[] = [];
      const failedMutationIds: string[] = [];
      const failures: Array<{ mutationId: string; error: unknown }> = [];
      const conflicts: unknown[] = [];
      const persistedRows: Array<{ table: string | null | undefined; row: unknown; entity?: unknown; mutationId?: string }> = [];
      const recordFailure = (mutationId: string, error: unknown) => {
        failedMutationIds.push(mutationId);
        failures.push({ mutationId, error });
        if ((error as ThrownValue)?.conflict) conflicts.push((error as ThrownValue)?.conflict);
      };
      const acknowledgeReview = (mutationId: string, acknowledged: { rows?: { card?: unknown; variant?: unknown }; entities?: { card?: unknown; variant?: unknown } }) => {
        acknowledgedMutationIds.push(mutationId);
        if (acknowledged.rows?.card) persistedRows.push({ table: "cards", row: acknowledged.rows.card, entity: acknowledged.entities?.card });
        if (acknowledged.rows?.variant) persistedRows.push({ table: "card_variants", row: acknowledged.rows.variant, entity: acknowledged.entities?.variant });
      };
      const deviceId = context.deviceId;
      const runKey = (mutation: QueuedMutation) => mutation.type === SYNC_MUTATION_TYPES.entityMutation ? `entity:${mutation.table}`
        : mutation.type === SYNC_MUTATION_TYPES.reviewAtomic ? "reviews" : null;
      for (let runStart = 0; runStart < mutations.length;) {
        const mutation = mutations[runStart];
        const key = runKey(mutation);
        let runEnd = runStart + 1;
        while (key && runEnd < mutations.length && runKey(mutations[runEnd]) === key) runEnd += 1;
        const run = mutations.slice(runStart, runEnd);
        runStart = runEnd;
        if (mutation.type === SYNC_MUTATION_TYPES.entityMutation) {
          const sent = run.filter((item) => {
            if (item.payload?.tombstone || context.entities?.has(item.id)) return true;
            acknowledgedMutationIds.push(item.id);
            return false;
          });
          try {
            const results = await applyEntityWrites(client, String(mutation.table), sent.map((item) => ({
              entityId: String(item.entityId),
              baseRevision: item.baseRevision,
              entity: context.entities?.get(item.id),
              deletedAt: item.payload?.tombstone ? item.payload.deletedAt ?? context.flushedAt : null,
            })), { deviceId, flushedAt: context.flushedAt, userId });
            sent.forEach((item, index) => {
              const result = results[index];
              if (result.error !== undefined) return recordFailure(item.id, result.error);
              acknowledgedMutationIds.push(item.id);
              if (result.persistedRow) persistedRows.push({ table: item.table, row: result.persistedRow, mutationId: item.id });
            });
          } catch (error) {
            for (const item of sent) recordFailure(item.id, error);
          }
          continue;
        }
        if (mutation.type === SYNC_MUTATION_TYPES.reviewAtomic) {
          // Pages go one after another: a later answer to the same card must not arrive first.
          for (let start = 0; start < run.length; start += REVIEW_PAGE_SIZE) {
            const page = run.slice(start, start + REVIEW_PAGE_SIZE);
            const results = await sendNarrowing(page, (items) => recordAtomicReviews(client, items.map((item) => item.payload), { deviceId, userId }));
            results.forEach((result, index) => {
              if ("error" in result) recordFailure(page[index].id, result.error);
              else acknowledgeReview(page[index].id, result);
            });
          }
          continue;
        }
        if (!([SYNC_MUTATION_TYPES.profilePatch, SYNC_MUTATION_TYPES.reviewUndo, SYNC_MUTATION_TYPES.deckCommand] as string[]).includes(mutation.type)) {
          failedMutationIds.push(mutation.id);
          failures.push({ mutationId: mutation.id, error: createRetryableMutationError() });
          continue;
        }
        // A take-back waits until its review is confirmed: removing an event that arrives later would let it stay.
        const reviewId = `review_${mutation.payload?.event?.id}`;
        if (mutation.type === SYNC_MUTATION_TYPES.reviewUndo && mutations.some((candidate) => candidate.id === reviewId) && !acknowledgedMutationIds.includes(reviewId)) {
          failedMutationIds.push(mutation.id);
          failures.push({ mutationId: mutation.id, error: createRetryableMutationError() });
          continue;
        }
        try {
          if (mutation.type === SYNC_MUTATION_TYPES.profilePatch) {
            await patchAccountCloudProfile(client, readProfilePatch(mutation), mutation.payload?.profile, { mutationId: mutation.id, userId });
            acknowledgedMutationIds.push(mutation.id);
          } else if (mutation.type === SYNC_MUTATION_TYPES.deckCommand) {
            await deleteAccountDeckTree(client, mutation.payload?.deckId, { deletedAt: mutation.payload?.deletedAt ?? context.flushedAt, deviceId: mutation.deviceId ?? deviceId });
            acknowledgedMutationIds.push(mutation.id);
          } else {
            acknowledgeReview(mutation.id, await undoAtomicReview(client, mutation.payload, { mutationId: mutation.id, deviceId: mutation.deviceId ?? deviceId }));
          }
        } catch (error) {
          recordFailure(mutation.id, error);
        }
      }
      return { acknowledgedMutationIds, failedMutationIds, failures, conflicts, persistedRows };
    },
  };
}

export function createSyncEngine({
  adapter,
  device,
  now = nowIso,
  outbox,
  beforeFlush,
  persistMutationAcknowledgements,
  persistResolvedPage,
  persistConflictResolution,
  persistConflictState,
  pullChanges,
  initialize,
  networkTarget = host,
  documentTarget = host.document ?? null,
  isOnline = () => networkTarget?.navigator?.onLine !== false,
  setTimer = (callback: () => void, delay: number) => setTimeout(callback, delay),
  clearTimer = (timerId: ReturnType<typeof setTimeout>) => clearTimeout(timerId),
  random = Math.random,
  retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
  retryMaxDelayMs = DEFAULT_RETRY_MAX_DELAY_MS,
  localChangeDebounceMs = 400,
}: any = {}) {
  if (!adapter) throw new Error("Sync-Engine braucht einen Adapter.");
  if (!outbox) throw new Error("Sync-Engine braucht eine persistente Outbox.");
  const syncDevice = normalizeDevice(device);
  let lastFlush: SyncFlushResult | null = null;
  let activeFlush: any = null;
  let flushRequestedDuringActive = false;
  let retryTimer: unknown = null;
  let localChangeTimer: unknown = null;
  let intervalTimer: unknown = null;
  let retryAttempt = 0;
  let lastRetryableError: unknown = null;
  let lifecycleActive = false;
  let lifecycleVersion = 0;
  let statusListener: ((status: SyncStatus) => void) | null = null;
  let flushListener: ((result: SyncFlushResult) => void) | null = null;
  let lifecycleCleanup: (() => void) | null = null;
  let syncIntervalMinutes = 5;
  let currentStatus = createSyncIdleStatus();
  let lastOnlineStatus = currentStatus;

  function safelyIsOnline() {
    try {
      return isOnline() !== false;
    } catch {
      return true;
    }
  }

  function emitStatus(status: SyncStatus) {
    if (status.status === "offline" && outbox.hasUnsaved()) status = { ...status, message: UNSAVED_OFFLINE };
    currentStatus = status;
    if (status?.status !== "offline") lastOnlineStatus = status;
    statusListener?.(status);
    return status;
  }

  function requestLocalSync() {
    if (currentStatus.status !== "conflict") {
      emitStatus(safelyIsOnline() ? createSyncPendingStatus(outbox.count()) : createSyncOfflineStatus({ pendingCount: outbox.count() }));
    }
    if (lifecycleActive && syncIntervalMinutes > 0) {
      if (localChangeTimer !== null) clearTimer(localChangeTimer);
      localChangeTimer = setTimer(() => {
        localChangeTimer = null;
        flushForActiveLifecycle();
      }, localChangeDebounceMs);
    }
  }

  function clearRetryTimer() {
    if (retryTimer === null) return;
    clearTimer(retryTimer);
    retryTimer = null;
  }

  function clearLifecycleTimers() {
    if (localChangeTimer !== null) clearTimer(localChangeTimer);
    if (intervalTimer !== null) clearTimer(intervalTimer);
    localChangeTimer = null;
    intervalTimer = null;
  }

  function resetRetry() {
    clearRetryTimer();
    retryAttempt = 0;
    lastRetryableError = null;
  }

  function deferredResult(extra: Partial<SyncFlushResult> = {}): SyncFlushResult {
    return {
      mutations: outbox.count(),
      conflicts: [],
      saved: null,
      deferred: true,
      syncStatus: currentStatus,
      ...extra,
    };
  }

  function flushForActiveLifecycle() {
    const version = lifecycleVersion;
    void api.flush()
      .then((result) => {
        if (lifecycleActive && lifecycleVersion === version) flushListener?.(result);
      })
      .catch(() => {});
  }

  function retryDelayForAttempt(attempt: number) {
    const ceiling = Math.min(
      Math.max(1, Number(retryMaxDelayMs) || DEFAULT_RETRY_MAX_DELAY_MS),
      Math.max(1, Number(retryBaseDelayMs) || DEFAULT_RETRY_BASE_DELAY_MS) * (2 ** Math.max(0, attempt - 1)),
    );
    const jitter = Math.min(1, Math.max(0, Number(random()) || 0));
    return Math.round(ceiling * (0.5 + (jitter * 0.5)));
  }

  function scheduleRetry(error: unknown) {
    const pendingCount = outbox.count();
    if (pendingCount === 0 || currentStatus.status === "conflict") {
      resetRetry();
      return null;
    }

    lastRetryableError = error;
    if (!safelyIsOnline()) {
      clearRetryTimer();
      emitStatus(createSyncOfflineStatus({ pendingCount }));
      return null;
    }
    if (retryTimer !== null) return retryTimer;
    if (!lifecycleActive) {
      emitStatus(isConnectivityError(error)
        ? createSyncOfflineStatus({ pendingCount })
        : { ...createSyncPendingStatus(pendingCount), message: "Synchronisierung wird automatisch erneut versucht." } as SyncStatus);
      return null;
    }

    retryAttempt += 1;
    const delay = retryDelayForAttempt(retryAttempt);
    const nextRetryAt = addMilliseconds(now(), delay);
    const retryStatus = isConnectivityError(error)
      ? createSyncOfflineStatus({ pendingCount, nextRetryAt })
      : {
          ...createSyncPendingStatus(pendingCount),
          pendingCount,
          nextRetryAt,
          message: "Synchronisierung wird automatisch erneut versucht.",
        };
    emitStatus(retryStatus);
    retryTimer = setTimer(() => {
      retryTimer = null;
      flushForActiveLifecycle();
    }, delay);
    return retryTimer;
  }

  async function refreshConflicts(options?: { refreshRemote?: boolean }) {
    const conflicts = adapter.listConflicts ? await adapter.listConflicts(options) : [];
    await persistConflictState?.(conflicts);
    return conflicts;
  }

  function scheduleInterval() {
    if (!lifecycleActive || syncIntervalMinutes <= 0) return;
    if (intervalTimer !== null) clearTimer(intervalTimer);
    intervalTimer = setTimer(() => {
      intervalTimer = null;
      if (documentTarget?.visibilityState !== "hidden") flushForActiveLifecycle();
      scheduleInterval();
    }, syncIntervalMinutes * 60_000);
  }

  const api = {
    async initialize() {
      if (!adapter.registerDevice) throw new Error("Sync-Adapter kann kein Gerät registrieren.");
      try {
        await adapter.registerDevice(syncDevice, { lastSeenAt: now() });
      } catch (error) {
        throw createDeviceRegistrationError(error);
      }
      await initialize?.();
      emitStatus(outbox.count() > 0 ? createSyncPendingStatus(outbox.count()) : createSyncSavedStatus("Cloud geladen.", now));
    },
    pendingCount() {
      return outbox.count();
    },

    requestSync() {
      requestLocalSync();
    },

    /** `conflictsKnownEmpty`: the server just reported no open or ignored conflicts, so an empty batch skips listing them. */
    syncNow({ conflictsKnownEmpty = false }: { conflictsKnownEmpty?: boolean } = {}) {
      return api.flush({ force: true, conflictsKnownEmpty });
    },

    async flush({ force = false, conflictsKnownEmpty = false }: { force?: boolean; conflictsKnownEmpty?: boolean } = {}) {
      if (activeFlush) {
        flushRequestedDuringActive = true;
        return activeFlush;
      }
      if (retryTimer !== null && !force) return deferredResult({ retryScheduled: true });
      if (!force && !safelyIsOnline()) {
        emitStatus(createSyncOfflineStatus({ pendingCount: outbox.count() }));
        return deferredResult({ offline: true });
      }
      if (force) clearRetryTimer();

      const flush = async () => {
        const batch: QueuedMutation[] = outbox.listPending();
        emitStatus(createSyncSavingStatus());
        const result: SyncFlushResult = {
          mutations: batch.length,
          conflicts: [],
          saved: null,
          deviceId: syncDevice.id,
          flushedAt: now(),
        };
        let batchFailure: unknown = null;
        const remaining = orderMutationBatch(batch);
        if (remaining.length > 0 && adapter.applyMutationBatch) {
          // Each slice is confirmed locally before the next is sent, so an interrupted large upload keeps its progress.
          const failedIds = new Set<string>();
          for (let start = 0; start < remaining.length; start += SYNC_SLICE_SIZE) {
            // A take-back whose answer failed in an earlier slice waits with it.
            const waiting = remaining.slice(start, start + SYNC_SLICE_SIZE).filter((mutation) => mutation.type === SYNC_MUTATION_TYPES.reviewUndo && failedIds.has(`review_${mutation.payload?.event?.id}`));
            if (waiting.length) {
              const retry = createRetryableMutationError();
              outbox.markFailed(waiting.map((mutation) => mutation.id), retry);
              batchFailure ??= retry;
            }
            const slice = remaining.slice(start, start + SYNC_SLICE_SIZE).filter((mutation) => !waiting.includes(mutation));
            try {
              const entities = await outbox.readEntities(slice);
              const batchResult = await adapter.applyMutationBatch(slice, { deviceId: syncDevice.id, flushedAt: result.flushedAt, entities });
              const sliceById = new Map(slice.map((mutation) => [mutation.id, mutation]));
              const acknowledgedMutationIds = (batchResult?.acknowledgedMutationIds ?? []).filter((id: string) => sliceById.has(id));
              if (acknowledgedMutationIds.length > 0 && batchResult?.persistedRows?.length > 0) {
                await persistMutationAcknowledgements?.(batchResult.persistedRows);
              }
              const failedMutationIds = (batchResult?.failedMutationIds ?? []).filter((id: string) => sliceById.has(id));
              outbox.confirmRevisions((batchResult?.persistedRows ?? []).flatMap(({ mutationId, row }: { mutationId?: string; row?: { revision?: unknown } }) => {
                const mutation = mutationId ? sliceById.get(mutationId) : undefined;
                return mutation && Number.isSafeInteger(row?.revision) ? [{ ...mutation, revision: row!.revision as number }] : [];
              }));
              outbox.remove(acknowledgedMutationIds);
              outbox.markFailed(failedMutationIds, new Error("Mutation konnte nicht synchronisiert werden."));
              for (const id of failedMutationIds) failedIds.add(id);
              if (failedMutationIds.length > 0) {
                const failureErrors = (batchResult?.failures ?? [])
                  .filter((failure: { mutationId?: string; error?: unknown } | null) => failedMutationIds.includes(failure?.mutationId) && failure?.error)
                  .map((failure: { error: unknown }) => failure.error);
                batchFailure ??= failureErrors.find((error: unknown) => !isSyncConflictError(error)) ?? null;
              }
            } catch (error) {
              outbox.markFailed(slice.map((mutation) => mutation.id), error);
              throw error;
            }
            if (start + SYNC_SLICE_SIZE < remaining.length) await outbox.flushPersistence();
          }
        } else if (remaining.length > 0) {
          batchFailure = new Error("Sync-Adapter unterstützt diese Mutation nicht.");
          outbox.markFailed(remaining.map((mutation) => mutation.id), batchFailure);
        }

        if (batchFailure) throw batchFailure;
        await outbox.flushPersistence();
        // Listed alongside the pull; stored after it, because conflict markers resolve decks and notes to pulled cards.
        const listedConflicts = conflictsKnownEmpty && batch.length === 0
          ? Promise.resolve([])
          : adapter.listConflicts ? adapter.listConflicts() : Promise.resolve([]);
        listedConflicts.catch(() => undefined);
        // A pull that reports `false` changed nothing locally, so callers can skip rebuilding their state.
        result.pulledChanges = (await pullChanges?.()) !== false;
        result.conflicts = await listedConflicts;
        await persistConflictState?.(result.conflicts);
        resetRetry();
        result.syncStatus = emitStatus(result.conflicts.length > 0
          ? createSyncConflictStatus(result.conflicts.length)
          : createSyncSavedStatus("Synchronisiert.", now));
        lastFlush = result;
        return result;
      };
      activeFlush = (async () => {
        await beforeFlush?.();
        await outbox.flushPersistence();
        return outbox.exclusive(flush);
      })();
      try {
        return await activeFlush;
      } catch (error) {
        if (isSyncConflictError(error)) {
          resetRetry();
          const conflictError = error as { conflict?: unknown };
          const conflicts = conflictError.conflict ? [conflictError.conflict] : [];
          const syncStatus = emitStatus(createSyncConflictStatus(Math.max(1, conflicts.length)));
          lastFlush = {
            mutations: outbox.count(),
            conflicts,
            saved: null,
            paused: true,
            syncStatus,
          };
          return lastFlush;
        }
        if (isRetryableSyncError(error)) {
          scheduleRetry(error);
          return deferredResult({
            offline: isConnectivityError(error) || !safelyIsOnline(),
            retryScheduled: retryTimer !== null,
          });
        }
        emitStatus(createSyncErrorStatus(error instanceof LocalStorageError ? error.message : undefined));
        throw error;
      } finally {
        activeFlush = null;
        // Mutations queued after the running batch was read would otherwise wait for the next interval.
        if (flushRequestedDuringActive) {
          flushRequestedDuringActive = false;
          if (outbox.count() > 0) void api.flush().catch(() => undefined);
        }
      }
    },

    startSyncLifecycle({ onStatus, onFlush, intervalMinutes = 0 }: { onStatus?: (status: SyncStatus) => void; onFlush?: (result: SyncFlushResult) => void; intervalMinutes?: number } = {}) {
      if (typeof onStatus !== "function") throw new Error("Sync-Lifecycle braucht einen Status-Listener.");
      lifecycleCleanup?.();
      lifecycleActive = true;
      lifecycleVersion += 1;
      syncIntervalMinutes = [0, 1, 5, 15, 30].includes(Number(intervalMinutes)) ? Number(intervalMinutes) : 5;
      statusListener = onStatus;
      flushListener = typeof onFlush === "function" ? onFlush : null;

      const handleOffline = () => {
        clearRetryTimer();
        emitStatus(createSyncOfflineStatus({ pendingCount: outbox.count() }));
      };
      const handleOnline = () => {
        clearRetryTimer();
        retryAttempt = 0;
        if (syncIntervalMinutes > 0) {
          flushForActiveLifecycle();
          // A lifecycle that started offline has no interval yet.
          if (intervalTimer === null) scheduleInterval();
        } else if (currentStatus.status === "offline") {
          emitStatus(lastOnlineStatus);
        }
      };
      const handleFocus = () => {
        if (syncIntervalMinutes > 0 && documentTarget?.visibilityState !== "hidden") flushForActiveLifecycle();
      };
      // Leaving the page, or hiding it (tab switch, app switch on mobile, often the last reliable moment), sends what is pending.
      const handlePageHide = () => {
        if (syncIntervalMinutes > 0 && outbox.count() > 0) flushForActiveLifecycle();
      };
      const handleVisibility = () => {
        if (documentTarget?.visibilityState === "visible") handleFocus();
        else handlePageHide();
      };

      networkTarget?.addEventListener?.("offline", handleOffline);
      networkTarget?.addEventListener?.("online", handleOnline);
      networkTarget?.addEventListener?.("focus", handleFocus);
      networkTarget?.addEventListener?.("pagehide", handlePageHide);
      documentTarget?.addEventListener?.("visibilitychange", handleVisibility);

      if (!safelyIsOnline()) {
        handleOffline();
      } else if (syncIntervalMinutes > 0) {
        scheduleInterval();
        // A change made before the lifecycle started (the app is usable before the first sync ends) had no debounce.
        if (outbox.count() > 0) flushForActiveLifecycle();
      }

      let cleanedUp = false;
      lifecycleCleanup = () => {
        if (cleanedUp) return;
        cleanedUp = true;
        lifecycleActive = false;
        lifecycleVersion += 1;
        clearRetryTimer();
        clearLifecycleTimers();
        networkTarget?.removeEventListener?.("offline", handleOffline);
        networkTarget?.removeEventListener?.("online", handleOnline);
        networkTarget?.removeEventListener?.("focus", handleFocus);
        networkTarget?.removeEventListener?.("pagehide", handlePageHide);
        documentTarget?.removeEventListener?.("visibilitychange", handleVisibility);
        statusListener = null;
        flushListener = null;
        lifecycleCleanup = null;
      };
      return lifecycleCleanup;
    },

    listConflicts: (options: { refreshRemote?: boolean } = {}) => refreshConflicts(options),

    async resolveConflicts(conflictIds: string[], decision: Record<string, unknown>) {
      if (!adapter.resolveConflict) throw new Error("Dieser Sync-Adapter kann Konflikte nicht auflösen.");
      emitStatus(createSyncSavingStatus());
      const resolvedAt = now();
      const resolved = [];
      try {
        for (const conflictId of conflictIds) {
          const repositoryResult = await adapter.resolveConflict(conflictId, decision, {
            deviceId: syncDevice.id,
            resolvedAt,
          });
          if (persistConflictResolution) await persistConflictResolution(repositoryResult, decision);
          else if (repositoryResult?.resolvedPage) await persistResolvedPage?.(repositoryResult.resolvedPage);
          resolved.push(repositoryResult?.conflict ?? null);
        }
      } catch (error) {
        // The decisions before the failing one are already in the cloud; their cards may join the study queue again.
        await refreshConflicts().catch(() => undefined);
        throw error;
      }

      const conflicts = await refreshConflicts();
      const syncStatus = conflicts.length > 0
        ? createSyncConflictStatus(conflicts.length)
        : createSyncSavedStatus("Konfliktentscheidung synchronisiert.", () => resolvedAt);
      emitStatus(syncStatus);
      return {
        resolved,
        conflicts,
        syncStatus,
      };
    },
  };

  return api;
}

export function createAccountSyncEngine(client: CloudClient, options: any = {}) {
  if (!options.userId || !options.device || !options.outbox) {
    throw new Error("Account-Sync braucht Nutzer-ID, accountgebundenen Speicher und Gerätedaten.");
  }
  return createSyncEngine({
    ...options,
    adapter: options.adapter ?? createDefaultAdapter(client, options.userId),
  });
}

export type AccountSyncEngine = ReturnType<typeof createAccountSyncEngine>;
