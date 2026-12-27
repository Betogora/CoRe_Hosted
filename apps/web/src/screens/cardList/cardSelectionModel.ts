export type CardSelectionActionId = "study" | "deck" | "replace" | "tags-add" | "tags-remove" | "flag" | "flag-remove" | "mark" | "unmark" | "suspend" | "unsuspend" | "bury" | "due" | "reset" | "variants" | "delete";

export interface CardSelectionRequest {
  id: CardSelectionActionId;
  flag?: number;
  nonce: number;
}

/** Keys that ask for an action on the focused row, or on the selection; `keys` as `aria-keyshortcuts` names them. */
export const CARD_ACTION_KEYS: Partial<Record<CardSelectionActionId, { label: string; keys: string }>> = {
  deck: { label: "S", keys: "S" },
  "tags-add": { label: "T", keys: "T" },
  flag: { label: "1–7", keys: "1 2 3 4 5 6 7" },
  "flag-remove": { label: "0", keys: "0" },
  mark: { label: "M", keys: "M" },
  unmark: { label: "M", keys: "M" },
  suspend: { label: "A", keys: "A" },
  unsuspend: { label: "A", keys: "A" },
  delete: { label: "Entf", keys: "Delete" },
};

/** The action `key` asks for; mark and suspend switch to their opposite on a card that already has them. */
export function cardActionForKey(key: string, card: { marked: boolean; reviewable: boolean } | undefined): Omit<CardSelectionRequest, "nonce"> | null {
  const ids = (Object.keys(CARD_ACTION_KEYS) as CardSelectionActionId[])
    .filter((id) => CARD_ACTION_KEYS[id]!.keys.toLowerCase().split(" ").includes(key.toLowerCase()));
  if (ids.includes("flag")) return { id: "flag", flag: Number(key) };
  if (ids.includes("mark")) return { id: card?.marked ? "unmark" : "mark" };
  if (ids.includes("suspend")) return { id: card && !card.reviewable ? "unsuspend" : "suspend" };
  return ids[0] ? { id: ids[0] } : null;
}

export interface CardSelection {
  /** Search and decks the selection belongs to; another one empties it. */
  scope: string;
  selecting: boolean;
  checkedIds: ReadonlySet<string>;
  /** Every hit of the search, also the ones not loaded; `checkedIds` then does not count. */
  allHits: boolean;
  /** The last toggled card, where a range starts; null without one. */
  anchor: string | null;
  /** An action asked for by a key; it ends with the selection, so a new selection never reopens its dialog. */
  request: CardSelectionRequest | null;
  /** The card whose context menu is open, and where. */
  menu: { cardId: string; x: number; y: number } | null;
}

/** Loaded rows of the hit list by their position; positions without a row are not loaded. */
export type HitRows = ReadonlyMap<number, { id: string }>;

export type CardSelectionEvent =
  | { type: "start" }
  | { type: "toggle"; cardId: string; range: boolean; rows: HitRows }
  | { type: "all-hits" }
  | { type: "select"; ids: readonly string[] }
  | { type: "key-action"; cardId: string; request: CardSelectionRequest }
  | { type: "menu"; cardId: string; x: number; y: number }
  | { type: "menu-close" }
  | { type: "clear" }
  | { type: "scope"; scope: string };

export function emptyCardSelection(scope: string): CardSelection {
  return { scope, selecting: false, checkedIds: new Set(), allHits: false, anchor: null, request: null, menu: null };
}

function hitPosition(rows: HitRows, cardId: string) {
  for (const [position, row] of rows) if (row.id === cardId) return position;
  return null;
}

function isEmpty(selection: CardSelection) {
  return !selection.selecting && !selection.allHits && !selection.checkedIds.size && selection.anchor === null && !selection.request && !selection.menu;
}

export function reduceCardSelection(selection: CardSelection, event: CardSelectionEvent): CardSelection {
  switch (event.type) {
    case "start":
      return selection.selecting ? selection : { ...selection, selecting: true };
    case "toggle": {
      const position = hitPosition(event.rows, event.cardId);
      const anchor = selection.anchor === null ? null : hitPosition(event.rows, selection.anchor);
      const checkedIds = new Set(selection.checkedIds);
      if (event.range && anchor !== null && position !== null) {
        for (let index = Math.min(anchor, position); index <= Math.max(anchor, position); index += 1) {
          const row = event.rows.get(index);
          if (row) checkedIds.add(row.id);
        }
      } else if (checkedIds.has(event.cardId)) checkedIds.delete(event.cardId);
      else checkedIds.add(event.cardId);
      return { ...selection, selecting: true, allHits: false, checkedIds, anchor: position === null ? null : event.cardId };
    }
    case "all-hits":
      return { ...selection, selecting: true, allHits: true };
    case "select":
      return { ...selection, selecting: event.ids.length > 0, checkedIds: new Set(event.ids), allHits: false, anchor: null, request: null };
    case "key-action": {
      const empty = !selection.selecting || (!selection.allHits && !selection.checkedIds.size);
      return empty
        ? { ...selection, selecting: true, allHits: false, checkedIds: new Set([event.cardId]), request: event.request }
        : { ...selection, request: event.request };
    }
    case "menu": {
      const menu = { cardId: event.cardId, x: event.x, y: event.y };
      return isCardChecked(selection, event.cardId)
        ? { ...selection, selecting: true, menu }
        : { ...selection, selecting: true, allHits: false, checkedIds: new Set([event.cardId]), anchor: null, menu };
    }
    case "menu-close":
      return selection.menu ? { ...selection, menu: null } : selection;
    case "clear":
      return isEmpty(selection) ? selection : emptyCardSelection(selection.scope);
    case "scope":
      if (event.scope === selection.scope) return selection;
      return emptyCardSelection(event.scope);
  }
}

export function isCardChecked(selection: CardSelection, cardId: string) {
  return selection.allHits || selection.checkedIds.has(cardId);
}

export function selectionCount(selection: CardSelection, hitTotal: number) {
  return selection.allHits ? hitTotal : selection.checkedIds.size;
}

/** The checked cards; with every hit selected, the hits `listHitIds` names, or none without it. */
export async function selectedCardIds(selection: CardSelection, listHitIds: (() => Promise<string[]>) | undefined) {
  if (!selection.allHits) return [...selection.checkedIds];
  return listHitIds ? listHitIds() : [];
}

/** Hits to study from the selection: all of them with every hit selected, otherwise only the checked ones. */
export function selectedStudyIds(selection: CardSelection, hitIds: readonly string[]) {
  return selection.allHits ? [...hitIds] : hitIds.filter((id) => selection.checkedIds.has(id));
}
