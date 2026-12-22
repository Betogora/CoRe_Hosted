import React from "react";
import type { DeckVariantActions } from "../ui/DeckOptionsMenu.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { useStableCallback } from "../ui/useStableCallback.ts";
import { useAppServices } from "../useAppServices.ts";

/** Undefined while the card catalog is unavailable. */
export function useDeckVariants(): DeckVariantActions | undefined {
  const { hydration, studyStart, variantBatch } = useAppServices();
  const showToast = useToast();
  const { loadSupply, running, start } = variantBatch;
  const onStudy = useStableCallback((cardIds: string[]) => studyStart.startHitSession(cardIds, "variants")
    .catch((error: unknown) => { showToast(error instanceof Error ? error.message : "Die Karten konnten nicht geladen werden.", { tone: "error" }); }));
  return React.useMemo(() => hydration ? {
    loadSupply,
    onStudy,
    onPrepare: (deck, cardIds) => start(deck, { cardIds }),
    preparing: running,
  } : undefined, [hydration, loadSupply, onStudy, running, start]);
}
