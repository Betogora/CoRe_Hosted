import React from "react";
import type { LucideIcon } from "lucide-react";

export interface ShellAction {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  lead?: boolean;
  /** Toggle state, shown in the button's form; absent for plain actions. */
  pressed?: boolean;
  /** Lead actions with the same group form one choice beside the island, with this accessible name. */
  group?: string;
  controls?: string;
  expanded?: boolean;
  /** Counter on the button, e.g. active filters; its label joins the accessible name. */
  count?: { value: number; label: string };
}

export const NO_SHELL_ACTIONS: readonly ShellAction[] = [];
// The document has one navigation island, so its content is a module store instead of state threaded through the app shell.
let shownActions = NO_SHELL_ACTIONS;
const listeners = new Set<() => void>();

// Islands ready to show actions; without one (product previews, tests, a failed load) pages keep their actions.
let islands = 0;

// Only the phone header carries the island; from 768 px the page shows its actions itself.
export const ISLAND_QUERY = "(max-width: 47.9375rem)";

function notify() {
  for (const listener of listeners) listener();
}

export function showShellActions(actions: readonly ShellAction[]) {
  shownActions = actions;
  notify();
}

export function subscribeShellActions(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const shownShellActions = () => shownActions;
export const islandMounted = () => islands > 0;

/** The mounted page's actions, for the navigation island; pages hand them over only while one is `hosting`. */
export function useShownShellActions(hosting: boolean) {
  React.useLayoutEffect(() => {
    if (!hosting) return undefined;
    islands += 1;
    notify();
    return () => {
      islands -= 1;
      notify();
    };
  }, [hosting]);
  return React.useSyncExternalStore(subscribeShellActions, shownShellActions, () => NO_SHELL_ACTIONS);
}
