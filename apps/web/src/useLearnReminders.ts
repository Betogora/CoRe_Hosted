import React from "react";
import { getGlobalSchedulerPreferences } from "#core/learningProfiles.ts";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import type { WorkspaceRepository } from "#data/workspaceRepository.ts";
import { planLearnReminders, readReminderTime } from "./learnReminders.ts";
import { platform } from "./platform.ts";

/** Counted anew: during a study session the store keeps the numbers from its start. */
async function planFor(repository: WorkspaceRepository) {
  const time = readReminderTime();
  const { decks, profile } = repository.getShellState();
  if (!time) return [];
  const now = new Date(), timeZone = profile.timezone || undefined, { dayStartHour, learnAheadMinutes } = getGlobalSchedulerPreferences(profile);
  const { summaries } = await repository.listDeckSummaries({ now: now.toISOString(), timeZone, dayStartHour, learnAheadMinutes });
  const { dailyLearningPlan } = createDeckLibraryModel(decks, { now, timeZone, dayStartHour, learnAheadMinutes, deckSummaries: summaries });
  return planLearnReminders(time, dailyLearningPlan, now, { timeZone, dayStartHour });
}

/** Reminders exist only while the installed app is closed or in the background, so none interrupts learning. */
export function useLearnReminders(repository: WorkspaceRepository | null, ready: boolean) {
  React.useEffect(() => {
    const { reminders } = platform;
    if (!ready || !repository || !reminders) return undefined;
    const update = async () => {
      try {
        const { hidden } = document;
        const planned = hidden ? await planFor(repository) : [];
        // Whoever is back by now has cleared the reminders already.
        if (document.hidden === hidden) await reminders.replace(planned);
      } catch (error) {
        console.warn("Lernerinnerungen nicht geplant.", error);
      }
    };
    const follow = () => void update();
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => document.removeEventListener("visibilitychange", follow);
  }, [ready, repository]);
}
