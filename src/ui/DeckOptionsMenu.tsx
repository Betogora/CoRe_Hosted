import * as Popover from "@radix-ui/react-popover";
import React from "react";
import { Dumbbell, Layers, MoreHorizontal, MoveRight, Play, Settings, Shuffle, Sparkles, Trash2 } from "lucide-react";
import { createDeckPlacementValidator, type DeckMutationResult } from "../coreWorkspace.ts";
import type { CoreMode, Deck } from "../coreTypes.ts";
import type { DeckLibraryRow } from "../libraryModel.ts";
import type { VariantSupply } from "../variantSupply.ts";
import { ActionButton, IconButton } from "./actionUi.tsx";
import { ActionDialog, CoreModeControl } from "./coreUi.tsx";
import { DialogFrame } from "./DialogFrame.tsx";
import { DeckAppearanceIcon, getDeckAppearance } from "./deckAppearance.tsx";
import { useToast } from "./feedbackUi.tsx";
import { CoreVariantHint } from "./InfoHint.tsx";
import { DeckSelect } from "./selectUi.tsx";
import { CoreTooltip } from "./tooltipUi.tsx";
import type { MenuPoint } from "./useContextMenu.ts";

type DeckOptionsRow = Pick<DeckLibraryRow, "id" | "deck" | "path" | "coreMode" | "descendantCount" | "summary">;

/** What the menu of a deck with CoRe on offers for its variants. */
export interface DeckVariantActions {
  /** Null while the card catalog cannot answer. */
  loadSupply: (deckId: string) => Promise<VariantSupply | null>;
  onStudy: (cardIds: string[]) => unknown;
  onPrepare: (deck: Deck, cardIds: string[]) => unknown;
  /** One run at a time for the whole app. */
  preparing: boolean;
}

export interface DeckOptionsMenuProps {
  row: DeckOptionsRow;
  decks: Deck[];
  onStudy: () => void;
  onPractice?: (returnFocus: HTMLElement | null) => void;
  /** Absent while the card catalog is unavailable. */
  variants?: DeckVariantActions;
  onSetCoreMode: (deckId: string, mode: CoreMode) => unknown;
  onOpenSettings: (deckId: string) => unknown;
  onMoveDeck: (deckId: string, parentDeckId: string | null) => DeckMutationResult | null;
  /** Resolves false when the deck tree could not be deleted. */
  onDeleteDeck: (deckId: string) => Promise<boolean>;
  /** Opens the menu at this point instead of at its button, as a context menu. */
  menuPoint?: MenuPoint | null;
  onMenuPointClose?: () => void;
}

interface DeckDeleteDialogProps {
  open: boolean;
  deckName: string;
  descendantCount: number;
  totalCards: number;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  restoreFocus?: (reason: "cancel" | "discard" | "confirm") => void;
}

