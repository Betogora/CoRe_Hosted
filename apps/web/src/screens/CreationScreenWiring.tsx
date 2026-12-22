import { resolveApkgCreationMethod } from "../apkgImportSession.ts";
import { useAppServices } from "../useAppServices.ts";
import { collectDeckTreeIds } from "#core/coreWorkspace.ts";
import { useLearningContent } from "../useLearningContent.ts";
import { useWorkspaceStore, useWorkspaceValue } from "../useWorkspaceStore.ts";
import { useOnline } from "./cardEditor/useOnline.ts";
import { CreationScreen } from "./CreationScreen.tsx";

export function CreationScreenWiring() {
  const { navigation, studyStart, cardCommands, cardEditorServices, importCommands, importSession, mediaStore, hydration } = useAppServices();
  const learningContent = useLearningContent();
  const store = useWorkspaceStore();
  const online = useOnline();
  const importVariants = useWorkspaceValue((snapshot) => snapshot.importVariants);
  const decks = useWorkspaceValue((snapshot) => snapshot.state?.decks);
  const accountId = useWorkspaceValue((snapshot) => snapshot.state?.profile.userId);
  const { creationMethod, creationDeckId, completedDeckId, completedCount, completionKind, navigateToView, navigateToViewNow } = navigation;
  if (!decks) return null;
  const completedTree = completionKind === "import" && completedDeckId ? collectDeckTreeIds(decks, completedDeckId) : null;
  const preparesVariants = Boolean(hydration) && online && decks.some((deck) => completedTree?.has(deck.id) && deck.deckSettings.coreMode === "on");
  return (
    <CreationScreen
      accountId={accountId}
      importVariants={!preparesVariants ? null : importVariants?.deckId === completedDeckId ? importVariants : { deckId: completedDeckId, total: null, ready: 0, finished: false }}
      decks={decks}
      mediaStore={mediaStore}
      importActions={importCommands}
      apkgImportSession={importSession.session}
      onApkgImportSessionChange={importSession.setSession}
      isApkgImportSessionCurrent={importSession.isCurrent}
      onResetApkgImportSession={importSession.reset}
      pendingFile={importSession.pendingFile}
      onPendingFileTaken={() => importSession.setPendingFile(null)}
      initialMethod={resolveApkgCreationMethod(creationMethod, importSession.session)}
      initialTargetDeckId={creationDeckId}
      completedDeckId={completedDeckId}
      completedCount={completedCount}
      completionKind={completionKind}
      onMethodChange={(method) => {
        if (!method && importSession.hasVisibleSession()) importSession.reset();
        navigateToView("neue-karten", method ? {
          creationMethod: method,
          creationDeckId: method === "manual" || method === "ai-source" ? creationDeckId || null : null,
        } : {});
      }}
      onTargetDeckChange={(deckId, options) => navigateToViewNow("neue-karten", {
        creationMethod: "manual",
        creationDeckId: deckId || null,
      }, options)}
      onSaveManualNote={cardCommands.saveManualNote}
      listDeckContents={cardCommands.listDeckContents}
      onImportTextNotes={cardCommands.importTextNotes}
      onRequestSourceCards={learningContent.requestSourceCards}
      listTagDirectory={cardEditorServices.listTagDirectory}
      onDraftStateChange={navigation.handleCreationDraftStateChange}
      onSessionCompleted={(completion) => {
        const { rootDeckIds = [], allDueVariants = false } = completion.imported ?? {};
        store.set(({ allDueVariantDeckIds }) => ({
          importVariants: null,
          allDueVariantDeckIds: [...allDueVariantDeckIds.filter((id) => !rootDeckIds.includes(id)), ...(allDueVariants ? rootDeckIds : [])],
        }));
        navigateToViewNow("neue-karten", {
          completedDeckId: completion.deckId,
          completedCount: completion.createdCount,
          completionKind: completion.kind,
        }, { replace: true });
      }}
      onStartDeck={studyStart.startDeck}
      onReviewDeck={(deckId) => navigateToViewNow("kartenstapel", { focusedDeckId: deckId, deckContent: true, deckContentTab: "cards" })}
      onOpenDeck={(deckId) => navigateToViewNow("lernen", { focusedDeckId: deckId })}
    />
  );
}
