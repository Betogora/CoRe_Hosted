import { scaleBand, scaleLinear } from "d3-scale";
import { line } from "d3-shape";

// The geometry reproduces the former Recharts charts number for number, so axes, bars and tooltips stay pixel-identical.

export interface ChartBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ChartPoint {
  x: number;
  y: number;
}

/** Corner radii clockwise from the top left. */
export type ChartRadius = number | readonly [number, number, number, number];

export interface ChartTextSize {
  width: number;
  height: number;
}

export interface ChartTickLabel {
  key: string;
  text: string;
  x: number;
  y: number;
  anchor: "start" | "middle" | "end";
  dy: "0.71em" | "0.355em";
}

export interface CartesianChartSpec {
  vertical: boolean;
  data: ReadonlyArray<Record<string, unknown>>;
  categoryLabels: readonly string[];
  /** Explicit category ticks; absent means one tick per category. */
  categoryTicks?: ReadonlyArray<{ index: number; text: string }>;
  minTickGap: number;
  /** Shows every (interval + 1)th category tick without measuring; absent means the end-preserving gap rule. */
  interval?: number;
  bars: ReadonlyArray<{ key: string; radius: (index: number) => ChartRadius }>;
  stacked: boolean;
  barSize?: number;
  /** Fixed 0–100 domain instead of a nice integer domain from zero. */
  percentValues: boolean;
  formatValue: (value: number) => string;
  rightAxis?: { key: string; percent: boolean; format: (value: number) => string };
  referenceIndexes?: readonly number[];
  margin: { top: number; right: number; bottom: number; left: number };
}

export interface CartesianChartGeometry {
  plot: ChartBox;
  gridLines: Array<{ x1: number; y1: number; x2: number; y2: number }>;
  bars: Array<Array<{ index: number; path: string }>>;
  curve: { path: string; points: ChartPoint[] } | null;
  referenceLines: number[];
  bottomLabels: ChartTickLabel[];
  leftLabels: ChartTickLabel[];
  rightLabels: ChartTickLabel[];
  /** Band centers in data order along the category axis. */
  categoryCenters: number[];
}

const TICK_COUNT = 5;
const TICK_OFFSET = 6 + 8;
const X_AXIS_HEIGHT = 30;
const curvePath = line<ChartPoint>().x((point) => point.x).y((point) => point.y);

