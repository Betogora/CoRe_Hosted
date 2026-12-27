import { createClient } from "@supabase/supabase-js";
import { AI_NOT_IN_PLAN, AI_QUOTA_EXHAUSTED, type AiFeature } from "../packages/core/src/aiQuota.js";
import { CORE_API_HEADERS } from "../packages/core/src/coreApi.js";
import type { Database } from "../packages/data/src/database.types.js";
import { HttpError } from "./httpError.js";

/** `step` ends a request that brought the job forward without a result of its own. */
export type AiUseOutcome = "result" | "step" | "failed";
export interface AiJob { feature: AiFeature; jobId: string }
/** Counts for the account whose token the route received. */
export interface AiQuota {
  /** Throws when the plan has no use left. */
  reserve(accessToken: string, job: AiJob): Promise<void>;
  settle(accessToken: string, job: AiJob, outcome: AiUseOutcome): Promise<void>;
}

const FEATURE_NAMES: Record<AiFeature, string> = { variants: "Varianten", card_help: "„Erklär mal“", summaries: "Zusammenfassungen", quizzes: "Quizze", source_cards: "Karten aus einer Quelle" };

export function createAiQuota(env: Record<string, string | undefined>, fetchImpl: typeof fetch = globalThis.fetch): AiQuota {
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL;
  const publishableKey = env.SUPABASE_PUBLISHABLE_KEY ?? env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const serverKey = env.CORE_SERVER_KEY;
  const client = url && publishableKey && serverKey ? createClient<Database>(url, publishableKey, {
    global: { fetch: fetchImpl, headers: { ...CORE_API_HEADERS, "x-core-server-key": serverKey } },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  }) : null;
  const unavailable = () => new HttpError(503, "quota_unavailable", "Dein KI-Kontingent lässt sich gerade nicht prüfen. Versuche es später erneut.");
  return {
    async reserve(accessToken, { feature, jobId }) {
      if (!client) throw unavailable();
      const { data, error } = await client.rpc("reserve_ai_use", { p_feature: feature, p_job_id: jobId }).setHeader("Authorization", `Bearer ${accessToken}`);
      const answer = data as { allowed: boolean; limit: number } | null;
      if (error || !answer) throw unavailable();
      if (answer.allowed) return;
      throw answer.limit === 0
        ? new HttpError(403, AI_NOT_IN_PLAN, `${FEATURE_NAMES[feature]} ${feature === "card_help" ? "ist" : "sind"} in deinem Tarif nicht enthalten.`)
        : new HttpError(403, AI_QUOTA_EXHAUSTED, `Dein Kontingent für ${FEATURE_NAMES[feature]} ist für diesen Monat aufgebraucht.`);
    },
    async settle(accessToken, { feature, jobId }, outcome) {
      // Never retried: a place without a report frees itself after five minutes, and the learner already has the answer.
      await client?.rpc("settle_ai_use", { p_feature: feature, p_job_id: jobId, p_outcome: outcome }).setHeader("Authorization", `Bearer ${accessToken}`);
    },
  };
}
