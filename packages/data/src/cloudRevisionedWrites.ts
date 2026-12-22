import { createProfilePatchRow, createProfileRow } from "./cloudAuth.ts";
import type { Card, CardVariant, ReviewEvent } from "#core/coreTypes.ts";
import {
  cardFromRow,
  deckFromRow,
  noteFromRow,
  validateAccountRows,
  requireJsonRecord,
  validateRevisionAcknowledgements,
  validateSyncConflictRows,
  variantFromRow,
  type AccountTable,
  type SyncConflictRow,
} from "./cloudRepositoryValidation.ts";
import { createMainThreadBudget } from "#core/mainThreadBudget.ts";
import { readCompleteProfile, type ProfilePatch } from "./profileIntegrity.ts";
import {
  type CloudRow,
  type CloudUser,
  type CloudClient,
  cloudTable,
  entityRows,
  ACCOUNT_UPSERT_CONFLICT,
  UPSERT_TABLES,
  REVISIONED_TABLE_SET,
  CLOUD_WRITE_CONCURRENCY,
  nowIso,
  toArray,
  toJson,
  normalizeRevision,
  authenticatedUserForKnownSession,
  requireNonEmptyString,
  requireTimestamp,
  chunkRows,
  mapWithConcurrency,
  sendNarrowing,
  upsertRows,
  selectExistingIds,
  selectRowsByField,
  selectRowById,
  requireBaseRevision,
} from "./cloudQueries.ts";
import {
  deckToCloudRow,
  noteToCloudRow,
  studyToCloudColumns,
  cardToCloudRow,
  variantToCloudRow,
  reviewEventToCloudRow,
  noteTypeSourceToCloudRow,
  noteSourceToCloudRow,
} from "./cloudRows.ts";
import {
  CARD_STUDY_FIELDS,
  SyncConflictChangedError,
  chosenConflictRow,
  createConflictProjection,
  normalizeConflictDecision,
  rowsHaveSameContent,
  throwRevisionConflict,
  type ConflictDecision,
} from "./cloudConflicts.ts";

export async function deleteAccountDeckTree(
  client: CloudClient,
  deckId: string | undefined,
  { deletedAt = new Date().toISOString(), deviceId = null }: { deletedAt?: string; deviceId?: string | null } = {},
) {
  const { data, error } = await client.rpc("delete_account_deck_tree", {
    p_deck_id: requireNonEmptyString(deckId, "Stapel-ID fehlt."),
    p_deleted_at: deletedAt,
    p_device_id: deviceId,
  });
  if (error) throw error;
  const candidate = requireJsonRecord(data, "Deckbaum-Löschantwort ist ungültig.");
  if (!Array.isArray(candidate.deletedDeckIds) || candidate.deletedDeckIds.some((id) => typeof id !== "string")) {
    throw new Error("Deckbaum-Löschantwort enthält ungültige Stapel-IDs.");
  }
  const deletedCardCount = Number(candidate.deletedCardCount ?? 0);
  const deletedNoteCount = Number(candidate.deletedNoteCount ?? 0);
  if (!Number.isSafeInteger(deletedCardCount) || deletedCardCount < 0 || !Number.isSafeInteger(deletedNoteCount) || deletedNoteCount < 0) {
    throw new Error("Deckbaum-Löschantwort enthält eine ungültige Anzahl.");
  }
  return { deletedDeckIds: candidate.deletedDeckIds as string[], deletedCardCount, deletedNoteCount };
}

export async function registerAccountSyncDevice(client: CloudClient, device: { id?: unknown; label?: unknown; userAgent?: unknown }, { lastSeenAt, userId }: { lastSeenAt?: string; userId?: string } = {}) {
  const id = requireNonEmptyString(device?.id, "Geräte-ID fehlt.");
  const label = requireNonEmptyString(device?.label, "Gerätebezeichnung fehlt.");
  if (typeof device?.userAgent !== "string") throw new Error("User-Agent des Geräts fehlt.");
  const seenAt = requireTimestamp(lastSeenAt, nowIso, "Zeitpunkt der Geräte-Registrierung ist ungültig.");
  const user = await authenticatedUserForKnownSession(client, userId);
  const row = {
    id,
    user_id: user.id,
    label,
    last_seen_at: seenAt,
    user_agent: device.userAgent,
  };
  const { data, error } = await cloudTable(client, "sync_devices")
    .upsert(row, { onConflict: ACCOUNT_UPSERT_CONFLICT })
    .select("*")
    .single();
  if (error) throw error;
  if (!data) throw new Error("Dieses Gerät konnte nicht für die Synchronisierung registriert werden.");
  return data;
}

