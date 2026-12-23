/** What counts against a plan; a quiz and cards from a source share a route but not a quota. */
export type AiFeature = "variants" | "card_help" | "summaries" | "quizzes" | "source_cards";

/** The month's quota is used up, or the plan leaves the feature out. Both stay true until the plan or the month changes. */
export const AI_QUOTA_EXHAUSTED = "quota_exhausted";
export const AI_NOT_IN_PLAN = "not_in_plan";
