import React, { type CSSProperties } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Grid2x2, List, Play } from "lucide-react";
import { createPortal } from "react-dom";
import { createDeckPlacementValidator, type DeckMutationResult } from "#core/coreWorkspace.ts";
import type { CoreMode, Deck } from "#core/coreTypes.ts";
import { DECK_DEPTH_INDENT_PX, getVisibleDeckDepth } from "#core/deckHierarchy.ts";
import { reuseEqualRows, sortDeckTreeRows, type DeckLibraryRow, type DeckTreeSort, type DeckTreeSortField } from "#core/libraryModel.ts";
import { DeckOptionsMenu, type DeckOptionsMenuProps, type DeckVariantActions } from "./DeckOptionsMenu.tsx";
import { useContextMenu, type MenuPoint } from "./useContextMenu.ts";
import { ActionButton } from "./actionUi.tsx";
import { DeckAppearanceIcon } from "./deckAppearance.tsx";
import { buildDeckSheetNodes, DeckSheetAnchor, type DeckSheetNode, type DeckSheetRow } from "./DeckSheet.tsx";
import { DECK_COUNT_DEFINITIONS, DeckDone, DeckPlayButton, DeckStatus, DeckStatusBar, hasDeckWork } from "./deckStatus.tsx";
import { useStableCallback } from "./useStableCallback.ts";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.ts";
import { revealShellHeader } from "./shellBack.ts";
import { useDragChip } from "./useDragChip.tsx";
import type { DeckTreeView } from "./deckTreeView.ts";

function AdaptiveDeckName({ name, className }: { name: string; className: string }) {
  const containerRef = React.useRef<HTMLSpanElement>(null);
  const measurementRef = React.useRef<HTMLSpanElement>(null);
  const [wraps, setWraps] = React.useState(false);

  useBrowserLayoutEffect(() => {
    const container = containerRef.current;
    const measurement = measurementRef.current;
    if (!container || !measurement) return undefined;

    const synchronize = () => {
      const nextWraps = measurement.getBoundingClientRect().width > container.clientWidth + 0.5;
      setWraps((current) => current === nextWraps ? current : nextWraps);
    };
    synchronize();

    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(synchronize);
    observer?.observe(container);
    document.fonts?.addEventListener("loadingdone", synchronize);
    return () => {
      observer?.disconnect();
      document.fonts?.removeEventListener("loadingdone", synchronize);
    };
  }, [name]);

  return (
    <>
      <span
        ref={containerRef}
        className={`core-deck-summary-name min-w-0 flex-1 ${className}`}
        data-deck-name-wrap={wraps ? "true" : "false"}
      >
        {name}
      </span>
      <span ref={measurementRef} className={`core-deck-summary-name-measure ${className}`} aria-hidden="true">{name}</span>
    </>
  );
}

function DeckSortButton({ field, label, sort, onSortChange }: { field: DeckTreeSortField; label: string; sort: DeckTreeSort; onSortChange: (sort: DeckTreeSort) => void }) {
  const active = sort.field === field;
  const SortIcon = active && sort.direction === "desc" ? ArrowDown : ArrowUp;
  const next: DeckTreeSort = active ? { field, direction: sort.direction === "asc" ? "desc" : "asc" } : { field, direction: field === "name" ? "asc" : "desc" };
  return (
    <button
      type="button"
      onClick={() => onSortChange(next)}
      className="core-table-header-control inline-flex min-w-0 max-w-full items-center gap-0.5 rounded-inset hover:text-core-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--core-border-interactive)]"
      aria-label={active ? `${label}, ${sort.direction === "desc" ? "absteigend" : "aufsteigend"} sortiert; Richtung umkehren` : `Nach ${label} sortieren`}
      data-deck-sort={field}
    >
      <span className={`min-w-0 truncate${field === "name" ? "" : " core-deck-summary-metric-label-full"}`}>{label}</span>
      <SortIcon size={14} aria-hidden="true" className={`shrink-0 ${active ? "opacity-100" : "opacity-35"}`} />
    </button>
  );
}

