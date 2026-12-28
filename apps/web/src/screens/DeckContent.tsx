import React from "react";
import { ChevronRight, FileText, Layers, ListChecks, Network, Play, type LucideIcon } from "lucide-react";
import type { DecksScreenProps } from "../appScreenProps.ts";
import type { DeckContentTab } from "../appNavigation.ts";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import type { Deck } from "#core/coreTypes.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { useGeneratingTabs } from "../useLearningGeneration.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { EmptyState, SoftPanel } from "../ui/coreUi.tsx";
import { CoreTabPanel, CoreTabs } from "../ui/CoreTabs.tsx";
import { DECK_CONTENT_TABS } from "./screenConstants.ts";
import { DeckAppearanceIcon, getDeckAppearance } from "../ui/deckAppearance.tsx";
import { DeckSubstacksPanel } from "./DeckSubstacksPanel.tsx";
import { useShellBack } from "../ui/shellBack.ts";

function DeckContentPlaceholder({ label, icon: Icon, title, action, testId }: { label: string; icon: LucideIcon; title: string; action?: React.ReactNode; testId?: string }) {
  return (
    <SoftPanel aria-label={label} className="flex min-h-[214px] items-center justify-center p-6 sm:p-10" data-testid={testId}>
      <div className="flex min-w-0 flex-col items-center gap-4 text-center">
        <Icon size={22} className="text-core-secondary" aria-hidden="true" />
        <p className="core-heading-3 text-core-text" role="status">{title}</p>
        {action}
      </div>
    </SoftPanel>
  );
}

// Summaries and mind maps are most of this screen's code but load with their tab only, so preloading the card
// management stays below the 50 ms task budget.
const DeckSummariesPanel = React.lazy(() => import("./DeckSummariesPanel.tsx").then((module) => ({ default: module.DeckSummariesPanel })));
const DeckQuizPanel = React.lazy(() => import("./DeckQuizPanel.tsx").then((module) => ({ default: module.DeckQuizPanel })));
const DeckMindMapsPanel = React.lazy(() => import("./DeckMindMapsPanel.tsx").then((module) => ({ default: module.DeckMindMapsPanel })));
const CONTENT_TAB_LOADING = <p className="p-6 core-body text-core-muted" role="status" data-testid="deck-content-tab-loading">Wird geladen …</p>;

type DeckContentProps = Pick<DecksScreenProps,
  "decks" | "learningContentAccount" | "onGenerateSummary" | "quiz" | "onStartDeck" | "onPracticeDeck" | "deckVariants" | "onOpenDeckContent"
  | "now" | "dayStartHour" | "learnAheadMinutes" | "timeZone" | "onSetDeckCoreMode" | "onMoveDeck" | "onDeleteDeck" | "onOpenLearn"
  | "onOpenDeckSettings" | "onDraftStateChange"> & {
  contentDeckId: string;
  contentTab: DeckContentTab;
  contentPanelId: string;
  /** The tree of the open deck. */
  libraryDecks: Deck[];
  requestLeave: (run: () => void) => void;
};

