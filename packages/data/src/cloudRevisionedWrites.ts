import { createProfilePatchRow, createProfileRow } from "./cloudAuth.ts";
import type { Card, CardVariant, ReviewEvent } from "#core/coreTypes.ts";
import {
  invalidCloudResponse,
  cardFromRow,
  validateAccountRows,
  requireJsonRecord,
  validateRevisionAcknowledgements,
  variantFromRow,
  type AccountTable,
} from "./cloudRepositoryValidation.ts";
import { createMainThreadBudget } from "#core/mainThreadBudget.ts";
import { readCompleteProfile, type ProfilePatch } from "./profileIntegrity.ts";
import {
  type CloudRow,
  type CloudUser,
  type CloudClient,
  cloudTable,
  ACCOUNT_UPSERT_CONFLICT,
  UPSERT_TABLES,
  REVISIONED_TABLE_SET,
  CLOUD_WRITE_CONCURRENCY,
  nowIso,
  toJson,
  authenticatedUserForKnownSession,
  requireNonEmptyString,
  requireTimestamp,
  chunkRows,
  mapWithConcurrency,
  sendNarrowing,
  upsertRows,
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
  if (!data) throw new Error("Dieses Gerät kann gerade nicht synchronisieren. Versuche es später erneut.");
  return data;
}

interface RevisionedWriteOptions {
  deviceId?: string;
  /** The signed-in account; without it each write first asks the auth server. */
  userId?: string;
  flushedAt?: string;
}

const ACKNOWLEDGEMENT_COLUMNS = "id, revision, updated_at, deleted_at, updated_by_device_id";

/** A write of one entity's replica values. */
export interface EntityWrite {
  entityId: string;
  baseRevision: number | null;
  entity: any;
}

/** `cloudRow`: the cloud holds a version this write does not build on, or another card for the same prompt; nothing was written. */
export type EntityWriteResult = { persistedRow: CloudRow } | { cloudRow: CloudRow } | { error: unknown };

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
  const rows = writes.map((write) => reviewEventToCloudRow(write.entity, user.id, { deviceId }));
  await upsertRows(client, "review_events", rows, { ignoreDuplicates: true, concurrency: CLOUD_WRITE_CONCURRENCY });
  return rows.map((row): EntityWriteResult => ({ persistedRow: row }));
}

/** A write the server could not place yet, such as an insert racing another tab of this device; the next sync retries it. */
function retryableWriteError(entityTable: string, entityId: string) {
  return Object.assign(new Error(`Die Änderung an ${entityTable} ${entityId} wird erneut gesendet.`), { code: "sync_mutation_retry" });
}

const WRITE_STATUSES = ["applied", "idempotent", "changed", "superseded", "retry"];
const entityWriteResponseSchema = (data: unknown) => {
  if (!Array.isArray(data) || data.some((entry) => !entry || typeof entry !== "object" || typeof entry.id !== "string"
    || !WRITE_STATUSES.includes(entry.status) || entry.status !== "retry" && typeof entry.row?.id !== "string")) {
    throw invalidCloudResponse("Die Cloud-Antwort auf eine Mengenänderung hatte ein ungültiges Format.");
  }
  return data as Array<{ id: string; status: string; row: CloudRow }>;
};

