/** Start scenarios of `tests/performance/startup.spec.ts` in order of relevance to a learner. */
export const PAIRED_SCENARIOS = [
  { label: "Wiederkehrender Start", scenario: "recurringPersisted", metric: "targetReadyMs" },
  { label: "Wiederkehrend, Token abgelaufen", scenario: "recurringExpiredToken", metric: "targetReadyMs" },
  { label: "Lernstart", scenario: "study", metric: "studyStartMs" },
  { label: "Offline", scenario: "persistedOffline", metric: "targetReadyMs" },
  { label: "Neues Gerät", scenario: "freshIsolated", metric: "targetReadyMs" },
  { label: "Ohne Service Worker", scenario: "persistedWithoutServiceWorker", metric: "targetReadyMs" },
  { label: "4G-Vorladen", scenario: "automatic4gPreload", metric: "targetReadyMs" },
] as const;

/** The `performance.json` artifacts one runner wrote for each variant. */
export interface PairedRunner {
  basis: unknown[];
  vergleich: unknown[];
}

function nearestRank(values: number[], fraction: number) {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

function runValues(artifacts: unknown[], scenario: string, metric: string) {
  return artifacts.flatMap((artifact) => {
    const runs: unknown = (artifact as { scenarios?: Record<string, { runs?: unknown } | undefined> } | null)?.scenarios?.[scenario]?.runs;
    return Array.isArray(runs) ? runs.map((run) => Number((run as Record<string, unknown> | null)?.[metric])).filter(Number.isFinite) : [];
  });
}

function formatDelta(deltas: number[]) {
  const mean = deltas.reduce((sum, delta) => sum + delta, 0) / deltas.length;
  // On every runner, or only on average: runners differ by up to 45 %, so only the runner's own pair counts.
  const agreement = deltas.every((delta) => delta < 0) ? "besser" : deltas.every((delta) => delta > 0) ? "schlechter" : deltas.every((delta) => delta === 0) ? "gleich" : "uneinheitlich";
  return `${mean > 0 ? "+" : mean < 0 ? "−" : "±"}${Math.abs(Math.round(mean * 100))} % (${agreement})`;
}

/**
 * The before/after table of a P7 package: per scenario the median and p75 of both variants, averaged over the
 * runners, and the change against the baseline of the same runner.
 */
export function pairedSummary(runners: PairedRunner[]) {
  const rows = PAIRED_SCENARIOS.map(({ label, scenario, metric }) => {
    const measured = runners
      .map((runner) => ({ basis: runValues(runner.basis, scenario, metric), vergleich: runValues(runner.vergleich, scenario, metric) }))
      .filter(({ basis, vergleich }) => basis.length && vergleich.length);
    if (!measured.length) return `| ${label} | – | – | – | – | – | – |`;
    const cells = [0.5, 0.75].flatMap((fraction) => {
      const pairs = measured.map(({ basis, vergleich }) => [nearestRank(basis, fraction), nearestRank(vergleich, fraction)]);
      const average = (index: 0 | 1) => `${Math.round(pairs.reduce((sum, pair) => sum + pair[index], 0) / pairs.length)} ms`;
      return [average(0), average(1), formatDelta(pairs.map(([basis, vergleich]) => vergleich / basis - 1))];
    });
    return `| ${label} | ${cells.join(" | ")} |`;
  });
  const counts = runners.map((runner) => runValues(runner.vergleich, PAIRED_SCENARIOS[0].scenario, PAIRED_SCENARIOS[0].metric).length);
  return [
    "| Szenario | Median vorher | Median nachher | Δ Median | p75 vorher | p75 nachher | Δ p75 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
    "",
    `Gepaart auf ${runners.length} Runnern, Läufe je Variante und Runner: ${counts.join(", ")}.`,
  ].join("\n");
}