function DeckSummaryHeader({ sort, onSortChange }: { sort?: DeckTreeSort; onSortChange?: (sort: DeckTreeSort) => void }) {
  const sortable = sort && onSortChange ? { sort, onSortChange } : null;
  return (
    <div className="core-deck-summary-container min-w-0" data-testid="deck-summary-header" aria-hidden={sortable ? undefined : "true"}>
      <div data-deck-study-header="true" className="core-deck-summary-responsive core-table-header-row grid min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1 border-b border-core-border px-1 core-caption font-medium text-core-muted">
        {sortable ? <span className="flex min-w-0"><DeckSortButton field="name" label="Stapel" {...sortable} /></span> : <span className="min-w-0 truncate whitespace-nowrap">Stapel</span>}
        <div className="core-deck-summary-counts core-deck-summary-metrics grid items-center text-center">
          {DECK_COUNT_DEFINITIONS.map((count) => (
            <span key={count.metric} className="core-deck-summary-count min-w-0">
              {sortable
                ? <DeckSortButton field={count.valueKey} label={count.label} {...sortable} />
                : <span className="core-deck-summary-metric-label-full">{count.label}</span>}
            </span>
          ))}
        </div>
        <span className="core-deck-summary-actions flex items-center justify-end gap-0.5">
          <span className="core-deck-summary-actions-spacer h-0 shrink-0" />
        </span>
      </div>
    </div>
  );
}

export const DECK_TREE_VIEW_OPTIONS = [
  { value: "tiles", label: "Als Kacheln anzeigen", icon: Grid2x2 },
  { value: "list", label: "Als Liste anzeigen", icon: List },
] as const;

export interface DeckTreeProps {
  rows: DeckLibraryRow[];
  /** Shows only these decks with their subtrees, in this order, each as its own group; menus and placement still see every row. */
  rootDeckIds?: readonly string[];
  mode: "learn" | "content";
  view?: DeckTreeView;
  contentAfterRows?: React.ReactNode;
  onActivate: (row: DeckLibraryRow) => void;
  onStudy: (row: DeckLibraryRow) => void;
  /** Without it the deck menu offers no practice. */
  onPractice?: (row: DeckLibraryRow, returnFocus: HTMLElement | null) => void;
  /** Keeps its identity while nothing changes, or every row renders. */
  variants?: DeckVariantActions;
  onOpenSettings: (deckId: string) => void;
  onSetDeckCoreMode: (deckId: string, coreMode: CoreMode) => unknown;
  onMoveDeck: (deckId: string, parentDeckId: string | null) => DeckMutationResult | null;
  onDeleteDeck: DeckOptionsMenuProps["onDeleteDeck"];
  /** Collapsed branches of the list view. */
  collapsedDeckIds?: string[];
  onDeckExpansionChange?: (deckId: string, expanded: boolean) => unknown;
  /** Opens the way to this deck once per id and page load, and scrolls to it only when it is out of view. */
  revealDeckId?: string | null;
  /** Orders the list view; tiles stay alphabetical. Without `onSortChange` the column header is plain text. */
  sort?: DeckTreeSort;
  onSortChange?: (sort: DeckTreeSort) => void;
}

interface DropIntent {
  targetDeckId: string | null;
  error: string | null;
}

interface PointerDrag {
  pointerId: number;
  deckId: string;
  startX: number;
  startY: number;
  dragging: boolean;
  captureElement: HTMLButtonElement;
  targetElement: Element | null;
  validatePlacement: ReturnType<typeof createDeckPlacementValidator> | null;
  intent: DropIntent | null;
}

interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface TopLevelTarget {
  placement: "top-bar" | "bottom-bar";
  rect: ViewportRect;
}

const POINTER_DRAG_THRESHOLD = 6;
// Once per page load: coming back through the history keeps a collapsed parent and the restored scroll.
const revealedDeckIds = new Set<string>();
const NO_DECK_IDS: string[] = [];

function viewportRect(element: Element | null, inset = 0, insetY = inset): ViewportRect | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const width = rect.width - inset * 2;
  const height = rect.height - insetY * 2;
  return width > 0 && height > 0 ? { x: rect.left + inset, y: rect.top + insetY, width, height } : null;
}

function sameRect(left: ViewportRect | null, right: ViewportRect | null) {
  return left === right || Boolean(left && right
    && left.x === right.x
    && left.y === right.y
    && left.width === right.width
    && left.height === right.height);
}

function sameTopLevelTarget(left: TopLevelTarget | null, right: TopLevelTarget | null) {
  return left === right || Boolean(left && right && left.placement === right.placement && sameRect(left.rect, right.rect));
}

