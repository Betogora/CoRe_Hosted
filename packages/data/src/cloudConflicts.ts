import { editVariantText, mergeText, planNoteGraphContentChange, withMergeTexts } from "#core/coreModel.ts";
import type { CardVariant, Note } from "#core/coreTypes.ts";
import { stripSanitizedHtml } from "#core/htmlSafety.ts";
import { hydrateAccountCards } from "./cloudRepository.ts";
import { noteFromRow, validateSyncConflictRows, variantFromRow, type SyncConflictRow } from "./cloudRepositoryValidation.ts";
import { cloudTable, selectKeysetRows, selectRowsByField, type CloudClient } from "./cloudQueries.ts";
import type { WorkspaceRepository } from "./workspaceRepository.ts";

/**
 * The texts of one content or variant that two devices changed: the cloud holds one of them, `sync_conflicts` the other
 * until the learner decides.
 */
export interface SyncConflict {
  id: string;
  entityTable: string;
  entityLabel: string;
  title: string;
  noteId: string | null;
  cardId: string | null;
  status: "open" | "ignored";
  fields: Array<{ key: string; label: string; localText: string; remoteText: string }>;
  remoteRevision: number;
  createdAt: string;
}

export type SyncConflictDecision = {
  action: "keep-local" | "keep-remote" | "merge-fields" | "ignore" | "reopen";
  fieldChoices?: Record<string, "local" | "remote">;
};

const plainText = (html: string) => stripSanitizedHtml(html).replace(/\s+/g, " ").trim();
const conflictId = (row: Pick<SyncConflictRow, "entity_table" | "entity_id">) => `${row.entity_table}:${row.entity_id}`;

type ConflictEntity = { table: "notes"; content: Note["content"]; note: Note } | { table: "card_variants"; variant: CardVariant };

function project(rows: SyncConflictRow[], entity: ConflictEntity): SyncConflict | null {
  const fields = rows.flatMap((row) => {
    const current = mergeText(entity, row.field_key);
    if (!current || current.text === row.text) return [];
    const [local, remote] = [plainText(row.text), plainText(current.text)];
    // Texts that differ only in their formatting show it.
    return [{ key: row.id, label: current.label, localText: (local === remote ? row.text : local) || "—", remoteText: (local === remote ? current.text : remote) || "—" }];
  });
  if (!fields.length) return null;
  const shown = entity.table === "notes" ? entity.note.content.fields.find((field) => plainText(field.html))?.html ?? "" : entity.variant.front;
  const owner = entity.table === "notes" ? entity.note : entity.variant;
  return {
    id: conflictId(rows[0]),
    entityTable: entity.table,
    entityLabel: entity.table === "notes" ? "Inhalt" : "Variante",
    title: plainText(shown).slice(0, 200) || (entity.table === "notes" ? "Inhalt" : "Variante"),
    noteId: entity.table === "notes" ? owner.id : null,
    cardId: entity.table === "notes" ? null : entity.variant.cardId,
    status: rows.every((row) => row.postponed) ? "ignored" : "open",
    fields,
    remoteRevision: owner.revision,
    createdAt: rows[0].created_at,
  };
}

async function deleteRows(client: CloudClient, userId: string, ids: string[]) {
  for (let start = 0; start < ids.length; start += 100) {
    const { error } = await cloudTable(client, "sync_conflicts").delete().eq("user_id", userId).in("id", ids.slice(start, start + 100));
    if (error) throw error;
  }
}

/**
 * Open decisions first, then the postponed ones, each newest first. Texts that no longer compete with one end here; those
 * of a deleted content or variant stay unlisted, as it may come back.
 */
