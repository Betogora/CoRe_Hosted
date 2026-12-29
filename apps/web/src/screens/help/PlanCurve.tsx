import type { Outcome } from "./exampleSchedule.ts";
import { daySpan, spanWords } from "./exampleSchedule.ts";
import { useWidth } from "./useWidth.ts";

const NBSP = "\u00a0";
const TOP = 28;
const BOTTOM = 148;

/** The chance to remember after one answer: the planned day, and how much of it is left when the durability runs out. */
export function PlanCurve({ outcome }: { outcome: Outcome }) {
  const { ref, width } = useWidth(660);
  const { dueDays, durabilityDays, recallAt } = outcome;
  const longest = durabilityDays * 1.25;
  const floor = recallAt(longest);
  const x = (day: number) => 2 + (day / longest) * (width - 4);
  const y = (percent: number) => TOP + ((100 - percent) / (100 - floor)) * (BOTTOM - TOP - 24);
  const curve = (start: number, end: number) =>
    Array.from({ length: 61 }, (_, index) => start + (end - start) * (index / 60) ** 2)
      .map((day, index) => `${index ? "L" : "M"}${x(day).toFixed(1)} ${y(recallAt(day)).toFixed(1)}`).join("");
  const points = [dueDays, durabilityDays].map((day) => ({ day, percent: Math.round(recallAt(day)) }));
  return (
    <div ref={ref} className="core-help-plan">
      <svg viewBox={`0 0 ${width} ${BOTTOM + 24}`} width={width} height={BOTTOM + 24} role="img" aria-label={points.map(({ day, percent }) => `Nach ${spanWords(daySpan(day), true)} ${percent}${NBSP}% Chance`).join(", ")}>
        <path d={`M${x(0)} ${BOTTOM}H${x(longest)}`} data-axis="" />
        <path d={curve(dueDays, longest)} data-after="" />
        <path d={curve(0, dueDays)} />
        <text x={x(0) + 14} y={y(100) - 8}>100{NBSP}%</text>
        {points.map(({ day, percent }, index) => (
          <g key={day} data-planned={index ? undefined : ""}>
            <path d={`M${x(day)} ${y(recallAt(day))}V${BOTTOM}`} data-axis="" />
            <circle cx={x(day)} cy={y(recallAt(day))} r={7} />
            <text x={x(day)} y={y(recallAt(day)) - 16} textAnchor="middle">{percent}{NBSP}%</text>
            <text x={x(day)} y={BOTTOM + 19} textAnchor="middle">{spanWords(daySpan(day))}</text>
          </g>
        ))}
      </svg>
    </div>
  );
}
