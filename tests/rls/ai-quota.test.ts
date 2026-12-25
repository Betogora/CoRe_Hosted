import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import type { AiFeature } from "#core/aiQuota.ts";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { chooseAiPlan, loadAiQuota } from "#data/aiPlan.ts";
import type { Database } from "#data/database.types.ts";
import { isLocalSupabaseUrl } from "../../scripts/localE2EEnvironment.ts";
import { createAiQuota } from "../../server/aiQuota.ts";

function environment(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} fehlt für den lokalen Kontingenttest.`);
  return value;
}

test("Kontingente: parallele Anfragen überziehen nicht, nur Ergebnisse zählen, und kein Client zählt oder gibt selbst frei", async () => {
  const url = environment("VITE_SUPABASE_URL");
  assert.equal(isLocalSupabaseUrl(url), true, "Der Test darf nur gegen lokales Supabase laufen.");
  const connect = (key: string, headers = {}) => createClient<Database>(url, key, { global: { headers }, auth: { persistSession: false, autoRefreshToken: false } });
  const admin = connect(environment("SUPABASE_SECRET_KEY"));
  const account = { email: `kontingent-${randomUUID()}@core.local`, password: "Kontingent-lokal-2026!" };
  const created = await admin.auth.admin.createUser({ ...account, email_confirm: true });
  if (created.error) throw created.error;
  try {
    const client = connect(environment("VITE_SUPABASE_PUBLISHABLE_KEY"), CORE_API_HEADERS);
    const signedIn = await client.auth.signInWithPassword(account);
    if (signedIn.error) throw signedIn.error;
    const token = signedIn.data.session.access_token;
    const quota = createAiQuota(process.env);
    const job = (feature: AiFeature) => ({ feature, jobId: randomUUID() });
    const used = async (feature: AiFeature) => {
      const status = await loadAiQuota(client);
      return status.used[feature];
    };

    // Free enthält drei Zusammenfassungen.
    const jobs = Array.from({ length: 12 }, () => job("summaries"));
    const outcomes = await Promise.allSettled(jobs.map((entry) => quota.reserve(token, entry)));
    const running = jobs.filter((_, index) => outcomes[index].status === "fulfilled");
    assert.equal(running.length, 3);
    assert.deepEqual(new Set(outcomes.flatMap((outcome) => outcome.status === "rejected" ? [outcome.reason.code] : [])), new Set(["quota_exhausted"]));
    assert.equal(await used("summaries"), 0, "ein laufender Auftrag zählt noch nicht");
    await quota.settle(token, running[0], "failed");
    await quota.settle(token, running[1], "result");
    await quota.settle(token, running[2], "result");
    assert.equal(await used("summaries"), 2);
    const last = job("summaries");
    await quota.reserve(token, last);
    await quota.settle(token, last, "result");
    await assert.rejects(quota.reserve(token, job("summaries")), { code: "quota_exhausted" });

    await assert.rejects(quota.reserve(token, job("quizzes")), { code: "not_in_plan" });
    const chosen = await chooseAiPlan(client, "plus");
    assert.deepEqual([chosen.plan, chosen.limits.free.quizzes, chosen.limits.plus.quizzes, chosen.used.summaries], ["plus", 0, 30, 3]);
    assert.equal((await client.rpc("choose_ai_plan", { p_plan: "gratis" })).error?.code, "23514");

    // Ein Quiz aus vielen Anfragen zählt einmal, auch wenn einzelne davon scheitern.
    const quiz = job("quizzes");
    await Promise.all([quota.reserve(token, quiz), quota.reserve(token, quiz), quota.reserve(token, quiz)]);
    await Promise.all((["step", "result", "failed"] as const).map((outcome) => quota.settle(token, quiz, outcome)));
    await quota.reserve(token, quiz);
    await quota.settle(token, quiz, "result");
    assert.deepEqual([await used("quizzes"), await used("source_cards")], [1, 0]);

    // Scheitert eine Analyse, während der Auftrag weiterläuft, behält er seinen Platz.
    const order = job("source_cards");
    await Promise.all([quota.reserve(token, order), quota.reserve(token, order)]);
    await quota.settle(token, order, "step");
    await quota.settle(token, order, "failed");
    const others = await Promise.allSettled(Array.from({ length: 30 }, () => quota.reserve(token, job("source_cards"))));
    assert.equal(others.filter(({ status }) => status === "fulfilled").length, 29);
    await quota.reserve(token, order);

    // Nach einem Wechsel nach unten bleibt gesperrt, was der kleinere Tarif schon verbraucht hat.
    await client.rpc("choose_ai_plan", { p_plan: "free" });
    await assert.rejects(quota.reserve(token, job("summaries")), { code: "quota_exhausted" });

    // Fehlversuche zählen nicht als Verbrauch, sind aber begrenzt: Free enthält 50 Hilfen, also 250 Versuche.
    let attempts = 0;
    const attempt = async (): Promise<void> => {
      const help = job("card_help");
      await quota.reserve(token, help);
      attempts += 1;
      await quota.settle(token, help, "failed");
      return attempt();
    };
    await Promise.all(Array.from({ length: 10 }, () => assert.rejects(attempt(), { code: "quota_exhausted" })));
    assert.deepEqual([attempts, await used("card_help")], [250, 0]);

    assert.equal((await client.rpc("reserve_ai_use", { p_feature: "variants", p_job_id: randomUUID() })).error?.code, "42501");
    assert.equal((await client.rpc("settle_ai_use", { p_feature: "summaries", p_job_id: last.jobId, p_outcome: "failed" })).error?.code, "42501");
    assert.equal((await connect(environment("VITE_SUPABASE_PUBLISHABLE_KEY"), CORE_API_HEADERS).rpc("get_ai_quota")).error?.code, "42501");
    await assert.rejects(createAiQuota({ ...process.env, CORE_SERVER_KEY: "falsch" }).reserve(token, job("variants")), { code: "quota_unavailable" });
  } finally {
    await admin.auth.admin.deleteUser(created.data.user.id);
  }
});