function getVisibleRows(rows: DeckLibraryRow[], collapsedDeckIds: Set<string>) {
  const visibleRows: DeckLibraryRow[] = [];
  let collapsedDepth: number | null = null;

  for (const row of rows) {
    if (collapsedDepth !== null && row.depth > collapsedDepth) continue;
    collapsedDepth = null;
    visibleRows.push(row);
    if (collapsedDeckIds.has(row.id)) collapsedDepth = row.depth;
  }

  return visibleRows;
}

interface DeckTreeRowProps {
  row: DeckLibraryRow;
  mode: DeckTreeProps["mode"];
  presentation: "row" | "tile" | "sheet";
  /** Depth the row is shown with; in a sheet it counts from the sheet's deck. */
  depth: number;
  decks: Deck[];
  /** Opens the branch of a sheet row. */
  toggle?: React.ReactNode;
  /** Branch state of a list row. */
  isCollapsed?: boolean;
  isDragged: boolean;
  dropState: "valid" | "invalid" | undefined;
  /** Subdecks of a tile and how its sheet shows them. */
  node?: DeckSheetNode;
  renderSheetRow?: (row: DeckSheetRow) => React.ReactNode;
  onToggle?: (deckId: string) => void;
  onActivate: (row: DeckLibraryRow) => void;
  onPointerDown: (event: React.PointerEvent<HTMLButtonElement>, row: DeckLibraryRow) => void;
  onPointerMove: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onKeyDown: () => void;
  onStudy: (row: DeckLibraryRow) => void;
  onPractice: DeckTreeProps["onPractice"];
  variants: DeckTreeProps["variants"];
  onOpenSettings: DeckTreeProps["onOpenSettings"];
  onSetCoreMode: DeckTreeProps["onSetDeckCoreMode"];
  onMoveDeck: DeckTreeProps["onMoveDeck"];
  onDeleteDeck: DeckTreeProps["onDeleteDeck"];
}

