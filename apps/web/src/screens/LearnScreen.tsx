import React from "react";
import { ChevronRight, FolderPlus, Layers, Plus } from "lucide-react";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { CoreIconSegmentedControl, EmptyState } from "../ui/coreUi.tsx";
import { DECK_TREE_VIEW_OPTIONS, DeckTree } from "../ui/DeckTree.tsx";
import { useStoredDeckTreeSort, useStoredDeckTreeView } from "../ui/deckTreeView.ts";
import { useToast } from "../ui/feedbackUi.tsx";
import { DeckSelect } from "../ui/selectUi.tsx";
import { useShellActions } from "../ui/useShellActions.ts";
import { cardSettingsShellAction, LearningAreaHeader } from "./LearningAreaHeader.tsx";
import type { Deck } from "#core/coreTypes.ts";
import type { CreateDeckInput, DeckTreeScreenProps } from "../appScreenProps.ts";
import type { DeckMutationResult } from "#core/coreWorkspace.ts";

export interface LearnScreenProps extends DeckTreeScreenProps {
  decks: Deck[];
  now: string;
  dayStartHour?: number;
  learnAheadMinutes?: number;
  timeZone?: string;
  onCreateDeck: (input: CreateDeckInput) => Deck | null;
  focusedDeckId: string | null;
  initialParentDeckId: string;
  onDeckCreationHandled: () => void;
  onFocusDeck: (deckId: string | null) => unknown;
  onOpenCardCreation: () => unknown;
  onOpenDecks: (deckId?: string | null) => unknown;
  onOpenDeckContent: (deckId: string) => unknown;
  onOpenCardSettings: () => unknown;
  onMoveDeck: (deckId: string, parentDeckId: string | null) => DeckMutationResult | null;
  onDeleteDeck: (deckId: string) => Promise<boolean>;
  collapsedDeckIds: string[];
  onSetDeckExpanded: (deckId: string, expanded: boolean) => unknown;
}

function createDefaultDeckDraft(parentDeckId = "") {
  return {
    name: "",
    parentDeckId,
  };
}

