import { createDefaultDeckSettings } from "./coreModel.ts";
import type { Card, Deck, Note } from "./coreTypes.ts";
import { collectDeckTreeIds } from "./coreWorkspace.ts";
import { needsNextVariant, selectReviewVariant, variantGapElapsed } from "./coreVariantService.ts";
import { createCardSearchContext, type CardTableSort } from "./libraryModel.ts";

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
const DUE_REVIEWS = "is:review is:due -is:suspended -is:buried -is:occlusion";
const MOST_OVERDUE: CardTableSort = { field: "nextStudyDate", direction: "asc" };

export interface VariantSupplySource {
  listCardIds(request: { deckIds: readonly string[]; query: string; searchContext: ReturnType<typeof createCardSearchContext>; sort: CardTableSort }): Promise<string[]>;
  listLocalCardIds(cardIds: string[]): Promise<string[]>;
  openCards(cardIds: string[], options: { allowMissing: boolean }): Promise<Array<{ card: Card; note: Note } | null>>;
}

export async function loadVariantSupply({ source, decks, deckId, now, dayStartHour, timeZone }: {
  source: VariantSupplySource;
  decks: Deck[];
  deckId: string;
  now: string;
  dayStartHour?: number;
  timeZone?: string;
}): Promise<VariantSupply> {
  const tree = collectDeckTreeIds(decks, deckId);
  const settings = new Map(decks.filter((deck) => tree.has(deck.id)).map((deck) => [deck.id, createDefaultDeckSettings(deck.deckSettings)]));
  const deckIds = [...settings].flatMap(([id, { coreMode }]) => coreMode === "on" ? [id] : []);
  const supply: VariantSupply = { ready: [], missing: [], partial: false };
  if (!deckIds.length) return supply;
  const listed = await source.listCardIds({ deckIds, query: DUE_REVIEWS, searchContext: createCardSearchContext(DUE_REVIEWS, decks, { now, dayStartHour, timeZone }), sort: MOST_OVERDUE });
  const due = typeof navigator !== "undefined" && navigator.onLine === false ? await source.listLocalCardIds(listed) : listed;
  supply.partial = due.length < listed.length || due.length > SUPPLY_CHECK_LIMIT;
  for (const body of await source.openCards(due.slice(0, SUPPLY_CHECK_LIMIT), { allowMissing: true })) {
    const deckSettings = body && settings.get(body.card.deckId);
    if (!body || !deckSettings) continue;
    if (selectReviewVariant(body.card, deckSettings, now)) supply.ready.push(body.card.id);
    else if (variantGapElapsed(body.card, now) && needsNextVariant(body.note, body.card, deckSettings)) supply.missing.push(body.card.id);
  }
  return supply;
}
