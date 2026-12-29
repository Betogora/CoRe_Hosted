import React from "react";
import { FileUp, Upload } from "lucide-react";
import { ActionButton, IconButton } from "./actionUi.tsx";
import { CoreTooltip } from "./tooltipUi.tsx";
import { useMediaQuery } from "./useMediaQuery.ts";

export interface FileDropFieldProps {
  accept: string;
  ariaLabel: string;
  prompt: string;
  detail?: string;
  actionLabel: string;
  onFile: (file: File) => void | Promise<void>;
  label?: string;
  pasteImages?: boolean;
  disabled?: boolean;
  busy?: boolean;
  children?: React.ReactNode;
}

function useFileDrop(onFile: (file: File) => void | Promise<void>, inactive: boolean) {
  const [dragging, setDragging] = React.useState(false);
  // Dragged text is none of our business; the fields nearby take it.
  const withFiles = (event: React.DragEvent) => event.dataTransfer.types.includes("Files");
  return {
    onDragEnter: (event: React.DragEvent) => { if (!withFiles(event)) return; event.preventDefault(); if (!inactive) setDragging(true); },
    onDragOver: (event: React.DragEvent) => { if (!withFiles(event)) return; event.preventDefault(); event.dataTransfer.dropEffect = inactive ? "none" : "copy"; if (!inactive) setDragging(true); },
    onDragLeave: (event: React.DragEvent) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); },
    onDrop: (event: React.DragEvent) => { if (!withFiles(event)) return; event.preventDefault(); setDragging(false); if (event.dataTransfer.files[0] && !inactive) void onFile(event.dataTransfer.files[0]); },
    "data-file-drop-field": "true",
    "data-drop-state": inactive ? "inactive" : dragging ? "dragging" : "idle",
  };
}

/** Shows a chosen file; `children` places the button that replaces it, and a drop anywhere on the area does the same. */
export function FileReplaceArea({ accept, label, onFile, disabled = false, className = "", children }: {
  accept: string;
  label: string;
  onFile: (file: File) => void | Promise<void>;
  disabled?: boolean;
  className?: string;
  children: (replaceButton: React.ReactNode) => React.ReactNode;
}) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const areaRef = React.useRef<HTMLDivElement>(null);
  // The button that opened the file dialog left with the previous view and dropped the focus to the page.
  React.useEffect(() => {
    if (document.activeElement === document.body) areaRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div ref={areaRef} tabIndex={-1} {...useFileDrop(onFile, disabled)} className={`core-file-replace relative min-w-0 outline-none ${className}`}>
      <input ref={inputRef} className="sr-only" type="file" accept={accept} disabled={disabled} tabIndex={-1} aria-hidden="true" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void onFile(file); }} />
      {children(<CoreTooltip label={label}><IconButton type="button" variant="ghost" icon={FileUp} label={label} disabled={disabled} onClick={() => inputRef.current?.click()} /></CoreTooltip>)}
    </div>
  );
}

export function FileDropField({ accept, ariaLabel, prompt, detail, actionLabel, onFile, label, pasteImages = false, disabled, busy, children }: FileDropFieldProps) {
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const inactive = Boolean(disabled || busy);
  // Nothing can be dropped with a finger, so the field is only its button there.
  const touch = useMediaQuery("(hover: none) and (pointer: coarse)");
  const drop = useFileDrop(onFile, inactive);

  function take(files: FileList | null | undefined) {
    if (files?.[0] && !inactive) void onFile(files[0]);
  }

  function paste(event: React.ClipboardEvent<HTMLDivElement>) {
    const file = [...event.clipboardData.files].find((item) => item.type.startsWith("image/"))
      ?? [...event.clipboardData.items].find((item) => item.kind === "file" && item.type.startsWith("image/"))?.getAsFile();
    if (file && !inactive) {
      event.preventDefault();
      void onFile(file);
    }
  }

  return (
    <div className="grid gap-2">
      {label ? <span className="core-field-label">{label}</span> : null}
      <div
        role="group"
        aria-label={ariaLabel}
        aria-disabled={inactive || undefined}
        aria-busy={busy || undefined}
        tabIndex={pasteImages && !inactive ? 0 : undefined}
        onPaste={pasteImages ? paste : undefined}
        {...drop}
        className={touch ? "grid gap-2 text-center outline-none" : "core-file-drop grid min-h-32 content-center justify-items-center gap-4 rounded-panel border border-dashed border-core-border-strong bg-core-surface p-5 text-center outline-none transition"}
      >
        <input ref={inputRef} className="sr-only" type="file" accept={accept} disabled={inactive} tabIndex={-1} onChange={(event) => { take(event.currentTarget.files); event.currentTarget.value = ""; }} />
        {children ? <div className="w-full min-w-0 text-left">{children}</div> : touch ? null : <div className="grid gap-1">
          <p className="core-body font-semibold text-core-text">{prompt}</p>
          {detail ? <p className="core-body text-core-secondary">{detail}</p> : null}
        </div>}
        <ActionButton type="button" variant={touch && !children ? "primary" : "secondary"} icon={Upload} disabled={inactive} onClick={() => inputRef.current?.click()}>
          {actionLabel}
        </ActionButton>
        {touch && !children && detail ? <p className="core-body text-core-secondary">{detail}</p> : null}
      </div>
    </div>
  );
}
