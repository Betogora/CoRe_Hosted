import type { DailyLearningPlan } from "#core/libraryModel.ts";

/** Cards left today, those answered already excluded. */
export function countCardsLeft({ newCount, inProgressCount, dueCount }: Pick<DailyLearningPlan["progress"], "newCount" | "inProgressCount" | "dueCount">) {
  return newCount + inProgressCount + dueCount;
}

/** The daily goal in words, the same on `Heute` and on the home screen of the device. */
export function describeDailyGoal({ status, progress }: Pick<DailyLearningPlan, "status" | "progress">) {
  const count = status === "achieved" ? progress.completedTodayCount : countCardsLeft(progress);
  const one = count === 1;
  const label = status === "achieved" ? `${one ? "Karte" : "Karten"} gelernt.`
    : status === "waiting" ? `${one ? "Karte kommt" : "Karten kommen"} später wieder.`
      : `${one ? "Karte" : "Karten"} noch heute`;
  return { count, label };
}
