import React from "react";
import { Eye, FileText, SlidersHorizontal } from "lucide-react";
import type { DailyReviewProgressSummary } from "#core/reviewService.ts";
import { CloseButton, IconButton } from "../ui/actionUi.tsx";
import { DAILY_REVIEW_PROGRESS_SEGMENTS, DailyReviewProgress } from "../ui/DailyReviewProgress.tsx";
import { FeedbackButton } from "../ui/FeedbackButton.tsx";
import { formatLearningCardCount } from "../ui/learningStatusUi.ts";
import { CoreTooltip } from "../ui/tooltipUi.tsx";
import { useModalDialog } from "../ui/useModalDialog.ts";

const OPEN_COUNTS = DAILY_REVIEW_PROGRESS_SEGMENTS.filter((segment) => segment.key !== "learned");
const NO_PROGRESS: DailyReviewProgressSummary = { completedTodayCount: 0, newCount: 0, inProgressCount: 0, dueCount: 0, total: 0 };

export function StudyOpenCounts({ progress }: { progress: DailyReviewProgressSummary }) {
  return (
    <dl className="core-study-counts" aria-label="Heute offen" data-testid="study-open-counts">
      {OPEN_COUNTS.map((count) => {
        const value = progress[count.countKey];
        return (
          <CoreTooltip key={count.countKey} label={count.label} side="bottom" swatchColor={count.color} value={formatLearningCardCount(value)}>
            <div>
              <dt className="sr-only">{count.label}</dt>
              <dd data-count-empty={value === 0 || undefined} style={{ "--core-study-count-color": count.color } as React.CSSProperties}>{value}</dd>
            </div>
          </CoreTooltip>
        );
      })}
    </dl>
  );
}

export function StudyCardPlaceholder() {
  return (
    <div className="core-study-placeholder" role="status" data-testid="study-card-placeholder">
      <span className="sr-only">Karte wird geladen</span>
      <span aria-hidden="true" /><span aria-hidden="true" /><span aria-hidden="true" />
    </div>
  );
}

/** Looks like the study mode it turns into. It lies over the page during a start, so a start without cards leaves the page as it was. */
export function StudyLoadingScreen({ title, progress, hasSummary, onCancel, historyEntry = false }: {
  title: string;
  /** Undefined for sessions across decks, whose counts are known only once they are prepared. */
  progress: DailyReviewProgressSummary | undefined;
  hasSummary: boolean;
  onCancel: () => void;
  /** True while the route still shows the page below, so that Back ends the start. */
  historyEntry?: boolean;
}) {
  const { dialogRef, initialFocusRef } = useModalDialog({ open: true, onClose: onCancel, historyEntry });
  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Lernsitzung wird vorbereitet" className="core-study-mode core-study-loading flex flex-col bg-core-canvas p-4 pb-28 text-core-text sm:p-8 sm:pb-28" data-testid="study-loading">
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col">
        <header className="core-study-header">
          <div className="core-study-header-bar">
            <CloseButton ref={initialFocusRef} onClick={onCancel} label="Lernmodus verlassen" />
            <div className="core-study-title">
              <p className="core-study-deck min-w-0 truncate core-heading-3 text-core-text">{title}</p>
              {progress ? <span className="core-study-count-group flex shrink-0 items-center gap-2"><StudyOpenCounts progress={progress} /></span> : null}
            </div>
            <div className="core-study-header-actions" inert aria-hidden="true">
              {hasSummary ? <IconButton type="button" variant="ghost" label="Zusammenfassung" icon={FileText} /> : null}
              <FeedbackButton className="max-sm:hidden" />
              <IconButton type="button" variant="ghost" label="Lerneinstellungen" icon={SlidersHorizontal} />
            </div>
          </div>
          <DailyReviewProgress progress={progress ?? NO_PROGRESS} tooltipSide="bottom" />
        </header>
        <div className="grid flex-1 place-items-center py-8"><StudyCardPlaceholder /></div>
        <div className="core-study-action-bar" aria-hidden="true">
          <button type="button" disabled className="core-action-primary min-h-11 w-full"><Eye size={16} aria-hidden="true" />Antwort anzeigen</button>
        </div>
      </div>
    </div>
  );
}
