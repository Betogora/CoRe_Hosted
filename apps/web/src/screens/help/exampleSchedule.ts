import { createDefaultDeckSettings, createReviewState } from "#core/coreModel.ts";
import type { ReviewRating, ReviewSchedulerState, ReviewState } from "#core/coreTypes.ts";
import { calculateRetrievability, scheduleWithFsrs } from "#core/scheduler.ts";
import { EXAMPLE_CHAINS, EXAMPLE_RETENTIONS, EXAMPLE_VARIANT_THRESHOLDS, runExampleChain } from "#core/schedulerExampleChains.ts";

const DAY_MS = 86_400_000;
const START = Date.parse("2026-08-21T10:00:00.000Z");
const deckSettings = createDefaultDeckSettings();
const RETENTION = deckSettings.schedulerProfile.desiredRetention;

export const TARGET_PERCENT = Math.round(RETENTION * 100);
export const VARIANT_THRESHOLD_DAYS = deckSettings.variantThresholdDays;
const THRESHOLD_INDEX = Math.max(0, EXAMPLE_VARIANT_THRESHOLDS.indexOf(VARIANT_THRESHOLD_DAYS));
export const YEAR_DAYS = 365;

export interface Span { value: string; unit: string }

const NUMBER = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 });
const decimal = (value: number) => NUMBER.format(value);

export function daySpan(days: number): Span {
  if (days >= 730) return { value: decimal(days / YEAR_DAYS), unit: "Jahre" };
  if (days < 1 / 24) return { value: String(Math.round(days * 1440)), unit: "Min." };
  if (days < 1) return { value: String(Math.max(1, Math.round(days * 24))), unit: "Std." };
  const rounded = Math.round(days);
  return { value: String(rounded), unit: rounded === 1 ? "Tag" : "Tage" };
}

/** A span as it stands in a sentence: nominative, or dative after „in“ and „nach“. */
export function spanWords({ value, unit }: Span, dative = false) {
  const one = value === "1";
  const word = unit === "Min." ? (one ? "Minute" : "Minuten") : unit === "Std." ? (one ? "Stunde" : "Stunden") : dative && !one ? `${unit}n` : unit;
  if (dative && one) return unit === "Tag" ? "einem\u00a0Tag" : `einer\u00a0${word}`;
  return `${value}\u00a0${word}`;
}

/** Short form of the study bar and of the axes. */
export const spanText = ({ value, unit }: Span) => `${value}\u00a0${unit}`;

export interface Outcome {
  rating: ReviewRating;
  span: Span;
  dueDays: number;
  durabilityDays: number;
  /** Recall probability in percent, `days` after this answer. */
  recallAt: (days: number) => number;
}

/** Whole days can be longer than the target allows, and the longest interval shorter: the chance on the due date, compared with the target as it is shown. */
export const besideTarget = ({ dueDays, recallAt }: Outcome) => Math.round(recallAt(dueDays)) - TARGET_PERCENT;

export interface CardMoment {
  /** Days since the first contact, as the sum of the pauses shown. */
  day: number;
  /** 0 asks the original, otherwise the number of the variant. */
  variant: number;
  phase: ReviewSchedulerState;
  durabilityDays: number;
  outcomes: Record<ReviewRating, Outcome>;
}

const RATINGS: readonly ReviewRating[] = ["again", "hard", "good", "easy"];
const ALWAYS_GOOD = EXAMPLE_CHAINS[0].ratings;

function outcomeOf(state: ReviewState, rating: ReviewRating, settings: typeof deckSettings): Outcome {
  const next = scheduleWithFsrs(state, rating, { now: state.dueAt, deckSettings: settings });
  const answeredAt = Date.parse(state.dueAt);
  return {
    rating,
    span: next.intervalMinutes === null ? daySpan(next.intervalDays) : { value: String(next.intervalMinutes), unit: "Min." },
    dueDays: (Date.parse(next.dueAt) - answeredAt) / DAY_MS,
    durabilityDays: next.durabilityDays ?? 0,
    recallAt: (days) => days <= 0 ? 100 : calculateRetrievability(next, new Date(answeredAt + days * DAY_MS)) * 100,
  };
}

/** The example card after these answers, at the moment it is due again, computed by CoRe's scheduler. */
export function cardAfter(ratings: readonly ReviewRating[], retention = RETENTION): CardMoment {
  const settings = createDefaultDeckSettings({ schedulerProfile: { desiredRetention: retention } });
  const due = runExampleChain([...ratings, "good"], retention).at(-1)!;
  let state = createReviewState({ dueAt: new Date(START).toISOString() });
  let day = 0;
  for (const rating of ratings) {
    const next = scheduleWithFsrs(state, rating, { now: state.dueAt, deckSettings: settings });
    day += Math.round((Date.parse(next.dueAt) - Date.parse(state.dueAt)) / DAY_MS);
    state = next;
  }
  return {
    day,
    variant: due.variants[THRESHOLD_INDEX],
    phase: due.phaseBefore,
    durabilityDays: state.durabilityDays ?? 0,
    outcomes: Object.fromEntries(RATINGS.map((rating) => [rating, outcomeOf(state, rating, settings)])) as Record<ReviewRating, Outcome>,
  };
}

export interface GoodContact { span: Span; days: number; day: number; variant: number; durabilityDays: number; variants: readonly number[] }

/** A new card always answered „Gut“ with the default settings: when it returns and which question it then asks. */
export const GOOD_CONTACTS: readonly GoodContact[] = (() => {
  const chain = runExampleChain(ALWAYS_GOOD, RETENTION);
  return chain.slice(1, 6).map((contact, index) => {
    const previous = chain[index];
    return {
      span: previous.intervalMinutes === null ? daySpan(previous.intervalDays) : { value: String(previous.intervalMinutes), unit: "Min." },
      days: contact.day - previous.day,
      day: contact.day,
      variant: contact.variants[THRESHOLD_INDEX],
      durabilityDays: previous.durabilityDays,
      variants: contact.variants,
    };
  });
})();

/** Where the example starts: answered „Gut“ three times. */
export const EXAMPLE_ANSWERS: readonly ReviewRating[] = ["good", "good", "good"];

export const THRESHOLDS = EXAMPLE_VARIANT_THRESHOLDS;

/** Repetitions of the first year after the first day, per target. */
export const YEARS_BY_TARGET = EXAMPLE_RETENTIONS.map((retention) => ({
  percent: Math.round(retention * 100),
  days: runExampleChain(Array<ReviewRating>(12).fill("good"), retention).map(({ day }) => day).filter((day) => day >= 1 && day <= YEAR_DAYS),
}));
