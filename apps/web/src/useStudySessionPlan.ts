import React from "react";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import type { useLearningClock } from "./useLearningClock.ts";
import { useWorkspaceValue } from "./useWorkspaceStore.ts";

/** The plan a session starts from; deck counts stay as they were at the start until a new learning day begins. */
export function useStudySessionPlan(deckId: string | undefined, clock: Pick<ReturnType<typeof useLearningClock>, "learningNow" | "learningDayKey" | "learningTimeZone" | "globalSchedulerPreferences">) {
  const { learningNow, learningDayKey, learningTimeZone, globalSchedulerPreferences } = clock;
  const decks = useWorkspaceValue((snapshot) => snapshot.state?.decks);
  const deckSummaries = useWorkspaceValue((snapshot) => deckId ? snapshot.deckSummaries : undefined);
  return React.useMemo(() => {
    const session = deckId && decks && deckSummaries?.has(deckId)
      ? createDeckLibraryModel(decks, {
          now: learningNow,
          dayStartHour: globalSchedulerPreferences.dayStartHour,
          learnAheadMinutes: globalSchedulerPreferences.learnAheadMinutes,
          timeZone: learningTimeZone,
          deckSummaries,
        }).rows.find((row) => row.id === deckId)?.dailyLearningSession
      : null;
    return session ? { progress: session.progress, initialCardCount: session.startableCount } : undefined;
    // `learningNow` moves with every sync; the plan only needs the learning day.
  }, [globalSchedulerPreferences, learningDayKey, learningTimeZone, decks, deckSummaries, deckId]);
}
