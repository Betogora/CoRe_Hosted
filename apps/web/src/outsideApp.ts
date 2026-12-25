import type { DailyReviewProgressSummary } from "#core/reviewService.ts";
import type { DailyLearningPlan } from "#core/libraryModel.ts";
import { describeDailyGoal, countCardsLeft } from "./dailyGoal.ts";
import type { LearnReminder } from "./learnReminders.ts";
import type { PomodoroTimer } from "./pomodoroTimer.ts";

/** The daily goal on the home screen; valid until the learning day ends. */
export interface TodayStatus {
  status: DailyLearningPlan["status"];
  count: string;
  label: string;
  progress: string;
  /** Milliseconds since 1970. */
  until: number;
}

/** What was left running: a study session, the learning timer or both. */
export interface LiveLearning {
  title: string;
  text: string | null;
  /** Null for sessions without a deck of their own. */
  cards: { left: number; done: number; total: number } | null;
  /** Milliseconds since 1970; null while no timer runs. */
  timerEndsAt: number | null;
  deckId: string | null;
}

export interface OutsideContent {
  reminders: LearnReminder[];
  /** Null takes the numbers of the account away, absence leaves them as they are. */
  today?: TodayStatus | null;
  live: LiveLearning | null;
  /** The number at the app icon; absence leaves it as it is, 0 removes it. */
  iconCount?: number;
}

export interface LaunchTarget {
  view: "learn" | "create";
  deckId?: string;
}

const SWITCH_KEYS = { live: "core.liveLearning.v1", iconCount: "core.appIconCount.v1" } as const;
export type OutsideSwitch = keyof typeof SWITCH_KEYS;

export const isOutsideSwitchOn = (key: OutsideSwitch) => window.localStorage.getItem(SWITCH_KEYS[key]) !== "off";

export function storeOutsideSwitch(key: OutsideSwitch, on: boolean) {
  if (on) window.localStorage.removeItem(SWITCH_KEYS[key]);
  else window.localStorage.setItem(SWITCH_KEYS[key], "off");
}

const formatCount = (count: number) => count.toLocaleString("de-DE");

export function describeToday(plan: DailyLearningPlan, until: number): TodayStatus | null {
  if (!plan.sessions.length) return null;
  const { count, label } = describeDailyGoal(plan);
  return {
    status: plan.status, count: formatCount(count), label, until,
    progress: `${formatCount(plan.progress.completedTodayCount)} / ${formatCount(plan.progress.total)}`,
  };
}

/** `progress` is null for a session without a deck of its own, whose cards nobody counts from outside. */
export function describeLiveLearning(session: { deckId: string; title: string; progress: DailyReviewProgressSummary | null } | null, timer: PomodoroTimer | null, now: number): LiveLearning | null {
  const timerEndsAt = timer && timer.pausedAt === undefined && timer.endsAt > now ? timer.endsAt : null;
  const left = session?.progress ? countCardsLeft(session.progress) : null;
  if (!session || left === 0) return timerEndsAt === null ? null : { title: "Lerntimer", text: null, cards: null, timerEndsAt, deckId: null };
  const cards = session.progress && left !== null ? { left, done: session.progress.completedTodayCount, total: session.progress.total } : null;
  return {
    title: session.title,
    text: cards && `Noch ${formatCount(cards.left)} von ${formatCount(cards.total)} ${cards.total === 1 ? "Karte" : "Karten"}`,
    cards, timerEndsAt, deckId: session.deckId,
  };
}
