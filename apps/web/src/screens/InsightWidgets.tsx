import React from "react";
import { Play, RefreshCcw } from "lucide-react";
import type { StatisticsProjection } from "#core/statisticsModel.ts";
import { useToast } from "../ui/feedbackUi.tsx";
import { SectionHeader } from "../ui/SectionHeader.tsx";

export type InsightStatistics = Pick<StatisticsProjection, "summary" | "activity">;

const number = (value: number, digits = 0) => value.toLocaleString("de-DE", { maximumFractionDigits: digits });

/** Asks again when `load` changes; the last answer stays on the tile meanwhile. */
function useLoaded<T>(load: () => Promise<T>) {
  const [state, setState] = React.useState<{ data: T | null; failed: boolean }>({ data: null, failed: false });
  const [attempt, setAttempt] = React.useState(0);
  const [retrying, setRetrying] = React.useState(false);
  const tileRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    let active = true;
    load().then((data) => { if (active) setState({ data, failed: false }); }, () => { if (active) setState((current) => ({ ...current, failed: true })); })
      .finally(() => { if (active) setRetrying(false); });
    return () => { active = false; };
  }, [load, attempt]);
  // A successful retry takes its button along; the tile keeps the keyboard focus.
  React.useEffect(() => { if (attempt && state.data && document.activeElement === document.body) tileRef.current?.focus({ preventScroll: true }); }, [attempt, state.data]);
  return { ...state, tileRef, retrying, retry: () => { if (retrying) return; setRetrying(true); setAttempt((value) => value + 1); } };
}

function Waiting({ failed, retry, retrying, children }: { failed: boolean; retry: () => void; retrying: boolean; children: React.ReactNode }) {
  return failed ? <>
    <Note>Gerade nicht verfügbar.</Note>
    <button type="button" className="dashboard-poster-action dashboard-insight-retry" aria-busy={retrying || undefined} onClick={retry}>{retrying ? "Wird geladen …" : "Erneut laden"}<RefreshCcw size={20} className="ml-auto" aria-hidden="true" /></button>
  </> : <Note>{children}</Note>;
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="dashboard-insight-note" role="status">{children}</p>;
}

/** Numbers stand large, their units small: [["1", "Std."], ["40", "Min."]]. */
function Giant({ parts, label }: { parts: Array<[value: string, unit?: string]>; label: string }) {
  const digits = parts.reduce((sum, [value, unit]) => sum + value.length + (unit ? unit.length * 0.4 + 0.3 : 0), 0);
  return <p className="dashboard-poster-goal"><span className="dashboard-insight-giant" style={{ "--digits": digits } as React.CSSProperties}>{parts.map(([value, unit], index) => <React.Fragment key={index}>{index ? " " : ""}{value}{unit ? <small> {unit}</small> : null}</React.Fragment>)}</span> <span className="dashboard-poster-subtitle">{label}</span></p>;
}

/** Fewer answers than this say nothing about the memory. */
const MIN_RETENTION_SAMPLE = 20;

/** `targetPercent` is null when the decks aim at different rates. */
export function RetentionWidget({ load, targetPercent }: { load: () => Promise<InsightStatistics>; targetPercent: number | null }) {
  const { data, failed, retry, retrying, tileRef } = useLoaded(load);
  const total = data?.summary.trueRetentionSample ?? 0;
  const percent = data?.summary.trueRetentionPercent ?? 0;
  return <section ref={tileRef} tabIndex={-1} className="dashboard-poster dashboard-insight outline-none" data-tone="fog" data-testid="dashboard-retention">
    <SectionHeader level={2} title="Erinnerungsquote" action={<span className="dashboard-poster-meta">30 Tage</span>} />
    {!data ? <Waiting failed={failed} retry={retry} retrying={retrying}>Wird berechnet …</Waiting> : total < MIN_RETENTION_SAMPLE ? <Note>Noch zu wenige Wiederholungen in den letzten 30 Tagen.</Note> : <>
      <Giant parts={[[number(percent), "%"]]} label={`von ${number(total)} Wiederholungen gewusst`} />
      <div className="dashboard-insight-bars">
        <div className="dashboard-insight-track"><i style={{ width: `${percent}%` }} />{targetPercent === null ? null : <b style={{ left: `${targetPercent}%` }} />}</div>
        {targetPercent === null ? null : <p className="dashboard-insight-target"><span style={{ left: `min(${targetPercent}%, calc(100% - 2.25rem))` }}>Ziel {number(targetPercent)} %</span></p>}
      </div>
    </>}
  </section>;
}

