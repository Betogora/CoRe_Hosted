import React from "react";
import { GraduationCap, Layers, ListChecks } from "lucide-react";
import type { DecksScreenProps } from "../../appScreenProps.ts";
import { noteTextIndex } from "#core/coreModel.ts";
import type { Deck } from "#core/coreTypes.ts";
import { CARD_TABLE_PAGE_SIZE } from "#core/libraryModel.ts";
import { cardCount } from "./cardListModel.ts";
import type { NoteGraph } from "#core/workspaceReplica.ts";
import { ActionButton, CrossLinkButton } from "../../ui/actionUi.tsx";
import { useNoteMediaUrls } from "../../ui/cardMedia.tsx";
import { CoreTabPanel } from "../../ui/CoreTabs.tsx";
import { useStableCallback } from "../../ui/useStableCallback.ts";
import { useWorkspaceValue } from "../../useWorkspaceStore.ts";
import { ActionDialog, EmptyState } from "../../ui/coreUi.tsx";
import { DialogFrame } from "../../ui/DialogFrame.tsx";
import { useToast } from "../../ui/feedbackUi.tsx";
import { cardSearchTerms, findsOnlyDuplicates, parseCardSearchQuery, unsupportedCardSearchTerms, withCardSearchDeck } from "#core/cardSearchQuery.ts";
import { AdvancedCardSearch } from "../cardSearch/AdvancedCardSearch.tsx";
import { cardFilterShellAction, CardSearchBar } from "../cardSearch/CardSearchBar.tsx";
import { createCardSearchMenu } from "../cardSearch/cardSearchMenu.ts";
import { HIT_LIST_KEY, useCardSearch } from "./useCardSearch.ts";
import { CardHitTable, MatchingDecks } from "./CardHitTable.tsx";
import { CardSelectionBar } from "./CardSelectionBar.tsx";
import { useCardSelection } from "./useCardSelection.ts";
import { useCardListKeys } from "./useCardListKeys.ts";
import { TagManagerDialog } from "./TagManagerDialog.tsx";
import { renameDirectoryTag } from "#core/tagDirectory.ts";
import { HitStudyFlow } from "./HitStudyFlow.tsx";
import type { CardBatchAction, CardBatchResult } from "#data/cardBatchActions.ts";
import { CardEditorDialog, cardEditorFrameClass, type CardEditorHitNavigation } from "../cardEditor/CardEditorDialog.tsx";
import { cardSettingsShellAction, LearningAreaHeader } from "../LearningAreaHeader.tsx";
import { useShellActions } from "../../ui/useShellActions.ts";

type CardLibraryProps = Omit<DecksScreenProps,
  "learningContentAccount" | "onGenerateSummary" | "quiz" | "onStartDeck" | "onPracticeDeck" | "deckVariants" | "contentTab" | "onOpenDeckContent"
  | "onSetDeckCoreMode" | "onMoveDeck" | "onDeleteDeck"> & {
  contentPanelId: string;
  /** Decks in scope: every deck, or the tree of the open deck content. */
  libraryDecks: Deck[];
  requestLeave: (run: () => void) => void;
  /** False while another content tab is open; only a card dialog may show then. */
  shown: boolean;
};