export function DeckDeleteDialog({ open, deckName, descendantCount, totalCards, deleting, onCancel, onConfirm, restoreFocus }: DeckDeleteDialogProps) {
  return (
    <ActionDialog
      open={open}
      title="Stapelbaum löschen?"
      description={<div className="grid gap-2"><p>„{deckName}“ und alle Inhalte dieses Stapelbaums werden als gelöscht markiert.</p><ul className="list-disc pl-6"><li>{descendantCount} Unterstapel</li><li>{totalCards} {totalCards === 1 ? "aktive Karte" : "aktive Karten"}</li></ul></div>}
      confirmLabel="Stapelbaum löschen"
      cancelLabel="Abbrechen"
      confirmLoading={deleting}
      destructive
      restoreFocus={restoreFocus}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}

/** Mounted with the open menu only, so nothing is counted for closed ones. */
function VariantStudyRow({ deck, variants }: { deck: Deck; variants: DeckVariantActions }) {
  const { loadSupply, onStudy, onPrepare, preparing } = variants;
  const [supply, setSupply] = React.useState<VariantSupply | null | "loading">("loading");
  React.useEffect(() => {
    let active = true;
    loadSupply(deck.id).then((loaded) => { if (active) setSupply(loaded); }, () => { if (active) setSupply(null); });
    return () => { active = false; };
  }, [deck.id, loadSupply, preparing]);
  const loaded = supply === "loading" ? null : supply;
  const atLeast = loaded?.partial ? "mind. " : "";
  const missing = loaded?.missing.length ?? 0;
  return (
    <>
      <Popover.Close asChild>
        <button type="button" className="core-menu-row" disabled={!loaded?.ready.length} data-testid={`deck-variants-button-${deck.id}`} onClick={() => loaded && onStudy(loaded.ready)}>
          <Shuffle size={16} aria-hidden="true" />Nur Varianten lernen
          <span className="ml-auto pl-4 core-caption tabular-nums text-core-muted" aria-live="polite">{supply === "loading" ? "…" : loaded ? `${atLeast}${loaded.ready.length.toLocaleString("de-DE")} bereit` : "unbekannt"}</span>
        </button>
      </Popover.Close>
      {loaded && !loaded.ready.length && missing ? (
        <div className="mx-1 mb-1 grid gap-2 rounded-control bg-core-subtle p-3" data-testid={`deck-variants-missing-${deck.id}`}>
          <p className="core-body text-core-secondary">{`${atLeast}${missing.toLocaleString("de-DE")} ${missing === 1 ? "fällige Karte hat" : "fällige Karten haben"} noch keine Variante.`}</p>
          <Popover.Close asChild>
            <ActionButton variant="secondary" icon={Sparkles} disabled={preparing} onClick={() => onPrepare(deck, loaded.missing)}>{preparing ? "Wird vorbereitet" : "Jetzt vorbereiten"}</ActionButton>
          </Popover.Close>
        </div>
      ) : null}
    </>
  );
}

export const DeckOptionsMenu = React.memo(function DeckOptionsMenu({ row, decks, onStudy, onPractice, variants, onSetCoreMode, onOpenSettings, onMoveDeck, onDeleteDeck, menuPoint = null, onMenuPointClose }: DeckOptionsMenuProps) {
  const [open, setOpen] = React.useState(false);
  const anchor = React.useMemo(() => menuPoint && { current: { getBoundingClientRect: () => DOMRect.fromRect(menuPoint) } }, [menuPoint]);
  // Outlives the point, which is gone by the time the closing menu hands the focus back.
  const openedAtPoint = React.useRef(false);
  if (menuPoint) openedAtPoint.current = true;
  const [moveDialogOpen, setMoveDialogOpen] = React.useState(false);
  const [moveTargetId, setMoveTargetId] = React.useState(row.deck.parentDeckId ?? "");
  const [moveError, setMoveError] = React.useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const showToast = useToast();
  // The menu hands the focus back to its button only after a dialog it opens closes; returning it while the dialog
  // opens would show the button's tooltip above the dialog.
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const openingDialog = React.useRef(false);
  const deckAppearance = getDeckAppearance(row.deck);
  const validMoveTargetDeckIds = React.useMemo(() => {
    if (!moveDialogOpen) return [];
    const validatePlacement = createDeckPlacementValidator(decks, row.id);
    const validIds: string[] = [];
    for (const candidate of decks) {
      if (validatePlacement(candidate.id) === null) validIds.push(candidate.id);
    }
    return validIds;
  }, [decks, moveDialogOpen, row.id]);

  function openMoveDialog() {
    openingDialog.current = true;
    setMoveTargetId(row.deck.parentDeckId ?? "");
    setMoveError("");
    setMoveDialogOpen(true);
  }

  function closeMoveDialog() {
    setMoveDialogOpen(false);
    setMoveError("");
  }

  function confirmMove() {
    const result = onMoveDeck(row.id, moveTargetId || null);
    if (result?.error) {
      setMoveError(result.error);
      return;
    }

    const target = decks.find((candidate) => candidate.id === moveTargetId);
    if (result?.changedDeckIds.length === 0) showToast(`Stapel „${row.deck.name}“ bleibt an der bisherigen Stelle.`, { tone: "info" });
    else showToast(target ? `Stapel „${row.deck.name}“ unter „${target.name}“ verschoben.` : `Stapel „${row.deck.name}“ auf die Hauptebene verschoben.`);
    setMoveDialogOpen(false);
  }

  function openDeleteDialog() {
    openingDialog.current = true;
    setDeleteDialogOpen(true);
  }

  async function confirmDelete() {
    setDeleting(true);
    const deleted = await onDeleteDeck(row.id).catch(() => false);
    setDeleting(false);
    if (!deleted) {
      showToast("Der Stapel konnte nicht gelöscht werden.", { tone: "error" });
      return;
    }
    setDeleteDialogOpen(false);
    showToast(`Stapel „${row.deck.name}“ gelöscht.`);
  }

  return (
    <>
      <Popover.Root open={open || Boolean(menuPoint)} onOpenChange={(next) => {
        setOpen(next);
        if (next) openedAtPoint.current = false;
        else onMenuPointClose?.();
      }}>
        {anchor ? <Popover.Anchor virtualRef={anchor} /> : null}
        <CoreTooltip label={`Stapeloptionen für ${row.deck.name}`} deckAppearance={deckAppearance}>
          <Popover.Trigger asChild>
            <IconButton
              ref={triggerRef}
              label={`Stapeloptionen für ${row.path}`}
              icon={MoreHorizontal}
              variant="ghost"
              className="core-deck-icon-action pointer-events-auto"
              data-testid={`deck-options-${row.id}`}
            />
          </Popover.Trigger>
        </CoreTooltip>
        <Popover.Portal>
          <Popover.Content
            data-testid={`deck-options-menu-${row.id}`}
            onCloseAutoFocus={(event) => {
              if (openingDialog.current) {
                openingDialog.current = false;
                event.preventDefault();
              } else if (openedAtPoint.current) {
                // A context menu hands the focus back to its row, not to the options button.
                event.preventDefault();
                triggerRef.current?.closest("[data-deck-row]")?.querySelector<HTMLElement>("[data-deck-row-activation]")?.focus();
              }
            }}
            align={anchor ? "start" : "end"}
            sideOffset={6}
            collisionPadding={16}
            className="core-overlay z-[60] grid w-[min(18rem,calc(100vw-1.5rem))] gap-1 rounded-panel p-1.5"
          >
            <div className="flex min-w-0 items-center gap-2.5 px-2.5 pt-2">
              <DeckAppearanceIcon appearance={deckAppearance} className="size-4" iconSize={16} data-deck-icon="true" style={{ backgroundColor: "transparent" }} />
              <div className="min-w-0">
                <p className="break-words core-body font-semibold text-core-text">{row.deck.name}</p>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 px-2.5 pb-2.5 pt-2">
              <div className="min-w-0">
                <span className="flex items-center gap-1 core-body font-semibold text-core-text">CoRe<CoreVariantHint /></span>
                <span className="block core-caption text-core-muted">{row.coreMode === "on" ? "Automatische Varianten" : "Nur Originale"}</span>
              </div>
              <CoreModeControl value={row.coreMode} onChange={(mode) => onSetCoreMode(row.id, mode)} />
            </div>
            <div className="-mx-1.5 grid gap-0.5 border-t border-core-border px-1.5 py-1.5">
              <Popover.Close asChild>
                <button type="button" className="core-menu-row" onClick={onStudy}>
                  <Play size={16} fill="currentColor" aria-hidden="true" />Lernen
                </button>
              </Popover.Close>
              {variants && row.coreMode === "on" ? <VariantStudyRow deck={row.deck} variants={variants} /> : null}
              {onPractice ? (
                <Popover.Close asChild>
                  <button type="button" className="core-menu-row" data-testid={`deck-practice-button-${row.id}`} onClick={() => {
                    openingDialog.current = true;
                    onPractice(triggerRef.current);
                  }}>
                    <Dumbbell size={16} aria-hidden="true" />Alle Karten frei üben
                  </button>
                </Popover.Close>
              ) : null}
            </div>
            <div className="-mx-1.5 grid gap-0.5 border-t border-core-border px-1.5 pt-1.5">
              <Popover.Close asChild>
                <button type="button" className="core-menu-row" onClick={() => onOpenSettings(row.id)}>
                  <Settings size={16} aria-hidden="true" />Einstellungen
                </button>
              </Popover.Close>
              <Popover.Close asChild>
                <button type="button" className="core-menu-row" data-testid={`deck-move-button-${row.id}`} onClick={openMoveDialog}>
                  <MoveRight size={16} aria-hidden="true" />Verschieben
                </button>
              </Popover.Close>
              <Popover.Close asChild>
                <button type="button" className="core-menu-row" data-tone="danger" data-testid={`deck-delete-button-${row.id}`} onClick={openDeleteDialog}>
                  <Trash2 size={16} aria-hidden="true" />Löschen
                </button>
              </Popover.Close>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>

      {moveDialogOpen ? (
        <DialogFrame
          open
          title="Stapel verschieben"
          size="s"
          returnFocusRef={triggerRef}
          onClose={closeMoveDialog}
          footer={(
            <>
              <ActionButton variant="secondary" onClick={closeMoveDialog}>Abbrechen</ActionButton>
              <ActionButton variant="primary" icon={MoveRight} onClick={confirmMove}>Verschieben</ActionButton>
            </>
          )}
        >
              <DeckSelect
                ariaLabel={`Ziel für ${row.deck.name}`}
                className="w-full"
                value={moveTargetId}
                decks={decks}
                selectableDeckIds={validMoveTargetDeckIds}
                specialOption={{ value: "", label: "Hauptebene", icon: Layers }}
                onValueChange={(value) => {
                  setMoveTargetId(value);
                  setMoveError("");
                }}
              />
              {moveError ? <p className="core-body mt-3 font-semibold text-core-text" role="alert">{moveError}</p> : null}
        </DialogFrame>
      ) : null}

      <DeckDeleteDialog
        open={deleteDialogOpen}
        deckName={row.deck.name}
        descendantCount={row.descendantCount}
        totalCards={row.summary.totalCards}
        deleting={deleting}
        restoreFocus={(reason) => { if (reason === "cancel") triggerRef.current?.focus(); }}
        onCancel={() => setDeleteDialogOpen(false)}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
});
