/** The only erratum module of the start graph: the app shell listens with it before any erratum code is loaded. */

interface ShortcutKeyEvent {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Strg+Umschalt+Punkt, on Apple devices ⌘⇧Punkt: unassigned in Chrome, Edge, Firefox and Safari. `code` instead of
 * `key`, because Umschalt+Punkt types a colon on German keyboards; AltGr arrives as Strg+Alt on Windows and never matches.
 */
export function isErratumShortcut(event: ShortcutKeyEvent): boolean {
  return event.code === "Period" && event.shiftKey && !event.altKey && (event.ctrlKey || event.metaKey);
}

export const ERRATUM_ARIA_KEYSHORTCUTS = "Control+Shift+Period Meta+Shift+Period";

export function erratumShortcutKeys(userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent): string[] {
  return [.../Mac|iPhone|iPad/.test(userAgent) ? ["⌘", "⇧"] : ["Strg", "Umschalt"], "Punkt"];
}
