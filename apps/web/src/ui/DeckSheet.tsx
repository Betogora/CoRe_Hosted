import * as Popover from "@radix-ui/react-popover";
import React from "react";
import { ChevronDown } from "lucide-react";
import { createPortal } from "react-dom";
import type { Deck } from "#core/coreTypes.ts";
import { getVisibleDeckDepth } from "#core/deckHierarchy.ts";
import { CloseButton } from "./actionUi.tsx";
import { DeckAppearanceIcon } from "./deckAppearance.tsx";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.ts";
import { useModalDialog } from "./useModalDialog.ts";

/** Up to this many subdecks a sheet shows its whole branch; a larger one starts with the first level and lets branches open. */
const OPEN_BRANCH_LIMIT = 12;
// Matches the 48rem breakpoint in styles.css below which the sheet comes from the bottom.
const BOTTOM_QUERY = "(max-width: 47.9375rem)";
const EDGE_GAP = 16;
/** A side of the anchor with room for the sheet, or this much of it, needs no better one. */
const ENOUGH_HEIGHT = 384;
const ROW_HEIGHT = 56;

export interface DeckSheetNode {
  id: string;
  name: string;
  path: string;
  deck: Deck;
  children: DeckSheetNode[];
}

/** Trees of `rows`, which come in tree order with their depth. */
export function buildDeckSheetNodes(rows: readonly { deck: Deck; depth: number; path: string }[]): DeckSheetNode[] {
  const roots: DeckSheetNode[] = [];
  const trail: DeckSheetNode[] = [];
  for (const { deck, depth, path } of rows) {
    trail.length = Math.min(depth, trail.length);
    const parent = trail.at(-1);
    const node: DeckSheetNode = { id: deck.id, name: deck.name, path, deck, children: [] };
    (parent?.children ?? roots).push(node);
    trail.push(node);
  }
  return roots;
}

export interface DeckSheetRow {
  node: DeckSheetNode;
  /** Depth below the deck the sheet belongs to. */
  depth: number;
  /** Button that opens the row's own branch, null while the sheet shows all of them. */
  toggle: React.ReactNode;
  /** Only in the sheet from the bottom: a route opened above it takes over its history entry, so it closes after that. */
  close?: () => void;
}

interface DeckSheetProps {
  node: DeckSheetNode;
  /** Renders one `li` per subdeck. */
  renderRow: (row: DeckSheetRow) => React.ReactNode;
  /** Only in the sheet from the bottom, which covers the tile it belongs to. */
  bottomHeader?: React.ReactNode;
}

interface DeckSheetAnchorProps extends DeckSheetProps, Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  /** Gets the button that opens the sheet, null for a deck without subdecks. */
  children: (toggle: React.ReactNode) => React.ReactNode;
}

type Placement = Required<Pick<Popover.PopoverContentProps, "side" | "align">>;

