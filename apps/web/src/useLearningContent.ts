import React from "react";
import type { SummaryGenerationInput } from "./aiLearningSummary.ts";
import type { AiSourceCardsRequest } from "#core/aiSourceCardsContract.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "#data/database.types.ts";
import type { WorkspaceHydrationService } from "#data/workspaceHydrationService.ts";
import type { WorkspaceStore } from "#data/workspaceStore.ts";
import type { LearningContentAccount } from "./learningDocumentStore.ts";
import type { QuizGenerationInput } from "./quiz.ts";

/**
 * Summaries, mind maps, quizzes, AI cards from a source and the sample deck, for the signed-in account. The app shell
 * creates it: an `import()` in a screen makes its files part of that screen, which are then prefetched with it.
 */
export function useLearningContent({ store, hydration, cloud }: {
  store: WorkspaceStore; hydration: WorkspaceHydrationService | null; cloud: SupabaseClient<Database>;
}) {
  return React.useMemo(() => {
    if (!hydration) return null;
    const accountId = () => store.get().state?.profile.userId;
    return {
      /** Without the cloud the documents stay in this browser. */
      account(): LearningContentAccount | null {
        const userId = accountId();
        return userId ? { userId, cloud } : null;
      },

      /** Sends summaries, quizzes and mind maps this browser still holds back, or fails. */
      async uploadPending() {
        const userId = accountId();
        if (!userId) throw new Error("Die Anmeldung und Kartenablage sind noch nicht bereit.");
        const account = { userId, cloud };
        const [{ uploadPendingSummaries }, { uploadPendingQuizzes }, { uploadPendingMindMaps }] = await Promise.all([import("./learningSummaries.ts"), import("./learningQuizzes.ts"), import("./learningMindMaps.ts")]);
        await Promise.all([uploadPendingSummaries(account), uploadPendingQuizzes(account), uploadPendingMindMaps(account)]);
      },

      async sampleDeckGraph() {
        const { createWorldCapitalsImportGraph } = await import("./fixtures/worldCapitals.ts");
        return createWorldCapitalsImportGraph();
      },

      async hasSummaries(deckId: string) {
        const userId = accountId();
        if (!userId) return false;
        const { loadLearningSummaries } = await import("./learningSummaries.ts");
        return (await loadLearningSummaries({ userId, cloud }, [deckId])).summaries.length > 0;
      },

      /** The decks load as the account they were asked for; a switched account ends the generation. */
      async generateSummary(input: SummaryGenerationInput, signal: AbortSignal) {
        const userId = accountId();
        if (!userId) throw new Error("Die Anmeldung und Kartenablage sind noch nicht bereit.");
        const { generateLearningSummary } = await import("./aiLearningSummary.ts");
        const result = await generateLearningSummary(input, async (ids, options) => {
          const loaded = await hydration.prepareContentDecks(ids, options);
          if (accountId() !== userId) throw new Error("Das Konto wurde gewechselt. Öffne die Zusammenfassungen erneut.");
          return loaded;
        }, store.get().state!.decks, cloud, signal);
        if (accountId() !== userId) throw new Error("Das Konto wurde gewechselt. Öffne die Zusammenfassungen erneut.");
        return result;
      },

      /** Like the summary, a switched account ends the generation. */
      async generateQuiz(input: QuizGenerationInput, signal: AbortSignal) {
        const userId = accountId();
        const [{ generateQuizQuestions }, { readAiSource, requestAiSourceCards }] = await Promise.all([import("./quiz.ts"), import("./aiSourceCards.ts")]);
        const generated = await generateQuizQuestions(input, {
          listCardIds: (deckIds) => hydration.listCardIds({ deckIds }),
          openNotes: async (cardIds) => (await hydration.openCards(cardIds)).flatMap((body) => body ? [body.note] : []),
          readFile: (file) => readAiSource({ sourceMode: "file", sourceText: "", file }),
          request: (request, requestSignal, jobId) => requestAiSourceCards(request, { id: jobId, feature: "quizzes" }, cloud, requestSignal),
        }, signal);
        if (accountId() !== userId) throw new Error("Das Konto wurde gewechselt. Öffne das Quiz erneut.");
        return generated;
      },

      async requestSourceCards<R extends AiSourceCardsRequest>(request: R, signal: AbortSignal, jobId: string) {
        const { requestAiSourceCards } = await import("./aiSourceCards.ts");
        return requestAiSourceCards(request, { id: jobId, feature: "source_cards" }, cloud, signal);
      },
    };
  }, [cloud, hydration, store]);
}
