import React from "react";
import {
  activeIndexAt,
  cartesianGeometry,
  categoryPointer,
  linePath,
  pieSectors,
  tooltipTranslate,
  type CartesianChartGeometry,
  type ChartBox,
  type ChartPoint,
  type ChartRadius,
  type ChartTextSize,
  type ChartTickLabel,
} from "./statisticsChartLayout.ts";

export interface ChartSeries {
  key: string;
  name: string;
  color: string;
}

export interface ChartTooltipEntry {
  name: string;
  value: unknown;
  color: string;
  dataKey: string;
  payload: Record<string, unknown>;
}

export interface ChartTooltipProps {
  active: boolean;
  payload: ChartTooltipEntry[];
  label?: string;
}

type ChartDatum = Record<string, unknown>;
type Interaction = { index: number; coordinate: ChartPoint };
type KeyboardState = { index: number | null; active: boolean };

const AXIS_TEXT = "var(--core-text-muted)";
const TICK_OFFSET = 14;
const INITIAL_AXIS_WIDTH = 60;
const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

const textSizes = new Map<string, ChartTextSize>();
let textProbe: HTMLSpanElement | null = null;

// Measured once per label like Recharts' string cache, in a hidden span, so tick and grid spacing match exactly. Recharts
// thins grid lines with labels measured in the inherited body font instead of the 12 px tick font.
function measureText(text: string, font: "tick" | "body"): ChartTextSize {
  const key = `${font}|${text}`;
  const cached = textSizes.get(key);
  if (cached) return cached;
  if (!textProbe?.isConnected) {
    textProbe = document.createElement("span");
    textProbe.setAttribute("aria-hidden", "true");
    Object.assign(textProbe.style, { position: "absolute", top: "-20000px", left: "0", padding: "0", margin: "0", border: "none", whiteSpace: "pre" });
    document.body.appendChild(textProbe);
  }
  Object.assign(textProbe.style, font === "tick" ? { fontSize: "12px", letterSpacing: "normal" } : { fontSize: "", letterSpacing: "" });
  textProbe.textContent = text;
  const { width, height } = textProbe.getBoundingClientRect();
  if (textSizes.size >= 2_000) textSizes.clear();
  textSizes.set(key, { width, height });
  return { width, height };
}

function useElementSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null);
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const update = (width: number, height: number) => setSize((current) => {
      const next = { width: Math.round(width), height: Math.round(height) };
      return current?.width === next.width && current.height === next.height ? current : next;
    });
    const rect = node.getBoundingClientRect();
    update(rect.width, rect.height);
    const observer = new ResizeObserver(([entry]) => update(entry.contentRect.width, entry.contentRect.height));
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return size && size.width > 0 && size.height > 0 ? size : null;
}

