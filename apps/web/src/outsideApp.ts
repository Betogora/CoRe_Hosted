import type { DailyReviewProgressSummary } from "#core/reviewService.ts";
import { countCardsLeft } from "./dailyGoal.ts";
import type { HomeWidgets } from "./homeWidgets.tsx";
import type { LearnReminder } from "./learnReminders.ts";
import type { PomodoroTimer } from "./pomodoroTimer.ts";

/** What was left running: a study session, the learning timer or both. */
export interface LiveLearning {
  title: string;
  text: string | null;
  /** Null for sessions without a deck of their own. */
  cards: { left: number; done: number; total: number } | null;
  /** Null without a learning timer; the device pauses, resumes and resets it on its own. */
  timer: PomodoroTimer | null;
  deckId: string | null;
}

export interface OutsideContent {
  reminders: LearnReminder[];
  /** Null takes the numbers of the account away, absence leaves them as they are. */
  widgets?: HomeWidgets | null;
  live: LiveLearning | null;
  /** The number at the app icon; absence leaves it as it is, 0 removes it. */
  iconCount?: number;
}

export interface LaunchTarget {
  view: "learn" | "create" | "exam" | "exams" | "statistics";
  deckId?: string;
  examId?: string;
}

/** What a button of the live notification did to the timer with this id. */
export interface TimerChange {
  id: string;
  timer: PomodoroTimer | null;
}

export const HOME_WIDGETS = [
  { id: "today", label: "Heute" },
  { id: "decks", label: "Angepinnte Stapel" },
  { id: "exam", label: "Nächste Prüfung" },
  { id: "streak", label: "Lernserie" },
] as const;
export type HomeWidgetId = (typeof HOME_WIDGETS)[number]["id"];

const SWITCH_KEYS = { live: "core.liveLearning.v1", iconCount: "core.appIconCount.v1" } as const;
export type OutsideSwitch = keyof typeof SWITCH_KEYS;

export const isOutsideSwitchOn = (key: OutsideSwitch) => window.localStorage.getItem(SWITCH_KEYS[key]) !== "off";

export function storeOutsideSwitch(key: OutsideSwitch, on: boolean) {
  if (on) window.localStorage.removeItem(SWITCH_KEYS[key]);
  else window.localStorage.setItem(SWITCH_KEYS[key], "off");
}

const QUIET_KEY = "core.quietTimer.v1";

/** Whether the device keeps still while the learning timer runs; off until the person wants it. */
export const isQuietTimerOn = () => window.localStorage.getItem(QUIET_KEY) === "on";

export function storeQuietTimer(on: boolean) {
  if (on) window.localStorage.setItem(QUIET_KEY, "on");
  else window.localStorage.removeItem(QUIET_KEY);
}

const TIMER_QUESTIONS_KEY = "core.timerQuestions.v1";

/** The one question that belongs to this start of the learning timer; the same timer never asks again, also after a restart. */
export function takeTimerQuestion(timerId: string, storage: Pick<Storage, "getItem" | "setItem"> = window.localStorage): "notifications" | "quiet" | null {
  const [asked = "0", lastId] = (storage.getItem(TIMER_QUESTIONS_KEY) ?? "").split(" ");
  const count = Number(asked) || 0;
  if (count >= 2 || lastId === timerId) return null;
  storage.setItem(TIMER_QUESTIONS_KEY, `${count + 1} ${timerId}`);
  return count === 0 ? "notifications" : "quiet";
}

const formatCount = (count: number) => count.toLocaleString("de-DE");

/** `progress` is null for a session without a deck of its own, whose cards nobody counts from outside. */
export function describeLiveLearning(session: { deckId: string; title: string; progress: DailyReviewProgressSummary | null } | null, storedTimer: PomodoroTimer | null, now: number): LiveLearning | null {
  const timer = storedTimer && (storedTimer.pausedAt !== undefined || storedTimer.endsAt > now) ? storedTimer : null;
  const left = session?.progress ? countCardsLeft(session.progress) : null;
  if (!session || left === 0) return timer && timer.pausedAt === undefined ? { title: "Lerntimer", text: null, cards: null, timer, deckId: null } : null;
  const cards = session.progress && left !== null ? { left, done: session.progress.completedTodayCount, total: session.progress.total } : null;
  return {
    title: session.title,
    text: cards && `Noch ${formatCount(cards.left)} von ${formatCount(cards.total)} ${cards.total === 1 ? "Karte" : "Karten"}`,
    cards, timer, deckId: session.deckId,
  };
}
