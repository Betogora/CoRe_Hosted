import React from "react";
import type { CardCommands } from "#data/cardCommands.ts";
import { createDefaultDeckSettings } from "#core/coreModel.ts";
import type { Card, Deck, Note } from "#core/coreTypes.ts";
import { useOnline } from "./screens/cardEditor/useOnline.ts";
import { createStudyVariantQueue } from "#data/studyVariants.ts";
import type { useLearningClock } from "./useLearningClock.ts";
import { useWorkspaceStore, useWorkspaceValue } from "./useWorkspaceStore.ts";
import { loadVariantStockGaps, type ImportVariantProgress } from "#data/variantSupply.ts";
import type { WorkspaceHydrationService } from "#data/workspaceHydrationService.ts";

/** Lets the opened screen load first. */
const START_DELAY_MS = 1_000;
/** Moving between screens checks every deck again only after this time. */
const FULL_CHECK_MS = 10 * 60_000;

/**
 * Keeps the next cards of every deck supplied with a variant while the app is open outside a session: after the start,
 * a session, an import and a changed deck, and whenever the learn overview opens. Failures stay silent; the original
 * is asked instead.
 */
export function useVariantStock({ cards, generate, clock, firstDeckId, importedDeckId, overviewShown }: {
  cards: WorkspaceHydrationService | null;
  generate: CardCommands["generateStudyVariant"];
  clock: ReturnType<typeof useLearningClock>;
  /** The deck about to be studied; its cards go first. */
  firstDeckId: string;
  /** The deck whose import was just completed; empty without one. Its progress goes to the store. */
  importedDeckId: string;
  overviewShown: boolean;
}) {
  const store = useWorkspaceStore();
  const online = useOnline();
  const decksKey = useWorkspaceValue((snapshot) => snapshot.state?.decks.map((deck) => {
    const { coreMode, variantThresholdDays, maxActiveVariantsPerCard } = createDefaultDeckSettings(deck.deckSettings);
    return [deck.id, deck.parentDeckId, coreMode, variantThresholdDays, maxActiveVariantsPerCard].join(":");
  // The order changes with the first sync after an import.
  }).sort().join() ?? "");
  const openRef = React.useRef(new Set<string>());
  const queue = React.useMemo(() => {
    const report = (change: Partial<ImportVariantProgress>) => store.set(({ importVariants }) => importVariants ? { importVariants: { ...importVariants, ...change } } : {});
    return createStudyVariantQueue(generate, Infinity, {
      settled(cardId, ready) {
        if (!openRef.current.delete(cardId)) return;
        report({ ready: (store.get().importVariants?.ready ?? 0) + (ready ? 1 : 0), finished: openRef.current.size === 0 });
      },
      idle: () => { if (openRef.current.size) report({ finished: true }); },
    });
  }, [generate, store]);
  // A session asks for its own cards; those of other decks must not compete with them.
  React.useEffect(() => queue.close, [queue]);
  const fullCheckRef = React.useRef({ decksKey: "", at: 0 });
  const { getLearningNow, learningTimeZone, globalSchedulerPreferences: { dayStartHour } } = clock;
  React.useEffect(() => {
    if (!online) fullCheckRef.current.at = 0;
    if (!cards || !online) return undefined;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void (async () => {
      const decks = store.get().state?.decks ?? [];
      const checked = fullCheckRef.current.decksKey === decksKey && Date.now() - fullCheckRef.current.at < FULL_CHECK_MS;
      const roots = checked ? [] : decks.filter((deck) => !deck.parentDeckId).map((deck) => deck.id);
      const gaps: Array<{ card: Card; note: Note; deck: Deck }> = [];
      const allDueIds = store.get().allDueVariantDeckIds;
      for (const deckId of new Set([...[firstDeckId, ...allDueIds].filter((id) => decks.some((deck) => deck.id === id)), ...roots])) {
        const load = (allDue: boolean) => loadVariantStockGaps({ source: cards, signal: controller.signal, decks, deckId, now: getLearningNow(), dayStartHour, timeZone: learningTimeZone, allDue });
        const found = await load(false);
        if (allDueIds.includes(deckId)) {
          const due = await load(true);
          if (!controller.signal.aborted && !due.length) store.set(({ allDueVariantDeckIds }) => ({ allDueVariantDeckIds: allDueVariantDeckIds.filter((id) => id !== deckId) }));
          found.push(...due.filter(({ card }) => !found.some((gap) => gap.card.id === card.id)));
        }
        if (controller.signal.aborted) return;
        // A check repeated for the same import keeps what is ready, and never holds learning back again.
        const known = store.get().importVariants;
        const ready = known?.deckId === deckId ? known.ready : 0;
        if (deckId === importedDeckId && !(known?.deckId === deckId && known.finished)) {
          openRef.current = new Set(found.map(({ card }) => card.id));
          store.set({ importVariants: { deckId, total: ready + found.length, ready, finished: !found.length } });
        }
        gaps.push(...found);
        queue.refill(gaps);
      }
      if (!checked) fullCheckRef.current = { decksKey, at: Date.now() };
    })().catch(() => {
      if (importedDeckId && !controller.signal.aborted) store.set({ importVariants: { deckId: importedDeckId, total: 0, ready: 0, finished: true } });
    }), importedDeckId ? 0 : START_DELAY_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [cards, dayStartHour, decksKey, firstDeckId, getLearningNow, importedDeckId, learningTimeZone, online, overviewShown, queue, store]);
}