function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function ChartTooltip({ interaction, payload, viewBox, children }: { interaction: Interaction | null; payload: ChartTooltipEntry[]; viewBox: ChartBox; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState({ width: 0, height: 0, left: 0, top: 0 });
  const boxRef = React.useRef(box);
  boxRef.current = box;
  const active = interaction !== null;
  // An inactive tooltip keeps its last place, so the next one glides from there.
  const lastCoordinate = React.useRef<ChartPoint | undefined>(undefined);
  if (interaction) lastCoordinate.current = interaction.coordinate;
  const coordinate = lastCoordinate.current;
  const at = `${coordinate?.x ?? 0},${coordinate?.y ?? 0}`;
  const [dismissedAt, setDismissedAt] = React.useState<string | null>(null);
  if (dismissedAt !== null && dismissedAt !== at) setDismissedAt(null);

  // Only changes over 1 px update the stored size, so the tooltip does not jitter between almost equal payloads.
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const read = () => {
      const { width, height, left, top } = node.getBoundingClientRect();
      const last = boxRef.current;
      if (Math.abs(height - last.height) > 1 || Math.abs(left - last.left) > 1 || Math.abs(top - last.top) > 1 || Math.abs(width - last.width) > 1) setBox({ width, height, left, top });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [payload, active]);

  React.useEffect(() => {
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDismissedAt(at);
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [at]);

  const placed = coordinate && box.width > 0 && box.height > 0;
  return (
    <div
      ref={ref}
      style={{
        transition: active && !prefersReducedMotion() ? "transform 400ms ease" : undefined,
        transform: placed ? `translate(${tooltipTranslate(coordinate.x, box.width, viewBox.left, viewBox.width)}px, ${tooltipTranslate(coordinate.y, box.height, viewBox.top, viewBox.height)}px)` : undefined,
        pointerEvents: "none",
        position: "absolute",
        top: 0,
        left: 0,
        visibility: dismissedAt !== at && active && payload.length > 0 ? "visible" : "hidden",
      }}
    >
      {children}
    </div>
  );
}

function ChartLegend({ items }: { items: readonly ChartSeries[] }) {
  return (
    <ul style={{ padding: 0, margin: 0, textAlign: "center", fontSize: 12 }}>
      {items.map((item) => (
        <li key={item.key} style={{ display: "inline-block", marginRight: 10, whiteSpace: "nowrap" }}>
          <svg width={8} height={8} viewBox="0 0 32 32" style={{ display: "inline-block", verticalAlign: "middle", marginRight: 4 }} aria-hidden="true">
            <path fill={item.color} transform="translate(16, 16)" d="M16,0A16,16,0,1,1,-16,0A16,16,0,1,1,16,0" />
          </svg>
          <span className="text-core-secondary" style={{ whiteSpace: "normal", overflowWrap: "break-word" }}>{item.name}</span>
        </li>
      ))}
    </ul>
  );
}

function TickLabels({ labels, groupRef }: { labels: readonly ChartTickLabel[]; groupRef?: React.Ref<SVGGElement> }) {
  return (
    <g ref={groupRef}>
      {labels.map((label) => (
        <text key={label.key} x={label.x} y={label.y} textAnchor={label.anchor} fontSize={12} fill={AXIS_TEXT}>
          <tspan x={label.x} dy={label.dy}>{label.text}</tspan>
        </text>
      ))}
    </g>
  );
}

function axisWidth(group: SVGGElement | null) {
  let widest = 0;
  for (const text of group?.querySelectorAll("text") ?? []) widest = Math.max(widest, text.getBoundingClientRect().width);
  return Math.round(widest + TICK_OFFSET);
}

function yearStartIndexes(data: readonly ChartDatum[]) {
  const keys = data.map((point) => point.key);
  if (keys.length < 2 || !keys.every((key): key is string => typeof key === "string" && DATE_KEY.test(key))) return null;
  if (Date.parse(keys.at(-1)!) - Date.parse(keys[0]) <= 365 * 86_400_000) return null;
  return keys.flatMap((key, index) => (index > 0 && key.slice(0, 4) !== keys[index - 1].slice(0, 4) ? [{ index, text: key.slice(0, 4) }] : []));
}

/** The pointer from mouse or touch wins over the keyboard selection. */
function useChartInteraction(count: number, locate: (pointer: ChartPoint) => Interaction | null, keyboardAt: (index: number) => Interaction) {
  const [pointer, setPointer] = React.useState<Interaction | null>(null);
  const [keyboard, setKeyboard] = React.useState<KeyboardState>({ index: null, active: false });
  const frame = React.useRef(0);
  React.useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const track = (target: HTMLElement, clientX: number, clientY: number, keepOutside: boolean) => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const rect = target.getBoundingClientRect();
      const next = locate({ x: Math.round(clientX - rect.left), y: Math.round(clientY - rect.top) });
      if (next || !keepOutside) setPointer(next);
    });
  };
  const handlers = {
    onMouseMove: (event: React.MouseEvent<HTMLElement>) => track(event.currentTarget, event.clientX, event.clientY, false),
    onMouseLeave: () => {
      cancelAnimationFrame(frame.current);
      setPointer(null);
    },
    onTouchMove: (event: React.TouchEvent<HTMLElement>) => {
      const touch = event.touches[0];
      if (touch) track(event.currentTarget, touch.clientX, touch.clientY, true);
    },
    onFocus: () => setKeyboard((current) => (current.active || current.index !== null ? current : { index: 0, active: true })),
    onBlur: () => setKeyboard((current) => (current.active ? { ...current, active: false } : current)),
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      // The index can outlive a switch to a shorter period; then nothing is selected.
      if (event.key === "Enter") {
        setKeyboard((current) => (current.index === null || current.index >= count ? current : { ...current, active: !current.active }));
      } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        const step = event.key === "ArrowRight" ? 1 : -1;
        setKeyboard((current) => {
          const index = current.index === null || current.index >= count ? (step > 0 ? 0 : count - 1) : current.index + step;
          return index < 0 || index >= count ? current : { index, active: true };
        });
      }
    },
  };
  const interaction = (pointer && pointer.index < count ? pointer : null) ?? (keyboard.active && keyboard.index !== null && keyboard.index < count ? keyboardAt(keyboard.index) : null);
  return { interaction, handlers };
}

