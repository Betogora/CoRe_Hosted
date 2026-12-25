import React from "react";
import { getLearningDayRange } from "#core/learningDay.ts";
import { getGlobalSchedulerPreferences } from "#core/learningProfiles.ts";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import type { WorkspaceRepository } from "#data/workspaceRepository.ts";
import { countCardsLeft } from "./dailyGoal.ts";
import { planLearnReminders, readReminderTime } from "./learnReminders.ts";
import { describeLiveLearning, describeToday, isOutsideSwitchOn, type LaunchTarget, type OutsideContent } from "./outsideApp.ts";
import { platform } from "./platform.ts";
import type { PomodoroTimer } from "./pomodoroTimer.ts";
import { useStableCallback } from "./ui/useStableCallback.ts";
import type { useNavigationGuard } from "./useNavigationGuard.ts";
import type { useStudySession } from "./useStudySession.ts";
import type { useStudyStart } from "./useStudyStart.ts";

/** Counted anew: during a study session the store keeps the numbers from its start. */
async function countToday(repository: WorkspaceRepository) {
  const { decks, profile } = repository.getShellState();
  const now = new Date(), timeZone = profile.timezone || undefined, { dayStartHour, learnAheadMinutes } = getGlobalSchedulerPreferences(profile);
  const { summaries } = await repository.listDeckSummaries({ now: now.toISOString(), timeZone, dayStartHour, learnAheadMinutes });
  const { dailyLearningPlan, rows } = createDeckLibraryModel(decks, { now, timeZone, dayStartHour, learnAheadMinutes, deckSummaries: summaries });
  return { now, plan: dailyLearningPlan, rows, learningDay: { timeZone, dayStartHour } };
}

interface OutsideAppContext {
  repository: WorkspaceRepository | null;
  ready: boolean;
  navigation: Pick<ReturnType<typeof useNavigationGuard>, "studyRequest" | "navigateToView" | "navigateToViewNow" | "leaveDraft">;
  startDeck: ReturnType<typeof useStudyStart>["startDeck"];
  study: Pick<ReturnType<typeof useStudySession>, "decks" | "finishedRef">;
  timer: PomodoroTimer | null;
}

/** Keeps what the device shows of learning while the app is in the background, and follows the taps on it. */
export function useOutsideApp({ repository, ready, navigation, startDeck, study, timer }: OutsideAppContext) {
  const describe = useStableCallback(async (current: WorkspaceRepository): Promise<OutsideContent> => {
    const deck = study.finishedRef.current ? null : study.decks?.find((candidate) => candidate.id === navigation.studyRequest?.deckId);
    const { now, plan, rows, learningDay } = await countToday(current);
    const time = readReminderTime();
    const session = deck ? { deckId: deck.id, title: deck.name, progress: rows.find((row) => row.id === deck.id)?.dailyLearningSession.progress ?? null } : null;
    return {
      reminders: time ? planLearnReminders(time, plan, now, learningDay) : [],
      today: describeToday(plan, getLearningDayRange(now, learningDay)?.end ?? now.getTime()),
      live: isOutsideSwitchOn("live") ? describeLiveLearning(session, timer, now.getTime()) : null,
      iconCount: isOutsideSwitchOn("iconCount") ? countCardsLeft(plan.progress) : 0,
    };
  });

  const open = useStableCallback(async (target: LaunchTarget) => {
    if (target.view === "create") {
      navigation.navigateToView("neue-karten", { creationMethod: "manual" });
      return;
    }
    const { studyRequest } = navigation;
    const running = studyRequest && !study.finishedRef.current && (!study.decks || study.decks.some((deck) => deck.id === studyRequest.deckId));
    if (running || !repository) return;
    const { decks } = repository.getShellState();
    const deckId = decks.some((deck) => deck.id === target.deckId) ? target.deckId : (await countToday(repository)).plan.firstStartableDeckId;
    navigation.leaveDraft(() => {
      // A session that has ended is left first, also for the same deck.
      if (studyRequest || !deckId) navigation.navigateToViewNow("uebersicht");
      if (deckId) startDeck({ id: deckId });
    });
  });

  React.useEffect(() => {
    const { outside } = platform;
    if (!ready || !repository || !outside) return undefined;
    let active = true;
    const update = async () => {
      try {
        const { hidden } = document;
        const content = hidden ? await describe(repository) : { reminders: [], live: null };
        // Whoever is back or signed out by now has cleared everything already.
        if (active && document.hidden === hidden) await outside.show(content);
      } catch (error) {
        console.warn("Anzeigen außerhalb der App nicht aktualisiert.", error);
      }
    };
    const follow = () => void update();
    follow();
    document.addEventListener("visibilitychange", follow);
    const unsubscribe = outside.onOpened((target) => void open(target));
    return () => {
      document.removeEventListener("visibilitychange", follow);
      unsubscribe();
      active = false;
    };
  }, [describe, open, ready, repository]);
}
