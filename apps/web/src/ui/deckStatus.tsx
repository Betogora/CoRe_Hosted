import type { CSSProperties } from "react";
import { Check, Play } from "lucide-react";
import type { DeckLibraryRow } from "#core/libraryModel.ts";
import { LEARNING_STATUS_UI } from "./learningStatusUi.ts";

type DeckSummary = DeckLibraryRow["summary"];

export const DECK_COUNT_DEFINITIONS = [
  { ...LEARNING_STATUS_UI.new, valueKey: "newCards", metric: "new" },
  { ...LEARNING_STATUS_UI.inProgress, valueKey: "inProgressCards", metric: "in-progress" },
  { ...LEARNING_STATUS_UI.due, valueKey: "dueCards", metric: "due" },
] as const;

export function hasDeckWork(summary: DeckSummary) {
  return DECK_COUNT_DEFINITIONS.some((count) => summary[count.valueKey] > 0);
}

export function DeckDone({ className = "" }: { className?: string }) {
  return <span className={`core-deck-status ${className}`.trim()} data-done="true"><Check size={14} aria-hidden="true" />Erledigt</span>;
}

/** What waits today, without zeros; a deck with nothing waiting says so in words. */
export function DeckStatus({ summary, path, large = false }: {
  summary: DeckSummary;
  path: string;
  large?: boolean;
}) {
  const counts = DECK_COUNT_DEFINITIONS.filter((count) => summary[count.valueKey] > 0);
  if (!counts.length) {
    return summary.totalCards
      ? <DeckDone />
      : <p className="core-deck-status" data-empty="true">Keine Karten</p>;
  }
  return (
    <dl className="core-deck-status" data-large={large || undefined} aria-label={`Lernstand für ${path}`}>
      {counts.map((count) => (
        <div key={count.metric} data-deck-count={count.metric} style={{ "--core-deck-count-color": count.color } as CSSProperties}>
          <dt>{count.label}</dt>
          <dd>{summary[count.valueKey]}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Shares of today's cards in the status colours; the figures stand in `DeckStatus`. */
export function DeckStatusBar({ summary }: { summary: DeckSummary }) {
  return (
    <div className="core-deck-status-bar" aria-hidden="true">
      {DECK_COUNT_DEFINITIONS.filter((count) => summary[count.valueKey] > 0).map((count) => (
        <i key={count.metric} style={{ flexGrow: summary[count.valueKey], backgroundColor: count.color }} />
      ))}
    </div>
  );
}

export function DeckPlayButton({ path, onStudy }: { path: string; onStudy: () => void }) {
  return (
    <button type="button" className="core-action-primary core-play-button core-play-button-soft" aria-label={`${path} lernen`} onClick={onStudy}>
      <Play size={16} fill="currentColor" aria-hidden="true" />
    </button>
  );
}
