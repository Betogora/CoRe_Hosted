import { createDefaultDeckSettings } from "#core/coreModel.ts";
import type { Card, Deck, Note } from "#core/coreTypes.ts";
import { collectDeckTreeIds } from "#core/coreWorkspace.ts";
import { needsNextVariant, selectReviewVariant, variantGapElapsed } from "#core/coreVariantService.ts";
import { createCardSearchContext, type CardTableSort } from "#core/libraryModel.ts";
import { isOnline } from "#core/host.ts";

/** Variants for the cards of a deck tree that are due today and allowed to ask one. */
export interface VariantSupply {
  /** Cards that would ask a variant now. */
  ready: string[];
  /** Cards that would ask one, but have none for their stage yet. */
  missing: string[];
  /** More cards are due than were checked, so both lists are minimums. */
  partial: boolean;
}

/** Each checked card may need its body from the cloud; the longest overdue ones come first. */
const SUPPLY_CHECK_LIMIT = 500;
const REVIEWS = "is:review -is:suspended -is:buried -is:occlusion";
const DUE_REVIEWS = `${REVIEWS} is:due`;
const MOST_OVERDUE: CardTableSort = { field: "nextStudyDate", direction: "asc" };

export interface VariantSupplySource {
  listCardIds(request: { deckIds: readonly string[]; query: string; searchContext: ReturnType<typeof createCardSearchContext>; sort: CardTableSort }): Promise<string[]>;
  listLocalCardIds(cardIds: string[]): Promise<string[]>;
  openCards(cardIds: string[], options: { allowMissing: boolean }): Promise<Array<{ card: Card; note: Note } | null>>;
}

interface SupplyScope {
  decks: Deck[];
  deckId: string;
  now: string;
  dayStartHour?: number;
  timeZone?: string;
}

/** The decks of a tree with CoRe on; null without one. */
function variantDecks({ decks, deckId }: SupplyScope) {
  const tree = collectDeckTreeIds(decks, deckId);
  const inTree = decks.filter((deck) => tree.has(deck.id)).map((deck) => ({ deck, settings: createDefaultDeckSettings(deck.deckSettings) })).filter(({ settings }) => settings.coreMode === "on");
  if (!inTree.length) return null;
  const byId = new Map(inTree.map((entry) => [entry.deck.id, entry]));
  const threshold = Math.min(...inTree.map(({ settings }) => settings.variantThresholdDays));
  // Negated, so cards of an import, whose durability the catalog does not know, stay in.
  return { byId, deckIds: [...byId.keys()], ripe: `-prop:s<${threshold}` };
}

export async function loadVariantSupply({ source, ...scope }: SupplyScope & { source: VariantSupplySource }): Promise<VariantSupply> {
  const { decks, now, dayStartHour, timeZone } = scope;
  const supply: VariantSupply = { ready: [], missing: [], partial: false };
  const inScope = variantDecks(scope);
  if (!inScope) return supply;
  const list = async (query: string) => {
    const listed = await source.listCardIds({ deckIds: inScope.deckIds, query, searchContext: createCardSearchContext(query, decks, { now, dayStartHour, timeZone }), sort: MOST_OVERDUE });
    const cardIds = !isOnline() ? await source.listLocalCardIds(listed) : listed;
    if (cardIds.length < listed.length) supply.partial = true;
    return cardIds;
  };
  const check = async (cardIds: string[]) => {
    for (const body of await source.openCards(cardIds, { allowMissing: true })) {
      const settings = body && inScope.byId.get(body.card.deckId)?.settings;
      if (!body || !settings) continue;
      if (selectReviewVariant(body.card, settings, now)) supply.ready.push(body.card.id);
      else if (variantGapElapsed(body.card, now) && needsNextVariant(body.note, body.card, settings)) supply.missing.push(body.card.id);
    }
  };
  const query = `${DUE_REVIEWS} ${inScope.ripe}`;
  const due = await list(query);
  await check(due.slice(0, SUPPLY_CHECK_LIMIT));
  if (due.length <= SUPPLY_CHECK_LIMIT) return supply;
  supply.partial = true;
  if (supply.missing.length) return supply;
  // The first cards are all covered: one that still needs a variant further back must not go unnoticed.
  const checked = new Set(due.slice(0, SUPPLY_CHECK_LIMIT));
  const uncovered = (await list(`${query} -has:variant -is:unrephrasable`)).filter((id) => !checked.has(id));
  await check(uncovered.slice(0, SUPPLY_CHECK_LIMIT));
  return supply;
}

