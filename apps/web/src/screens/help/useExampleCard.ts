import React from "react";
import type { ReviewRating } from "#core/coreTypes.ts";
import { cardAfter, EXAMPLE_ANSWERS, type CardMoment, type Outcome } from "./exampleSchedule.ts";

export const MAX_ANSWERS = 5;

export interface Example {
  answers: readonly ReviewRating[];
  /** The card as it is due after `answers`. */
  moment: CardMoment;
  /** The rating being previewed; it joins `answers` only with `advance`. */
  rating: ReviewRating;
  outcome: Outcome;
  next: CardMoment;
  rate: (rating: ReviewRating) => void;
  advance: () => void;
  stepBack: () => void;
}

/** The example card the three steps share. */
export function useExampleCard(): Example {
  const [{ answers, rating }, setState] = React.useState<{ answers: readonly ReviewRating[]; rating: ReviewRating }>({ answers: EXAMPLE_ANSWERS, rating: "good" });
  const moment = React.useMemo(() => cardAfter(answers), [answers]);
  const next = React.useMemo(() => cardAfter([...answers, rating]), [answers, rating]);
  return {
    answers, rating, moment, next,
    outcome: moment.outcomes[rating],
    rate: (chosen) => setState({ answers, rating: chosen }),
    advance: () => setState({ answers: [...answers, rating], rating: "good" }),
    stepBack: () => setState({ answers: answers.slice(0, -1), rating: answers.at(-1)! }),
  };
}
