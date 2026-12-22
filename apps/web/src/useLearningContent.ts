import React from "react";
import type { SummaryGenerationInput } from "./aiLearningSummary.ts";
import type { AiSourceCardsRequest } from "#core/aiSourceCardsContract.ts";
import type { LearningContentAccount } from "./learningSummaries.ts";
import type { QuizGenerationInput } from "./quiz.ts";
import { useAppServices } from "./useAppServices.ts";
import { useWorkspaceStore } from "./useWorkspaceStore.ts";

/** Summaries, mind maps, quizzes and AI cards from a source, for the signed-in account. */
export function useLearningContent() {
  const { cloud, repository, hydration } = useAppServices();
  const store = useWorkspaceStore();
  return React.useMemo(() => {
    const accountId = () => store.get().state?.profile.userId;
    return {
      /** Without the cloud the documents stay in this browser. */
      account(): LearningContentAccount | null {
        const userId = accountId();
        return userId ? { userId, cloud } : null;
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
        if (!userId || !hydration || !cloud) throw new Error("Die Anmeldung und Kartenablage sind noch nicht bereit.");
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
          listCardIds: (deckIds) => hydration ? hydration.listCardIds({ deckIds }) : repository.listCardIds(deckIds),
          openNotes: async (cardIds) => (hydration ? await hydration.openCards(cardIds) : await repository.loadCardBodies(cardIds)).flatMap((body) => body ? [body.note] : []),
          readFile: (file) => readAiSource({ sourceMode: "file", sourceText: "", file }),
          request: (request, requestSignal) => requestAiSourceCards(request, cloud, requestSignal),
        }, signal);
        if (accountId() !== userId) throw new Error("Das Konto wurde gewechselt. Öffne das Quiz erneut.");
        return generated;
      },

      async requestSourceCards<R extends AiSourceCardsRequest>(request: R, signal: AbortSignal) {
        const { requestAiSourceCards } = await import("./aiSourceCards.ts");
        return requestAiSourceCards(request, cloud, signal);
      },
    };
  }, [cloud, hydration, repository, store]);
}
