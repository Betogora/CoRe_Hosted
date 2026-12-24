/** What counts against a plan; a quiz and cards from a source share a route but not a quota. */
export const AI_FEATURES = ["variants", "card_help", "summaries", "quizzes", "source_cards"] as const;
export type AiFeature = typeof AI_FEATURES[number];
export const AI_PLANS = ["free", "plus", "pro"] as const;
export type AiPlan = typeof AI_PLANS[number];

/** The month's quota is used up, or the plan leaves the feature out. Both stay true until the plan or the month changes. */
export const AI_QUOTA_EXHAUSTED = "quota_exhausted";
export const AI_NOT_IN_PLAN = "not_in_plan";

export interface AiQuotaStatus {
  plan: AiPlan;
  /** Start of the next calendar month in UTC. */
  resetsAt: string;
  used: Record<AiFeature, number>;
  /** Results per month; 0 leaves the feature out. */
  limits: Record<AiPlan, Record<AiFeature, number>>;
}

export type AiQuotaBlock =
  | { reason: typeof AI_QUOTA_EXHAUSTED; limit: number }
  /** The cheapest plan that includes the feature. */
  | { reason: typeof AI_NOT_IN_PLAN; from: AiPlan };

/** Why the server would refuse a new order; null when it would not or when the status is from an earlier month. */
export function aiQuotaBlock(status: AiQuotaStatus, feature: AiFeature, now = Date.now()): AiQuotaBlock | null {
  const limit = status.limits[status.plan][feature];
  if (!limit) return { reason: AI_NOT_IN_PLAN, from: AI_PLANS.find((plan) => status.limits[plan][feature]) ?? "pro" };
  return status.used[feature] >= limit && now < Date.parse(status.resetsAt) ? { reason: AI_QUOTA_EXHAUSTED, limit } : null;
}
