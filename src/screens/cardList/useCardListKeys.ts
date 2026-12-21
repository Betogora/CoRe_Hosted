import React from "react";
import type { createCardTableRow } from "../../libraryModel.ts";
import { MOD_KEY, ShortcutsDialog, type ShortcutGroup } from "../../ui/ShortcutsDialog.tsx";
import { useStableCallback } from "../../ui/useStableCallback.ts";
import { cardActionShortcuts } from "./CardSelectionBar.tsx";
import { cardActionForKey } from "./cardSelectionModel.ts";
import type { CardSelectionState } from "./useCardSelection.ts";

const CARD_LIST_SHORTCUTS: ShortcutGroup[] = [
  { title: "Liste", shortcuts: [[`/ oder ${MOD_KEY} + F`, "Suche"], ["↑ / ↓", "Zwischen Karten wechseln"], ["X", "Karte auswählen, mit ⇧ bis hierhin"], [`${MOD_KEY} + A`, "Alle Treffer auswählen"], ["Escape", "Auswahl aufheben"], [`${MOD_KEY} + Z`, "Rückgängig"], ["?", "Diese Übersicht"]] },
  { title: "Karte oder Auswahl", shortcuts: cardActionShortcuts() },
];

/** The search field exists exactly while the card list shows. */
const searchField = () => document.querySelector<HTMLInputElement>('input[aria-label="Karten durchsuchen"]');

/**
 * Routes the card list's keys to the selection; returns what restores the focus once the action a key asked for ends,
 * on the row that asked, as soon as the reloaded list renders it, and the shortcut overview `?` opens.
 */
export function useCardListKeys({ selection, canSelect, rows, undo }: {
  selection: Pick<CardSelectionState, "selecting" | "toggle" | "clear" | "requestAction" | "selectAllHits">;
  canSelect: boolean;
  rows: ReadonlyMap<number, ReturnType<typeof createCardTableRow>>;
  /** Undoes the last action with Ctrl+Z; null without one. */
  undo: (() => void) | null;
}) {
  const keyActionRowRef = React.useRef<string | null>(null);
  const [focusRowAfterAction, setFocusRowAfterAction] = React.useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = React.useState(false);
  React.useEffect(() => {
    if (!focusRowAfterAction) return;
    const row = document.querySelector<HTMLElement>(`[data-testid="deck-card-${CSS.escape(focusRowAfterAction)}"]`);
    if (!row) return;
    row.focus({ preventScroll: true });
    setFocusRowAfterAction(null);
  }, [focusRowAfterAction, rows]);
  const handleListKey = useStableCallback((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.altKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (target?.closest('[role="dialog"], [role="menu"], [data-radix-popper-content-wrapper]') || document.querySelector('[aria-modal="true"]')) return;
    const command = event.ctrlKey || event.metaKey ? event.key.toLowerCase() : null;
    const search = searchField();
    // Also from the search field itself, so the browser's page search never opens over the list.
    if (command === "f" && !event.shiftKey && search) {
      event.preventDefault();
      search.focus();
      search.select();
      return;
    }
    // Text entry keeps its keys; a checkbox (the header's or a row's) leaves Escape, `/` and undo to the list.
    if (target && (target.isContentEditable || ["TEXTAREA", "SELECT"].includes(target.tagName) || (target instanceof HTMLInputElement && target.type !== "checkbox"))) return;
    if (command) {
      if (event.shiftKey) return;
      if (command === "a" && canSelect && search && rows.size) {
        event.preventDefault();
        selection.selectAllHits();
      } else if (command === "z" && undo) {
        event.preventDefault();
        undo();
      }
      return;
    }
    if (event.key === "/") {
      event.preventDefault();
      search?.focus();
      return;
    }
    if (event.key === "?" && search) {
      event.preventDefault();
      setShortcutsOpen(true);
      return;
    }
    if (event.key === "Escape" && selection.selecting) {
      event.preventDefault();
      selection.clear();
      return;
    }
    const cardId = target?.dataset.testid?.startsWith("deck-card-") ? target.dataset.testid.slice("deck-card-".length) : null;
    if (!cardId) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = (row: Element | null | undefined) => event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling;
      let row = step(target!.closest("tr"));
      while (row && !(row as HTMLElement).dataset.cardRow) row = step(row);
      const next = row?.querySelector<HTMLElement>('[data-testid^="deck-card-"]');
      if (!next) return;
      event.preventDefault();
      next.focus();
      return;
    }
    if (!canSelect) return;
    const key = event.key.toLowerCase();
    if (key === "x") {
      event.preventDefault();
      selection.toggle(cardId, event.shiftKey);
      return;
    }
    const request = cardActionForKey(event.key, [...rows.values()].find((row) => row.id === cardId)?.entry);
    if (!request) return;
    event.preventDefault();
    keyActionRowRef.current = cardId;
    selection.requestAction(cardId, request);
  });
  React.useEffect(() => {
    window.addEventListener("keydown", handleListKey);
    return () => window.removeEventListener("keydown", handleListKey);
  }, [handleListKey]);
  const refocusKeyRow = React.useCallback(() => {
    setFocusRowAfterAction(keyActionRowRef.current);
    keyActionRowRef.current = null;
  }, []);
  const shortcutsDialog = React.createElement(ShortcutsDialog, { open: shortcutsOpen, groups: CARD_LIST_SHORTCUTS, onClose: () => setShortcutsOpen(false) });
  return { refocusKeyRow, shortcutsDialog };
}
