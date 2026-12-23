import { parseCardSearchQuery, pathMatchesCardSearch } from "#core/cardSearchQuery.ts";
import type { Deck } from "#core/coreTypes.ts";
import { createCardTableRow, deckPath, orderDeckTree, sameCardTableSort, type CardTableSort, type LibraryOptions } from "#core/libraryModel.ts";
import type { CardCatalogEntry } from "#core/workspaceReplica.ts";

export function cardCount(count: number) {
  return `${count.toLocaleString("de-DE")} ${count === 1 ? "Karte" : "Karten"}`;
}

// Kept apart from libraryModel.ts so these card lists load with the card management only.

type CardTableRow = ReturnType<typeof createCardTableRow>;

/** Loaded windows of the hit list; it only counts while query and sort still match. */
interface CardTableList {
  pages: Readonly<Record<number, CardCatalogEntry[]>>;
  pageSize: number;
  totalCount: number;
  query: string;
  sort: CardTableSort;
}

/** Rows per catalog entry: a list with many loaded pages builds only the rows of a newly arrived page. */
const cardTableRowCache = new WeakMap<CardCatalogEntry, { options: string; row: CardTableRow }>();

function cachedCardTableRow(entry: CardCatalogEntry, options: Pick<LibraryOptions, "dayStartHour" | "timeZone">) {
  const key = `${options.dayStartHour ?? ""}|${options.timeZone ?? ""}`;
  const cached = cardTableRowCache.get(entry);
  if (cached?.options === key) return cached.row;
  const row = createCardTableRow(entry, options);
  cardTableRowCache.set(entry, { options: key, row });
  return row;
}

/** Decks in tree order with their path; `deckMatches` marks those the search names. */
export function createDeckGroups(decks: Deck[], query: string) {
  const search = parseCardSearchQuery(query);
  return orderDeckTree(decks).map(({ deck }) => {
    const path = deckPath(deck);
    return { id: deck.id, deck, path, deckMatches: pathMatchesCardSearch(path, search) };
  });
}

/**
 * Rows of the hit list by position: the loaded pages of the current query and sort, or while they are requested the
 * previous list as a stale placeholder. `totalCardCount` is the list length the virtual table reserves rows for.
 */
export function createHitListModel(
  list: CardTableList | undefined,
  { query, cardSort, ...rowOptions }: Pick<LibraryOptions, "dayStartHour" | "timeZone"> & { query: string; cardSort: CardTableSort },
) {
  const loading = !(list && list.query === query && sameCardTableSort(list.sort, cardSort));
  const rowsByIndex = new Map<number, CardTableRow>();
  let end = 0;
  for (const page of Object.keys(list?.pages ?? {}).map(Number).sort((left, right) => left - right)) {
    const entries = list!.pages[page];
    const offset = page * list!.pageSize;
    entries.forEach((entry, index) => rowsByIndex.set(offset + index, cachedCardTableRow(entry, rowOptions)));
    // An empty page (asked for while a longer list was still shown) does not lengthen the list.
    if (entries.length) end = Math.max(end, offset + entries.length);
  }
  return { rowsByIndex, cardRows: [...rowsByIndex.values()], totalCardCount: Math.max(end, Math.floor(list?.totalCount ?? 0)), loading };
}
