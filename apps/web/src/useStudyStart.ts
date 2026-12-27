import React from "react";
import { createReviewReturnContext, createStudyRoute, createViewRoute, reviewReturnContextToViewRoute } from "./appNavigation.ts";
import { currentLearningDay } from "./dashboardWidgets.ts";
import { EXAM_SESSION_DECK_ID, EXAM_SESSION_NAME } from "#core/examPlanSettings.ts";
import { preloadStudyMode } from "./appFeatureLoading.tsx";
import { cancelFieldTiming, startFieldTiming } from "./fieldTimings.ts";
import { HIT_SESSION_DECK_ID, hitSessionName, type HitStudyOrder } from "#core/hitStudySession.ts";
import type { EmptyStudyStart, StudyPreparationFailure } from "#data/studyPreparation.ts";
import type { Workspace } from "#data/workspace.ts";
import type { useLearningClock } from "./useLearningClock.ts";
import type { useNavigationGuard } from "./useNavigationGuard.ts";
import type { useStudySession } from "./useStudySession.ts";
import { useWorkspaceValue } from "./useWorkspaceStore.ts";

type StudyNavigation = Pick<ReturnType<typeof useNavigationGuard>,
  "studyRequest" | "activeView" | "focusedDeckId" | "selectedCardId" | "deckContent" | "deckContentTab" | "navigateToRoute" | "navigateToViewNow" | "getStudyReturnRoute">;

interface StudyStartContext {
  workspace: Workspace | null;
  session: ReturnType<typeof useStudySession>;
  navigation: StudyNavigation;
  clock: Pick<ReturnType<typeof useLearningClock>, "learningNow" | "getLearningNow">;
}

