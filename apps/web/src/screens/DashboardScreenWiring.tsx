import React from "react";
import { currentLearningDay } from "../dashboardWidgets.ts";
import { rankFrequentDeckIds } from "#core/uiPreferences.ts";
import { useAppServices } from "../useAppServices.ts";
import { useLearningContent } from "../useLearningContent.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { DashboardScreen } from "./DashboardScreen.tsx";

export function DashboardScreenWiring() {
  const { navigation, clock, pomodoro, studyStart, studyPreparation, deckCommands, importCommands, hydration } = useAppServices();
  const learningContent = useLearningContent();
  const state = useWorkspaceValue((snapshot) => snapshot.state);
  const profile = state?.profile;
  // learningNow ticks, so a new learning day re-reads the study days.
  const frequentDeckIds = React.useMemo(() => profile ? rankFrequentDeckIds(profile.uiPreferences.dashboardStudyDays, currentLearningDay(profile)) : [], [clock.learningNow, profile]);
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
        const { createWorldCapitalsImportGraph } = await import("../fixtures/worldCapitals.ts");
        const { decks } = await importCommands.commitImport(createWorldCapitalsImportGraph(), { onMedia: async () => {} });
        navigation.navigateToView("lernen");
        return decks;
      }}
      frequentDeckIds={frequentDeckIds}
      onSetPinnedDeckIds={deckCommands.saveDashboardPins}
      onStartExamUnit={studyStart.startExamUnit}
      onLoadExamPlanningData={studyPreparation.loadExamPlanningData}
      onLoadExamSummaryAvailability={learningContent.hasSummaries}
      onLoadExamLocalCardIds={hydration?.listLocalCardIds}
      onSaveExamTasks={deckCommands.saveExamTasks}
    />
  );
}
