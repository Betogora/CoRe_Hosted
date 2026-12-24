import { host } from "#core/host.ts";
import { SYNC_MUTATION_TYPES, type EntityMutationPayload } from "./syncMutationPlanner.ts";
import { OUTDATED_APP_CODE } from "#core/coreApi.ts";
import { readProfilePatch } from "./profileIntegrity.ts";
import { outboxTarget } from "./replica/outboxMutations.ts";
import { LocalStorageError } from "./replica/sqlDatabase.ts";
import type { SyncStatus } from "#core/coreTypes.ts";
import type { SyncConflictDecision } from "./cloudConflicts.ts";
import { deriveNotePromptKeys, type MergeTable } from "#core/coreModel.ts";
import type { CloudClient } from "./cloudRepository.ts";
import { sendNarrowing, selectRowsByField, type CloudRow } from "./cloudQueries.ts";
import { cardFromRow, deckFromRow, noteFromRow, variantFromRow } from "./cloudRepositoryValidation.ts";
import {
  applyEntityWrites,
  deleteAccountEntities,
  patchAccountCloudProfile,
  recordAtomicReviews,
  registerAccountSyncDevice,
  shelveTexts,
  undoAtomicReview,
  type AtomicReviewPayload,
} from "./cloudRevisionedWrites.ts";
import type { CloudVersion } from "./replica/replicaMerge.ts";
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

type ThrownValue = { code?: unknown; status?: unknown; statusCode?: unknown; name?: unknown; message?: unknown; cause?: unknown } | null | undefined;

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

function createRetryableMutationError() {
  const error = new Error("Mindestens eine vorgemerkte Änderung konnte noch nicht synchronisiert werden.") as Error & { code: string };
  error.code = "sync_mutation_retry";
  return error;
}

function addMilliseconds(timestamp: string, milliseconds: number) {
  const parsed = Date.parse(timestamp);
  return new Date((Number.isFinite(parsed) ? parsed : Date.now()) + milliseconds).toISOString();
}

const TABLE_PHASES: Record<string, number> = { note_type_sources: 1, decks: 2, notes: 3, note_sources: 4, cards: 6, card_variants: 7, review_events: 8 };

/**
 * The order in which a sync sends: parents before children. A card its content no longer asks for goes with the content;
 * its own removal only waits for that. Other removals follow once every change has met the cloud's.
 * Answers come after them, as they count for removed cards too. A shelved text goes with its content or variant.
 */
function phaseOf(mutation: QueuedMutation) {
  if (mutation.type === SYNC_MUTATION_TYPES.profilePatch) return 0;
  if (mutation.type === SYNC_MUTATION_TYPES.shelvedText) return TABLE_PHASES[mutation.payload.entityTable!];
  if (mutation.type !== SYNC_MUTATION_TYPES.entityMutation) return 10;
  if (mutation.payload?.tombstone) return mutation.payload.promptGone ? 5 : 9;
  return TABLE_PHASES[String(mutation.table)] ?? 10;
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

type SyncMutationPayload = AtomicReviewPayload & EntityMutationPayload & { profile?: unknown; entityTable?: string };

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
  offline?: boolean;
  retryScheduled?: boolean;
}

const SYNC_SLICE_SIZE = 1_000;
const REVIEW_PAGE_SIZE = 500;
const LAST_PHASE = 10;
const MERGE_ROUNDS = 5;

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

const FROM_ROW = { decks: deckFromRow, notes: noteFromRow, cards: (row: CloudRow) => cardFromRow(row), card_variants: variantFromRow } as const;
const isMergeTable = (table: string | null): table is MergeTable => Object.hasOwn(FROM_ROW, table ?? "");