export function LearnScreen({ decks, now, dayStartHour, learnAheadMinutes, timeZone, onStartDeck, onPracticeDeck, deckVariants, onCreateDeck, focusedDeckId = null, initialParentDeckId = "", onDeckCreationHandled, onFocusDeck, onOpenCardCreation, onOpenDecks, onOpenDeckContent, onOpenCardSettings, onOpenDeckSettings, onSetDeckCoreMode, onMoveDeck, onDeleteDeck, collapsedDeckIds, onSetDeckExpanded }: LearnScreenProps) {
  const deckSummaries = useWorkspaceValue((snapshot) => snapshot.deckSummaries);
  const library = React.useMemo(() => createDeckLibraryModel(decks, { now, dayStartHour, learnAheadMinutes, timeZone, deckSummaries }), [dayStartHour, deckSummaries, decks, learnAheadMinutes, now, timeZone]);
  const [deckDraft, setDeckDraft] = React.useState(() => createDefaultDeckDraft(initialParentDeckId));
  const [deckView, setDeckView] = useStoredDeckTreeView();
  const [deckSort, setDeckSort] = useStoredDeckTreeSort();
  const [deckStatus, setDeckStatus] = React.useState("");
  const [deckStatusType, setDeckStatusType] = React.useState<"status" | "alert">("status");
  const showToast = useToast();
  const deckNameRef = React.useRef<HTMLInputElement | null>(null);
  const focusedRow = library.rows.find((row) => row.id === focusedDeckId) ?? null;
  const eligibleParentDeckIds = React.useMemo(() => library.rows.map((row) => row.id), [library.rows]);
  const focusedDeckMissing = Boolean(focusedDeckId && !focusedRow);
  const showsViewControl = !focusedDeckMissing && library.rows.length > 0;
  const actionsInIsland = useShellActions([
    ...(showsViewControl ? DECK_TREE_VIEW_OPTIONS.map((option) => ({ id: `deck-view-${option.value}`, label: option.label, icon: option.icon, group: "Stapelansicht", lead: true, pressed: deckView === option.value, onSelect: () => setDeckView(option.value) })) : []),
    cardSettingsShellAction(onOpenCardSettings),
  ]);

  React.useEffect(() => {
    if (!initialParentDeckId) return;
    const parentRow = library.rows.find((row) => row.id === initialParentDeckId);
    if (!parentRow) return;

    setDeckDraft(createDefaultDeckDraft(parentRow.id));
    setDeckStatus(`Unterstapel unter "${parentRow.name}" anlegen.`);
    setDeckStatusType("status");
    onDeckCreationHandled?.();
    window.requestAnimationFrame(() => deckNameRef.current?.focus());
  }, [initialParentDeckId, library.rows, onDeckCreationHandled]);

  function updateDeckDraft(key: string, value: string) {
    setDeckDraft((current) => ({ ...current, [key]: value }));
  }

  function createDeckFromDraft(event: { preventDefault: () => void; }) {
    event.preventDefault();
    const name = deckDraft.name.trim();
    if (!name) {
      showToast("");
      setDeckStatus("Bitte gib einen Stapelnamen ein.");
      setDeckStatusType("alert");
      return;
    }

    const created = onCreateDeck({
      name,
      parentDeckId: deckDraft.parentDeckId || null,
    });
    if (!created) {
      showToast("");
      setDeckStatus("Der Stapel konnte nicht angelegt werden.");
      setDeckStatusType("alert");
      return;
    }
    setDeckDraft(createDefaultDeckDraft(created.parentDeckId ?? ""));
    setDeckStatus("");
    setDeckStatusType("status");
    showToast(created.parentDeckId
      ? `Unterstapel „${created.name}“ angelegt.`
      : `Stapel „${created.name}“ angelegt.`);
    window.requestAnimationFrame(() => deckNameRef.current?.focus());
  }

  const deckCreateForm = (
    <form
      onSubmit={createDeckFromDraft}
      className="core-deck-create-form grid min-w-0"
      data-testid="learn-deck-create-form"
    >
      <label className="core-deck-create-name relative grid min-w-0">
        <span className="sr-only">Stapelname</span>
        <Plus size={16} className="core-deck-create-plus" aria-hidden="true" />
        <input
          className="core-field min-w-0"
          ref={deckNameRef}
          value={deckDraft.name}
          onChange={(event) => updateDeckDraft("name", event.target.value)}
          placeholder="Neuer Stapel, z. B. Anatomie"
          aria-invalid={deckStatusType === "alert" || undefined}
          aria-describedby={deckStatus ? "learn-deck-create-status" : undefined}
          data-testid="learn-deck-name-input"
        />
      </label>
      <DeckSelect
        ariaLabel="Ebene"
        className="w-full"
        value={deckDraft.parentDeckId}
        decks={decks}
        selectableDeckIds={eligibleParentDeckIds}
        specialOption={{ value: "", label: "Als Hauptstapel", icon: Layers }}
        onValueChange={(parentDeckId) => updateDeckDraft("parentDeckId", parentDeckId)}
        testId="learn-deck-parent-select"
      />
      <ActionButton type="submit" variant="secondary" icon={FolderPlus} className="core-deck-create-submit">
        Anlegen
      </ActionButton>
      {deckStatus ? <p id="learn-deck-create-status" className={`col-span-full core-body font-semibold ${deckStatusType === "alert" ? "core-status-error" : "core-status-info"}`} role={deckStatusType}>{deckStatus}</p> : null}
    </form>
  );

  return (
    <div className="grid min-w-0 gap-6">
      <LearningAreaHeader area="overview" onOpenCardSettings={actionsInIsland ? undefined : onOpenCardSettings} viewControl={actionsInIsland || !showsViewControl ? undefined : <CoreIconSegmentedControl ariaLabel="Stapelansicht" options={DECK_TREE_VIEW_OPTIONS} value={deckView} onValueChange={setDeckView} />} />

      <DeckTree
        rows={focusedDeckMissing ? [] : library.rows}
        mode="learn"
        view={deckView}
        contentAfterRows={deckCreateForm}
        collapsedDeckIds={collapsedDeckIds}
        onDeckExpansionChange={onSetDeckExpanded}
        revealDeckId={focusedDeckId}
        sort={deckSort}
        onSortChange={setDeckSort}
        onActivate={(row) => onOpenDeckContent(row.id)}
        onStudy={(row) => onStartDeck(row.deck)}
        onPractice={onPracticeDeck && ((row, returnFocus) => onPracticeDeck(row.deck, returnFocus))}
        variants={deckVariants}
        onOpenSettings={onOpenDeckSettings}
        onSetDeckCoreMode={onSetDeckCoreMode}
        onMoveDeck={onMoveDeck}
        onDeleteDeck={onDeleteDeck}
      />

      {focusedDeckMissing ? (
        <EmptyState
          icon={Layers}
          title="Stapel nicht gefunden oder nicht verfügbar."
          body="Der verlinkte Stapel wurde gelöscht oder steht in diesem Account nicht zur Verfügung."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <ActionButton type="button" variant="primary" onClick={() => onFocusDeck(null)}>
                Zu Lernen
              </ActionButton>
              <ActionButton type="button" variant="secondary" onClick={() => onOpenDecks(null)}>
                Zur Kartenverwaltung
              </ActionButton>
            </div>
          }
        />
      ) : decks.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="Keine Karten"
          body="Erstelle oder importiere zuerst einen Stapel."
          action={
            <ActionButton type="button" variant="primary" onClick={onOpenCardCreation}>
              Erstellen <ChevronRight className="inline align-[-3px]" size={16} aria-hidden="true" />
            </ActionButton>
          }
        />
      ) : null}
    </div>
  );
}