export interface CartesianChartProps {
  ariaLabel: string;
  className?: string;
  data: readonly object[];
  /** Bars along a category axis on the left instead of columns along the bottom. */
  vertical?: boolean;
  bars: ReadonlyArray<ChartSeries & { radius: (index: number) => ChartRadius }>;
  stacked?: boolean;
  barSize?: number;
  /** Fixed 0–100 domain for the bar values instead of an integer domain from zero. */
  percentValues?: boolean;
  formatValue: (value: number) => string;
  /** A line on a right axis; `area` draws it beneath the bars. */
  curve?: ChartSeries & { strokeWidth: number; area?: boolean; percent: boolean; format: (value: number) => string };
  minTickGap?: number;
  interval?: number;
  margin?: { top: number; right: number; bottom: number; left: number };
  legendOrder?: readonly string[];
  tooltip: (props: ChartTooltipProps) => React.ReactNode;
  cursor?: (props: { points: [ChartPoint, ChartPoint]; datum: ChartDatum }) => React.ReactNode;
}

export function CartesianChart(props: CartesianChartProps) {
  const frameRef = React.useRef<HTMLDivElement>(null);
  const size = useElementSize(frameRef);
  const series = props.curve ? [...props.bars, props.curve] : props.bars;
  const legend = props.legendOrder
    ? props.legendOrder.flatMap((key) => series.filter((item) => item.key === key))
    : [...series].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return (
    <div className={props.className}>
      <div ref={frameRef} className="h-72 w-full">
        <div style={{ width: 0, height: 0, overflow: "visible" }}>
          {size ? <CartesianSurface {...props} size={size} /> : null}
        </div>
      </div>
      <div className="pt-3"><ChartLegend items={legend} /></div>
    </div>
  );
}

