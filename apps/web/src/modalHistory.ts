/**
 * History entries of open dialogs, so the browser's Back (also Android's back gesture) closes the topmost dialog before
 * it leaves the page. A dialog entry repeats the URL and state of the route's entry below it and adds its depth.
 */
const DEPTH_KEY = "coreModalDepth";

export interface ModalHistoryTarget {
  history: Pick<History, "state" | "pushState" | "go">;
}

interface DialogEntry {
  close: () => void;
  open: boolean;
}

function depthOf(state: unknown) {
  const depth = state && typeof state === "object" ? (state as Record<string, unknown>)[DEPTH_KEY] : undefined;
  return typeof depth === "number" ? depth : 0;
}

/** `state` without a dialog's depth, for a route's entry; a reload on a dialog's entry keeps the depth in the state. */
export function withoutModalDepth(state: unknown): Record<string, unknown> | null {
  if (!state || typeof state !== "object") return null;
  const { [DEPTH_KEY]: _depth, ...route } = state as Record<string, unknown>;
  return route;
}

export function createModalHistory() {
  let target: ModalHistoryTarget | null = null;
  /** Dialogs whose entry lies above the route's own entry, bottom first; `entries[i]` has depth i + 1. */
  const entries: DialogEntry[] = [];
  /** The dialog entry written last; nothing lies above it while its dialog is open. */
  let lastPushed: DialogEntry | null = null;
  /**
   * Traversals started here, in order. Only the first travels: a second `go` before its popstate would count from an
   * entry that is not reached yet. `own` ones only move between dialog entries, so the routes ignore their popstate.
   */
  const traversals: Array<{ delta: number; own: boolean }> = [];
  /** History writes that wait until no traversal travels, so they land on the entry it reaches. */
  let waiting: Array<() => void> = [];

  const settle = (run: () => void) => {
    if (traversals.length) waiting.push(run);
    else run();
  };

  function traverse(delta: number, own: boolean) {
    if (!target || !delta) return;
    traversals.push({ delta, own });
    if (traversals.length === 1) target.history.go(delta);
  }

  function push(entry: DialogEntry) {
    if (!target) return;
    entries.push(entry);
    lastPushed = entry;
    const state = target.history.state && typeof target.history.state === "object" ? target.history.state : {};
    target.history.pushState({ ...state, [DEPTH_KEY]: entries.length }, "");
  }

  return {
    /** Starts giving dialogs entries in this history; until the returned detach, which forgets them. */
    attach(next: ModalHistoryTarget) {
      target = next;
      return () => {
        target = null;
        entries.length = 0;
        traversals.length = 0;
        waiting = [];
      };
    },

    /** Gives an opened dialog an entry that Back closes it with; returns what the dialog calls once it has closed. */
    open(close: () => void) {
      const entry: DialogEntry = { close, open: true };
      settle(() => {
        if (entry.open) push(entry);
      });
      return () => {
        entry.open = false;
        const index = entries.indexOf(entry);
        if (index < 0) return;
        traverse(index - entries.length, true);
        entries.splice(index);
      };
    },

    /** Moves `delta` route entries, counted from the route below the open dialogs; those keep no entry. */
    go(delta: number) {
      traverse(delta - entries.splice(0).length, false);
    },

    /**
     * Writes a route's entry without the dialog entries above the current one; the dialogs keep no entry. `run` learns
     * whether to replace the entry it finds. A new route takes the place of a single dialog's entry at once: stepping
     * back first would leave a moment in which the user's Back goes one page too far.
     */
    write(run: (replace: boolean) => void, replace: boolean) {
      if (!replace && entries.length === 1 && entries[0] === lastPushed) {
        entries.length = 0;
        run(true);
        return;
      }
      if (entries.length) traverse(-entries.splice(0).length, true);
      settle(() => run(replace));
    },

    /** Takes every popstate before the routes; true for the dialogs' own steps, which leave the route as it is. */
    handlePopState(state: unknown) {
      const arrived = traversals.shift();
      if (arrived) {
        if (traversals.length) target?.history.go(traversals[0].delta);
        else waiting.splice(0).forEach((run) => run());
        return arrived.own;
      }
      const depth = depthOf(state);
      // Forward reached the entry of a dialog that has closed: back to the route below it.
      if (depth > entries.length) {
        traverse(entries.length - depth, true);
        return false;
      }
      // The entries come back at once and go again as their dialogs close: one that asks before closing stays open,
      // and its question opens above it.
      const closing = entries.splice(depth);
      closing.forEach(push);
      [...closing].reverse().forEach((entry) => entry.close());
      return false;
    },
  };
}

export const modalHistory = createModalHistory();
