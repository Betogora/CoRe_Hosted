import { matchesCardSearch, parseCardSearchQuery, searchesDuplicates, type CardSearchContext } from "./cardSearchQuery.ts";
import { duplicateContents, groupDuplicates } from "./duplicateContents.ts";
import { NO_DUE_DATE } from "./indexedDbStore.ts";
import type { CardTableSort } from "./libraryModel.ts";
import { createMainThreadBudget } from "./mainThreadBudget.ts";
import type { CardCatalogEntry } from "./workspaceReplica.ts";

/** Same sort keys and code-unit order as the catalog's IndexedDB indexes `deckSort` and `deckDue`. */
export function catalogSortValue(entry: CardCatalogEntry, field: CardTableSort["field"]): string {
  if (field === "nextStudyDate") return entry.dueAt ?? NO_DUE_DATE;
  if (field === "variants") return entry.hasActiveVariants ? "1" : "0";
  return entry.sortText;
}

function compareEntries(field: CardTableSort["field"]) {
  return (left: CardCatalogEntry, right: CardCatalogEntry) => {
    const a = catalogSortValue(left, field);
    const b = catalogSortValue(right, field);
    if (a !== b) return a < b ? -1 : 1;
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  };
}

export function compareCatalogEntries(sort: CardTableSort) {
  const compare = compareEntries(sort.field);
  return sort.direction === "desc" ? (left: CardCatalogEntry, right: CardCatalogEntry) => compare(right, left) : compare;
}

/** Index of `entry` in `sorted`, or where it belongs; `sorted` is in `compare` order. */
function position(sorted: readonly CardCatalogEntry[], entry: CardCatalogEntry, compare: (left: CardCatalogEntry, right: CardCatalogEntry) => number) {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (compare(sorted[middle], entry) < 0) low = middle + 1;
    else high = middle;
  }
  return low;
}

const SORT_RUN = 1_024;
const MATCH_RUN = 1_024;

function merge<T>(left: T[], right: T[], compare: (left: T, right: T) => number) {
  const result = new Array<T>(left.length + right.length);
  let l = 0, r = 0, k = 0;
  while (l < left.length && r < right.length) result[k++] = compare(right[r], left[l]) < 0 ? right[r++] : left[l++];
  while (l < left.length) result[k++] = left[l++];
  while (r < right.length) result[k++] = right[r++];
  return result;
}

/** Native sort per run, then pairwise merges with pauses between; `compare` breaks every tie, so the order stays total. */
async function sortInSlices<T>(items: T[], compare: (left: T, right: T) => number, pause: () => Promise<void>) {
  let runs: T[][] = [];
  for (let start = 0; start < items.length; start += SORT_RUN) {
    await pause();
    runs.push(items.slice(start, start + SORT_RUN).sort(compare));
  }
  while (runs.length > 1) {
    const merged: T[][] = [];
    for (let index = 0; index < runs.length; index += 2) {
      await pause();
      merged.push(index + 1 < runs.length ? merge(runs[index], runs[index + 1], compare) : runs[index]);
    }
    runs = merged;
  }
  return runs[0] ?? [];
}

/**
 * Each sort order is computed once and filtered in that order, so a search is one pass; a changed or removed entry
 * moves only itself within the computed orders. Results stay cached per query and sort until the catalog changes.
 * The duplicate contents of `is:duplicate` stay cached until a front changes or a card comes or goes; its hits keep
 * each group of equal fronts together.
 */
