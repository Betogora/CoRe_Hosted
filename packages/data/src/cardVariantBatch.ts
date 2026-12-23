import { AiCardVariantContractError } from "#core/aiCardVariantContract.ts";
import { AI_QUOTA_EXHAUSTED } from "#core/aiQuota.ts";
import { activeVariantRefusal, getActiveVariants, isEditedVariant } from "#core/coreModel.ts";
import { classifyCardEligibility, currentVariantPromptVersion, hasOlderVariantRefusal } from "#core/coreVariantService.ts";
import type { Card, Deck, DeckSettings, Note } from "#core/coreTypes.ts";
import type { CardCatalogEntry } from "#core/workspaceReplica.ts";

/** Errors that would fail every further card the same way; the batch stops at them. */
const STOP_REASONS: Readonly<Record<string, string>> = {
  unauthorized: "Nicht angemeldet",
  auth_unavailable: "Nicht angemeldet",
  network_error: "Keine Verbindung",
  missing_openrouter_api_key: "KI nicht eingerichtet",
  openrouter_auth_failed: "KI nicht eingerichtet",
  provider_budget_exhausted: "KI gerade nicht verfügbar",
  quota_unavailable: "KI gerade nicht verfügbar",
  [AI_QUOTA_EXHAUSTED]: "KI-Kontingent aufgebraucht",
  rate_limited: "Zu viele Anfragen",
  workspace_unavailable: "Daten nicht bereit",
};

/**
 * `missing` gives cards without an active variant their first one; `refresh` replaces the variants of cards
 * whose active variants come from an older prompt version, so a further action continues instead of re-rolling, and
 * tries cards refused by an older prompt version again. Variants the learner edited are their own and never count as
 * older.
 */
export type CardVariantBatchMode = "missing" | "refresh";

export const CARD_VARIANT_CANDIDATE_QUERY: Readonly<Record<CardVariantBatchMode, string>> = {
  missing: "-has:variant -is:occlusion",
  refresh: "(has:variant or is:unrephrasable)",
};

/**
 * A card search for exactly the `included` decks of a deck tree (the root always): `did:` covers a deck with its
 * subdecks, so excluded subtrees are cut out and included decks below them are added back as groups of their own.
 */
export function deckTreeQuery(decks: readonly Deck[], rootId: string, included: ReadonlySet<string>): string {
  const groups: string[][] = [];
  const childrenOf = (id: string) => decks.filter((deck) => deck.parentDeckId === id);
  const open = (id: string) => {
    const group = [`did:${id}`];
    groups.push(group);
    keep(id, group);
  };
  const keep = (id: string, group: string[]) => {
    for (const child of childrenOf(id)) {
      if (included.has(child.id)) keep(child.id, group);
      else {
        group.push(`-did:${child.id}`);
        skip(child.id);
      }
    }
  };
  const skip = (id: string) => {
    for (const child of childrenOf(id)) {
      if (included.has(child.id)) open(child.id);
      else skip(child.id);
    }
  };
  open(rootId);
  return groups.length === 1 ? groups[0].join(" ") : `(${groups.map((group) => `(${group.join(" ")})`).join(" or ")})`;
}

function isCandidate({ card, note }: { card: Card; note: Note }, { settingsFor, mode = "missing", retryRefused = false }: CandidateSelection) {
  // Refreshing replaces the existing variants, so the deck's maximum does not block it.
  if (!classifyCardEligibility(note, mode === "refresh" ? { ...card, variants: [] } : card, settingsFor(card)).eligible) return false;
  const olderRefusal = mode === "refresh" && hasOlderVariantRefusal(note, card);
  if (activeVariantRefusal(note, card) && !olderRefusal && !retryRefused) return false;
  const active = getActiveVariants(card);
  if (mode === "missing") return active.length === 0;
  const promptVersion = currentVariantPromptVersion(note, card);
  return olderRefusal || active.some((variant) => !isEditedVariant(variant) && variant.meta.promptVersion !== promptVersion);
}

export interface CardVariantBatchSource {
  listPage(page: number): Promise<{ items: CardCatalogEntry[]; hasMore: boolean }>;
  /** In the given order. */
  openCards(cardIds: string[]): Promise<Array<{ card: Card; note: Note } | null>>;
}

export type CardVariantBatchProgress =
  | { phase: "selecting" }
  | { phase: "generating"; done: number; created: number; total: number };

export interface CardVariantBatchResult {
  created: number;
  /** Cards whose generation failed on its own. */
  failed: string[];
  notRephrasable: string[];
  /** Decks of the cards in `notRephrasable`. */
  refusedDeckIds: string[];
  /** Cards a stopped run did not get to. */
  open: string[];
  stopped: { reason: "cancelled" } | { reason: "error"; message: string } | null;
}

interface CandidateSelection {
  source: CardVariantBatchSource;
  /** Settings of the deck a card is in; a deck tree may mix decks with CoRe on and off. */
  settingsFor: (card: Card) => Partial<DeckSettings>;
  mode?: CardVariantBatchMode;
  signal?: AbortSignal;
  /** For cards chosen one by one: a refusal does not keep them out. */
  retryRefused?: boolean;
}

export interface VariantCandidates {
  cardIds: string[];
  /** Deck of the first card, which names the run; null without one. */
  deckId: string | null;
  /** Cards that already have an active variant; only `missing` leaves them out. */
  covered: number;
}

