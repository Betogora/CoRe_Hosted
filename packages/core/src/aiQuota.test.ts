import assert from "node:assert/strict";
import test from "node:test";
import { aiQuotaBlock, type AiQuotaStatus } from "./aiQuota.ts";

const features = (variants: number, quizzes: number) => ({ variants, card_help: 50, summaries: 3, quizzes, source_cards: 0 });
const status: AiQuotaStatus = {
  plan: "free", resetsAt: "2027-01-01T00:00:00+00:00", used: features(300, 0),
  limits: { free: features(300, 0), plus: features(10_000, 30), pro: features(100_000, 150) },
};

test("an empty quota blocks until the month ends, a missing feature names the plan that has it", () => {
  const december = Date.parse("2026-12-24T12:00:00Z"), january = Date.parse("2027-01-01T00:00:00Z");
  assert.deepEqual(aiQuotaBlock(status, "variants", december), { reason: "quota_exhausted", limit: 300 });
  assert.equal(aiQuotaBlock(status, "variants", january), null, "a status from last month says nothing about this one");
  assert.deepEqual(aiQuotaBlock(status, "quizzes", january), { reason: "not_in_plan", from: "plus" });
  assert.equal(aiQuotaBlock({ ...status, plan: "plus" }, "variants", december), null);
});
