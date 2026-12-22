export interface StartNetwork {
  label: string;
  latencyMs: number;
  bytesPerSecond: number;
  weight: number;
}

/** Deliberately cautious values: a typical home Wi-Fi, an average 4G cell and the weak network of the startup gate. */
export const START_NETWORKS = {
  wlan: { label: "WLAN", latencyMs: 30, bytesPerSecond: 6_250_000, weight: 0.3 },
  "4g": { label: "4G", latencyMs: 170, bytesPerSecond: 1_125_000, weight: 0.4 },
  schwach: { label: "schwaches Netz", latencyMs: 150, bytesPerSecond: 200_000, weight: 0.3 },
} as const satisfies Record<string, StartNetwork>;
export type StartNetworkId = keyof typeof START_NETWORKS;

export const START_SCENARIOS = {
  anmeldung: "Anmeldung sichtbar",
  "erste-anmeldung": "Anmelden bis App",
  "neues-geraet": "Neues Gerät",
  wiederkehrend: "Wiederkehrend",
  "ohne-service-worker": "Wiederkehrend ohne Service Worker",
  offline: "Offline",
} as const;
export type StartScenarioId = keyof typeof START_SCENARIOS;

/** These open from the device without waiting for the network, so one profile (noted as `wlan`) stands for all. */
export const LOCAL_STARTS: ReadonlySet<StartScenarioId> = new Set(["wiederkehrend", "offline"]);

export interface StartRun {
  variant: string;
  scenario: StartScenarioId;
  network: StartNetworkId;
  readyMs: number;
  /** Transferred until the start was usable. */
  kib: number;
  /** The scripts among it, gzip as in the bundle gate. */
  scriptKib: number;
  /** Requests that had to wait for one another until then. */
  steps: number;
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length === 0 ? Number.NaN : sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The longest chain of requests of which each began only after the previous one had ended. */
export function sequentialSteps(requests: ReadonlyArray<{ start: number; end: number }>): number {
  let steps = 0;
  let free = Number.NEGATIVE_INFINITY;
  for (const request of [...requests].sort((left, right) => left.end - right.end)) {
    if (request.start < free) continue;
    steps += 1;
    free = request.end;
  }
  return steps;
}

interface CoveredFunction { ranges: ReadonlyArray<{ startOffset: number; endOffset: number; count: number }> }

/** Share of a script that never ran; an inner range overrides the one around it, as V8 reports them. */
export function unusedShare(length: number, functions: readonly CoveredFunction[]): number {
  if (length === 0) return 0;
  const ran = new Uint8Array(length);
  for (const { ranges } of functions) for (const { startOffset, endOffset, count } of ranges) ran.fill(count > 0 ? 1 : 0, startOffset, endOffset);
  return 1 - ran.reduce((sum, value) => sum + value, 0) / length;
}

type StartValues = Pick<StartRun, "readyMs" | "kib" | "scriptKib" | "steps">;

export interface StartComparison {
  scenario: StartScenarioId;
  network: StartNetworkId;
  before: StartValues;
  after: StartValues;
  change: number;
  /** Median deviation of the single runs from their median, relative to it; smaller changes say nothing. */
  noise: number;
}

function summarize(runs: readonly StartRun[]) {
  const readyMs = median(runs.map((run) => run.readyMs));
  return {
    readyMs,
    kib: median(runs.map((run) => run.kib)),
    scriptKib: median(runs.map((run) => run.scriptKib)),
    steps: median(runs.map((run) => run.steps)),
    noise: median(runs.map((run) => Math.abs(run.readyMs - readyMs))) / readyMs,
  };
}

export function compareStarts(runs: readonly StartRun[], before: string, after: string): StartComparison[] {
  return (Object.keys(START_SCENARIOS) as StartScenarioId[]).flatMap((scenario) => (Object.keys(START_NETWORKS) as StartNetworkId[]).flatMap((network) => {
    const of = (variant: string) => runs.filter((run) => run.variant === variant && run.scenario === scenario && run.network === network);
    const [left, right] = [of(before), of(after)];
    if (left.length === 0 || right.length === 0) return [];
    const { noise: leftNoise, ...first } = summarize(left);
    const { noise: rightNoise, ...second } = summarize(right);
    return [{ scenario, network, before: first, after: second, change: second.readyMs / first.readyMs - 1, noise: Math.max(leftNoise, rightNoise) }];
  }));
}

/** Runners differ by up to 45 %, so each compares its own runs; their changes are averaged and their disagreement counts as noise. */
export function joinRunners(runners: ReadonlyArray<readonly StartComparison[]>): StartComparison[] {
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const all = runners.flat();
  const alike = (entry: StartComparison) => all.filter(({ scenario, network }) => scenario === entry.scenario && network === entry.network);
  return all.filter((entry) => alike(entry)[0] === entry).map((first) => {
    const same = alike(first);
    const joined = (side: "before" | "after") => ({
      readyMs: mean(same.map((entry) => entry[side].readyMs)), kib: mean(same.map((entry) => entry[side].kib)),
      scriptKib: mean(same.map((entry) => entry[side].scriptKib)), steps: mean(same.map((entry) => entry[side].steps)),
    });
    const changes = same.map(({ change }) => change);
    const change = Math.exp(mean(changes.map((value) => Math.log(1 + value)))) - 1;
    return { ...first, before: joined("before"), after: joined("after"), change, noise: Math.max(...same.map(({ noise }) => noise), ...changes.map((value) => Math.abs(value - change))) };
  });
}

/**
 * One number for a round of the hill climb: every start kind counts the same, the networks by their weight. 0.95 means
 * 5 % less waiting.
 */
export function startScore(comparisons: readonly StartComparison[]): number {
  let sum = 0;
  let weights = 0;
  for (const { scenario, network, change } of comparisons) {
    const weight = LOCAL_STARTS.has(scenario) ? 1 : START_NETWORKS[network].weight;
    sum += weight * Math.log(1 + change);
    weights += weight;
  }
  return Math.exp(sum / weights);
}

const decimal = (value: number, digits: number) => value.toLocaleString("de-DE", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const formatSeconds = (ms: number) => `${decimal(ms / 1_000, 2)} s`;
export const formatChange = (change: number) => `${change > 0 ? "+" : change < 0 ? "−" : "±"}${decimal(Math.abs(change) * 100, 0)} %`;

export function startTable(comparisons: readonly StartComparison[]): string {
  const rows = comparisons.map(({ scenario, network, before, after, change, noise }) => [
    START_SCENARIOS[scenario],
    LOCAL_STARTS.has(scenario) ? "–" : START_NETWORKS[network].label,
    formatSeconds(before.readyMs), formatSeconds(after.readyMs), `${formatChange(change)} (Streuung ${decimal(noise * 100, 0)} %)`,
    `${decimal(before.kib, 0)} → ${decimal(after.kib, 0)}`, `${decimal(before.steps, 0)} → ${decimal(after.steps, 0)}`,
  ]);
  return [["Start", "Netz", "War", "Ist", "Änderung", "KiB", "Schritte"], ["---", "---", "---", "---", "---", "---", "---"], ...rows]
    .map((cells) => `| ${cells.join(" | ")} |`).join("\n");
}