export function createCatalogSearchIndex() {
  const entries = new Map<string, CardCatalogEntry>();
  const orders = new Map<CardTableSort["field"], CardCatalogEntry[]>();
  let cached: { key: string; all: CardCatalogEntry[]; byDeck: Map<string, CardCatalogEntry[]>; scoped: Map<string, CardCatalogEntry[]> } | null = null;
  let duplicates: Map<string, string> | null = null;
  // A search pauses between slices; any change meanwhile starts it over.
  let version = 0;
  // Searches that start while an order is being sorted wait for the same sort.
  const sorting = new Map<CardTableSort["field"], { version: number; sorted: Promise<CardCatalogEntry[]> }>();
  const move = (previous: CardCatalogEntry | undefined, next: CardCatalogEntry | undefined) => {
    for (const [field, sorted] of orders) {
      const compare = compareEntries(field);
      if (previous) {
        const at = position(sorted, previous, compare);
        if (next && catalogSortValue(previous, field) === catalogSortValue(next, field)) {
          sorted[at] = next;
          continue;
        }
        sorted.splice(at, 1);
      }
      if (next) sorted.splice(position(sorted, next, compare), 0, next);
    }
    cached = null;
    version += 1;
  };
  return {
    replaceAll(rows: Iterable<CardCatalogEntry>) {
      entries.clear();
      for (const row of rows) if (!row.deletedAt) entries.set(row.id, row);
      orders.clear();
      cached = null;
      duplicates = null;
      version += 1;
    },
    put(row: CardCatalogEntry) {
      const previous = entries.get(row.id);
      if (row.deletedAt) entries.delete(row.id);
      else entries.set(row.id, row);
      if (!previous || row.deletedAt || previous.noteId !== row.noteId || previous.frontPreview !== row.frontPreview || previous.sortText !== row.sortText) duplicates = null;
      move(previous, row.deletedAt ? undefined : row);
    },
    remove(id: string) {
      const previous = entries.get(id);
      if (previous && entries.delete(id)) {
        duplicates = null;
        move(previous, undefined);
      }
    },
    async search(query: string, sort: CardTableSort, context?: CardSearchContext): Promise<ReadonlyMap<string, readonly CardCatalogEntry[]>> {
      return (await matching(query, sort, context)).byDeck;
    },
    /** `deckIds` null means all decks. Any window is a slice of the cached result, so scrolling far needs no walk. */
    async slice(query: string, sort: CardTableSort, context: CardSearchContext | undefined, deckIds: readonly string[] | null, offset: number, limit: number) {
      const result = await matching(query, sort, context);
      let list: readonly CardCatalogEntry[];
      if (deckIds === null) list = result.all;
      else if (deckIds.length === 1) list = result.byDeck.get(deckIds[0]) ?? [];
      else {
        const scopeKey = [...deckIds].sort().join("\n");
        let scoped = result.scoped.get(scopeKey);
        if (!scoped) {
          const allowed = new Set(deckIds);
          scoped = result.all.filter((entry) => allowed.has(entry.deckId));
          result.scoped.set(scopeKey, scoped);
        }
        list = scoped;
      }
      return { items: list.slice(offset, offset + limit), totalCount: list.length };
    },
  };
  async function matching(query: string, sort: CardTableSort, context?: CardSearchContext) {
    const key = JSON.stringify([query, sort.field, sort.direction, context ?? null]);
    const search = parseCardSearchQuery(query, context);
    attempt: while (true) {
      if (cached?.key === key) return cached;
      const started = version;
      const pause = createMainThreadBudget();
      let sorted = orders.get(sort.field);
      if (!sorted) {
        let pending = sorting.get(sort.field);
        if (pending?.version !== started) {
          pending = { version: started, sorted: sortInSlices([...entries.values()], compareEntries(sort.field), pause) };
          sorting.set(sort.field, pending);
        }
        sorted = await pending.sorted;
        if (version !== started) continue;
        orders.set(sort.field, sorted);
      }
      const duplicateGroups = searchesDuplicates(search) ? duplicates ??= duplicateContents(entries.values()) : undefined;
      let all: CardCatalogEntry[] = [];
      const byDeck = new Map<string, CardCatalogEntry[]>();
      const addToDeck = (entry: CardCatalogEntry) => {
        const list = byDeck.get(entry.deckId);
        if (list) list.push(entry);
        else byDeck.set(entry.deckId, [entry]);
      };
      const descending = sort.direction === "desc";
      const matchRange = (from: number, to: number) => {
        for (let index = from; index < to; index += 1) {
          const entry = sorted[descending ? sorted.length - 1 - index : index];
          if (!matchesCardSearch(entry, search, duplicateGroups)) continue;
          all.push(entry);
          if (!duplicateGroups) addToDeck(entry);
        }
      };
      for (let from = 0; from < sorted.length; from += MATCH_RUN) {
        await pause();
        if (version !== started) continue attempt;
        matchRange(from, Math.min(sorted.length, from + MATCH_RUN));
      }
      if (duplicateGroups) {
        all = groupDuplicates(all, duplicateGroups);
        all.forEach(addToDeck);
      }
      cached = { key, all, byDeck, scoped: new Map() };
      return cached;
    }
  }
}
