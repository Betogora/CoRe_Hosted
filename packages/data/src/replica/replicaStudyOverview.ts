import { createDefaultDeckSettings } from "#core/coreModel.ts";
import type { ReviewEvent } from "#core/coreTypes.ts";
import { getLearningDayRange } from "#core/learningDay.ts";
import { countsTowardDailyLimits } from "#core/reviewEventKinds.ts";
import type { AnsweredTodayCard } from "#core/reviewService.ts";
import { createSiblingBurying, manuallyBuriedCardIds, type SiblingKind } from "#core/siblingBurying.ts";
import { getStudyHeatmapDayKey } from "#core/studyHeatmapModel.ts";
import { NO_DUE_DATE, type AccountStudyOverview, type CardCatalogEntry, type DeckStudySummary, type ReplicaStatus } from "#core/workspaceReplica.ts";
import type { WorkspaceDeckSummary } from "../workspaceRepository.ts";
import { dayContextKey, emptyDeckStudySummary, overviewOfDay, summarizeDecks, type AvailableCards, type DeckSummariesRequest, type DeckSummariesResult } from "./deckSummaries.ts";
import { jsonRows, putMeta, readEntries, readEntriesOfNotes, readMeta } from "./replicaRows.ts";
import { idList, type SqlSession } from "./sqlDatabase.ts";

/** Answers per learning day given on this device, for the context (time zone and day start) they were counted in. */
interface ReviewDayCounts {
  contextKey: string;
  timeZone?: string;
  dayStartHour: number;
  counts: Record<string, number>;
}

export interface CatalogChange { before: CardCatalogEntry | null; after: CardCatalogEntry | null }

const OVERVIEW_KEY = "accountStudyOverview";
const DAY_COUNTS_KEY = "reviewDayCounts";

export const putDeckStudySummaries = (session: SqlSession, summaries: readonly DeckStudySummary[]) => (
  session.run("INSERT INTO deck_study_summaries(deck_id, body) VALUES(?, ?) ON CONFLICT(deck_id) DO UPDATE SET body = excluded.body", summaries.map((summary) => [summary.deckId, JSON.stringify(summary)]))
);

function summaryContribution(card: CardCatalogEntry) {
  const learning = card.scheduleState === "learning" || card.scheduleState === "relearning";
  return {
    totalCount: 1,
    newCount: card.reviewable && card.scheduleState === "new" ? 1 : 0,
    learningCount: card.reviewable && learning ? 1 : 0,
    matureCount: card.reviewable && card.maturityBand === "mature" ? 1 : 0,
    suspendedCount: card.reviewable ? 0 : 1,
    activeVariantCount: card.activeVariantCount,
  };
}

function studyOverviewContext(overview: AccountStudyOverview) {
  const separator = overview.contextKey.lastIndexOf(":");
  const dayStartHour = Number(overview.contextKey.slice(separator + 1));
  if (separator < 1 || !Number.isInteger(dayStartHour) || dayStartHour < 0 || dayStartHour > 23) return null;
  return { timeZone: overview.contextKey.slice(0, separator), dayStartHour };
}

type OverviewCard = Pick<CardCatalogEntry, "deckId" | "deletedAt" | "reviewable" | "dueAt" | "scheduleState">;
type OverviewCounts = "dueByDeck" | "availableNewByDeck" | "availableLearningByDeck" | "forecastByDay";

/** Places cards in the overview at `referenceAt`; `null` when the overview belongs to another learning day. */
export function overviewScheduleBuckets(overview: AccountStudyOverview, referenceAt: string) {
  const context = studyOverviewContext(overview);
  if (!context || getStudyHeatmapDayKey(referenceAt, context.timeZone, context.dayStartHour) !== overview.dayKey) return null;
  const range = getLearningDayRange(referenceAt, context);
  if (!range) return null;
  return (card: OverviewCard | null): { counts: OverviewCounts; key: string } | null => {
    if (!card || card.deletedAt || !card.reviewable || !card.dueAt) return null;
    const dueAt = Date.parse(card.dueAt);
    if (!Number.isFinite(dueAt)) return null;
    if (dueAt < range.end) {
      const counts = card.scheduleState === "new" ? "availableNewByDeck"
        : card.scheduleState === "learning" || card.scheduleState === "relearning" ? "availableLearningByDeck" : "dueByDeck";
      return { counts, key: card.deckId };
    }
    if (dueAt >= range.end + 365 * 24 * 60 * 60 * 1000) return null;
    const dayKey = getStudyHeatmapDayKey(card.dueAt, context.timeZone, context.dayStartHour);
    return dayKey ? { counts: "forecastByDay", key: dayKey } : null;
  };
}

