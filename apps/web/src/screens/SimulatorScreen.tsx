import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  MAX_SIMULATION_OFFSET_MINUTES,
  SIMULATION_MINUTES_PER_DAY,
  formatSimulationDate,
  formatSimulationDuration,
  formatSimulationTime,
  getLocalDateInputValue,
  getSimulatedNow,
  getSimulationOffsetMinutesForDate,
} from "#core/simulationClock.ts";
import { IconButton } from "../ui/actionUi.tsx";
import { CoreDatePicker } from "../ui/CoreDatePicker.tsx";
import { CoreTag, PageHeader } from "../ui/coreUi.tsx";
import { StatusMessage } from "../ui/feedbackUi.tsx";

export interface SimulatorScreenProps {
  systemNow: string;
  offsetMinutes: number;
  onOffsetChange: (offsetMinutes: number) => void;
}

interface QuickOffset {
  minutes: number;
  label: string;
}

const dayOffsets: QuickOffset[] = [
  { minutes: 0, label: "Jetzt" },
  { minutes: SIMULATION_MINUTES_PER_DAY, label: "Morgen" },
  { minutes: 3 * SIMULATION_MINUTES_PER_DAY, label: "In 3 Tagen" },
  { minutes: 7 * SIMULATION_MINUTES_PER_DAY, label: "In 7 Tagen" },
  { minutes: 14 * SIMULATION_MINUTES_PER_DAY, label: "In 14 Tagen" },
  { minutes: 30 * SIMULATION_MINUTES_PER_DAY, label: "In 30 Tagen" },
];

const timeOffsets: QuickOffset[] = [
  { minutes: 1, label: "In 1 Min." },
  { minutes: 10, label: "In 10 Min." },
  { minutes: 15, label: "In 15 Min." },
  { minutes: 30, label: "In 30 Min." },
  { minutes: 60, label: "In 1 Std." },
  { minutes: 120, label: "In 2 Std." },
  { minutes: 240, label: "In 4 Std." },
];

function formatSimulationHeading(offsetMinutes: number): string {
  if (offsetMinutes === 0) return "Heute";
  const days = Math.floor(offsetMinutes / SIMULATION_MINUTES_PER_DAY);
  const remainingMinutes = offsetMinutes % SIMULATION_MINUTES_PER_DAY;
  if (days === 0) return `In ${formatSimulationDuration(remainingMinutes)}`;
  if (remainingMinutes === 0) return days === 1 ? "Morgen" : `In ${days} Tagen`;
  return `In ${days === 1 ? "einem Tag" : `${days} Tagen`} und ${formatSimulationDuration(remainingMinutes)}`;
}

function QuickOffsets({ label, options, gridClass, className, offsetMinutes, onOffsetChange }: Pick<SimulatorScreenProps, "offsetMinutes" | "onOffsetChange"> & { label: string; options: QuickOffset[]; gridClass: string; className: string }) {
  return (
    <fieldset className={`min-w-0 ${className}`}>
      <legend className="core-field-label mb-2">{label}</legend>
      <div className={`grid gap-2 ${gridClass}`}>
        {options.map((option) => (
          <button
            key={option.minutes}
            type="button"
            aria-pressed={offsetMinutes === option.minutes}
            onClick={() => onOffsetChange(option.minutes)}
            className={`min-h-button whitespace-nowrap rounded-control border px-2 core-control-label font-semibold tabular-nums transition active:translate-y-px ${offsetMinutes === option.minutes ? "border-core-action bg-[var(--core-action-soft)] text-core-action" : "border-core-border bg-core-surface text-core-text hover:bg-core-subtle"}`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function SimulatorScreen({ systemNow, offsetMinutes, onOffsetChange }: SimulatorScreenProps) {
  const simulatedNow = getSimulatedNow(systemNow, offsetMinutes);
  const minimumDate = getLocalDateInputValue(systemNow);
  const maximumDate = getLocalDateInputValue(getSimulatedNow(systemNow, MAX_SIMULATION_OFFSET_MINUTES));

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader title="Simulator" tag={<CoreTag tone="neutral">Nur lokal</CoreTag>} />

      <StatusMessage tone="warning">
        Wenn du an einem simulierten Tag lernst, zählen deine Bewertungen wirklich und bleiben gespeichert. „Jetzt“ stellt nur die Uhr zurück, nicht deine Bewertungen.
      </StatusMessage>

      <section className="grid min-w-0 gap-x-12 gap-y-5 xl:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="min-w-0" aria-live="polite">
          <p className="core-heading-2 text-core-text">{formatSimulationHeading(offsetMinutes)}</p>
          <p className="core-body text-core-secondary tabular-nums">{formatSimulationDate(simulatedNow)}, {formatSimulationTime(simulatedNow)} Uhr</p>
        </div>
        <QuickOffsets className="max-xl:order-3" label="Tage" options={dayOffsets} gridClass="grid-cols-3 sm:grid-cols-7" offsetMinutes={offsetMinutes} onOffsetChange={onOffsetChange} />
        <div className="min-w-0">
          <p className="core-field-label mb-2">Datum</p>
          <div className="flex min-w-0 items-center gap-2 sm:max-w-80">
            <IconButton
              label="Einen simulierten Tag zurück"
              icon={ChevronLeft}
              disabled={offsetMinutes < SIMULATION_MINUTES_PER_DAY}
              onClick={() => onOffsetChange(offsetMinutes - SIMULATION_MINUTES_PER_DAY)}
            />
            <CoreDatePicker
              ariaLabel="Simuliertes Datum"
              className="min-w-0 flex-1"
              min={minimumDate}
              max={maximumDate}
              today={minimumDate}
              value={getLocalDateInputValue(simulatedNow)}
              onValueChange={(value) => onOffsetChange(getSimulationOffsetMinutesForDate(systemNow, value, offsetMinutes))}
            />
            <IconButton
              label="Einen simulierten Tag weiter"
              icon={ChevronRight}
              disabled={offsetMinutes > MAX_SIMULATION_OFFSET_MINUTES - SIMULATION_MINUTES_PER_DAY}
              onClick={() => onOffsetChange(offsetMinutes + SIMULATION_MINUTES_PER_DAY)}
            />
          </div>
        </div>
        <QuickOffsets className="max-xl:order-4" label="Minuten und Stunden" options={timeOffsets} gridClass="grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] sm:grid-cols-7" offsetMinutes={offsetMinutes} onOffsetChange={onOffsetChange} />
      </section>
    </div>
  );
}
