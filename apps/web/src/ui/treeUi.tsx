import React from "react";
import { ChevronRight, Search } from "lucide-react";

export interface TreeItem {
  id: string;
  label: string;
  /** Names of all levels; each searched word has to occur in it, one of them in the label or with a `::`. */
  path: string;
  depth: number;
}

export interface TreeRow<Item extends TreeItem> {
  item: Item;
  /** Whether its children show; null without children. */
  open: boolean | null;
}

/** Trees up to this size start open. */
const OPEN_TREE_SIZE = 20;
const ROW_LIMIT = 200;

/**
 * The visible rows of a tree in display order. A search shows its hits with their parents; a hit without further hits
 * below it stays closed and opens to all its children.
 */
export function treeRows<Item extends TreeItem>(items: readonly Item[], { search = "", toggled = new Set(), revealed = new Set() }: {
  search?: string;
  /** Rows the user opened or closed against their default. */
  toggled?: ReadonlySet<string>;
  /** Items whose parents start open. */
  revealed?: ReadonlySet<string>;
} = {}): Array<TreeRow<Item>> {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean), query = words.length > 0;
  const parents: number[] = [];
  const stack: number[] = [];
  items.forEach((item, index) => {
    while (stack.length && items[stack.at(-1)!].depth >= item.depth) stack.pop();
    parents.push(stack.at(-1) ?? -1);
    stack.push(index);
  });
  const hit = items.map((item) => {
    const path = item.path.toLowerCase(), label = item.label.toLowerCase();
    return query && words.every((word) => path.includes(word)) && words.some((word) => word.includes("::") || label.includes(word));
  });
  const opensFor = new Array<boolean>(items.length).fill(false), hasChildren = new Array<boolean>(items.length).fill(false);
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const parent = parents[index];
    if (parent < 0) continue;
    hasChildren[parent] = true;
    if (opensFor[index] || (query ? hit[index] : revealed.has(items[index].id))) opensFor[parent] = true;
  }
  const startsOpen = !query && items.length <= OPEN_TREE_SIZE;
  const shown: boolean[] = [], open: boolean[] = [], whole: boolean[] = [];
  const rows: Array<TreeRow<Item>> = [];
  items.forEach((item, index) => {
    const parent = parents[index];
    whole[index] = !query || (hit[index] && !opensFor[index]) || (parent >= 0 && whole[parent]);
    shown[index] = parent < 0 ? !query || hit[index] || opensFor[index] : shown[parent] && open[parent] && (whole[parent] || hit[index] || opensFor[index]);
    open[index] = hasChildren[index] && (startsOpen || opensFor[index]) !== toggled.has(item.id);
    if (shown[index]) rows.push({ item, open: hasChildren[index] ? open[index] : null });
  });
  return rows;
}

export function useTreeRows<Item extends TreeItem>(items: readonly Item[], revealed?: () => ReadonlySet<string>) {
  const [search, setSearch] = React.useState("");
  const [toggled, setToggled] = React.useState<ReadonlySet<string>>(new Set());
  // The parents of what is chosen on opening start open; choosing more must not move the rows.
  const [initiallyRevealed] = React.useState(revealed);
  const rows = React.useMemo(() => treeRows(items, { search, toggled, revealed: initiallyRevealed }), [initiallyRevealed, items, search, toggled]);
  return {
    search,
    setSearch(next: string) { setSearch(next); setToggled(new Set()); },
    rows: rows.slice(0, ROW_LIMIT),
    hiddenCount: Math.max(0, rows.length - ROW_LIMIT),
    nested: items.some((item) => item.depth > 0),
    toggle(id: string) {
      setToggled((current) => {
        const next = new Set(current);
        if (!next.delete(id)) next.add(id);
        return next;
      });
    },
  };
}

const LEVEL_INDENT_PX = 20;
const MAX_INDENT_LEVELS = 5;

export const treeIndent = (depth: number) => ({ paddingInlineStart: Math.min(depth, MAX_INDENT_LEVELS) * LEVEL_INDENT_PX });

/** Opens and closes a row; without children it only keeps the column. `children` belong to the trigger. */
export function TreeToggle({ open, label, onToggle, className = "", children }: { open: boolean | null; label: string; onToggle: () => void; className?: string; children?: React.ReactNode }) {
  if (open === null) return <span className={`core-tree-toggle ${className}`.trim()}><span className="size-4 shrink-0" aria-hidden="true" />{children}</span>;
  return (
    <button type="button" className={`core-tree-toggle ${className}`.trim()} aria-expanded={open} aria-label={label} onClick={onToggle}>
      <ChevronRight size={16} className="shrink-0 text-core-muted" aria-hidden="true" />{children}
    </button>
  );
}

export function TreeSearchField({ label, value, onChange, className = "" }: { label: string; value: string; onChange: (value: string) => void; className?: string }) {
  return (
    <label className={`relative flex min-w-0 ${className}`.trim()}>
      <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-core-muted" size={16} aria-hidden="true" />
      <input
        className="core-field min-w-0 !pl-10" value={value} placeholder={label} aria-label={label} autoComplete="off" enterKeyHint="search" spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || !value) return;
          event.preventDefault();
          event.stopPropagation();
          onChange("");
        }}
      />
    </label>
  );
}

export function TreeMoreHint({ hiddenCount }: { hiddenCount: number }) {
  return hiddenCount ? <p className="px-2 py-2 core-body text-core-muted">{hiddenCount.toLocaleString("de-DE")} weitere. Grenze die Suche ein.</p> : null;
}
