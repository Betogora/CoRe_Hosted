import React from "react";
import { createDefaultDeckSettings } from "#core/coreModel.ts";
import { CARD_VARIANT_CANDIDATE_QUERY, deckTreeQuery, runCardVariantBatch, selectVariantCandidates, summarizeCardVariantBatch, type CardVariantBatchMode, type CardVariantBatchSummary, type VariantCandidates } from "#data/cardVariantBatch.ts";
import type { Card, Deck, Note } from "#core/coreTypes.ts";
import { collectDeckTreeIds } from "#core/coreWorkspace.ts";
import { DEFAULT_CARD_TABLE_SORT } from "#core/libraryModel.ts";
import { loadVariantSupply, type VariantSupplySource } from "#data/variantSupply.ts";
import { catalogEntryFromCard, type CardCatalogEntry } from "#core/workspaceReplica.ts";
import type { WorkspaceStore } from "#data/workspaceStore.ts";
import type { ToastTone } from "./ui/feedbackUi.tsx";
import { useStableCallback } from "./ui/useStableCallback.ts";

interface BatchCardSource extends VariantSupplySource {
  queryCardPage(request: { deckId: string; deckIds: readonly string[]; query: string; page: number; pageSize: number; sort: typeof DEFAULT_CARD_TABLE_SORT }): Promise<{ items: CardCatalogEntry[]; hasMore: boolean; totalCount?: number; limitedToLocalCatalog?: boolean }>;
}

interface VariantRun {
  mode?: CardVariantBatchMode;
  cardIds?: readonly string[];
}

export interface CardVariantBatchView {
  deck: Deck;
  mode: CardVariantBatchMode;
  done: number;
  created: number;
  /** Unknown while the cards are still being checked. */
  total: number | null;
  outcome: (Pick<CardVariantBatchSummary, "title" | "detail"> & {
    /** Failed cards and those a stopped run did not get to. */
    retryCardIds: string[];
    refusedCount: number;
    /** A card search for the refused cards of the decks of this run. */
    refusedQuery: string;
  }) | null;
}