function CartesianSurface(props: CartesianChartProps & { size: { width: number; height: number } }) {
  const { vertical = false, curve, size } = props;
  const data = props.data as readonly ChartDatum[];
  const [axisWidths, setAxisWidths] = React.useState({ left: INITIAL_AXIS_WIDTH, right: INITIAL_AXIS_WIDTH });
  const leftAxis = React.useRef<SVGGElement>(null);
  const rightAxis = React.useRef<SVGGElement>(null);

  const geometry: CartesianChartGeometry = React.useMemo(() => {
    const yearStarts = vertical ? null : yearStartIndexes(data);
    return cartesianGeometry({
      vertical,
      data,
      categoryLabels: data.map((datum) => String(datum.label)),
      categoryTicks: yearStarts ?? undefined,
      minTickGap: yearStarts ? 8 : props.minTickGap ?? 5,
      interval: yearStarts ? undefined : props.interval,
      bars: props.bars,
      stacked: props.stacked ?? false,
      barSize: props.barSize,
      percentValues: props.percentValues ?? false,
      formatValue: props.formatValue,
      rightAxis: curve ? { key: curve.key, percent: curve.percent, format: curve.format } : undefined,
      referenceIndexes: yearStarts?.map(({ index }) => index),
      margin: props.margin ?? { top: 8, right: 0, bottom: 10, left: 0 },
    }, size, axisWidths, measureText);
  }, [props, axisWidths]);

  React.useLayoutEffect(() => {
    const next = { left: axisWidth(leftAxis.current), right: curve ? axisWidth(rightAxis.current) : axisWidths.right };
    if (next.left !== axisWidths.left || next.right !== axisWidths.right) setAxisWidths(next);
  }, [geometry, axisWidths]);

  const { plot } = geometry;
  const { interaction, handlers } = useChartInteraction(
    data.length,
    (pointer) => {
      const position = categoryPointer(pointer, plot, vertical);
      if (position === null) return null;
      const index = activeIndexAt(position, geometry.categoryCenters);
      const center = geometry.categoryCenters[index];
      return { index, coordinate: vertical ? { x: pointer.x, y: center } : { x: center, y: pointer.y } };
    },
    (index) => ({
      index,
      coordinate: vertical
        ? { x: (plot.left + size.width) / 2, y: geometry.categoryCenters[index] }
        : { x: geometry.categoryCenters[index], y: (plot.top + size.height) / 2 },
    }),
  );

  const surface = React.useMemo(() => {
    const curvePath = curve && geometry.curve ? <path d={geometry.curve.path} fill="none" stroke={curve.color} strokeWidth={curve.strokeWidth} /> : null;
    return {
      below: (
        <>
          {geometry.gridLines.map((line) => <line key={`${line.x1},${line.y1}`} {...line} stroke="var(--core-border-interactive)" strokeDasharray="1 5" strokeLinecap="round" fill="none" />)}
          {curve?.area ? curvePath : null}
          {props.bars.map((series, index) => (
            <g key={series.key}>{geometry.bars[index].map((bar) => <path key={bar.index} d={bar.path} fill={series.color} />)}</g>
          ))}
          {geometry.referenceLines.map((x) => <line key={x} x1={x} y1={plot.top + plot.height} x2={x} y2={plot.top} stroke="var(--core-text-muted)" strokeOpacity={0.35} strokeDasharray="3 3" fill="none" />)}
          {curve?.area ? null : curvePath}
        </>
      ),
      labels: (
        <>
          <TickLabels labels={geometry.bottomLabels} />
          <TickLabels labels={geometry.leftLabels} groupRef={leftAxis} />
          <TickLabels labels={geometry.rightLabels} groupRef={rightAxis} />
        </>
      ),
    };
  }, [geometry, curve, props.bars, plot, vertical]);

  const active = interaction ? data[interaction.index] : undefined;
  const payload: ChartTooltipEntry[] = active
    ? [...props.bars, ...(curve ? [curve] : [])]
        .filter((item) => active[item.key] != null)
        .map((item) => ({ name: item.name, value: active[item.key], color: item.color, dataKey: item.key, payload: active }))
    : [];
  const center = interaction ? geometry.categoryCenters[interaction.index] : 0;
  const cursorPoints: [ChartPoint, ChartPoint] = vertical
    ? [{ x: plot.left, y: center }, { x: plot.left + plot.width, y: center }]
    : [{ x: center, y: plot.top }, { x: center, y: plot.top + plot.height }];
  const dot = interaction && curve && geometry.curve ? geometry.curve.points[interaction.index] : undefined;

  return (
    <div role="application" aria-label={props.ariaLabel} tabIndex={0} style={{ position: "relative", cursor: "default", width: size.width, height: size.height }} {...handlers}>
      <ChartTooltip interaction={interaction} payload={payload} viewBox={plot}>
        {props.tooltip({ active: interaction !== null, payload, label: interaction ? String(data[interaction.index].label) : undefined })}
      </ChartTooltip>
      <svg width={size.width} height={size.height} viewBox={`0 0 ${size.width} ${size.height}`} style={{ width: "100%", height: "100%", display: "block" }}>
        {surface.below}
        {interaction && active
          ? props.cursor
            ? props.cursor({ points: cursorPoints, datum: active })
            : <path d={linePath(cursorPoints)} stroke="#ccc" fill="none" pointerEvents="none" />
          : null}
        {dot && curve ? <circle cx={dot.x} cy={dot.y} r={4} fill={curve.color} stroke="#fff" strokeWidth={2} /> : null}
        {surface.labels}
      </svg>
    </div>
  );
}

