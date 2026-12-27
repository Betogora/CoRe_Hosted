/**
 * The catalog specs as CI divides them among its WebKit runners; Chromium takes two parts per runner. Playwright's
 * `--shard` counts tests instead of seconds: its slowest part took up to three times as long as its fastest. Balanced
 * on the `catalog-e2e-timings-*` artifacts.
 */
export const CATALOG_SHARDS = [
  ["dashboard-widgets", "note-presentation", "exam-topic-order"],
  ["mindmaps", "exam-contact-planning"],
  ["learning-summaries", "ai-source-creation", "quiz", "sync-conflicts"],
  ["card-scripts", "deck-ui-restoration"],
];

/** Browser specs that run against the generated catalog or fully intercepted app flows, never against Supabase. */
export const CATALOG_SPECS = CATALOG_SHARDS.flat();
