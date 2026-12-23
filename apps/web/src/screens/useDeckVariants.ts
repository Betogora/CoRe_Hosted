import React from "react";
import type { DeckVariantActions } from "../ui/DeckOptionsMenu.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { useStableCallback } from "../ui/useStableCallback.ts";
import { useAppServices } from "../useAppServices.ts";

export function useDeckVariants(): DeckVariantActions {
  const { studyStart, variantBatch } = useAppServices();
  const showToast = useToast();
  const { loadSupply, running, start } = variantBatch;
  const onStudy = useStableCallback((cardIds: string[]) => studyStart.startHitSession(cardIds, "variants")
    .catch((error: unknown) => { showToast(error instanceof Error ? error.message : "Die Karten konnten nicht geladen werden.", { tone: "error" }); }));
  return React.useMemo(() => ({
    loadSupply,
    onStudy,
    onPrepare: (deck, cardIds) => start(deck, { cardIds }),
    preparing: running,
  }), [loadSupply, onStudy, running, start]);
}
