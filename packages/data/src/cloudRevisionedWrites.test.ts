import assert from "node:assert/strict";
import test from "node:test";
import { createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import { applyEntityWrites } from "./cloudRevisionedWrites.ts";

const userId = "00000000-0000-4000-8000-000000000001";
const options = { userId, deviceId: "device-a", flushedAt: "2026-11-28T09:00:00.000Z" };

type Entry = { base_revision: number | null; deleted_at?: string; row: Record<string, unknown> };
type Answer = (entry: Entry) => { status: string; row?: Record<string, unknown> } | null;

/** `answer` returns null to reject the whole request as the database would for an invalid row. */
function rpcClient(answer: Answer = () => ({ status: "applied" })) {
  const calls: Array<{ table: string; rows: Entry[] }> = [];
  const conflicts: Array<Record<string, unknown>> = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let conflictsInFlight = 0;
  let maxConflictsInFlight = 0;
  const client = {
    auth: {},
    async rpc(name: string, input: { p_table: string; p_rows: Entry[] }) {
      assert.equal(name, "apply_entity_mutations");
      calls.push({ table: input.p_table, rows: input.p_rows });
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 2));
      inFlight -= 1;
      const answers = input.p_rows.map(answer);
      if (answers.includes(null)) return { data: null, error: { code: "23503", message: "Fremdschlüssel verletzt" } };
      return {
        data: input.p_rows.map((entry, index) => {
          const { status, row } = answers[index]!;
          const id = entry.row.id as string;
          return { id, status, row: row ?? { id, revision: (entry.base_revision ?? 0) + 1, updated_at: options.flushedAt, deleted_at: entry.deleted_at ?? null, updated_by_device_id: options.deviceId } };
        }),
        error: null,
      };
    },
    from(table: string) {
      assert.equal(table, "sync_conflicts");
      const query: any = {
        select: () => query, eq: () => query,
        upsert: (row: Record<string, unknown>) => { conflicts.push(row); return query; },
        maybeSingle: async () => {
          conflictsInFlight += 1;
          maxConflictsInFlight = Math.max(maxConflictsInFlight, conflictsInFlight);
          await new Promise((resolve) => setTimeout(resolve, 2));
          conflictsInFlight -= 1;
          return { data: { resolved_at: null, ...conflicts.at(-1) }, error: null };
        },
        then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve, reject),
      };
      return query;
    },
  };
  return { client, calls, conflicts, maxInFlight: () => maxInFlight, maxConflictsInFlight: () => maxConflictsInFlight };
}

function notes(count: number) {
  return Array.from({ length: count }, (_, index) => ({ ...createBasicNote("deck-a", `Frage ${index}`, `Antwort ${index}`, { createdAt: options.flushedAt }).note, id: `note-${index}` }));
}

const pageBytes = (rows: Entry[]) => new TextEncoder().encode(JSON.stringify(rows)).byteLength;

test("eine Massenänderung an 1.000 Inhalten geht in Seiten bis 512 KiB mit der Basisrevision je Zeile hinaus", async () => {
  const { client, calls } = rpcClient();
  const writes = notes(1000).map((entity, index) => ({ entityId: entity.id, baseRevision: index % 2 ? 3 : null, entity }));

  const results = await applyEntityWrites(client as any, "notes", writes, options);

  assert.equal(calls.length, 2);
  assert.equal(calls.every((call) => pageBytes(call.rows) <= 512 * 1024), true);
  assert.deepEqual(calls.flatMap((call) => call.rows.map((entry) => entry.row.id)), writes.map((write) => write.entityId));
  assert.deepEqual(calls[0].rows.slice(0, 2).map((entry) => [entry.row.id, entry.base_revision]), [["note-0", null], ["note-1", 3]]);
  assert.equal(calls[0].rows.some((entry) => "user_id" in entry.row), false, "das Konto setzt der Server aus der Sitzung");
  assert.deepEqual(results.slice(0, 2).map((result) => result.persistedRow?.revision), [1, 4]);
});

test("eine Löschung sendet nur ID, Basisrevision und Zeitpunkt", async () => {
  const { client, calls } = rpcClient();

  const [result] = await applyEntityWrites(client as any, "cards", [{ entityId: "card-1", baseRevision: 2, deletedAt: "2026-11-28T08:00:00.000Z" }], options);

  assert.deepEqual(calls[0].rows, [{ base_revision: 2, deleted_at: "2026-11-28T08:00:00.000Z", row: { id: "card-1" } }]);
  assert.equal(result.persistedRow?.deleted_at, "2026-11-28T08:00:00.000Z");
});

