import React from "react";
import { CheckCircle2, CircleAlert, Eye, FileText, SlidersHorizontal } from "lucide-react";
import { HIT_REVIEW_KIND } from "#core/reviewEventKinds.ts";
import { DEFAULT_EASY_DAYS, createEasyDaysDueCounts, shiftEasyDaysDueCounts } from "#core/easyDays.ts";
import { cancelFieldTiming, startFieldTiming } from "../fieldTimings.ts";
import { getLearningDayKey } from "#core/learningDay.ts";
import { createStudyVariantQueue } from "#data/studyVariants.ts";
import { missingVariantReason, variantNumber, variantPresentation } from "#core/coreVariantService.ts";
import { documentTitle } from "../menuModel.ts";
import { resolveReviewShortcut, reviewShortcutGroups } from "../reviewShortcuts.ts";
import { createReviewResponseTimer } from "#core/reviewTiming.ts";
import { formatSimulationDate, formatSimulationDuration } from "#core/simulationClock.ts";
import {
  advanceDailyReviewSession,
  answerVariant,
  classifyDailyReviewProgress,
  createDailyReviewQueue,
  createDailyReviewSessionIndex,
  createDailyReviewSessionState,
  getNextDailyReviewSessionItem,
  moveDailyReviewProgress,
  reconcileDailyReviewSessionState,
  removeDailyReviewSessionItem,
  type DailyReviewSessionState,
  type ShownReviewItem,
  type ReviewAnswerResult,
  updateDailyReviewSessionIndex,
} from "#core/reviewService.ts";
import { useNoteMediaPrefetch, useNoteMediaUrls } from "../ui/cardMedia.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { DailyReviewProgress } from "../ui/DailyReviewProgress.tsx";
import { PomodoroPill } from "../ui/PomodoroPill.tsx";
import { MOD_KEY, ShortcutsDialog } from "../ui/ShortcutsDialog.tsx";
import { NoteCardContent, noteCardKey, revealLabel, useNextNoteCard, useNoteCardPrefetch } from "../ui/NoteCardContent.tsx";
import { StudySettingsOverlay } from "../ui/StudySettingsOverlay.tsx";
import { ActionButton, CloseButton, CrossLinkButton, Disclosure, IconButton } from "../ui/actionUi.tsx";
import { ActionDialog, CoreTag } from "../ui/coreUi.tsx";
import { FlagDot } from "../ui/flagUi.tsx";
import { FeedbackButton } from "../ui/FeedbackButton.tsx";
import { CoreTooltip } from "../ui/tooltipUi.tsx";
import { formatLimitSummary, formatReviewIntervalLabel, ratingButtons } from "./screenConstants.ts";
import { StudyAiHelp } from "./StudyAiHelp.tsx";
import { StudyCardPlaceholder, StudyOpenCounts } from "./StudyLoadingScreen.tsx";
import { StudySidePanel } from "./StudySidePanel.tsx";
import { aiCardHelpCard } from "#data/aiCardHelp.ts";
import type { Card, CardStudyState, CardStudyStatePatch, Deck, GlobalSchedulerPreferences, Note, ReviewRating } from "#core/coreTypes.ts";
import type { AskCardHelp } from "./StudyAiHelp.tsx";
import type { AnsweredTodayCard, DailyReviewProgressSummary } from "#core/reviewService.ts";
import type { PomodoroTimer } from "../pomodoroTimer.ts";
import type { AccountMediaStore } from "../mediaStore.ts";
import type { CardEditorTab } from "../appNavigation.ts";
import { isOnline } from "#core/host.ts";
import { platform } from "../platform.ts";
import { NotificationsOffButton } from "./NotificationsOffButton.tsx";

export interface StudyModeProps extends Partial<Pick<GlobalSchedulerPreferences, "dayStartHour" | "learnAheadMinutes" | "leechThreshold" | "easyDays">> {
  shortcutsSuspended?: boolean;
  deck: Deck;
  decks: Deck[];
  notes: Note[];
  answeredToday?: readonly AnsweredTodayCard[];
  deckId: string;
  mediaStore: AccountMediaStore | null;
  getNow: () => string;
  learningDayKey?: string;
  /** Account-wide due counts per future day at session start; without them Easy Days only sees the session cards. */
  dueForecast?: ReadonlyMap<string, number> | null;
  timeZone?: string;
  simulationOffsetMinutes: number;
  pomodoroTimer: PomodoroTimer | null;
  onStartPomodoro: (minutes: number) => void;
  onPomodoroPauseChange: (paused: boolean) => void;
  onExit: () => void;
  onReturnToLearn: () => void;
  onEditCard: (deckId: string, cardId: string, tab?: CardEditorTab) => unknown;
  onEditDeck: (deckId: string) => unknown;
  flagNames: readonly string[];
  onSetCardStudyState: (deckId: string, cardId: string, patch: CardStudyStatePatch) => { deck: Deck; note: Note } | null;
  onSetDeckReviewOrder: (deckId: string, order: import("#core/coreTypes.ts").NewReviewOrder) => Deck | null;
  onSetDeckAutoplaySounds: (deckId: string, autoplaySounds: boolean) => Deck | null;
  onGenerateStudyVariant?: Parameters<typeof createStudyVariantQueue>[0];
  onReview: (result: ReviewAnswerResult) => unknown;
  onUndoReview: (result: ReviewAnswerResult, previous: Card) => Card | null;
  onAskCardHelp: AskCardHelp;
  /** Set while the session shows its end instead of a card. */
  finishedRef?: React.RefObject<boolean>;
  sessionPlan?: { progress: DailyReviewProgressSummary; initialCardCount: number };
  /** Absent where the session has no own deck, e.g. an exam unit; `reveal` opens the panel. */
  renderSidePanel?: (reveal: () => void, headingSlot: HTMLElement | null) => React.ReactNode;
  bufferSize?: number;
  hasMoreCards?: boolean;
  onLoadMoreCards?: () => Promise<{
    decks: Deck[];
    notes: Note[];
    hasMoreCards: boolean;
    bufferSize: number;
  }>;
}

