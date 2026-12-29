/**
 * The catalog specs as CI divides them among its WebKit runners; Chromium takes two parts per runner. Playwright's
 * `--shard` counts tests instead of seconds: its slowest part took up to three times as long as its fastest. Balanced
 * on the `catalog-e2e-timings-*` artifacts.
 */
export const CATALOG_SHARDS = [
  ["dashboard-widgets", "note-presentation"],
  ["mindmaps", "exam-topic-order", "quiz", "sync-conflicts"],
  ["card-scripts", "card-colors", "ai-source-creation"],
  ["learning-summaries", "exam-contact-planning", "deck-ui-restoration", "narrow-views"],
];

/** Browser specs that run against the generated catalog or fully intercepted app flows, never against Supabase. */
export const CATALOG_SPECS = CATALOG_SHARDS.flat();