function subscribeBottomQuery(onChange: () => void) {
  const query = window.matchMedia(BOTTOM_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Below the anchor, else above, else beside it; set on opening, so the sheet never changes sides while it is read. */
function placeSheet(anchor: Element, node: DeckSheetNode): Placement {
  const rowCount = flattenBranch(node).length;
  const enough = Math.min(ENOUGH_HEIGHT, (rowCount > OPEN_BRANCH_LIMIT ? node.children.length : rowCount) * ROW_HEIGHT);
  const box = anchor.getBoundingClientRect();
  const below = window.innerHeight - box.bottom - EDGE_GAP;
  const above = box.top - EDGE_GAP;
  const beside = Math.max(window.innerHeight - box.top, box.bottom) - EDGE_GAP;
  if (below < enough && above < enough && beside > Math.max(below, above)) {
    const align = window.innerHeight - box.top >= box.bottom ? "start" : "end";
    if (window.innerWidth - box.right >= box.width) return { side: "right", align };
    if (box.left >= box.width) return { side: "left", align };
  }
  return { side: below >= enough || below >= above ? "bottom" : "top", align: "start" };
}

function flattenBranch(node: DeckSheetNode, depth = 0, above: string[] = []): { node: DeckSheetNode; depth: number; above: string[] }[] {
  return node.children.flatMap((child) => [{ node: child, depth, above }, ...flattenBranch(child, depth + 1, [...above, child.id])]);
}

export const SubdeckToggle = React.forwardRef<HTMLButtonElement, { count: number; path: string; open: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>>(function SubdeckToggle({ count, path, open, className = "", ...props }, ref) {
  return (
    <button ref={ref} type="button" {...props} className={`core-subdeck-toggle ${className}`.trim()} aria-expanded={open} aria-label={`${count} Unterstapel von ${path} ${open ? "ausblenden" : "anzeigen"}`}>
      {count} Unterstapel
      <ChevronDown size={16} aria-hidden="true" />
    </button>
  );
});

function SheetRows({ node, renderRow, close }: Pick<DeckSheetProps, "node" | "renderRow"> & Pick<DeckSheetRow, "close">) {
  const rows = flattenBranch(node);
  const collapsible = rows.length > OPEN_BRANCH_LIMIT;
  const [openIds, setOpenIds] = React.useState<ReadonlySet<string>>(new Set());
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = React.useState({ above: false, below: false });

  const measure = React.useCallback(() => {
    const scroll = scrollRef.current;
    if (!scroll) return;
    const next = { above: scroll.scrollTop > 4, below: scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight > 4 };
    setOverflow((current) => current.above === next.above && current.below === next.below ? current : next);
  }, []);

  React.useLayoutEffect(() => {
    const scroll = scrollRef.current!;
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    observer.observe(scroll.firstElementChild!);
    return () => observer.disconnect();
  }, [measure]);

  function toggle(id: string, row: HTMLElement | null) {
    const opens = !openIds.has(id);
    setOpenIds((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
    if (opens) requestAnimationFrame(() => requestAnimationFrame(() => row?.nextElementSibling?.scrollIntoView({ block: "nearest" })));
  }

  return (
    <div ref={scrollRef} className="core-deck-sheet-scroll" data-overflow-above={overflow.above || undefined} data-overflow-below={overflow.below || undefined} onScroll={measure}>
      <ul>
        {rows.filter((row) => !collapsible || row.above.every((id) => openIds.has(id))).map(({ node: child, depth }) => {
          const open = openIds.has(child.id);
          return <React.Fragment key={child.id}>{renderRow({
            node: child,
            depth: getVisibleDeckDepth(depth),
            toggle: collapsible && child.children.length ? <SubdeckToggle count={child.children.length} path={child.path} open={open} onClick={(event) => toggle(child.id, event.currentTarget.closest("li"))} /> : null,
            close,
          })}</React.Fragment>;
        })}
      </ul>
    </div>
  );
}

function BottomDeckSheet({ node, renderRow, bottomHeader, onClose }: DeckSheetProps & { onClose: () => void }) {
  const { dialogRef, initialFocusRef } = useModalDialog({ open: true, onClose, stopEscapePropagation: true });
  return createPortal(
    <div className="core-deck-sheet-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={`Unterstapel von ${node.path}`} className="core-deck-sheet" data-side="page-bottom">
        <header className="core-deck-sheet-header">
          <DeckAppearanceIcon deck={node.deck} className="size-6" iconSize={20} />
          <h2>{node.name}</h2>
          {bottomHeader}
          <CloseButton ref={initialFocusRef} label="Unterstapel schließen" onClick={onClose} />
        </header>
        <SheetRows node={node} renderRow={renderRow} close={onClose} />
      </div>
    </div>,
    document.body,
  );
}

/**
 * Tile of a deck whose subdecks open as a sheet over the page: as wide as the tile and attached to it, on a phone from
 * the bottom. Nothing on the page moves.
 */
export function DeckSheetAnchor({ node, renderRow, bottomHeader, children, ...props }: DeckSheetAnchorProps) {
  const bottom = React.useSyncExternalStore(subscribeBottomQuery, () => window.matchMedia(BOTTOM_QUERY).matches, () => false);
  const [placement, setPlacement] = React.useState<Placement | null>(null);
  const anchorRef = React.useRef<HTMLDivElement>(null);
  const sheetRef = React.useRef<HTMLDivElement>(null);
  const count = node.children.length;
  const open = placement !== null && count > 0;
  const setOpen = (next: boolean) => setPlacement(next ? placeSheet(anchorRef.current!, node) : null);

  // Turning the phone swaps the sheet, and a sheet that lost its last subdeck must not come back with the next one.
  useBrowserLayoutEffect(() => setPlacement(null), [bottom, count === 0]);

  // Preact's portals do not bubble to their component, so Radix takes the menus and dialogs of the rows for outside.
  const keepForOwnLayer = (event: { target: EventTarget | null; preventDefault: () => void }) => {
    const layer = event.target instanceof Element ? event.target.closest("[data-radix-popper-content-wrapper], [role='dialog'], [role='alertdialog'], .core-backdrop") : null;
    if (layer && !layer.contains(anchorRef.current) && !layer.contains(sheetRef.current)) event.preventDefault();
  };

  return (
    <Popover.Root open={open && !bottom} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <div {...props} ref={anchorRef} data-sheet-side={open && !bottom ? `${placement.side}-${placement.align}` : undefined}>
          {children(count ? <Popover.Trigger asChild><SubdeckToggle count={count} path={node.path} open={open} /></Popover.Trigger> : null)}
        </div>
      </Popover.Anchor>
      {open && bottom ? <BottomDeckSheet node={node} renderRow={renderRow} bottomHeader={bottomHeader} onClose={() => setOpen(false)} /> : null}
      <Popover.Portal>
        <Popover.Content
          {...placement}
          ref={sheetRef}
          avoidCollisions={false}
          sideOffset={-1}
          collisionPadding={EDGE_GAP}
          className="core-deck-sheet"
          aria-label={`Unterstapel von ${node.path}`}
          onOpenAutoFocus={(event) => {
            // The sheet itself takes the focus: a focused icon button would show its tooltip at once.
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus({ preventScroll: true });
          }}
          onInteractOutside={keepForOwnLayer}
          onEscapeKeyDown={(event) => { if (document.querySelector('[aria-modal="true"]')) event.preventDefault(); }}
        >
          <SheetRows node={node} renderRow={renderRow} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