export function useStudyStart({ workspace, session, navigation, clock }: StudyStartContext) {
  const preparation = workspace?.studyPreparation, deckCommands = workspace?.deckCommands;
  /** The session being prepared while the page it started from still stands. */
  const [startingStudy, setStartingStudy] = React.useState<{ deckId: string; title: string } | null>(null);
  const pendingStart = React.useRef<{ deckId: string; end: () => void } | null>(null);
  const [emptyStudyStart, setEmptyStudyStart] = React.useState<EmptyStudyStart | null>(null);
  const [studyPreparationFailure, setStudyPreparationFailure] = React.useState<StudyPreparationFailure | null>(null);
  const state = useWorkspaceValue((snapshot) => snapshot.state);
  const { studyRequest, activeView, focusedDeckId, selectedCardId, deckContent, deckContentTab, navigateToRoute, navigateToViewNow, getStudyReturnRoute } = navigation;
  const { adopt, reset, setDecks } = session;
  const now = clock.learningNow;

  React.useEffect(() => {
    if (!preparation || !state || !studyRequest) {
      reset();
      return;
    }
    const preparationKey = studyRequest.deckId;
    if (session.preparedKeyRef.current === preparationKey && session.decks) return;
    let active = true;
    void preparation.prepareStart(studyRequest.deckId, now).then((outcome) => {
      if (!active || !outcome) return;
      if (outcome.status === "missing") {
        adopt(outcome.preparation, null);
        return;
      }
      if (outcome.status === "ready") {
        adopt(outcome.preparation, preparationKey);
        return;
      }
      if (outcome.status === "empty") {
        setEmptyStudyStart(outcome.emptyStart);
        setDecks(null);
      } else {
        setStudyPreparationFailure(outcome.failure);
      }
      navigateToRoute(reviewReturnContextToViewRoute(studyRequest.returnContext), { replace: true });
    });
    return () => { active = false; };
  }, [adopt, navigateToRoute, now, preparation, reset, session.decks, setDecks, state, studyRequest]);

  /** Shows the study screen at once. Closing it settles the start; its preparation runs on without effect: `active` is false then. */
  async function runStart(deckId: string, title: string, prepare: (active: () => boolean) => Promise<void>) {
    if (pendingStart.current?.deckId === deckId) return;
    const ended = new Promise<void>((end) => { pendingStart.current = { deckId, end }; });
    const start = pendingStart.current;
    const active = () => pendingStart.current === start;
    setStartingStudy({ deckId, title });
    preloadStudyMode();
    try {
      await Promise.race([prepare(active), ended]);
    } finally {
      if (active()) endStart();
    }
  }

  function endStart() {
    pendingStart.current?.end();
    pendingStart.current = null;
    setStartingStudy(null);
  }

  async function prepareDeckStart(deck: { id: string; }) {
    const currentRoute = getStudyReturnRoute();
    const returnRoute = activeView === "kartenstapel"
      ? createViewRoute("kartenstapel", {
          focusedDeckId: focusedDeckId ?? deck.id,
          selectedCardId,
          deckContent,
          deckContentTab,
        })
      : activeView === "lernen"
        ? createViewRoute("lernen", { focusedDeckId: deck.id })
        : currentRoute;
    const returnContext = createReviewReturnContext(returnRoute, deck.id);
    await runStart(deck.id, state?.decks.find((candidate) => candidate.id === deck.id)?.name ?? "", async (active) => {
      startFieldTiming("core:study_start");
      setStudyPreparationFailure(null);
      const outcome = await preparation?.prepareStart(deck.id, clock.getLearningNow());
      if (!active()) return;
      if (outcome?.status !== "ready") cancelFieldTiming("card-frame");
      if (outcome?.status === "failed") setStudyPreparationFailure(outcome.failure);
      if (outcome?.status === "empty") setEmptyStudyStart(outcome.emptyStart);
      if (outcome?.status !== "ready") return;
      adopt(outcome.preparation, deck.id);
      navigateToRoute(createStudyRoute(deck.id, { returnContext }));
      if (state) deckCommands?.recordDashboardStudyDay(deck.id, currentLearningDay(state.profile));
    });
  }

  function startDeck(deck: { id: string; }) {
    void prepareDeckStart(deck);
  }

  function startAdditionalCards(deckId: string, requestedCount: number): { ok: boolean; message?: string } {
    if (!deckCommands) return { ok: false, message: "Die zusätzlichen Karten konnten nicht geladen werden. Versuche es erneut." };
    const added = deckCommands.addAdditionalNewCards(deckId, requestedCount, clock.getLearningNow());
    if (!added.ok) return added;
    startDeck(added.deck);
    return { ok: true };
  }

  async function startExamUnit(blockId: string | null, examId?: string) {
    const { getExamSummaryTaskDeckId } = await import("#core/examDailyTasks.ts");
    const summaryDeckId = blockId ? getExamSummaryTaskDeckId(blockId) : null;
    if (summaryDeckId) {
      navigateToViewNow("kartenstapel", { focusedDeckId: summaryDeckId, deckContent: true, deckContentTab: "summary" });
      return;
    }
    if (!preparation) return;
    const returnRoute = createViewRoute(activeView === "pruefungen" ? "pruefungen" : "uebersicht");
    await runStart(EXAM_SESSION_DECK_ID, EXAM_SESSION_NAME, async (active) => {
      const prepared = await preparation.prepareExamUnit(blockId, examId);
      if (!active()) return;
      adopt(prepared, EXAM_SESSION_DECK_ID);
      navigateToRoute(createStudyRoute(EXAM_SESSION_DECK_ID, { returnContext: createReviewReturnContext(returnRoute) }));
    });
  }

  async function startHitSession(cardIds: string[], order: HitStudyOrder | "variants") {
    if (!preparation) return;
    await runStart(HIT_SESSION_DECK_ID, hitSessionName(order), async (active) => {
      const prepared = await preparation.prepareHitSession(cardIds, order);
      if (!active()) return;
      adopt(prepared, HIT_SESSION_DECK_ID);
      navigateToRoute(createStudyRoute(HIT_SESSION_DECK_ID, { returnContext: createReviewReturnContext(getStudyReturnRoute()) }));
    });
  }

  return {
    startingStudy,
    cancelStudyStart() {
      cancelFieldTiming("card-frame");
      endStart();
    },
    emptyStudyStart,
    dismissEmptyStudyStart: () => setEmptyStudyStart(null),
    studyPreparationFailure,
    dismissStudyPreparationFailure: () => setStudyPreparationFailure(null),
    startDeck,
    startAdditionalCards,
    startExamUnit,
    startHitSession,
  };
}