/** The cards a run would generate for. The whole list comes first, since generating changes the catalog pages. */
export async function selectVariantCandidates(selection: CandidateSelection): Promise<VariantCandidates> {
  const { source, mode = "missing", signal } = selection;
  const cardIds: string[] = [];
  let deckId: string | null = null;
  let covered = 0;
  for (let page = 0; !signal?.aborted; page += 1) {
    const { items, hasMore } = await source.listPage(page);
    const listed = items.filter((entry) => !entry.deletedAt);
    const candidates = listed.filter((entry) => mode === "refresh" ? entry.hasActiveVariants || entry.variantRefused === true : !entry.hasActiveVariants);
    if (mode === "missing") covered += listed.length - candidates.length;
    const bodies = candidates.length ? await source.openCards(candidates.map((entry) => entry.id)) : [];
    for (const body of bodies) {
      if (!body) continue;
      // The catalog can lag behind the body, e.g. a cloud page before the last sync.
      if (mode === "missing" && getActiveVariants(body.card).length) covered += 1;
      else if (isCandidate(body, selection)) {
        deckId ??= body.card.deckId;
        cardIds.push(body.card.id);
      }
    }
    if (!hasMore) break;
  }
  return { cardIds, deckId, covered };
}

/** Each variant is saved by `generate` right away, so a cancelled or interrupted action keeps its results. */
export async function runCardVariantBatch({ generate, onProgress = () => {}, ...selection }: CandidateSelection & {
  /** Null when `isWanted` no longer held once the card's turn came. */
  generate: (cardId: string, isWanted: (body: { card: Card; note: Note }) => boolean) => Promise<unknown>;
  onProgress?: (progress: CardVariantBatchProgress) => void;
}): Promise<CardVariantBatchResult> {
  onProgress({ phase: "selecting" });
  const { cardIds } = await selectVariantCandidates(selection);
  const result: CardVariantBatchResult = { created: 0, failed: [], notRephrasable: [], refusedDeckIds: [], open: [], stopped: null };
  for (const [index, cardId] of cardIds.entries()) {
    onProgress({ phase: "generating", done: index, created: result.created, total: cardIds.length });
    if (selection.signal?.aborted) {
      result.stopped = { reason: "cancelled" };
      result.open = cardIds.slice(index);
      break;
    }
    let body: { card: Card; note: Note } | null = null;
    try {
      // A long run outlives its list: the session, another device or a changed setting may have settled the card.
      [body] = await selection.source.openCards([cardId]);
      if (!body || !isCandidate(body, selection)) continue;
      if (await generate(cardId, (current) => isCandidate(current, selection)) !== null) result.created += 1;
    } catch (error) {
      if (error instanceof AiCardVariantContractError && STOP_REASONS[error.code]) {
        result.stopped = { reason: "error", message: STOP_REASONS[error.code] };
        result.open = cardIds.slice(index);
        break;
      }
      if (error instanceof AiCardVariantContractError && error.code === "not_rephrasable") {
        result.notRephrasable.push(cardId);
        if (body && !result.refusedDeckIds.includes(body.card.deckId)) result.refusedDeckIds.push(body.card.deckId);
      } else result.failed.push(cardId);
    }
  }
  if (selection.signal?.aborted) result.stopped ??= { reason: "cancelled" };
  if (!result.stopped) onProgress({ phase: "generating", done: cardIds.length, created: result.created, total: cardIds.length });
  return result;
}

function variantCount(count: number) {
  return `${count.toLocaleString("de-DE")} ${count === 1 ? "Variante" : "Varianten"}`;
}

export interface CardVariantBatchSummary {
  /** A bar stays until it is closed: something is left to do. */
  kind: "toast" | "bar";
  title: string;
  detail: string;
}

export function summarizeCardVariantBatch(result: CardVariantBatchResult, mode: CardVariantBatchMode = "missing"): CardVariantBatchSummary {
  const left = [
    ...(result.notRephrasable.length ? [`${result.notRephrasable.length.toLocaleString("de-DE")} ${mode === "refresh"
      ? result.notRephrasable.length === 1 ? "bleibt unverändert" : "bleiben unverändert"
      : result.notRephrasable.length === 1 ? "bleibt beim Original" : "bleiben beim Original"}`] : []),
    ...(result.failed.length ? [`${result.failed.length.toLocaleString("de-DE")} fehlgeschlagen`] : []),
    ...(result.stopped && result.open.length ? [`${result.open.length.toLocaleString("de-DE")} offen`] : []),
  ].join(", ");
  if (result.stopped?.reason === "error") return { kind: "bar", title: `${result.stopped.message}: ${variantCount(result.created)} erstellt`, detail: left };
  if (result.failed.length || result.notRephrasable.length) return { kind: "bar", title: `${variantCount(result.created)} erstellt`, detail: left };
  if (result.stopped) return { kind: "toast", title: result.created ? `Gestoppt. ${variantCount(result.created)} ${result.created === 1 ? "bleibt" : "bleiben"} gespeichert.` : "Gestoppt.", detail: left };
  if (result.created === 0) return { kind: "toast", title: mode === "refresh" ? "Keine ältere Variante gefunden." : "Keine Karte ohne Variante gefunden.", detail: "" };
  return { kind: "toast", title: `${variantCount(result.created)} ${mode === "refresh" ? "ersetzt" : "erstellt"}.`, detail: "" };
}
