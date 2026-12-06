import React from "react";
import type { LucideIcon } from "lucide-react";

export interface ShellAction {
  id: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  /** The page's main action: the island sets it apart and shows its label. */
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

// Mounted islands; without one (product previews, tests) pages keep their actions.
let islands = 0;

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

/** The mounted page's actions, for the navigation island, which hosts them while it is mounted. */
export function useShownShellActions() {
  React.useLayoutEffect(() => {
    islands += 1;
    notify();
    return () => {
      islands -= 1;
      notify();
    };
  }, []);
  return React.useSyncExternalStore(subscribeShellActions, shownShellActions, () => NO_SHELL_ACTIONS);
}
