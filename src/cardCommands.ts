import { aiCardVariantAvoidTexts, asksVariantSource, createAiGeneratedVariantDraft, requestAiCardVariant } from "./aiCardVariant.ts";
import { AI_CARD_VARIANT_PROMPT_VERSIONS, AI_CARD_VARIANT_REJECTIONS, AiCardVariantContractError } from "./aiCardVariantContract.ts";
import type { SettingsSection } from "./appNavigation.ts";
import type { CardEditorServices, CreationScreenProps, DecksCardPage, DecksCardPageRequest } from "./appScreenProps.ts";
// Static: actions on the open card must also work offline, when a lazy chunk can no longer load.
import { prepareTextReplace, runCardBatch, type CardBatchAction, type CardBatchDependencies, type CardBatchRepository, type CardBatchResult } from "./cardBatchActions.ts";
import type { CardVariantBatchMode } from "./cardVariantBatch.ts";
import { addCardVariant, applyCardStudyStatePatch, createNote, deactivateVariant, deleteVariant, duplicateNote, editVariantText, isCardReviewBlocked, isEditedVariant, planNoteGraphContentChange, reactivateVariant, recordVariantOutcome, removeUnusedNoteMedia, replaceOutdatedVariants } from "./coreModel.ts";
import type { Card, CardStudyStatePatch, Note, NoteContent } from "./coreTypes.ts";
import { cardVariantSource, classifyCardEligibility, needsNextVariant } from "./coreVariantService.ts";
import { createWorkspaceDeck } from "./coreWorkspace.ts";
import { getGlobalSchedulerPreferences } from "./deckSettings.ts";
import { createGlobalDefaultDeckSettings } from "./globalLearningDefaults.ts";
import type { IndexedDbCoreRepository } from "./indexedDbCoreRepository.ts";
import type { createSupabaseBrowserClient } from "./supabaseClient.ts";
import type { AiCardHelpRequest } from "./aiCardHelpContract.ts";
import type { SummaryGenerationInput } from "./aiLearningSummary.ts";
import type { LearningContentAccount } from "./learningSummaries.ts";
import type { QuizGenerationInput } from "./quiz.ts";
import type { AccountSyncEngine } from "./syncEngine.ts";
import type { WorkspaceHydrationService } from "./workspaceHydrationService.ts";
import { catalogEntryFromCard, type NoteGraph } from "./workspaceReplica.ts";
import type { WorkspaceSnapshot, WorkspaceStore } from "./workspaceStore.ts";

export interface CardEditorVariantServices {
  editVariant: (cardId: string, variantId: string, text: { front: string; back: string }) => Promise<void>;
  replaceVariant: (cardId: string, variantId: string) => Promise<unknown>;
  updateVariant: (cardId: string, variantId: string, action: "reactivate" | "deactivate" | "delete") => Promise<void>;
  variantGeneration?: {
    subscribe(listen: () => void): () => void;
    status(cardId: string): "running" | "error" | null;
  };
}

export interface CardCommandsContext {
  store: WorkspaceStore;
  repository: IndexedDbCoreRepository;
  /** The service follows the media store, which arrives after the workspace opened. */
  hydration: () => WorkspaceHydrationService | null;
  cloud: ReturnType<typeof createSupabaseBrowserClient> | null;
  syncEngine: () => AccountSyncEngine | null;
  /** Applies the repository's shell state to the store; without `preserveCardPages` it empties the card pages. */
  refresh: (options?: { preserveCardPages?: boolean }) => unknown;
  /** The learning time, which follows the simulated clock. */
  now: () => string;
  /** Run id of the workspace start; a newer start drops the card pages still loading for an older one. */
  bootRun: { readonly current: number };
}

export type CardCommands = ReturnType<typeof createCardCommands>;

