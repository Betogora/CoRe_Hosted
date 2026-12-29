import React from "react";
import { File as FileIcon } from "lucide-react";
import { formatBytes } from "./screenConstants.ts";

interface ImportFileCardProps {
  file: File;
  progress?: { label: string; status: string; percent: number } | null;
  /** Follows the file size. */
  detail?: string;
  /** Replaces the file size. */
  outcome?: { label: string; failed?: boolean } | null;
  action: React.ReactNode;
  /** Takes a file dropped on the card. */
  onFile?: (file: File) => void | Promise<void>;
  children?: React.ReactNode;
  "data-testid": string;
}

/** The chosen file of an import; it takes the place of the drop field. */
export function ImportFileCard({ file, progress = null, outcome = null, detail, action, onFile, children, "data-testid": testId }: ImportFileCardProps) {
  const cardRef = React.useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = React.useState(false);
  // The buttons change with the state of the import; one that held the keyboard focus would drop it to the page.
  React.useEffect(() => {
    if (document.activeElement === document.body) cardRef.current?.focus({ preventScroll: true });
  }, [Boolean(progress), outcome?.label]);
  return (
    <section
      className="core-file-drop relative min-w-0 border-b data-[drop-state=dragging]:rounded-panel data-[drop-state=dragging]:!outline-offset-8 border-core-border pb-3"
      data-drop-state={onFile && dragging ? "dragging" : undefined}
      onDragEnter={onFile ? (event) => { event.preventDefault(); setDragging(true); } : undefined}
      onDragOver={onFile ? (event) => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } : undefined}
      onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false); }}
      onDrop={onFile ? (event) => { event.preventDefault(); setDragging(false); if (event.dataTransfer.files[0]) void onFile(event.dataTransfer.files[0]); } : undefined}
    >
      <div ref={cardRef} tabIndex={-1} className="flex min-h-control items-center gap-3 outline-none">
        <div
          className="flex min-w-0 flex-1 items-center gap-3"
          data-testid={testId}
          role={progress ? "progressbar" : undefined}
          aria-label={progress?.label}
          aria-valuemin={progress ? 0 : undefined}
          aria-valuemax={progress ? 100 : undefined}
          aria-valuenow={progress?.percent}
          aria-busy={progress ? true : undefined}
        >
          <FileIcon className="shrink-0 text-core-muted" size={20} aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="truncate core-body font-semibold text-core-text">{file.name}</p>
            <p className={`${detail ? "[overflow-wrap:anywhere]" : "truncate"} core-body ${outcome?.failed ? "text-core-danger-text" : "text-core-muted"}`}>{progress?.status ?? outcome?.label ?? (detail ? `${formatBytes(file.size)}, ${detail}` : formatBytes(file.size))}</p>
          </div>
          {progress ? (
            <>
              <p className="core-body font-semibold tabular-nums text-core-text">{progress.percent} %</p>
              <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-core-border" aria-hidden="true">
                <span data-testid="apkg-progress-fill" className="block h-full bg-core-action transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${progress.percent}%` }} />
              </span>
            </>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
