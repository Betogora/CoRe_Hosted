import React from "react";
import { DEFAULT_DECK_TREE_SORT, type DeckTreeSort, type DeckTreeSortField } from "#core/libraryModel.ts";

export type DeckTreeView = "list" | "tiles";

const DECK_TREE_VIEW_STORAGE_KEY = "core.deckView.v1";
const DECK_TREE_VIEW_EVENT = "core:deck-tree-view";

function readStoredDeckTreeView(): DeckTreeView {
  if (typeof window === "undefined") return "list";
  try {
    return window.localStorage.getItem(DECK_TREE_VIEW_STORAGE_KEY) === "tiles" ? "tiles" : "list";
  } catch {
    return "list";
  }
}

/** One browser-local choice for every surface; a change reaches the other mounted surfaces at once. */
export function useStoredDeckTreeView() {
  const [view, setView] = React.useState(readStoredDeckTreeView);
  React.useEffect(() => {
    const follow = (event: Event) => setView((event as CustomEvent<DeckTreeView>).detail);
    window.addEventListener(DECK_TREE_VIEW_EVENT, follow);
    return () => window.removeEventListener(DECK_TREE_VIEW_EVENT, follow);
  }, []);
  const changeView = React.useCallback((next: DeckTreeView) => {
    setView(next);
    try {
      window.localStorage.setItem(DECK_TREE_VIEW_STORAGE_KEY, next);
    } catch {
      // Die Ansicht bleibt ohne browserlokale Speicherung umschaltbar.
    }
    window.dispatchEvent(new CustomEvent(DECK_TREE_VIEW_EVENT, { detail: next }));
  }, []);
  return [view, changeView] as const;
}

const DECK_TREE_SORT_STORAGE_KEY = "core.deckSort.v1";
const DECK_TREE_SORT_FIELDS: readonly DeckTreeSortField[] = ["name", "newCards", "inProgressCards", "dueCards"];

function readStoredDeckTreeSort(): DeckTreeSort {
  if (typeof window === "undefined") return DEFAULT_DECK_TREE_SORT;
  try {
    const [field, direction] = (window.localStorage.getItem(DECK_TREE_SORT_STORAGE_KEY) ?? "").split(":");
    const storedField = DECK_TREE_SORT_FIELDS.find((candidate) => candidate === field);
    return storedField && (direction === "asc" || direction === "desc") ? { field: storedField, direction } : DEFAULT_DECK_TREE_SORT;
  } catch {
    return DEFAULT_DECK_TREE_SORT;
  }
}

/** Browser-local like the view, so the order survives a study session. */
export function useStoredDeckTreeSort() {
  const [sort, setSort] = React.useState(readStoredDeckTreeSort);
  const changeSort = React.useCallback((next: DeckTreeSort) => {
    setSort(next);
    try {
      window.localStorage.setItem(DECK_TREE_SORT_STORAGE_KEY, `${next.field}:${next.direction}`);
    } catch {
      // Die Sortierung gilt dann nur, solange die Ansicht offen ist.
    }
  }, []);
  return [sort, changeSort] as const;
}
