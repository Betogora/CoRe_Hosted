import assert from "node:assert/strict";
import test from "node:test";
import { createBasicNote, createCoreDeck } from "./coreModel.ts";
import { applyEntityMutationBatch } from "./cloudRevisionedWrites.ts";
import { noteToCloudRow } from "./cloudRows.ts";

const userId = "00000000-0000-4000-8000-000000000001";
const options = { userId, deviceId: "device-a", flushedAt: "2026-11-28T09:00:00.000Z" };

function recordingClient(stored: Map<string, Record<string, unknown>>) {
  const calls: Array<{ table: string; op: string; columns: string; rows: number; single: boolean }> = [];
  let inFlight = 0;
  const maxInFlight: Record<string, number> = {};
  const client = {
    auth: {},
    from(table: string) {
      let op = "select", columns = "*", ids: string[] = [], rows: Array<Record<string, unknown>> = [], single = false;
      const run = async () => {
        calls.push({ table, op, columns, rows: rows.length, single });
        inFlight += 1;
        maxInFlight[`${table}:${op}`] = Math.max(maxInFlight[`${table}:${op}`] ?? 0, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 2));
        inFlight -= 1;
        let data: Array<Record<string, unknown>> = op === "insert"
          ? rows.map((row) => { stored.set(`${table}:${row.id}`, row); return row; })
          : ids.map((id) => stored.get(`${table}:${id}`)).filter((row): row is Record<string, unknown> => Boolean(row));
        if (columns !== "*") data = data.map((row) => Object.fromEntries(columns.split(",").map((column) => column.trim()).map((column) => [column, row[column] ?? null])));
        return { data: single ? data[0] ?? null : data, error: null };
      };
      const builder: any = {
        select(selected = "*") { columns = selected; return builder; },
        eq(field: string, value: string) { if (field === "id") ids = [value]; return builder; },
        in(_field: string, values: string[]) { ids = values; return builder; },
        order() { return builder; },
        limit() { return builder; },
        gt() { return builder; },
        insert(inserted: Array<Record<string, unknown>>) { op = "insert"; rows = inserted; return builder; },
        maybeSingle() { single = true; return run(); },
        then(resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) { return run().then(resolve, reject); },
      };
      return builder;
    },
  };
  return { client, calls, maxInFlight };
}

test("neue Zeilen prüfen nur ihre ID, gehen gleichzeitig hinaus und kommen nur mit Quittungsspalten zurück", async () => {
  const graphs = Array.from({ length: 600 }, (_, index) => createBasicNote("deck-a", `Frage ${index}`, `Antwort ${index}`, { createdAt: options.flushedAt }));
  const notes = graphs.map((graph, index) => ({ ...graph.note, id: `note-${index}` }));
  const stored = new Map<string, Record<string, unknown>>();
  // A retried import: this row reached the cloud before the connection dropped.
  stored.set("notes:note-0", { ...noteToCloudRow(notes[0], userId), revision: 1, updated_at: options.flushedAt, deleted_at: null, updated_by_device_id: "device-a" });
  const { client, calls, maxInFlight } = recordingClient(stored);

  const results = await applyEntityMutationBatch(client as any, notes.map((entity) => ({ table: "notes", entity, baseRevision: null })), options);

  assert.equal(results.length, 600);
  assert.equal(results[0].idempotent, true, "die schon vorhandene Zeile zählt als bestätigt, ohne neu geschrieben zu werden");
  assert.equal(calls.some((call) => call.single), false, "vorhandene Zeilen kommen gebündelt statt einzeln");
  assert.equal(results.slice(1).every((result: any) => result.applied && result.revision === 1), true);
  const existence = calls.filter((call) => call.op === "select" && call.columns === "id");
  const inserts = calls.filter((call) => call.op === "insert");
  assert.equal(existence.length, 6);
  assert.equal(inserts.length, 3);
  assert.equal(inserts.every((call) => call.columns === "id, revision, updated_at, deleted_at, updated_by_device_id"), true);
  assert.equal(inserts.reduce((sum, call) => sum + call.rows, 0), 599);
  assert.equal(maxInFlight["notes:select"] > 1 && maxInFlight["notes:insert"] > 1, true, "Existenzprüfung und Inserts laufen gleichzeitig");
});

test("Stapel gehen nacheinander hinaus, damit ein Elternstapel vor seinen Unterstapeln steht", async () => {
  const decks = Array.from({ length: 300 }, (_, index) => createCoreDeck({ id: `deck-${index}`, ownerId: userId, name: `Stapel ${index}`, parentDeckId: index ? `deck-${index - 1}` : null, createdAt: options.flushedAt, updatedAt: options.flushedAt }));
  const { client, maxInFlight } = recordingClient(new Map());

  await applyEntityMutationBatch(client as any, decks.map((entity) => ({ table: "decks", entity, baseRevision: null })), options);

  assert.equal(maxInFlight["decks:insert"], 1);
});
