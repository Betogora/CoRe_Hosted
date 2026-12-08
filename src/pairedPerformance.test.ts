import assert from "node:assert/strict";
import test from "node:test";
import { pairedSummary } from "./pairedPerformance.ts";

const artifact = (recurring: number[], study: number[] = []) => ({
  scenarios: {
    recurringPersisted: { runs: recurring.map((targetReadyMs) => ({ targetReadyMs })) },
    study: { runs: study.map((studyStartMs) => ({ studyStartMs })) },
  },
});
const row = (table: string, label: string) => table.split("\n").find((line) => line.startsWith(`| ${label} |`));

test("the change counts against the baseline of the same runner, not across runners", () => {
  const table = pairedSummary([
    { basis: [artifact([800, 800, 800, 800])], vergleich: [artifact([600, 600, 600, 600])] },
    { basis: [artifact([400, 400, 400, 400])], vergleich: [artifact([300, 300, 300, 300])] },
  ]);
  assert.equal(row(table, "Wiederkehrender Start"), "| Wiederkehrender Start | 600 ms | 450 ms | −25 % (besser) | 600 ms | 450 ms | −25 % (besser) |");
});

test("median and p75 use the nearest rank over every round of a runner", () => {
  const table = pairedSummary([{ basis: [artifact([100, 200]), artifact([300, 400])], vergleich: [artifact([100, 200]), artifact([300, 800])] }]);
  assert.equal(row(table, "Wiederkehrender Start"), "| Wiederkehrender Start | 200 ms | 200 ms | ±0 % (gleich) | 300 ms | 300 ms | ±0 % (gleich) |");
});

test("runners that disagree are marked, and a scenario without runs stays empty", () => {
  const table = pairedSummary([
    { basis: [artifact([100], [500])], vergleich: [artifact([90], [400])] },
    { basis: [artifact([100], [500])], vergleich: [artifact([120], [450])] },
  ]);
  assert.equal(row(table, "Wiederkehrender Start"), "| Wiederkehrender Start | 100 ms | 105 ms | +5 % (uneinheitlich) | 100 ms | 105 ms | +5 % (uneinheitlich) |");
  assert.equal(row(table, "Lernstart"), "| Lernstart | 500 ms | 425 ms | −15 % (besser) | 500 ms | 425 ms | −15 % (besser) |");
  assert.equal(row(table, "Offline"), "| Offline | – | – | – | – | – | – |");
  assert.match(table, /Gepaart auf 2 Runnern, Läufe je Variante und Runner: 1, 1\./);
});
