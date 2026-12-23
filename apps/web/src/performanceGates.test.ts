import assert from "node:assert/strict";
import test from "node:test";
import { evaluatePerformanceSnapshot, findMissingPerformanceGates } from "./performanceGates.ts";

test("Startup-Artefakte müssen ihre vierzehn Gates vollständig messen", () => {
  const startup = {
    recurringWorkspaceP75Ms: 1_500,
    recurringWorkspaceP95Ms: 3_000,
    offlineColdStartP75Ms: 1_500,
    offlineColdStartP95Ms: 3_000,
    newDeviceDashboardP75Ms: 3_000,
    persistedSummaryReadP75Ms: 50,
    longestBackgroundTaskMs: 50,
    automaticPreloadLongestTaskMs: 50,
    automatic3gPreloadCount: 0,
    deltaSyncP75Ms: 2_000,
    deltaSyncP95Ms: 5_000,
    studyStartP75Ms: 1_000,
    studyStartP95Ms: 2_000,
    reviewPersistP95Ms: 250,
  };

  assert.deepEqual(findMissingPerformanceGates(startup), []);
  assert.deepEqual(evaluatePerformanceSnapshot(startup), []);
  assert.equal(findMissingPerformanceGates({ ...startup, recurringWorkspaceP95Ms: undefined })[0]?.key, "recurringWorkspaceP95Ms");
  assert.equal(findMissingPerformanceGates({ ...startup, longestBackgroundTaskMs: Number.NaN })[0]?.key, "longestBackgroundTaskMs");
  assert.equal(evaluatePerformanceSnapshot({ ...startup, longestBackgroundTaskMs: 51 })[0]?.key, "longestBackgroundTaskMs");
  assert.equal(evaluatePerformanceSnapshot({ ...startup, deltaSyncP95Ms: 5_001 })[0]?.key, "deltaSyncP95Ms");
});
