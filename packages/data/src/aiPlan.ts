import type { SupabaseClient } from "@supabase/supabase-js";
import { AI_FEATURES, AI_PLANS, type AiFeature, type AiPlan, type AiQuotaStatus } from "#core/aiQuota.ts";
import type { Database } from "./database.types.ts";

const record = (value: unknown) => typeof value === "object" && value !== null ? value as Record<string, unknown> : {};

export function parseAiQuotaStatus(value: unknown): AiQuotaStatus {
  const answer = record(value), plan = AI_PLANS.find((candidate) => candidate === answer.plan);
  const counts = (source: unknown) => Object.fromEntries(AI_FEATURES.map((feature) => {
    const count = record(source)[feature];
    if (typeof count !== "number") throw new Error("Dein Tarif konnte nicht gelesen werden.");
    return [feature, count];
  })) as Record<AiFeature, number>;
  if (!plan || typeof answer.resetsAt !== "string" || Number.isNaN(Date.parse(answer.resetsAt))) throw new Error("Dein Tarif konnte nicht gelesen werden.");
  return {
    plan,
    resetsAt: answer.resetsAt,
    used: counts(answer.used),
    limits: Object.fromEntries(AI_PLANS.map((candidate) => [candidate, counts(record(answer.limits)[candidate])])) as AiQuotaStatus["limits"],
  };
}

export async function loadAiQuota(client: SupabaseClient<Database>): Promise<AiQuotaStatus> {
  const { data, error } = await client.rpc("get_ai_quota");
  if (error) throw error;
  return parseAiQuotaStatus(data);
}

export async function chooseAiPlan(client: SupabaseClient<Database>, plan: AiPlan): Promise<AiQuotaStatus> {
  const { data, error } = await client.rpc("choose_ai_plan", { p_plan: plan });
  if (error) throw error;
  return parseAiQuotaStatus(data);
}