function updatePayload(row: CloudRow, { revision, deviceId, now }: { revision: number; deviceId: string; now: () => string }) {
  const payload = Object.fromEntries(Object.entries(row).filter(([key]) => !["id", "user_id", "created_at"].includes(key)));
  payload.revision = revision;
  payload.updated_by_device_id = deviceId ?? row.updated_by_device_id ?? null;
  if (Object.hasOwn(payload, "updated_at")) payload.updated_at = now();
  return payload;
}

function revisionMutationResult(entityTable: string, row: CloudRow | null | undefined, { applied = false, idempotent = false }: { applied?: boolean; idempotent?: boolean } = {}) {
  return {
    entityTable,
    entityId: row?.id ?? null,
    revision: row?.revision == null ? null : normalizeRevision(row.revision),
    deletedAt: row?.deleted_at ?? null,
    updatedByDeviceId: row?.updated_by_device_id ?? null,
    persistedRow: row?.id ? row : null,
    applied,
    idempotent,
  };
}

/** Card edits never overwrite the remote study state; reviews own it via `record_review_atomic`. */
function preserveRemoteLearningProjection(entityTable: string, desiredRow: CloudRow, remoteRow: CloudRow | null) {
  if (!remoteRow) return desiredRow;
  if (entityTable === "cards") {
    return { ...desiredRow, ...Object.fromEntries(CARD_STUDY_FIELDS.map((field) => [field, remoteRow[field]])) };
  }
  if (entityTable === "card_variants") {
    return { ...desiredRow, performance: remoteRow.performance };
  }
  return desiredRow;
}

interface RevisionedWriteOptions {
  deviceId?: string;
  /** The signed-in account; without it each write first asks the auth server. */
  userId?: string;
  flushedAt?: string;
}

async function softDeleteEntityForUser(client: CloudClient, user: CloudUser, input: { entityTable?: unknown; entityId?: unknown; baseRevision?: unknown; deletedAt?: unknown } = {}, options: RevisionedWriteOptions = {}) {
  const entityTable = requireNonEmptyString(input.entityTable, "Tabelle für Soft-Delete fehlt.");
  if (!REVISIONED_TABLE_SET.has(entityTable)) throw new Error(`Soft-Delete ist für diese Tabelle nicht erlaubt: ${entityTable}`);
  const entityId = requireNonEmptyString(input.entityId, "Entitäts-ID für Soft-Delete fehlt.");
  const baseRevision = requireBaseRevision(input.baseRevision);
  const deviceId = requireNonEmptyString(options.deviceId, "Geräte-ID fehlt.");
  const deletedAt = requireTimestamp(input.deletedAt ?? options.flushedAt, nowIso, "Löschzeitpunkt ist ungültig.");
  const remoteRow = await selectRowById(client, entityTable, user.id, entityId, entityRows(entityTable));

  if (!remoteRow) return revisionMutationResult(entityTable, { id: entityId }, { idempotent: true });
  if (remoteRow.deleted_at) return revisionMutationResult(entityTable, remoteRow, { idempotent: true });
  if (normalizeRevision(remoteRow.revision) !== baseRevision) {
    return throwRevisionConflict(client, user, {
      entityTable,
      entityId,
      baseRevision,
      localValue: { id: entityId, revision: baseRevision, deleted_at: deletedAt },
      remoteValue: remoteRow,
      deviceId,
      createdAt: deletedAt,
    });
  }

  const payload = {
    deleted_at: deletedAt,
    revision: normalizeRevision(baseRevision) + 1,
    updated_by_device_id: deviceId,
    updated_at: deletedAt,
  };
  const { data, error } = await cloudTable(client, entityTable)
    .update(payload)
    .eq("user_id", user.id)
    .eq("id", entityId)
    .eq("revision", baseRevision)
    .select("*");
  if (error) throw error;
  const [deleted] = validateRevisionAcknowledgements(data ?? []);
  if (deleted) return revisionMutationResult(entityTable, deleted, { applied: true });

  const latest = await selectRowById(client, entityTable, user.id, entityId, entityRows(entityTable));
  if (!latest || latest.deleted_at) return revisionMutationResult(entityTable, latest ?? { id: entityId }, { idempotent: true });
  return throwRevisionConflict(client, user, {
    entityTable,
    entityId,
    baseRevision,
    localValue: { id: entityId, revision: baseRevision, deleted_at: deletedAt },
    remoteValue: latest,
    deviceId,
    createdAt: deletedAt,
  });
}