export function round(value: number) {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function sign(value: number) {
  return value === 0 ? 0 : value > 0 ? 1 : -1;
}

// Recharts derives tick steps with decimal.js-light; this exact decimal keeps those steps for float artefacts such as 0.30000000000000004.
interface Decimal {
  digits: bigint;
  exponent: number;
}

const TEN = BigInt(10);

function decimal(value: number): Decimal {
  const [mantissa, exponent = "0"] = String(value).split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  return { digits: BigInt(whole + fraction), exponent: Number(exponent) - fraction.length };
}

function decimalNumber(value: Decimal) {
  return Number(`${value.digits}e${value.exponent}`);
}

function aligned(a: Decimal, b: Decimal): [bigint, bigint, number] {
  const exponent = Math.min(a.exponent, b.exponent);
  return [a.digits * TEN ** BigInt(a.exponent - exponent), b.digits * TEN ** BigInt(b.exponent - exponent), exponent];
}

function decimalAdd(a: Decimal, b: Decimal): Decimal {
  const [left, right, exponent] = aligned(a, b);
  return { digits: left + right, exponent };
}

function decimalTimes(a: Decimal, b: Decimal): Decimal {
  return { digits: a.digits * b.digits, exponent: a.exponent + b.exponent };
}

function digitCount(value: bigint) {
  return (value < 0 ? -value : value).toString().length;
}

/** Division rounded half up to 20 significant digits, as decimal.js-light does by default. */
function decimalDivide(a: Decimal, b: Decimal): Decimal {
  if (a.digits === BigInt(0)) return { digits: a.digits, exponent: 0 };
  const scale = Math.max(0, 22 + digitCount(b.digits) - digitCount(a.digits));
  let digits = (a.digits * TEN ** BigInt(scale)) / b.digits;
  let exponent = a.exponent - b.exponent - scale;
  const excess = digitCount(digits) - 20;
  if (excess > 0) {
    const base = TEN ** BigInt(excess);
    const rest = digits % base;
    digits = digits / base + (rest * BigInt(2) >= base ? BigInt(1) : BigInt(0));
    exponent += excess;
  }
  return { digits, exponent };
}

function adaptiveStep(roughStep: Decimal, allowDecimals: boolean, correction: number) {
  const rough = decimalNumber(roughStep);
  if (rough <= 0) return decimal(0);
  const magnitude = Math.floor(Math.log10(rough)) + 1;
  const ratio = decimalDivide(roughStep, { digits: BigInt(1), exponent: magnitude });
  const ratioScale = magnitude !== 1 ? 0.05 : 0.1;
  const steps = Math.ceil(decimalNumber(decimalDivide(ratio, decimal(ratioScale)))) + correction;
  const step = decimalNumber(decimalTimes(decimalTimes(decimal(steps), decimal(ratioScale)), { digits: BigInt(1), exponent: magnitude }));
  return decimal(allowDecimals ? step : Math.ceil(step));
}

/** Five integer ticks from zero that cover `max`, as Recharts picks them for `domain={[0, "auto"]}` with `allowDecimals={false}`. */
export function niceTicks(max: number) {
  if (max <= 0) return [0, 1, 2, 3, 4];
  for (let correction = 0; ; correction += 1) {
    const step = adaptiveStep(decimalDivide(decimal(max), decimal(TICK_COUNT - 1)), false, correction);
    if (Math.ceil(decimalNumber(decimalDivide(decimal(max), step))) + 1 <= TICK_COUNT) {
      const size = decimalNumber(step);
      return Array.from({ length: TICK_COUNT }, (_, index) => index * size);
    }
  }
}

/** Ticks for a fixed domain from zero, as Recharts computes them for a numeric `domain` with decimals allowed. */
export function fixedTicks(max: number) {
  if (max === 0) return [0];
  const step = adaptiveStep(decimalDivide(decimal(max), decimal(TICK_COUNT - 1)), true, 0);
  const end = decimal(max);
  const ticks: number[] = [];
  for (let value = decimal(0); ; value = decimalAdd(value, step)) {
    const [current, limit] = aligned(value, end);
    if (current >= limit || ticks.length >= 100_000) break;
    ticks.push(decimalNumber(value));
  }
  return [...ticks, max];
}

interface Tick {
  coordinate: number;
  text: string;
}

/** Recharts' default `preserveEnd` rule: walk from the last tick, keep a tick when it fits and leaves `minTickGap` to the next kept one. */
export function visibleTicks<T extends Tick>(
  ticks: readonly T[],
  options: { start: number; end: number; minTickGap: number; interval?: number; size: (text: string) => number },
): Array<T & { position: number }> {
  if (options.interval !== undefined) {
    const step = options.interval + 1;
    return ticks.filter((_, index) => index % step === 0).map((tick) => ({ ...tick, position: tick.coordinate }));
  }
  const direction = ticks.length >= 2 ? sign(ticks[1].coordinate - ticks[0].coordinate) : 1;
  const start = direction === 1 ? options.start : options.end;
  let end = direction === 1 ? options.end : options.start;
  const shown: Array<T & { position: number }> = [];
  for (let index = ticks.length - 1; index >= 0; index -= 1) {
    const tick = ticks[index];
    let size: number | undefined;
    const sizeOf = () => (size ??= options.size(tick.text));
    let position = tick.coordinate;
    if (index === ticks.length - 1) {
      const overflow = direction * (tick.coordinate + (direction * sizeOf()) / 2 - end);
      if (overflow > 0) position = tick.coordinate - overflow * direction;
    }
    if (direction * position < direction * start || direction * position > direction * end) continue;
    const half = (direction * sizeOf()) / 2;
    if (direction * (position - half - start) >= 0 && direction * (position + half - end) <= 0) {
      end = position - direction * (sizeOf() / 2 + options.minTickGap);
      shown.unshift({ ...tick, position });
    }
  }
  return shown;
}

/** Offset and thickness of a bar inside its band: Recharts' 10 % category gap, or a fixed size centered. */
export function barSlot(bandSize: number, barSize?: number) {
  if (barSize !== undefined) {
    const size = barSize >= bandSize ? bandSize * 0.9 : barSize;
    return { offset: Math.round((bandSize - size) / 2), size };
  }
  const offset = (bandSize * 10) / 100;
  const size = bandSize - 2 * offset;
  return { offset, size: size > 1 ? Math.round(size) : size };
}

export function rectanglePath(x: number, y: number, width: number, height: number, radius: ChartRadius) {
  const maxRadius = Math.min(Math.abs(round(width)) / 2, Math.abs(round(height)) / 2);
  const ySign = round(height) >= 0 ? 1 : -1;
  const xSign = round(width) >= 0 ? 1 : -1;
  const clockwise = (round(height) >= 0 && round(width) >= 0) || (round(height) < 0 && round(width) < 0) ? 1 : 0;
  const arc = (r: number, toX: number, toY: number) => (r > 0 ? `A ${round(r)},${round(r)},0,0,${clockwise},${round(toX)},${round(toY)}` : "");
  if (maxRadius > 0 && Array.isArray(radius)) {
    const [topLeft, topRight, bottomRight, bottomLeft] = radius.map((value: number) => Math.min(value, maxRadius));
    return `M${round(x)},${round(y + ySign * topLeft)}${arc(topLeft, x + xSign * topLeft, y)}`
      + `L ${round(x + width - xSign * topRight)},${round(y)}${arc(topRight, x + width, y + ySign * topRight)}`
      + `L ${round(x + width)},${round(y + height - ySign * bottomRight)}${arc(bottomRight, x + width - xSign * bottomRight, y + height)}`
      + `L ${round(x + xSign * bottomLeft)},${round(y + height)}${arc(bottomLeft, x, y + height - ySign * bottomLeft)}Z`;
  }
  return `M ${round(x)},${round(y)} h ${round(width)} v ${round(height)} h ${round(-width)} Z`;
}

/** Index of the band whose midpoints enclose `position`; Recharts' `calculateActiveTickIndex` for a cartesian axis. */
export function activeIndexAt(position: number, centers: readonly number[]) {
  if (centers.length <= 1) return 0;
  for (let index = 0; index < centers.length; index += 1) {
    const lower = index === 0 ? -Infinity : (centers[index] + centers[index - 1]) / 2;
    const upper = index === centers.length - 1 ? Infinity : (centers[index] + centers[index + 1]) / 2;
    if (position > lower && position <= upper) return index;
  }
  return -1;
}

/** Tooltip offset along one axis: 10 px after the anchor, flipped before it when it would leave the plot. */
export function tooltipTranslate(anchor: number, size: number, start: number, length: number) {
  const after = anchor + 10;
  if (after + size > start + length) return Math.max(anchor - size - 10, start);
  return Math.max(after, start);
}

function polar(cx: number, cy: number, radius: number, angle: number): ChartPoint {
  return { x: cx + Math.cos((-Math.PI / 180) * angle) * radius, y: cy + Math.sin((-Math.PI / 180) * angle) * radius };
}

export interface PieSector {
  path: string | null;
  tooltip: ChartPoint;
}

/** Donut sectors counterclockwise from 3 o'clock with 2° gaps, inner radius 58 % and outer radius 82 % of the box. */
export function pieSectors(values: readonly number[], box: ChartBox): PieSector[] {
  const sum = values.reduce((total, value) => total + value, 0);
  if (sum <= 0) return [];
  const cx = box.left + (box.width * 50) / 100;
  const cy = box.top + (box.height * 50) / 100;
  const maxRadius = Math.min(Math.abs(box.width), Math.abs(box.height)) / 2;
  const inner = (maxRadius * 58) / 100;
  const outer = (maxRadius * 82) / 100;
  const padding = values.length <= 1 ? 0 : 2;
  const available = 360 - values.filter((value) => value !== 0).length * padding;
  let previousEnd = 0;
  let drawnEnd = 0;
  return values.map((value, index) => {
    const gap = index === 0 || value === 0 ? 0 : padding;
    const start = previousEnd + gap;
    const end = start + (value / sum) * available;
    previousEnd = end;
    const tooltip = polar(cx, cy, (inner + outer) / 2, (start + end) / 2);
    if (start === end) return { path: null, tooltip };
    // Recharts draws each sector from the previous drawn end with its span rounded to 4 decimals (its animation step).
    const drawnStart = drawnEnd + gap;
    drawnEnd = drawnEnd + round(end - start) + gap;
    const delta = Math.min(drawnEnd - drawnStart, 359.999);
    const large = +(delta > 180);
    const outerStart = polar(cx, cy, outer, drawnStart);
    const outerEnd = polar(cx, cy, outer, drawnStart + delta);
    const innerStart = polar(cx, cy, inner, drawnStart);
    const innerEnd = polar(cx, cy, inner, drawnStart + delta);
    return {
      tooltip,
      path: `M ${round(outerStart.x)},${round(outerStart.y)} A ${round(outer)},${round(outer)},0,${large},0,${round(outerEnd.x)},${round(outerEnd.y)}`
        + ` L ${round(innerEnd.x)},${round(innerEnd.y)} A ${round(inner)},${round(inner)},0,${large},1,${round(innerStart.x)},${round(innerStart.y)} Z`,
    };
  });
}

function numberAt(datum: Record<string, unknown>, key: string) {
  const value = datum[key];
  return typeof value === "number" ? value : 0;
}

/**
 * Lays out a bar chart with an optional curve on a right axis. `axisWidths` are the measured widths of the left and right
 * tick labels plus their 14 px offset; `measure` returns the size of a label in the 12 px tick font or the body font.
 */
export function cartesianGeometry(
  spec: CartesianChartSpec,
  size: { width: number; height: number },
  axisWidths: { left: number; right: number },
  measure: (text: string, font: "tick" | "body") => ChartTextSize,
): CartesianChartGeometry {
  const { vertical, data, margin } = spec;
  const tickSize = (text: string) => measure(text, "tick");
  const rightWidth = spec.rightAxis ? axisWidths.right : 0;
  const plot = {
    left: margin.left + axisWidths.left,
    top: margin.top,
    width: size.width - margin.left - axisWidths.left - margin.right - rightWidth,
    height: size.height - margin.top - margin.bottom - X_AXIS_HEIGHT,
  };
  const plotBottom = plot.top + plot.height;
  const plotRight = plot.left + plot.width;

  const stackTops = data.map(() => 0);
  const segments = spec.bars.map(({ key }) => data.map((datum, index) => {
    const value = numberAt(datum, key);
    if (!spec.stacked) return [0, value] as const;
    const low = stackTops[index];
    stackTops[index] = low + value;
    return [low, stackTops[index]] as const;
  }));
  const valueMax = Math.max(0, ...segments.flat().map(([, high]) => high));
  const valueTicks = spec.percentValues ? fixedTicks(Math.max(100, valueMax)) : niceTicks(valueMax);
  const valueRange: [number, number] = vertical ? [plot.left, plotRight] : [plotBottom, plot.top];
  const valueScale = scaleLinear().domain([0, Math.max(valueMax, valueTicks.at(-1)!)]).range(valueRange);

  const indexes = data.map((_, index) => index);
  const band = scaleBand<number>().domain(indexes).range(vertical ? [plot.top, plotBottom] : [plot.left, plotRight]);
  const bandwidth = band.bandwidth();
  const bandStart = (index: number) => band(index) ?? 0;
  const categoryCenters = indexes.map((index) => bandStart(index) + bandwidth / 2);

  const slot = barSlot(bandwidth, spec.barSize);
  const domainMax = valueScale.domain()[1];
  const bars = spec.bars.map((series, seriesIndex) => segments[seriesIndex].flatMap(([rawLow, rawHigh], index) => {
    const low = Math.min(Math.max(rawLow, 0), domainMax);
    const high = Math.min(Math.max(rawHigh, 0), domainMax);
    const across = bandStart(index) + slot.offset;
    const rect = vertical
      ? { x: valueScale(low), y: across, width: valueScale(high) - valueScale(low), height: slot.size }
      : { x: across, y: valueScale(high), width: slot.size, height: valueScale(low) - valueScale(high) };
    if (!rect.width || !rect.height) return [];
    return [{ index, path: rectanglePath(rect.x, rect.y, rect.width, rect.height, series.radius(index)) }];
  }));

  let curve: CartesianChartGeometry["curve"] = null;
  let rightLabels: ChartTickLabel[] = [];
  if (spec.rightAxis) {
    const { key, percent, format } = spec.rightAxis;
    const values = data.map((datum) => numberAt(datum, key));
    const max = Math.max(0, ...values);
    const ticks = percent ? fixedTicks(Math.max(100, max)) : niceTicks(max);
    const scale = scaleLinear().domain([0, Math.max(max, ticks.at(-1)!)]).range([plotBottom, plot.top]);
    const points = values.map((value, index) => ({ x: categoryCenters[index], y: scale(value) }));
    curve = { path: linePath(points), points };
    rightLabels = valueLabels(ticks, scale, format, plotRight + TICK_OFFSET, "start", size.height, tickSize);
  }

  const valueTickTexts = valueTicks.map((value) => ({ coordinate: valueScale(value), text: spec.formatValue(value) }));
  const valueLabelsList = vertical
    ? visibleTicks(valueTickTexts, {
        start: 0, end: size.width, minTickGap: 5, size: (text) => tickSize(text).width,
      }).map(({ text, position }, index): ChartTickLabel => ({ key: `${index}-${text}`, text, x: position, y: plotBottom + TICK_OFFSET, anchor: "middle", dy: "0.71em" }))
    : valueLabels(valueTicks, valueScale, spec.formatValue, plot.left - TICK_OFFSET, "end", size.height, tickSize);
  const gridAt = visibleTicks(valueTickTexts, {
    start: 0,
    end: vertical ? size.width : size.height,
    minTickGap: 5,
    size: (text) => (vertical ? measure(text, "body").width : measure(text, "body").height),
  }).map(({ coordinate }) => coordinate);
  for (const bound of vertical ? [plot.left, plotRight] : [plot.top, plotBottom]) {
    if (!gridAt.includes(bound)) gridAt.push(bound);
  }

  const categoryTicks = (spec.categoryTicks ?? spec.categoryLabels.map((text, index) => ({ index, text })))
    .map(({ index, text }) => ({ coordinate: categoryCenters[index], text }));
  const categoryLabels = visibleTicks(categoryTicks, {
    start: 0,
    end: vertical ? size.height : size.width,
    minTickGap: spec.minTickGap,
    interval: spec.interval,
    size: (text) => (vertical ? tickSize(text).height : tickSize(text).width),
  }).map(({ text, position }, index): ChartTickLabel => vertical
    ? { key: `${index}-${text}`, text, x: plot.left - TICK_OFFSET, y: position, anchor: "end", dy: "0.355em" }
    : { key: `${index}-${text}`, text, x: position, y: plotBottom + TICK_OFFSET, anchor: "middle", dy: "0.71em" });

  return {
    plot,
    gridLines: gridAt.map((at) => (vertical ? { x1: at, y1: plot.top, x2: at, y2: plotBottom } : { x1: plot.left, y1: at, x2: plotRight, y2: at })),
    bars,
    curve,
    referenceLines: (spec.referenceIndexes ?? []).map((index) => categoryCenters[index]),
    bottomLabels: vertical ? valueLabelsList : categoryLabels,
    leftLabels: vertical ? categoryLabels : valueLabelsList,
    rightLabels,
    categoryCenters,
  };
}

function valueLabels(
  ticks: readonly number[],
  scale: (value: number) => number,
  format: (value: number) => string,
  x: number,
  anchor: "start" | "end",
  chartHeight: number,
  measure: (text: string) => ChartTextSize,
) {
  return visibleTicks(ticks.map((value) => ({ coordinate: scale(value), text: format(value) })), {
    start: 0, end: chartHeight, minTickGap: 5, size: (text) => measure(text).height,
  }).map(({ text, position }, index): ChartTickLabel => ({ key: `${index}-${text}`, text, x, y: position, anchor, dy: "0.355em" }));
}

/** Pointer position on the category axis that selects a band, or `null` outside the plot. */
export function categoryPointer(pointer: ChartPoint, plot: ChartBox, vertical: boolean) {
  const inside = pointer.x >= plot.left && pointer.x <= plot.left + plot.width && pointer.y >= plot.top && pointer.y <= plot.top + plot.height;
  if (!inside) return null;
  return vertical ? pointer.y : pointer.x;
}

export function linePath(points: readonly ChartPoint[]) {
  return curvePath(points) ?? "";
}
