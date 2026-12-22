import React from "react";
import { createPortal } from "react-dom";
import { Upload } from "lucide-react";
import { useStableCallback } from "./useStableCallback.ts";

/** Browsers repeat dragover while a file hovers, also when it rests; it stops once the file leaves the window. */
const HIDE_AFTER_MS = 400;

function carriesFiles(event: DragEvent) {
  return Boolean(event.dataTransfer?.types.includes("Files"));
}

/**
 * Takes a file dropped anywhere on the page and shows where it goes while one is dragged over the window. A
 * `FileDropField` keeps its own drops, and the page shows no overlay above it.
 */
export function AppFileDrop({ title, caption, onFile }: { title: string; caption: string; onFile: (file: File) => void }) {
  const [shown, setShown] = React.useState(false);
  const take = useStableCallback(onFile);
  React.useEffect(() => {
    let timer = 0;
    const hide = () => {
      window.clearTimeout(timer);
      setShown(false);
    };
    const over = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      if (event.defaultPrevented) return hide();
      event.preventDefault();
      event.dataTransfer!.dropEffect = "copy";
      setShown(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(hide, HIDE_AFTER_MS);
    };
    const leave = (event: DragEvent) => {
      if (event.clientX <= 0 || event.clientY <= 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight) hide();
    };
    const drop = (event: DragEvent) => {
      hide();
      if (!carriesFiles(event) || event.defaultPrevented) return;
      event.preventDefault();
      const file = event.dataTransfer?.files[0];
      if (file) take(file);
    };
    window.addEventListener("dragenter", over);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      hide();
      window.removeEventListener("dragenter", over);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, [take]);
  if (!shown) return null;
  return createPortal(
    <div className="core-app-file-drop core-backdrop" data-testid="app-file-drop" aria-hidden="true">
      <div className="core-app-file-drop-panel">
        <Upload size={28} aria-hidden="true" />
        <p className="core-heading-3">{title}</p>
        <p className="core-body text-core-muted">{caption}</p>
      </div>
    </div>,
    document.body,
  );
}