const ACKNOWLEDGEMENT_COLUMNS = "id, revision, updated_at, deleted_at, updated_by_device_id";

export interface CloudEntityPage {
  table: AccountTable;
  entities: any[];
  reset: boolean;
}

function projectCloudEntities(table: AccountTable, rows: CloudRow[]) {
  if (table === "decks") return rows.map(deckFromRow);
  if (table === "notes") return rows.map(noteFromRow);
  if (table === "cards") return rows.map((row) => cardFromRow(row));
  return rows.map(variantFromRow);
}

/** A write of one entity's replica values; `deletedAt` removes it instead. */
export interface EntityWrite {
  entityId: string;
  baseRevision: number | null;
  entity?: any;
  deletedAt?: string | null;
}

export type EntityWriteResult = { persistedRow: CloudRow | null; error?: undefined } | { error: unknown; persistedRow?: undefined };

function entityRow(entityTable: string, entity: EntityWrite["entity"], userId: string) {
  if (entityTable === "decks") return deckToCloudRow(entity, userId);
  if (entityTable === "notes") return noteToCloudRow(entity, userId);
  if (entityTable === "cards") return cardToCloudRow(entity, userId);
  if (entityTable === "card_variants") return variantToCloudRow(entity, userId);
  if (entityTable === "note_type_sources") return noteTypeSourceToCloudRow(entity, userId);
  if (entityTable === "note_sources") return noteSourceToCloudRow(entity, userId);
  return null;
}

async function upsertImportSourceRows(client: CloudClient, user: CloudUser, entityTable: string, writes: EntityWrite[], { deviceId, flushedAt }: { deviceId: string; flushedAt: string }) {
  const rows: CloudRow[] = writes.map((write) => ({ ...entityRow(entityTable, write.entity, user.id), updated_at: flushedAt, updated_by_device_id: deviceId }));
  const persisted: CloudRow[] = [];
  for (const chunk of await chunkRows(rows)) {
    const { data, error } = await cloudTable(client, entityTable).upsert(chunk, { onConflict: ACCOUNT_UPSERT_CONFLICT }).select(ACKNOWLEDGEMENT_COLUMNS);
    if (error) throw error;
    persisted.push(...validateRevisionAcknowledgements(data ?? []));
  }
  const persistedById = new Map(persisted.map((row) => [row.id, row]));
  return rows.map((row): EntityWriteResult => ({ persistedRow: persistedById.get(row.id) ?? row }));
}

async function insertReviewEvents(client: CloudClient, user: CloudUser, writes: EntityWrite[], deviceId: string) {
  const desiredRows = writes.map((write) => reviewEventToCloudRow(write.entity, user.id, { deviceId }));
  const remoteRows = await selectRowsByField(client, "review_events", user.id, "id", desiredRows.map((row) => row.id));
  const remoteById = new Map(remoteRows.map((row) => [row.id, row]));
  const missingRows = desiredRows.filter((row) => !remoteById.has(row.id));
  if (missingRows.length) {
    await upsertRows(client, "review_events", missingRows, { ignoreDuplicates: true, concurrency: CLOUD_WRITE_CONCURRENCY });
    const confirmedRows = await selectRowsByField(client, "review_events", user.id, "id", missingRows.map((row) => row.id));
    for (const row of confirmedRows) remoteById.set(row.id, row);
  }
  return desiredRows.map((row): EntityWriteResult => {
    const persistedRow = remoteById.get(row.id);
    return persistedRow ? { persistedRow } : { error: new Error(`Review-Ereignis ${row.id} wurde nicht bestätigt.`) };
  });
}

