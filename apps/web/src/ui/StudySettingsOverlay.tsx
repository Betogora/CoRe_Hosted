import React from "react";
import { createPortal } from "react-dom";
import {
  ChevronRight,
  ListOrdered,
  MessageSquareText,
  Pencil,
  Settings,
  Volume2,
} from "lucide-react";
import type { NewReviewOrder } from "#core/coreTypes.ts";
import type { PomodoroTimer } from "../pomodoroTimer.ts";
import { CloseButton } from "./actionUi.tsx";
import { CardStudyStateControls } from "./CardStudyStateControls.tsx";
import { FeedbackEntryContext } from "./feedbackEntry.ts";
import { FlagPicker } from "./flagUi.tsx";
import { CoreSwitch } from "./formControls.tsx";
import { PomodoroTimerControl } from "./pomodoroTimerUi.tsx";
import { CoreSelect } from "./selectUi.tsx";
import { useModalDialog } from "./useModalDialog.ts";

const REVIEW_ORDER_OPTIONS = [
  { value: "reviews-first", label: "Fällige Karten zuerst" },
  { value: "mixed", label: "Neue und fällige mischen" },
  { value: "new-first", label: "Neue Karten zuerst" },
] as const;

export interface StudySettingsOverlayProps {
  open: boolean;
  canEditCard: boolean;
  marked: boolean;
  suspended: boolean;
  flag: number;
  flagNames: readonly string[];
  reviewOrder: NewReviewOrder;
  autoplaySounds: boolean;
  pomodoroTimer: PomodoroTimer | null;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  onOpenChange: (open: boolean) => void;
  onEditCard: () => void;
  onEditDeck: () => void;
  onMarkedChange: (marked: boolean) => void;
  onSuspendedChange: (suspended: boolean) => void;
  onFlagChange: (flag: number) => void;
  onReviewOrderChange: (order: NewReviewOrder) => void;
  onAutoplaySoundsChange: (autoplaySounds: boolean) => void;
  onStartPomodoro: (minutes: number) => void;
}

function EditMenuRow({ icon: Icon, label, className = "", disabled = false, onClick }: {
  icon: typeof Pencil;
  label: string;
  className?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`group -mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-inset px-2 text-left transition hover:bg-core-subtle disabled:cursor-not-allowed disabled:bg-transparent ${className}`.trim()}
    >
      <span className="core-control-label flex min-w-0 items-center gap-2 text-core-text group-disabled:text-core-muted">
        <Icon className="shrink-0 text-core-muted" size={16} aria-hidden="true" />
        {label}
      </span>
      <ChevronRight className="text-core-muted" size={16} aria-hidden="true" />
    </button>
  );
}

export function StudySettingsOverlay({
  open,
  canEditCard,
  marked,
  suspended,
  flag,
  flagNames,
  reviewOrder,
  autoplaySounds,
  pomodoroTimer,
  returnFocusRef,
  onOpenChange,
  onEditCard,
  onEditDeck,
  onMarkedChange,
  onSuspendedChange,
  onFlagChange,
  onReviewOrderChange,
  onAutoplaySoundsChange,
  onStartPomodoro,
}: StudySettingsOverlayProps) {
  const titleId = React.useId();
  const openFeedback = React.useContext(FeedbackEntryContext);
  const closeDialog = React.useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);
  const { dialogRef, initialFocusRef: closeButtonRef } = useModalDialog({ open, onClose: closeDialog, returnFocusRef, stopEscapePropagation: true });

  if (!open) return null;

  const overlay = (
    <div
      className="core-study-settings-backdrop fixed inset-0 z-[80] flex items-end justify-center core-backdrop md:items-center md:p-4"
      data-testid="study-settings-backdrop"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) closeDialog();
      }}
    >
      <div
        id="study-settings-overlay"
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="study-settings-overlay"
        className="core-study-settings-overlay core-overlay flex max-h-[min(88dvh,42rem)] w-full flex-col overflow-hidden rounded-t-overlay border-b-0 md:max-w-xl md:rounded-overlay md:border-b"
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-round bg-core-border md:hidden" aria-hidden="true" />
        <header className="core-dialog-header justify-between pl-[var(--core-dialog-corner-inset)]">
          <span className="size-button" aria-hidden="true" />
          <h2 id={titleId} className="core-heading-2 text-center text-core-text">Lerneinstellungen</h2>
          <CloseButton ref={closeButtonRef} label="Lerneinstellungen schließen" onClick={closeDialog} />
        </header>

        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
          <section className="py-4" aria-labelledby={`${titleId}-card`}>
            <h3 id={`${titleId}-card`} className="core-caption font-medium text-core-muted">Karte</h3>
            <div className="mt-1">
              <EditMenuRow
                icon={Pencil}
                label="Karte bearbeiten"
                disabled={!canEditCard}
                onClick={() => {
                  closeDialog();
                  onEditCard();
                }}
              />
              <EditMenuRow
                icon={Settings}
                label="Stapel bearbeiten"
                onClick={() => {
                  closeDialog();
                  onEditDeck();
                }}
              />
              <CardStudyStateControls
                marked={marked}
                suspended={suspended}
                disabled={!canEditCard}
                onMarkedChange={onMarkedChange}
                onSuspendedChange={onSuspendedChange}
              />
              <FlagPicker className="min-h-11 content-center" value={flag} names={flagNames} disabled={!canEditCard} onValueChange={onFlagChange} />
            </div>
          </section>

          <section className="border-t border-core-border py-4" aria-labelledby={`${titleId}-session`}>
            <h3 id={`${titleId}-session`} className="core-caption font-medium text-core-muted">Sitzung</h3>
            <div className="mt-1">
              <PomodoroTimerControl
                timer={pomodoroTimer}
                variant="study"
                onStart={(minutes) => {
                  onStartPomodoro(minutes);
                  closeDialog();
                }}
              />
              <div className="grid min-h-11 pb-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-2 sm:pb-0">
                <span className="core-control-label flex min-h-11 min-w-0 items-center gap-2 text-core-text">
                  <ListOrdered className="shrink-0 text-core-muted" size={16} aria-hidden="true" />
                  <span>Kartenreihenfolge</span>
                </span>
                <CoreSelect
                  value={reviewOrder}
                  options={REVIEW_ORDER_OPTIONS}
                  ariaLabel="Kartenreihenfolge"
                  className="w-full sm:w-auto"
                  menuAlign="end"
                  onValueChange={(value) => onReviewOrderChange(value as NewReviewOrder)}
                />
              </div>
              <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
                <span className="core-control-label flex min-w-0 items-center gap-2 text-core-text">
                  <Volume2 className="shrink-0 text-core-muted" size={16} aria-hidden="true" />
                  <span>Töne automatisch abspielen</span>
                </span>
                <CoreSwitch aria-label="Töne automatisch abspielen" checked={autoplaySounds} onCheckedChange={onAutoplaySoundsChange} />
              </label>
              {/* The session's header has no room for it on a phone. */}
              {openFeedback ? <EditMenuRow
                className="sm:hidden"
                icon={MessageSquareText}
                label="Feedback"
                onClick={() => {
                  closeDialog();
                  // The mode returns the focus to the element that held it when it opened.
                  returnFocusRef?.current?.focus({ preventScroll: true });
                  openFeedback();
                }}
              /> : null}
            </div>
          </section>

        </div>
      </div>
    </div>
  );

  return typeof document === "undefined" ? overlay : createPortal(overlay, document.body);
}