/** Sends one page of writes to a revisioned table in a single request; the server checks each row against its own base revision. */
async function applyRevisionedWrites(client: CloudClient, entityTable: AccountTable, page: Array<{ write: EntityWrite; payload: object }>, deviceId: string) {
  const { data, error } = await client.rpc("apply_entity_mutations", {
    p_table: entityTable,
    p_rows: page.map((entry) => entry.payload),
    p_device_id: deviceId,
  });
  if (error) throw error;
  const responses = entityWriteResponseSchema(data);
  if (responses.length !== page.length) throw invalidCloudResponse("Die Cloud-Antwort auf eine Mengenänderung ist unvollständig.");
  return responses.map(({ id, status, row }, index): EntityWriteResult => {
    if (id !== page[index].write.entityId) throw invalidCloudResponse("Die Cloud-Antwort auf eine Mengenänderung passt nicht zu ihren Zeilen.");
    if (status === "retry") return { error: retryableWriteError(entityTable, id) };
    return status === "changed" || status === "superseded" ? { cloudRow: validateAccountRows(entityTable, [row])[0] } : { persistedRow: validateRevisionAcknowledgements([row])[0] };
  });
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
    if (!UPSERT_TABLES.has(entityTable) && entityTable !== "review_events") throw new Error(`Entity-Mutation wird für ${entityTable} nicht unterstützt.`);
    return sendNarrowing(writes, (page) => UPSERT_TABLES.has(entityTable) ? upsertImportSourceRows(client, user, entityTable, page, context) : insertReviewEvents(client, user, page, context.deviceId));
  }
  const budget = createMainThreadBudget(25);
  const results = new Array<EntityWriteResult>(writes.length);
  const entries: Array<{ index: number; write: EntityWrite; payload: object }> = [];
  for (const [index, write] of writes.entries()) {
    await budget();
    try {
      const { user_id: _user, ...row } = entityRow(entityTable, write.entity, user.id) as CloudRow;
      entries.push({ index, write, payload: { base_revision: write.baseRevision, changed_at: write.entity.updatedAt, row } });
    } catch (error) {
      results[index] = { error };
    }
  }
  const entryOf = new Map(entries.map((entry) => [entry.payload, entry]));
  const pages = (await chunkRows(entries.map((entry) => entry.payload), ENTITY_PAGE_ROWS, ENTITY_PAGE_BYTES)).map((payloads) => payloads.map((payload) => entryOf.get(payload)!));
  // A parent deck must exist before the page with its children.
  await mapWithConcurrency(pages, async (page) => {
    const pageResults = await sendNarrowing(page, (entries) => applyRevisionedWrites(client, entityTable as AccountTable, entries, context.deviceId));
    page.forEach((entry, position) => { results[entry.index] = pageResults[position] as EntityWriteResult; });
  }, entityTable === "decks" ? 1 : CLOUD_WRITE_CONCURRENCY);
  return results;
}

/** A removal as `delete_account_entities` takes it; `seen` null removes the entity whatever another device did with it. */
export interface EntityRemoval {
  table: string;
  id: string;
  deleted_at: string;
  seen: number | null;
  deck_ids?: string[];
}

export async function deleteAccountEntities(client: CloudClient, removals: EntityRemoval[], { deviceId }: { deviceId?: string } = {}) {
  const { error } = await client.rpc("delete_account_entities", { p_rows: removals as never, p_device_id: requireNonEmptyString(deviceId, "Geräte-ID fehlt.") });
  if (error) throw error;
}

/** Texts of this device that gave way to another one's, for the learner to decide. */
export async function shelveTexts(client: CloudClient, userId: string, texts: Array<{ id: string; entityTable: string; entityId: string; field: string; text: string }>) {
  await upsertRows(client, "sync_conflicts", texts.map(({ id, entityTable, entityId, field, text }) => ({
    id, user_id: userId, entity_table: entityTable, entity_id: entityId, field_key: field, text,
  })), { ignoreDuplicates: true });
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
      variant_id: variant?.id ?? null,
      variant_performance: variant ? toJson(variant.performance, {}) : null,
      variant_updated_at: variant?.updatedAt ?? event?.answeredAt ?? null,
      event: reviewEventToCloudRow(event as ReviewEvent, user.id, { deviceId }),
    })),
    p_device_id: deviceId,
  });
  throwReviewRpcError(error, "record_reviews_atomic", "Die atomare Review-Synchronisierung");
  if (!Array.isArray(data) || data.length !== inputs.length) throw invalidCloudResponse("Die atomare Review-Antwort hatte ein ungültiges Format.");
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

export async function undoAtomicReview(client: CloudClient, input: AtomicReviewPayload) {
  const card = input?.card;
  const variant = input?.variant;
  const event = input?.event as ReviewEvent;
  const { data, error } = await client.rpc("undo_review_atomic", {
    p_event_id: event?.id,
    p_card_id: card?.id ?? event?.cardId,
    p_study: card ? studyToCloudColumns(card.study) : {},
    p_variant_id: variant?.id ?? null,
    p_variant_performance: variant ? toJson(variant.performance, {}) : null,
    p_variant_updated_at: variant?.updatedAt ?? null,
  });
  throwReviewRpcError(error, "undo_review_atomic", "Das Zurücknehmen von Bewertungen");
  return atomicReviewRows(data, "Die Antwort auf das Zurücknehmen hatte ein ungültiges Format.");
}