/** A write the server could not place yet, such as an insert racing another tab of this device; the next sync retries it. */
function retryableWriteError(entityTable: string, entityId: string) {
  return Object.assign(new Error(`Die Änderung an ${entityTable} ${entityId} wird erneut gesendet.`), { code: "sync_mutation_retry" });
}

const entityWriteResponseSchema = (data: unknown) => {
  if (!Array.isArray(data) || data.some((entry) => !entry || typeof entry !== "object" || typeof entry.id !== "string"
    || !["applied", "idempotent", "conflict", "retry"].includes(entry.status))) {
    throw new Error("Die Cloud-Antwort auf eine Mengenänderung hatte ein ungültiges Format.");
  }
  return data as Array<{ id: string; status: "applied" | "idempotent" | "conflict" | "retry"; row?: unknown }>;
};

/**
 * Sends one page of writes to a revisioned table in a single request; the server checks each row against its own base
 * revision. A conflicting row is recorded as a sync conflict and returned as its error, the other rows still apply.
 */
async function applyRevisionedWrites(client: CloudClient, user: CloudUser, entityTable: string, page: Array<{ write: EntityWrite; desired: CloudRow | null; payload: object }>, { deviceId, flushedAt }: { deviceId: string; flushedAt: string }) {
  const writes = page.map((entry) => entry.write);
  const desired = page.map((entry) => entry.desired);
  const { data, error } = await client.rpc("apply_entity_mutations", {
    p_table: entityTable,
    p_rows: page.map((entry) => entry.payload),
    p_device_id: deviceId,
    p_flushed_at: flushedAt,
  });
  if (error) throw error;
  const responses = entityWriteResponseSchema(data);
  if (responses.length !== writes.length) throw new Error("Die Cloud-Antwort auf eine Mengenänderung ist unvollständig.");
  const results = responses.map((response, index): EntityWriteResult | null => {
    const write = writes[index];
    if (response.id !== write.entityId) throw new Error("Die Cloud-Antwort auf eine Mengenänderung passt nicht zu ihren Zeilen.");
    if (response.status === "retry") return { error: retryableWriteError(entityTable, write.entityId) };
    if (response.status === "conflict") return null;
    const row = response.row as CloudRow | undefined;
    return { persistedRow: row && Object.hasOwn(row, "revision") ? validateRevisionAcknowledgements([row])[0] : { id: write.entityId } };
  });
  // Recording a conflict takes two requests; a page may hold a thousand of them.
  await mapWithConcurrency([...results.keys()].filter((index) => results[index] === null), async (index) => {
    const write = writes[index];
    const response = responses[index];
    const remoteValue = (response.row ?? {}) as CloudRow;
    const localValue = write.deletedAt
      ? { id: write.entityId, revision: write.baseRevision, deleted_at: write.deletedAt }
      : preserveRemoteLearningProjection(entityTable, desired[index]!, response.row ? remoteValue : null);
    try {
      results[index] = await throwRevisionConflict(client, user, {
        entityTable,
        entityId: write.entityId,
        baseRevision: write.baseRevision,
        localValue,
        remoteValue,
        deviceId,
        createdAt: write.deletedAt ?? flushedAt,
      });
    } catch (conflictError) {
      results[index] = { error: conflictError };
    }
  });
  return results as EntityWriteResult[];
}

const ENTITY_PAGE_ROWS = 1_000;
// Sending a page serializes it on the main thread within one task; half a MiB keeps that task below 50 ms.
const ENTITY_PAGE_BYTES = 512 * 1024;