/** The overview with the counts of changed cards moved; null when it stays as it is. */
function shiftedStudyOverview(overview: AccountStudyOverview, changes: readonly CatalogChange[], referenceAt: string): AccountStudyOverview | null {
  const bucketOf = overviewScheduleBuckets(overview, referenceAt);
  if (!bucketOf) return null;
  let next: AccountStudyOverview | null = null;
  const adjust = (bucket: { counts: OverviewCounts; key: string } | null, delta: number) => {
    if (!bucket) return;
    const counts = next![bucket.counts];
    const count = Math.max(0, (counts[bucket.key] ?? 0) + delta);
    if (count === 0) delete counts[bucket.key];
    else counts[bucket.key] = count;
  };
  for (const { before, after } of changes) {
    const from = bucketOf(before);
    const to = bucketOf(after);
    if (from?.counts === to?.counts && from?.key === to?.key) continue;
    next ??= {
      ...overview,
      generatedAt: referenceAt,
      dueByDeck: { ...overview.dueByDeck },
      availableNewByDeck: { ...overview.availableNewByDeck },
      availableLearningByDeck: { ...overview.availableLearningByDeck },
      forecastByDay: { ...overview.forecastByDay },
    };
    adjust(from, -1);
    adjust(to, 1);
  }
  return next;
}

/** Deck summaries and the overview follow changed cards; each is read and written once, however many cards changed. */
export async function applyCatalogChanges(session: SqlSession, changes: readonly CatalogChange[], referenceAt = new Date().toISOString()) {
  if (!changes.length) return;
  const deltas = new Map<string, ReturnType<typeof summaryContribution>>();
  const add = (card: CardCatalogEntry | null, sign: 1 | -1) => {
    if (!card || card.deletedAt) return;
    const delta = deltas.get(card.deckId) ?? { totalCount: 0, newCount: 0, learningCount: 0, matureCount: 0, suspendedCount: 0, activeVariantCount: 0 };
    const contribution = summaryContribution(card);
    for (const key of Object.keys(delta) as Array<keyof typeof delta>) delta[key] += sign * contribution[key];
    deltas.set(card.deckId, delta);
  };
  for (const { before, after } of changes) {
    add(before, -1);
    add(after, 1);
  }
  const stored = new Map(jsonRows<DeckStudySummary>(await session.all("SELECT body FROM deck_study_summaries WHERE deck_id IN (SELECT value FROM json_each(?))", [idList(deltas.keys())])).map((summary) => [summary.deckId, summary]));
  await putDeckStudySummaries(session, [...deltas].map(([deckId, delta]) => {
    const summary = { ...stored.get(deckId) ?? emptyDeckStudySummary(deckId) };
    for (const key of Object.keys(delta) as Array<keyof typeof delta>) summary[key] = Math.max(0, summary[key] + delta[key]);
    return summary;
  }));
  const overview = await readMeta<AccountStudyOverview>(session, OVERVIEW_KEY);
  const shifted = overview && shiftedStudyOverview(overview, changes, referenceAt);
  if (shifted) await putMeta(session, { [OVERVIEW_KEY]: shifted });
}

const eventsBetween = (session: SqlSession, column: "deck_id" | "card_id", ids: Iterable<string>, range: { start: number; end: number }) => (
  session.all(`SELECT body FROM review_events WHERE ${column} IN (SELECT value FROM json_each(?)) AND answered_at >= ? AND answered_at < ? ORDER BY answered_at, id`,
    [idList(ids), new Date(range.start).toISOString(), new Date(range.end).toISOString()]).then((rows) => jsonRows<ReviewEvent>(rows))
);
export const reviewEventsOfDecks = (session: SqlSession, deckIds: Iterable<string>, range: { start: number; end: number }) => eventsBetween(session, "deck_id", deckIds, range);

/**
 * Counts an answer: into the answers of its day on this device, and the first answer of a card today, new or review,
 * once into the overview of today's learning day. Call it before the answer is stored; for a take-back (`delta` -1) after
 * its event is removed, which leaves the overview when another such answer remains today.
 */