export async function listAccountSyncConflicts(client: CloudClient, userId: string): Promise<SyncConflict[]> {
  const rows = (await selectKeysetRows(client, "sync_conflicts", userId, validateSyncConflictRows)).sort((left, right) => left.created_at.localeCompare(right.created_at));
  if (!rows.length) return [];
  const idsOf = (table: string) => rows.filter((row) => row.entity_table === table).map((row) => row.entity_id);
  const [notes, variants] = await Promise.all([
    selectRowsByField(client, "notes", userId, "id", idsOf("notes")),
    selectRowsByField(client, "card_variants", userId, "id", idsOf("card_variants")),
  ]);
  const entities = new Map<string, ConflictEntity>([
    ...notes.map(noteFromRow).map((note) => [`notes:${note.id}`, { table: "notes" as const, content: note.content, note }] as const),
    ...variants.map(variantFromRow).map((variant) => [`card_variants:${variant.id}`, { table: "card_variants" as const, variant }] as const),
  ]);
  const groups = new Map<string, SyncConflictRow[]>();
  for (const row of rows) groups.set(conflictId(row), [...groups.get(conflictId(row)) ?? [], row]);
  const conflicts: SyncConflict[] = [];
  const settled: string[] = [];
  for (const [id, group] of groups) {
    const entity = entities.get(id);
    if (entity && (entity.table === "notes" ? entity.note : entity.variant).deletedAt) continue;
    const conflict = entity ? project(group, entity) : null;
    if (conflict) conflicts.push(conflict);
    const competing = new Set(conflict?.fields.map((field) => field.key));
    settled.push(...group.filter((row) => !competing.has(row.id)).map((row) => row.id));
  }
  await deleteRows(client, userId, settled);
  return conflicts.sort((left, right) => Number(left.status === "ignored") - Number(right.status === "ignored") || right.createdAt.localeCompare(left.createdAt));
}

/** Puts texts back in place like an edit in the card editor. */
async function saveTexts(client: CloudClient, repository: WorkspaceRepository, { entity_table: table, entity_id: entityId }: SyncConflictRow, texts: ReadonlyMap<string, string>, userId: string) {
  if (table === "notes") {
    await repository.applyHydratedBodies(await hydrateAccountCards(client, [], [entityId]));
    const graph = await repository.loadNoteGraph(entityId);
    if (!graph) throw new Error("Der Inhalt ist auf diesem Gerät gerade nicht verfügbar.");
    const plan = planNoteGraphContentChange(graph, withMergeTexts(graph.note.content, texts), "delete");
    if (plan.status === "changed") await repository.saveNoteGraphs([{ previous: graph, next: plan.next }]);
    return;
  }
  const [variant] = (await selectRowsByField(client, "card_variants", userId, "id", [entityId])).map(variantFromRow);
  await repository.applyHydratedBodies(await hydrateAccountCards(client, [variant.cardId]));
  const saved = await repository.updateCard(variant.cardId, (card) => {
    const current = card.variants.find((candidate) => candidate.id === entityId);
    return current ? editVariantText(card, entityId, { front: texts.get("front") ?? current.front, back: texts.get("back") ?? current.back }) : card;
  });
  if (!saved) throw new Error("Die Karte ist auf diesem Gerät gerade nicht verfügbar.");
}

export async function resolveAccountSyncConflict(client: CloudClient, repository: WorkspaceRepository, id: string, { action, fieldChoices = {} }: SyncConflictDecision, userId: string) {
  const { data, error } = await cloudTable(client, "sync_conflicts").select("*").eq("user_id", userId).eq("entity_id", id.slice(id.indexOf(":") + 1)).order("created_at");
  if (error) throw error;
  const rows = validateSyncConflictRows(data ?? []);
  if (!rows.length) return;
  if (action === "ignore" || action === "reopen") {
    const { error: postponeError } = await cloudTable(client, "sync_conflicts").update({ postponed: action === "ignore" }).eq("user_id", userId).in("id", rows.map((row) => row.id));
    if (postponeError) throw postponeError;
    return;
  }
  const chosen = rows.filter((row) => action === "keep-local" || action === "merge-fields" && fieldChoices[row.id] === "local");
  const texts = new Map(chosen.map((row) => [row.field_key, row.text]));
  if (texts.size) await saveTexts(client, repository, rows[0], texts, userId);
  // Of several texts for one place the latest is taken; the others stay a question against it.
  await deleteRows(client, userId, rows.filter((row) => !chosen.includes(row) || texts.get(row.field_key) === row.text).map((row) => row.id));
}
