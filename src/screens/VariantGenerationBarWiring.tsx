import { VariantGenerationBar } from "../ui/VariantGenerationBar.tsx";
import { useAppServices } from "../useAppServices.ts";

export function VariantGenerationBarWiring() {
  const { variantBatch, navigation } = useAppServices();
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