function createEasyDaysContext(
  decks: Deck[],
  easyDays: typeof DEFAULT_EASY_DAYS,
  now: string | number | Date,
  dayStartHour: number,
  timeZone: string | undefined,
  account: { forecast: ReadonlyMap<string, number> | null; firstLoadedCards: Map<string, Card> },
) {
  const cards = decks.flatMap((candidate) => candidate.cards ?? []);
  for (const card of cards) if (!account.firstLoadedCards.has(card.id)) account.firstLoadedCards.set(card.id, card);
  const options = { dayStartHour, timeZone };
  return {
    easyDays,
    dueCountsByDay: account.forecast
      ? shiftEasyDaysDueCounts(account.forecast, account.firstLoadedCards.values(), cards, now, options)
      : createEasyDaysDueCounts(cards, now, options),
    dayStartHour,
    timeZone,
  };
}

/** The horizontal padding `presentationFrame` gives the card text. */
const NOTE_INSET = "mx-auto w-full max-w-[50rem] px-[clamp(1rem,3vw,2rem)]";

// Cards rendered and media loaded ahead: enough to answer quickly without holding many images.
const PREFETCH_CARD_COUNT = 3;

const STUDY_SHORTCUTS = reviewShortcutGroups(MOD_KEY, ratingButtons.map((button) => button.label));

