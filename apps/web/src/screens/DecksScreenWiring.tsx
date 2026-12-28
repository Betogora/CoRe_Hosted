import { createStudyRoute } from "../appNavigation.ts";
import type { Card, Note } from "#core/coreTypes.ts";
import { useAppServices } from "../useAppServices.ts";
import { useWorkspaceStore, useWorkspaceValue } from "../useWorkspaceStore.ts";
import { DecksScreen } from "./DecksScreen.tsx";
import { useDeckDeletion } from "./useDeckDeletion.ts";
import { useDeckPractice } from "./useDeckPractice.tsx";
import { useDeckVariants } from "./useDeckVariants.ts";

export function DecksScreenWiring() {
  const { navigation, settings, clock, studyStart, cardCommands, cardEditorServices, deckCommands, variantBatch, hydration, mediaStore, learningContent } = useAppServices();
  const workspaceStore = useWorkspaceStore();
  const state = useWorkspaceValue((snapshot) => snapshot.state);
  const { focusedDeckId, selectedCardId, deckContent, deckContentTab, cardEditorTab, cardEditorReturnContext, cardQuery, navigateToRoute, navigateToView, navigateToViewNow } = navigation;
  const deckPractice = useDeckPractice();
  const deckVariants = useDeckVariants();
  const deleteDeck = useDeckDeletion();
  if (!state) return null;
  const learningContentAccount = learningContent.account();
  return (
    <>
      <DecksScreen
        decks={state.decks}
        onStartDeck={studyStart.startDeck}
        onPracticeDeck={deckPractice.practiceDeck}
        deckVariants={deckVariants}
        contentDeckId={deckContent ? focusedDeckId : null}
        contentTab={deckContentTab}
        cardQuery={cardQuery}
        onSearchAllCards={(query) => navigateToView("kartenstapel", { cardQuery: query })}
        onOpenDeckContent={(deckId, tab = "children") => navigateToViewNow("kartenstapel", { focusedDeckId: deckId, deckContent: true, deckContentTab: tab })}
        learningContentAccount={learningContentAccount}
        onGenerateSummary={learningContent.generateSummary}
        quiz={learningContentAccount ? { account: learningContentAccount, onGenerateQuiz: learningContent.generateQuiz, onAskHelp: cardCommands.askCardHelp, onSaveCard: cardCommands.saveManualNote } : undefined}
        onRequestCardPage={cardCommands.requestCardPage}
        now={clock.learningNow}
        dayStartHour={clock.globalSchedulerPreferences.dayStartHour}
        learnAheadMinutes={clock.globalSchedulerPreferences.learnAheadMinutes}
        timeZone={clock.learningTimeZone}
        mediaStore={mediaStore}
        onSetDeckCoreMode={deckCommands.setDeckCoreMode}
        onSaveNote={cardCommands.saveDeckNote}
        onSetCardStudyState={cardCommands.setCardStudyState}
        onDuplicateNote={cardCommands.duplicateDeckNote}
        onGenerateVariant={cardCommands.generateDeckCardVariant}
        selectionVariants={!variantBatch.running ? {
          count: (cardIds, signal) => variantBatch.count(null, { cardIds }, signal),
          start: ({ deckId, cardIds }) => {
            const deck = workspaceStore.get().state?.decks.find((candidate) => candidate.id === deckId);
            return Boolean(deck && variantBatch.start(deck, { cardIds }));
          },
        } : undefined}
        onRunCardBatch={cardCommands.runDeckCardBatch}
        onPrepareTextReplace={cardCommands.prepareDeckTextReplace}
        onStudyHits={studyStart.startHitSession}
        onListSurplusDuplicateIds={hydration.listSurplusDuplicateIds}
        onLoadPracticeCards={async (cardIds) => (await hydration.openCards(cardIds)).filter((body): body is { card: Card; note: Note } => Boolean(body))}
        onListHitCardIds={(request) => hydration.listCardIds(request)}
        selectedDeckId={focusedDeckId}
        selectedCardId={selectedCardId}
        cardEditorTab={cardEditorTab}
        onCardEditorTabChange={(tab) => navigateToViewNow("kartenstapel", {
          focusedDeckId,
          selectedCardId,
          cardEditorTab: tab,
          deckContent,
          deckContentTab: "cards",
          cardEditorReturnContext: cardEditorReturnContext ?? undefined,
        }, { replace: true })}
        cardEditor={cardEditorServices}
        onSelectDeck={deckContent ? (_deckId, cardId, tab) => navigateToViewNow("kartenstapel", {
          focusedDeckId,
          selectedCardId: cardId,
          cardEditorTab: tab,
          deckContent: true,
          deckContentTab: "cards",
        }) : (deckId, cardId, tab) => navigateToViewNow("kartenstapel", {
          focusedDeckId: deckId || null,
          selectedCardId: deckId && cardId ? cardId : null,
          cardEditorTab: tab,
        })}
        onCloseSelectedCard={cardEditorReturnContext ? () => navigateToRoute(createStudyRoute(
          cardEditorReturnContext.deckId,
          {
            returnContext: cardEditorReturnContext.returnContext,
          },
        ), { replace: true }) : undefined}
        onMoveDeck={deckCommands.moveDeck}
        onDeleteDeck={deleteDeck}
        onOpenLearn={(deckId = null) => navigateToView("lernen", { focusedDeckId: deckId || null })}
        onOpenCardSettings={() => settings.openSettings("lerntag")}
        onDraftStateChange={navigation.handleCardDraftStateChange}
        savedSearches={state.profile.uiPreferences.savedSearches}
        onSavedSearchesChange={deckCommands.saveSearches}
        onOpenDeckSettings={(deckId) => settings.openDeckSettings(deckId)}
      />
      {deckPractice.element}
    </>
  );
}
