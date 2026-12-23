export interface PerformanceSnapshot {
  recurringWorkspaceP75Ms?: number;
  recurringWorkspaceP95Ms?: number;
  offlineColdStartP75Ms?: number;
  offlineColdStartP95Ms?: number;
  newDeviceDashboardP75Ms?: number;
  persistedSummaryReadP75Ms?: number;
  studyStartP75Ms?: number;
  studyStartP95Ms?: number;
  reviewPersistP95Ms?: number;
  deltaSyncP75Ms?: number;
  deltaSyncP95Ms?: number;
  longestBackgroundTaskMs?: number;
  automaticPreloadLongestTaskMs?: number;
  automatic3gPreloadCount?: number;
}

const PERFORMANCE_GATES: ReadonlyArray<{ key: keyof PerformanceSnapshot; maximum: number; label: string }> = [
  { key: "recurringWorkspaceP75Ms", maximum: 1_500, label: "Wiederholungsstart p75" },
  { key: "recurringWorkspaceP95Ms", maximum: 3_000, label: "Wiederholungsstart p95" },
  { key: "offlineColdStartP75Ms", maximum: 1_500, label: "Offline-Kaltstart p75" },
  { key: "offlineColdStartP95Ms", maximum: 3_000, label: "Offline-Kaltstart p95" },
  { key: "newDeviceDashboardP75Ms", maximum: 3_000, label: "Neues Gerät bis Dashboard p75" },
  { key: "persistedSummaryReadP75Ms", maximum: 50, label: "Persistierte Stapelzusammenfassung p75" },
  { key: "studyStartP75Ms", maximum: 1_000, label: "Lernstart p75" },
  { key: "studyStartP95Ms", maximum: 2_000, label: "Lernstart p95" },
  { key: "reviewPersistP95Ms", maximum: 250, label: "Review lokal gespeichert p95" },
  { key: "deltaSyncP75Ms", maximum: 2_000, label: "Delta-Sync p75" },
  { key: "deltaSyncP95Ms", maximum: 5_000, label: "Delta-Sync p95" },
  { key: "longestBackgroundTaskMs", maximum: 50, label: "Hintergrundtask" },
  { key: "automaticPreloadLongestTaskMs", maximum: 50, label: "Automatischer Preload-Task" },
  { key: "automatic3gPreloadCount", maximum: 0, label: "Automatische 3G-Preloads" },
];

export function evaluatePerformanceSnapshot(snapshot: PerformanceSnapshot) {
  return PERFORMANCE_GATES.flatMap((gate) => {
    const value = snapshot[gate.key];
    return typeof value === "number" && value > gate.maximum
      ? [{ ...gate, actual: value }]
      : [];
  });
}

export function findMissingPerformanceGates(snapshot: PerformanceSnapshot) {
  return PERFORMANCE_GATES.filter((gate) => {
    const value = snapshot[gate.key];
    return typeof value !== "number" || !Number.isFinite(value);
  });
}
