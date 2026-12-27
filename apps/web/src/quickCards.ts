import type { Deck } from "#core/coreTypes.ts";
import { createAccountStorage } from "#data/accountStorage.ts";

/** Path of the small window over other apps; it has neither the workspace nor a sign-in of its own. */
export const QUICK_CARD_PATH = "/schnellkarte";

/** Plain text; the app makes a card of it when it is opened next. */
export interface QuickCard {
  id: string;
  deckId: string;
  front: string;
  back: string;
}

type QuickDeck = Pick<Deck, "id" | "name" | "parentDeckId" | "deckSettings">;

/** What the window knows of the account open in the app; null while nobody is signed in. */
export interface QuickDecks {
  accountId: string;
  decks: Deck[];
  /** The deck of the last quick card, before the first one a frequent deck. */
  deckId: string;
}

/** The window of the device around the page. */
export interface QuickCardHost {
  text: string;
  /** Leaves only a strip at the bottom, so that the app below can be used again. */
  shrink: () => Promise<void>;
  /** Opens CoRe itself, with the card so far in the editor. */
  openEditor: () => void;
  close: () => void;
}

type LocalStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const DECKS_KEY = "core.quickDecks.v1";
const CARDS_KEY = "quickCards.v1";
const DRAFT_KEY = "quickDraft.v1";
const LAST_DECK_KEY = "quickDeck.v1";

function parse<T>(stored: string | null): T | null {
  try {
    return stored ? JSON.parse(stored) as T : null;
  } catch {
    return null;
  }
}

export function storeQuickDecks(content: { accountId: string; decks: readonly Deck[]; frequentDeckId?: string } | null, storage: LocalStorage = window.localStorage) {
  if (!content) {
    storage.removeItem(DECKS_KEY);
    return;
  }
  const decks = content.decks.map(({ id, name, parentDeckId, deckSettings }): QuickDeck => ({ id, name, parentDeckId, deckSettings: { appearance: deckSettings?.appearance } as Deck["deckSettings"] }));
  storage.setItem(DECKS_KEY, JSON.stringify({ ...content, decks }));
}

export function readQuickDecks(storage: LocalStorage = window.localStorage): QuickDecks | null {
  const stored = parse<{ accountId: string; decks: Deck[]; frequentDeckId?: string }>(storage.getItem(DECKS_KEY));
  if (!stored) return null;
  const last = createAccountStorage(stored.accountId, storage).getItem(LAST_DECK_KEY);
  const known = [last, stored.frequentDeckId].find((id) => stored.decks.some((deck) => deck.id === id));
  return { accountId: stored.accountId, decks: stored.decks, deckId: known ?? stored.decks[0]?.id ?? "" };
}

export function readQuickCards(accountId: string, storage: LocalStorage = window.localStorage): QuickCard[] {
  return parse<QuickCard[]>(createAccountStorage(accountId, storage).getItem(CARDS_KEY)) ?? [];
}

export function addQuickCard(accountId: string, card: QuickCard, storage: LocalStorage = window.localStorage) {
  const account = createAccountStorage(accountId, storage);
  account.setItem(CARDS_KEY, JSON.stringify([...readQuickCards(accountId, storage), card]));
  account.setItem(LAST_DECK_KEY, card.deckId);
}

/** False when the app has already made a card of it. */
export function removeQuickCard(accountId: string, cardId: string, storage: LocalStorage = window.localStorage) {
  const account = createAccountStorage(accountId, storage);
  const cards = readQuickCards(accountId, storage), kept = cards.filter((card) => card.id !== cardId);
  if (kept.length) account.setItem(CARDS_KEY, JSON.stringify(kept));
  else account.removeItem(CARDS_KEY);
  return kept.length < cards.length;
}

export function storeQuickDraft(accountId: string, draft: Omit<QuickCard, "id">, storage: LocalStorage = window.localStorage) {
  createAccountStorage(accountId, storage).setItem(DRAFT_KEY, JSON.stringify(draft));
}

/** The text to go on with in the editor; it stays until the editor has it. */
export function readQuickDraft(accountId: string, storage: LocalStorage = window.localStorage): Omit<QuickCard, "id"> | null {
  return parse(createAccountStorage(accountId, storage).getItem(DRAFT_KEY));
}

export function clearQuickDraft(accountId: string, storage: LocalStorage = window.localStorage) {
  createAccountStorage(accountId, storage).removeItem(DRAFT_KEY);
}
