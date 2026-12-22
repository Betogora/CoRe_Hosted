import React, { type ReactNode } from "react";
import { createPortal } from "react-dom";

interface DragChipContent {
  /** Identifies the dragged item; `leading` is only re-read when the key, label, status or validity change. */
  key: string;
  label: string;
  leading?: ReactNode;
  status?: string;
  invalid?: boolean;
}

interface Point { x: number; y: number }

const SETTLE_MS = 180;
const EDGE_PX = 8;
// Matches the chip's CSS offset, which keeps the pointer on its leading icon.
const POINTER_INSET_X = 22;

function sameContent(left: DragChipContent | null, right: DragChipContent) {
  return Boolean(left && left.key === right.key && left.label === right.label && left.status === right.status && left.invalid === right.invalid);
}

/**
 * The one floating chip for object drags. Moves write the position straight to the element, so a drag repaints
 * neither the caller nor the chip content. `end` glides the chip onto the drop target, or back to where the drag
 * began, and then removes it.
 */
export function useDragChip() {
  const [content, setContent] = React.useState<DragChipContent | null>(null);
  const element = React.useRef<HTMLDivElement | null>(null);
  const point = React.useRef<Point>({ x: 0, y: 0 });
  const origin = React.useRef<Point | null>(null);
  const timer = React.useRef<number | undefined>(undefined);

  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const move = React.useCallback((x: number, y: number) => {
    const chip = element.current;
    const maxX = chip ? window.innerWidth - chip.offsetWidth + POINTER_INSET_X - EDGE_PX : x;
    point.current = { x: Math.max(POINTER_INSET_X + EDGE_PX, Math.min(x, maxX)), y };
    if (chip) chip.style.translate = `${point.current.x}px ${point.current.y}px`;
  }, []);

  const show = React.useCallback((next: DragChipContent, x: number, y: number) => {
    window.clearTimeout(timer.current);
    origin.current ??= { x, y };
    if (element.current) delete element.current.dataset.settling;
    setContent((current) => sameContent(current, next) ? current : next);
    move(x, y);
  }, [move]);

  const end = React.useCallback((target: Element | null) => {
    const chip = element.current;
    const rect = target?.getBoundingClientRect();
    const destination = rect ? { x: rect.left + POINTER_INSET_X + EDGE_PX, y: rect.top + rect.height / 2 } : origin.current;
    origin.current = null;
    window.clearTimeout(timer.current);
    if (!chip || !destination || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setContent(null);
      return;
    }
    chip.dataset.settling = "true";
    move(destination.x, destination.y);
    timer.current = window.setTimeout(() => setContent(null), SETTLE_MS);
  }, [move]);

  const node = content && typeof document !== "undefined" ? createPortal(
    <div
      ref={element}
      className="core-drag-chip"
      data-testid="drag-chip"
      data-invalid={content.invalid ? "true" : undefined}
      aria-hidden="true"
      style={{ translate: `${point.current.x}px ${point.current.y}px` }}
    >
      {content.leading}
      <span className="core-drag-chip-text">
        <span className="core-drag-chip-label core-body font-semibold">{content.label}</span>
        {content.status ? <span className="core-drag-chip-status core-caption">{content.status}</span> : null}
      </span>
    </div>,
    document.body,
  ) : null;

  return { node, show, end };
}
