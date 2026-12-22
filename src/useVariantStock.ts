import React from "react";
import type { CardCommands } from "./cardCommands.ts";
import { createDefaultDeckSettings } from "./coreModel.ts";
import type { Card, Deck, Note } from "./coreTypes.ts";
import { useOnline } from "./screens/cardEditor/useOnline.ts";
import { createStudyVariantQueue } from "./studyVariants.ts";
import type { useLearningClock } from "./useLearningClock.ts";
import { useWorkspaceStore, useWorkspaceValue } from "./useWorkspaceStore.ts";
import { loadVariantStockGaps } from "./variantSupply.ts";
import type { WorkspaceHydrationService } from "./workspaceHydrationService.ts";

/** Lets the opened screen load first. */
const START_DELAY_MS = 1_000;
/** Moving between screens checks every deck again only after this time. */
const FULL_CHECK_MS = 10 * 60_000;

/**
 * Keeps the next cards of every deck supplied with a variant while the app is open outside a session: after the start,
 * a session, an import and a changed deck, and whenever the learn overview opens. Failures stay silent; the original
 * is asked instead.
 */
export function useVariantStock({ cards, generate, clock, firstDeckId, overviewShown }: {
  cards: WorkspaceHydrationService | null;
  generate: CardCommands["generateStudyVariant"];
  clock: ReturnType<typeof useLearningClock>;
  /** The deck about to be studied; its cards go first. */
  firstDeckId: string;
  overviewShown: boolean;
}) {
  const store = useWorkspaceStore();
  const online = useOnline();
  const decksKey = useWorkspaceValue((snapshot) => snapshot.state?.decks.map((deck) => {
    const { coreMode, variantThresholdDays, maxActiveVariantsPerCard } = createDefaultDeckSettings(deck.deckSettings);
    return [deck.id, deck.parentDeckId, coreMode, variantThresholdDays, maxActiveVariantsPerCard].join(":");
  }).join() ?? "");
  // Fifteen cards per deck are its limit.
  const queue = React.useMemo(() => createStudyVariantQueue(generate, Infinity), [generate]);
  // A session asks for its own cards; those of other decks must not compete with them.
  React.useEffect(() => queue.clear, [queue]);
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
      for (const deckId of new Set([...(decks.some((deck) => deck.id === firstDeckId) ? [firstDeckId] : []), ...roots])) {
        const found = await loadVariantStockGaps({ source: cards, signal: controller.signal, decks, deckId, now: getLearningNow(), dayStartHour, timeZone: learningTimeZone });
        if (controller.signal.aborted) return;
        gaps.push(...found);
        queue.refill(gaps);
      }
      if (!checked) fullCheckRef.current = { decksKey, at: Date.now() };
    })().catch(() => undefined), START_DELAY_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [cards, dayStartHour, decksKey, firstDeckId, getLearningNow, learningTimeZone, online, overviewShown, queue, store]);
}