test("ein Konflikt trifft nur seine Zeile; die anderen Zeilen derselben Anfrage gelten", async () => {
  const remote = { id: "note-1", revision: 5, updated_by_device_id: "device-b", deleted_at: null };
  const { client, calls, conflicts } = rpcClient((entry) => entry.row.id === "note-1" ? { status: "conflict", row: remote } : { status: "applied" });
  const writes = notes(3).map((entity) => ({ entityId: entity.id, baseRevision: 1, entity }));

  const results = await applyEntityWrites(client as any, "notes", writes, options);

  assert.equal(calls.length, 1);
  assert.deepEqual(results.map((result) => result.error === undefined), [true, false, true]);
  assert.equal((results[1].error as { code?: string }).code, "cloud_revision_conflict");
  assert.deepEqual(conflicts.map((row) => [row.entity_id, row.base_revision, row.remote_revision]), [["note-1", 1, 5]]);
});

test("die Konflikte einer Seite werden mit begrenzter Parallelität gemeldet", async () => {
  const { client, conflicts, maxConflictsInFlight } = rpcClient((entry) => ({ status: "conflict", row: { id: entry.row.id, revision: 5, updated_by_device_id: "device-b", deleted_at: null } }));
  const writes = notes(40).map((entity) => ({ entityId: entity.id, baseRevision: 1, entity }));

  const results = await applyEntityWrites(client as any, "notes", writes, options);

  assert.deepEqual([results.every((result) => result.error), conflicts.length], [true, 40]);
  assert.equal(maxConflictsInFlight() <= 4, true);
});

test("eine vom Server abgewiesene Seite wird halbiert, bis die abgewiesene Zeile allein steht", async () => {
  const { client, calls } = rpcClient((entry) => entry.row.id === "note-5" ? null : { status: "applied" });
  const writes = notes(8).map((entity) => ({ entityId: entity.id, baseRevision: 1, entity }));

  const results = await applyEntityWrites(client as any, "notes", writes, options);

  assert.deepEqual(results.map((result) => result.error === undefined), [true, true, true, true, true, false, true, true]);
  assert.equal((results[5].error as { code?: string }).code, "23503");
  assert.equal(calls.length, 7, "8 → 4 + 4 → 2 + 2 → 1 + 1");
});

test("ein Fehler auf dem Weg lässt die ganze Seite stehen, ohne sie zu halbieren", async () => {
  const { client, calls } = rpcClient();
  client.rpc = async (name: string, input: { p_table: string; p_rows: Entry[] }) => {
    calls.push({ table: input.p_table, rows: input.p_rows });
    return { data: null, error: { message: "Failed to fetch" } } as any;
  };
  const writes = notes(4).map((entity) => ({ entityId: entity.id, baseRevision: 1, entity }));

  const results = await applyEntityWrites(client as any, "notes", writes, options);

  assert.equal(calls.length, 1);
  assert.equal(results.every((result) => (result.error as Error | undefined)?.message === "Failed to fetch"), true);
});

test("eine Zeile, die ein paralleler Insert desselben Geräts belegt, wird beim nächsten Sync erneut gesendet", async () => {
  const { client } = rpcClient(() => ({ status: "retry" }));
  const [entity] = notes(1);

  const [result] = await applyEntityWrites(client as any, "notes", [{ entityId: entity.id, baseRevision: null, entity }], options);

  assert.equal((result.error as { code?: string }).code, "sync_mutation_retry");
});

test("Stapelseiten gehen nacheinander hinaus, damit ein Elternstapel vor seinen Unterstapeln steht; Karten parallel", async () => {
  const decks = Array.from({ length: 2500 }, (_, index) => createCoreDeck({ id: `deck-${index}`, ownerId: userId, name: `Stapel ${index}`, parentDeckId: index ? `deck-${index - 1}` : null, createdAt: options.flushedAt, updatedAt: options.flushedAt }));
  const deckClient = rpcClient();
  await applyEntityWrites(deckClient.client as any, "decks", decks.map((entity) => ({ entityId: entity.id, baseRevision: null, entity })), options);
  assert.deepEqual([deckClient.calls.length > 1, deckClient.maxInFlight()], [true, 1]);

  const graph = createBasicNote("deck-a", "Frage", "Antwort", { createdAt: options.flushedAt });
  const cards = Array.from({ length: 2500 }, (_, index) => ({ ...graph.cards[0], id: `card-${index}` }));
  const cardClient = rpcClient();
  await applyEntityWrites(cardClient.client as any, "cards", cards.map((entity) => ({ entityId: entity.id, baseRevision: null, entity })), options);
  assert.equal(cardClient.calls.every((call) => call.rows.length <= 1000 && pageBytes(call.rows) <= 512 * 1024), true);
  assert.equal(cardClient.calls.reduce((total, call) => total + call.rows.length, 0), 2500);
  assert.ok(cardClient.maxInFlight() > 1);
});