/**
 * The next cards of a deck that keep a variant ready. Ten bridge the longest request at three seconds per card; five
 * more make up for cards already passed when learning starts right after an import.
 */
export const VARIANT_STOCK_SIZE = 15;
const STOCK_PAGE_SIZE = 25;
const STOCK_CHECK_LIMIT = 100;
/** Variants after which learning starts right after an import; the queue stays ahead from there. */
const LEARN_START_COUNT = 10;

/** How far the variants of a just imported deck are. */
export interface ImportVariantProgress {
  deckId: string;
  /** Null while the cards are still being checked. */
  total: number | null;
  ready: number;
  /** Nothing more is coming, also after failures. */
  finished: boolean;
}

export function awaitsFirstVariants({ total, ready, finished }: ImportVariantProgress): boolean {
  return !finished && (total === null || ready < Math.min(LEARN_START_COUNT, total));
}

export interface VariantStockSource {
  queryCardPage(request: { deckId: string; deckIds: readonly string[]; query: string; searchContext: ReturnType<typeof createCardSearchContext>; page: number; pageSize: number; sort: CardTableSort }): Promise<{ items: Array<{ id: string }>; hasMore: boolean }>;
  openCards: VariantSupplySource["openCards"];
}

/** Those of the next cards, due or not yet, that lack a variant for the time they are asked; with `allDue` all due ones without any. */
export async function loadVariantStockGaps({ source, signal, allDue = false, ...scope }: SupplyScope & { source: VariantStockSource; signal: AbortSignal; allDue?: boolean }) {
  const { decks, deckId, now, dayStartHour, timeZone } = scope;
  const gaps: Array<{ card: Card; note: Note; deck: Deck }> = [];
  const inScope = variantDecks(scope);
  if (!inScope) return gaps;
  const query = `${allDue ? `${DUE_REVIEWS} -has:variant -is:unrephrasable` : REVIEWS} ${inScope.ripe}`;
  const searchContext = createCardSearchContext(query, decks, { now, dayStartHour, timeZone });
  let ready = 0;
  for (let page = 0; (allDue || page * STOCK_PAGE_SIZE < STOCK_CHECK_LIMIT) && !signal.aborted; page += 1) {
    const { items, hasMore } = await source.queryCardPage({ deckId: `variants:${allDue ? "due" : "stock"}:${deckId}`, deckIds: inScope.deckIds, query, searchContext, page, pageSize: STOCK_PAGE_SIZE, sort: MOST_OVERDUE });
    if (signal.aborted) break;
    for (const body of await source.openCards(items.map((item) => item.id), { allowMissing: true })) {
      const entry = body && inScope.byId.get(body.card.deckId);
      if (!body || !entry) continue;
      const askedAt = Math.max(Date.parse(now), Date.parse(body.card.study.dueAt));
      if (selectReviewVariant(body.card, entry.settings, askedAt)) ready += 1;
      else if (variantGapElapsed(body.card, askedAt) && needsNextVariant(body.note, body.card, entry.settings)) gaps.push({ ...body, deck: entry.deck });
      if (!allDue && ready + gaps.length === VARIANT_STOCK_SIZE) return gaps;
    }
    if (!hasMore) break;
  }
  return gaps;
}