export interface DonutChartProps {
  ariaLabel: string;
  className?: string;
  rows: ReadonlyArray<ChartSeries & { value: number; datum: object }>;
  tooltip: (props: ChartTooltipProps) => React.ReactNode;
}

const DONUT_MARGIN = 5;

export function DonutChart({ ariaLabel, className, rows, tooltip }: DonutChartProps) {
  const frameRef = React.useRef<HTMLDivElement>(null);
  const size = useElementSize(frameRef);
  return (
    <div ref={frameRef} className={className}>
      <div style={{ width: 0, height: 0, overflow: "visible" }}>
        {size ? <DonutSurface ariaLabel={ariaLabel} rows={rows} tooltip={tooltip} size={size} /> : null}
      </div>
    </div>
  );
}

function DonutSurface({ ariaLabel, rows, tooltip, size }: Pick<DonutChartProps, "ariaLabel" | "rows" | "tooltip"> & { size: { width: number; height: number } }) {
  const box = React.useMemo(() => ({ left: DONUT_MARGIN, top: DONUT_MARGIN, width: size.width - 2 * DONUT_MARGIN, height: size.height - 2 * DONUT_MARGIN }), [size]);
  const sectors = React.useMemo(() => pieSectors(rows.map((row) => row.value), box), [rows, box]);
  const [hovered, setHovered] = React.useState<number | null>(null);
  const { interaction: keyboardInteraction, handlers } = useChartInteraction(rows.length, () => null, (index) => ({ index, coordinate: sectors[index].tooltip }));
  const interaction = hovered !== null && sectors[hovered] ? { index: hovered, coordinate: sectors[hovered].tooltip } : keyboardInteraction;
  const row = interaction ? rows[interaction.index] : undefined;
  const payload: ChartTooltipEntry[] = row ? [{ name: row.name, value: row.value, color: row.color, dataKey: "count", payload: row.datum as ChartDatum }] : [];

  const touchSector = (event: React.TouchEvent<HTMLElement>) => {
    const touch = event.touches[0];
    const index = touch ? document.elementFromPoint(touch.clientX, touch.clientY)?.getAttribute("data-sector") : null;
    if (index != null) setHovered(Number(index));
  };

  return (
    <div
      role="application"
      aria-label={ariaLabel}
      tabIndex={0}
      style={{ position: "relative", cursor: "default", width: size.width, height: size.height }}
      onFocus={handlers.onFocus}
      onBlur={handlers.onBlur}
      onKeyDown={handlers.onKeyDown}
      onTouchMove={touchSector}
    >
      <ChartTooltip interaction={interaction} payload={payload} viewBox={box}>
        {tooltip({ active: interaction !== null, payload })}
      </ChartTooltip>
      <svg width={size.width} height={size.height} viewBox={`0 0 ${size.width} ${size.height}`} style={{ width: "100%", height: "100%", display: "block" }}>
        {sectors.map((sector, index) => sector.path ? (
          <path
            key={rows[index].key}
            d={sector.path}
            data-sector={index}
            fill={rows[index].color}
            stroke="var(--core-surface)"
            strokeWidth={2}
            onMouseEnter={() => setHovered(index)}
            onMouseLeave={() => setHovered(null)}
          />
        ) : null)}
      </svg>
    </div>
  );
}
