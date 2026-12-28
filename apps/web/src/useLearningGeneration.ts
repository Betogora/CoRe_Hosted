import React from "react";
import type { Deck } from "#core/coreTypes.ts";
import {
  cancelLearningGeneration, endLearningGenerations, hasUnsavedLearningGeneration, isGenerating, learningGeneration, learningGenerations,
  onUnattendedLearningGeneration, showLearningGenerationTab, startLearningGeneration, subscribeLearningGenerations, takeLearningGeneration,
  type LearningGeneration, type LearningGenerationPlace, type LearningGenerationTab,
} from "./learningGenerations.ts";
import { useToast } from "./ui/feedbackUi.tsx";
import { useStableCallback } from "./ui/useStableCallback.ts";
import { useUnloadWarning } from "./useUnloadWarning.ts";

/**
 * The generation of one deck tab. It keeps running while the tab is closed; the tab takes the end over as soon as it is
 * open and `ready` to show it.
 */
export function useLearningGeneration<Input, Result>({ userId, deckId, tab, deckName, enabled = true, ready, fallbackError, onDone, onFailed }: LearningGenerationPlace & {
  deckName: string;
  /** False where the tab's content shows without its AI creation. */
  enabled?: boolean;
  ready: boolean;
  fallbackError: string;
  /** `storing` as in `LearningGeneration`. */
  onDone: (result: Result, unattended: boolean, storing: Promise<string | null> | undefined) => void;
  onFailed: (error: string, input: Input) => void;
}) {
  const place = React.useMemo(() => ({ userId, deckId, tab }), [userId, deckId, tab]);
  const generation = React.useSyncExternalStore(subscribeLearningGenerations, () => enabled ? learningGeneration(place) : null, () => null);
  React.useEffect(() => enabled && ready ? showLearningGenerationTab(place) : undefined, [enabled, ready, place]);
  const finish = useStableCallback(() => {
    const ended = takeLearningGeneration(place);
    if (ended?.status === "done") onDone(ended.result as Result, Boolean(ended.unattended), ended.storing);
    else if (ended) onFailed(ended.error ?? fallbackError, ended.input as Input);
  });
  const ended = generation !== null && !isGenerating(generation);
  React.useEffect(() => { if (ended && ready) finish(); }, [ended, ready, finish]);
  return {
    /** The order while it runs. */
    running: isGenerating(generation) ? generation!.input as Input : null,
    cancelling: generation?.status === "cancelling",
    start: (input: Input, run: (signal: AbortSignal) => Promise<Result>, store?: (result: Result) => Promise<unknown>) => void startLearningGeneration({ ...place, deckName, input }, run, fallbackError, store),
    cancel: () => cancelLearningGeneration(place),
  };
}

/** The tabs of a deck whose generation runs. */
export function useGeneratingTabs(userId: string | undefined, deckId: string): ReadonlySet<LearningGenerationTab> {
  const tabs = React.useSyncExternalStore(subscribeLearningGenerations, () => [...learningGenerations().values()]
    .filter((generation) => generation.userId === userId && generation.deckId === deckId && isGenerating(generation)).map((generation) => generation.tab).join(" "), () => "");
  return React.useMemo(() => new Set(tabs.split(" ").filter(Boolean) as LearningGenerationTab[]), [tabs]);
}

const SUBJECTS: Record<LearningGenerationTab, string> = { summary: "Die Zusammenfassung", "mind-map": "Die Mindmap", quiz: "Das Quiz" };

/** For the app shell: names generations that end while their tab is closed, and ends them with the account or their deck. */
export function useLearningGenerationNotices(userId: string | null, decks: readonly Deck[] | undefined, open: ((deckId: string, tab: LearningGenerationTab) => void) | null) {
  const showToast = useToast();
  const unsaved = React.useSyncExternalStore(subscribeLearningGenerations, hasUnsavedLearningGeneration, () => false);
  useUnloadWarning(unsaved);
  const notify = useStableCallback(({ deckId, deckName, tab, status }: LearningGeneration) => {
    const action = open ? { action: { label: "Öffnen", onAction: () => open(deckId, tab) } } : {};
    if (status === "done") showToast(`${SUBJECTS[tab]} zu „${deckName}“ ist fertig.`, action);
    else showToast(`${SUBJECTS[tab]} zu „${deckName}“ konnte nicht erstellt werden.`, { tone: "error", ...action });
  });
  React.useEffect(() => {
    if (!userId) return undefined;
    const unsubscribe = onUnattendedLearningGeneration(notify);
    return () => { unsubscribe(); endLearningGenerations(); };
  }, [notify, userId]);
  React.useEffect(() => {
    if (decks) endLearningGenerations((deckId) => decks.some((deck) => deck.id === deckId && !deck.deletedAt));
  }, [decks]);
}