/** Writes entities of one table; a revisioned table takes a page of up to 1,000 rows in one request. Errors stay per row. */
export async function applyEntityWrites(client: CloudClient, entityTable: string, writes: EntityWrite[], options: RevisionedWriteOptions = {}): Promise<EntityWriteResult[]> {
  if (!writes.length) return [];
  const user = await authenticatedUserForKnownSession(client, options.userId);
  const context = {
    deviceId: requireNonEmptyString(options.deviceId, "Geräte-ID fehlt."),
    flushedAt: requireTimestamp(options.flushedAt, nowIso, "Flush-Zeitpunkt ist ungültig."),
  };
  if (!REVISIONED_TABLE_SET.has(entityTable)) {
    if (writes.some((write) => write.deletedAt)) throw new Error(`Soft-Delete ist für diese Tabelle nicht erlaubt: ${entityTable}`);
    if (!UPSERT_TABLES.has(entityTable) && entityTable !== "review_events") throw new Error(`Entity-Mutation wird für ${entityTable} nicht unterstützt.`);
    return sendNarrowing(writes, (page) => UPSERT_TABLES.has(entityTable) ? upsertImportSourceRows(client, user, entityTable, page, context) : insertReviewEvents(client, user, page, context.deviceId));
  }
  const budget = createMainThreadBudget(25);
  const results = new Array<EntityWriteResult>(writes.length);
  const entries: Array<{ index: number; write: EntityWrite; desired: CloudRow | null; payload: object }> = [];
  for (const [index, write] of writes.entries()) {
    await budget();
    try {
      const desired = write.deletedAt ? null : entityRow(entityTable, write.entity, user.id) as CloudRow;
      const { user_id: _user, ...row } = desired ?? { id: write.entityId };
      entries.push({ index, write, desired, payload: write.deletedAt ? { base_revision: write.baseRevision, deleted_at: write.deletedAt, row } : { base_revision: write.baseRevision, row } });
    } catch (error) {
      results[index] = { error };
    }
  }
  const entryOf = new Map(entries.map((entry) => [entry.payload, entry]));
  const pages = (await chunkRows(entries.map((entry) => entry.payload), ENTITY_PAGE_ROWS, ENTITY_PAGE_BYTES)).map((payloads) => payloads.map((payload) => entryOf.get(payload)!));
  // A parent deck must exist before the page with its children.
  await mapWithConcurrency(pages, async (page) => {
    const pageResults = await sendNarrowing(page, (entries) => applyRevisionedWrites(client, user, entityTable, entries, context));
    page.forEach((entry, position) => { results[entry.index] = pageResults[position] as EntityWriteResult; });
  }, entityTable === "decks" ? 1 : CLOUD_WRITE_CONCURRENCY);
  return results;
}

/** A missing review function (server not yet migrated) stays retryable; the local change remains queued. */
function throwReviewRpcError(error: { code?: unknown; message?: unknown } | null, name: string, action: string) {
  if (!error) return;
  if (String(error.code ?? "") === "PGRST202" || String(error.code ?? "") === "42883" || new RegExp(`${name}|function.*does not exist`, "i").test(String(error.message ?? ""))) {
    const unavailable = new Error(`${action} ist auf dem Server noch nicht verfügbar. Die lokale Änderung bleibt vorgemerkt.`) as Error & { code: string };
    unavailable.code = "review_rpc_unavailable";
    throw unavailable;
  }
  throw error;
}

export interface AtomicReviewPayload {
  card?: Pick<Card, "id" | "study" | "updatedAt">;
  variant?: Pick<CardVariant, "id" | "performance" | "updatedAt"> | null;
  event?: ReviewEvent;
}

function atomicReviewRows(response: unknown, message: string) {
  const record = requireJsonRecord(response, message);
  const rows = {
    card: validateAccountRows("cards", [record.card])[0],
    variant: record.variant == null ? null : validateAccountRows("card_variants", [record.variant])[0],
  };
  return { rows, entities: { card: cardFromRow(rows.card), variant: rows.variant ? variantFromRow(rows.variant) : null } };
}

/** Records answers in one request; the server applies them in order and all or none. */
export async function recordAtomicReviews(client: CloudClient, inputs: AtomicReviewPayload[], { deviceId, userId }: { deviceId?: string; userId?: string } = {}) {
  const user = await authenticatedUserForKnownSession(client, userId);
  const { data, error } = await client.rpc("record_reviews_atomic", {
    p_reviews: inputs.map(({ card, variant, event }) => ({
      card_id: card?.id,
      study: card ? studyToCloudColumns(card.study) : {},
      card_updated_at: card?.updatedAt ?? event?.answeredAt,
      variant_id: variant?.id ?? null,
      variant_performance: variant ? toJson(variant.performance, {}) : null,
      variant_updated_at: variant?.updatedAt ?? event?.answeredAt ?? null,
      event: reviewEventToCloudRow(event as ReviewEvent, user.id, { deviceId }),
    })),
    p_device_id: deviceId,
  });
  throwReviewRpcError(error, "record_reviews_atomic", "Die atomare Review-Synchronisierung");
  if (!Array.isArray(data) || data.length !== inputs.length) throw new Error("Die atomare Review-Antwort hatte ein ungültiges Format.");
  return data.map((response) => atomicReviewRows(response, "Die atomare Review-Antwort hatte ein ungültiges Format."));
}

