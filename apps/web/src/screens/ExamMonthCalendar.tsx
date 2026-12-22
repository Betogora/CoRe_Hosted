import React from "react";
import { ExamCalendarFilters } from "./ExamCalendarFilters.tsx";
import { ChevronLeft, ChevronRight, Flag } from "lucide-react";
import type { ExamPlan } from "#core/coreTypes.ts";
import type { ExamPortfolioForecast } from "#core/examPlanning.ts";
import { createExamMonthDays, getExamCalendarWork, shiftExamMonth } from "#core/examCalendarModel.ts";
import { ActionButton, IconButton } from "../ui/actionUi.tsx";
import { SoftPanel } from "../ui/coreUi.tsx";
import { examTextColor, formatExamCount, formatExamDate } from "./examPlanningUi.ts";

const MONTH_LABEL = new Intl.DateTimeFormat("de-DE", { month: "short", timeZone: "UTC" });

export function ExamMonthCalendar({ exams, shown, onToggleExam, forecast, today, date, color, onSelect, viewControl }: {
  exams: ExamPlan[]; shown: ExamPlan[]; onToggleExam: (id: string) => void; forecast: ExamPortfolioForecast | null;
  today: string; date: string; color: (exam: ExamPlan) => string; onSelect: (date: string, openDetails?: boolean) => void; viewControl: React.ReactNode;
}) {
  const [browsedMonth, setBrowsedMonth] = React.useState<string | null>(null);
  const month = browsedMonth ?? today.slice(0, 7);
  const dayByKey = new Map(forecast?.days.map((day) => [day.key, day]));
  const fullMonthDays = createExamMonthDays(month);
  const days = browsedMonth === null ? createExamMonthDays(month, today) : fullMonthDays;
  const earlierWeeksHidden = days[0] > fullMonthDays[0];
  const visibleEntries = days.length === 42 ? 1 : 2;

  return <SoftPanel className="exam-calendar-panel grid min-w-0 gap-4 p-3 sm:p-5" data-testid="exam-month-calendar">
    <div className="exam-calendar-head flex min-w-0 flex-wrap items-center gap-2">
      <h3 className="mr-3 exam-poster-eyebrow" aria-live="polite">{new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T12:00:00Z`))}</h3>
      <div className="mr-auto">{viewControl}</div>
      <ExamCalendarFilters exams={exams} shown={shown} color={color} onToggle={onToggleExam} />
      <div className="flex shrink-0 gap-2">
        <ActionButton variant="secondary" onClick={() => { setBrowsedMonth(null); onSelect(today, false); }}>Heute</ActionButton>
        <IconButton label={earlierWeeksHidden ? "Frühere Wochen" : "Vorheriger Monat"} icon={ChevronLeft} onClick={() => setBrowsedMonth(earlierWeeksHidden ? month : shiftExamMonth(month, -1))} />
        <IconButton label="Nächster Monat" icon={ChevronRight} onClick={() => setBrowsedMonth(shiftExamMonth(month, 1))} />
      </div>
    </div>
    <div className="min-w-0" role="region" aria-label="Monatskalender">
      <div className="grid grid-cols-7">
        {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((name) => <div key={name} className="py-2 text-center core-caption font-medium text-core-muted">{name}</div>)}
      </div>
      <div className="exam-month-days grid grid-cols-7" style={{ gridAutoRows: "minmax(var(--exam-month-day-height), 1fr)" }}>
        {days.map((key) => {
          const day = dayByKey.get(key);
          const appointments = shown.filter((exam) => exam.examDate === key);
          const outside = key.slice(0, 7) < month;
          const hasForecast = Boolean(day) || exams.every((exam) => exam.status !== "active" || key >= exam.examDate);
          const subjects = key >= today ? shown.map((exam) => ({
            exam,
            newCards: getExamCalendarWork(day, new Set([exam.id])).newCards,
            summary: day?.summaries.some((entry) => entry.examId === exam.id) ?? false,
          })).filter(({ exam, newCards, summary }) => newCards > 0 || summary || (!hasForecast && exam.status === "active" && key < exam.examDate)) : [];
          const countLabel = hasForecast ? subjects.map(({ exam, newCards, summary }) => `${exam.name}: ${[newCards > 0 ? formatExamCount(newCards, "neue Karte", "neue Karten") : "", summary ? "Zusammenfassung lesen" : ""].filter(Boolean).join(", ")}`).join(". ") || "Keine neuen Karten geplant" : "Lernmenge noch nicht berechnet";
          const remaining = Math.max(0, appointments.length + subjects.length - visibleEntries);
          return <button key={key} type="button" data-date={key} aria-pressed={date === key} aria-current={key === today ? "date" : undefined}
            aria-label={`${formatExamDate(key)}${key === today ? ", heute" : ""}. ${appointments.map((exam) => `Klausur: ${exam.name}. `).join("")}${countLabel}. Tagesdetails öffnen`}
            onClick={() => onSelect(key)} className={`grid min-h-0 min-w-0 content-start gap-0.5 overflow-hidden border-t border-core-border p-1 text-left transition-colors sm:p-1.5 ${date === key ? "bg-core-info-soft" : outside ? "bg-core-subtle hover:bg-core-hover" : "bg-core-surface hover:bg-core-subtle"}`}>
            <span className="flex h-5 min-w-0 items-center justify-between"><span className={`grid size-5 shrink-0 place-items-center rounded-round core-caption font-semibold ${key === today ? "bg-core-action text-core-on-accent" : outside ? "text-core-muted" : "text-core-text"}`}>{Number(key.slice(8))}</span>{key.slice(0, 7) > month && key.endsWith("-01") ? <span className="mr-auto pl-1 core-caption font-semibold text-core-muted">{MONTH_LABEL.format(new Date(`${key}T12:00:00Z`))}</span> : null}{remaining ? <span className="exam-month-more text-core-muted" title={`${formatExamCount(remaining, "weiterer Eintrag", "weitere Einträge")} in den Tagesdetails`}>+{remaining}</span> : null}</span>
            {appointments.slice(0, visibleEntries).map((exam) => <span key={exam.id} data-exam-appointment={exam.id} title={`Klausur: ${exam.name}`} className="exam-month-entry flex min-w-0 items-center gap-1 rounded-inset px-1 font-bold" style={{ background: color(exam), color: examTextColor(exam) }}><Flag size={11} className="shrink-0" aria-hidden="true" /><span className="truncate"><span className="sr-only">Klausur: </span>{exam.name}</span></span>)}
            {subjects.slice(0, Math.max(0, visibleEntries - appointments.length)).map(({ exam, newCards, summary }) => <span key={exam.id} data-exam-subject={exam.id} title={exam.name} className="exam-month-entry grid min-w-0 gap-0.5 rounded-inset border-strong px-1 py-0.5 text-core-text" style={{ borderColor: color(exam), background: `color-mix(in srgb, ${color(exam)} 16%, var(--core-surface))` }}>
              {newCards > 0 || !hasForecast ? <span data-exam-task="study"><span className="sm:hidden">{hasForecast ? newCards : "–"}</span><span className="hidden sm:inline">{hasForecast ? formatExamCount(newCards, "neue Karte", "neue Karten") : "Karten: –"}</span></span> : null}
              {summary ? <span data-exam-task="summary">Lesen</span> : null}
            </span>)}
          </button>;
        })}
      </div>
    </div>
  </SoftPanel>;
}
