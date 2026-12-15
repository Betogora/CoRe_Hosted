import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { stableId } from "../../src/coreModel.ts";

const MIGRATION = "supabase/migrations/20261213120000_ids_als_uuid.sql";

// `supabase db query` runs a single statement per connection, so the migration's session-local functions are
// created and checked inside one block.
function runRemapCheck(idMap: string[], checks: { remap: string; input: unknown; expected: unknown }[]) {
  const migration = readFileSync(MIGRATION, "utf8").replace(/\r\n/g, "\n");
  const functions = [...migration.matchAll(/^create function pg_temp\.[\s\S]*?^\$\$;$/gm)].map(([sql]) => `execute $fn$${sql}$fn$;`);
  const literal = (value: unknown) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;
  const sql = `do $check$
declare actual jsonb;
begin
  create temporary table core_id_map (old_id text primary key, new_id uuid not null);
  ${functions.join("\n  ")}
  execute 'insert into core_id_map select old_id, pg_temp.core_uuid(old_id) from pg_catalog.jsonb_array_elements_text($1) as ids(old_id)' using ${literal(idMap)};
  ${checks.map(({ remap, input, expected }) => `actual := pg_temp.${remap}(${literal(input)});
  if actual is distinct from ${literal(expected)} then raise exception 'Abweichung: %', actual; end if;`).join("\n  ")}
end
$check$;`;
  const directory = mkdtempSync(path.join(tmpdir(), "core-id-migration-"));
  try {
    writeFileSync(path.join(directory, "check.sql"), sql);
    return spawnSync(process.execPath, [path.join("node_modules", "supabase", "dist", "supabase.js"), "db", "query", "--local", "--file", path.join(directory, "check.sql")], { encoding: "utf8" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("die Migration bildet die IDs in den Profilpräferenzen auf dieselben UUIDs ab wie die Tabellen", () => {
  const deck = "deck_0a1b2c3d-1111-4222-8333-444455556666";
  const deletedDeck = "deck_9f8e7d6c-1111-4222-8333-444455556666";
  const card = "card_0a1b2c3d-1111-4222-8333-444455556666";
  const exam = { id: "exam_1", deckIds: [deck, "deck_world_capitals_afrika"], excludedDeckIds: [deletedDeck], topicOrder: [deck], completedSummaryDeckIds: [deck], topicDates: [{ deckId: deck, date: "2027-01-10" }] };
  const scheduler = (ids: (old: string) => string, task: Record<string, unknown>) => ({
    dayStartHour: 4,
    examPlanning: {
      version: 3,
      exams: [{ ...exam, deckIds: exam.deckIds.map(ids), excludedDeckIds: exam.excludedDeckIds.map(ids), topicOrder: exam.topicOrder.map(ids), completedSummaryDeckIds: exam.completedSummaryDeckIds.map(ids), topicDates: [{ deckId: ids(deck), date: "2027-01-10" }] }],
      capacity: { timeBlocks: [{ id: "block_1", date: "2027-01-02", start: 60, end: 120, examId: "exam_1" }] },
      dailyTasks: [{ id: `topic:exam_1:${ids(deck)}`, date: "2027-01-02", examId: "exam_1", kind: "study", deckIds: [ids(deck)], cardIds: [ids(card), ids("card_world_capitals_dza")], completed: null, ...task }],
    },
  });
  const ui = (ids: (old: string) => string) => ({
    learnCollapsedDeckIds: [ids(deck)],
    dashboardPinnedDeckIds: [ids("deck_world_capitals"), ids(deletedDeck)],
    dashboardStudyDays: [{ deckId: ids(deck), day: "2026-12-01" }],
    savedSearches: [{ id: "search_1", name: "Afrika", query: `did:${ids("deck_world_capitals_afrika")} is:due` }, { id: "search_2", name: "Stapel", query: `(did:${ids(deck)})` }],
    syncIntervalMinutes: 5,
  });
  const same = (old: string) => old;
  const result = runRemapCheck([deck, card, "deck_world_capitals", "deck_world_capitals_afrika", "card_world_capitals_dza"], [
    { remap: "remap_scheduler_preferences", input: scheduler(same, { planningKey: "plan_alt" }), expected: scheduler(stableId, {}) },
    { remap: "remap_json", input: ui(same), expected: ui(stableId) },
  ]);
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
});
