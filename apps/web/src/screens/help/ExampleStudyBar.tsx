import type { ReviewRating } from "#core/coreTypes.ts";
import { formatReviewIntervalLabel, ratingButtons } from "../screenConstants.ts";
import { spanText, type Outcome, type Span } from "./exampleSchedule.ts";

export const RATINGS = ratingButtons.map(({ key }) => key as ReviewRating);
export const ratingLabel = (rating: ReviewRating) => ratingButtons.find(({ key }) => key === rating)!.label;
export const ratingTone = (rating: ReviewRating) => ratingButtons.find(({ key }) => key === rating)!.className;

/** A pause in the words of the rating buttons. */
export const intervalLabel = (span: Span) => formatReviewIntervalLabel(spanText(span).replace("\u00a0Min.", " Min."));

/** The action bar of the study session, set into the page; the ring around the chosen rating is the only addition. */
export function StudyBar({ outcomes, selected, onRate }: { outcomes: Record<ReviewRating, Outcome>; selected: ReviewRating; onRate: (rating: ReviewRating) => void }) {
  return (
    <div className="core-study-action-bar core-help-study-bar" role="group" aria-label="Antwort bewerten">
      <div className="grid grid-cols-4 gap-1">
        {RATINGS.map((rating) => {
          const label = ratingLabel(rating);
          const interval = intervalLabel(outcomes[rating].span);
          return (
            <button key={rating} type="button" aria-pressed={selected === rating} aria-label={`Bewertung ${label}: ${interval}`} onClick={() => onRate(rating)} className={`core-rating-button ${ratingTone(rating)}`}>
              <span className="core-rating-dot" aria-hidden="true" />
              <span className="core-rating-text">
                <span className="core-control-label">{label}</span>
                <span className="core-caption font-medium tabular-nums">{interval}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
