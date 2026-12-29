import { useMemo, useState } from "react";
import { Play } from "lucide-react";
import type { CoreMode, Deck } from "#core/coreTypes.ts";
import type { DeckMutationResult } from "#core/coreWorkspace.ts";
import type { DeckLibraryRow } from "#core/libraryModel.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { DeckOptionsMenu, type DeckVariantActions } from "../ui/DeckOptionsMenu.tsx";
import { DeckTree } from "../ui/DeckTree.tsx";
import { DeckStatus, DeckStatusBar, hasDeckWork } from "../ui/deckStatus.tsx";
import { useStoredDeckTreeView } from "../ui/deckTreeView.ts";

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
  const [view] = useStoredDeckTreeView();
  const tiles = view === "tiles";
  // The list starts with the opened deck itself; above tiles its day stands on its own.
  const rootDeckIds = useMemo(() => tiles ? rows.filter((row) => row.parentDeckId === current.id).map((row) => row.id) : [current.id], [current.id, rows, tiles]);
  const decks = useMemo(() => rows.map((row) => row.deck), [rows]);
  const hasWork = hasDeckWork(current.summary);
  const study = () => onStudy(current.deck);
  return (
    <div className="grid min-w-0 gap-4" data-testid="deck-content-substacks">
      {tiles ? <div className="core-deck-day" data-testid="deck-content-day">
        <div className="core-deck-day-state">
          <DeckStatus summary={current.summary} path={current.path} large />
          {hasWork ? <DeckStatusBar summary={current.summary} /> : null}
        </div>
        {hasWork ? <ActionButton variant="primary" icon={Play} onClick={study}>Alle lernen</ActionButton> : null}
        <DeckOptionsMenu row={current} decks={decks} onStudy={study} onPractice={onPractice && ((returnFocus) => onPractice(current.deck, returnFocus))} variants={variants}
          onSetCoreMode={onSetCoreMode} onOpenSettings={onOpenSettings} onMoveDeck={onMoveDeck} onDeleteDeck={onDeleteDeck} />
      </div> : null}
      <DeckTree
        rows={rows}
        rootDeckIds={rootDeckIds}
        mode="content"
        view={view}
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