export function useCardVariantBatch({ cards, store, generate, clock, mayStart, onToast }: {
  cards: BatchCardSource | null;
  store: Pick<WorkspaceStore, "get">;
  /** Need not be stable. */
  generate: (cardId: string, mode: CardVariantBatchMode, isWanted: (body: { card: Card; note: Note }) => boolean) => Promise<unknown>;
  clock: { getLearningNow: () => string; globalSchedulerPreferences: { dayStartHour: number }; learningTimeZone: string };
  /** Says itself why not. */
  mayStart: () => boolean;
  onToast: (message: string, options?: { tone?: ToastTone }) => void;
}) {
  const [view, setView] = React.useState<CardVariantBatchView | null>(null);
  const controllerRef = React.useRef<AbortController | null>(null);
  const countRef = React.useRef(0);
  React.useEffect(() => () => controllerRef.current?.abort(), []);
  const generateVariant = useStableCallback(generate);
  const allowed = useStableCallback(mayStart);
  const notify = useStableCallback(onToast);
  /** The deck itself always counts; subdecks only with CoRe on. */
  const candidateDecks = React.useCallback((deck: Deck) => {
    const decks = store.get().state?.decks ?? [];
    const tree = collectDeckTreeIds(decks, deck.id);
    return { decks, deckIds: decks.filter((candidate) => tree.has(candidate.id) && (candidate.id === deck.id || createDefaultDeckSettings(candidate.deckSettings).coreMode === "on")).map((candidate) => candidate.id) };
  }, [store]);
  // A catalog list of its own, so the card lists keep their pages.
  const candidateList = React.useCallback((deck: Deck, mode: CardVariantBatchMode, listId = `variants:${mode}:${deck.id}`) => (
    { deckId: listId, deckIds: candidateDecks(deck).deckIds, query: `${CARD_VARIANT_CANDIDATE_QUERY[mode]}${mode === "missing" ? " -is:unrephrasable" : ""}` }
  ), [candidateDecks]);

  const selection = React.useCallback((deck: Deck | null, { mode = "missing", cardIds }: VariantRun) => {
    if (!cards) return null;
    // A card deleted in the cloud meanwhile leaves the list instead of failing it.
    const openCards = (ids: string[]) => cards.openCards(ids, { allowMissing: true });
    return {
      source: {
        listPage: cardIds
          ? async (page: number) => {
            const bodies = await openCards(cardIds.slice(page * 50, (page + 1) * 50));
            return { items: bodies.flatMap((body) => body ? [catalogEntryFromCard(body.card, body.note)] : []), hasMore: (page + 1) * 50 < cardIds.length };
          }
          : (page: number) => cards.queryCardPage({ ...candidateList(deck!, mode), page, pageSize: 50, sort: DEFAULT_CARD_TABLE_SORT }),
        openCards,
      },
      settingsFor: (card: Card) => store.get().state?.decks.find((candidate) => candidate.id === card.deckId)?.deckSettings ?? {},
      mode,
      retryRefused: Boolean(cardIds),
    };
  }, [candidateList, cards, store]);

  /** False when no run started. */
  const start = React.useCallback((deck: Deck, run: VariantRun = {}) => {
    const selected = selection(deck, run);
    if (!selected || controllerRef.current || !allowed()) return false;
    const { mode } = selected;
    const controller = new AbortController();
    controllerRef.current = controller;
    const tree = candidateDecks(deck);
    setView({ deck, mode, done: 0, created: 0, total: null, outcome: null });
    void runCardVariantBatch({
      ...selected,
      generate: (cardId, isWanted) => generateVariant(cardId, mode, isWanted),
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.phase === "generating") setView((current) => current && { ...current, done: progress.done, created: progress.created, total: progress.total });
      },
    }).then((result) => {
      const { kind, title, detail } = summarizeCardVariantBatch(result, mode);
      if (kind === "bar") {
        const refusedDecks = run.cardIds ? `(${result.refusedDeckIds.map((id) => `did:${id}`).join(" or ")})` : deckTreeQuery(tree.decks, deck.id, new Set(tree.deckIds));
        setView((current) => current && { ...current, outcome: { title, detail, retryCardIds: [...result.failed, ...result.open], refusedCount: result.notRephrasable.length, refusedQuery: `${refusedDecks} is:unrephrasable` } });
        return;
      }
      setView(null);
      notify(title, { tone: result.created > 0 && !result.stopped ? "success" : "info" });
    }, (error: unknown) => {
      setView((current) => current && { ...current, outcome: { title: error instanceof Error ? error.message : "Die Karten konnten nicht geladen werden.", detail: "", retryCardIds: [], refusedCount: 0, refusedQuery: "" } });
    }).finally(() => {
      controllerRef.current = null;
    });
    return true;
  }, [allowed, candidateDecks, generateVariant, notify, selection]);

  /** The cards a run with the same arguments would generate for. */
  const count = React.useCallback(async (deck: Deck | null, run: VariantRun, signal?: AbortSignal): Promise<VariantCandidates> => {
    const selected = selection(deck, run);
    return selected ? selectVariantCandidates({ ...selected, signal }) : { cardIds: [], deckId: null, covered: 0 };
  }, [selection]);

  /**
   * Null without a catalog or when only a partial local catalog answered. Each count is a list of its own, so no total
   * is reused.
   */
  const countWithoutVariant = React.useCallback(async (deck: Deck) => {
    if (!cards) return null;
    countRef.current += 1;
    const list = candidateList(deck, "missing", `variants:count:${deck.id}:${countRef.current}`);
    const page = await cards.queryCardPage({ ...list, page: 0, pageSize: 1, sort: DEFAULT_CARD_TABLE_SORT });
    return page.limitedToLocalCatalog ? null : page.totalCount ?? null;
  }, [cards, candidateList]);

  const { getLearningNow, learningTimeZone, globalSchedulerPreferences: { dayStartHour } } = clock;
  const loadSupply = React.useCallback(async (deckId: string) => cards
    ? loadVariantSupply({ source: cards, decks: store.get().state?.decks ?? [], deckId, now: getLearningNow(), dayStartHour, timeZone: learningTimeZone })
    : null, [cards, dayStartHour, getLearningNow, learningTimeZone, store]);

  const cancel = React.useCallback(() => controllerRef.current?.abort(), []);
  const dismiss = React.useCallback(() => setView(null), []);

  return { batch: view, running: Boolean(view && !view.outcome), start, count, cancel, dismiss, countWithoutVariant, loadSupply };
}
