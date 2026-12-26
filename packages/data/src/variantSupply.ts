import { createDefaultDeckSettings, reviewStateFromCardStudy } from "#core/coreModel.ts";
import type { Card, Deck, Note } from "#core/coreTypes.ts";
import { collectDeckTreeIds } from "#core/coreWorkspace.ts";
import { needsNextVariant, selectReviewVariant, variantGapElapsed } from "#core/coreVariantService.ts";
import { createCardSearchContext, type CardTableSort } from "#core/libraryModel.ts";
import { isOnline } from "#core/host.ts";
import { isReviewDueByLearningDay } from "#core/reviewService.ts";
import { calculateRetrievability } from "#core/scheduler.ts";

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

/** Those of the decks with CoRe on; null without one. */
function coreDecks(decks: readonly Deck[]) {
  const active = decks.map((deck) => ({ deck, settings: createDefaultDeckSettings(deck.deckSettings) })).filter(({ settings }) => settings.coreMode === "on");
  if (!active.length) return null;
  const byId = new Map(active.map((entry) => [entry.deck.id, entry]));
  const threshold = Math.min(...active.map(({ settings }) => settings.variantThresholdDays));
  // Negated, so cards of an import, whose durability the catalog does not know, stay in.
  return { byId, deckIds: [...byId.keys()], ripe: `-prop:s<${threshold}` };
}

function variantDecks({ decks, deckId }: SupplyScope) {
  const tree = collectDeckTreeIds(decks, deckId);
  return coreDecks(decks.filter((deck) => tree.has(deck.id)));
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
 * The next cards of an opened or imported deck that keep a variant ready. Ten bridge the longest request at three
 * seconds per card; five more make up for cards already passed when learning starts right after an import.
 */
export const VARIANT_STOCK_SIZE = 15;
/** The first cards of every deck: they bridge a usual request, from there the session stays ahead. */
export const VARIANT_BASE_SIZE = 5;
/** Tomorrow's cards too, so learning can start right after opening the app. */
const DUE_SOON_REVIEWS = `${REVIEWS} prop:due<=1`;
const STOCK_PAGE_SIZE = 25;
/** Spares bodies from the cloud, since every deck is checked. */
const BASE_PAGE_SIZE = 10;
/** A session orders by recall within its window of the most overdue cards. */
const RECALL_PAGE_SIZE = 50;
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

interface VariantGap { card: Card; note: Note; deck: Deck }
type StockScope = SupplyScope & { source: VariantStockSource; signal: AbortSignal };

const ordersByRecall = (deck: Deck | undefined) => createDefaultDeckSettings(deck?.deckSettings).reviewCardSortOrder === "lowest-retrievability";

/** As a session started in the deck asks them: today's by recall, later ones by date. */
function sortByRecall(bodies: Array<{ card: Card; note: Note } | null>, { now, dayStartHour, timeZone }: SupplyScope) {
  return bodies.filter((body) => body !== null)
    .map((body) => ({ body, recall: isReviewDueByLearningDay(body.card.study, now, { dayStartHour, timeZone }) ? calculateRetrievability(reviewStateFromCardStudy(body.card.study), now) : 2 }))
    .sort((left, right) => left.recall - right.recall)
    .map(({ body }) => body);
}

/** The gaps among the first `size` cards of the query that would ask a variant, in the order of the started deck. */
async function loadGaps({ source, signal, ...scope }: StockScope, { byId, deckIds, query, list, size, pageSize }: { byId: NonNullable<ReturnType<typeof coreDecks>>["byId"]; deckIds: string[]; query: string; list: string; size: number; pageSize: number }) {
  const { decks, deckId, now, dayStartHour, timeZone } = scope;
  const gaps: VariantGap[] = [];
  const searchContext = createCardSearchContext(query, decks, { now, dayStartHour, timeZone });
  const byRecall = ordersByRecall(decks.find((deck) => deck.id === deckId));
  const cardsPerPage = byRecall ? RECALL_PAGE_SIZE : pageSize;
  let ready = 0;
  for (let page = 0; (size === Infinity || page * cardsPerPage < STOCK_CHECK_LIMIT) && !signal.aborted; page += 1) {
    const { items, hasMore } = await source.queryCardPage({ deckId: `variants:${list}:${deckId}`, deckIds, query, searchContext, page, pageSize: cardsPerPage, sort: MOST_OVERDUE });
    if (signal.aborted || !items.length) break;
    const bodies = await source.openCards(items.map((item) => item.id), { allowMissing: true });
    for (const body of byRecall ? sortByRecall(bodies, scope) : bodies) {
      const entry = body && byId.get(body.card.deckId);
      if (!body || !entry) continue;
      const askedAt = Math.max(Date.parse(now), Date.parse(body.card.study.dueAt));
      if (selectReviewVariant(body.card, entry.settings, askedAt)) ready += 1;
      else if (variantGapElapsed(body.card, askedAt) && needsNextVariant(body.note, body.card, entry.settings)) gaps.push({ ...body, deck: entry.deck });
      if (ready + gaps.length === size) return gaps;
    }
    if (!hasMore) break;
  }
  return gaps;
}

/** Those of the next cards, due or not yet, that lack a variant for the time they are asked; with `allDue` all due ones without any. */
export async function loadVariantStockGaps({ allDue = false, ...scope }: StockScope & { allDue?: boolean }): Promise<VariantGap[]> {
  const inScope = variantDecks(scope);
  if (!inScope) return [];
  return loadGaps(scope, {
    ...inScope,
    query: `${allDue ? `${DUE_REVIEWS} -has:variant -is:unrephrasable` : REVIEWS} ${inScope.ripe}`,
    list: allDue ? "due" : "stock", size: allDue ? Infinity : VARIANT_STOCK_SIZE, pageSize: STOCK_PAGE_SIZE,
  });
}

/**
 * Those of the first cards due by tomorrow that lack a variant, whichever deck learning starts in: the first of every
 * deck, then the second of every deck, and so on.
 */
export async function loadVariantBaseGaps(scope: Omit<StockScope, "deckId">): Promise<VariantGap[]> {
  const { decks, signal } = scope;
  const active = coreDecks(decks);
  if (!active) return [];
  // The first cards of a tree by date are among the first of its decks; by recall every tree has first cards of its own.
  const wholeTrees = decks.some(ordersByRecall);
  // The same query for every deck, so the catalog is searched once.
  const query = `${DUE_SOON_REVIEWS} ${active.ripe}`;
  const gapsByDeck: VariantGap[][] = [];
  for (const { id: deckId } of decks) {
    if (signal.aborted) return [];
    const deckIds = (wholeTrees ? [...collectDeckTreeIds(decks, deckId)] : [deckId]).filter((id) => active.byId.has(id));
    if (deckIds.length) gapsByDeck.push(await loadGaps({ ...scope, deckId }, { byId: active.byId, deckIds, query, list: "base", size: VARIANT_BASE_SIZE, pageSize: BASE_PAGE_SIZE }));
  }
  const byCard = new Map<string, VariantGap>();
  for (let rank = 0; rank < VARIANT_BASE_SIZE; rank += 1) {
    for (const gaps of gapsByDeck) if (gaps[rank]) byCard.set(gaps[rank].card.id, gaps[rank]);
  }
  return [...byCard.values()];
}
