import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ActionButton, IconButton } from "../ui/actionUi.tsx";

interface Step { label: string; onSelect: () => void }

/** On a phone the period and its arrows share the first row, the view and „Heute“ the second. */
export function ExamCalendarHead({ period, viewControl, filters, onToday, previous, next }: {
  period: string; viewControl: React.ReactNode; filters: React.ReactNode; onToday: () => void; previous: Step; next: Step;
}) {
  return <div className="exam-calendar-head flex min-w-0 flex-wrap items-center gap-2">
    <h3 className="exam-poster-eyebrow max-sm:min-w-[calc(100%-2*var(--core-button-height)-1rem)] max-sm:flex-1 sm:mr-3" aria-live="polite">{period}</h3>
    <div className="mr-auto max-sm:order-2">{viewControl}</div>
    {filters}
    <div className="contents sm:flex sm:shrink-0 sm:gap-2">
      <ActionButton variant="secondary" className="max-sm:order-3" onClick={onToday}>Heute</ActionButton>
      <IconButton className="max-sm:order-1" label={previous.label} icon={ChevronLeft} onClick={previous.onSelect} />
      <IconButton className="max-sm:order-1" label={next.label} icon={ChevronRight} onClick={next.onSelect} />
    </div>
  </div>;
}
