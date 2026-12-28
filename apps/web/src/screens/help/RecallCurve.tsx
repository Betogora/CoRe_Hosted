import React from "react";
import { daySpan, spanWords, TARGET_PERCENT, type CardMoment, type Outcome } from "./exampleSchedule.ts";
import { intervalLabel, ratingLabel, RATINGS } from "./ExampleStudyBar.tsx";
import { reducedMotion } from "./disclosure.tsx";
import { useWidth } from "./useWidth.ts";

const NBSP = "\u00a0";
/** The axis runs on past the last due date to a round number, so that every rating shows what practising later costs. */
function roundedAxis(days: number) {
  const step = 10 ** Math.floor(Math.log10(days)) / 2;
  return Math.ceil(days * 1.05 / step) * step;
}

/** Glides to a new value; a value followed by hand arrives at once. */
function useGlide(target: number, byHand: boolean) {
  const [value, setValue] = React.useState(target);
  const shown = React.useRef(target);
  React.useEffect(() => {
    const start = shown.current;
    if (start === target) return undefined;
    const duration = byHand || reducedMotion() ? 0 : 320;
    let frame = 0;
    let begun: number | null = null;
    const step = (now: number) => {
      begun ??= now;
      const share = duration ? Math.min(1, (now - begun) / duration) : 1;
      shown.current = start + (target - start) * (1 - (1 - share) ** 3);
      setValue(shown.current);
      if (share < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, byHand]);
  return byHand ? target : value;
}

/** What each rating makes of the chance to remember, in the colours of the study bar above it. */
export function RecallCurve({ moment, outcome }: { moment: CardMoment; outcome: Outcome }) {
  const { ref, width } = useWidth(660);
  /** The day read off by hand; it belongs to one answer and falls back to the due date with the next. */
  const [read, setRead] = React.useState<{ outcome: Outcome; day: number } | null>(null);
  const byHand = read?.outcome === outcome;
  const day = byHand ? read.day : outcome.dueDays;
  const outcomes = RATINGS.map((rating) => moment.outcomes[rating]);
  /** Minutes would vanish on an axis of days, so an answer that returns in the same session opens up half an hour. */
  const inSameUnit = ({ dueDays }: Outcome) => (dueDays < 1) === (outcome.dueDays < 1);
  const longest = outcome.dueDays < 1
    ? Math.max(30 / 1440, ...outcomes.filter(({ dueDays }) => dueDays < 1).map(({ dueDays }) => dueDays))
    : roundedAxis(Math.max(...outcomes.map(({ dueDays }) => dueDays)));
  /** Later returns run out of the picture and have no end in it. */
  const inside = ({ dueDays }: Outcome) => dueDays <= longest;
  /** One scale for all ratings of this card, down to the next even percent. „Nochmal“ falls so fast that it only sets the scale when it is chosen. */
  const lowest = Math.min(
    ...outcomes.filter(inside).map((entry) => entry.recallAt(entry.dueDays)),
    ...outcomes.filter((entry) => inSameUnit(entry) && (entry.rating !== "again" || outcome.rating === "again")).map((entry) => entry.recallAt(longest)),
  );
  const floor = Math.min(90, 2 * Math.floor((lowest - 0.01) / 2));
  /** Only the hand of the clock moves, along the curve; scale and curves change at once. */
  const share = useGlide(day / longest, byHand);

  const inset = 10;
  const plotEnd = width - 78;
  const x = (value: number) => inset + (value / longest) * (plotEnd - inset);
  const plateHeight = 52;
  const top = plateHeight + 14;
  const bottom = top + 112;
  const railY = bottom + 34;
  const height = railY + 34;
  const y = (percent: number) => top + ((100 - percent) / (100 - floor)) * (bottom - top);
  const curve = ({ recallAt }: Outcome, start: number, end: number) =>
    Array.from({ length: 81 }, (_, index) => start + (end - start) * (index / 80) ** 2.2)
      .map((value, index) => `${index ? "L" : "M"}${x(value).toFixed(1)} ${y(recallAt(value)).toFixed(1)}`).join("");

  /** Every return carries its name. Names that would touch move apart; the chosen one keeps its place as long as the others still fit beside it. Where the row is too short for all, the earliest goes first, its colour names it as well. */
  const named = RATINGS.filter((rating) => inside(moment.outcomes[rating])).map((rating) => {
    const half = ratingLabel(rating).length * 4.2;
    return { rating, half, wish: x(moment.outcomes[rating].dueDays) };
  });
  const room = plotEnd + 30;
  while (named.reduce((sum, { half }) => sum + 2 * half + 8, -8) > room) named.splice(named.findIndex(({ rating }) => rating !== outcome.rating), 1);
  const apart = (index: number) => named[index - 1].half + named[index].half + 8;
  const least: number[] = [];
  named.forEach(({ half }, index) => { least[index] = index ? least[index - 1] + apart(index) : half; });
  const most: number[] = [];
  for (let index = named.length - 1; index >= 0; index -= 1) most[index] = index === named.length - 1 ? room - named[index].half : most[index + 1] - apart(index + 1);
  const chosen = named.findIndex(({ rating }) => rating === outcome.rating);
  const places = named.map(({ wish }, index) => Math.min(most[index], Math.max(least[index], wish)));
  for (let index = chosen + 1; index < named.length; index += 1) places[index] = Math.max(places[index], places[index - 1] + apart(index));
  for (let index = chosen - 1; index >= 0; index -= 1) places[index] = Math.min(places[index], places[index + 1] - apart(index + 1));

  /** What the plate and the slider say about a day. */
  function reading(at: number) {
    const recall = outcome.recallAt(at);
    if (at < 1 / 1440) return { time: "Direkt nach der Antwort", chance: `100${NBSP}% Chance` };
    /** Just beside the target a rounded value would claim to have met it. */
    const beside = Math.round(recall) === TARGET_PERCENT && Math.abs(recall - TARGET_PERCENT) >= 0.2;
    const near = beside ? `${recall < TARGET_PERCENT ? "knapp" : "gut"} ${TARGET_PERCENT}` : `etwa ${Math.round(recall)}`;
    return { time: `Nach ${spanWords(at === outcome.dueDays ? outcome.span : daySpan(at), true)}`, chance: `${near}${NBSP}% Chance` };
  }
  const { time, chance } = reading(day);
  /** On its way the plate reads the day it is passing. */
  const passing = share === day / longest ? day : share * longest;
  const plate = reading(passing);
  const marker = { x: x(passing), y: y(outcome.recallAt(passing)) };

  function scrub(event: React.PointerEvent<SVGSVGElement>) {
    if (event.type === "pointermove" && !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    if (event.type === "pointerdown") event.currentTarget.setPointerCapture(event.pointerId);
    const box = event.currentTarget.getBoundingClientRect();
    setRead({ outcome, day: Math.min(longest, Math.max(0, ((event.clientX - box.left - inset) / (plotEnd - inset)) * longest)) });
  }

  return (
    <div ref={ref} className="core-help-curve">
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="img" aria-label={`${time}: ${chance}. Nächste Wiederholung: ${RATINGS.map((rating) => `${ratingLabel(rating)} ${spanWords(moment.outcomes[rating].span)}`).join(", ")}.`} onPointerDown={scrub} onPointerMove={scrub}>
        <g className="core-help-curve-scale">
          <line x1={inset} x2={plotEnd} y1={y(100)} y2={y(100)} />
          <line x1={inset} x2={plotEnd} y1={y(TARGET_PERCENT)} y2={y(TARGET_PERCENT)} data-target="" />
          <line x1={inset} x2={plotEnd} y1={y(floor)} y2={y(floor)} />
          <text x={plotEnd + 10} y={y(floor) + 5} className="core-help-curve-end">{floor}{NBSP}%</text>
          <text x={plotEnd + 10} y={y(100) + 5}>100{NBSP}%</text>
          <text x={plotEnd + 10} y={y(TARGET_PERCENT) + 5}>Ziel {TARGET_PERCENT}{NBSP}%</text>
        </g>
        {RATINGS.filter((rating) => rating !== outcome.rating && inside(moment.outcomes[rating])).map((rating) => {
          const entry = moment.outcomes[rating];
          return <g key={rating} data-rating={rating}><path d={curve(entry, 0, Math.min(entry.dueDays, longest))} data-quiet="" /><circle cx={x(entry.dueDays)} cy={y(entry.recallAt(entry.dueDays))} r={5} /></g>;
        })}
        <g data-rating={outcome.rating}>
          <path d={curve(outcome, Math.min(outcome.dueDays, longest), longest)} data-after="" />
          <path d={curve(outcome, 0, Math.min(outcome.dueDays, longest))} />
          <circle cx={x(outcome.dueDays)} cy={y(outcome.recallAt(outcome.dueDays))} r={7} />
        </g>
        {named.map(({ rating }, index) => <text key={rating} data-rating={rating} data-chosen={rating === outcome.rating ? "" : undefined} x={places[index]} y={height - 2} textAnchor="middle">{ratingLabel(rating)}</text>)}
        <text x={plotEnd + 20} y={railY + 5} className="core-help-curve-end">{intervalLabel(daySpan(longest))}</text>
        <line className="core-help-curve-marker" x1={marker.x} x2={marker.x} y1={plateHeight - 4} y2={railY} />
        <circle className="core-help-curve-now" cx={marker.x} cy={marker.y} r={6} />
      </svg>
      <p className="core-help-curve-plate" aria-hidden="true" style={{ left: marker.x, height: plateHeight, transform: `translateX(clamp(${-marker.x}px, -50%, calc(${width - marker.x}px - 100%)))` }}><b>{plate.time}</b><span>{plate.chance}</span></p>
      <input
        className="core-help-curve-slider" style={{ left: inset - 14, top: railY - 22, width: plotEnd - inset + 28, "--done": `${share * 100}%` } as React.CSSProperties}
        type="range" min={0} max={longest} step="any" value={share * longest} aria-label="Zeit seit der Antwort" aria-valuetext={`${time}, ${chance}`}
        onChange={(event) => setRead({ outcome, day: Number(event.currentTarget.value) })}
      />
    </div>
  );
}