/** Memoized so sync status, drag hover on other rows or parent renders do not repaint the whole tree. */
const DeckTreeRow = React.memo(function DeckTreeRow({ row, mode, presentation, depth, decks, toggle, isCollapsed, isDragged, dropState, node, renderSheetRow, onToggle, onActivate, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onKeyDown, onStudy, onPractice, variants, onOpenSettings, onSetCoreMode, onMoveDeck, onDeleteDeck }: DeckTreeRowProps) {
  const study = React.useCallback(() => onStudy(row), [onStudy, row]);
  const practice = React.useMemo(() => onPractice && ((returnFocus: HTMLElement | null) => onPractice(row, returnFocus)), [onPractice, row]);
  const [menuPoint, setMenuPoint] = React.useState<MenuPoint | null>(null);
  const menuTrigger = useContextMenu(setMenuPoint);
  const closeMenu = React.useCallback(() => setMenuPoint(null), []);
  const hasWork = hasDeckWork(row.summary);
  const activate = (
    <button
      type="button"
      onClick={() => onActivate(row)}
      onPointerDown={(event) => onPointerDown(event, row)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      aria-label={`Inhalte von ${row.path} öffnen`}
      data-deck-drag-source="true"
      data-deck-row-activation="true"
      className={`${presentation === "row" ? "absolute inset-0 z-0 text-left transition-colors hover:bg-core-subtle" : "core-row-hit"} ${isDragged ? "cursor-grabbing" : "cursor-grab"}`}
    />
  );
  const optionsMenu = <DeckOptionsMenu row={row} decks={decks} onStudy={study} onPractice={practice} variants={variants} onSetCoreMode={onSetCoreMode} onOpenSettings={onOpenSettings} onMoveDeck={onMoveDeck} onDeleteDeck={onDeleteDeck} menuPoint={menuPoint} onMenuPointClose={closeMenu} />;
  const frame = {
    "data-testid": `${mode}-deck-row-${row.id}`,
    "data-deck-row": "true",
    "data-deck-id": row.id,
    "data-deck-depth": getVisibleDeckDepth(depth),
    "data-drop-state": dropState,
    "data-drag-state": isDragged ? "active" : undefined,
    ...menuTrigger,
  };

  if (presentation === "row") {
    return (
      <div {...frame} className="core-deck-summary-row relative min-w-0 select-none">
        {activate}
        <div className="core-deck-summary-container min-w-0">
          <div
            className="core-deck-summary-responsive pointer-events-none relative z-[1] grid min-h-control min-w-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-1 px-1"
            style={{ "--core-deck-depth": getVisibleDeckDepth(depth), "--core-deck-icon-background": "transparent" } as CSSProperties}
            data-deck-summary-row-content="responsive"
          >
            <div className="core-deck-summary-leading flex min-w-0 items-center gap-1.5" style={{ paddingInlineStart: `calc(var(--core-deck-depth) * var(--core-deck-depth-indent, ${DECK_DEPTH_INDENT_PX}px))` }}>
              {row.hasChildren ? (
                <button
                  type="button"
                  onClick={() => onToggle?.(row.id)}
                  className="pointer-events-auto relative -me-2 grid size-control shrink-0 place-items-center rounded-inset text-core-muted transition-colors before:pointer-events-none before:absolute before:inset-x-1.5 before:inset-y-1 before:rounded-inset before:transition-colors before:content-[''] hover:text-core-text hover:before:bg-core-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-core-focus [&>svg]:relative [&>svg]:z-[1]"
                  aria-label={isCollapsed ? `Unterstapel von ${row.path} anzeigen` : `Unterstapel von ${row.path} ausblenden`}
                  aria-expanded={!isCollapsed}
                >
                  {isCollapsed ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
                </button>
              ) : <span className="-me-2 size-control shrink-0" aria-hidden="true" />}
              <DeckAppearanceIcon data-deck-icon="true" deck={row.deck} className="size-8 core-deck-summary-icon [&>svg]:size-[15px]" iconSize={18} />
              <span className="flex min-w-0 flex-1 items-center gap-1">
                <AdaptiveDeckName name={row.name} className={`${depth === 0 ? "font-semibold" : "font-medium"} text-core-text core-body`} />
              </span>
            </div>
            <dl className="core-deck-summary-counts core-deck-summary-metrics grid grid-cols-3 items-center gap-1" aria-label={`Lernstand für ${row.path}`}>
              {DECK_COUNT_DEFINITIONS.map((count) => {
                const value = row.summary[count.valueKey];
                return (
                  <div key={count.metric} className="core-deck-summary-count min-w-4 text-center" data-deck-count={count.metric}>
                    <dt className="sr-only">{count.label}</dt>
                    <dd className="core-deck-summary-count-value" data-count-empty={value === 0 ? "true" : undefined} style={{ "--core-deck-count-color": count.color } as CSSProperties}>{value}</dd>
                  </div>
                );
              })}
            </dl>
            <div className="core-deck-summary-actions flex items-center justify-end gap-0.5">
              {hasWork ? (
                <ActionButton type="button" variant="primary" icon={Play} aria-label={`${row.path} lernen`} className="core-deck-study-button pointer-events-auto" onClick={study}>
                  Karten lernen
                </ActionButton>
              ) : row.summary.totalCards ? <DeckDone className="core-deck-study-button" /> : <span className="core-deck-study-button" aria-hidden="true" />}
              {optionsMenu}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const play = hasWork ? <DeckPlayButton path={row.path} onStudy={study} /> : null;
  if (presentation === "tile" && node && renderSheetRow) {
    return (
      <DeckSheetAnchor
        {...frame}
        className="core-deck-tile"
        node={node}
        renderRow={renderSheetRow}
        bottomHeader={<>
          <button type="button" className="core-row-hit" aria-label={`Inhalte von ${row.path} öffnen`} onClick={() => onActivate(row)} />
          {play}
        </>}
      >
        {(sheetToggle) => <>
          {activate}
          <div className="core-deck-tile-header">
            <DeckAppearanceIcon data-deck-icon="true" deck={row.deck} className="size-6" iconSize={22} />
            <span className="core-deck-tile-name">{row.name}</span>
          </div>
          <div className="core-deck-tile-state">
            <DeckStatus summary={row.summary} path={row.path} large />
            {hasWork ? <DeckStatusBar summary={row.summary} /> : null}
          </div>
          <div className="core-deck-tile-actions">{play}{optionsMenu}</div>
          {sheetToggle ? <div className="core-deck-tile-foot">{sheetToggle}</div>
            : row.summary.totalCards ? <p className="core-deck-tile-foot">{row.summary.totalCards} {row.summary.totalCards === 1 ? "Karte" : "Karten"}</p> : null}
        </>}
      </DeckSheetAnchor>
    );
  }

  return (
    <li {...frame} className="core-deck-row" style={{ "--core-deck-depth": getVisibleDeckDepth(depth) } as CSSProperties}>
      {activate}
      <DeckAppearanceIcon data-deck-icon="true" deck={row.deck} className="size-6" iconSize={18} />
      <div className="core-deck-row-main">
        <span className="core-deck-row-name">{row.name}</span>
        <DeckStatus summary={row.summary} path={row.path} />
        {toggle}
      </div>
      <div className="core-deck-row-actions">{play}{optionsMenu}</div>
    </li>
  );
});

// The library model builds new rows for every `now`; keeping equal ones lets the memoized rows skip rendering.
function useStableRows(rows: DeckLibraryRow[]) {
  const previous = React.useRef<DeckLibraryRow[]>([]);
  return React.useMemo(() => previous.current = reuseEqualRows(previous.current, rows), [rows]);
}

export function DeckTree({ rows: modelRows, rootDeckIds, mode, view = "list", contentAfterRows, onActivate, onStudy, onPractice, variants, onOpenSettings, onSetDeckCoreMode, onMoveDeck, onDeleteDeck, collapsedDeckIds = NO_DECK_IDS, onDeckExpansionChange, revealDeckId = null, sort, onSortChange }: DeckTreeProps) {
  const [draggedDeckId, setDraggedDeckId] = React.useState<string | null>(null);
  const [dropIntent, setDropIntent] = React.useState<DropIntent | null>(null);
  const [topLevelTarget, setTopLevelTarget] = React.useState<TopLevelTarget | null>(null);
  const [dragStatus, setDragStatus] = React.useState("");
  const pointerDragRef = React.useRef<PointerDrag | null>(null);
  const suppressedClickDeckIdRef = React.useRef<string | null>(null);
  const dragChip = useDragChip();
  const rows = useStableRows(modelRows);
  const decks = React.useMemo(() => rows.map((row) => row.deck), [rows]);
  const shownRows = React.useMemo(() => {
    if (!rootDeckIds) return rows;
    const groups = new Map(rootDeckIds.map((deckId) => [deckId, [] as DeckLibraryRow[]]));
    let group: DeckLibraryRow[] | null = null;
    let rootDepth = 0;
    for (const row of rows) {
      if (group && row.depth <= rootDepth) group = null;
      if (!group && groups.has(row.id)) {
        group = groups.get(row.id)!;
        rootDepth = row.depth;
      }
      group?.push(rootDepth ? { ...row, depth: row.depth - rootDepth } : row);
    }
    return [...groups.values()].flat();
  }, [rootDeckIds, rows]);
  const [collapsedDeckIdSet, setCollapsedDeckIdSet] = React.useState(() => new Set(collapsedDeckIds));
  const listRows = React.useMemo(() => sort ? sortDeckTreeRows(shownRows, sort) : shownRows, [shownRows, sort]);
  const visibleRows = React.useMemo(() => getVisibleRows(listRows, collapsedDeckIdSet), [collapsedDeckIdSet, listRows]);
  const rowGroups = React.useMemo(() => {
    const groups: { root: DeckLibraryRow; rows: DeckLibraryRow[] }[] = [];
    for (const row of visibleRows) {
      if (row.depth === 0) groups.push({ root: row, rows: [] });
      groups[groups.length - 1]?.rows.push(row);
    }
    return groups;
  }, [visibleRows]);

  const rowById = React.useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const tileNodes = React.useMemo(() => view === "tiles" ? buildDeckSheetNodes(shownRows) : [], [shownRows, view]);

  React.useEffect(() => {
    setCollapsedDeckIdSet((current) => (
      current.size === collapsedDeckIds.length && collapsedDeckIds.every((deckId) => current.has(deckId))
        ? current
        : new Set(collapsedDeckIds)
    ));
  }, [collapsedDeckIds]);

  React.useEffect(() => {
    const row = revealDeckId && !revealedDeckIds.has(revealDeckId) ? rowById.get(revealDeckId) : undefined;
    if (!row) return;
    revealedDeckIds.add(row.id);
    let shownId = row.id;
    for (let ancestor = rowById.get(row.parentDeckId ?? ""); ancestor; ancestor = rowById.get(ancestor.parentDeckId ?? "")) {
      if (view === "tiles") shownId = ancestor.id;
      else if (collapsedDeckIdSet.has(ancestor.id)) setDeckExpanded(ancestor.id, true);
    }
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      const element = document.querySelector(`[data-testid="${mode}-deck-row-${CSS.escape(shownId)}"]`);
      const box = element?.getBoundingClientRect();
      if (element && box && (box.top < 0 || box.bottom > window.innerHeight)) element.scrollIntoView({ block: "center" });
    }));
  }, [revealDeckId, rowById]);

  React.useEffect(() => () => {
    const drag = pointerDragRef.current;
    if (drag?.captureElement.hasPointerCapture?.(drag.pointerId)) drag.captureElement.releasePointerCapture(drag.pointerId);
  }, []);

  function toggleCollapsed(deckId: string) {
    setDeckExpanded(deckId, collapsedDeckIdSet.has(deckId));
  }

  function setDeckExpanded(deckId: string, expanded: boolean) {
    setCollapsedDeckIdSet((current) => {
      if (current.has(deckId) === !expanded) return current;
      const next = new Set(current);
      if (expanded) next.delete(deckId);
      else next.add(deckId);
      return next;
    });
    onDeckExpansionChange?.(deckId, expanded);
  }

  /** `landing` is where the chip glides on release; without it the chip returns to the drag start. */
  function clearDragState(landing: Element | null = null) {
    const drag = pointerDragRef.current;
    if (drag?.captureElement.hasPointerCapture?.(drag.pointerId)) drag.captureElement.releasePointerCapture(drag.pointerId);
    pointerDragRef.current = null;
    dragChip.end(landing);
    setDraggedDeckId(null);
    setDropIntent(null);
    setTopLevelTarget(null);
  }

  const measureTopLevelTarget = React.useCallback(() => {
    if (!pointerDragRef.current?.dragging) return;
    // The card is a pseudo-element; the bar sits inside it with 8 px above and below.
    const topBarRect = viewportRect(document.querySelector("[data-navigation-layout='top-bar'] [data-shell-bar]"), 8, 0);
    const bottomBarRect = topBarRect ? null : viewportRect(document.querySelector("[data-navigation-layout='bottom-bar']"));
    const next = topBarRect
      ? { placement: "top-bar" as const, rect: topBarRect }
      : bottomBarRect
        ? { placement: "bottom-bar" as const, rect: bottomBarRect }
        : null;
    setTopLevelTarget((current) => sameTopLevelTarget(current, next) ? current : next);
  }, []);

  React.useEffect(() => {
    if (!draggedDeckId) return undefined;
    let frame = 0;
    const scheduleMeasurement = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        measureTopLevelTarget();
      });
    };
    document.addEventListener("scroll", scheduleMeasurement, true);
    // A head hidden by scrolling slides back in at the drag start; its end position is the drop zone.
    document.addEventListener("transitionend", scheduleMeasurement, true);
    window.addEventListener("resize", scheduleMeasurement);
    revealShellHeader();
    scheduleMeasurement();
    return () => {
      document.removeEventListener("scroll", scheduleMeasurement, true);
      document.removeEventListener("transitionend", scheduleMeasurement, true);
      window.removeEventListener("resize", scheduleMeasurement);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [draggedDeckId, measureTopLevelTarget]);

  // A layout effect, so Escape is heard as soon as the chip shows.
  useBrowserLayoutEffect(() => {
    if (!draggedDeckId) return undefined;
    // Before a sheet hears it: closing would take the dragged row, and with it the end of the drag, off the page.
    const cancelOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      suppressedClickDeckIdRef.current = draggedDeckId;
      clearDragState();
    };
    window.addEventListener("keydown", cancelOnEscape, true);
    return () => window.removeEventListener("keydown", cancelOnEscape, true);
  }, [draggedDeckId]);

  function deckDropIntent(targetDeckId: string | null): DropIntent {
    const drag = pointerDragRef.current;
    const currentIntent = drag?.intent;
    if (currentIntent?.targetDeckId === targetDeckId) return currentIntent;
    const validatePlacement = drag?.validatePlacement ?? createDeckPlacementValidator(decks, drag?.deckId ?? "");
    return { targetDeckId, error: validatePlacement(targetDeckId) };
  }

  function finishDeckMove(sourceDeckId: string, intent: DropIntent) {
    if (intent.error) {
      setDragStatus(intent.error);
      clearDragState();
      return;
    }
    const landing = pointerDragRef.current?.targetElement ?? null;

    const result = onMoveDeck(sourceDeckId, intent.targetDeckId);
    const moved = Boolean(result && !result.error && result.changedDeckIds.length > 0);
    if (result?.error) setDragStatus(result.error);
    else if (!moved) setDragStatus("Stapel nicht verschoben.");
    else {
      setDragStatus(intent.targetDeckId
        ? "Stapel als Unterstapel verschoben."
        : "Stapel auf die Hauptebene verschoben.");
      const targetDeckId = intent.targetDeckId;
      if (targetDeckId && view === "list" && collapsedDeckIdSet.has(targetDeckId)) setDeckExpanded(targetDeckId, true);
    }
    clearDragState(moved ? landing : null);
  }

  function pointerDropIntent(clientX: number, clientY: number): DropIntent | null {
    const drag = pointerDragRef.current;
    const target = document.elementFromPoint(clientX, clientY);
    if (!(target instanceof Element)) {
      if (drag) drag.targetElement = null;
      return null;
    }
    const topLevelTarget = target.closest("[data-deck-top-drop-zone='true']");
    const row = topLevelTarget ? null : target.closest<HTMLElement>("[data-deck-row='true']");
    // The dragged deck's own row is where the drag starts, not a target.
    const targetDeckId = row?.dataset.deckId !== drag?.deckId ? row?.dataset.deckId : undefined;
    if (drag) drag.targetElement = topLevelTarget ?? (targetDeckId ? row : null);
    return topLevelTarget ? deckDropIntent(null) : targetDeckId ? deckDropIntent(targetDeckId) : null;
  }

  function startPointer(event: React.PointerEvent<HTMLButtonElement>, row: DeckLibraryRow) {
    if (event.pointerType !== "mouse" || event.button !== 0) return;
    suppressedClickDeckIdRef.current = null;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointerDragRef.current = {
      pointerId: event.pointerId,
      deckId: row.id,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      captureElement: event.currentTarget,
      targetElement: null,
      validatePlacement: null,
      intent: null,
    };
  }

  function movePointer(event: React.PointerEvent<HTMLButtonElement>) {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.dragging) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < POINTER_DRAG_THRESHOLD) return;
      drag.dragging = true;
      window.getSelection()?.removeAllRanges();
      drag.validatePlacement = createDeckPlacementValidator(decks, drag.deckId);
      setDraggedDeckId(drag.deckId);
      setDragStatus("");
      measureTopLevelTarget();
    }
    event.preventDefault();
    const intent = pointerDropIntent(event.clientX, event.clientY);
    const source = rowById.get(drag.deckId);
    if (source) {
      const target = intent?.targetDeckId ? rowById.get(intent.targetDeckId) : null;
      dragChip.show({
        key: source.id,
        label: source.name,
        leading: <DeckAppearanceIcon deck={source.deck} className="size-6" iconSize={16} style={{ backgroundColor: "transparent" }} />,
        status: intent?.error ?? (intent ? target ? `In ${target.name}` : "Auf die Hauptebene" : undefined),
        invalid: Boolean(intent?.error),
      }, event.clientX, event.clientY);
    }
    if (intent?.targetDeckId === drag.intent?.targetDeckId && intent?.error === drag.intent?.error) return;
    drag.intent = intent;
    setDropIntent(intent);
  }

  function endPointer(event: React.PointerEvent<HTMLButtonElement>) {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.dragging) {
      if (drag.captureElement.hasPointerCapture?.(drag.pointerId)) drag.captureElement.releasePointerCapture(drag.pointerId);
      pointerDragRef.current = null;
      return;
    }
    event.preventDefault();
    suppressedClickDeckIdRef.current = drag.deckId;
    const intent = pointerDropIntent(event.clientX, event.clientY) ?? drag.intent;
    if (intent) finishDeckMove(drag.deckId, intent);
    else clearDragState();
  }

  function cancelPointer(event: React.PointerEvent<HTMLButtonElement>) {
    if (pointerDragRef.current?.pointerId === event.pointerId) clearDragState();
  }

  function activate(row: DeckLibraryRow) {
    if (suppressedClickDeckIdRef.current === row.id) {
      suppressedClickDeckIdRef.current = null;
      return;
    }
    onActivate(row);
  }

  const stableToggle = useStableCallback(toggleCollapsed);
  const stableActivate = useStableCallback(activate);
  const stablePointerDown = useStableCallback(startPointer);
  const stablePointerMove = useStableCallback(movePointer);
  const stablePointerUp = useStableCallback(endPointer);
  const stablePointerCancel = useStableCallback(cancelPointer);
  const stableKeyDown = useStableCallback(() => { suppressedClickDeckIdRef.current = null; });
  const stableStudy = useStableCallback(onStudy);
  const stablePractice = useStableCallback((row: DeckLibraryRow, returnFocus: HTMLElement | null) => onPractice?.(row, returnFocus));
  const stableOpenSettings = useStableCallback(onOpenSettings);
  const stableSetCoreMode = useStableCallback(onSetDeckCoreMode);
  const stableMoveDeck = useStableCallback(onMoveDeck);
  const stableDeleteDeck = useStableCallback(onDeleteDeck);

  const topDropState = draggedDeckId && dropIntent?.targetDeckId === null ? dropIntent.error ? "invalid" : "valid" : undefined;
  const topLevelZone = draggedDeckId && topLevelTarget && typeof document !== "undefined" ? createPortal(
    <div
      className="pointer-events-auto grid min-h-control w-full place-items-center rounded-control border-strong border-dashed border-core-action bg-core-raised px-4 text-center core-body font-semibold text-core-action"
      style={{
        position: "fixed",
        left: topLevelTarget.rect.x,
        top: topLevelTarget.rect.y,
        width: topLevelTarget.rect.width,
        height: topLevelTarget.rect.height,
        zIndex: 71,
      }}
      data-deck-top-drop-zone="true"
      data-deck-top-drop-placement={topLevelTarget.placement}
      data-drop-state={topDropState}
      data-testid={`${mode}-top-drop-zone`}
    >
      Auf die Hauptebene verschieben
    </div>,
    document.body,
  ) : null;

  function rowProps(row: DeckLibraryRow) {
    return {
      row,
      mode,
      decks,
      isDragged: draggedDeckId === row.id,
      dropState: dropIntent?.targetDeckId === row.id ? (dropIntent.error ? "invalid" : "valid") : undefined,
      onActivate: stableActivate,
      onPointerDown: stablePointerDown,
      onPointerMove: stablePointerMove,
      onPointerUp: stablePointerUp,
      onPointerCancel: stablePointerCancel,
      onKeyDown: stableKeyDown,
      onStudy: stableStudy,
      onPractice: onPractice ? stablePractice : undefined,
      variants,
      onOpenSettings: stableOpenSettings,
      onSetCoreMode: stableSetCoreMode,
      onMoveDeck: stableMoveDeck,
      onDeleteDeck: stableDeleteDeck,
    } satisfies Partial<DeckTreeRowProps>;
  }

  const canPractice = Boolean(onPractice);
  // New whenever a sheet row may look different, so the memoized tile renders its open sheet again.
  const renderSheetRow = React.useCallback(({ node, depth, toggle, close }: DeckSheetRow) => {
    const row = rowById.get(node.id);
    if (!row) return null;
    const props = rowProps(row);
    return <DeckTreeRow {...props} presentation="sheet" depth={depth} toggle={toggle} onOpenSettings={(deckId) => { props.onOpenSettings(deckId); close?.(); }} />;
  }, [canPractice, decks, draggedDeckId, dropIntent, mode, rowById, variants]);

  return (
    <>
      <section
        className="core-deck-tree-container min-w-0"
        data-testid={`${mode}-deck-list`}
        data-deck-view={view}
        data-deck-sortable={onSortChange ? "true" : undefined}
      >
        <span className="sr-only" role="status" aria-live="polite">{dragStatus}</span>
        <div className="core-deck-tree-layout grid">
          {view === "tiles" && tileNodes.length > 0 ? (
            <div className="core-deck-tiles" data-testid={`${mode}-deck-tiles`}>
              {tileNodes.map((node) => {
                const row = rowById.get(node.id)!;
                return <DeckTreeRow key={row.id} {...rowProps(row)} presentation="tile" depth={0} node={node} renderSheetRow={renderSheetRow} />;
              })}
            </div>
          ) : view === "list" && visibleRows.length > 0 ? (
            <div className="core-deck-tree-rows min-w-0 max-w-full">
              <DeckSummaryHeader sort={sort} onSortChange={onSortChange} />
              <div className="core-deck-tree-groups">
                {rowGroups.map((group) => (
                  <section
                    key={group.root.id}
                    className="core-deck-tree-group"
                    aria-label={`Stapelgruppe ${group.root.name}`}
                    data-deck-group={group.root.id}
                  >
                    {group.rows.map((row) => <DeckTreeRow key={row.id} {...rowProps(row)} presentation="row" depth={row.depth} isCollapsed={collapsedDeckIdSet.has(row.id)} onToggle={stableToggle} />)}
                  </section>
                ))}
              </div>
            </div>
          ) : null}
          {contentAfterRows ? <div className="core-deck-tree-create">{contentAfterRows}</div> : null}
        </div>
      </section>
      {topLevelZone}
      {dragChip.node}
    </>
  );
}
