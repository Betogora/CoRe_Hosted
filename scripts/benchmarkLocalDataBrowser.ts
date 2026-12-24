import { REVIEW_PERSIST_MEASURE } from "#data/appPerformance.ts";
import { runCardBatch, type CardBatchAction } from "#data/cardBatchActions.ts";
import { createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import type { Card, Deck, Note } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import type { CloudCatalogPage } from "#data/cloudRepository.ts";
import { openReplicaRepository } from "#web/replicaConnection.ts";
import { answerVariant } from "#core/reviewService.ts";
import { catalogEntryFromCard } from "#core/workspaceReplica.ts";

const CREATED_AT = "2026-08-19T00:00:00.000Z";
const DECKS = 20;
/** Rows per table in one delta page, as `pull_account_catalog_delta` sends them at its limit of 5,000 changes. */
const PAGE_ROWS = 2_500;

function workspace(cardCount: number) {
  const notes: Note[] = [];
  const cardsByDeck = new Map<string, Card[]>();
  for (let index = 0; index < cardCount; index += 1) {
    const deckId = `deck-${index % DECKS}`;
    const created = createBasicNote(deckId, `Frage ${index} zur Hauptstadt von Land ${index % 197}`, `Antwort ${index}: Stadt ${index % 977}`, { createdAt: CREATED_AT });
    // Random ids, as in the app: they land all over the database's indexes, unlike numbered ones.
    const note: Note = { ...created.note, id: crypto.randomUUID(), content: { ...created.note.content, tags: [`thema-${index % 40}`, `kapitel-${index % 7}`] } };
    const reviewed = index % 3 !== 0;
    const cards = created.cards.map((card): Card => ({
      ...card,
      id: crypto.randomUUID(),
      noteId: note.id,
      study: reviewed
        ? { ...card.study, state: "review", reps: 3, dueAt: new Date(Date.parse(CREATED_AT) + (index % 60) * 86_400_000).toISOString() }
        : card.study,
    }));
    notes.push(note);
    if (!cardsByDeck.has(deckId)) cardsByDeck.set(deckId, []);
    cardsByDeck.get(deckId)!.push(...cards);
  }
  const decks: Deck[] = Array.from({ length: DECKS }, (_, index) => createCoreDeck({ id: `deck-${index}`, name: `Stapel ${index}`, source: "manual", cards: cardsByDeck.get(`deck-${index}`) ?? [] }));
  const state: WorkspaceState = {
    version: 6,
    profile: { userId: "bench", uiPreferences: {} } as unknown as WorkspaceState["profile"],
    decks,
    notes,
    updatedAt: CREATED_AT,
  };
  return state;
}

const elapsed = async (run: () => Promise<unknown>) => {
  const started = performance.now();
  await run();
  return performance.now() - started;
};

/** The local share of a first sync: every card and content of the account, page by page. */
async function measureCatalogPull(state: WorkspaceState) {
  const notes = new Map(state.notes.map((note) => [note.id, note]));
  const cards = state.decks.flatMap((deck) => deck.cards);
  const empty: WorkspaceState = { ...state, notes: [], decks: state.decks.map((deck) => ({ ...deck, cards: [] })) };
  const repository = await openReplicaRepository({ userId: `pull-${crypto.randomUUID()}`, initialState: empty });
  await repository.listOfflineDecks();
  return elapsed(async () => {
    for (let start = 0; start < cards.length; start += PAGE_ROWS) {
      const slice = cards.slice(start, start + PAGE_ROWS);
      const cursor = start + slice.length;
      const pages: CloudCatalogPage[] = [
        {
          table: "notes",
          cursor,
          entities: slice.map((card) => {
            const note = notes.get(card.noteId)!;
            const entry = catalogEntryFromCard(card, note);
            return {
              noteId: note.id, revision: note.revision, contentRevision: note.contentRevision, preview: entry.frontPreview, tagKeys: entry.tagKeys,
              contentKind: entry.contentKind!, marked: entry.marked, noteTypeId: null, editedAt: note.updatedAt,
              searchText: entry.normalizedSearchText, searchFields: entry.searchFields ?? [], deletedAt: null,
            };
          }),
        },
        {
          table: "cards",
          cursor,
          // Delta rows carry no field of their content (validateCatalogCardRows).
          entities: slice.map((card) => ({
            ...catalogEntryFromCard(card, null),
            frontPreview: "", normalizedSearchText: "", sortText: "", tagKeys: [], bodyRevision: 1, studyRevision: 1, deletedAt: null,
          })),
        },
      ];
      await repository.applyCloudCatalogPages(pages);
    }
  });
}

async function measureBatches(state: WorkspaceState, selectionSize: number) {
  const repository = await openReplicaRepository({ userId: `batch-${crypto.randomUUID()}`, initialState: state });
  await repository.listOfflineDecks();
  const selection = state.decks[0].cards.slice(0, selectionSize).map((card) => card.id);
  const dependencies = {
    repository,
    openCards: (ids: string[]) => repository.loadCardBodies(ids),
    now: () => new Date().toISOString(),
  };
  const actions: Array<[string, CardBatchAction]> = [
    ["Verschieben", { kind: "deck", deckId: "deck-1" }],
    ["Schlagwort", { kind: "tags", add: ["markiert-bench"], remove: [] }],
    ["Zurückstellen", { kind: "bury" }],
  ];
  const results: Record<string, number> = {};
  for (const [label, action] of actions) {
    results[label] = await elapsed(async () => {
      await runCardBatch(dependencies, selection, action);
      await repository.flush();
    });
  }
  return { repository, results };
}

async function measureReviews(repository: Awaited<ReturnType<typeof openReplicaRepository>>, state: WorkspaceState, count: number) {
  const deck = state.decks[2];
  const durations: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const result = answerVariant(deck, deck.cards[index].id, null, "good", { now: new Date().toISOString() });
    repository.recordReview(result);
    await repository.flush();
    // The app keeps only the latest answer's measure.
    durations.push(performance.getEntriesByName(REVIEW_PERSIST_MEASURE, "measure")[0].duration);
  }
  durations.sort((left, right) => left - right);
  return durations[Math.max(0, Math.ceil(durations.length * 0.95) - 1)];
}

Object.assign(globalThis, {
  async runLocalDataBenchmark({ cardCount, selectionSize, reviewCount }: { cardCount: number; selectionSize: number; reviewCount: number }) {
    const state = workspace(cardCount);
    const catalogPullMs = await measureCatalogPull(state);
    const { repository, results } = await measureBatches(state, selectionSize);
    const reviewPersistP95Ms = await measureReviews(repository, state, reviewCount);
    return { catalogPullMs, batchMs: results, reviewPersistP95Ms };
  },
});