export function StudyMode({ shortcutsSuspended = false, deck, decks, notes, answeredToday, deckId, mediaStore, getNow, learningDayKey, dayStartHour = 0, learnAheadMinutes = 20, leechThreshold, easyDays = DEFAULT_EASY_DAYS, dueForecast = null, timeZone, simulationOffsetMinutes, pomodoroTimer, onStartPomodoro, onPomodoroPauseChange, onExit, onReturnToLearn, onEditCard, onEditDeck, flagNames, onSetCardStudyState, onSetDeckReviewOrder, onSetDeckAutoplaySounds, onGenerateStudyVariant, onReview, onUndoReview, onAskCardHelp, finishedRef, sessionPlan, renderSidePanel, bufferSize = 50, hasMoreCards = false, onLoadMoreCards }: StudyModeProps) {
  const [sessionDecks, setSessionDecks] = React.useState(decks);
  const [sessionNotes, setSessionNotes] = React.useState(() => new Map(notes.map((note) => [note.id, note])));
  /** Counts settings saved during the session, so the queue is planned again for any deck of the tree. */
  const [settingsRevision, setSettingsRevision] = React.useState(0);
  const sessionIndexRef = React.useRef<ReturnType<typeof createDailyReviewSessionIndex> | null>(null);
  sessionIndexRef.current ??= createDailyReviewSessionIndex(decks);
  const easyDaysAccountRef = React.useRef({ forecast: dueForecast, firstLoadedCards: new Map<string, Card>() });
  if (easyDaysAccountRef.current.forecast !== dueForecast) easyDaysAccountRef.current = { forecast: dueForecast, firstLoadedCards: new Map() };
  const queuePlanRef = React.useRef<{
    key: string;
    easyDaysContext: ReturnType<typeof createEasyDaysContext>;
    queue: ReturnType<typeof createDailyReviewQueue>;
  } | null>(null);
  const [reviewSession, setReviewSession] = React.useState<DailyReviewSessionState | null>(null);
  const [showAnswer, setShowAnswer] = React.useState(false);
  const [showOriginal, setShowOriginal] = React.useState(false);
  const [showSettings, setShowSettings] = React.useState(false);
  const [showAiHelp, setShowAiHelp] = React.useState(false);
  const [showShortcuts, setShowShortcuts] = React.useState(false);
  const [confirmSuspend, setConfirmSuspend] = React.useState(false);
  React.useEffect(() => { document.title = documentTitle("lernen", deck.name); }, [deck.name]);
  React.useEffect(() => {
    platform.setLearning(true);
    return () => platform.setLearning(false);
  }, []);
  const [showSidePanel, setShowSidePanel] = React.useState(false);
  const [sideWidth, setSideWidth] = React.useState(0);
  const sidePanelId = React.useId();
  const revealSidePanel = React.useCallback(() => setShowSidePanel(true), []);
  const closeSidePanel = React.useCallback(() => setShowSidePanel(false), []);
  const [moreCardsAvailable, setMoreCardsAvailable] = React.useState(hasMoreCards);
  const [activeBufferSize, setActiveBufferSize] = React.useState(Math.max(1, bufferSize));
  const [loadingMoreCards, setLoadingMoreCards] = React.useState(false);
  const [loadMoreError, setLoadMoreError] = React.useState("");
  /** Loading stopped because the device is offline; it resumes by itself when the connection returns. */
  const [pausedOffline, setPausedOffline] = React.useState(false);
  const cardContentRef = React.useRef<HTMLDivElement>(null);
  const completionHeadingRef = React.useRef<HTMLHeadingElement>(null);
  const effectiveLearningDayKey = learningDayKey || getLearningDayKey(getNow(), { dayStartHour, timeZone }) || "";
  const previousLearningDayKeyRef = React.useRef(effectiveLearningDayKey);
  const showToast = useToast();
  const responseTimer = React.useMemo(() => createReviewResponseTimer(), []);
  const rootDeck = sessionDecks.find((candidate) => candidate.id === deckId) ?? deck ?? sessionDecks[0] ?? null;
  const queuePlanKey = JSON.stringify([
    rootDeck?.id ?? null,
    settingsRevision,
    effectiveLearningDayKey,
    dayStartHour,
    learnAheadMinutes,
    timeZone ?? null,
    easyDays,
    // Sounds do not change the queue.
    rootDeck ? { ...rootDeck.deckSettings, autoplaySounds: undefined } : null,
    sessionDecks.map((candidate) => `${candidate.id}:${candidate.updatedAt}:${candidate.cards.length}:${candidate.reviewEvents.length}:${candidate.cards.at(-1)?.id ?? ""}`),
  ]);
  if (
    !queuePlanRef.current
    || queuePlanRef.current.key !== queuePlanKey
  ) {
    const planNow = getNow();
    const easyDaysContext = createEasyDaysContext(sessionDecks, easyDays, planNow, dayStartHour, timeZone, easyDaysAccountRef.current);
    queuePlanRef.current = {
      key: queuePlanKey,
      easyDaysContext,
      queue: createDailyReviewQueue(sessionDecks, {
        deckId: rootDeck?.id,
        now: planNow,
        dayStartHour,
        learnAheadMinutes,
        timeZone,
        easyDaysContext,
        answeredToday,
      }),
    };
  }
  const { queue, easyDaysContext } = queuePlanRef.current;
  const [sessionDailyProgress, setSessionDailyProgress] = React.useState(() => sessionPlan?.progress ?? queue.dailyProgress);
  /** Answers and suspensions that can be taken back, newest last, each with the session as it was before it. */
  const undoStackRef = React.useRef<Array<{ key: string; session: DailyReviewSessionState; progress: typeof sessionDailyProgress }
    & ({ review: { result: ReviewAnswerResult; previous: Card } } | { suspended: { deckId: string; cardId: string } })>>([]);
  // The undo toast outlives the session; leaving ends what it may take back.
  React.useEffect(() => () => { undoStackRef.current = []; }, []);
  const effectiveReviewSession = reviewSession ?? createDailyReviewSessionState(queue.items);
  // The card on screen until it is answered or leaves the session; loaded cards must not replace it mid-card.
  const shownKeyRef = React.useRef<string | null>(null);
  const shownRef = React.useRef<ShownReviewItem | null>(null);
  const current = React.useMemo(
    () => getNextDailyReviewSessionItem(sessionDecks, effectiveReviewSession, { deckId: rootDeck?.id, now: getNow(), dayStartHour, learnAheadMinutes, timeZone, easyDaysContext, sessionIndex: sessionIndexRef.current!, shownKey: shownKeyRef.current, shown: shownRef.current }),
    [dayStartHour, easyDaysContext, effectiveLearningDayKey, getNow, learnAheadMinutes, sessionDecks, effectiveReviewSession, rootDeck?.id, timeZone],
  );
  shownKeyRef.current = current?.sessionInfo.key ?? null;
  shownRef.current = current ? { key: current.sessionInfo.key, variantId: current.variantId, variants: current.card.variants } : null;
  React.useEffect(() => {
    if (!finishedRef) return undefined;
    finishedRef.current = !current;
    return () => { finishedRef.current = false; };
  }, [!current, finishedRef]);
  const variants = React.useMemo(() => onGenerateStudyVariant ? createStudyVariantQueue(onGenerateStudyVariant) : null, [deckId, onGenerateStudyVariant]);
  React.useEffect(() => () => variants?.stop(), [variants]);
  const currentDeck = sessionDecks.find((candidate) => candidate.id === current?.deckId) ?? rootDeck;
  const completedInitialCount = effectiveReviewSession.completedInitialKeys.length;
  const repeatCount = effectiveReviewSession.repeatCount;
  const answeredCount = completedInitialCount + repeatCount;
  const sessionCanFinish = !moreCardsAvailable && !loadingMoreCards && !loadMoreError;
  const hasWaitingLearningCards = !current && sessionCanFinish && sessionDailyProgress.inProgressCount > 0;
  const limitReachedAtStart = !current && sessionCanFinish && answeredCount === 0 && queue.total === 0 && queue.limitSummary.reached;
  const limitSummaryText = formatLimitSummary(queue.limitSummary.hiddenDueCount, queue.limitSummary.hiddenNewCount);
  const currentNote = current ? sessionNotes.get(current.noteId) ?? null : null;
  const presented = React.useMemo(
    () => current && currentNote && current.variant ? variantPresentation(currentNote, current.card, current.variant) : current && currentNote ? { note: currentNote, card: current.card } : null,
    [current, currentNote],
  );
  const helpCard = React.useMemo(() => presented ? aiCardHelpCard(presented.note, presented.card) : null, [presented]);
  const isCurrentVariant = Boolean(current?.variant);
  // For feedback reports only: a learner is not told why a card came without a variant.
  const variantState = !current || !currentNote ? undefined
    : current.variant ? "variant" : missingVariantReason(currentNote, current.card, currentDeck?.deckSettings, getNow()) ?? variants?.stateOf(current.card.id);
  const { urls: studyMediaUrls, missing: studyMissingMedia } = useNoteMediaUrls(currentNote, mediaStore);
  const upcomingCards = React.useMemo(() => {
    const items: Array<{ note: Note; card: Card }> = [];
    for (const key of effectiveReviewSession.remainingInitialKeys) {
      if (items.length === PREFETCH_CARD_COUNT) break;
      const entry = key === current?.sessionInfo.key ? undefined : sessionIndexRef.current!.entriesByKey.get(key);
      const note = entry ? sessionNotes.get(entry.card.noteId) : undefined;
      if (entry && note) items.push({ note, card: entry.card });
    }
    return items;
  }, [current?.sessionInfo.key, effectiveReviewSession.remainingInitialKeys, sessionDecks, sessionNotes]);
  useNoteCardPrefetch(upcomingCards);
  useNoteMediaPrefetch(upcomingCards.map(({ note }) => note), mediaStore);
  // Usually the card after this one: when it comes next, rating only reveals its loaded frame.
  const nextCard = useNextNoteCard(upcomingCards[0] ?? null);
  const { urls: nextMediaUrls } = useNoteMediaUrls(nextCard?.note, mediaStore);
  const presentedKey = presented ? noteCardKey(presented.note, presented.card) : null;
  const nextKey = nextCard ? noteCardKey(nextCard.note, nextCard.card) : null;

  React.useEffect(() => {
    undoStackRef.current = [];
    setSessionDecks(decks);
    setSessionNotes(new Map(notes.map((note) => [note.id, note])));
    sessionIndexRef.current = createDailyReviewSessionIndex(decks);
    setReviewSession(null);
    setSessionDailyProgress(sessionPlan?.progress ?? queue.dailyProgress);
    setMoreCardsAvailable(hasMoreCards);
    setActiveBufferSize(Math.max(1, bufferSize));
    setLoadingMoreCards(false);
    setLoadMoreError("");
    setPausedOffline(false);
    setShowAnswer(false);
    setShowOriginal(false);
    setShowSettings(false);
  }, [deckId, decks.length]);

  React.useEffect(() => {
    const settingsById = new Map(decks.map((candidate) => [candidate.id, candidate.deckSettings]));
    if (sessionDecks.every((candidate) => (settingsById.get(candidate.id) ?? candidate.deckSettings) === candidate.deckSettings)) return;
    const next = sessionDecks.map((candidate) => ({ ...candidate, deckSettings: settingsById.get(candidate.id) ?? candidate.deckSettings }));
    sessionIndexRef.current = createDailyReviewSessionIndex(next);
    setSessionDecks(next);
    setSettingsRevision((revision) => revision + 1);
  }, [decks]);

  React.useEffect(() => {
    variants?.prepare(sessionIndexRef.current!, effectiveReviewSession.remainingInitialKeys, shownKeyRef.current, sessionNotes, getNow(), dayStartHour, timeZone);
  }, [variants, current?.sessionInfo.key, effectiveReviewSession.remainingInitialKeys, sessionDecks, sessionNotes, getNow, dayStartHour, timeZone]);

  React.useEffect(() => {
    setMoreCardsAvailable(hasMoreCards);
    setActiveBufferSize(Math.max(1, bufferSize));
  }, [bufferSize, hasMoreCards]);

  React.useEffect(() => {
    const buried = new Set(queue.buriedKeys);
    const newlyBuried = (reviewSession?.remainingInitialKeys ?? []).filter((key) => buried.has(key));
    if (newlyBuried.length > 0) {
      setSessionDailyProgress((progress) => newlyBuried.reduce((next, key) => {
        const study = sessionIndexRef.current?.entriesByKey.get(key)?.card.study;
        return study ? moveDailyReviewProgress(next, classifyDailyReviewProgress(study, false, getNow(), { dayStartHour, timeZone }), null) : next;
      }, progress));
    }
    // A replanned queue (e.g. after saved deck settings) keeps the card on screen until it is answered.
    setReviewSession((currentSession) => currentSession
      ? reconcileDailyReviewSessionState(currentSession, queue.items, { preserveInitialKey: shownKeyRef.current ?? undefined })
      : createDailyReviewSessionState(queue.items));
  }, [queue.items]);

  const preloadThreshold = Math.max(1, Math.floor(activeBufferSize / 2));
  React.useEffect(() => {
    if (!onLoadMoreCards || !moreCardsAvailable || loadingMoreCards || loadMoreError || effectiveReviewSession.remainingInitialKeys.length > preloadThreshold) return;
    setLoadingMoreCards(true);
    void onLoadMoreCards().then((result) => {
      setMoreCardsAvailable(result.hasMoreCards);
      setActiveBufferSize(Math.max(1, result.bufferSize));
      if (result.notes.length) setSessionNotes((currentNotes) => new Map([...currentNotes, ...result.notes.map((note) => [note.id, note] as const)]));
      if (!result.decks.length) return;
      setSessionDecks((currentDecks) => {
        const pages = new Map(result.decks.map((candidate) => [candidate.id, candidate]));
        const merged = currentDecks.map((currentDeck) => {
          const page = pages.get(currentDeck.id);
          if (!page) return currentDeck;
          const cards = new Map(currentDeck.cards.map((card) => [card.id, card]));
          for (const card of page.cards) cards.set(card.id, card);
          const events = new Map(currentDeck.reviewEvents.map((event) => [event.id, event]));
          for (const event of page.reviewEvents) events.set(event.id, event);
          return { ...currentDeck, cards: [...cards.values()], reviewEvents: [...events.values()] };
        });
        sessionIndexRef.current = createDailyReviewSessionIndex(merged);
        return merged;
      });
    }).catch(() => {
      setPausedOffline(!isOnline());
      setLoadMoreError("Versuche es erneut. Dein Fortschritt in dieser Sitzung bleibt erhalten.");
    }).finally(() => {
      setLoadingMoreCards(false);
    });
  }, [effectiveReviewSession.remainingInitialKeys.length, loadMoreError, loadingMoreCards, moreCardsAvailable, onLoadMoreCards, preloadThreshold]);

  React.useEffect(() => {
    if (!pausedOffline) return undefined;
    const resume = () => {
      setPausedOffline(false);
      setLoadMoreError("");
    };
    window.addEventListener("online", resume);
    // The connection may have returned before this listener existed.
    if (navigator.onLine) resume();
    return () => window.removeEventListener("online", resume);
  }, [pausedOffline]);

  React.useEffect(() => {
    if (previousLearningDayKeyRef.current === effectiveLearningDayKey) return;
    previousLearningDayKeyRef.current = effectiveLearningDayKey;
    undoStackRef.current = [];
    // Its queue ignores due dates, so rebuilding it would ask answered cards again.
    if (rootDeck?.hitSession) return;
    setSessionDailyProgress(sessionPlan?.progress ?? queue.dailyProgress);
    setReviewSession(createDailyReviewSessionState([
      current ? { deckId: current.deckId, cardId: current.cardId } : null,
      ...queue.items,
    ]));
  }, [current, effectiveLearningDayKey, queue.items, rootDeck]);

  React.useEffect(() => {
    if (current) responseTimer.start();
    else responseTimer.reset();
    return () => responseTimer.reset();
  }, [answeredCount, current?.cardId, current?.variantId, responseTimer]);

  function replaceSessionDeck(updatedDeck: Deck, nextDecks = sessionDecks) {
    return nextDecks.map((candidate) => (candidate.id === updatedDeck.id ? updatedDeck : candidate));
  }

  function finishOrNext(updatedDeck: Deck, updatedCard: Card, rating: ReviewRating, previousStudy: CardStudyState, nextStudy: CardStudyState, reviewedKey: string) {
    const existingDeck = sessionDecks.find((candidate) => candidate.id === updatedDeck.id);
    const mergedDeck = existingDeck ? {
      ...existingDeck,
      updatedAt: updatedDeck.updatedAt,
      cards: existingDeck.cards.map((card) => card.id === updatedCard.id ? updatedCard : card),
      reviewEvents: [
        ...updatedDeck.reviewEvents,
        ...existingDeck.reviewEvents.filter((event) => !updatedDeck.reviewEvents.some((candidate) => candidate.id === event.id)),
      ],
    } : updatedDeck;
    updateDailyReviewSessionIndex(sessionIndexRef.current!, mergedDeck, updatedCard);
    setSessionDecks((currentDecks) => replaceSessionDeck(mergedDeck, currentDecks));
    setSessionDailyProgress((progress) => moveDailyReviewProgress(
      progress,
      classifyDailyReviewProgress(previousStudy, false, getNow(), { dayStartHour, timeZone }),
      classifyDailyReviewProgress(nextStudy, true, getNow(), { dayStartHour, timeZone }),
    ));
    shownKeyRef.current = null;
    setReviewSession((session) => session && reviewedKey
      ? advanceDailyReviewSession(session, { key: reviewedKey, rating, nextReviewState: rootDeck?.hitSession?.onlyVariants ? { state: "review" } : nextStudy })
      : session);
    setShowAnswer(false);
    setShowOriginal(false);
  }

  // Both timings end when a loaded card frame of the session is shown (`CardPresentationSurface`); leaving drops them.
  React.useEffect(() => () => cancelFieldTiming("card-frame"), []);

  function revealAnswer() {
    if (showAnswer) return;
    startFieldTiming("core:answer_shown");
    setShowAnswer(true);
  }

  function grade(rating: ReviewRating) {
    if (!current || !currentDeck) return;
    startFieldTiming("core:rating_to_next_card");
    const responseTimeMs = responseTimer.stop();
    const result = answerVariant({
      ...currentDeck,
      cards: [current.card],
      reviewEvents: [],
    }, current.cardId, current.variant?.id ?? null, rating, {
      now: getNow(),
      dayStartHour,
      timeZone,
      easyDaysContext,
      leechThreshold,
      responseTimeMs,
      flags: rootDeck?.hitSession && !rootDeck.hitSession.onlyVariants ? { kind: HIT_REVIEW_KIND } : undefined,
    });
    onReview(result);
    variants?.answered(result.deck, result.updatedCard);
    const reviewedKey = current.sessionInfo?.key ?? `${current.deckId}:${current.cardId}`;
    undoStackRef.current.push({ review: { result, previous: current.card }, key: reviewedKey, session: effectiveReviewSession, progress: sessionDailyProgress });
    if (result.leechTriggered) {
      const { deckId: leechDeckId, cardId: leechCardId } = current;
      showToast(`Lernbremse erreicht: ${result.updatedCard.study.lapses}-mal vergessen.`, {
        tone: "info",
        action: { label: "Bearbeiten", onAction: () => onEditCard(leechDeckId, leechCardId) },
      });
    }
    finishOrNext(result.deck, result.updatedCard, rating, current.card.study, result.updatedCard.study, reviewedKey);
  }

  function undoLastStep(announce = true) {
    const last = undoStackRef.current.pop();
    if (!last) return;
    if ("review" in last) {
      const { result, previous } = last.review;
      const restored = onUndoReview(result, previous);
      if (!restored) return;
      const sessionDeck = sessionDecks.find((candidate) => candidate.id === result.deck.id);
      if (sessionDeck) {
        const restoredDeck = {
          ...sessionDeck,
          cards: sessionDeck.cards.map((card) => card.id === restored.id ? restored : card),
          reviewEvents: sessionDeck.reviewEvents.filter((event) => event.id !== result.event.id),
        };
        updateDailyReviewSessionIndex(sessionIndexRef.current!, restoredDeck, restored);
        setSessionDecks((currentDecks) => replaceSessionDeck(restoredDeck, currentDecks));
      }
    } else if (!applyStudyState(last.suspended.deckId, last.suspended.cardId, { suspended: false })) return;
    setReviewSession(last.session);
    setSessionDailyProgress(last.progress);
    shownKeyRef.current = last.key;
    shownRef.current = null;
    setShowAnswer(false);
    setShowOriginal(false);
    if (announce) showToast("review" in last ? "Bewertung zurückgenommen." : "Aussetzen zurückgenommen.");
  }

  function applyStudyState(deckId: string, cardId: string, patch: CardStudyStatePatch) {
    const updated = onSetCardStudyState(deckId, cardId, patch);
    if (!updated) return false;
    const { deck: updatedDeck, note: updatedNote } = updated;
    setSessionNotes((currentNotes) => new Map(currentNotes).set(updatedNote.id, updatedNote));
    const updatedCard = updatedDeck.cards.find((card) => card.id === cardId);
    if (updatedCard) updateDailyReviewSessionIndex(sessionIndexRef.current!, updatedDeck, updatedCard);
    setSessionDecks((currentDecks) => replaceSessionDeck(updatedDeck, currentDecks));
    return true;
  }

  function updateCurrentStudyState(patch: CardStudyStatePatch) {
    if (!current) return;
    if (!applyStudyState(current.deckId, current.cardId, patch)) return;
    const currentKey = current.sessionInfo?.key ?? `${current.deckId}:${current.cardId}`;
    // Taking back an earlier answer of this card would write the card as it was then, so the undo stops before it.
    const steps = undoStackRef.current;
    undoStackRef.current = steps.slice(steps.map((step) => step.key).lastIndexOf(currentKey) + 1);
    if (patch.suspended !== true) return;
    const step = { key: currentKey, session: effectiveReviewSession, progress: sessionDailyProgress, suspended: { deckId: current.deckId, cardId: current.cardId } };
    undoStackRef.current.push(step);
    setSessionDailyProgress((progress) => moveDailyReviewProgress(
      progress,
      classifyDailyReviewProgress(current.card.study, Boolean(current.sessionInfo?.isRepeat), getNow(), { dayStartHour, timeZone }),
      null,
    ));
    setShowSettings(false);
    shownKeyRef.current = null;
    setReviewSession((session) => removeDailyReviewSessionItem(session ?? effectiveReviewSession, currentKey));
    setShowAnswer(false);
    setShowOriginal(false);
    showToast("Karte ausgesetzt.", {
      undo: () => undoStackRef.current.at(-1) === step
        ? undoLastStep()
        : showToast("Das lässt sich nicht mehr rückgängig machen.", { tone: "info" }),
    });
  }

  function updateReviewOrder(newReviewOrder: Deck["deckSettings"]["newReviewOrder"]) {
    if (!rootDeck || rootDeck.deckSettings.newReviewOrder === newReviewOrder) return;
    undoStackRef.current = [];
    const updatedRootDeck = onSetDeckReviewOrder(rootDeck.id, newReviewOrder);
    if (!updatedRootDeck) return;
    const nextDecks = replaceSessionDeck(updatedRootDeck);
    const nextEasyDaysContext = createEasyDaysContext(nextDecks, easyDays, getNow(), dayStartHour, timeZone, easyDaysAccountRef.current);
    const nextQueue = createDailyReviewQueue(nextDecks, {
      deckId: updatedRootDeck.id,
      now: getNow(),
      dayStartHour,
      learnAheadMinutes,
      timeZone,
      easyDaysContext: nextEasyDaysContext,
      answeredToday,
    });
    const currentKey = current?.sessionInfo?.key ?? (current ? `${current.deckId}:${current.cardId}` : undefined);

    setSessionDecks(nextDecks);
    setReviewSession((session) => reconcileDailyReviewSessionState(
      session ?? effectiveReviewSession,
      nextQueue.items,
      { preserveInitialKey: currentKey },
    ));
  }

  function updateAutoplaySounds(autoplaySounds: boolean) {
    const updated = rootDeck ? onSetDeckAutoplaySounds(rootDeck.id, autoplaySounds) : null;
    // Only the settings: the saved deck may hold its cards as they were at the start.
    if (updated) setSessionDecks((currentDecks) => currentDecks.map((candidate) => candidate.id === updated.id ? { ...candidate, deckSettings: updated.deckSettings } : candidate));
  }

  React.useEffect(() => {
    if (showAnswer) cardContentRef.current?.focus();
  }, [showAnswer]);

  // While a card is shown, loading further cards in the background must not take the focus away.
  const focusTarget = current
    ? `card:${current.cardId}:${current.variantId ?? ""}:${answeredCount}`
    : `completion:${answeredCount}:${hasWaitingLearningCards}:${limitReachedAtStart}:${Boolean(loadMoreError)}:${loadingMoreCards}:${moreCardsAvailable}`;
  React.useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      if (current) cardContentRef.current?.focus({ preventScroll: true });
      else if (answeredCount > 0 || hasWaitingLearningCards || limitReachedAtStart || loadMoreError || loadingMoreCards || moreCardsAvailable) completionHeadingRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusTarget]);

  React.useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (showSettings || showAiHelp || shortcutsSuspended) return;
      // Keys in the summary panel and its dialogs belong to the summary.
      if (event.target instanceof Element && event.target.closest("[data-study-side-panel], [role='dialog'], [role='alertdialog']")) return;
      const action = resolveReviewShortcut(event, { hasCurrent: Boolean(current), showAnswer });
      if (!action) return;

      event.preventDefault();
      if (action.type === "flag" && current) {
        updateCurrentStudyState({ flag: current.card.ankiFlag === action.flag ? 0 : action.flag! });
      } else if (action.type === "shortcuts") {
        setShowShortcuts(true);
      } else if (action.type === "exit") {
        onExit();
      } else if (action.type === "reveal") {
        revealAnswer();
      } else if (action.type === "rate") {
        if (action.rating) grade(action.rating as ReviewRating);
      } else if (action.type === "undo") {
        undoLastStep();
      } else if (action.type === "edit" && current?.deckId && current.cardId) {
        onEditCard(current.deckId, current.cardId);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [current, showAnswer, showSettings, showAiHelp, shortcutsSuspended, sessionDecks, reviewSession]);

  return (
    // A clicked control that keeps the focus would keep Space and Enter for itself; a keyboard-activated one (`detail` 0)
    // keeps it. Portalled dialogs are outside `main` in the DOM and keep theirs.
    <><main
      onClick={(event) => { if (event.detail > 0 && document.activeElement?.matches("button, summary") && event.currentTarget.contains(document.activeElement)) cardContentRef.current?.focus({ preventScroll: true }); }}
      className={`core-study-mode flex min-h-screen flex-col bg-core-canvas p-4 text-core-text sm:p-8 ${current ? (showAnswer ? "pb-40 sm:pb-40" : "pb-28 sm:pb-28") : ""}`}
      data-study-side={renderSidePanel ? (sideWidth ? "open" : "closed") : undefined}
      style={{ "--core-study-side-width": `${sideWidth}px` } as React.CSSProperties}
    >
      <div className="mx-auto flex w-full max-w-7xl flex-1 flex-col">
        <header className="core-study-header" data-testid="study-header">
          <div className="core-study-header-bar">
            <CloseButton onClick={onExit} label="Lernmodus verlassen" />
            <div className="core-study-title">
              <CoreTooltip label={rootDeck?.name ?? ""}>
                <p className="core-study-deck min-w-0 truncate core-heading-3 text-core-text">{rootDeck?.name}</p>
              </CoreTooltip>
              <span className="core-study-count-group flex shrink-0 items-center gap-2">
                <StudyOpenCounts progress={sessionDailyProgress} />
                {current?.card.ankiFlag ? <FlagDot flag={current.card.ankiFlag} names={flagNames} /> : null}
              </span>
            </div>
            <div className="core-study-header-actions">
              <PomodoroPill timer={pomodoroTimer} onPauseChange={onPomodoroPauseChange} />
              {pomodoroTimer && platform.outside ? <NotificationsOffButton outside={platform.outside} /> : null}
              {renderSidePanel ? <CoreTooltip label="Zusammenfassung" side="bottom"><IconButton type="button" variant="ghost" className="core-study-side-toggle" onClick={() => setShowSidePanel((value) => !value)} label="Zusammenfassung" icon={FileText} aria-pressed={showSidePanel} aria-controls={sidePanelId} /></CoreTooltip> : null}
              <FeedbackButton className="max-sm:hidden" />
              <CoreTooltip label="Lerneinstellungen" side="bottom"><IconButton type="button" variant="ghost" onClick={() => setShowSettings((value) => !value)} label="Lerneinstellungen" icon={SlidersHorizontal} aria-haspopup="dialog" aria-expanded={showSettings} aria-controls="study-settings-overlay" /></CoreTooltip>
            </div>
          </div>
          <DailyReviewProgress progress={sessionDailyProgress} tooltipSide="bottom" />
          {simulationOffsetMinutes > 0 ? (
            <p className="core-status-warning text-center font-semibold" role="status">
              Simulation aktiv: {formatSimulationDate(getNow())}, +{formatSimulationDuration(simulationOffsetMinutes)}
            </p>
          ) : null}
          {studyMissingMedia.length > 0 ? <p className="core-status-warning text-center core-body" role="status">{studyMissingMedia[0].status}{studyMissingMedia.length > 1 ? ` (${studyMissingMedia.length} Medien)` : ""}</p> : null}
        </header>

        <StudySettingsOverlay
          open={showSettings}
          canEditCard={Boolean(current?.deckId && current.cardId)}
          marked={currentNote?.marked === true}
          suspended={current?.card.status === "suspended"}
          flag={current?.card.ankiFlag ?? 0}
          flagNames={flagNames}
          reviewOrder={rootDeck?.deckSettings.newReviewOrder ?? "reviews-first"}
          pomodoroTimer={pomodoroTimer}
          returnFocusRef={cardContentRef}
          onOpenChange={setShowSettings}
          onEditCard={() => {
            if (current?.deckId && current.cardId) onEditCard(current.deckId, current.cardId);
          }}
          onEditDeck={() => {
            if (rootDeck) onEditDeck(rootDeck.id);
          }}
          onMarkedChange={(marked) => updateCurrentStudyState({ marked })}
          onSuspendedChange={(suspended) => {
            if (!suspended) return updateCurrentStudyState({ suspended });
            setShowSettings(false);
            setConfirmSuspend(true);
          }}
          onFlagChange={(flag) => updateCurrentStudyState({ flag })}
          onReviewOrderChange={updateReviewOrder}
          autoplaySounds={rootDeck?.deckSettings.autoplaySounds === true}
          onAutoplaySoundsChange={updateAutoplaySounds}
          onStartPomodoro={onStartPomodoro}
        />

        <section className="grid flex-1 place-items-center py-8">
          <div className="core-study-card flex w-full flex-col justify-center py-6 sm:py-10">
            {current ? (
              <>
                <div className="w-full">
                  {current.sessionInfo?.isRepeat || (showAnswer && current.variant) ? (
                    <div className={`flex flex-wrap gap-2 ${NOTE_INSET}`}>
                      {showAnswer && current.variant ? <CoreTag tone="info" data-testid="review-variant-badge">{`Variante ${variantNumber(current.card, current.variant.id)}`}</CoreTag> : null}
                      {current.sessionInfo?.isRepeat ? <CoreTag tone="info" role="status">{current.sessionInfo.isEarlyRepeat ? "Vorgezogene Wiederholung" : "Wiederholung"}</CoreTag> : null}
                    </div>
                  ) : null}
                  <div ref={cardContentRef} tabIndex={-1} role="group" aria-label={showAnswer ? "Antwort" : "Frage"} className="min-w-0 scroll-mb-28 scroll-mt-40 outline-none" data-testid="study-card-content" data-variant-state={variantState}>
                    {presented ? (
                      <NoteCardContent key={presentedKey} note={presented.note} card={presented.card} mediaUrls={studyMediaUrls} revealed={showAnswer} onReveal={revealAnswer} autoplaySounds={rootDeck?.deckSettings.autoplaySounds === true} />
                    ) : (
                      <StudyCardPlaceholder />
                    )}
                    {nextCard && nextKey !== presentedKey ? <NoteCardContent key={nextKey} note={nextCard.note} card={nextCard.card} mediaUrls={nextMediaUrls} revealed={false} onReveal={revealAnswer} concealed /> : null}
                  </div>
                  {showAnswer ? (
                    isCurrentVariant && currentNote ? (
                      <div className={`mt-1 grid items-start rounded-panel pt-3 ${NOTE_INSET} ${showOriginal ? "bg-core-surface" : ""}`} data-testid="review-answer-tools">
                        <Disclosure summary="Original" className="[grid-area:1/1]" open={showOriginal} onToggle={(event) => setShowOriginal(event.currentTarget.open)}>
                          {showOriginal ? (
                            <section aria-label="Originalkarte" className="mx-[calc(-1*clamp(1rem,3vw,2rem))]" data-testid="base-card-reference">
                              <NoteCardContent note={currentNote} card={current.card} mediaUrls={studyMediaUrls} revealed onReveal={() => undefined} />
                            </section>
                          ) : null}
                        </Disclosure>
                        <CrossLinkButton className="mt-[calc((1.75rem-var(--core-button-height))/2)] justify-self-end [grid-area:1/1]" onSelect={() => onEditCard(current.deckId, current.cardId, "variants")}>Varianten verwalten</CrossLinkButton>
                      </div>
                    ) : null
                  ) : null}
                </div>
              </>
            ) : loadMoreError && pausedOffline ? (
              <div className="text-center" role="status">
                <CircleAlert size={28} className="mx-auto text-core-warning" aria-hidden="true" />
                <h1 ref={completionHeadingRef} tabIndex={-1} className="mt-3 core-heading-2 text-core-text outline-none">Du bist offline</h1>
                <p className="mt-2 core-body text-core-secondary">Deine Bewertungen sind gespeichert. Sobald du wieder online bist, lädt CoRe die nächsten Karten und macht automatisch weiter.</p>
                <p className="mt-2 core-body text-core-secondary">Tipp: Mit „Offline verfügbar machen“ kannst du Stapel auch ohne Internet lernen.</p>
              </div>
            ) : loadMoreError ? (
              <div className="text-center">
                <CircleAlert size={28} className="mx-auto text-core-warning" aria-hidden="true" />
                <h1 ref={completionHeadingRef} tabIndex={-1} className="mt-3 core-heading-2 text-core-text outline-none">Weitere Karten konnten nicht geladen werden</h1>
                <p className="mt-2 core-body text-core-secondary">{loadMoreError}</p>
                <button type="button" onClick={() => setLoadMoreError("")} className="mt-6 core-action-primary">
                  Erneut versuchen
                </button>
              </div>
            ) : loadingMoreCards || moreCardsAvailable ? (
              <div className="text-center" role="status">
                <h1 ref={completionHeadingRef} tabIndex={-1} className="core-heading-2 text-core-text outline-none">Weitere Karten werden geladen</h1>
              </div>
            ) : limitReachedAtStart ? (
              <div className="text-center">
                <CircleAlert size={28} className="mx-auto text-core-warning" aria-hidden="true" />
                <h1 ref={completionHeadingRef} tabIndex={-1} className="mt-3 core-heading-2 text-core-text outline-none">Tageslimit erreicht</h1>
                <p className="mt-2 core-body text-core-secondary">{limitSummaryText}</p>
                <button type="button" onClick={onReturnToLearn} className="mt-6 core-action-primary">
                  Zurück
                </button>
              </div>
            ) : hasWaitingLearningCards ? (
              <div className="text-center">
                <CheckCircle2 size={28} className="mx-auto text-core-success" aria-hidden="true" />
                <h1 ref={completionHeadingRef} tabIndex={-1} className="mt-3 core-heading-2 text-core-text outline-none">Für jetzt geschafft</h1>
                <p className="mt-2 core-body text-core-secondary">Die übrigen Karten bleiben „Offen“ und kommen später dran.</p>
                {queue.limitSummary.reached ? <p className="mt-4 core-status-warning" role="status">{limitSummaryText}</p> : null}
                <button type="button" onClick={onReturnToLearn} className="mt-6 core-action-primary">
                  Zurück
                </button>
              </div>
            ) : answeredCount > 0 ? (
              <div className="text-center">
                <CheckCircle2 size={28} className="mx-auto text-core-success" aria-hidden="true" />
                <h1 ref={completionHeadingRef} tabIndex={-1} className="mt-3 core-heading-2 text-core-text outline-none">Sitzung abgeschlossen</h1>
                <p className="mt-2 core-body text-core-secondary">
                  {completedInitialCount} {completedInitialCount === 1 ? "Karte" : "Karten"}, {repeatCount} {repeatCount === 1 ? "Wiederholung" : "Wiederholungen"}
                </p>
                {queue.limitSummary.reached ? <p className="mt-4 core-status-warning" role="status">{limitSummaryText}</p> : null}
                <button type="button" onClick={onReturnToLearn} className="mt-6 core-action-primary">
                  Zurück
                </button>
              </div>
            ) : (
              <div className="text-center">
                <h1 className="core-heading-2 text-core-text">Keine fälligen Karten</h1>
              </div>
            )}
          </div>
        </section>

        {current ? (
          <footer className="core-study-action-bar" data-testid="study-action-bar">
            {showAnswer ? (
              <div className="grid grid-cols-4 gap-1">
                {ratingButtons.map((rating) => {
                  const ratingKey = rating.key as ReviewRating;
                  const intervalLabel = formatReviewIntervalLabel(current.ratingButtonOptions?.[ratingKey]?.intervalLabel ?? "");
                  return <CoreTooltip key={rating.key} label={`Taste ${rating.shortcutKey}`}>
                    <button type="button" onClick={() => grade(ratingKey)} aria-label={`Bewertung ${rating.label}${intervalLabel ? `: ${intervalLabel}` : ""}`} className={`core-rating-button ${rating.className}`}>
                      <span className="core-rating-dot" aria-hidden="true" />
                      <span className="core-rating-text">
                        <span className="core-control-label">{rating.label}</span>
                        {intervalLabel ? <span className="core-caption font-medium tabular-nums">{intervalLabel}</span> : null}
                      </span>
                    </button>
                  </CoreTooltip>
                })}
              </div>
            ) : (
              <button type="button" onClick={revealAnswer} className="core-action-primary min-h-11 w-full">
                <Eye size={16} aria-hidden="true" />
                {revealLabel(presented?.note)}
              </button>
            )}
          </footer>
        ) : null}
        {showAnswer && helpCard ? <StudyAiHelp card={helpCard} onAsk={onAskCardHelp} open={showAiHelp} onOpenChange={setShowAiHelp} returnFocusRef={cardContentRef} /> : null}
      </div>
    </main>
    <ActionDialog
      open={confirmSuspend}
      title="Karte aussetzen?"
      description="Die Karte kommt nicht mehr in Lernsitzungen, bis du sie reaktivierst. Ihr Lernstand bleibt erhalten."
      cancelLabel="Abbrechen"
      confirmLabel="Aussetzen"
      onCancel={() => setConfirmSuspend(false)}
      onConfirm={() => {
        setConfirmSuspend(false);
        updateCurrentStudyState({ suspended: true });
      }}
      restoreFocus={(reason) => {
        if (reason === "cancel") setShowSettings(true);
        else cardContentRef.current?.focus({ preventScroll: true });
      }}
    />
    <ShortcutsDialog open={showShortcuts} groups={STUDY_SHORTCUTS} onClose={() => setShowShortcuts(false)} restoreFocus={() => cardContentRef.current?.focus({ preventScroll: true })} />
    {renderSidePanel ? <StudySidePanel id={sidePanelId} open={showSidePanel} onClose={closeSidePanel} renderContent={(headingSlot) => renderSidePanel(revealSidePanel, headingSlot)} onWidthChange={setSideWidth} /> : null}</>
  );
}