function studyTime(milliseconds: number) {
  const minutes = milliseconds > 0 ? Math.max(1, Math.round(milliseconds / 60_000)) : 0;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  const parts: Array<[string, string]> = !hours ? [[String(rest), "Min."]] : hours >= 10 || !rest ? [[number(Math.round(minutes / 60)), "Std."]] : [[String(hours), "Std."], [String(rest), "Min."]];
  return { parts, text: [hours ? `${hours} ${hours === 1 ? "Stunde" : "Stunden"}` : "", rest || !hours ? `${rest} ${rest === 1 ? "Minute" : "Minuten"}` : ""].filter(Boolean).join(" ") };
}

export function StudyTimeWidget({ load }: { load: () => Promise<InsightStatistics> }) {
  const { data, failed, retry, retrying, tileRef } = useLoaded(load);
  const days = data?.activity.slice(-7) ?? [];
  const sum = days.reduce((total, day) => total + day.durationMs, 0);
  const max = Math.max(...days.map((day) => day.durationMs), 1);
  return <section ref={tileRef} tabIndex={-1} className="dashboard-poster dashboard-insight outline-none" data-tone="navy" data-testid="dashboard-study-time">
    <SectionHeader level={2} title="Lernzeit" action={<span className="dashboard-poster-meta">7 Tage</span>} />
    {!data ? <Waiting failed={failed} retry={retry} retrying={retrying}>Wird berechnet …</Waiting> : !sum ? <Note>In den letzten 7 Tagen noch nicht gelernt.</Note> : <>
      <Giant parts={studyTime(sum).parts} label={`an ${days.filter((day) => day.durationMs > 0).length} von 7 Tagen gelernt`} />
      <ol className="dashboard-insight-days">
        {days.map((day, index) => <li key={day.key} data-today={index === days.length - 1 || undefined}>
          <span className="sr-only">{`${new Date(`${day.key}T12:00:00Z`).toLocaleDateString("de-DE", { weekday: "long", timeZone: "UTC" })}: ${studyTime(day.durationMs).text}`}</span>
          <span className="dashboard-insight-day" aria-hidden="true"><i style={{ height: `${day.durationMs / max * 100}%` }} /></span>
          <span aria-hidden="true">{new Date(`${day.key}T12:00:00Z`).toLocaleDateString("de-DE", { weekday: "short", timeZone: "UTC" })}</span>
        </li>)}
      </ol>
    </>}
  </section>;
}

const SESSION_LIMIT = 20;

export function HardCardsWidget({ load, onStudy }: { load: () => Promise<string[]>; onStudy: (cardIds: string[]) => Promise<void> }) {
  const { data, failed, retry, retrying, tileRef } = useLoaded(load);
  const showToast = useToast();
  const [starting, setStarting] = React.useState(false);
  const count = data?.length ?? 0;
  async function start() {
    setStarting(true);
    try { await onStudy(data!.slice(0, SESSION_LIMIT)); }
    catch (error) { showToast(error instanceof Error ? error.message : "Die Karten konnten nicht geöffnet werden.", { tone: "error" }); }
    finally { setStarting(false); }
  }
  return <section ref={tileRef} tabIndex={-1} className="dashboard-poster dashboard-insight outline-none" data-tone={count || !data ? "coral" : "green"} data-testid="dashboard-hard-cards">
    <SectionHeader level={2} title="Schwierige Karten" />
    {!data ? <Waiting failed={failed} retry={retry} retrying={retrying}>Wird gesucht …</Waiting> : !count ? <Note>Heute keine schwierigen Karten.</Note> : <>
      <Giant parts={[[number(count)]]} label={`${count === 1 ? "Karte" : "Karten"} oft vergessen und noch unsicher`} />
      <button type="button" className="dashboard-poster-action" disabled={starting} aria-busy={starting || undefined} onClick={() => void start()}>
        {count > SESSION_LIMIT ? `${SESSION_LIMIT} von ${number(count)} lernen` : count === 1 ? "Karte lernen" : `${count} Karten lernen`}<span className="core-play-button dashboard-poster-play" aria-hidden="true"><Play size={18} /></span>
      </button>
    </>}
  </section>;
}
