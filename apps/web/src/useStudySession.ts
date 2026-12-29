import React from "react";
import { applyCardStudyStatePatch } from "#core/coreModel.ts";
import type { Card, CardStudyStatePatch, Deck, NewReviewOrder, Note } from "#core/coreTypes.ts";
import { markLearningSettingsCustom } from "#core/deckSettings.ts";
import type { WorkspaceRepository } from "#data/workspaceRepository.ts";
import type { AnsweredTodayCard, ReviewAnswerResult } from "#core/reviewService.ts";
import type { StudyPreparation } from "#data/studyPreparation.ts";
import type { Workspace } from "#data/workspace.ts";
import { useStableCallback } from "./ui/useStableCallback.ts";
import type { StudyWindowCursor } from "#data/workspaceHydrationService.ts";

interface StudySessionContext {
  workspace: Workspace | null;
  repository: WorkspaceRepository | null;
  /** The learning time the shown counts were computed for. */
  now: string;
}

/** Its callbacks keep their identity, so the memoized study screen does not render for an unchanged session. */
export function useStudySession({ workspace, repository, now }: StudySessionContext) {
  const preparation = workspace?.studyPreparation;
  const [decks, setDecks] = React.useState<Deck[] | null>(null);
  const [notes, setNotes] = React.useState<Note[]>([]);
  const [answeredToday, setAnsweredToday] = React.useState<AnsweredTodayCard[]>([]);
  const [hasMoreCards, setHasMoreCards] = React.useState(false);
  const [bufferSize, setBufferSize] = React.useState(50);
  const [dueForecast, setDueForecast] = React.useState<ReadonlyMap<string, number> | null>(null);
  const cursorRef = React.useRef<Record<string, StudyWindowCursor>>({});
  /** Key of the session whose window is loaded, so a re-render does not prepare it again. */
  const preparedKeyRef = React.useRef("");
  /** The open session shows its end instead of a card. */
  const finishedRef = React.useRef(false);

  const adopt = React.useCallback((prepared: StudyPreparation, preparedKey: string | null) => {
    if (preparedKey !== null) preparedKeyRef.current = preparedKey;
    cursorRef.current = prepared.cursorByDeck;
    setHasMoreCards(prepared.hasMoreCards);
    setBufferSize(prepared.bufferSize);
    setDueForecast(prepared.dueForecast);
    setDecks(prepared.decks);
    setNotes(prepared.notes);
    setAnsweredToday(prepared.answeredToday);
  }, []);

  const reset = React.useCallback(() => {
    setDecks(null);
    setHasMoreCards(false);
    setBufferSize(50);
    setDueForecast(null);
    cursorRef.current = {};
    preparedKeyRef.current = "";
  }, []);

  const loadMore = React.useCallback(async (deckId: string) => {
    const prepared = await preparation?.prepareWindow(deckId, now, cursorRef.current) ?? null;
    if (!prepared) return { decks: [], notes: [], hasMoreCards: false, bufferSize };
    cursorRef.current = prepared.cursorByDeck;
    setHasMoreCards(prepared.hasMoreCards);
    setBufferSize(prepared.bufferSize);
    setNotes((current) => [...new Map([...current, ...prepared.notes].map((note) => [note.id, note])).values()]);
    setAnsweredToday((current) => [...new Map([...current, ...prepared.answeredToday].map((answered) => [answered.cardId, answered])).values()]);
    setDecks((current) => current?.map((currentDeck) => {
      const page = prepared.decks.find((candidate) => candidate.id === currentDeck.id);
      if (!page) return currentDeck;
      const cards = new Map(currentDeck.cards.map((card) => [card.id, card]));
      for (const card of page.cards) cards.set(card.id, card);
      const events = new Map(currentDeck.reviewEvents.map((event) => [event.id, event]));
      for (const event of page.reviewEvents) events.set(event.id, event);
      return { ...currentDeck, cards: [...cards.values()], reviewEvents: [...events.values()] };
    }) ?? current);
    return { decks: prepared.decks, notes: prepared.notes, hasMoreCards: prepared.hasMoreCards, bufferSize: prepared.bufferSize };
  }, [bufferSize, now, preparation]);

  const recordReview = useStableCallback((result: ReviewAnswerResult) => {
    if (!repository) return;
    preparation?.forgetExamPlanningData();
    repository.recordReview(result);
    workspace?.sync.requestSync();
  });

  const undoReview = useStableCallback((result: ReviewAnswerResult, previous: Card) => {
    if (!repository) return null;
    preparation?.forgetExamPlanningData();
    const restored = repository.undoReview(result, previous);
    workspace?.sync.requestSync();
    return restored;
  });

  const setCardStudyState = useStableCallback((deckId: string, cardId: string, patch: CardStudyStatePatch) => {
    const deck = decks?.find((candidate) => candidate.id === deckId);
    const card = deck?.cards.find((candidate) => candidate.id === cardId);
    const note = card ? notes.find((candidate) => candidate.id === card.noteId) : null;
    if (!deck || !card || !note) return null;
    const updatedAt = new Date().toISOString();
    const { note: nextNote, card: nextCard } = applyCardStudyStatePatch(note, card, patch, updatedAt);
    const updated = { ...deck, updatedAt, cards: deck.cards.map((candidate) => candidate.id === cardId ? nextCard : candidate) };
    setDecks((current) => current?.map((candidate) => candidate.id === deckId ? updated : candidate) ?? current);
    setNotes((current) => current.map((candidate) => candidate.id === note.id ? nextNote : candidate));
    void workspace?.cardCommands.applyCardStudyState(cardId, patch).then(() => {
      workspace.sync.refresh({ preserveCardPages: true });
      workspace.sync.requestSync();
    });
    return { deck: updated, note: nextNote };
  });

  const saveDeckSettings = (deck: Deck, patch: Partial<Deck["deckSettings"]>) => {
    const updated = { ...deck, updatedAt: new Date().toISOString(), deckSettings: { ...deck.deckSettings, ...patch } };
    setDecks((current) => current?.map((candidate) => candidate.id === deck.id ? updated : candidate) ?? current);
    // A planned session root exists only in the session.
    if (!deck.plannedOrder && repository && workspace) {
      repository.updateDeckSettings(deck.id, patch);
      workspace.sync.refresh({ preserveCardPages: true });
      workspace.sync.requestSync();
    }
    return updated;
  };

  const setDeckReviewOrder = useStableCallback((deckId: string, newReviewOrder: NewReviewOrder) => {
    const deck = decks?.find((candidate) => candidate.id === deckId);
    return deck ? saveDeckSettings(deck, {
      ...deck.deckSettings,
      ...markLearningSettingsCustom({ ...deck.deckSettings, newReviewOrder }),
      learningProfileSource: null,
    }) : null;
  });

  const setDeckAutoplaySounds = useStableCallback((deckId: string, autoplaySounds: boolean) => {
    const deck = decks?.find((candidate) => candidate.id === deckId);
    return deck ? saveDeckSettings(deck, { autoplaySounds }) : null;
  });

  return { decks, setDecks, notes, answeredToday, hasMoreCards, bufferSize, dueForecast, preparedKeyRef, finishedRef, adopt, reset, loadMore, recordReview, undoReview, setCardStudyState, setDeckReviewOrder, setDeckAutoplaySounds };
}