/** `profile` is the full local profile; it only fills a row that does not exist yet. */
export async function patchAccountCloudProfile(client: CloudClient, patch: ProfilePatch | null, profile: unknown, { mutationId, userId }: { mutationId?: string; userId?: string } = {}) {
  const resolvedMutationId = requireNonEmptyString(mutationId, "Mutation-ID fehlt.");
  if (!patch) throw new Error("Profilpatch fehlt.");
  const user = await authenticatedUserForKnownSession(client, userId);
  const complete = readCompleteProfile(profile, user.id);
  const { id: _id, updated_at: _updatedAt, ...insertRow } = createProfileRow(complete ?? {}, { ...user, email: complete?.email ?? null });
  const { error } = await client.rpc("patch_account_profile", { p_patch: createProfilePatchRow(patch), p_insert: insertRow });
  if (error) throw error;
  return { acknowledgedMutationId: resolvedMutationId };
}

async function persistConflictChoice(client: CloudClient, user: CloudUser, conflictRow: SyncConflictRow, normalized: ConflictDecision, { deviceId, resolvedAt }: { deviceId: string; resolvedAt: string }) {
  const entityTable = conflictRow.entity_table;
  if (!REVISIONED_TABLE_SET.has(entityTable)) throw new Error(`Konfliktauflösung ist für ${entityTable} nicht unterstützt.`);
  const currentRemote = await selectRowById(client, entityTable, user.id, conflictRow.entity_id, entityRows(entityTable));
  let chosen = chosenConflictRow(normalized);
  const chosenMissing = Boolean(chosen && Object.keys(chosen).length === 0);
  if (chosen && !chosenMissing && !chosen.deleted_at) chosen = preserveRemoteLearningProjection(entityTable, chosen, currentRemote);
  const expectedRemoteRevision = conflictRow.remote_revision == null ? null : normalizeRevision(conflictRow.remote_revision);
  const currentRemoteRevision = currentRemote?.revision == null ? null : normalizeRevision(currentRemote.revision);
  const alreadyApplied = Boolean(currentRemote && chosen && rowsHaveSameContent(chosen, currentRemote, conflictRow.entity_table));
  if (currentRemoteRevision !== expectedRemoteRevision && !alreadyApplied) throw new SyncConflictChangedError();

  if (normalized.action === "keep-remote") return currentRemote;
  if (alreadyApplied) return currentRemote;
  if (chosenMissing || chosen?.deleted_at) {
    if (!currentRemote || currentRemote.deleted_at) return currentRemote;
    await softDeleteEntityForUser(client, user, {
      entityTable,
      entityId: conflictRow.entity_id,
      baseRevision: currentRemoteRevision,
      deletedAt: chosen?.deleted_at ?? resolvedAt,
    }, { deviceId, flushedAt: resolvedAt });
    return selectRowById(client, entityTable, user.id, conflictRow.entity_id, entityRows(entityTable));
  }

  const candidate = {
    ...chosen,
    id: conflictRow.entity_id,
    user_id: user.id,
    created_at: chosen?.created_at ?? currentRemote?.created_at ?? resolvedAt,
    revision: currentRemoteRevision == null ? 1 : currentRemoteRevision + 1,
    updated_by_device_id: deviceId,
    updated_at: resolvedAt,
  };
  if (!currentRemote) {
    const { data, error } = await cloudTable(client, entityTable).insert(candidate).select("*");
    if (error) throw error;
    return entityRows(entityTable)(data ?? [])[0] ?? null;
  }
  const payload = updatePayload(candidate, { revision: candidate.revision, deviceId, now: () => resolvedAt });
  const { data, error } = await cloudTable(client, entityTable)
    .update(payload)
    .eq("user_id", user.id)
    .eq("id", conflictRow.entity_id)
    .eq("revision", currentRemoteRevision)
    .select("*");
  if (error) throw error;
  const [updated] = entityRows(entityTable)(data ?? []);
  if (!updated) throw new SyncConflictChangedError();
  return updated;
}