export function createCardCommands({ store, repository, hydration, cloud, syncEngine, refresh, now, bootRun }: CardCommandsContext) {
  const cardPageRequests = new Map<string, { controller: AbortController; listKey: string; view: string }>();
  let cardWriteChain: Promise<unknown> = Promise.resolve();
  const requestSync = () => syncEngine()?.requestSync();

  function setCardPages(update: (current: WorkspaceSnapshot["cardPages"]) => WorkspaceSnapshot["cardPages"]) {
    store.set((current) => ({ cardPages: update(current.cardPages) }));
  }

  /** Page requests started before a write would land later with the old preview; the request loop asks again. */
  function abortCardPageRequests() {
    for (const { controller } of cardPageRequests.values()) controller.abort();
    cardPageRequests.clear();
  }

  async function requestCardPage(request: DecksCardPageRequest) {
    const workspaceHydrationService = hydration();
    const runId = bootRun.current;
    const listKey = request.deckId;
    const view = JSON.stringify([request.query, request.sort.field, request.sort.direction, request.deckIds ?? null]);
    const sameView = (page: DecksCardPage | undefined): page is DecksCardPage => Boolean(page && !page.loadError
      && JSON.stringify([page.query, page.sort.field, page.sort.direction, page.deckIds ?? null]) === view);
    // A changed search, sort or scope cancels what the list still loads; pages of the same view load side by side.
    const requestKey = `${listKey}#${request.page}`;
    for (const [key, running] of cardPageRequests) {
      if (running.listKey === listKey && (running.view !== view || key === requestKey)) {
        running.controller.abort();
        cardPageRequests.delete(key);
      }
    }
    const controller = new AbortController();
    cardPageRequests.set(requestKey, { controller, listKey, view });
    // Identity, not a key: a repeated identical request replaces this one, whose (aborted) answer must be dropped.
    const isCurrent = () => bootRun.current === runId && cardPageRequests.get(requestKey)?.controller === controller;
    // Prev/next only changes the selected card: the loaded page stays and just the card (often prefetched) is read.
    const shown = store.get().cardPages[listKey];
    const onlySelectionChanged = Boolean(workspaceHydrationService && request.selectedCardId && sameView(shown) && shown.pages[request.page]);
    const scope = request.deckIds ?? request.deckId;
    let loaded: { items?: DecksCardPage["pages"][number]; page?: number; pageSize?: number; totalCount?: number; selected?: DecksCardPage["selected"]; limitedToLocalCatalog?: boolean };
    try {
      loaded = onlySelectionChanged
        ? { selected: await workspaceHydrationService!.querySelectedCard(scope, request.selectedCardId!) }
        : workspaceHydrationService
          ? await workspaceHydrationService.queryCardPage({ ...request, signal: controller.signal })
          : await repository.listCardPage(scope, request);
    } catch (error) {
      if (!isCurrent() || controller.signal.aborted) return false;
      cardPageRequests.delete(requestKey);
      setCardPages((current) => ({
        ...current,
        [listKey]: {
          ...(current[listKey] ?? { deckId: listKey, pages: {}, pageSize: request.pageSize, totalCount: 0, query: request.query, sort: request.sort, deckIds: request.deckIds }),
          requestedCardId: request.selectedCardId,
          loadError: error instanceof Error ? error.message : "Karten konnten nicht geladen werden.",
        },
      }));
      return true;
    }
    // The store update renders the page at once; a task of its own keeps that render apart from the search's last slice.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (!isCurrent()) return false;
    cardPageRequests.delete(requestKey);
    setCardPages((current) => {
      const previous = sameView(current[listKey]) ? current[listKey]! : null;
      const pages = { ...previous?.pages };
      if (loaded.items) pages[loaded.page ?? request.page] = loaded.items;
      // Only a request that names the open card changes it; scrolling loads pages without one.
      const selection = request.selectedCardId ? { selected: loaded.selected ?? null, requestedCardId: request.selectedCardId } : { selected: previous?.selected, requestedCardId: previous?.requestedCardId };
      return {
        ...current,
        [listKey]: {
          deckId: listKey,
          pages,
          pageSize: loaded.pageSize ?? previous?.pageSize ?? request.pageSize,
          totalCount: loaded.totalCount ?? previous?.totalCount ?? 0,
          query: request.query,
          sort: request.sort,
          deckIds: request.deckIds,
          ...selection,
          loadError: null,
          limitedToLocalCatalog: loaded.limitedToLocalCatalog ?? previous?.limitedToLocalCatalog,
        },
      };
    });
    return true;
  }

  /** Writes to the open card run one after another, so quick successive changes each build on the stored result of the previous one. */
  function inCardWriteChain<T>(write: () => Promise<T>) {
    const run = cardWriteChain.then(write);
    cardWriteChain = run.catch(() => undefined);
    return run;
  }

  function applyCardStudyState(cardId: string, patch: CardStudyStatePatch) {
    return inCardWriteChain(() => writeCardStudyState(cardId, patch));
  }

  async function writeCardStudyState(cardId: string, patch: CardStudyStatePatch) {
    const body = await repository.loadCardBody(cardId);
    if (!body) return null;
    const { note, card } = applyCardStudyStatePatch(body.note, body.card, patch);
    if (note === body.note && card === body.card) return { note, card };
    // A changed mark or tags also refresh the catalog rows of locally known siblings.
    const siblings = note !== body.note ? (await repository.loadNoteGraph(body.note.id))?.cards ?? [body.card] : [body.card];
    await repository.saveNoteGraphs([{
      previous: { note: body.note, cards: siblings },
      next: { note, cards: siblings.map((candidate) => candidate.id === card.id ? card : candidate) },
    }]);
    return { note, card };
  }

  async function setCardStudyState(_deckId: string, cardId: string, patch: CardStudyStatePatch) {
    const result = await applyCardStudyState(cardId, patch);
    if (!result) return null;
    return reloadNoteGraph(result.note.id);
  }

  /**
   * The two endings of every write: the store shows the replica, page requests from before the write stop (they would
   * land with the old state) and the sync hears of the change. `reloadLists` drops the card lists, which load again;
   * `reloadNoteGraph` keeps them and patches the rows of one content.
   */
  function reloadLists() {
    refresh();
    requestSync();
  }

  // Follows a local write: the replica already holds the new graph, while the cloud may not have it yet.
  async function reloadNoteGraph(noteId: string, refreshPages = false): Promise<NoteGraph | null> {
    const graph = await repository.loadNoteGraph(noteId);
    refresh({ preserveCardPages: true });
    abortCardPageRequests();
    const entries = new Map((graph?.cards ?? []).map((card) => [card.id, catalogEntryFromCard(card, graph!.note)]));
    setCardPages((current) => Object.fromEntries(Object.entries(current).map(([listKey, list]) => {
      if (!list) return [listKey, list];
      const shownItems = Object.values(list.pages).flat();
      // A list that lost or gained a card reloads, so a moved card leaves no row behind in its former deck.
      if (refreshPages && (graph?.cards.some((card) => card.deckId === listKey || list.deckIds?.includes(card.deckId)) || shownItems.some((item) => entries.has(item.id)))) return [listKey, undefined];
      const selected = list.selected && list.selected.note.id === noteId
        ? graph?.cards.some((card) => card.id === list.selected!.cardId) ? { ...graph, cardId: list.selected.cardId } : null
        : list.selected;
      const pages = Object.fromEntries(Object.entries(list.pages).map(([page, items]) => [page, items.map((item) => {
        const entry = entries.get(item.id);
        return entry ? { ...item, ...entry } : item;
      })]));
      return [listKey, { ...list, pages, selected }];
    })));
    requestSync();
    return graph;
  }

  async function saveDeckNote(graph: NoteGraph, content: NoteContent) {
    const change = planNoteGraphContentChange(graph, content, "delete");
    if (change.status !== "changed") return graph;
    await repository.saveNoteGraphs([{ previous: graph, next: change.next }]);
    return reloadNoteGraph(graph.note.id, change.cardsChanged);
  }

  async function duplicateDeckNote(graph: NoteGraph) {
    // The stored graph, not the shown one: after a move or its undo the copy lands in the card's current decks.
    const current = await repository.loadNoteGraph(graph.note.id) ?? graph;
    const copy = duplicateNote(current.note, current.cards);
    await repository.saveNoteGraphs([{ previous: null, next: copy }]);
    reloadLists();
    return copy;
  }

  async function applyManualStudyChanges(change: (repository: IndexedDbCoreRepository) => Promise<Card[]>) {
    const cards = await change(repository);
    refresh({ preserveCardPages: true });
    abortCardPageRequests();
    const byId = new Map(cards.map((card) => [card.id, card]));
    setCardPages((current) => Object.fromEntries(Object.entries(current).map(([deckId, page]) => [deckId, page?.selected && page.selected.cards.some((card) => byId.has(card.id)) ? {
      ...page,
      selected: { ...page.selected, cards: page.selected.cards.map((card) => byId.get(card.id) ?? card) },
    } : page])));
    requestSync();
    return cards;
  }

  async function runBatch(dependencies: Pick<CardBatchDependencies, "repository" | "openCards">, cardIds: string[], action: CardBatchAction, afterWrite: () => unknown): Promise<CardBatchResult> {
    const result = await runCardBatch({ ...dependencies, now }, cardIds, action);
    await afterWrite();
    return { ...result, undo: async () => {
      const undone = await result.undo();
      await afterWrite();
      return undone;
    } };
  }

  function runDeckCardBatch(cardIds: string[], action: CardBatchAction) {
    const workspaceHydrationService = hydration();
    if (!workspaceHydrationService) throw new Error("Die Kartenverwaltung ist noch nicht bereit.");
    return runBatch({ repository, openCards: workspaceHydrationService.openCardsForChange }, cardIds, action, reloadLists);
  }

  /**
   * An action on the open card keeps the lists in place, so its row stays under the cursor; a deletion reloads them.
   * The shown content stands in for a body or sibling that is not stored on this device (offline, evicted).
   */
  function runCardAction(shown: NoteGraph, cardId: string, action: CardBatchAction): Promise<CardBatchResult> {
    return inCardWriteChain(async () => {
      const openCards = async (cardIds: string[]) => (await repository.loadCardBodies(cardIds)).map((body, index) => {
        const card = body ? undefined : shown.cards.find((candidate) => candidate.id === cardIds[index]);
        return body ?? (card ? { card, note: shown.note } : null);
      });
      const batchRepository: CardBatchRepository = {
        loadNoteGraphs: async (noteIds) => (await repository.loadNoteGraphs(noteIds)).map((graph, index) => graph ?? (noteIds[index] === shown.note.id ? shown : null)),
        saveNoteGraphs: (changes) => repository.saveNoteGraphs(changes),
        buryCards: (...args) => repository.buryCards(...args),
        resetCards: (...args) => repository.resetCards(...args),
        setCardsLeech: (...args) => repository.setCardsLeech(...args),
        rescheduleCards: (...args) => repository.rescheduleCards(...args),
        restoreCardStudies: (...args) => repository.restoreCardStudies(...args),
      };
      const result = await runBatch({ repository: batchRepository, openCards }, [cardId], action, action.kind === "delete" ? reloadLists : () => reloadNoteGraph(shown.note.id, action.kind === "deck"));
      return { ...result, undo: () => inCardWriteChain(result.undo) };
    });
  }

  async function prepareDeckTextReplace(cardIds: string[]) {
    const workspaceHydrationService = hydration();
    if (!workspaceHydrationService) throw new Error("Die Kartenverwaltung ist noch nicht bereit.");
    return prepareTextReplace({ repository, openCards: workspaceHydrationService.openCardsForChange, now }, cardIds);
  }

  async function editDeckCardVariant(cardId: string, variantId: string, text: { front: string; back: string }) {
    const body = await repository.loadCardBody(cardId);
    const source = body ? cardVariantSource(body.note, body.card) : null;
    const saved = await repository.updateCard(cardId, (card) => editVariantText(card, variantId, text, undefined, source));
    if (!saved) throw new Error("Die Variante konnte nicht gespeichert werden.");
    await reloadNoteGraph(saved.note.id);
  }

  async function removeDeckNoteMedia(graph: NoteGraph, names: string[]) {
    const note = removeUnusedNoteMedia(graph.note, names);
    if (note === graph.note) return graph;
    await repository.saveNoteGraphs([{ previous: graph, next: { note, cards: graph.cards } }]);
    return reloadNoteGraph(graph.note.id);
  }

  const generating = new Map<string, Promise<unknown>>();
  const failed = new Set<string>();
  const variantListeners = new Set<() => void>();

  /**
   * One generation per card at a time; a request while another runs waits for it and then asks for itself. Only a
   * failure somebody asked for is shown at the card.
   */
  function trackVariant<Result>(cardId: string, run: () => Promise<Result>, showFailure = true): Promise<Result> {
    const previous = generating.get(cardId);
    const job = (previous ? previous.then(() => undefined, () => undefined) : Promise.resolve()).then(run);
    const tracked = job.then(() => failed.delete(cardId), () => { if (showFailure) failed.add(cardId); }).finally(() => {
      if (generating.get(cardId) === tracked) generating.delete(cardId);
      variantListeners.forEach((listen) => listen());
    });
    generating.set(cardId, tracked);
    failed.delete(cardId);
    variantListeners.forEach((listen) => listen());
    return job;
  }

  function generateDeckCardVariant(_deckId: string, cardId: string, mode: CardVariantBatchMode = "missing") {
    return trackVariant(cardId, () => generateVariant(cardId, mode));
  }

  /** Null when the card no longer needs one, e.g. because the generation it waited for has covered it. */
  function generateBatchCardVariant(cardId: string, mode: CardVariantBatchMode, isWanted: (body: { card: Card; note: Note }) => boolean) {
    return trackVariant(cardId, async () => {
      const body = await repository.loadCardBody(cardId);
      return body && !isWanted(body) ? null : generateVariant(cardId, mode);
    });
  }

  /** The replaced variant is deleted with the save of its successor, so a failed request leaves it as it was. */
  function replaceDeckCardVariant(cardId: string, variantId: string) {
    return trackVariant(cardId, () => generateVariant(cardId, "missing", null, variantId));
  }

  /**
   * Prepares the next variant for a session without ever asking twice: a running generation for the card answers for
   * it. Null when the card may not get one.
   */
  async function generateStudyVariant(card: Card, contentRevision: number) {
    if (!cloud || (typeof navigator !== "undefined" && navigator.onLine === false)) return null;
    const body = await repository.loadCardBody(card.id);
    // Checked after the last await, so two callers for one card never both start a request.
    const running = generating.get(card.id);
    if (running) {
      await running;
      const covered = await repository.loadCardBody(card.id);
      return covered && { card: covered.card, created: false };
    }
    const deck = store.get().state?.decks.find((candidate) => candidate.id === card.deckId);
    if (!body || !deck || body.card.deckId !== deck.id || body.note.contentRevision !== contentRevision
      || body.card.studyRevision > card.studyRevision || isCardReviewBlocked(body.card)) return null;
    if (!needsNextVariant(body.note, { ...body.card, study: card.study }, deck.deckSettings)) return { card: body.card, created: false };
    return { card: (await trackVariant(card.id, () => generateVariant(card.id, "missing", card), false)).card, created: true };
  }

  /**
   * Checks the card once more right before saving, since the answer may come late: the content, the deck's setting, the
   * chain stage, a refusal or a variant synced meanwhile can have changed. An automatic request that is no longer needed
   * saves nothing; a manual one fails.
   */
  function stillWanted(card: Card, note: Note, mode: CardVariantBatchMode, answered: Card | null, replacedId: string | null = null) {
    if (answered && isCardReviewBlocked(card)) return false;
    const settings = store.get().state?.decks.find((candidate) => candidate.id === card.deckId)?.deckSettings ?? {};
    // The answer that asked for the variant may not be stored yet.
    if (answered) return needsNextVariant(note, answered.studyRevision > card.studyRevision ? { ...card, study: answered.study } : card, settings);
    const kept = mode === "refresh" ? card.variants.filter(isEditedVariant) : card.variants.filter((variant) => variant.id !== replacedId);
    return classifyCardEligibility(note, { ...card, variants: kept }, settings).eligible;
  }

  /** `answered`: the session's card for an automatic request; null for a manual one. */
  async function generateVariant(cardId: string, mode: CardVariantBatchMode, answered: Card | null = null, replacedId: string | null = null) {
    const body = await repository.loadCardBody(cardId);
    const source = body ? cardVariantSource(body.note, body.card) : null;
    if (!source || !body) throw new AiCardVariantContractError("card_not_found", "Die Ausgangskarte ist nicht mehr verfügbar.");
    try {
      const generated = await requestAiCardVariant(source, cloud, { avoid: aiCardVariantAvoidTexts(body.card) });
      let unwanted = false;
      const saved = await repository.updateCard(cardId, (card, note) => {
        if (!stillWanted(card, note, mode, answered, replacedId)) {
          unwanted = true;
          return card;
        }
        const draft = createAiGeneratedVariantDraft(source, { card, note }, generated);
        const input = { ...draft, meta: { ...draft.meta, reason: "KI-Umformulierung" } };
        return recordVariantOutcome(mode === "refresh"
          ? addCardVariant(card.variants.filter((variant) => !variant.deletedAt && !isEditedVariant(variant)).reduce((next, variant) => deleteVariant(next, variant.id), card), input)
          : replaceOutdatedVariants(replacedId ? deleteVariant(card, replacedId) : card, input), "created", { promptVersion: AI_CARD_VARIANT_PROMPT_VERSIONS[source.kind], contentRevision: note.contentRevision });
      });
      if (!saved) throw new AiCardVariantContractError("save_failed", "Die Variante konnte nicht gespeichert werden.");
      if (unwanted && !answered) throw new AiCardVariantContractError("variant_not_needed", "Die Karte hat inzwischen genug Varianten oder ist nicht mehr dafür freigegeben.");
      if (!unwanted) await reloadNoteGraph(saved.note.id);
      return { ...generated, card: saved.card };
    } catch (error) {
      const outcome = error instanceof AiCardVariantContractError
        ? error.code === "not_rephrasable" ? "not_rephrasable" : AI_CARD_VARIANT_REJECTIONS.has(error.code) ? "rejected" : null
        : null;
      if (outcome) {
        // The model's answer is the error that counts; a refusal that cannot be stored is asked for again next time.
        await repository.updateCard(cardId, (card, note) => asksVariantSource(source, { note, card }) && (!answered || stillWanted(card, note, mode, answered))
          ? recordVariantOutcome(card, outcome, { promptVersion: AI_CARD_VARIANT_PROMPT_VERSIONS[source.kind], contentRevision: note.contentRevision })
          : card)
          .then((saved) => saved && reloadNoteGraph(saved.note.id))
          .catch(() => undefined);
      }
      throw error;
    }
  }

  async function updateDeckCardVariant(cardId: string, variantId: string, action: "reactivate" | "deactivate" | "delete") {
    const apply = { reactivate: reactivateVariant, deactivate: deactivateVariant, delete: deleteVariant }[action];
    const saved = await repository.updateCard(cardId, (card) => apply(card, variantId));
    if (!saved) throw new Error("Die Variante konnte nicht gespeichert werden.");
    await reloadNoteGraph(saved.note.id);
  }

  /** The deck of a creation: the given one, or a new deck of that name when no deck id is given. */
  function creationDeck(deckId: string | null, deckName: string) {
    const currentState = store.get().state;
    if (!currentState) return null;
    if (deckId) return currentState.decks.find((candidate) => candidate.id === deckId) ?? null;
    const created = createWorkspaceDeck(currentState.decks, {
      name: deckName,
      deckSettings: createGlobalDefaultDeckSettings(getGlobalSchedulerPreferences(currentState.profile)),
    });
    return created ? repository.saveDeckMetadata([created])[0] ?? null : null;
  }

  async function saveManualNote({ deckId, deckName, content, media }: Parameters<CreationScreenProps["onSaveManualNote"]>[0]) {
    const deck = creationDeck(deckId, deckName);
    if (!deck) return null;
    const graph = createNote({ content, deckId: deck.id, media });
    // A deck created just before a failed note save stays and must be visible, so a retry finds it.
    try {
      await repository.saveNoteGraphs([{ previous: null, next: graph }]);
    } finally {
      reloadLists();
    }
    return { deck, cardIds: graph.cards.map((card) => card.id) };
  }

  async function askCardHelp(request: AiCardHelpRequest, signal?: AbortSignal) {
    const { requestAiCardHelp } = await import("./aiCardHelp.ts");
    return requestAiCardHelp(request, cloud, { signal });
  }

  /** Online storage of the signed-in account's summaries and mind maps; without the cloud they stay in this browser. */
  function learningContentAccount(): LearningContentAccount | null {
    const userId = store.get().state?.profile.userId;
    return userId ? { userId, cloud } : null;
  }

  /** The decks load as the account they were asked for; a switched account ends the generation. */
  async function generateLearningSummary(input: SummaryGenerationInput, signal: AbortSignal) {
    const accountId = store.get().state?.profile.userId;
    const service = hydration();
    if (!accountId || !service || !cloud) throw new Error("Die Anmeldung und Kartenablage sind noch nicht bereit.");
    const switched = () => store.get().state?.profile.userId !== accountId;
    const { generateLearningSummary: generate } = await import("./aiLearningSummary.ts");
    const result = await generate(input, async (ids, options) => {
      const loaded = await service.prepareContentDecks(ids, options);
      if (switched()) throw new Error("Das Konto wurde gewechselt. Öffne die Zusammenfassungen erneut.");
      return loaded;
    }, store.get().state!.decks, cloud, signal);
    if (switched()) throw new Error("Das Konto wurde gewechselt. Öffne die Zusammenfassungen erneut.");
    return result;
  }

  /** Like the summary, a switched account ends the generation. */
  async function generateQuiz(input: QuizGenerationInput, signal: AbortSignal) {
    const accountId = store.get().state?.profile.userId;
    const service = hydration();
    const [{ generateQuizQuestions }, { readAiSource, requestAiSourceCards }] = await Promise.all([import("./quiz.ts"), import("./aiSourceCards.ts")]);
    const generated = await generateQuizQuestions(input, {
      listCardIds: (deckIds) => service ? service.listCardIds({ deckIds }) : repository.listCardIds(deckIds),
      openNotes: async (cardIds) => (service ? await service.openCards(cardIds) : await repository.loadCardBodies(cardIds)).flatMap((body) => body ? [body.note] : []),
      readFile: (file) => readAiSource({ sourceMode: "file", sourceText: "", file }),
      request: (request, requestSignal) => requestAiSourceCards(request, cloud, requestSignal),
    }, signal);
    if (store.get().state?.profile.userId !== accountId) throw new Error("Das Konto wurde gewechselt. Öffne das Quiz erneut.");
    return generated;
  }

  async function listDeckContents(deckId: string) {
    const service = hydration();
    const cardIds = service ? await service.listCardIds({ deckIds: [deckId] }) : await repository.listCardIds([deckId]);
    const bodies = service ? await service.openCards(cardIds) : await repository.loadCardBodies(cardIds);
    return [...new Map(bodies.flatMap((body) => body ? [[body.note.id, body.note] as const] : [])).values()];
  }

  /**
   * New contents and updated duplicates go into one write, so a failure leaves nothing behind (a deck created for it is
   * removed again).
   */
  async function importTextNotes({ deckId, deckName, creates, updates }: Parameters<CreationScreenProps["onImportTextNotes"]>[0]) {
    const service = hydration();
    const graphs = await Promise.all(updates.map((update) => service ? service.loadNoteGraph(update.noteId).catch(() => null) : repository.loadNoteGraph(update.noteId)));
    if (graphs.some((graph) => !graph)) throw new Error("Vorhandene Inhalte des Stapels konnten nicht geladen werden. Bitte mit Verbindung erneut versuchen.");
    const deck = creationDeck(deckId, deckName);
    if (!deck) return null;
    const changes = [
      ...creates.map((content) => ({ previous: null, next: createNote({ content, deckId: deck.id }) })),
      // An imported row nobody confirms card by card never takes a studied card with it.
      ...updates.flatMap((update, index) => {
        const change = planNoteGraphContentChange(graphs[index]!, update.content, "keepStudied");
        return change.status === "changed" ? [{ previous: graphs[index]!, next: change.next }] : [];
      }),
    ];
    try {
      await repository.saveNoteGraphs(changes);
    } catch (error) {
      if (!deckId) await repository.deleteDeckTree(deck.id).catch(() => undefined);
      throw error;
    } finally {
      reloadLists();
    }
    return { deck, cardCount: changes.reduce((total, change) => total + change.next.cards.filter((card) => !card.deletedAt).length, 0) };
  }

  /** The services stay stable as long as the account's flag names stay the same. */
  function createCardEditorServices(flagNames: string[], openSettings: (section: SettingsSection) => unknown): CardEditorServices {
    return {
      flagNames,
      runCardAction,
      // Manual events carry the learning time, so burying follows a simulated learning day as well.
      buryCards: (cardIds, buried) => applyManualStudyChanges((current) => current.buryCards(cardIds, buried, now())),
      variantGeneration: {
        subscribe(listen) {
          variantListeners.add(listen);
          return () => variantListeners.delete(listen);
        },
        status: (id) => generating.has(id) ? "running" : failed.has(id) ? "error" : null,
      },
      editVariant: editDeckCardVariant,
      replaceVariant: replaceDeckCardVariant,
      updateVariant: updateDeckCardVariant,
      removeNoteMedia: removeDeckNoteMedia,
      listReviewEvents: async (cardId) => repository.listCardReviewEvents(cardId),
      listTagDirectory: async () => {
        const local = () => repository.listTagDirectory();
        if (!cloud || (typeof navigator !== "undefined" && navigator.onLine === false)) return local();
        // Tag changes still waiting here reach the cloud first, so its directory already shows them.
        const pendingSync = syncEngine();
        if (pendingSync?.pendingCount()) await pendingSync.flush().catch(() => undefined);
        return (await import("./cloudRepository.ts")).listAccountTags(cloud).catch(local);
      },
      listNoteTypes: async () => repository.listNoteTypes(),
      prefetchCard: (cardId) => hydration()?.prefetchCardGraph(cardId),
      listExamsForDeck: async (deckId) => {
        const currentState = store.get().state;
        if (!currentState) return [];
        const { getExamDeckIds } = await import("./examPlanning.ts");
        return getGlobalSchedulerPreferences(currentState.profile).examPlanning.exams
          .filter((exam) => getExamDeckIds(currentState.decks, exam).has(deckId))
          .map((exam) => exam.name);
      },
      cloud: cloud ? {
        // Answers taken back here leave the history before the cloud has removed them.
        listCardReviewEvents: async (cardId, signal) => {
          const events = await (await import("./cloudRepository.ts")).listCardReviewEvents(cloud, cardId, signal);
          const takenBack = repository.outbox.takenBackReviewEventIds();
          return events.filter((event) => !takenBack.has(event.id));
        },
        listSimilarNotes: async (noteId, signal) => (await import("./cloudRepository.ts")).listSimilarNotes(cloud, noteId, signal),
      } : null,
      openFlagNames: () => openSettings("flaggen"),
      openSyncConflicts: () => openSettings("konflikte"),
    };
  }

  return {
    requestCardPage,
    abortCardPageRequests,
    applyCardStudyState,
    setCardStudyState,
    saveDeckNote,
    duplicateDeckNote,
    runDeckCardBatch,
    prepareDeckTextReplace,
    generateDeckCardVariant,
    replaceDeckCardVariant,
    generateStudyVariant,
    generateBatchCardVariant,
    updateDeckCardVariant,
    saveManualNote,
    askCardHelp,
    learningContentAccount,
    generateLearningSummary,
    generateQuiz,
    listDeckContents,
    importTextNotes,
    createCardEditorServices,
  };
}
