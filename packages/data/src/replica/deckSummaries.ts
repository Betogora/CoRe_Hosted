import { createDefaultDeckSettings } from "#core/coreModel.ts";
import type { ReviewEvent } from "#core/coreTypes.ts";
import type { DeckLibrarySummary } from "#core/libraryModel.ts";
import { countsTowardDailyLimits } from "#core/reviewEventKinds.ts";
import { createStudyHeatmapModelFromCounts, getStudyHeatmapDayKey, type StudyHeatmapModel } from "#core/studyHeatmapModel.ts";
import type { AccountStudyOverview, DeckStudySummary } from "#core/workspaceReplica.ts";
import type { WorkspaceDeckSummary } from "../workspaceRepository.ts";

// Loads with the app: a new device counts from the account's overview while its database still loads.

export interface DeckSummariesRequest { now?: string; dayStartHour?: number; timeZone?: string }
export interface DeckSummariesResult { summaries: Map<string, DeckLibrarySummary>; studyHeatmap: StudyHeatmapModel }
export interface AvailableCards { newCards: number; learningCards: number; dueCards: number }

interface DeckSummarySources {
  studySummaries: readonly DeckStudySummary[];
  /** Counts by the server, whichever day they are for. */
  overview: AccountStudyOverview | null;
  /** Answers given on this device. */
  reviewedByDay: Record<string, number>;
  /** Today's cards, buried siblings and answers in the local catalog; missing until it is complete. */
  catalog?: { available: ReadonlyMap<string, AvailableCards>; buried: ReadonlyMap<string, AvailableCards>; events: readonly ReviewEvent[] };
}

export const emptyDeckStudySummary = (deckId: string): DeckStudySummary => (
  { deckId, totalCount: 0, newCount: 0, learningCount: 0, matureCount: 0, suspendedCount: 0, activeVariantCount: 0, updatedAt: null }
);

export const dayContextKey = ({ dayStartHour = 0, timeZone }: DeckSummariesRequest) => `${timeZone ?? "local"}:${dayStartHour}`;

/** Null when the overview belongs to another learning day or time zone. */
export const overviewOfDay = (overview: AccountStudyOverview | null, request: DeckSummariesRequest) => (
  overview?.contextKey === dayContextKey(request) && overview.dayKey === getStudyHeatmapDayKey(request.now ?? new Date().toISOString(), request.timeZone, request.dayStartHour ?? 0) ? overview : null
);

export function summarizeDecks(decks: readonly WorkspaceDeckSummary[], { studySummaries, overview: anyOverview, reviewedByDay, catalog }: DeckSummarySources, request: DeckSummariesRequest & { now: string }): DeckSummariesResult {
  const todayKey = getStudyHeatmapDayKey(request.now, request.timeZone, request.dayStartHour ?? 0) ?? request.now.slice(0, 10);
  const overview = overviewOfDay(anyOverview, request);
  const stored = new Map(studySummaries.map((summary) => [summary.deckId, summary]));
  const eventsByDeck = new Map<string, ReviewEvent[]>();
  if (!overview) for (const event of catalog?.events ?? []) eventsByDeck.set(event.deckId, [...eventsByDeck.get(event.deckId) ?? [], event]);

  const summaries = new Map<string, DeckLibrarySummary>();
  for (const deck of decks) {
    const summary = stored.get(deck.id) ?? emptyDeckStudySummary(deck.id);
    const introduced = new Set<string>();
    const reviewed = new Set<string>();
    for (const event of eventsByDeck.get(deck.id) ?? []) {
      if (!countsTowardDailyLimits(event)) continue;
      const before = (event.schedulerBefore as { card?: { state?: string; reps?: number } } | null)?.card;
      if (before?.state === "new" || Number(before?.reps ?? 0) === 0) introduced.add(event.cardId);
      else reviewed.add(event.cardId);
    }
    for (const id of introduced) reviewed.delete(id);
    const introducedCount = overview ? overview.introducedTodayByDeck[deck.id] ?? 0 : introduced.size;
    const reviewedCount = overview ? overview.reviewedTodayByDeck[deck.id] ?? 0 : reviewed.size;
    const { dueCards, newCards, learningCards } = catalog ? catalog.available.get(deck.id) ?? { dueCards: 0, newCards: 0, learningCards: 0 } : {
      dueCards: overview?.dueByDeck[deck.id] ?? 0,
      newCards: overview?.availableNewByDeck?.[deck.id] ?? 0,
      learningCards: overview?.availableLearningByDeck?.[deck.id] ?? 0,
    };
    // Counts from the server overview already leave out today's buried siblings.
    const buried = catalog?.buried.get(deck.id);
    const studyNewCards = Math.max(0, newCards - (buried?.newCards ?? 0));
    const studyLearningCards = Math.max(0, learningCards - (buried?.learningCards ?? 0));
    const studyDueCards = Math.max(0, dueCards - (buried?.dueCards ?? 0));
    const settings = createDefaultDeckSettings(deck.deckSettings);
    const newLimit = Math.max(0, settings.newCardsTodayOverride?.date === todayKey ? settings.newCardsTodayOverride.limit : settings.newCardsPerDay);
    const remainingNew = Math.max(0, newLimit - introducedCount);
    const remainingReviews = Math.max(0, settings.maximumReviewsPerDay - introducedCount - reviewedCount);
    const selectedNew = Math.min(studyNewCards, remainingNew, remainingReviews);
    const selectedDue = Math.min(studyDueCards + studyLearningCards, Math.max(0, remainingReviews - selectedNew));
    const completedTodayCount = introducedCount + reviewedCount;
    summaries.set(deck.id, {
      inventory: {
        totalCards: Math.max(0, summary.totalCount - summary.suspendedCount),
        dueCards,
        newCards: summary.newCount,
        inProgressCards: summary.learningCount,
        matureCards: summary.matureCount,
        activeVariants: summary.activeVariantCount,
      },
      dailyProgress: { completedTodayCount, newCount: selectedNew, inProgressCount: studyLearningCards, dueCount: Math.max(0, selectedDue - studyLearningCards), total: completedTodayCount + selectedNew + selectedDue },
      startableCount: selectedNew + selectedDue,
      additionalNewCount: Math.max(0, studyNewCards - selectedNew),
      effectiveNewLimit: newLimit,
      introducedTodayCount: introducedCount,
      dateKey: todayKey,
    });
  }
  return {
    summaries,
    studyHeatmap: createStudyHeatmapModelFromCounts({
      todayKey,
      countsByDay: new Map(Object.entries(reviewedByDay)),
      forecastCountsByDay: new Map(Object.entries(overview?.forecastByDay ?? {})),
    }),
  };
}
