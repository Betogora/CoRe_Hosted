import { useAppServices } from "../useAppServices.ts";
import { useLearningContent } from "../useLearningContent.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { ExamPlanningScreen } from "./ExamPlanningScreen.tsx";

export function ExamPlanningScreenWiring() {
  const { navigation, clock, studyStart, studyPreparation, deckCommands, requestDeckCoreMode, hydration } = useAppServices();
  const learningContent = useLearningContent();
  const state = useWorkspaceValue((snapshot) => snapshot.state);
  if (!state) return null;
  return (
    <ExamPlanningScreen
      state={state}
      now={clock.learningNow}
      onLoadPlanningData={studyPreparation.loadExamPlanningData}
      onSetDeckCoreMode={requestDeckCoreMode}
      onSavePlanning={deckCommands.saveExamPlanning}
      onSaveTasks={deckCommands.saveExamTasks}
      onStartUnit={studyStart.startExamUnit}
      onLoadSummaryAvailability={learningContent.hasSummaries}
      onLoadLocalCardIds={hydration?.listLocalCardIds}
      onDraftStateChange={navigation.handleExamDraftStateChange}
    />
  );
}