export async function countReview(session: SqlSession, event: ReviewEvent, deckId: string, delta: 1 | -1) {
  const days = await readMeta<ReviewDayCounts>(session, DAY_COUNTS_KEY);
  const dayKey = days && getStudyHeatmapDayKey(event.answeredAt, days.timeZone, days.dayStartHour);
  if (days && dayKey) await putMeta(session, { [DAY_COUNTS_KEY]: { ...days, counts: { ...days.counts, [dayKey]: Math.max(0, (days.counts[dayKey] ?? 0) + delta) } } });

  const overview = await readMeta<AccountStudyOverview>(session, OVERVIEW_KEY);
  const context = overview && studyOverviewContext(overview);
  if (!context || getStudyHeatmapDayKey(event.answeredAt, context.timeZone, context.dayStartHour) !== overview.dayKey || !countsTowardDailyLimits(event)) return;
  const range = getLearningDayRange(event.answeredAt, context);
  const others = range ? await eventsBetween(session, "card_id", [event.cardId], range) : [];
  const wasNew = (candidate: ReviewEvent) => ((candidate.schedulerBefore as { card?: { state?: string } } | null)?.card?.state ?? "new") === "new";
  const isIntroduction = wasNew(event);
  if (others.some((other) => countsTowardDailyLimits(other) && wasNew(other) === isIntroduction)) return;
  const key = isIntroduction ? "introducedTodayByDeck" : "reviewedTodayByDeck";
  await putMeta(session, { [OVERVIEW_KEY]: { ...overview, [key]: { ...overview[key], [deckId]: Math.max(0, (overview[key][deckId] ?? 0) + delta) }, generatedAt: event.answeredAt } });
}

export const applyAccountStudyOverview = (session: SqlSession, overview: AccountStudyOverview) => putMeta(session, { [OVERVIEW_KEY]: overview });

/** The 365-day forecast arrives after the bootstrap and only completes the matching overview. */
export async function applyDueForecast(session: SqlSession, forecast: { contextKey: string; forecastByDay: Record<string, number> }) {
  const overview = await readMeta<AccountStudyOverview>(session, OVERVIEW_KEY);
  if (overview?.contextKey === forecast.contextKey) await putMeta(session, { [OVERVIEW_KEY]: { ...overview, forecastByDay: forecast.forecastByDay } });
}

/** Whether these decks hold new cards the cloud still waits for and lack none it knows, as right after an import. */
export async function isAheadOfCloud(session: SqlSession, deckIds: readonly string[]) {
  const [[ahead]] = await session.all(`WITH deck AS (SELECT value AS id FROM json_each(?))
    SELECT EXISTS (SELECT 1 FROM deck JOIN cards c ON c.deck_id = deck.id JOIN outbox o ON o.target = 'entity-mutation:cards:' || c.id
        WHERE coalesce(json_extract(o.body, '$.baseRevision'), 0) = 0)
      AND NOT EXISTS (SELECT 1 FROM deck JOIN deck_study_summaries s ON s.deck_id = deck.id
        WHERE json_extract(s.body, '$.totalCount') > (SELECT count(*) FROM cards c WHERE c.deck_id = s.deck_id))`, [idList(deckIds)]);
  return ahead === 1;
}

/** Null while no overview for this learning day exists. */
export async function loadDueForecast(session: SqlSession, request: DeckSummariesRequest = {}) {
  const overview = overviewOfDay(await readMeta<AccountStudyOverview>(session, OVERVIEW_KEY), request);
  return overview && new Map(Object.entries(overview.forecastByDay));
}

export async function buriedSiblingsByDeck(session: SqlSession, decks: readonly WorkspaceDeckSummary[], range: { start: number; end: number }, events: readonly ReviewEvent[]): Promise<Map<string, AvailableCards>> {
  const settingsByDeck = new Map(decks.map((deck) => [deck.id, createDefaultDeckSettings(deck.deckSettings)]));
  const result = new Map<string, AvailableCards>();
  const answeredIds = new Set(events.filter((event) => event.rating !== "manual").map((event) => event.cardId));
  const manuallyBuried = manuallyBuriedCardIds([...events]);
  if (answeredIds.size === 0 && manuallyBuried.size === 0) return result;
  const rows = await readEntries(session, [...answeredIds, ...manuallyBuried]);
  const burying = createSiblingBurying((deckId) => settingsByDeck.get(deckId));
  for (const id of answeredIds) {
    const row = rows.get(id);
    if (row) burying.answered(row.id, row.noteId, row.deckId);
  }
  // Siblings not answered today are not in an intraday learning step, so learning means interday learning here.
  const kinds: Record<string, [SiblingKind, keyof AvailableCards]> = {
    new: ["new", "newCards"],
    review: ["review", "dueCards"],
    learning: ["interday-learning", "learningCards"],
    relearning: ["interday-learning", "learningCards"],
  };
  const end = new Date(range.end).toISOString();
  const counted = new Set<string>();
  for (const row of [...[...manuallyBuried].flatMap((id) => rows.get(id) ?? []), ...await readEntriesOfNotes(session, burying.buryingNoteIds())]) {
    const kind = kinds[row.scheduleState];
    if (!kind || counted.has(row.id) || !row.reviewable || !((row.dueAt ?? NO_DUE_DATE) < end)) continue;
    if (!manuallyBuried.has(row.id) && !burying.buriedBySeen(row, kind[0])) continue;
    counted.add(row.id);
    const counts = result.get(row.deckId) ?? { newCards: 0, learningCards: 0, dueCards: 0 };
    counts[kind[1]] += 1;
    result.set(row.deckId, counts);
  }
  return result;
}

