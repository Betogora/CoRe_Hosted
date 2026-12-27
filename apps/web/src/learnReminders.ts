import type { DailyLearningPlan } from "#core/libraryModel.ts";
import { getLearningDayKey, type LearningDayOptions } from "#core/learningDay.ts";
import { countCardsLeft } from "./dailyGoal.ts";

export interface LearnReminder {
  /** Milliseconds since 1970. */
  at: number;
  text: string;
  /** The cards left, where known. */
  count?: number;
}

export const DEFAULT_REMINDER_TIME = "18:00";
/** Whoever stays away longer is not reminded any more. */
const REMINDER_DAYS = 7;
const STORAGE_KEY = "core.learnReminder.v1";

/** `HH:MM` in the time of the device; null while the reminder is off. */
export function readReminderTime(): string | null {
  const time = window.localStorage.getItem(STORAGE_KEY);
  return time && /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null;
}

export function storeReminderTime(time: string | null) {
  if (time === null) window.localStorage.removeItem(STORAGE_KEY);
  else window.localStorage.setItem(STORAGE_KEY, time);
}

/** The cards left are known for the learning day of `plan` only; nobody counts the days after it while the app is closed. */
export function planLearnReminders(time: string, plan: DailyLearningPlan, now: Date, learningDay: LearningDayOptions): LearnReminder[] {
  if (!plan.sessions.length) return [];
  const [hours, minutes] = time.split(":").map(Number);
  const left = countCardsLeft(plan.progress);
  return Array.from({ length: REMINDER_DAYS + 1 }, (_, day) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, hours, minutes))
    .filter((at) => at > now)
    .slice(0, REMINDER_DAYS)
    .flatMap((at) => {
      if (getLearningDayKey(at, learningDay) !== plan.dateKey) return [{ at: at.getTime(), text: "Schau, welche Karten heute dran sind." }];
      return left ? [{ at: at.getTime(), text: left === 1 ? "Heute noch 1 Karte." : `Heute noch ${left.toLocaleString("de-DE")} Karten.`, count: left }] : [];
    });
}