export function CardLibrary({
  decks,
  libraryDecks,
  shown,
  contentDeckId = null, contentPanelId,
  cardQuery = "",
  now,
  dayStartHour,
  learnAheadMinutes,
  timeZone,
  mediaStore,
  selectedDeckId: focusedDeckId = null,
  selectedCardId = null,
  cardEditorTab,
  onCardEditorTabChange,
  cardEditor,
  onSelectDeck,
  onCloseSelectedCard,
  onSaveNote,
  onSetCardStudyState,
  onDuplicateNote,
  onGenerateVariant,
  selectionVariants,
  onRunCardBatch,
  onPrepareTextReplace,
  onStudyHits,
  onLoadPracticeCards,
  onListSurplusDuplicateIds,
  onListHitCardIds,
  onOpenLearn,
  onOpenCardSettings,
  onOpenDeckSettings,
  onDraftStateChange,
  requestLeave,
  savedSearches,
  onSavedSearchesChange,
  onRequestCardPage,
}: CardLibraryProps) {
  const { deckSummaries, syncConflictCardIds, cardPages } = useWorkspaceValue(({ deckSummaries, syncConflictCardIds, cardPages }) => ({ deckSummaries, syncConflictCardIds, cardPages }));
  const [advancedSearchOpen, setAdvancedSearchOpen] = React.useState(false);
  const [tagDirectory, setTagDirectory] = React.useState<Awaited<ReturnType<typeof cardEditor.listTagDirectory>>>([]);
  const [tagManagerOpen, setTagManagerOpen] = React.useState(false);
  const [tagDirectoryVersion, setTagDirectoryVersion] = React.useState(0);
  const [noteTypes, setNoteTypes] = React.useState<Awaited<ReturnType<typeof cardEditor.listNoteTypes>>>([]);
  React.useEffect(() => {
    if (!advancedSearchOpen && !tagManagerOpen) return;
    let current = true;
    void cardEditor.listTagDirectory().then((entries) => { if (current) setTagDirectory(entries); }).catch(() => undefined);
    return () => { current = false; };
  }, [advancedSearchOpen, cardEditor, tagDirectoryVersion, tagManagerOpen]);
  // Note types resolve typed `note:` terms too, so they load with the screen and again with the menu.
  React.useEffect(() => {
    let current = true;
    void cardEditor.listNoteTypes().then((entries) => { if (current) setNoteTypes(entries); }).catch(() => undefined);
    return () => { current = false; };
  }, [advancedSearchOpen, cardEditor]);
  const searchMenu = React.useMemo(() => createCardSearchMenu({ decks: libraryDecks, tags: tagDirectory, flagNames: cardEditor.flagNames, noteTypes }), [cardEditor.flagNames, libraryDecks, noteTypes, tagDirectory]);
  const [deckStatus, setDeckStatus] = React.useState("");
  const [deckStatusType, setDeckStatusType] = React.useState<"status" | "alert">("status");
  const showToast = useToast();
  const [pendingCardDelete, setPendingCardDelete] = React.useState<{ deckId: string; cardId: string; graph: NoteGraph } | null>(null);
  const [deletingCard, setDeletingCard] = React.useState(false);
  // Prev/next to a row whose page is not loaded yet: it opens once the page arrives.
  const [pendingHit, setPendingHit] = React.useState<{ listKey: string; index: number } | null>(null);
  const previouslySelectedCardId = React.useRef<string | null>(null);
  const { query, deferredQuery, changeQuery, cardSort, changeSort, searchContext, deckGroups, hitScope, hitList, cardsLoading, items, rowOf, cardItems, locateCard, virtual } = useCardSearch({
    decks, libraryDecks, cardPages, deckSummaries, noteTypes, now, dayStartHour, learnAheadMinutes, timeZone,
    onRequestCardPage, paused: !shown, selectedCardId, pendingHit, linkedQuery: cardQuery,
  });
  const actionsInIsland = useShellActions([...(shown ? [cardFilterShellAction(query, advancedSearchOpen, setAdvancedSearchOpen, "advanced-card-search")] : []), ...(contentDeckId ? [] : [cardSettingsShellAction(onOpenCardSettings)])]);
  const unsupportedTerms = React.useMemo(() => unsupportedCardSearchTerms(deferredQuery), [deferredQuery]);
  const searchResultCount = deferredQuery.trim() && !cardsLoading ? hitList.totalCardCount : null;
  const groupById = React.useMemo(() => new Map(deckGroups.map((group) => [group.id, group])), [deckGroups]);
  const deckNameById = React.useMemo(() => new Map(decks.map((deck) => [deck.id, deck.name])), [decks]);
  const selectedContentDeckId = React.useMemo(() => {
    if (!contentDeckId || !selectedCardId) return null;
    const hit = hitList.cardRows.find((row) => row.id === selectedCardId) ?? (cardPages?.[HIT_LIST_KEY]?.selected?.cardId === selectedCardId ? { entry: cardPages[HIT_LIST_KEY]!.selected!.cards.find((card) => card.id === selectedCardId) } : null);
    return hit?.entry?.deckId ?? null;
  }, [cardPages, contentDeckId, hitList, selectedCardId]);
  const selectedDeckId = selectedContentDeckId ?? focusedDeckId;
  const selectedGroup = selectedDeckId ? groupById.get(selectedDeckId) ?? null : null;
  const selectedDeck = selectedGroup?.deck ?? null;
  const selectedPage = cardPages?.[HIT_LIST_KEY];

  const selectedLocation = locateCard(selectedCardId);
  const deckPathOf = (deckId: string) => groupById.get(deckId)?.path;
  const selectedGraph = selectedPage?.selected?.cardId === selectedCardId ? selectedPage?.selected ?? null : null;
  const selectedDeckMissing = Boolean(selectedDeckId && !selectedDeck);
  const selectedCardMissing = Boolean(selectedDeck && selectedCardId && !selectedGraph);
  // Until the page answers for the selected card, the card counts as loading, not missing.
  const selectedCardLoading = selectedCardMissing && Boolean(onRequestCardPage) && !selectedPage?.loadError && selectedPage?.requestedCardId !== selectedCardId;
  const detailOpen = Boolean(selectedGraph || selectedDeckMissing || selectedCardMissing);
  const { urls: selectedNoteMediaUrls } = useNoteMediaUrls(selectedGraph?.note.media, mediaStore);

  React.useEffect(() => {
    if (!detailOpen) return;
    previouslySelectedCardId.current = selectedCardId;
    const frame = window.requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="card-detail-dialog"] [data-card-editor-heading]')?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [detailOpen, selectedCardId]);

  React.useEffect(() => {
    if (!detailOpen) return;

    function handleOutsidePointer(event: PointerEvent) {
      const target = event.target;
      if (!pendingCardDelete || !(target instanceof Element) || !target.matches('[data-testid="action-dialog-backdrop"]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (deletingCard) return;
      setPendingCardDelete(null);
      requestLeave(closeDetail);
    }

    document.addEventListener("pointerdown", handleOutsidePointer, true);
    return () => document.removeEventListener("pointerdown", handleOutsidePointer, true);
  }, [deletingCard, detailOpen, pendingCardDelete, selectedCardId, selectedDeckId]);

  function focusCardRow(cardId: string | null, preventScroll = false) {
    window.requestAnimationFrame(() => {
      const target = cardId ? document.querySelector<HTMLElement>('[data-testid="deck-card-' + cardId + '"]') : null;
      (target ?? document.querySelector<HTMLElement>("[data-screen-heading]"))?.focus({ preventScroll });
    });
  }

  function closeDetail() {
    const cardId = previouslySelectedCardId.current ?? selectedCardId;
    if (onCloseSelectedCard) {
      onCloseSelectedCard();
      return;
    }
    onSelectDeck(selectedDeckId);
    focusCardRow(cardId);
  }

  function requestCardSelection(deckId: string, cardId: string) {
    requestLeave(() => {
      if (selectedDeckId === deckId && selectedCardId === cardId) closeDetail();
      else onSelectDeck(deckId, cardId);
    });
  }
  const stableRequestCardSelection = useStableCallback(requestCardSelection);

  const selectedPosition = selectedLocation && !onCloseSelectedCard ? selectedLocation.card : -1;
  const previousHit = selectedPosition >= 0 ? cardItems.item(selectedPosition - 1) : undefined;
  const nextHit = selectedPosition >= 0 ? cardItems.item(selectedPosition + 1) : undefined;
  const previousRow = rowOf(previousHit);
  const nextRow = rowOf(nextHit);
  const hits = React.useMemo<CardEditorHitNavigation | null>(() => {
    if (selectedPosition < 0) return null;
    const step = (item: ReturnType<typeof cardItems.item>, row: ReturnType<typeof rowOf>) => item
      ? () => requestLeave(() => row ? onSelectDeck(row.entry.deckId, row.id, cardEditorTab) : setPendingHit({ listKey: item.listKey, index: item.index }))
      : null;
    return { position: selectedPosition + 1, total: cardItems.length, onPrevious: step(previousHit, previousRow), onNext: step(nextHit, nextRow) };
    // requestLeave and onSelectDeck read the latest state when they run.
  }, [cardEditorTab, cardItems.length, nextHit, nextRow, previousHit, previousRow, selectedPosition]);
  // The neighbouring hits load ahead once the open card is shown, so prev/next opens without waiting.
  React.useEffect(() => {
    if (selectedPosition < 0 || !selectedGraph) return;
    for (const row of [nextRow, previousRow]) if (row) cardEditor.prefetchCard(row.id);
  }, [cardEditor, nextRow, previousRow, selectedGraph, selectedPosition]);
  const pendingRow = pendingHit ? hitList.rowsByIndex.get(pendingHit.index) : undefined;
  React.useEffect(() => {
    if (!pendingHit || !pendingRow) return;
    setPendingHit(null);
    onSelectDeck(pendingRow.entry.deckId, pendingRow.id, cardEditorTab);
  }, [cardEditorTab, onSelectDeck, pendingHit, pendingRow]);
  // The open card's row scrolls into view, e.g. after prev/next, so closing the editor lands on it.
  const selectedItemIndex = selectedLocation?.item ?? -1;
  React.useEffect(() => {
    if (selectedItemIndex >= 0) virtual.scrollToIndex(selectedItemIndex);
    // Only a newly selected row scrolls; later renders of the same selection leave the scroll position alone.
  }, [selectedCardId, selectedItemIndex >= 0]);

  const canSelect = Boolean(onRunCardBatch) && !onCloseSelectedCard;
  const selection = useCardSelection({
    canSelect, hitList, deferredQuery, hitScope, cardSort,
    listHitIds: onListHitCardIds && ((query, sort) => onListHitCardIds({ deckIds: hitScope, query, searchContext, sort })),
  });
  const [lastUndo, setLastUndo] = React.useState<(() => void) | null>(null);
  const { refocusKeyRow, shortcutsDialog } = useCardListKeys({ selection, canSelect, rows: hitList.rowsByIndex, undo: lastUndo });
  const [runningBatch, setRunningBatch] = React.useState(false);

  const runSelectionAction = async (action: CardBatchAction, done: (cards: string) => string) => {
    await runCardBatchAction(selection.resolveSelectedIds, action, done);
  };

  /** Returns true once the action ran. */
  async function runCardBatchAction(loadIds: () => Promise<string[]>, action: CardBatchAction, done: (cards: string) => string, onUndone?: () => void) {
    if (!onRunCardBatch || runningBatch) return false;
    setRunningBatch(true);
    try {
      const ids = await loadIds();
      const result = await onRunCardBatch(ids, action);
      if (action.kind === "delete" && selectedCardId && ids.includes(selectedCardId)) closeDetail();
      selection.clear();
      const undo = () => {
        setLastUndo(null);
        void result.undo().then(({ restoredCount, skippedCount }) => {
          onUndone?.();
          showToast(skippedCount
            ? `${restoredCount.toLocaleString("de-DE")} von ${cardCount(restoredCount + skippedCount)} zurückgenommen. ${skippedCount.toLocaleString("de-DE")} wurden inzwischen geändert.`
            : `Rückgängig gemacht: ${cardCount(restoredCount)}.`, { tone: skippedCount ? "info" : "success" });
        }, () => showToast("Rückgängig fehlgeschlagen.", { tone: "error" }));
      };
      setLastUndo(() => undo);
      showToast(`${done(cardCount(result.changedCount))}.`, { undo });
      return true;
    } catch (error) {
      setDeckStatusType("alert");
      setDeckStatus(error instanceof Error ? error.message : "Die Aktion konnte nicht ausgeführt werden.");
      return false;
    } finally {
      setRunningBatch(false);
      refocusKeyRow();
    }
  }

  const prepareSelectionReplace = useStableCallback(async () => onPrepareTextReplace!(await selection.resolveSelectedIds()));
  const searchingDuplicates = React.useMemo(() => findsOnlyDuplicates(parseCardSearchQuery(deferredQuery)), [deferredQuery]);
  async function selectSurplusDuplicates() {
    try {
      const count = await selection.selectLoadedCards(() => onListSurplusDuplicateIds!({ deckIds: hitScope, query: deferredQuery, searchContext }));
      setDeckStatusType("status");
      setDeckStatus(count === 0 ? "Keine überzähligen Duplikate" : "");
    } catch (error) {
      setDeckStatusType("alert");
      setDeckStatus(error instanceof Error ? error.message : "Duplikate konnten nicht ausgewählt werden.");
    }
  }
  const [hitStudy, setHitStudy] = React.useState<"hits" | "selection" | null>(null);
  const canStudyHits = Boolean(onStudyHits && onLoadPracticeCards && onListHitCardIds);
  const loadHitStudyIds = useStableCallback(() => selection.idsForStudy(hitStudy === "selection"));

  const countSelectionVariants = useStableCallback(async (signal: AbortSignal) => selectionVariants!.count(await selection.resolveSelectedIds(), signal));

  function requestCardDelete() {
    if (!selectedDeck || !selectedGraph) return;
    setPendingCardDelete({ deckId: selectedDeck.id, cardId: selectedGraph.cardId, graph: selectedGraph });
  }

  async function confirmCardDelete() {
    if (!pendingCardDelete || deletingCard) return;
    const deletion = pendingCardDelete;
    const description = noteTextIndex(deletion.graph.note.content).sortText || "Karte ohne Vorderseitentext";
    setDeletingCard(true);
    setDeckStatus("");
    showToast("");
    try {
      const result = await cardEditor.runCardAction(deletion.graph, deletion.cardId, { kind: "delete" });
      if (!result.changedCount) throw new Error("Löschung fehlgeschlagen.");
      setPendingCardDelete(null);
      onSelectDeck(deletion.deckId);
      const deleted = { deckId: deletion.deckId, cardId: deletion.cardId, undo: result.undo };
      showToast(deletion.graph.cards.length > 1 ? `„${description}“ mit ${deletion.graph.cards.length} Karten gelöscht.` : `„${description}“ gelöscht.`, { undo: () => void undoCardDelete(deleted) });
      focusCardRow(null, true);
    } catch (error) {
      setDeckStatus(error instanceof Error ? `Die Karte konnte nicht sicher gelöscht werden: ${error.message}` : "Die Karte konnte nicht sicher gelöscht werden.");
      setDeckStatusType("alert");
    } finally {
      setDeletingCard(false);
    }
  }

  async function undoCardDelete(deleted: { deckId: string; cardId: string; undo: CardBatchResult["undo"] }) {
    try {
      await deleted.undo();
      onSelectDeck(deleted.deckId, deleted.cardId);
      setDeckStatus("");
      setDeckStatusType("status");
      showToast("Rückgängig gemacht.");
    } catch {
      onSelectDeck(deleted.deckId, deleted.cardId);
      setDeckStatus("Kartenlöschung lokal rückgängig gemacht; die Cloud-Synchronisierung steht noch aus.");
      setDeckStatusType("alert");
    }
  }

  function selectFromEditor(deckId: string, cardId: string) {
    requestLeave(() => onSelectDeck(deckId, cardId, cardEditorTab));
  }

  function handleCardMoved(deckId: string, cardId: string) {
    if (contentDeckId && !libraryDecks.some((deck) => deck.id === deckId)) {
      closeDetail();
      return;
    }
    onSelectDeck(deckId, cardId, cardEditorTab);
  }

  function renderDetailLayer() {
    if (selectedDeck && selectedGraph) {
      return (
        <CardEditorDialog
          key={selectedGraph.note.id}
          deck={selectedDeck}
          decks={decks}
          graph={selectedGraph}
          cardId={selectedGraph.cardId}
          tab={cardEditorTab}
          onTabChange={onCardEditorTabChange}
          hits={hits}
          syncConflict={syncConflictCardIds.has(selectedGraph.cardId)}
          now={now}
          dayStartHour={dayStartHour}
          timeZone={timeZone}
          mediaUrls={selectedNoteMediaUrls}
          mediaStore={mediaStore}
          services={cardEditor}
          onSaveNote={onSaveNote}
          onSetStudyState={(cardId, patch) => onSetCardStudyState(selectedDeck.id, cardId, patch)}
          onDuplicateNote={() => onDuplicateNote(selectedGraph)}
          onDeleteNote={requestCardDelete}
          onGenerateVariant={(cardId) => onGenerateVariant(selectedDeck.id, cardId)}
          onSelectCard={selectFromEditor}
          onCardMoved={handleCardMoved}
          onOpenDeckSettings={onOpenDeckSettings}
          deckName={(deckId) => deckNameById.get(deckId) ?? "Unbekannter Stapel"}
          onClose={() => requestLeave(closeDetail)}
          onDraftStateChange={onDraftStateChange}
        />
      );
    }
    if (selectedCardLoading) {
      return (
        <DialogFrame open size="l" title="Karte" testId="card-detail-dialog" className={cardEditorFrameClass()} closeLabel="Detailansicht schließen" historyEntry={false} onClose={closeDetail}>
          <div className="px-5 pt-5" data-testid="card-detail-loading">
            <div className="core-statistics-load-track" role="progressbar" aria-label="Karte wird geladen"><span aria-hidden="true" /></div>
          </div>
        </DialogFrame>
      );
    }
    return (
      <DialogFrame open size="l" title="Karte" testId="card-detail-dialog" className={cardEditorFrameClass()} closeLabel="Detailansicht schließen" historyEntry={false} onClose={closeDetail}>
        <div className="grid flex-1 place-items-center p-6">
          {selectedDeckMissing ? (
            <EmptyState
              icon={Layers}
              title="Stapel nicht gefunden"
              body="Der verlinkte Stapel ist nicht mehr verfügbar."
              action={<div className="flex flex-wrap justify-center gap-2"><ActionButton type="button" variant="primary" onClick={() => onOpenLearn(null)}>Zu Lernen</ActionButton><ActionButton type="button" variant="secondary" onClick={() => onSelectDeck(null)}>Alle Karten</ActionButton></div>}
            />
          ) : (
            <EmptyState
              icon={Layers}
              title={selectedPage?.loadError ? "Karte noch nicht geladen" : "Karte nicht gefunden"}
              body={selectedPage?.loadError ?? "Die verlinkte Karte ist in diesem Stapel nicht mehr verfügbar."}
              action={<div className="flex flex-wrap justify-center gap-2">
                {selectedPage?.loadError && selectedDeckId && onRequestCardPage ? (
                  <ActionButton type="button" variant="primary" onClick={() => onRequestCardPage({
                    deckId: HIT_LIST_KEY,
                    deckIds: hitScope,
                    page: 0,
                    pageSize: CARD_TABLE_PAGE_SIZE,
                    query: selectedPage.query,
                    sort: selectedPage.sort,
                    selectedCardId,
                    searchContext,
                  })}>Erneut laden</ActionButton>
                ) : null}
                <ActionButton type="button" variant="secondary" onClick={closeDetail}>Zur Kartenliste</ActionButton>
              </div>}
            />
          )}
        </div>
      </DialogFrame>
    );
  }

  const list = shown ? <section className="grid min-w-0 gap-4" aria-label="Karten" data-testid="card-library-panel">
      <div className="grid gap-4">
        <CardSearchBar
          query={query}
          onQueryChange={changeQuery}
          decks={libraryDecks}
          categories={searchMenu}
          advancedOpen={advancedSearchOpen} onAdvancedOpenChange={actionsInIsland ? undefined : setAdvancedSearchOpen} advancedId="advanced-card-search"
          resultCount={searchResultCount}
          resultAction={searchResultCount && (canStudyHits || (canSelect && searchingDuplicates && onListSurplusDuplicateIds)) ? (
            <div className="flex flex-wrap justify-end gap-x-4 gap-y-1">
              {canSelect && searchingDuplicates && onListSurplusDuplicateIds ? (
                <CrossLinkButton onSelect={() => void selectSurplusDuplicates()}><ListChecks size={16} aria-hidden="true" />Überzählige auswählen</CrossLinkButton>
              ) : null}
              {canStudyHits ? <CrossLinkButton onSelect={() => setHitStudy("hits")}><GraduationCap size={16} aria-hidden="true" />Treffer lernen</CrossLinkButton> : null}
            </div>
          ) : undefined}
          placeholder={contentDeckId ? "Vorderseite, Rückseite, Felder oder Tags durchsuchen" : "Stapel, Vorderseite, Rückseite, Felder oder Tags durchsuchen"}
          hint={unsupportedTerms.length ? `Noch nicht unterstützt, wird als Text gesucht: ${unsupportedTerms.join(" ")}` : undefined}
        >
          {advancedSearchOpen ? (
            <AdvancedCardSearch
              id="advanced-card-search"
              query={query}
              onQueryChange={changeQuery}
              categories={searchMenu}
              resultCount={searchResultCount}
              onClose={() => setAdvancedSearchOpen(false)}
              savedSearches={savedSearches}
              onSavedSearchesChange={onSavedSearchesChange}
              onManageTags={onRunCardBatch && onListHitCardIds ? () => setTagManagerOpen(true) : undefined}
            />
          ) : null}
        </CardSearchBar>
        {hitStudy ? (
          <HitStudyFlow
            title={hitStudy === "selection" ? "Auswahl lernen" : "Treffer lernen"}
            loadCardIds={loadHitStudyIds}
            onStudy={onStudyHits}
            loadPracticeCards={onLoadPracticeCards!}
            mediaStore={mediaStore}
            onClose={() => setHitStudy(null)}
          />
        ) : null}
        {tagManagerOpen ? (
          <TagManagerDialog
            tags={tagDirectory}
            onRename={async (from, to) => {
              // Tags belong to the account: every deck, also the ones outside the list.
              const deckIds = decks.filter((deck) => !deck.deletedAt).map((deck) => deck.id);
              // The cloud directory follows only once the change is synchronized, so the list shows it locally;
              // reopening the manager loads it again. Undoing a plain rename renames back, anything else reloads.
              const merged = to !== null && tagDirectory.some((entry) => entry.tag.toLowerCase() === to.toLowerCase());
              const ran = await runCardBatchAction(() => onListHitCardIds!({ deckIds, query: `tag:${from}`, searchContext }), { kind: "tag-rename", from, to }, (cards) => to === null ? `Tag bei ${cards} gelöscht` : `Tag bei ${cards} umbenannt`, () => {
                if (to !== null && !merged) setTagDirectory((entries) => renameDirectoryTag(entries, to, from));
                else setTagDirectoryVersion((version) => version + 1);
              });
              if (ran) setTagDirectory((entries) => renameDirectoryTag(entries, from, to));
            }}
            onClose={() => setTagManagerOpen(false)}
          />
        ) : null}
        {selectedPage?.loadError ? <p className="core-body font-semibold core-status-error" role="alert">{selectedPage.loadError}</p> : null}
        {deckStatus ? <p className={"core-body font-semibold " + (deckStatusType === "alert" ? "core-status-error" : "core-status-info")} role={deckStatusType}>{deckStatus}</p> : null}
      </div>

      {shortcutsDialog}{deferredQuery.trim() ? <MatchingDecks groups={deckGroups.filter((group) => group.deckMatches)} onOpen={(deckId) => changeQuery(withCardSearchDeck(cardSearchTerms(query).join(" "), deckId))} /> : null}
      <CardHitTable
        items={items}
        rowOf={rowOf}
        virtual={virtual}
        loading={cardsLoading}
        searching={Boolean(deferredQuery.trim())}
        selectionBar={selection.selecting ? (
          <CardSelectionBar
            count={selection.count}
            hitTotal={onListHitCardIds && !cardsLoading ? hitList.totalCardCount : null}
            searching={Boolean(deferredQuery.trim())}
            allHits={selection.allHits}
            onSelectAllHits={selection.selectAllHits}
            onClear={selection.clear}
            decks={decks}
            flagNames={cardEditor.flagNames}
            loadTagDirectory={cardEditor.listTagDirectory}
            now={now}
            dayStartHour={dayStartHour}
            timeZone={timeZone}
            disabled={runningBatch || selection.count === 0}
            variants={selectionVariants ? { count: countSelectionVariants, onGenerate: (candidates) => { selectionVariants.start(candidates); selection.clear(); } } : undefined}
            onStudy={canStudyHits ? () => setHitStudy("selection") : undefined}
            onPrepareReplace={onPrepareTextReplace ? prepareSelectionReplace : undefined}
            onRun={runSelectionAction}
            request={selection.request} menu={selection.menu} onMenuClose={selection.closeMenu}
          />
        ) : null}
        sort={cardSort}
        onSort={changeSort}
        onStartSelecting={canSelect ? selection.start : undefined}
        selectedCardId={selectedCardId}
        selectedGraph={selectedGraph}
        flagNames={cardEditor.flagNames}
        syncConflictCardIds={syncConflictCardIds}
        deckPathOf={hitScope.length > 1 ? deckPathOf : undefined}
        onSelect={stableRequestCardSelection}
        isChecked={selection.isChecked}
        selecting={selection.selecting}
        onToggleCheck={selection.toggle} onRowMenu={canSelect && !runningBatch ? selection.openMenu : undefined}
      />
    </section> : null;

  return (
    <>
      {contentDeckId ? null : <LearningAreaHeader area="cards" onOpenCardSettings={actionsInIsland ? undefined : onOpenCardSettings} />}
      {contentDeckId && list ? <CoreTabPanel panelId={contentPanelId} value="cards" className="grid min-w-0 gap-6 outline-none">{list}</CoreTabPanel> : list}
      {detailOpen ? renderDetailLayer() : null}
      <ActionDialog
        open={Boolean(pendingCardDelete)}
        title={pendingCardDelete && pendingCardDelete.graph.cards.length > 1 ? `Inhalt mit ${pendingCardDelete.graph.cards.length} Karten löschen?` : "Karte löschen?"}
        description={pendingCardDelete && pendingCardDelete.graph.cards.length > 1
          ? "Alle Karten dieses Inhalts werden auf allen Geräten gelöscht, auch in anderen Stapeln."
          : "Die Karte wird auf allen Geräten gelöscht."}
        confirmLabel="Löschen"
        cancelLabel="Abbrechen"
        destructive
        confirmLoading={deletingCard}
        onCancel={() => { if (!deletingCard) setPendingCardDelete(null); }}
        onConfirm={() => void confirmCardDelete()}
      />
    </>
  );
}
