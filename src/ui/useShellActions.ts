import React from "react";
// Pages load lazily; registering stays out of the start graph with them (the shell only reads, in shellActions.ts).
import { islandMounted, NO_SHELL_ACTIONS, showShellActions, shownShellActions, subscribeShellActions, type ShellAction } from "./shellActions.ts";

function sameShape(registered: readonly ShellAction[], actions: readonly ShellAction[]) {
  return registered.length === actions.length && registered.every((entry, index) => {
    const action = actions[index];
    return entry.id === action.id && entry.label === action.label && entry.icon === action.icon && entry.disabled === action.disabled && entry.lead === action.lead && entry.pressed === action.pressed
      && entry.group === action.group && entry.controls === action.controls && entry.expanded === action.expanded && entry.count?.value === action.count?.value && entry.count?.label === action.count?.label;
  });
}

// Only the phone header carries the island; from 768 px the page shows its actions itself.
const ISLAND_QUERY = "(max-width: 47.9375rem)";

function subscribeIsland(listener: () => void) {
  const query = window.matchMedia(ISLAND_QUERY);
  query.addEventListener("change", listener);
  const unsubscribe = subscribeShellActions(listener);
  return () => {
    query.removeEventListener("change", listener);
    unsubscribe();
  };
}

/**
 * Shows the page's own actions in the navigation island while the page is mounted; the page keeps state and handlers.
 * Returns whether the island shows them; otherwise the page renders them itself.
 */
export function useShellActions(pageActions: readonly ShellAction[]) {
  const inIsland = React.useSyncExternalStore(subscribeIsland, () => islandMounted() && window.matchMedia(ISLAND_QUERY).matches, () => false);
  const actions = inIsland ? pageActions : NO_SHELL_ACTIONS;
  const latest = React.useRef(actions);
  const registered = React.useRef<readonly ShellAction[] | null>(null);
  // Registers before paint, so the island switches together with the page.
  React.useLayoutEffect(() => {
    latest.current = actions;
    if (registered.current && sameShape(registered.current, actions)) return;
    // Handlers change with every render; the island keeps its entry and reaches the latest one through the page.
    registered.current = actions.map((action) => ({ ...action, onSelect: () => latest.current.find((current) => current.id === action.id)?.onSelect() }));
    showShellActions(registered.current);
  });
  React.useLayoutEffect(() => () => {
    // Unregisters by identity, so a replaced page never removes the next page's actions.
    if (shownShellActions() === registered.current) showShellActions(NO_SHELL_ACTIONS);
    registered.current = null;
  }, []);
  return inIsland;
}
