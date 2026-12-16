import React from "react";
import { ChevronDown, Pause, Pencil, Play, RotateCcw, Timer } from "lucide-react";
import { DEFAULT_POMODORO_MINUTES, type PomodoroTimer } from "../pomodoroTimer.ts";
import { clockParts, padMinutes, studyTimerColorStyle, usePomodoroTimerSnapshot, useStudyTimerColor } from "./PomodoroPill.tsx";
import { CoreTag } from "./coreUi.tsx";
import { CoreTooltip } from "./tooltipUi.tsx";

export const POMODORO_PRESET_MINUTES = [10, 25, 50] as const;
const MAX_MINUTES = 999;
// Wheel delta that moves the minutes by one; trackpads send many small deltas.
const WHEEL_STEP = 40;

type DurationField = "minutes" | "seconds";

function useTimerDuration(initialSeconds: number) {
  const [minutes, setMinutes] = React.useState(() => padMinutes(Math.floor(initialSeconds / 60)));
  const [seconds, setSeconds] = React.useState(() => padMinutes(initialSeconds % 60));
  const [editing, setEditing] = React.useState<DurationField | null>(null);
  const inputs = { minutes: React.useRef<HTMLInputElement>(null), seconds: React.useRef<HTMLInputElement>(null) };
  const selectSeconds = React.useCallback((total: number) => {
    setMinutes(padMinutes(Math.floor(total / 60)));
    setSeconds(padMinutes(total % 60));
  }, []);
  const change = React.useCallback((field: DurationField, update: (current: number) => number) => {
    const set = field === "minutes" ? setMinutes : setSeconds;
    set((current) => padMinutes(Math.max(0, Math.min(field === "minutes" ? MAX_MINUTES : 59, update(Number(current) || 0)))));
  }, []);
  return {
    fields: { minutes, seconds },
    value: Math.min(MAX_MINUTES * 60, (Number(minutes) || 0) * 60 + (Number(seconds) || 0)),
    editing, setEditing, inputs, selectSeconds, change, setField: (field: DurationField, value: string) => (field === "minutes" ? setMinutes : setSeconds)(value),
  };
}

type TimerDuration = ReturnType<typeof useTimerDuration>;

const timerSeconds = (timer: PomodoroTimer | null) => timer ? Math.max(1, Math.round(timer.durationMinutes * 60)) : DEFAULT_POMODORO_MINUTES * 60;

/** Whole minutes as "25 Min.", anything else as "1:30 Min.". */
function formatDuration(totalSeconds: number) {
  const rest = totalSeconds % 60;
  return rest ? `${Math.floor(totalSeconds / 60)}:${padMinutes(rest)} Min.` : `${totalSeconds / 60} Min.`;
}

function FilledPlay({ size }: { size: number }) {
  return <Play size={size} fill="currentColor" aria-hidden="true" />;
}

function DurationInput({ duration, field }: { duration: TimerDuration; field: DurationField }) {
  const input = duration.inputs[field];
  const { change } = duration;
  const max = field === "minutes" ? MAX_MINUTES : 59;
  const text = duration.fields[field];
  React.useEffect(() => {
    const element = input.current;
    if (!element) return undefined;
    let delta = 0;
    let at = 0;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || Math.abs(event.deltaX) > Math.abs(event.deltaY) || !event.deltaY) return;
      event.preventDefault();
      const amount = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
      if (event.timeStamp - at > 200 || Math.sign(delta) !== Math.sign(amount)) delta = 0;
      at = event.timeStamp;
      delta += amount;
      const steps = Math.trunc(delta / WHEEL_STEP);
      if (steps) {
        delta -= steps * WHEEL_STEP;
        change(field, (current) => current - steps);
      }
    }
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  }, [input, change, field]);

  return (
    // The hidden copy of the digits gives the field exactly their width in any font.
    <span className="core-study-timer-field" data-focused={duration.editing === field || undefined}>
      <span aria-hidden="true">{text || "0"}</span>
      <input
        ref={input}
        aria-label={field === "minutes" ? "Minuten" : "Sekunden"}
        type="text"
        inputMode="numeric"
        role="spinbutton"
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Number(text) || 0}
        value={text}
        onFocus={(event) => {
          duration.setEditing(field);
          event.target.select();
        }}
        onBlur={(event) => {
          const other = duration.inputs[field === "minutes" ? "seconds" : "minutes"].current;
          if (event.relatedTarget === other) return;
          duration.setEditing(null);
          // Empty fields and 0:00 are only passing states while typing; leaving both fields shows the value that would start.
          duration.selectSeconds(duration.value || DEFAULT_POMODORO_MINUTES * 60);
        }}
        onChange={(event) => {
          const value = event.target.value;
          // Three digits also for seconds: the field keeps its leading zero, so a second keystroke makes three.
          if (/^\d{0,3}$/.test(value)) duration.setField(field, value === "" ? "" : padMinutes(Math.min(max, Number(value))));
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          event.preventDefault();
          change(field, (current) => current + (event.key === "ArrowUp" ? 1 : -1));
        }}
      />
    </span>
  );
}

