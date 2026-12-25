import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { createClient, type PostgrestError, type SupabaseClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { isLocalSupabaseUrl } from "../../scripts/localE2EEnvironment.ts";

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} fehlt für den lokalen Erratum-RLS-Test.`);
  return value;
}

function createTestClient(url: string, key: string): SupabaseClient {
  return createClient(url, key, { global: { headers: CORE_API_HEADERS }, auth: { persistSession: false, autoRefreshToken: false } });
}

async function signedInClient(url: string, key: string, email: string, password: string): Promise<SupabaseClient> {
  const client = createTestClient(url, key);
  let result = await client.auth.signInWithPassword({ email, password });
  if (result.error) {
    await client.auth.signUp({ email, password });
    result = await client.auth.signInWithPassword({ email, password });
  }
  if (result.error || !result.data.user) throw result.error ?? new Error(`Testaccount ${email} konnte nicht angemeldet werden.`);
  return client;
}

function assertDenied(result: { error: PostgrestError | null }, context: string) {
  assert.ok(result.error, `${context}: Anfrage wurde unerwartet erlaubt.`);
  assert.equal(result.error.code, "42501", `${context}: ${result.error.message}`);
}

test("Erratum-Meldungen sind kontoneutral und für Clients nur anlegbar", async () => {
  const url = requiredEnvironment("VITE_SUPABASE_URL");
  const key = requiredEnvironment("VITE_SUPABASE_PUBLISHABLE_KEY");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Test darf nur gegen lokales Supabase laufen.");
  const anon = createTestClient(url, key);
  const a = await signedInClient(url, key, requiredEnvironment("CORE_E2E_EMAIL"), requiredEnvironment("CORE_E2E_PASSWORD"));
  const b = await signedInClient(url, key, requiredEnvironment("CORE_RLS_USER_B_EMAIL"), requiredEnvironment("CORE_RLS_USER_B_PASSWORD"));
  const report = { id: randomUUID(), kind: "feedback", comment: "Der Kartenkopf bricht mitten im Wort um.", release: "0.0.0-rls", context: { url: "/kartenstapel" } };

  assert.equal((await a.from("erratum_reports").insert(report)).error, null);
  assert.equal((await a.from("erratum_reports").insert(report)).error?.code, "23505", "erneutes Senden legt kein Duplikat an");
  assert.equal((await a.from("erratum_reports").insert({ ...report, id: randomUUID(), kind: "bug" })).error?.code, "23514", "Feedback hat nur eine Art");
  assertDenied(await a.from("erratum_reports").insert({ ...report, id: randomUUID(), status: "done" }), "Status vom Client");
  assertDenied(await a.from("erratum_reports").insert({ ...report, id: randomUUID(), created_at: "2020-01-01T00:00:00Z" }), "Zeitpunkt vom Client");
  // Random text, because the size check counts the compressed column.
  const snapshot = (kib: number) => randomBytes(kib * 768).toString("base64");
  assert.equal((await a.from("erratum_reports").insert({ ...report, id: randomUUID(), context: { snapshot: snapshot(96) } })).error, null, "die gekürzte Gliederung samt Kontext passt");
  assert.equal((await a.from("erratum_reports").insert({ ...report, id: randomUUID(), context: { snapshot: snapshot(160) } })).error?.code, "23514", "ein größerer Kontext wird abgelehnt");

  for (const [name, client] of [["A", a], ["B", b], ["anon", anon]] as const) {
    assertDenied(await client.from("erratum_reports").select("id").eq("id", report.id), `${name} liest`);
    assertDenied(await client.from("erratum_reports").update({ comment: "geändert" }).eq("id", report.id), `${name} ändert`);
    assertDenied(await client.from("erratum_reports").delete().eq("id", report.id), `${name} löscht`);
  }
  assertDenied(await anon.from("erratum_reports").insert({ ...report, id: randomUUID() }), "anon legt an");
});
