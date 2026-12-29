import React from "react";
import { currentLearningDay } from "../dashboardWidgets.ts";
import { rankFrequentDeckIds } from "#core/uiPreferences.ts";
import { listHardCards } from "../hardCards.ts";
import { useAppServices } from "../useAppServices.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { DashboardScreen } from "./DashboardScreen.tsx";

export function DashboardScreenWiring() {
  const { navigation, clock, pomodoro, studyStart, studyPreparation, deckCommands, importCommands, hydration, learningContent } = useAppServices();
  const state = useWorkspaceValue((snapshot) => snapshot.state);
  const profile = state?.profile;
  // learningNow ticks, so a new learning day re-reads the study days.
  const frequentDeckIds = React.useMemo(() => profile ? rankFrequentDeckIds(profile.uiPreferences.dashboardStudyDays, currentLearningDay(profile)) : [], [clock.learningNow, profile]);
  // The state renews with every preference; the decks only with their content.
  const decks = useWorkspaceValue((snapshot) => snapshot.state?.decks);
  // Counts by day, so it changes with every answer.
  const studyHeatmap = useWorkspaceValue((snapshot) => snapshot.studyHeatmap);
  const revision = useWorkspaceValue((snapshot) => snapshot.revision);
  const { getLearningNow, learningDayKey, learningTimeZone, globalSchedulerPreferences: { dayStartHour } } = clock;
  const loadStatistics = React.useMemo(
    () => {
      // Two tiles read the same answer; a failed one is asked again.
      let answer: ReturnType<typeof hydration.queryStatistics> | null = null;
      return () => answer ??= hydration.queryStatistics({ period: "30d", deckIds: "all", now: getLearningNow(), timeZone: learningTimeZone, dayStartHour }).catch((error) => { answer = null; throw error; });
    },
    // This asks the server, so only when answers, decks or the learning day change.
    [dayStartHour, decks, getLearningNow, hydration, learningDayKey, learningTimeZone, studyHeatmap],
  );
  const loadHardCards = React.useCallback(
    () => listHardCards(hydration, decks ?? [], { now: getLearningNow(), timeZone: learningTimeZone, dayStartHour }),
    // Read on the device; the revision also counts up once the catalog is complete.
    [dayStartHour, decks, getLearningNow, hydration, learningDayKey, learningTimeZone, revision],
  );
  if (!state) return null;
  return (
    <DashboardScreen
      onResetPomodoro={pomodoro.resetPomodoro}
      onPausePomodoro={() => pomodoro.changePomodoroPause(true)}
      onResumePomodoro={() => pomodoro.changePomodoroPause(false)}
      pomodoroTimer={pomodoro.pomodoroTimer}
      onStartPomodoro={pomodoro.startPomodoro}
      state={state}
      now={clock.learningNow}
      onNavigate={navigation.navigateToView}
      onStartDeck={studyStart.startDeck}
      onStartAdditionalCards={studyStart.startAdditionalCards}
      onCreateDemo={async () => {
        const { decks } = await importCommands.commitImport(await learningContent.sampleDeckGraph(), { onMedia: async () => {} });
        navigation.navigateToView("lernen");
        return decks;
      }}
      frequentDeckIds={frequentDeckIds}
      onSetPinnedDeckIds={deckCommands.saveDashboardPins}
      onStartExamUnit={studyStart.startExamUnit}
      onLoadExamPlanningData={studyPreparation.loadExamPlanningData}
      onLoadExamSummaryAvailability={learningContent.hasSummaries}
      onLoadExamLocalCardIds={hydration.listLocalCardIds}
      onSaveExamTasks={deckCommands.saveExamTasks}
      onLoadStatistics={loadStatistics}
      onLoadHardCards={loadHardCards}
      onStudyCards={(cardIds) => studyStart.startHitSession(cardIds, "list")}
    />
  );
}