/** mm:ss in the timer's text color; with `duration` minutes and seconds are the editable fields, otherwise `label` names the running time. */
function TimerClock({ duration, minutes, seconds, label }: { duration?: TimerDuration; minutes?: string; seconds?: string; label?: string }) {
  const minuteDigits = duration ? duration.fields.minutes.length : minutes!.length;
  return (
    <div className="core-study-timer-clock" role={label ? "timer" : undefined} aria-label={label} data-editing={duration?.editing ? "" : undefined} style={{ "--core-study-timer-digits": Math.max(2, minuteDigits) + 3 } as React.CSSProperties}>
      {duration ? <><DurationInput duration={duration} field="minutes" /><span className="core-study-timer-colon" aria-hidden="true">:</span><DurationInput duration={duration} field="seconds" /></> : <><span>{minutes}</span><span>:{seconds}</span></>}
    </div>
  );
}

function TimerPresets({ duration }: { duration: TimerDuration }) {
  return (
    <div className="core-study-timer-presets" role="group" aria-label="Dauer wählen">
      {POMODORO_PRESET_MINUTES.map((preset) => (
        <button
          key={preset}
          type="button"
          className="core-study-timer-button"
          aria-label={`${preset} Minuten`}
          aria-pressed={!duration.editing && duration.value === preset * 60}
          onClick={() => duration.selectSeconds(preset * 60)}
        >
          {preset}
        </button>
      ))}
      <CoreTooltip label="Dauer eintippen">
        <button
          type="button"
          className="core-study-timer-button"
          data-quiet
          data-active={duration.editing || undefined}
          aria-label="Dauer eintippen"
          // Keeps the focus in the minutes while they are being typed.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => duration.inputs.minutes.current?.focus()}
        >
          <Pencil size={22} aria-hidden="true" />
        </button>
      </CoreTooltip>
    </div>
  );
}

export interface StudyTimerTileProps {
  timer: PomodoroTimer | null;
  onStart: (minutes: number) => void;
  onPause: () => void;
  onResume: () => void;
  onReset: () => void;
}

export function StudyTimerTile({ timer, onStart, onPause, onResume, onReset }: StudyTimerTileProps) {
  const [color] = useStudyTimerColor();
  const snapshot = usePomodoroTimerSnapshot(timer);
  const duration = useTimerDuration(timerSeconds(timer));
  const { selectSeconds } = duration;
  React.useEffect(() => {
    if (timer) selectSeconds(timerSeconds(timer));
  }, [timer?.id, timer?.durationMinutes, selectSeconds]);

  const active = timer !== null && snapshot.remainingMilliseconds > 0;
  const paused = active && timer.pausedAt !== undefined;
  const remaining = clockParts(snapshot.remainingMilliseconds);
  const tile = React.useRef<HTMLDivElement>(null);
  const refocus = React.useRef(false);
  // Start and reset swap the whole foot; the keyboard focus moves to the new main button instead of falling to the page.
  const keepFocus = () => { refocus.current = tile.current?.contains(document.activeElement) ?? false; };
  React.useLayoutEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    tile.current?.querySelector<HTMLButtonElement>("button[data-solid]")?.focus();
  }, [active]);

  return (
    <div ref={tile} className="core-study-timer-tile" style={studyTimerColorStyle(color)} data-state={!active ? "ready" : paused ? "paused" : "running"}>
      {active ? <span className="core-study-timer-level" style={{ height: `${(1 - snapshot.progress) * 100}%` }} aria-hidden="true" /> : null}
      <h2 className="core-study-timer-label">Lerntimer</h2>
      {active ? (
        <>
          <TimerClock minutes={remaining.minutes} seconds={remaining.seconds} label={`Noch ${snapshot.remainingMinutes} Min.`} />
          <div className="core-study-timer-foot">
            {paused
              ? <button type="button" className="core-study-timer-button" data-solid aria-label="Lerntimer fortsetzen" onClick={onResume}><FilledPlay size={22} /></button>
              : <button type="button" className="core-study-timer-button" data-solid aria-label="Lerntimer pausieren" onClick={onPause}><Pause size={22} fill="currentColor" aria-hidden="true" /></button>}
            <CoreTooltip label="Lerntimer zurücksetzen">
              <button type="button" className="core-study-timer-button" aria-label="Lerntimer zurücksetzen" disabled={!paused} onClick={() => { keepFocus(); onReset(); }}><RotateCcw size={20} aria-hidden="true" /></button>
            </CoreTooltip>
          </div>
        </>
      ) : (
        <form
          className="core-study-timer-form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (duration.value <= 0) return;
            keepFocus();
            onStart(duration.value / 60);
          }}
        >
          <TimerClock duration={duration} />
          <div className="core-study-timer-foot">
            <button type="submit" className="core-study-timer-button" data-solid aria-label="Lerntimer starten" disabled={duration.value <= 0}><FilledPlay size={22} /></button>
            <TimerPresets duration={duration} />
          </div>
        </form>
      )}
    </div>
  );
}

