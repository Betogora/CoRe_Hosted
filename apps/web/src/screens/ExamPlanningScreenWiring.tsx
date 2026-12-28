import { useAppServices } from "../useAppServices.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { ExamPlanningScreen } from "./ExamPlanningScreen.tsx";

export function ExamPlanningScreenWiring() {
  const { navigation, clock, studyStart, studyPreparation, deckCommands, hydration, learningContent } = useAppServices();
  const state = useWorkspaceValue((snapshot) => snapshot.state);
  if (!state) return null;
  return (
    <ExamPlanningScreen
      state={state}
      now={clock.learningNow}
      onLoadPlanningData={studyPreparation.loadExamPlanningData}
      onSetDeckCoreMode={deckCommands.setDeckCoreMode}
      onSavePlanning={deckCommands.saveExamPlanning}
      onSaveTasks={deckCommands.saveExamTasks}
      onStartUnit={studyStart.startExamUnit}
      onLoadSummaryAvailability={learningContent.hasSummaries}
      onLoadLocalCardIds={hydration.listLocalCardIds}
      onDraftStateChange={navigation.handleExamDraftStateChange}
      onCreateDeck={() => navigation.navigateToView("neue-karten")}
    />
  );
}