function createDefaultAdapter(client: CloudClient, userId: string) {
  /** A card another device deleted returns only while its content still asks for it. */
  const cloudVersions = async (found: Array<{ table: MergeTable; entityId: string; row: CloudRow }>): Promise<CloudVersion[]> => {
    const versions = found.map(({ table, entityId, row }): CloudVersion => ({ table, entityId, entity: FROM_ROW[table](row), promptExists: true }));
    const deletedNotes = versions.filter(({ table, entity }) => table === "notes" && entity.deletedAt);
    const deckOf = new Map((await selectRowsByField(client, "cards", userId, "note_id", deletedNotes.map(({ entityId }) => entityId))).map((row) => cardFromRow(row)).map((card) => [card.noteId, card.deckId]));
    for (const version of deletedNotes) version.deckId = deckOf.get(version.entityId);
    const deleted = versions.filter(({ table, entity }) => entity.deletedAt && (table === "cards" || table === "card_variants"));
    if (!deleted.length) return versions;
    const variantCards = await selectRowsByField(client, "cards", userId, "id", deleted.flatMap(({ entity }) => "cardId" in entity ? [entity.cardId] : []));
    const cardOf = new Map([...variantCards.map((row) => cardFromRow(row)), ...deleted.flatMap(({ entity }) => "noteId" in entity ? [entity] : [])].map((card) => [card.id, card]));
    const notes = new Map((await selectRowsByField(client, "notes", userId, "id", [...cardOf.values()].map((card) => card.noteId))).map(noteFromRow).map((note) => [note.id, deriveNotePromptKeys(note.content)]));
    for (const version of deleted) {
      const card = cardOf.get("cardId" in version.entity ? version.entity.cardId : version.entity.id);
      version.promptExists = Boolean(card && notes.get(card.noteId)?.includes(card.promptKey));
    }
    return versions;
  };
  return {
    registerDevice(device: ReturnType<typeof normalizeDevice>, context: { lastSeenAt?: string } = {}) {
      return registerAccountSyncDevice(client, device, { lastSeenAt: context.lastSeenAt, userId });
    },
    /** `entities` holds the replica values of the entity mutations; one without a value names an entity that is gone. */
    async applyMutationBatch(mutations: QueuedMutation[], context: { deviceId?: string; flushedAt?: string; entities?: ReadonlyMap<string, unknown> } = {}) {
      const acknowledgedMutationIds: string[] = [];
      const failedMutationIds: string[] = [];
      const failures: Array<{ mutationId: string; error: unknown }> = [];
      const versions: Array<{ table: MergeTable; entityId: string; row: CloudRow }> = [];
      const persistedRows: Array<{ table: string | null | undefined; row: unknown; entity?: unknown; mutationId?: string }> = [];
      const recordFailure = (mutationId: string, error: unknown) => {
        failedMutationIds.push(mutationId);
        failures.push({ mutationId, error });
      };
      const acknowledgeReview = (mutationId: string, acknowledged: { rows?: { card?: unknown; variant?: unknown }; entities?: { card?: unknown; variant?: unknown } }) => {
        acknowledgedMutationIds.push(mutationId);
        if (acknowledged.rows?.card) persistedRows.push({ table: "cards", row: acknowledged.rows.card, entity: acknowledged.entities?.card, mutationId });
        if (acknowledged.rows?.variant) persistedRows.push({ table: "card_variants", row: acknowledged.rows.variant, entity: acknowledged.entities?.variant, mutationId });
      };
      const deviceId = context.deviceId;
      const runKey = (mutation: QueuedMutation) => mutation.type === SYNC_MUTATION_TYPES.entityMutation ? mutation.payload?.tombstone ? "removals" : `entity:${mutation.table}`
        : mutation.type === SYNC_MUTATION_TYPES.reviewAtomic || mutation.type === SYNC_MUTATION_TYPES.shelvedText ? mutation.type : null;
      const sendRun = async (items: QueuedMutation[], send: (items: QueuedMutation[]) => Promise<unknown>) => {
        const results = await sendNarrowing(items, async (part) => {
          await send(part);
          return part.map(() => null);
        });
        results.forEach((result, index) => {
          if (result) recordFailure(items[index].id, result.error);
          else acknowledgedMutationIds.push(items[index].id);
        });
      };
      for (let runStart = 0; runStart < mutations.length;) {
        const mutation = mutations[runStart];
        const key = runKey(mutation);
        let runEnd = runStart + 1;
        while (key && runEnd < mutations.length && runKey(mutations[runEnd]) === key) runEnd += 1;
        const run = mutations.slice(runStart, runEnd);
        runStart = runEnd;
        if (key === "removals") {
          // The write of its content has already removed a card it no longer asks for.
          const gone = run.filter(({ payload }) => payload.promptGone);
          acknowledgedMutationIds.push(...gone.map(({ id }) => id));
          if (gone.length < run.length) await sendRun(run.filter((item) => !gone.includes(item)), (items) => deleteAccountEntities(client, items.map(({ table, entityId, payload }) => ({
            table: String(table), id: String(entityId), deleted_at: payload.deletedAt!, seen: payload.seen ?? null, deck_ids: payload.deckIds,
          })), { deviceId }));
          continue;
        }
        if (mutation.type === SYNC_MUTATION_TYPES.shelvedText) {
          await sendRun(run, (items) => shelveTexts(client, userId, items.map((item) => ({ ...item.payload as unknown as Omit<Parameters<typeof shelveTexts>[2][number], "id">, id: String(item.entityId) }))));
          continue;
        }
        if (mutation.type === SYNC_MUTATION_TYPES.entityMutation) {
          const sent = run.filter((item) => {
            if (context.entities?.has(item.id)) return true;
            acknowledgedMutationIds.push(item.id);
            return false;
          });
          try {
            const results = await applyEntityWrites(client, String(mutation.table), sent.map((item) => ({
              entityId: String(item.entityId),
              baseRevision: item.baseRevision,
              entity: context.entities!.get(item.id),
            })), { deviceId, flushedAt: context.flushedAt, userId });
            sent.forEach((item, index) => {
              const result = results[index];
              if ("error" in result) return recordFailure(item.id, result.error);
              if ("cloudRow" in result) {
                if (isMergeTable(item.table)) versions.push({ table: item.table, entityId: String(item.entityId), row: result.cloudRow });
                return;
              }
              acknowledgedMutationIds.push(item.id);
              persistedRows.push({ table: item.table, row: result.persistedRow, mutationId: item.id });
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
        if (!([SYNC_MUTATION_TYPES.profilePatch, SYNC_MUTATION_TYPES.reviewUndo] as string[]).includes(mutation.type)) {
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
          } else {
            acknowledgeReview(mutation.id, await undoAtomicReview(client, mutation.payload));
          }
        } catch (error) {
          recordFailure(mutation.id, error);
        }
      }
      return { acknowledgedMutationIds, failedMutationIds, failures, versions: await cloudVersions(versions), persistedRows };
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
  reloadNotes,
  listConflicts: loadConflicts,
  resolveConflict,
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
    // Also with an empty outbox: then the pull failed, and this device still lacks changes of the others.
    const pendingCount = outbox.count();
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

  async function refreshConflicts() {
    const conflicts = loadConflicts ? await loadConflicts() : [];
    await persistConflictState?.(conflicts);
    return conflicts;
  }

  /** Sends one slice and takes over what the cloud confirmed; returns what it held in another version. `failures` are per `outboxTarget`. */
  async function sendSlice(slice: QueuedMutation[], flushedAt: string, failures: Map<string, unknown>): Promise<CloudVersion[]> {
    try {
      const entities = await outbox.readEntities(slice);
      const result = await adapter.applyMutationBatch(slice, { deviceId: syncDevice.id, flushedAt, entities });
      const sliceById = new Map(slice.map((mutation) => [mutation.id, mutation]));
      const acknowledged = (result?.acknowledgedMutationIds ?? []).filter((id: string) => sliceById.has(id));
      if (acknowledged.length > 0 && result.persistedRows?.length > 0) await persistMutationAcknowledgements?.(result.persistedRows);
      const errors = new Map<string, unknown>((result?.failures ?? []).map(({ mutationId, error }: { mutationId: string; error: unknown }) => [mutationId, error]));
      const failed = (result?.failedMutationIds ?? []).filter((id: string) => sliceById.has(id));
      const cardless = failed.filter((id: string) => (errors.get(id) as ThrownValue)?.code === "P0002");
      const forgotten = new Set<string>(cardless.length && outbox.forgetAnswersOfGoneCards ? await outbox.forgetAnswersOfGoneCards(cardless) : []);
      const kept = failed.filter((id: string) => !forgotten.has(id));
      outbox.confirmRevisions((result?.persistedRows ?? []).flatMap(({ mutationId, row }: { mutationId?: string; row?: { revision?: unknown } }) => {
        const mutation = mutationId ? sliceById.get(mutationId) : undefined;
        return mutation?.type === SYNC_MUTATION_TYPES.entityMutation && Number.isSafeInteger(row?.revision) ? [{ ...mutation, revision: row!.revision as number }] : [];
      }));
      outbox.remove(acknowledged);
      outbox.markFailed(kept, new Error("Mutation konnte nicht synchronisiert werden."));
      for (const id of kept) failures.set(outboxTarget(sliceById.get(id)!), errors.get(id) ?? createRetryableMutationError());
      return result?.versions ?? [];
    } catch (error) {
      outbox.markFailed(slice.map((mutation) => mutation.id), error);
      throw error;
    }
  }

  /**
   * Sends the changes waiting when the sync began and those that merging them brings about; later ones go next time.
   * Once a later one replaces one of these, all that wait go along: the entity is sent as it is now, and what changed
   * together with it, such as the cards of a content, must not stay behind.
   */
  async function sendChanges(batch: QueuedMutation[], flushedAt: string) {
    const failures = new Map<string, unknown>();
    const wanted = new Set<string>();
    const known = new Set<string>();
    const include = (mutations: QueuedMutation[]) => mutations.forEach((mutation) => { wanted.add(outboxTarget(mutation)); known.add(mutation.id); });
    include(batch);
    let restarts = 0;
    for (let phase = 0; phase <= LAST_PHASE; phase += 1) {
      const pending = (outbox.listPending() as QueuedMutation[]).filter((mutation) => !failures.size || !failures.has(outboxTarget(mutation)));
      if (restarts < MERGE_ROUNDS && pending.some((mutation) => !known.has(mutation.id) && wanted.has(outboxTarget(mutation)))) {
        include(pending);
        restarts += 1;
        phase = 0;
      }
      let sending = pending.filter((mutation) => phaseOf(mutation) === phase && wanted.has(outboxTarget(mutation)));
      for (let round = 1; sending.length > 0; round += 1) {
        const versions: CloudVersion[] = [];
        // Each slice is confirmed locally before the next is sent, so an interrupted large upload keeps its progress.
        for (let start = 0; start < sending.length; start += SYNC_SLICE_SIZE) {
          const slice = sending.slice(start, start + SYNC_SLICE_SIZE);
          // A take-back waits with its answer that failed, and the removal of a card with the content that no longer asks for it.
          const waiting = slice.filter((mutation) => (
            mutation.type === SYNC_MUTATION_TYPES.reviewUndo && failures.has(outboxTarget({ ...mutation, type: SYNC_MUTATION_TYPES.reviewAtomic }))
            || mutation.payload?.promptGone && failures.has(outboxTarget({ ...mutation, table: "notes", entityId: mutation.payload.promptGone.noteId }))
          ));
          const retry = createRetryableMutationError();
          outbox.markFailed(waiting.map((mutation) => mutation.id), retry);
          for (const mutation of waiting) failures.set(outboxTarget(mutation), retry);
          versions.push(...await sendSlice(slice.filter((mutation) => !waiting.includes(mutation)), flushedAt, failures));
          await outbox.flushPersistence();
        }
        if (!versions.length) break;
        const again = new Set(await outbox.applyCloudVersions(versions));
        const renewed = (outbox.listPending() as QueuedMutation[]).filter((mutation) => again.has(mutation.id));
        include(renewed);
        sending = renewed.filter((mutation) => phaseOf(mutation) === phase);
        // Another device keeps changing the same entities.
        if (round === MERGE_ROUNDS && sending.length) {
          for (const mutation of sending) failures.set(outboxTarget(mutation), createRetryableMutationError());
          break;
        }
      }
    }
    return failures;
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
    status: () => currentStatus,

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
        if (batch.length > 0 && !adapter.applyMutationBatch) throw new Error("Sync-Adapter unterstützt diese Mutation nicht.");
        const failures = await sendChanges(batch, result.flushedAt!);
        // Everything else reached the cloud. The first failure is the cause, as later ones may follow from it.
        if (failures.size) throw [...failures.values()][0];
        await outbox.flushPersistence();
        await reloadNotes?.();
        // Listed alongside the pull; stored after it, because conflict markers resolve decks and notes to pulled cards.
        const listedConflicts = conflictsKnownEmpty && batch.length === 0
          ? Promise.resolve([])
          : loadConflicts ? loadConflicts() : Promise.resolve([]);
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
        if (isRetryableSyncError(error)) {
          scheduleRetry(error);
          return deferredResult({
            offline: isConnectivityError(error) || !safelyIsOnline(),
            retryScheduled: retryTimer !== null,
          });
        }
        emitStatus(createSyncErrorStatus(error instanceof LocalStorageError || (error as ThrownValue)?.code === OUTDATED_APP_CODE ? (error as Error).message : undefined));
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
        // A sync that failed before it had no retry.
        if (outbox.count() > 0 || lastRetryableError) flushForActiveLifecycle();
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

    listConflicts: refreshConflicts,

    async resolveConflicts(conflictIds: string[], decision: SyncConflictDecision) {
      emitStatus(createSyncSavingStatus());
      try {
        for (const conflictId of conflictIds) await resolveConflict(conflictId, decision);
      } catch (error) {
        // The decisions before the failing one already count; their cards may join the study queue again.
        await refreshConflicts().catch(() => undefined);
        throw error;
      }
      // A decision for this device's text is an edit like any other.
      const { deferred } = await api.flush({ force: true });
      const conflicts = await refreshConflicts();
      if (!deferred) emitStatus(conflicts.length > 0 ? createSyncConflictStatus(conflicts.length) : createSyncSavedStatus("Konfliktentscheidung synchronisiert.", now));
      return { conflicts, syncStatus: currentStatus };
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
