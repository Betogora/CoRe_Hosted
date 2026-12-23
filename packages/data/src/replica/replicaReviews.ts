import { rescheduleCard, resetCardStudy, restoreCardStudy, setCardLeech } from "#core/coreModel.ts";
import type { Card, CardVariant, ReviewEvent } from "#core/coreTypes.ts";
import { makeId } from "#core/ids.ts";
import { MANUAL_BURY_KIND, MANUAL_UNBURY_KIND } from "#core/siblingBurying.ts";
import { catalogReviewHistory, MANUAL_RESCHEDULE_KIND, withStudyEvents, type CatalogReviewHistory } from "#core/workspaceReplica.ts";
import { touchShell, type ReplicaWrite } from "./replicaCatalog.ts";
import { answerMutation, type StudyAnswer } from "./outboxMutations.ts";
import { stageMutations } from "./replicaOutbox.ts";
import { cardEntry, putCards, putEntries, putVariants, readCards, readEntries, readMeta } from "./replicaRows.ts";
import { answeredTodayCards, applyCatalogChanges, countReview, reviewEventsOfDecks, type CatalogChange } from "./replicaStudyOverview.ts";
import { readCurrentBodies } from "./replicaBodies.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";
import { getLearningDayRange } from "#core/learningDay.ts";
import type { WorkspaceRepository } from "../workspaceRepository.ts";

export const putReviewEvents = (session: SqlSession, events: readonly ReviewEvent[]) => session.run(
  "INSERT INTO review_events(id, deck_id, card_id, answered_at, body) VALUES(?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET deck_id = excluded.deck_id, body = excluded.body",
  events.map((event) => [event.id, event.deckId, event.cardId, event.answeredAt, JSON.stringify(event)]),
);

/**
 * `historyBeforeAnswer` holds the answer history of a card before each answer of this session, so taking the answer back
 * restores it.
 */
export async function writeStudyAnswer(write: ReplicaWrite, answer: StudyAnswer, historyBeforeAnswer: Map<string, CatalogReviewHistory>) {
  const { event, deckId, card, variant, takenBack, at } = answer;
  // A repeated call after a lost result finds the first one's event.
  const [recorded] = await write.all("SELECT 1 FROM review_events WHERE id = ?", [event.id]);
  if (recorded && !takenBack) return;
  const previous = (await readEntries(write, [card.id])).get(card.id) ?? null;
  // An answer owns only the study state: the session's copy can predate a write such as a variant refusal.
  const stored = (await readCards(write, [card.id])).get(card.id);
  // Of the variants it owns only the shown one's performance, which may have been edited or deleted meanwhile.
  const answeredVariant = stored?.variants.find((item) => item.id === variant?.id);
  const nextVariant = answeredVariant && { ...answeredVariant, performance: variant!.performance, updatedAt: variant!.updatedAt };
  const answered: Card = stored
    ? { ...stored, study: card.study, studyRevision: card.studyRevision, updatedAt: card.updatedAt, variants: stored.variants.map((item) => item === answeredVariant ? nextVariant! : item) }
    : card;

  let history: CatalogReviewHistory | undefined;
  if (takenBack) {
    await write.all("DELETE FROM review_events WHERE id = ?", [event.id]);
    history = historyBeforeAnswer.get(event.id);
  } else {
    historyBeforeAnswer.set(event.id, catalogReviewHistory(previous));
    history = withStudyEvents(previous, [event]);
  }
  // Without a row the card was deleted meanwhile, and writing it would leave it behind for good. A body another tab
  // evicted stays missing, so it loads again with all its variants.
  if (previous) {
    const entry = cardEntry(answered, history);
    if (stored) await putCards(write, [{ card: answered, entry }]);
    else await putEntries(write, [{ ...entry, variantRevision: previous.variantRevision }]);
    await applyCatalogChanges(write, [{ before: previous, after: entry }], at);
    write.changes.cardIds.add(card.id);
  }
  if (nextVariant) await putVariants(write, [nextVariant]);
  if (recorded || !takenBack) await countReview(write, event, deckId, takenBack ? -1 : 1);
  if (!takenBack) await putReviewEvents(write, [event]);
  await stageMutations(write, write.userId, [answerMutation(answer)], write.changes);
  await touchShell(write, at);
}

export type StudyChange =
  | { kind: "reschedule"; dueAt: ReadonlyMap<string, string> }
  | { kind: "reset" }
  /** `null` lifts the leech state; a date puts it back. */
  | { kind: "leech"; leechedAt: string | null }
  | { kind: "restore"; studies: ReadonlyMap<string, Card["study"]> }
  | { kind: "bury"; buried: boolean };

function changedStudy(card: Card, change: StudyChange, occurredAt: string): Card {
  if (change.kind === "reschedule") return rescheduleCard(card, change.dueAt.get(card.id)!, occurredAt);
  if (change.kind === "reset") return resetCardStudy(card, occurredAt);
  if (change.kind === "leech") return setCardLeech(card, change.leechedAt, occurredAt);
  if (change.kind === "restore") return restoreCardStudy(card, change.studies.get(card.id)!, occurredAt);
  return { ...card, studyRevision: card.studyRevision + 1, updatedAt: occurredAt };
}

const eventKind = (change: StudyChange) => (
  change.kind === "reschedule" ? MANUAL_RESCHEDULE_KIND
    : change.kind === "bury" ? (change.buried ? MANUAL_BURY_KIND : MANUAL_UNBURY_KIND)
      : `manual_${change.kind}`
);

/**
 * Manual study changes travel as idempotent manual review events, so they never conflict with reviews or card edits on
 * other devices; statistics and FSRS ignore them. All cards change or none.
 */