/** Cards answered today that can bury siblings of the loaded contents, also from decks outside the session. */
export async function answeredTodayCards(session: SqlSession, reviewEvents: readonly ReviewEvent[], loadedNoteIds: Iterable<string>, deckIds: readonly string[], range: { start: number; end: number }): Promise<AnsweredTodayCard[]> {
  const answered = await readEntries(session, reviewEvents.filter((event) => event.rating !== "manual").map((event) => event.cardId));
  const scope = new Set(deckIds);
  const outside = (await readEntriesOfNotes(session, loadedNoteIds)).filter((row) => !scope.has(row.deckId));
  const outsideAnswered = new Set((await eventsBetween(session, "card_id", outside.map((row) => row.id), range)).filter((event) => event.rating !== "manual").map((event) => event.cardId));
  return [...answered.values(), ...outside.filter((row) => outsideAnswered.has(row.id))].map((row) => ({ cardId: row.id, noteId: row.noteId, deckId: row.deckId }));
}

export async function listDeckSummaries(session: SqlSession, decks: readonly WorkspaceDeckSummary[], catalogCompleteness: ReplicaStatus["catalogCompleteness"], request: DeckSummariesRequest = {}): Promise<DeckSummariesResult> {
  const { now = new Date().toISOString(), dayStartHour = 0, timeZone } = request;
  const range = getLearningDayRange(now, { dayStartHour, timeZone });
  const complete = catalogCompleteness === "complete";
  const studySummaries = jsonRows<DeckStudySummary>(await session.all("SELECT body FROM deck_study_summaries"));
  const overview = await readMeta<AccountStudyOverview>(session, OVERVIEW_KEY);
  const days = await readMeta<ReviewDayCounts>(session, DAY_COUNTS_KEY);
  const base = { studySummaries, overview, reviewedByDay: days?.contextKey === dayContextKey(request) ? days.counts : {} };
  if (!complete) return summarizeDecks(decks, base, { ...request, now });
  if (!range) return summarizeDecks(decks, { ...base, catalog: { available: new Map(), buried: new Map(), events: [] } }, { ...request, now });

  const available = new Map<string, AvailableCards>();
  const rows = await session.all("SELECT c.deck_id, c.state, count(*) FROM decks d CROSS JOIN cards c ON c.deck_id = d.id AND c.reviewable = 1 AND c.due < ? GROUP BY c.deck_id, c.state", [new Date(range.end).toISOString()]);
  for (const [deckId, state, count] of rows) {
    const counts = available.get(deckId as string) ?? { dueCards: 0, newCards: 0, learningCards: 0 };
    counts[state === "new" ? "newCards" : state === "review" ? "dueCards" : "learningCards"] += count as number;
    available.set(deckId as string, counts);
  }
  const events = await reviewEventsOfDecks(session, decks.map((deck) => deck.id), range);
  return summarizeDecks(decks, { ...base, catalog: { available, buried: await buriedSiblingsByDeck(session, decks, range, events), events } }, { ...request, now });
}

export const countsReviewDaysIn = async (session: SqlSession, request: DeckSummariesRequest) => (
  (await readMeta<ReviewDayCounts>(session, DAY_COUNTS_KEY))?.contextKey === dayContextKey(request)
);

/** Answers are counted per day only in the context last shown; another one starts over. */
export const startReviewDayCounts = (session: SqlSession, request: DeckSummariesRequest) => putMeta(session, {
  [DAY_COUNTS_KEY]: { contextKey: dayContextKey(request), timeZone: request.timeZone, dayStartHour: request.dayStartHour ?? 0, counts: {} } satisfies ReviewDayCounts,
});
