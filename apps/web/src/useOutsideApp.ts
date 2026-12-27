import React from "react";
import { getLearningDayKey, getLearningDayRange } from "#core/learningDay.ts";
import { getGlobalSchedulerPreferences } from "#core/learningProfiles.ts";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import { rankFrequentDeckIds } from "#core/uiPreferences.ts";
import type { Profile } from "#core/coreTypes.ts";
import type { WorkspaceRepository } from "#data/workspaceRepository.ts";
import { countCardsLeft } from "./dailyGoal.ts";
import { currentLearningDay } from "./dashboardWidgets.ts";
import { planLearnReminders, readReminderTime } from "./learnReminders.ts";
import { describeLiveLearning, isOutsideSwitchOn, isQuietTimerOn, type LaunchTarget, type OutsideContent } from "./outsideApp.ts";
import { platform } from "./platform.ts";
import { storeQuickDecks } from "./quickCards.ts";
import type { PomodoroTimer } from "./pomodoroTimer.ts";
import { useToast } from "./ui/feedbackUi.tsx";
import { useStableCallback } from "./ui/useStableCallback.ts";
import type { useNavigationGuard } from "./useNavigationGuard.ts";
import type { useStudySession } from "./useStudySession.ts";
import type { useStudyStart } from "./useStudyStart.ts";

/** Counted anew: during a study session the store keeps the numbers from its start. */
async function countToday(repository: WorkspaceRepository) {
  const { decks, profile } = repository.getShellState();
  const now = new Date(), timeZone = profile.timezone || undefined, { dayStartHour, learnAheadMinutes } = getGlobalSchedulerPreferences(profile);
  const { summaries, studyHeatmap } = await repository.listDeckSummaries({ now: now.toISOString(), timeZone, dayStartHour, learnAheadMinutes });
  const { dailyLearningPlan, rows } = createDeckLibraryModel(decks, { now, timeZone, dayStartHour, learnAheadMinutes, deckSummaries: summaries });
  return { now, plan: dailyLearningPlan, rows, studyHeatmap, learningDay: { timeZone, dayStartHour } };
}

interface OutsideAppContext {
  repository: WorkspaceRepository | null;
  ready: boolean;
  navigation: Pick<ReturnType<typeof useNavigationGuard>, "studyRequest" | "navigateToView" | "navigateToViewNow" | "leaveDraft">;
  studyStart: Pick<ReturnType<typeof useStudyStart>, "startDeck" | "startExamUnit">;
  study: Pick<ReturnType<typeof useStudySession>, "decks" | "finishedRef">;
  timer: PomodoroTimer | null;
}

const rankFrequentDecks = (profile: Profile) => rankFrequentDeckIds(profile.uiPreferences.dashboardStudyDays, currentLearningDay(profile));

function storeDecksForQuickCards(repository: WorkspaceRepository) {
  const { decks, profile } = repository.getShellState();
  storeQuickDecks({ accountId: profile.userId, decks, frequentDeckId: rankFrequentDecks(profile)[0] });
}

/** Keeps what the device shows of learning while the app is in the background, and follows the taps on it. */
export function useOutsideApp({ repository, ready, navigation, studyStart, study, timer }: OutsideAppContext) {
  const showToast = useToast();

  const describe = useStableCallback(async (current: WorkspaceRepository): Promise<OutsideContent> => {
    const deck = study.finishedRef.current ? null : study.decks?.find((candidate) => candidate.id === navigation.studyRequest?.deckId);
    const { now, plan, rows, studyHeatmap, learningDay } = await countToday(current);
    const { describeWidgets } = await import("./homeWidgets.tsx");
    const { decks, profile } = current.getShellState();
    const time = readReminderTime();
    const session = deck ? { deckId: deck.id, title: deck.name, progress: rows.find((row) => row.id === deck.id)?.dailyLearningSession.progress ?? null } : null;
    return {
      reminders: time ? planLearnReminders(time, plan, now, learningDay) : [],
      widgets: describeWidgets({
        plan, rows, decks, heatmap: studyHeatmap,
        pinnedDeckIds: profile.uiPreferences.dashboardPinnedDeckIds,
        frequentDeckIds: rankFrequentDecks(profile),
        examPlanning: getGlobalSchedulerPreferences(profile).examPlanning,
        civilToday: getLearningDayKey(now, { timeZone: learningDay.timeZone })!,
        until: getLearningDayRange(now, learningDay)?.end ?? now.getTime(),
      }),
      live: isOutsideSwitchOn("live") ? describeLiveLearning(session, timer, now.getTime()) : null,
      iconCount: isOutsideSwitchOn("iconCount") ? countCardsLeft(plan.progress) : 0,
    };
  });

  const open = useStableCallback(async (target: LaunchTarget) => {
    if (target.view === "create") {
      navigation.navigateToView("neue-karten", { creationMethod: "manual" });
      return;
    }
    if (target.view === "statistics" || target.view === "exams") {
      navigation.navigateToView(target.view === "exams" ? "pruefungen" : "statistik");
      return;
    }
    if (!repository) return;
    const { decks, profile } = repository.getShellState();
    if (target.view === "exam") {
      const known = getGlobalSchedulerPreferences(profile).examPlanning.exams.some((exam) => exam.id === target.examId);
      navigation.leaveDraft(() => {
        navigation.navigateToViewNow("pruefungen");
        if (known) studyStart.startExamUnit(null, target.examId).catch((error: unknown) => {
          showToast(error instanceof Error ? error.message : "Die Einheit konnte nicht gestartet werden.", { tone: "error" });
        });
      });
      return;
    }
    const { studyRequest } = navigation;
    const running = studyRequest && !study.finishedRef.current && (!study.decks || study.decks.some((deck) => deck.id === studyRequest.deckId));
    if (running) return;
    const deckId = decks.some((deck) => deck.id === target.deckId) ? target.deckId : (await countToday(repository)).plan.firstStartableDeckId;
    navigation.leaveDraft(() => {
      // A session that has ended is left first, also for the same deck.
      if (studyRequest || !deckId) navigation.navigateToViewNow("uebersicht");
      if (deckId) studyStart.startDeck({ id: deckId });
    });
  });

  const quietUntil = timer && timer.pausedAt === undefined ? timer.endsAt : null;
  React.useEffect(() => {
    if (!ready || !platform.outside || (quietUntil !== null && !isQuietTimerOn())) return;
    void platform.outside.setQuiet(quietUntil).catch((error) => console.warn("„Nicht stören“ nicht umgestellt.", error));
  }, [quietUntil, ready]);

  React.useEffect(() => {
    const { outside } = platform;
    if (!ready || !repository || !outside) return undefined;
    let active = true;
    // Also at once: text may be marked in the app itself, or the device may end the app before it is left.
    storeDecksForQuickCards(repository);
    const update = async () => {
      try {
        const { hidden } = document;
        if (hidden) storeDecksForQuickCards(repository);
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