export async function changeStudies(write: ReplicaWrite, cardIds: readonly string[], change: StudyChange, occurredAt: string): Promise<Card[]> {
  const ids = [...new Set(cardIds.filter(Boolean))];
  if (!ids.length) return [];
  const stored = await readCards(write, ids);
  const cards = ids.map((id) => stored.get(id));
  if (cards.some((card) => !card)) throw new Error("Mindestens eine Karte wurde nicht gefunden.");
  const changes = (cards as Card[]).flatMap((previous) => {
    const card = changedStudy(previous, change, occurredAt);
    if (card === previous) return [];
    const schedule = ({ state, dueAt, intervalDays }: Card["study"]) => ({ card: { state, dueAt, intervalDays } });
    const event: ReviewEvent = {
      id: makeId(),
      userId: write.userId,
      deckId: card.deckId,
      cardId: card.id,
      variantId: null,
      rating: "manual",
      answeredAt: occurredAt,
      responseTimeMs: null,
      schedulerBefore: schedule(previous.study),
      schedulerAfter: schedule(card.study),
      flags: { kind: eventKind(change) },
      createdAt: occurredAt,
    };
    return [{ card, event }];
  });
  if (!changes.length) return cards as Card[];
  const entries = await readEntries(write, changes.map(({ card }) => card.id));
  // The new study state would build on one that another device's review has replaced since the cards were loaded.
  if (changes.some(({ card }) => (entries.get(card.id)?.studyRevision ?? 0) >= card.studyRevision)) throw new Error("Der Lernstand hat sich gerade auf einem anderen Gerät geändert. Versuche es noch einmal.");
  const written = changes.map(({ card, event }) => ({ card, before: entries.get(card.id) ?? null, entry: cardEntry(card, withStudyEvents(entries.get(card.id), [event])) }));
  await putCards(write, written);
  await putReviewEvents(write, changes.map(({ event }) => event));
  await applyCatalogChanges(write, written.map(({ before, entry }): CatalogChange => ({ before, after: entry })), occurredAt);
  await stageMutations(write, write.userId, changes.map(({ card, event }) => ({
    type: "review-atomic",
    table: "review_events",
    entityId: event.id,
    payload: { event, card: { id: card.id, study: card.study, updatedAt: card.updatedAt }, variant: null },
  })), write.changes);
  await touchShell(write, occurredAt);
  for (const { card } of changes) write.changes.cardIds.add(card.id);
  return changes.map(({ card }) => card);
}

type ReviewSessionOptions = NonNullable<Parameters<WorkspaceRepository["loadReviewSession"]>[1]>;

export async function loadReviewSession(session: SqlSession, deckIds: readonly string[], options: ReviewSessionOptions = {}): ReturnType<WorkspaceRepository["loadReviewSession"]> {
  const limit = Math.min(50, Math.max(1, Math.floor(options.limit ?? 50)));
  const range = getLearningDayRange(options.now ?? new Date(), { dayStartHour: options.dayStartHour, timeZone: options.timeZone });
  // A sync conflict keeps a card out of the session.
  const conflicts = idList(await readMeta<string[]>(session, "syncConflictCardIds") ?? []);
  const requestedIds = [...new Set(options.cardIds ?? [])];
  let candidates: Array<{ id: string; due: string }>;
  let hasMoreInDeck = false;
  if (requestedIds.length) {
    const rows = await session.all("SELECT id, due FROM cards WHERE id IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT value FROM json_each(?))", [idList(requestedIds), conflicts]);
    const dueById = new Map(rows.map(([id, due]) => [id as string, due as string]));
    candidates = requestedIds.flatMap((id) => dueById.has(id) ? [{ id, due: dueById.get(id)! }] : []);
  } else {
    candidates = [];
    for (const deckId of range ? deckIds : []) {
      const cursor = options.cursorByDeck?.[deckId] ?? { dueAt: "", id: "" };
      const rows = await session.all(`SELECT id, due FROM cards WHERE deck_id = ? AND reviewable = 1 AND due < ? AND (due, id) > (?, ?)
        AND id NOT IN (SELECT value FROM json_each(?)) ORDER BY due, id LIMIT ?`, [deckId, new Date(range!.end).toISOString(), cursor.dueAt, cursor.id, conflicts, limit + 1]);
      hasMoreInDeck ||= rows.length > limit;
      candidates.push(...rows.map(([id, due]) => ({ id: id as string, due: due as string })));
    }
    candidates.sort((left, right) => left.due < right.due ? -1 : left.due > right.due ? 1 : left.id < right.id ? -1 : 1);
  }
  const selected = candidates.slice(0, limit);
  const dueById = new Map(selected.map(({ id, due }) => [id, due]));
  const bodies = (await readCurrentBodies(session, selected.map(({ id }) => id))).filter((body) => body !== null);
  const cursorByDeck = { ...options.cursorByDeck };
  for (const { card } of bodies) cursorByDeck[card.deckId] = { dueAt: dueById.get(card.id)!, id: card.id };
  const reviewEvents = range ? await reviewEventsOfDecks(session, deckIds, range) : [];
  return {
    cards: bodies.map(({ card }) => ({ deckId: card.deckId, card })),
    notes: [...new Map(bodies.map(({ note }) => [note.id, note])).values()],
    reviewEvents,
    answeredToday: options.answeredSiblings && range ? await answeredTodayCards(session, reviewEvents, bodies.map(({ card }) => card.noteId), deckIds, range) : [],
    cursorByDeck,
    hasMore: candidates.length > bodies.length || hasMoreInDeck,
  };
}
