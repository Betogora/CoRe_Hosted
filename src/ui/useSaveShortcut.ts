import React from "react";
import { useStableCallback } from "./useStableCallback.ts";

/**
 * While `active` and no modal dialog covers the page, Ctrl/Cmd+S runs `save` and never opens the browser's save
 * dialog; `save` is null while there is nothing to save.
 */
export function useSaveShortcut(active: boolean, save: (() => void) | null) {
  const handleKeyDown = useStableCallback((event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "s") return;
    if (document.querySelector('[aria-modal="true"]')) return;
    event.preventDefault();
    if (!event.repeat) save?.();
  });
  React.useEffect(() => {
    if (!active) return;
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [active, handleKeyDown]);
}
