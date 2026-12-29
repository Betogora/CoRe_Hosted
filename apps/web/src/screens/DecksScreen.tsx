import React from "react";
import type { DecksScreenProps } from "../appScreenProps.ts";
import { collectDeckTreeIds } from "#core/coreWorkspace.ts";
import { CardLibrary } from "./cardList/CardLibrary.tsx";
import { DeckContent } from "./DeckContent.tsx";
import { useDeckLeaveGuard } from "./useDeckLeaveGuard.tsx";

/** `onSearchAllCards` leaves an open deck content for the card list of the whole account. */
export function DecksScreen({ onSearchAllCards, ...props }: DecksScreenProps & { onSearchAllCards: (query: string) => unknown }) {
  const { decks, contentDeckId = null, contentTab: requestedTab = "children", quiz, selectedCardId, onDraftStateChange } = props;
  const contentTab = selectedCardId ? "cards" : requestedTab === "quiz" && !quiz ? "children" : requestedTab;
  const contentPanelId = `${React.useId().replace(/:/g, "")}-deck-content`;
  const libraryDecks = React.useMemo(() => {
    if (!contentDeckId) return decks;
    const treeIds = collectDeckTreeIds(decks, contentDeckId);
    return decks.filter((deck) => treeIds.has(deck.id));
  }, [contentDeckId, decks]);
  const { requestLeave, handleDraftStateChange, leaveDialog } = useDeckLeaveGuard(onDraftStateChange);
  const shared = { libraryDecks, contentPanelId, requestLeave, onDraftStateChange: handleDraftStateChange };
  return (
    <div className="relative grid min-w-0 gap-6">
      {contentDeckId ? <DeckContent {...props} {...shared} contentDeckId={contentDeckId} contentTab={contentTab} /> : null}
      {/* Stays mounted behind the other tabs, so search, sort and selection survive a tab change. */}
      <CardLibrary {...props} {...shared} onSearchAllCards={onSearchAllCards} shown={!contentDeckId || contentTab === "cards"} />
      {leaveDialog}
    </div>
  );
}