async function updateConflictResolution(client: CloudClient, user: CloudUser, conflictRow: SyncConflictRow, normalized: ConflictDecision, { deviceId, resolvedAt }: { deviceId: string; resolvedAt: string }) {
  const ignored = normalized.action === "ignore";
  const reopened = normalized.action === "reopen";
  const payload = {
    status: ignored ? "ignored" : reopened ? "open" : "resolved",
    resolution: reopened ? {} : { action: normalized.action, fieldChoices: normalized.fieldChoices },
    resolved_at: ignored || reopened ? null : resolvedAt,
    updated_by_device_id: deviceId,
  };
  const { data, error } = await cloudTable(client, "sync_conflicts")
    .update(payload)
    .eq("user_id", user.id)
    .eq("id", conflictRow.id)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Der Synchronisierungskonflikt wurde nicht gefunden.");
  return validateSyncConflictRows([data])[0];
}

export async function resolveAccountSyncConflict(
  client: CloudClient,
  conflictId: unknown,
  decision: { action?: unknown; fieldChoices?: unknown },
  options: { userId?: string; deviceId?: string; resolvedAt?: string } = {},
) {
  const user = await authenticatedUserForKnownSession(client, options.userId);
  const id = requireNonEmptyString(conflictId, "Konflikt-ID fehlt.");
  const deviceId = requireNonEmptyString(options.deviceId, "Geräte-ID fehlt.");
  const resolvedAt = requireTimestamp(options.resolvedAt, nowIso, "Konfliktzeitpunkt ist ungültig.");
  const conflictRow = await selectRowById(client, "sync_conflicts", user.id, id, validateSyncConflictRows);
  if (!conflictRow) throw new Error("Der Synchronisierungskonflikt wurde nicht gefunden.");
  const normalized = normalizeConflictDecision(decision, conflictRow);

  if (conflictRow.status === "resolved") {
    return {
      conflict: createConflictProjection(conflictRow),
      resolvedPage: null,
      resolutionTarget: { table: conflictRow.entity_table, entityId: conflictRow.entity_id, action: normalized.action },
      resolved: true,
    };
  }
  if (normalized.action === "reopen" && conflictRow.status !== "ignored") throw new Error("Nur zurückgestellte Konflikte können wieder aufgenommen werden.");

  const persisted = !["ignore", "reopen"].includes(normalized.action)
    ? await persistConflictChoice(client, user, conflictRow, normalized, { deviceId, resolvedAt })
    : null;
  const updatedConflict = await updateConflictResolution(client, user, conflictRow, normalized, { deviceId, resolvedAt });
  return {
    conflict: createConflictProjection(updatedConflict),
    resolvedPage: persisted ? {
      table: conflictRow.entity_table,
      entities: projectCloudEntities(conflictRow.entity_table as AccountTable, [persisted]),
      reset: false,
    } : null,
    resolutionTarget: { table: conflictRow.entity_table, entityId: conflictRow.entity_id, action: normalized.action },
    resolved: !["ignore", "reopen"].includes(normalized.action),
  };
}

export async function undoAtomicReview(client: CloudClient, input: AtomicReviewPayload, { deviceId, mutationId }: { deviceId?: string; mutationId?: string } = {}) {
  const card = input?.card;
  const variant = input?.variant;
  const event = input?.event as ReviewEvent;
  const { data, error } = await client.rpc("undo_review_atomic", {
    p_event_id: event?.id,
    p_card_id: card?.id ?? event?.cardId,
    p_study: card ? studyToCloudColumns(card.study) : {},
    p_card_updated_at: card?.updatedAt ?? null,
    p_variant_id: variant?.id ?? null,
    p_variant_performance: variant ? toJson(variant.performance, {}) : null,
    p_variant_updated_at: variant?.updatedAt ?? null,
    p_device_id: deviceId,
  });
  throwReviewRpcError(error, "undo_review_atomic", "Das Zurücknehmen von Bewertungen");
  return { acknowledgedMutationId: mutationId, ...atomicReviewRows(data, "Die Antwort auf das Zurücknehmen hatte ein ungültiges Format.") };
}
