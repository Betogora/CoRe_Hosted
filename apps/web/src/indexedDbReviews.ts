import { measureReviewPersisted } from "#data/appPerformance.ts";
import type { Card, CardVariant, Note } from "#core/coreTypes.ts";
import type { OutboxMutationInput, StagedMutations } from "./indexedDbOutbox.ts";
import {
  STORE,
  cardRecord,
  hydrateCard,
  type StoredVariant,
  catalogEntry,
  catalogRecordFor,
  requestResult,
  rewriteResidency,
  storedCatalogRecord,
  transactionDone,
  type StoredCard,
  type StoredCardCatalog,
} from "./indexedDbStore.ts";
import type { createStudyOverview } from "./indexedDbStudyOverview.ts";
import type { ReviewAnswerResult } from "#core/reviewService.ts";
import { catalogEntryFromCard, catalogEntryWithNote, catalogReviewHistory, pickCatalogNoteFields, withStudyEvents, type CatalogReviewHistory } from "#core/workspaceReplica.ts";

const REVIEW_STORES = [STORE.cards, STORE.variants, STORE.notes, STORE.cardCatalog, STORE.bodyResidency, STORE.deckStudySummaries, STORE.reviewEvents, STORE.outbox, STORE.meta, STORE.syncMetadata];

export function createReviewWrites({ database, enqueueWrite, stageMutations, studyOverview, markCatalogChanged }: {
  database: IDBDatabase;
  enqueueWrite: <T>(write: () => Promise<T>) => Promise<T>;
  stageMutations: (inputs: readonly OutboxMutationInput[]) => StagedMutations;
  studyOverview: ReturnType<typeof createStudyOverview>;
  markCatalogChanged: (cardId: string) => void;
}) {
  /** Catalog history of a card before each answer of this app session, so taking the answer back restores it. */
  const historyBeforeAnswer = new Map<string, CatalogReviewHistory>();

  const write = (result: ReviewAnswerResult, card: Card, variant: CardVariant | null, type: "review-atomic" | "review-undo", at: string, catalogFor: (stored: StoredCardCatalog | null, note: Note | null, card: Card) => StoredCardCatalog | null) => {
    const { deck, event } = result;
    const takenBack = type === "review-undo";
    const mutation = stageMutations([{
      id: takenBack ? `review_undo_${event.id}` : `review_${event.id}`,
      type,
      table: "review_events",
      entityId: event.id,
      payload: {
        event,
        card: { id: card.id, study: card.study, updatedAt: card.updatedAt },
        variant: variant ? { id: variant.id, performance: variant.performance, updatedAt: variant.updatedAt } : null,
      },
      createdAt: at,
    }]);
    studyOverview.countReview(event.answeredAt, takenBack ? -1 : 1);
    const writeStartedAt = performance.now();
    void enqueueWrite(async () => {
      const transaction = database.transaction(REVIEW_STORES, "readwrite");
      const cards = transaction.objectStore(STORE.cards);
      const catalogStore = transaction.objectStore(STORE.cardCatalog);
      // An answer owns only the study state: the session's copy can predate a write such as a variant refusal.
      const storedCard = await requestResult<StoredCard | undefined>(cards.get(card.id));
      // A variant prepared after the question became visible must survive both review and undo.
      const saved = await requestResult<StoredVariant[]>(transaction.objectStore(STORE.variants).index("cardId").getAll(card.id));
      // An answer owns only the shown variant's performance: it may have been edited or deleted meanwhile.
      const variants = saved.map((item) => item.id === variant?.id ? { ...item, performance: variant.performance, updatedAt: variant.updatedAt } : item);
      const answeredVariant = variants.find((item) => item.id === variant?.id);
      const answered = storedCard ? hydrateCard({ ...storedCard, study: card.study, studyRevision: card.studyRevision, updatedAt: card.updatedAt }, variants) : card;
      const storedCatalog = await requestResult<StoredCardCatalog | undefined>(catalogStore.get(card.id)) ?? null;
      const note = await requestResult<Note | undefined>(transaction.objectStore(STORE.notes).get(card.noteId)) ?? null;
      const catalog = catalogFor(storedCatalog, note, answered);
      if (takenBack) transaction.objectStore(STORE.reviewEvents).delete(event.id);
      if (catalog) {
        await studyOverview.applyReplicaCatalogChange(transaction, deck.id, storedCatalog, catalog, at);
        catalogStore.put(catalog); markCatalogChanged(catalog.id);
        if (storedCard) rewriteResidency(transaction, catalog);
      }
      // Counted against the other answers of the day: before an answer is stored, after a take-back removed it.
      await studyOverview.countReviewInOverview(transaction, event, deck.id, takenBack ? -1 : 1);
      // Without a catalog row the card was deleted meanwhile, and a body alone would stay behind for good. A body another
      // tab evicted stays missing, so it loads again with all its variants.
      if (catalog && storedCard) cards.put(cardRecord(answered));
      if (answeredVariant) transaction.objectStore(STORE.variants).put(answeredVariant);
      if (!takenBack) transaction.objectStore(STORE.reviewEvents).put(event);
      mutation.write(transaction);
      transaction.objectStore(STORE.meta).put({ key: "updatedAt", value: at });
      studyOverview.writeReviewCounts(transaction);
      await transactionDone(transaction);
      if (!takenBack) measureReviewPersisted(writeStartedAt);
      if (takenBack) historyBeforeAnswer.delete(event.id);
    });
  };

  return {
    recordReview(result: ReviewAnswerResult) {
      const { event, updatedCard, variant } = result;
      write(result, updatedCard, variant, "review-atomic", event.answeredAt, (previous, note, answered) => {
        historyBeforeAnswer.set(event.id, catalogReviewHistory(previous));
        const history = withStudyEvents(previous, [event]);
        if (note) return catalogRecordFor(answered, note, history);
        const entry = catalogEntryFromCard(answered, null, history);
        return storedCatalogRecord(previous ? catalogEntryWithNote(entry, pickCatalogNoteFields(catalogEntry(previous))) : entry);
      });
      return result;
    },
    /**
     * Takes back an answer of this app session; `previous` is the card as it was before the answer, and
     * `undo_review_atomic` removes the event in the account.
     */
    undoReview(result: ReviewAnswerResult, previous: Card) {
      // Never before the answer (a simulated clock runs ahead), so the take-back follows it in the outbox.
      const at = new Date(Math.max(Date.now(), Date.parse(result.event.answeredAt))).toISOString();
      const card: Card = { ...previous, studyRevision: result.updatedCard.studyRevision + 1, updatedAt: at };
      const variant = result.variant ? previous.variants.find((candidate) => candidate.id === result.variant!.id) ?? null : null;
      write(result, card, variant && { ...variant, updatedAt: at }, "review-undo", at, (_, note, answered) => note ? catalogRecordFor(answered, note, historyBeforeAnswer.get(result.event.id)) : null);
      return card;
    },
  };
}
