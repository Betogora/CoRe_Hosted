import React from "react";
import {
  BarChart3,
  Flame,
} from "lucide-react";
import { getLearningDayKey } from "#core/learningDay.ts";
import {
  type StatisticsDataset,
  type StatisticsDeckSelection,
  type StatisticsPeriod,
  type StatisticsProjection,
} from "#core/statisticsModel.ts";
import type { StudyHeatmapDay } from "#core/studyHeatmapModel.ts";
import type { MaturityBand } from "#core/coreTypes.ts";
import { isSameContent } from "#core/sameContent.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { CoreSegmentedControl, EmptyState, PageHeader, SoftPanel, StatTile } from "../ui/coreUi.tsx";
import { CoreTabPanel, CoreTabs, type CoreTab } from "../ui/CoreTabs.tsx";
import { MetricRow } from "../ui/MetricRow.tsx";
import { StatusMessage } from "../ui/feedbackUi.tsx";
import { DeckMultiSelect } from "../ui/selectUi.tsx";
import { StudyHeatmap } from "../ui/StudyHeatmap.tsx";
import { CartesianChart, DonutChart, type CartesianChartProps, type ChartTooltipEntry, type ChartTooltipProps } from "./statisticsCharts.tsx";

export interface StatisticsScreenProps {
  decks: StatisticsDataset["decks"];
  queryStatistics: (selection: { period: StatisticsPeriod; deckIds: StatisticsDeckSelection }) => Promise<StatisticsProjection>;
  timeZone: string;
  dayStartHour?: number;
  onNavigate: (viewId: "neue-karten" | "kartenstapel", options?: { focusedDeckId: string; deckContent: boolean }) => unknown;
}

export interface StatisticsScreenContentProps extends Omit<StatisticsScreenProps, "queryStatistics" | "decks"> {
  dataset: StatisticsDataset;
  selection?: { period: StatisticsPeriod; deckIds: StatisticsDeckSelection };
  loading?: boolean;
  error?: boolean;
  onRetry?: () => void;
  onSelectionChange?: (selection: { period: StatisticsPeriod; deckIds: StatisticsDeckSelection }) => unknown;
}

const PERIOD_OPTIONS: Array<{ value: StatisticsPeriod; label: string }> = [
  { value: "30d", label: "30 Tage" },
  { value: "90d", label: "90 Tage" },
  { value: "365d", label: "1 Jahr" },
  { value: "all", label: "Gesamt" },
];
type StatisticsTab = "activity" | "planning" | "memory" | "responses" | "comparison";
const STATISTICS_TABS: ReadonlyArray<CoreTab<StatisticsTab>> = [
  { value: "activity", label: "Lernaktivität" },
  { value: "planning", label: "Planung & Kartenbestand" },
  { value: "memory", label: "FSRS-Gedächtnismodell" },
  { value: "responses", label: "Antwortverhalten" },
];
const STATISTICS_TABS_WITH_COMPARISON: ReadonlyArray<CoreTab<StatisticsTab>> = [...STATISTICS_TABS, { value: "comparison", label: "Stapelvergleich" }];
const CATEGORY_COLORS = {
  learning: "var(--core-learning-status-in-progress)",
  relearning: "var(--core-accent-deep)",
  young: "var(--core-info)",
  mature: "var(--core-learning-status-learned)",
};
const RATING_BUTTONS = [["again", "Nochmal"], ["hard", "Schwer"], ["good", "Gut"], ["easy", "Leicht"]] as const;
const STATUS_COLORS: Record<MaturityBand, string> = {
  new: "var(--core-learning-status-new)",
  learning: CATEGORY_COLORS.learning,
  young: CATEGORY_COLORS.young,
  mature: CATEGORY_COLORS.mature,
};
const SERIES_PRIMARY = "var(--core-action-primary)";
const SERIES_ACCENT = "var(--core-accent)";
const SERIES_NEUTRAL = "var(--core-text-secondary)";
const NUMBER_FORMATTERS = [
  new Intl.NumberFormat("de-DE", { maximumFractionDigits: 0 }),
  new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }),
];

function formatNumber(value: number, maximumFractionDigits = 0) {
  return NUMBER_FORMATTERS[maximumFractionDigits === 0 ? 0 : 1].format(value);
}

function formatPercent(value: number) {
  return `${formatNumber(value, 1)} %`;
}

function formatAxisValue(value: number, unit?: string) {
  return unit ? `${formatNumber(value, 1)} ${unit}` : formatNumber(value, 1);
}