export interface PomodoroTimerControlProps {
  timer: PomodoroTimer | null;
  variant: "settings" | "study";
  onStart: (minutes: number) => void;
}

export function PomodoroTimerControl({ timer, variant, onStart }: PomodoroTimerControlProps) {
  const [open, setOpen] = React.useState(false);
  const [color] = useStudyTimerColor();
  const duration = useTimerDuration(timerSeconds(timer));
  const regionId = React.useId();
  const snapshot = usePomodoroTimerSnapshot(timer);
  const isSettings = variant === "settings";
  const { selectSeconds } = duration;
  // The settings row names the remaining time in its state tag, so its value stays the duration.
  const value = snapshot.running && !isSettings ? `${snapshot.remainingMinutes} Min.` : formatDuration(duration.value || DEFAULT_POMODORO_MINUTES * 60);

  React.useEffect(() => {
    if (timer) selectSeconds(timerSeconds(timer));
  }, [timer?.id, timer?.durationMinutes, selectSeconds]);

  return (
    <div data-pomodoro-control={variant}>
      <button
        type="button"
        className={isSettings
          ? "flex w-full items-center gap-6 py-4 text-left"
          : "flex min-h-11 w-full items-center justify-between gap-3 text-left"}
        aria-expanded={open}
        aria-controls={regionId}
        onClick={() => setOpen((current) => !current)}
      >
        {isSettings ? (
          <span className="core-settings-row-heading flex-1">
            <span className="core-settings-row-title">Lerntimer</span>
            {snapshot.running ? <CoreTag tone="info">{`Läuft noch ${snapshot.remainingMinutes} Min.`}</CoreTag> : null}
          </span>
        ) : (
          <span className="core-control-label flex min-w-0 flex-1 items-center gap-2 text-core-text">
            <Timer className="shrink-0 text-core-muted" size={16} aria-hidden="true" />
            <span className="min-w-0 flex-1">Lerntimer</span>
          </span>
        )}
        <span className="flex shrink-0 items-center gap-2 core-body font-normal text-core-muted">
          {value}
          <ChevronDown className={`text-core-muted transition-transform ${open ? "rotate-180" : ""}`} size={16} aria-hidden="true" />
        </span>
      </button>

      {open ? (
        <form
          id={regionId}
          aria-label="Lerntimer einstellen"
          noValidate
          className={`core-study-timer-strip ${isSettings ? "mb-4" : "mb-2"}`}
          style={studyTimerColorStyle(color)}
          onSubmit={(event) => {
            event.preventDefault();
            if (duration.value > 0) onStart(duration.value / 60);
          }}
        >
          <TimerClock duration={duration} />
          <TimerPresets duration={duration} />
          <button type="submit" className="core-study-timer-button core-study-timer-start" data-solid aria-label="Lerntimer starten" disabled={duration.value <= 0}><FilledPlay size={18} /></button>
        </form>
      ) : null}
    </div>
  );
}
