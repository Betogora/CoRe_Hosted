import { useMemo, useState } from "react";
import type { CoreMode, Deck } from "#core/coreTypes.ts";
import type { DeckMutationResult } from "#core/coreWorkspace.ts";
import type { DeckLibraryRow } from "#core/libraryModel.ts";
import type { DeckVariantActions } from "../ui/DeckOptionsMenu.tsx";
import { DeckTree } from "../ui/DeckTree.tsx";

interface DeckSubstacksPanelProps {
  rows: DeckLibraryRow[];
  current: DeckLibraryRow;
  onOpenDeck: (deckId: string) => unknown;
  onStudy: (deck: Deck) => unknown;
  onPractice?: (deck: Deck, returnFocus: HTMLElement | null) => unknown;
  variants?: DeckVariantActions;
  onOpenSettings: (deckId: string) => unknown;
  onSetCoreMode: (deckId: string, mode: CoreMode) => unknown;
  onMoveDeck: (deckId: string, parentDeckId: string | null) => DeckMutationResult | null;
  onDeleteDeck: (deckId: string) => Promise<boolean>;
}

export function DeckSubstacksPanel({ rows, current, onOpenDeck, onStudy, onPractice, variants, onOpenSettings, onSetCoreMode, onMoveDeck, onDeleteDeck }: DeckSubstacksPanelProps) {
  const [collapsedDeckIds, setCollapsedDeckIds] = useState(() => rows.filter((row) => row.hasChildren && row.id !== current.id).map((row) => row.id));
  const rootDeckIds = useMemo(() => [current.id], [current.id]);
  return (
    <div className="min-w-0" data-testid="deck-content-substacks">
      <DeckTree
        rows={rows}
        rootDeckIds={rootDeckIds}
        mode="content"
        collapsedDeckIds={collapsedDeckIds}
        onDeckExpansionChange={(deckId, expanded) => setCollapsedDeckIds((previous) => expanded ? previous.filter((id) => id !== deckId) : [...new Set([...previous, deckId])])}
        onActivate={(row) => onOpenDeck(row.id)}
        onStudy={(row) => onStudy(row.deck)}
        onPractice={onPractice && ((row, returnFocus) => onPractice(row.deck, returnFocus))}
        variants={variants}
        onOpenSettings={onOpenSettings}
        onSetDeckCoreMode={onSetCoreMode}
        onMoveDeck={onMoveDeck}
        onDeleteDeck={onDeleteDeck}
      />
    </div>
  );
}
