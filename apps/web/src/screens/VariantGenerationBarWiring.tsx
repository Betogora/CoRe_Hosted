import React from "react";
import { AiPlanContext } from "../ui/aiPlanContext.ts";
import { VariantGenerationBar } from "../ui/VariantGenerationBar.tsx";
import { useAppServices } from "../useAppServices.ts";
import { useVariantStock } from "../useVariantStock.ts";

export function VariantGenerationBarWiring() {
  const { variantBatch, navigation, hydration, cardCommands, clock } = useAppServices();
  useVariantStock({
    cards: hydration, generate: cardCommands.generateStudyVariant, clock,
    firstDeckId: navigation.completedDeckId || navigation.focusedDeckId || "", overviewShown: navigation.activeView === "lernen",
    importedDeckId: navigation.completionKind === "import" ? navigation.completedDeckId : "",
  });
  // Mounted with the app shell: the plan is known before the first AI action and up to date after a run.
  const refreshPlan = React.useContext(AiPlanContext)?.refresh;
  React.useEffect(() => { if (!variantBatch.running) refreshPlan?.(); }, [refreshPlan, variantBatch.running]);
  const { batch } = variantBatch;
  if (!batch) return null;
  const { deck, mode, outcome } = batch;
  return (
    <VariantGenerationBar
      deck={deck}
      done={batch.done}
      created={batch.created}
      total={batch.total}
      outcome={outcome && { ...outcome, retryCount: outcome.retryCardIds.length }}
      onStop={variantBatch.cancel}
      onClose={variantBatch.dismiss}
      onRetry={() => { if (outcome) variantBatch.start(deck, { mode, cardIds: outcome.retryCardIds }); }}
      // Guarded like any navigation, so open drafts ask first.
      onReviewRefused={() => { if (outcome) navigation.navigateToView("kartenstapel", { cardQuery: outcome.refusedQuery }); }}
    />
  );
}