function durationUnit(maxMilliseconds: number) {
  if (maxMilliseconds < 120_000) return { divisor: 1_000, label: "Sek." };
  if (maxMilliseconds < 7_200_000) return { divisor: 60_000, label: "Min." };
  return { divisor: 3_600_000, label: "Std." };
}

function formatDuration(milliseconds: number) {
  if (milliseconds <= 0) return "0 Min.";
  const minutes = milliseconds / 60_000;
  if (minutes < 1) return `${Math.round(milliseconds / 1_000)} Sek.`;
  if (minutes < 60) return `${formatNumber(minutes, 1)} Min.`;
  return `${formatNumber(minutes / 60, 1)} Std.`;
}

// Estimated width in em at the number's font size, so CSS can shrink long values to their tile: digit 0.58, separator 0.3, unit at about half size.
function posterValueWidth(value: string, unit: string) {
  let width = 0;
  for (const char of value) width += /\d/.test(char) ? 0.58 : 0.3;
  if (unit) width += 0.16 + unit.length * 0.34;
  return Math.max(width, 0.6).toFixed(2);
}

function StatisticsOverview({ values, streak }: { values: ReadonlyArray<readonly [label: string, text: string]>; streak: number }) {
  const leadDigits = values[0][1].replace(/\D/g, "").length;
  return (
    <div className="core-statistics-overview">
      <dl style={{ "--statistics-lead": `minmax(0, ${Math.min(2.9, 1.5 + 0.2 * leadDigits)}fr)` } as React.CSSProperties}>
        {values.map(([label, text], index) => {
          const [value, unit = ""] = text.split(" ");
          const tone = index === 0 ? "lead" : index === values.length - 1 ? "streak" : "soft";
          return (
            <div key={label} className="core-statistics-poster" data-tone={tone}>
              <dt className="core-statistics-poster-label">{label}</dt>
              <dd style={{ "--poster-value-width": posterValueWidth(value, unit) } as React.CSSProperties}><b>{value}</b>{unit ? <small>{" "}{unit}</small> : null}</dd>
              {tone === "streak" ? <Flame className="core-statistics-poster-flame" fill={streak > 0 ? "currentColor" : "none"} data-off={streak > 0 ? undefined : ""} aria-hidden="true" /> : null}
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function formatDate(value: string | null, timeZone: string, dayStartHour = 0) {
  if (!value) return "–";
  const dayKey = getLearningDayKey(value, { timeZone, dayStartHour });
  if (!dayKey) return "–";
  return new Intl.DateTimeFormat("de-DE", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(`${dayKey}T12:00:00.000Z`));
}

function formatHeatmapDate(key: string) {
  const [year, month, day] = key.split("-");
  return `${day}.${month}.${year}`;
}

function statisticsHeatmapDayLabel(day: StudyHeatmapDay) {
  const date = formatHeatmapDate(day.key);
  if (day.isOutsideRange) return `${date}: außerhalb des gewählten Zeitraums`;
  if (day.count === 0) return `${date}: keine Wiederholungen`;
  if (day.count === 1) return `${date}: 1 Wiederholung`;
  return `${date}: ${formatNumber(day.count)} Wiederholungen`;
}

function StatisticsTooltip({
  active,
  payload,
  label,
  valueFormatter = (value, entry) => entry.dataKey.toLocaleLowerCase("de-DE").includes("percent") ? formatPercent(value) : formatNumber(value, 1),
}: ChartTooltipProps & {
  valueFormatter?: (value: number, entry: Pick<ChartTooltipEntry, "dataKey" | "payload">) => string;
}) {
  if (!active || !payload.length) return null;
  const datum = payload[0].payload;
  const heading = String(datum.rangeLabel ?? datum.label ?? label ?? "Details");
  return (
    <div role="tooltip" className="core-overlay min-w-52 rounded-control px-3 py-2.5">
      <p className="core-caption font-semibold text-core-text">{heading}</p>
      <div className="mt-2 grid gap-1.5">
        {typeof datum.total === "number" ? (
          <div className="flex items-center justify-between gap-4 border-b border-core-border pb-1.5 core-caption">
            <span className="font-semibold text-core-secondary">Gesamt</span>
            <span className="font-semibold text-core-text">{valueFormatter(datum.total, { dataKey: "total", payload: datum })}</span>
          </div>
        ) : null}
        {payload.filter((entry) => entry.value != null).map((entry) => (
          <div key={`${entry.dataKey}-${entry.name}`} className="flex items-center justify-between gap-4 core-caption">
            <span className="flex items-center gap-2 text-core-secondary">
              <span className="size-2 rounded-round" style={{ backgroundColor: entry.color }} aria-hidden="true" />
              {entry.name}
            </span>
            <span className="font-semibold tabular-nums text-core-text">{valueFormatter(Number(entry.value), entry)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ChartPanel({
  title,
  titleId,
  children,
  className = "",
}: {
  title: string;
  titleId?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <SoftPanel className={`p-5 sm:p-6 ${className}`}>
      <h3 id={titleId} tabIndex={titleId ? -1 : undefined} className={`core-heading-3 text-core-text ${titleId ? "rounded-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-core-focus focus-visible:ring-offset-4" : ""}`.trim()}>{title}</h3>
      <div className="mt-5 min-w-0">{children}</div>
    </SoftPanel>
  );
}

function StatisticsSectionHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return <h3 id={id} tabIndex={-1} className="sr-only">{children}</h3>;
}

function NoChartData({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-56 place-items-center rounded-control border border-dashed border-core-border-strong p-6 text-center core-body text-core-muted">
      <p className="max-w-md">{children}</p>
    </div>
  );
}


type CartesianStatisticsChartProps = Pick<CartesianChartProps, "data" | "ariaLabel" | "className" | "minTickGap" | "interval" | "bars" | "stacked" | "curve" | "tooltip"> & { unit?: string };

function CartesianStatisticsChart({ unit, ...props }: CartesianStatisticsChartProps) {
  return <CartesianChart {...props} formatValue={(value) => formatAxisValue(value, unit)} />;
}

function rightAxisCurve(key: string, name: string, color: string, strokeWidth: number, axis: { area?: boolean; percent?: boolean; unit?: string }): NonNullable<CartesianChartProps["curve"]> {
  const percent = axis.percent ?? false;
  return { key, name, color, strokeWidth, area: axis.area, percent, format: (value) => formatAxisValue(value, percent ? "%" : axis.unit) };
}

const TOP_RADIUS = [3, 3, 0, 0] as const;

type CategoryKey = keyof typeof CATEGORY_COLORS;
const CATEGORY_KEYS = Object.keys(CATEGORY_COLORS) as CategoryKey[];

function stackedCategoryBars(data: Array<Record<CategoryKey, number>>, names: Record<CategoryKey, string>): CartesianChartProps["bars"] {
  const topKeys = data.map((point) => [...CATEGORY_KEYS].reverse().find((key) => point[key] > 0));
  return CATEGORY_KEYS.map((key) => ({ key, name: names[key], color: CATEGORY_COLORS[key], radius: (index) => (topKeys[index] === key ? TOP_RADIUS : 0) }));
}

function ActivityChart({ points, duration = false }: { points: StatisticsProjection["activity"]; duration?: boolean }) {
  if (!points.some((point) => duration ? point.durationMs > 0 : point.total > 0)) {
    return <NoChartData>{duration ? "Für diesen Zeitraum wurden noch keine Antwortzeiten gemessen." : "Im gewählten Zeitraum wurden keine Wiederholungen erfasst."}</NoChartData>;
  }
  const barUnit = durationUnit(Math.max(...points.map((point) => point.durationMs)));
  const cumulativeUnit = durationUnit(points.reduce((sum, point) => sum + point.durationMs, 0));
  let cumulativeMs = 0;
  const data = duration
    ? points.map((point) => ({
        ...point,
        learning: point.durationLearningMs / barUnit.divisor,
        relearning: point.durationRelearningMs / barUnit.divisor,
        young: point.durationYoungMs / barUnit.divisor,
        mature: point.durationMatureMs / barUnit.divisor,
        total: point.durationMs / barUnit.divisor,
        cumulative: (cumulativeMs += point.durationMs) / cumulativeUnit.divisor,
      }))
    : points;
  return (
    <CartesianStatisticsChart
      data={data}
      ariaLabel={duration ? "Diagramm zur Lernzeit" : "Diagramm zu Wiederholungen"}
      minTickGap={28}
      unit={duration ? barUnit.label : undefined}
      bars={stackedCategoryBars(data, { learning: "Lernen", relearning: "Wiederlernen", young: "Intervall unter 21 Tagen", mature: "Intervall ab 21 Tagen" })}
      stacked
      curve={rightAxisCurve("cumulative", "Kumuliert", SERIES_NEUTRAL, 1.5, { area: true, unit: duration ? cumulativeUnit.label : undefined })}
      tooltip={(props) => <StatisticsTooltip {...props} valueFormatter={(value, entry) => duration ? `${formatNumber(value, 1)} ${entry.dataKey === "cumulative" ? cumulativeUnit.label : barUnit.label}` : formatNumber(value)} />}
    />
  );
}

function AddedCardsChart({ points }: { points: StatisticsProjection["addedCards"] }) {
  if (!points.some((point) => point.count > 0)) return <NoChartData>Im gewählten Zeitraum wurden keine Karten hinzugefügt.</NoChartData>;
  return (
    <CartesianStatisticsChart
      data={points}
      ariaLabel="Diagramm zu hinzugefügten Karten"
      minTickGap={28}
      bars={[{ key: "count", name: "Neu hinzugefügt", color: SERIES_PRIMARY, radius: () => TOP_RADIUS }]}
      curve={rightAxisCurve("cumulative", "Bestand", SERIES_ACCENT, 2, {})}
      tooltip={(props) => <StatisticsTooltip {...props} />}
    />
  );
}

function PlanningChart({ planning }: { planning: StatisticsProjection["planning"] }) {
  if (!planning.points.some((point) => point.total > 0)) return <NoChartData>Für den gewählten Horizont sind keine Wiederholungen eingeplant.</NoChartData>;
  return (
    <>
      <MetricRow
        items={[
          { label: "Überfällig", value: formatNumber(planning.overdue, 1) },
          { label: "Morgen fällig", value: formatNumber(planning.dueTomorrow, 1) },
          { label: "Im Horizont", value: formatNumber(planning.dueInHorizon, 1) },
          { label: "Arbeitspensum/Tag", value: formatNumber(planning.dailyWorkload, 1) },
        ]}
      />
      <CartesianStatisticsChart
        data={planning.points}
        ariaLabel="Diagramm zu geplanten Wiederholungen"
        className="mt-6"
        minTickGap={28}
        bars={stackedCategoryBars(planning.points, { learning: "Lernen", relearning: "Wiederlernen/Rückstand", young: "Intervall unter 21 Tagen", mature: "Intervall ab 21 Tagen" })}
        stacked
        curve={rightAxisCurve("cumulative", "Kumuliert", SERIES_NEUTRAL, 1.5, { area: true })}
        tooltip={(props) => <StatisticsTooltip {...props} />}
      />
    </>
  );
}

function StatusChart({ status }: { status: StatisticsProjection["status"] }) {
  if (status.activeVariants === 0) return <NoChartData>Die ausgewählten Stapel enthalten keine aktiven, planbaren Karten.</NoChartData>;
  return (
    <div className="grid items-center gap-4 lg:grid-cols-[minmax(220px,0.8fr)_1fr]">
      <DonutChart
        className="h-64"
        ariaLabel="Diagramm zum aktuellen Kartenstatus"
        rows={status.rows.map((row) => ({ key: row.key, name: row.label, value: row.count, color: STATUS_COLORS[row.key], datum: row }))}
        tooltip={(props) => <StatisticsTooltip {...props} valueFormatter={(value) => `${formatNumber(value)} Karten`} />}
      />
      <div className="grid">
        {status.rows.map((row) => (
          <div key={row.key} className="flex min-h-10 items-center justify-between gap-4 border-b border-core-border px-1 core-body">
            <span className="flex items-center gap-2 text-core-secondary"><span className="size-2.5 rounded-round" style={{ backgroundColor: STATUS_COLORS[row.key] }} />{row.label}</span>
            <strong className="tabular-nums text-core-text">{formatNumber(row.count)} ({formatPercent(row.percent)})</strong>
          </div>
        ))}
        <p className="core-caption mt-3 text-core-muted">
          {formatNumber(status.cards)} Karten, {formatNumber(status.suspendedCards)} ausgesetzt, {formatNumber(status.deletedCards)} gelöscht
        </p>
      </div>
    </div>
  );
}

function DistributionChart({
  points,
  countLabel,
}: {
  points: StatisticsProjection["intervals"]["points"];
  countLabel: string;
  }) {
  if (!points.some((point) => point.count > 0)) return <NoChartData>Für diese Verteilung liegen noch keine geeigneten Werte vor.</NoChartData>;
  return (
    <CartesianStatisticsChart
      data={points}
      ariaLabel={`Diagramm zur Verteilung: ${countLabel}`}
      minTickGap={24}
      bars={[{ key: "count", name: countLabel, color: SERIES_PRIMARY, radius: () => TOP_RADIUS }]}
      curve={rightAxisCurve("cumulativePercent", "Kumuliert", SERIES_ACCENT, 2, { percent: true })}
      tooltip={(props) => <StatisticsTooltip {...props} valueFormatter={(value, entry) => entry.dataKey === "cumulativePercent" ? formatPercent(value) : `${formatNumber(value)} ${countLabel}`} />}
    />
  );
}

function HourlyChart({ points }: { points: StatisticsProjection["hourly"] }) {
  if (!points.some((point) => point.reviews > 0)) return <NoChartData>Im gewählten Zeitraum liegen keine Wiederholungen vor.</NoChartData>;
  return (
    <CartesianStatisticsChart
      data={points}
      ariaLabel="Diagramm zu Wiederholungen nach Uhrzeit"
      interval={2}
      bars={[{ key: "reviews", name: "Wiederholungen", color: SERIES_PRIMARY, radius: () => TOP_RADIUS }]}
      curve={rightAxisCurve("successPercent", "Erfolgsquote", SERIES_ACCENT, 2, { percent: true })}
      tooltip={(props) => <StatisticsTooltip {...props} valueFormatter={(value, entry) => entry.dataKey === "successPercent" ? formatPercent(value) : `${formatNumber(value)} Reviews`} />}
    />
  );
}

const RATING_COLORS = {
  again: "var(--core-rating-again-border)",
  hard: "var(--core-rating-hard-border)",
  good: "var(--core-rating-good-border)",
  easy: "var(--core-rating-easy-border)",
};
const RATING_BAR_SIZE = 22;
const RATING_CATEGORY_LABELS: Record<CategoryKey, string> = { learning: "Lernen", relearning: "Wiederlernen", young: "< 21 Tage", mature: "≥ 21 Tage" };

function RatingBarOutline({ points: [start, end], datum }: { points: [{ x: number; y: number }, { x: number; y: number }]; datum: Record<string, unknown> }) {
  if (!datum.total) return null;
  return <rect x={start.x - 3} y={start.y - RATING_BAR_SIZE / 2 - 3} width={end.x - start.x + 6} height={RATING_BAR_SIZE + 6} rx={6} fill="none" stroke="var(--core-text-muted)" strokeWidth={1.5} pointerEvents="none" />;
}

function RatingChart({ points }: { points: StatisticsProjection["ratings"] }) {
  if (!points.some((point) => point.total > 0)) return <NoChartData>Im gewählten Zeitraum wurden keine Antwortknöpfe verwendet.</NoChartData>;
  const rows = points.map((point) => ({
    label: RATING_CATEGORY_LABELS[point.category],
    rangeLabel: point.label,
    total: point.total,
    counts: point,
    ...Object.fromEntries(RATING_BUTTONS.map(([rating]) => [rating, point.total ? (point[rating] / point.total) * 100 : 0])),
  }));
  const pressed = points.map((point) => RATING_BUTTONS.filter(([rating]) => point[rating] > 0).map(([rating]) => rating));
  return (
    <CartesianChart
      ariaLabel="Diagramm zu verwendeten Antwortknöpfen"
      data={rows}
      vertical
      margin={{ top: 8, right: 16, bottom: 10, left: 0 }}
      percentValues
      formatValue={(value) => formatAxisValue(value, "%")}
      bars={RATING_BUTTONS.map(([rating, label]) => ({
        key: rating,
        name: label,
        color: RATING_COLORS[rating],
        radius: (index) => {
          const visible = pressed[index] ?? [];
          const first = visible[0] === rating ? 3 : 0;
          const last = visible.at(-1) === rating ? 3 : 0;
          return [first, last, last, first];
        },
      }))}
      stacked
      barSize={RATING_BAR_SIZE}
      legendOrder={RATING_BUTTONS.map(([rating]) => rating)}
      cursor={RatingBarOutline}
      tooltip={(props) => <StatisticsTooltip {...props} valueFormatter={(value, entry) => entry.dataKey === "total" ? `${formatNumber(value)} Antworten` : `${formatPercent(value)} (${formatNumber((entry.payload.counts as Record<string, number>)[entry.dataKey])})`} />}
    />
  );
}

function RetentionTable({ rows }: { rows: StatisticsProjection["retention"] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[38rem] border-collapse text-left core-body tabular-nums">
        <thead><tr className="core-caption text-core-muted"><th className="px-3 py-2.5 font-semibold">Zeitraum</th><th className="px-3 py-2.5 font-semibold">Intervall unter 21 Tagen</th><th className="px-3 py-2.5 font-semibold">Intervall ab 21 Tagen</th><th className="px-3 py-2.5 font-semibold">Gesamt</th><th className="px-3 py-2.5 text-right font-semibold">Stichprobe</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key} className="border-t border-core-border transition-colors hover:bg-core-subtle"><th className="p-3 font-semibold text-core-text">{row.label}</th><td className="p-3 text-core-secondary">{formatPercent(row.young.percent)}</td><td className="p-3 text-core-secondary">{formatPercent(row.mature.percent)}</td><td className="p-3 font-semibold text-core-text">{formatPercent(row.total.percent)}</td><td className="p-3 text-right text-core-muted">{formatNumber(row.total.total)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

// The screen renders again with every workspace revision; the charts only when their data or selection changes.
export const StatisticsScreenContent = React.memo(function StatisticsScreenContent({ dataset: { decks, projection: statistics }, selection, loading = false, error = false, onRetry, onSelectionChange, onNavigate, timeZone, dayStartHour = 0 }: StatisticsScreenContentProps) {
  const periodRef = React.useRef<HTMLDivElement>(null);
  const { period, deckIds: deckSelection } = selection ?? statistics.selection;
  const showDeckComparison = statistics.selection.deckIds === "all" || statistics.scopeDeckIds.length > 1;
  const [tab, setTab] = React.useState<StatisticsTab>("activity");
  const activeTab = tab === "comparison" && !showDeckComparison ? "activity" : tab;

  function changePeriod(value: StatisticsPeriod) {
    onSelectionChange?.({ period: value, deckIds: deckSelection });
  }
  function changeDecks(value: StatisticsDeckSelection) {
    onSelectionChange?.({ period, deckIds: value });
  }

  if (decks.length === 0) {
    return (
      <div className="space-y-8">
        <PageHeader title="Statistik" />
        <EmptyState icon={BarChart3} title="Noch keine Statistik verfügbar" body="Erstelle oder importiere zuerst einen Stapel. Sobald Karten vorhanden sind, zeigt CoRe Planung, FSRS-Zustand und Lernverlauf." action={<ActionButton variant="primary" onClick={() => onNavigate("neue-karten")}>Stapel erstellen</ActionButton>} />
      </div>
    );
  }

  return (
    <div className="min-w-0 max-w-full space-y-8">
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <PageHeader title="Statistik" />
          <p className="core-body text-core-muted">{statistics.dateRangeLabel}</p>
        </div>

        <div className="core-statistics-filters">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div ref={periodRef} className="min-w-0 max-w-full shrink-0">
              <CoreSegmentedControl
                ariaLabel="Statistikzeitraum"
                options={PERIOD_OPTIONS}
                value={period}
                onValueChange={changePeriod}
                className="max-w-full"
              />
            </div>
            <div className="min-w-0 max-w-full flex-1 basis-52 sm:max-w-72">
              <DeckMultiSelect decks={decks} value={deckSelection} onValueChange={changeDecks} />
            </div>
          </div>
          <div className="core-statistics-load-track" role={loading ? "progressbar" : undefined} aria-label={loading ? "Statistik wird aktualisiert" : undefined}>
            {loading ? <span aria-hidden="true" /> : null}
          </div>
          <p role="status" aria-live="polite" className="sr-only">{loading ? "Statistik wird aktualisiert." : ""}</p>
        </div>
      </div>

      {error ? <StatusMessage tone="error" announce="assertive" className="rounded-control p-4">
        <p className="core-body">Die Statistik konnte nicht aktualisiert werden. Die angezeigten Daten entsprechen der letzten erfolgreichen Auswahl.</p>
        <ActionButton variant="secondary" className="mt-3" onClick={() => {
          periodRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
          onRetry?.();
        }}>Erneut versuchen</ActionButton>
      </StatusMessage> : null}

      <div className={loading || error ? "opacity-60" : undefined} aria-busy={loading || undefined}>
      <div className="grid min-w-0 gap-6">
      <section className="min-w-0 pb-2" aria-labelledby="statistics-overview-title">
        <StatisticsSectionHeading id="statistics-overview-title">Überblick</StatisticsSectionHeading>
        <StatisticsOverview
          streak={statistics.summary.currentStreak}
          values={[
            ["Reviews", formatNumber(statistics.summary.reviewCount)],
            ["Erfolgsrate", formatPercent(statistics.summary.successPercent)],
            ["Wahre Quote", statistics.summary.trueRetentionSample > 0 ? formatPercent(statistics.summary.trueRetentionPercent) : "–"],
            ["Gemessene Lernzeit", formatDuration(statistics.summary.totalDurationMs)],
            ["Zeit pro Antwort", statistics.summary.timedCount > 0 ? formatDuration(statistics.summary.averageResponseMs) : "–"],
            ["Aktive Lerntage", formatNumber(statistics.summary.activeDays)],
            ["Aktuelle Serie", `${formatNumber(statistics.summary.currentStreak)} ${statistics.summary.currentStreak === 1 ? "Tag" : "Tage"}`],
          ]}
        />
      </section>

      <CoreTabs ariaLabel="Bereiche der Statistik" tabs={showDeckComparison ? STATISTICS_TABS_WITH_COMPARISON : STATISTICS_TABS} value={activeTab} onValueChange={setTab} panelId="statistics-area" />
      <CoreTabPanel panelId="statistics-area" value={activeTab} className="min-w-0">
      {activeTab === "activity" ? <section className="grid min-w-0 gap-4 xl:grid-cols-2" aria-labelledby="statistics-activity-title">
        <StatisticsSectionHeading id="statistics-activity-title">Lernaktivität</StatisticsSectionHeading>
        <ChartPanel title="Wiederholungen" className="xl:col-span-2"><ActivityChart points={statistics.activity} /></ChartPanel>
        <ChartPanel title="Lernzeit"><ActivityChart points={statistics.activity} duration /></ChartPanel>
        <ChartPanel title="Hinzugefügte Karten"><AddedCardsChart points={statistics.addedCards} /></ChartPanel>
        <StudyHeatmap heatmap={statistics.studyHeatmap} formatDayLabel={statisticsHeatmapDayLabel} className="xl:col-span-2" />
      </section> : null}

      {activeTab === "planning" ? <section className="grid min-w-0 gap-4 xl:grid-cols-2" aria-labelledby="statistics-planning-title">
        <StatisticsSectionHeading id="statistics-planning-title">Planung & Kartenbestand</StatisticsSectionHeading>
        <ChartPanel title="Zeitplanung" className="xl:col-span-2"><PlanningChart planning={statistics.planning} /></ChartPanel>
        <ChartPanel title="Status"><StatusChart status={statistics.status} /></ChartPanel>
        <ChartPanel title="Wiederholungsintervalle">
          <DistributionChart points={statistics.intervals.points} countLabel="Karten" />
          <div className="mt-4 grid grid-cols-3 gap-3 border-t border-core-border pt-4 text-center core-caption text-core-muted"><span>Mittelwert<br /><strong className="core-heading-3 tabular-nums text-core-text">{formatNumber(statistics.intervals.averageDays, 1)} Tage</strong></span><span>Median<br /><strong className="core-heading-3 tabular-nums text-core-text">{formatNumber(statistics.intervals.medianDays)} Tage</strong></span><span>95. Perzentil<br /><strong className="core-heading-3 tabular-nums text-core-text">{formatNumber(statistics.intervals.percentile95Days)} Tage</strong></span></div>
        </ChartPanel>
      </section> : null}

      {activeTab === "memory" ? <section className="grid min-w-0 gap-4 xl:grid-cols-3" aria-labelledby="statistics-memory-model-title">
        <StatisticsSectionHeading id="statistics-memory-model-title">FSRS-Gedächtnismodell</StatisticsSectionHeading>
        <ChartPanel title="FSRS-Schwierigkeit"><DistributionChart points={statistics.fsrs.difficulty} countLabel="Karten" /></ChartPanel>
        <ChartPanel title="FSRS-Stabilität"><DistributionChart points={statistics.fsrs.stability} countLabel="Karten" /></ChartPanel>
        <ChartPanel title="Abrufwahrscheinlichkeit"><DistributionChart points={statistics.fsrs.retrievability} countLabel="Karten" /></ChartPanel>
      </section> : null}

      {activeTab === "responses" ? <section className="grid min-w-0 gap-4 xl:grid-cols-2" aria-labelledby="statistics-response-behavior-title">
        <StatisticsSectionHeading id="statistics-response-behavior-title">Antwortverhalten</StatisticsSectionHeading>
        <ChartPanel title="Nach Uhrzeit"><HourlyChart points={statistics.hourly} /></ChartPanel>
        <ChartPanel title="Antwortknöpfe"><RatingChart points={statistics.ratings} /></ChartPanel>
        <ChartPanel title="Wahre Erinnerungsquote" className="xl:col-span-2"><RetentionTable rows={statistics.retention} /></ChartPanel>
      </section> : null}

      {activeTab === "comparison" ? <section className="min-w-0" aria-labelledby="statistics-deck-comparison-title">
        <ChartPanel title="Stapelvergleich" titleId="statistics-deck-comparison-title" className="core-deck-comparison-container">
          <table className="core-deck-comparison w-full border-collapse text-left core-body">
            <thead><tr><th scope="col">Stapel</th><th scope="col">Reviews</th><th scope="col">Erfolg</th><th scope="col">Nochmal</th><th scope="col">Erinnerung</th><th scope="col">Ø Intervall</th><th scope="col">Nächste Fälligkeit</th></tr></thead>
            <tbody>{statistics.deckRows.map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  <button type="button" className="min-h-control w-full text-left font-semibold text-core-text [overflow-wrap:anywhere] hover:text-core-action" aria-label={`Stapelinhalte öffnen: ${row.name}`} onClick={() => onNavigate("kartenstapel", { focusedDeckId: row.id, deckContent: true })}>{row.name}</button>
                </th>
                <td><StatTile label="Reviews" value={formatNumber(row.reviewCount)} /></td>
                <td><StatTile label="Erfolg" value={formatPercent(row.successPercent)} /></td>
                <td><StatTile label="Nochmal" value={formatPercent(row.againPercent)} /></td>
                <td><StatTile label="Erinnerung" value={formatPercent(row.trueRetentionPercent)} /></td>
                <td><StatTile label="Ø Intervall" value={`${formatNumber(row.averageIntervalDays, 1)} T.`} /></td>
                <td><StatTile label="Nächste Fälligkeit" value={formatDate(row.nextDueAt, timeZone, dayStartHour)} /></td>
              </tr>
            ))}</tbody>
          </table>
        </ChartPanel>
      </section> : null}
      </CoreTabPanel>
      </div>
      </div>
    </div>
  );
});

type StatisticsLoadState =
  | { status: "loading" | "error"; dataset: StatisticsDataset | null }
  | { status: "ready"; dataset: StatisticsDataset };

export function StatisticsScreen({ decks, queryStatistics, timeZone, dayStartHour = 0, ...contentProps }: StatisticsScreenProps) {
  const [attempt, setAttempt] = React.useState(0);
  const retry = React.useCallback(() => setAttempt((value) => value + 1), []);
  const [loadState, setLoadState] = React.useState<StatisticsLoadState>({ status: "loading", dataset: null });
  const [selection, setSelection] = React.useState<{ period: StatisticsPeriod; deckIds: StatisticsDeckSelection }>({ period: "365d", deckIds: "all" });

  const shown = React.useRef<{ selection: typeof selection; attempt: number } | null>(null);

  React.useEffect(() => {
    let active = true;
    // A new workspace revision refreshes in the background; only a changed selection or a retry shows the loading state.
    if (shown.current?.selection !== selection || shown.current.attempt !== attempt) setLoadState((current) => ({ ...current, status: "loading" }));
    void Promise.resolve()
      .then(() => queryStatistics(selection))
      .then((projection) => {
        if (!active) return;
        shown.current = { selection, attempt };
        setLoadState((current) => current.status === "ready" && current.dataset.decks === decks && isSameContent(current.dataset.projection, projection)
          ? current
          : { status: "ready", dataset: { decks, projection } });
      })
      .catch(() => {
        if (active) setLoadState((current) => ({ ...current, status: "error" }));
      });
    return () => { active = false; };
  }, [attempt, decks, queryStatistics, selection]);

  if (loadState.dataset) {
    return <StatisticsScreenContent {...contentProps} timeZone={timeZone} dayStartHour={dayStartHour} dataset={loadState.dataset} selection={selection} loading={loadState.status === "loading"} error={loadState.status === "error"} onRetry={retry} onSelectionChange={setSelection} />;
  }
  if (loadState.status === "error") {
    return (
      <div className="space-y-8">
        <PageHeader title="Statistik" />
        <EmptyState
          icon={BarChart3}
          title="Statistik konnte nicht geladen werden"
          body="Die lokalen Statistikdaten sind derzeit nicht verfügbar. Versuche es erneut."
          action={<ActionButton variant="primary" onClick={() => setAttempt((value) => value + 1)}>Erneut versuchen</ActionButton>}
        />
      </div>
    );
  }
  return (
    <div className="space-y-5" aria-busy="true">
      <PageHeader title="Statistik" />
      <div className="core-statistics-load-track" role="progressbar" aria-label="Statistik wird geladen"><span aria-hidden="true" /></div>
    </div>
  );
}
