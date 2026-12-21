import assert from "node:assert/strict";
import test from "node:test";
import {
  activeIndexAt,
  barSlot,
  cartesianGeometry,
  fixedTicks,
  niceTicks,
  pieSectors,
  rectanglePath,
  tooltipTranslate,
  visibleTicks,
  type CartesianChartSpec,
} from "./statisticsChartLayout.ts";

test("nice ticks cover the maximum with five integer steps from zero", () => {
  assert.deepEqual(niceTicks(0), [0, 1, 2, 3, 4]);
  assert.deepEqual(niceTicks(3), [0, 1, 2, 3, 4]);
  assert.deepEqual(niceTicks(9), [0, 3, 6, 9, 12]);
  assert.deepEqual(niceTicks(12), [0, 3, 6, 9, 12]);
  assert.deepEqual(niceTicks(47), [0, 15, 30, 45, 60]);
  assert.deepEqual(niceTicks(800), [0, 200, 400, 600, 800]);
  assert.deepEqual(niceTicks(18_000), [0, 4500, 9000, 13500, 18000]);
});

test("fixed ticks end at the domain maximum, including the float overflow of a 100 % domain", () => {
  assert.deepEqual(fixedTicks(100), [0, 25, 50, 75, 100]);
  assert.deepEqual(fixedTicks(100.00000000000001), [0, 30, 60, 90, 100.00000000000001]);
});

test("visible ticks keep the end tick inside the chart and drop ticks closer than the gap", () => {
  const ticks = [0, 25, 50, 75, 100].map((value) => ({ coordinate: 89 + value * 1.96, text: `${value} %` }));
  const size = (width: number) => () => width;
  assert.deepEqual(
    visibleTicks(ticks, { start: 0, end: 301, minTickGap: 5, size: size(27) }).map(({ text, position }) => [text, position]),
    [["0 %", 89], ["25 %", 138], ["50 %", 187], ["75 %", 236], ["100 %", 285]],
  );
  assert.deepEqual(
    visibleTicks(ticks, { start: 0, end: 301, minTickGap: 5, size: size(44) }).map(({ text, position }) => [text, position]),
    [["0 %", 89], ["25 %", 138], ["50 %", 187], ["100 %", 279]],
  );
  assert.deepEqual(visibleTicks(ticks, { start: 0, end: 301, minTickGap: 5, interval: 1, size: size(0) }).map(({ text }) => text), ["0 %", "50 %", "100 %"]);
});

test("visible ticks handle descending coordinates of a vertical value axis", () => {
  const ticks = [0, 1, 2, 3, 4].map((value) => ({ coordinate: 248 - value * 60, text: String(value) }));
  assert.deepEqual(visibleTicks(ticks, { start: 0, end: 288, minTickGap: 5, size: () => 24 }).map(({ text }) => text), ["0", "1", "2", "3", "4"]);
  assert.deepEqual(visibleTicks(ticks, { start: 0, end: 288, minTickGap: 5, size: () => 60 }).map(({ text }) => text), ["0", "2", "4"]);
});

test("bar slots use the 10 % category gap or center a fixed size", () => {
  assert.deepEqual(barSlot(20), { offset: 2, size: 16 });
  assert.deepEqual(barSlot(1), { offset: 0.1, size: 0.8 });
  assert.deepEqual(barSlot(40, 22), { offset: 9, size: 22 });
  assert.deepEqual(barSlot(20, 22), { offset: 1, size: 18 });
});

test("rectangles round corners per corner and fall back to a plain path without radius", () => {
  assert.equal(rectanglePath(10, 20, 2, 40, 0), "M 10,20 h 2 v 40 h -2 Z");
  assert.equal(
    rectanglePath(26.2096, 208, 2, 40, [3, 3, 0, 0]),
    "M26.2096,209A 1,1,0,0,1,27.2096,208L 27.2096,208A 1,1,0,0,1,28.2096,209L 28.2096,248L 26.2096,248Z",
  );
});

test("the active band is the one whose midpoints enclose the pointer", () => {
  const centers = [10, 30, 50];
  assert.equal(activeIndexAt(0, centers), 0);
  assert.equal(activeIndexAt(20, centers), 0);
  assert.equal(activeIndexAt(21, centers), 1);
  assert.equal(activeIndexAt(99, centers), 2);
  assert.equal(activeIndexAt(5, [10]), 0);
});

test("the tooltip sits 10 px after the anchor and flips before it at the plot edge", () => {
  assert.equal(tooltipTranslate(100, 80, 20, 300), 110);
  assert.equal(tooltipTranslate(280, 80, 20, 300), 190);
  assert.equal(tooltipTranslate(40, 80, 20, 60), 20);
});

test("donut sectors leave 2° gaps between non-empty values and skip empty ones", () => {
  const sectors = pieSectors([10, 0, 35, 0], { left: 5, top: 5, width: 231, height: 246 });
  assert.deepEqual(sectors.map(({ path }) => path === null), [false, true, false, true]);
  assert.equal(sectors[0].path, "M 215.21,128 A 94.71,94.71,0,0,0,138.3912,34.9952 L 133.1548,62.2161 A 66.99,66.99,0,0,1,187.49,128 Z");
  assert.equal(sectors[2].path, "M 135.1345,34.4275 A 94.71,94.71,0,1,0,215.1523,131.3053 L 187.4492,130.3379 A 66.99,66.99,0,1,1,130.8512,61.8146 Z");
  assert.deepEqual(pieSectors([0, 0], { left: 0, top: 0, width: 100, height: 100 }), []);
});

test("cartesian geometry thins grid lines like the axis labels and always closes the plot", () => {
  const spec: CartesianChartSpec = {
    vertical: true,
    data: [{ label: "Lernen", share: 40 }, { label: "Wiederlernen", share: 60 }],
    categoryLabels: ["Lernen", "Wiederlernen"],
    minTickGap: 5,
    bars: [{ key: "share", radius: () => 0 }],
    stacked: false,
    percentValues: true,
    formatValue: (value) => `${value} %`,
    margin: { top: 8, right: 16, bottom: 10, left: 0 },
  };
  const measure = (_text: string, font: "tick" | "body") => (font === "tick" ? { width: 27, height: 18 } : { width: 44, height: 24 });
  const geometry = cartesianGeometry(spec, { width: 301, height: 288 }, { left: 89, right: 0 }, measure);
  assert.deepEqual(geometry.plot, { left: 89, top: 8, width: 196, height: 240 });
  assert.deepEqual(geometry.bottomLabels.map(({ text }) => text), ["0 %", "25 %", "50 %", "75 %", "100 %"]);
  assert.deepEqual(geometry.gridLines.map(({ x1 }) => x1), [89, 138, 187, 285]);
  assert.deepEqual(geometry.leftLabels.map(({ text }) => text), ["Lernen", "Wiederlernen"]);
  assert.equal(geometry.bars[0].length, 2);
});
