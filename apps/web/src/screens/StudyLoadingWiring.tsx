import { reviewReturnContextToViewRoute } from "../appNavigation.ts";
import { useAppServices } from "../useAppServices.ts";
import { useStudySessionPlan } from "../useStudySessionPlan.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { StudyLoadingScreen } from "./StudyLoadingScreen.tsx";

/** For a start over the page it began on, and for an opened study route until its cards and code are there. */
export function StudyLoadingWiring() {
  const { navigation: { studyRequest, navigateToRoute }, studyStart: { startingStudy, cancelStudyStart }, clock } = useAppServices();
  const deckId = startingStudy?.deckId ?? studyRequest?.deckId;
  const deck = useWorkspaceValue((snapshot) => snapshot.state?.decks.find((candidate) => candidate.id === deckId));
  return (
    <StudyLoadingScreen
      title={startingStudy?.title ?? deck?.name ?? ""}
      progress={useStudySessionPlan(deckId, clock)?.progress}
      hasSummary={Boolean(deck)}
      historyEntry={!studyRequest}
      onCancel={() => studyRequest ? navigateToRoute(reviewReturnContextToViewRoute(studyRequest.returnContext), { replace: true }) : cancelStudyStart()}
    />
  );
}
