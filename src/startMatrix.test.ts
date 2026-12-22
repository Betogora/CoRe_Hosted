import assert from "node:assert/strict";
import test from "node:test";
import { compareStarts, joinRunners, sequentialSteps, startScore, unusedShare, type StartRun } from "./startMatrix.ts";

const run = (variant: string, network: StartRun["network"], readyMs: number): StartRun => ({ variant, scenario: "anmeldung", network, readyMs, kib: 100, scriptKib: 80, steps: 2 });

test("zählt nur Anfragen, die wirklich aufeinander warten", () => {
  assert.equal(sequentialSteps([{ start: 0, end: 10 }, { start: 1, end: 30 }, { start: 11, end: 20 }, { start: 20, end: 25 }]), 3);
  assert.equal(sequentialSteps([{ start: 0, end: 10 }, { start: 0, end: 9 }]), 1);
});

test("rechnet eine nie gelaufene Funktion in gelaufenem Code als ungenutzt", () => {
  const ranges = (startOffset: number, endOffset: number, count: number) => ({ ranges: [{ startOffset, endOffset, count }] });
  assert.equal(unusedShare(100, [ranges(0, 100, 1), ranges(20, 60, 0)]), 0.4);
  assert.equal(unusedShare(0, []), 0);
});

test("vergleicht Mediane je Startart und Netz und weist die Streuung aus", () => {
  const [comparison] = compareStarts([run("a", "wlan", 100), run("a", "wlan", 110), run("a", "wlan", 900), run("b", "wlan", 55), run("b", "wlan", 55)], "a", "b");
  assert.equal(comparison.before.readyMs, 110);
  assert.equal(comparison.change, -0.5);
  assert.ok(Math.abs(comparison.noise - 10 / 110) < 1e-9);
});

test("vergleicht jeden Runner für sich, damit ein langsamer Runner keine Änderung vortäuscht", () => {
  const runner = (factor: number) => compareStarts([100, 104, 108].flatMap((ms) => [run("a", "wlan", ms * factor), run("b", "wlan", ms * factor)]), "a", "b");
  const [joined] = joinRunners([runner(1), runner(1.45)]);
  assert.equal(joined.change, 0);
  assert.ok(joined.noise < 0.05);
  const [split] = joinRunners([compareStarts([run("a", "4g", 100), run("b", "4g", 80)], "a", "b"), compareStarts([run("a", "4g", 100), run("b", "4g", 125)], "a", "b")]);
  assert.ok(Math.abs(split.change) < 1e-9 && split.noise > 0.19);
});

test("gewichtet die Netze im Hauptwert, ohne dass eine langsame Startart überwiegt", () => {
  const same = compareStarts([run("a", "wlan", 100), run("b", "wlan", 50), run("a", "schwach", 4_000), run("b", "schwach", 8_000)], "a", "b");
  assert.ok(Math.abs(startScore(same) - 1) < 1e-9);
});