export function DeckContent({ decks, learningContentAccount = null, onGenerateSummary, quiz, onStartDeck, onPracticeDeck, deckVariants, onOpenDeckContent, now, dayStartHour, learnAheadMinutes, timeZone, onSetDeckCoreMode, onMoveDeck, onDeleteDeck, onOpenLearn, onOpenDeckSettings, onDraftStateChange, contentDeckId, contentTab, contentPanelId, libraryDecks, requestLeave }: DeckContentProps) {
  const deckSummaries = useWorkspaceValue((snapshot) => snapshot.deckSummaries);
  const contentLibrary = React.useMemo(() => createDeckLibraryModel(decks, { now, dayStartHour, learnAheadMinutes, timeZone, deckSummaries }),
    [dayStartHour, deckSummaries, decks, learnAheadMinutes, now, timeZone]);
  const contentRowById = React.useMemo(() => new Map(contentLibrary.rows.map((row) => [row.id, row])), [contentLibrary]);
  const contentRow = contentRowById.get(contentDeckId);
  const contentTrail = React.useMemo(() => {
    const trail = [];
    for (let row = contentRow; row; row = contentRowById.get(row.parentDeckId ?? "")) trail.push(row);
    return trail.reverse();
  }, [contentRow, contentRowById]);
  const contentNavigationRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const navigation = contentNavigationRef.current;
      if (!navigation) return;
      navigation.scrollIntoView({ block: "start" });
      navigation.querySelector<HTMLElement>("[data-screen-heading]")?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [contentDeckId]);
  const contentDeck = libraryDecks.find((deck) => deck.id === contentDeckId);
  const contentIcon = React.useMemo(() => contentDeck ? <DeckAppearanceIcon deck={contentDeck} className="size-6" iconSize={14} /> : null, [contentDeck && JSON.stringify(getDeckAppearance(contentDeck))]);
  const titleInShell = useShellBack({ title: contentDeck?.name ?? "Stapelinhalte", label: "Lernen", icon: contentIcon, onSelect: () => requestLeave(() => onOpenLearn(null)) });
  const generatingTabs: ReadonlySet<DeckContentTab> = useGeneratingTabs(learningContentAccount?.userId ?? contentDeck?.ownerId, contentDeckId);
  const hasQuiz = Boolean(quiz);
  const tabs = React.useMemo(() => DECK_CONTENT_TABS.filter((tab) => hasQuiz || tab.value !== "quiz").map((tab) => ({ ...tab, creating: generatingTabs.has(tab.value) })), [generatingTabs, hasQuiz]);
  const hasStudyCards = React.useMemo(() => libraryDecks.some((deck) => (
    !deck.deletedAt && ((deckSummaries?.get(deck.id)?.inventory.totalCards ?? 0) > 0 || deck.cards.some((card) => !card.deletedAt))
  )), [deckSummaries, libraryDecks]);

  const content = contentTab === "children" ? (
    contentRow ? contentRow.hasChildren ? <DeckSubstacksPanel key={contentRow.id} rows={contentLibrary.rows} current={contentRow}
      onOpenDeck={(id) => onOpenDeckContent(id, "children")}
      onStudy={onStartDeck} onPractice={onPracticeDeck} variants={deckVariants} onOpenSettings={onOpenDeckSettings} onSetCoreMode={onSetDeckCoreMode} onMoveDeck={onMoveDeck} onDeleteDeck={onDeleteDeck} />
      : <DeckContentPlaceholder label="Unterstapel" icon={Layers} title="Keine Unterstapel vorhanden" testId="deck-content-substacks"
        action={<ActionButton variant="primary" icon={Play} disabled={!hasStudyCards} onClick={() => onStartDeck(contentRow.deck)}>Karten lernen</ActionButton>} />
      : <EmptyState icon={Layers} title="Stapel nicht gefunden" body="Er wurde gelöscht oder gehört zu einem anderen Konto." />
  ) : contentTab === "summary" ? (
    contentDeck ? <React.Suspense fallback={CONTENT_TAB_LOADING}><DeckSummariesPanel key={`${learningContentAccount?.userId ?? contentDeck.ownerId}:${contentDeck.id}`} deck={contentDeck} treeDecks={libraryDecks}
      userId={learningContentAccount?.userId ?? contentDeck.ownerId} cloud={learningContentAccount?.cloud ?? null} onGenerateSummary={onGenerateSummary} onDraftStateChange={onDraftStateChange} /></React.Suspense>
      : <EmptyState icon={FileText} title="Stapel nicht gefunden" body="Er wurde gelöscht oder gehört zu einem anderen Konto." />
  ) : contentTab === "mind-map" ? (
    contentDeck ? <React.Suspense fallback={CONTENT_TAB_LOADING}><DeckMindMapsPanel key={`${learningContentAccount?.userId ?? contentDeck.ownerId}:${contentDeck.id}`} deck={contentDeck}
      userId={learningContentAccount?.userId ?? contentDeck.ownerId} cloud={learningContentAccount?.cloud ?? null} onGenerateSummary={onGenerateSummary} onDraftStateChange={onDraftStateChange} /></React.Suspense>
      : <EmptyState icon={Network} title="Stapel nicht gefunden" body="Er wurde gelöscht oder gehört zu einem anderen Konto." />
  ) : contentTab === "quiz" && quiz ? (
    contentDeck ? <React.Suspense fallback={CONTENT_TAB_LOADING}><DeckQuizPanel key={`${quiz.account.userId}:${contentDeck.id}`} deck={contentDeck} treeDecks={libraryDecks} decks={decks} {...quiz} onDraftStateChange={onDraftStateChange} /></React.Suspense>
      : <EmptyState icon={ListChecks} title="Stapel nicht gefunden" body="Er wurde gelöscht oder gehört zu einem anderen Konto." />
  ) : null;

  return (
    <>
      <div className="core-deck-content-head" data-deck-content-navigation="true" data-title-in-shell={titleInShell || undefined} ref={contentNavigationRef}>
        <nav className="core-deck-folder-breadcrumb" aria-label="Stapelpfad" data-testid="deck-content-path">
          <button type="button" onClick={() => requestLeave(() => onOpenLearn(null))}>Alle Stapel</button>
          {contentTrail.map((row) => <React.Fragment key={row.id}>
            <ChevronRight size={16} aria-hidden="true" />
            {row.id === contentDeckId ? <span aria-current="page">{row.name}</span> : <button type="button" onClick={() => requestLeave(() => onOpenDeckContent(row.id, "children"))}>{row.name}</button>}
          </React.Fragment>)}
        </nav>
        <div className={titleInShell ? "sr-only" : "core-deck-content-heading"} data-testid="deck-content-heading">
          {contentDeck && !titleInShell ? <DeckAppearanceIcon deck={contentDeck} className="size-7" iconSize={16} /> : null}
          <h2 className="core-deck-content-title outline-none" data-screen-heading tabIndex={-1}>{contentDeck?.name ?? "Stapelinhalte"}</h2>
        </div>
        <div className="core-deck-content-tabs" data-testid="deck-content-actions">
          <CoreTabs ariaLabel="Stapelinhalte" tabs={tabs} value={contentTab} panelId={contentPanelId}
            onValueChange={(tab) => requestLeave(() => onOpenDeckContent(contentDeckId, tab))} />
        </div>
      </div>
      {content ? <CoreTabPanel panelId={contentPanelId} value={contentTab} className="grid min-w-0 gap-6 outline-none">{content}</CoreTabPanel> : null}
    </>
  );
}
