import type { DeckLibraryRow, DailyLearningPlan } from "#core/libraryModel.ts";
import type { Deck, ExamPlanningSettings } from "#core/coreTypes.ts";
import { examDayDistance } from "#core/examPlanning.ts";
import { dayKeyIndex, shiftDayKey } from "#core/learningDay.ts";
import { createStudyHeatmapWindow, type StudyHeatmapModel } from "#core/studyHeatmapModel.ts";
import { fillDashboardDecks } from "#core/uiPreferences.ts";
import { describeDailyGoal } from "./dailyGoal.ts";
import { LEARNING_STATUS_UI } from "./ui/learningStatusUi.ts";
import { getDeckAppearance } from "./ui/deckAppearance.tsx";
import { examColor, examTextColor, formatExamCount } from "./screens/examPlanningUi.ts";

const STATUSES = [
  { status: "new", summary: "newCards", progress: "newCount" },
  { status: "inProgress", summary: "inProgressCards", progress: "inProgressCount" },
  { status: "due", summary: "dueCards", progress: "dueCount" },
] as const;

export interface WidgetCount {
  status: (typeof STATUSES)[number]["status"];
  count: number;
  label: string;
}

export interface WidgetDeck {
  id: string;
  name: string;
  iconKey: string;
  color: string;
}

/** What the widgets of the home screen show, in the words and numbers of the app. */
export interface HomeWidgets {
  /** End of the learning day in milliseconds since 1970; after it only the date of the exam still holds. */
  until: number;
  today: {
    status: DailyLearningPlan["status"];
    count: string;
    label: string;
    progress: string;
    counts: WidgetCount[];
    /** The deck the start button opens. */
    deck: WidgetDeck | null;
  } | null;
  decks: {
    title: string;
    rows: Array<WidgetDeck & { counts: WidgetCount[]; note: string | null; done: boolean; startable: boolean }>;
  };
  exam: {
    id: string;
    name: string;
    color: string;
    textColor: string;
    /** The device counts the days itself, so the number is right without opening the app. */
    date: string;
    dateLabel: string;
    cards: string | null;
    topics: string | null;
    startable: boolean;
  } | null;
  streak: {
    days: number;
    /** Monday to Sunday; `count` is null for days to come. */
    week: Array<{ label: string; count: string | null; level: number; today: boolean }>;
    /** The last seven days, today last. */
    run: Array<"learned" | "open" | "missed">;
  };
}

const formatCount = (count: number) => count.toLocaleString("de-DE");
const LONG_DAY = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
const WEEKDAY = new Intl.DateTimeFormat("de-DE", { weekday: "short", timeZone: "UTC" });
const noon = (key: string) => new Date(`${key}T12:00:00Z`);

function describeDeck(deck: Deck): WidgetDeck {
  const { iconKey, iconColor } = getDeckAppearance(deck);
  return { id: deck.id, name: deck.name, iconKey, color: iconColor };
}

function describeToday(plan: DailyLearningPlan, decks: readonly Deck[]): HomeWidgets["today"] {
  if (!plan.sessions.length) return null;
  const { count, label } = describeDailyGoal(plan);
  const deck = decks.find((candidate) => candidate.id === plan.firstStartableDeckId);
  return {
    status: plan.status, count: formatCount(count), label,
    progress: `${formatCount(plan.progress.completedTodayCount)} / ${formatCount(plan.progress.total)}`,
    counts: STATUSES.map(({ status, progress }) => ({ status, count: plan.progress[progress], label: LEARNING_STATUS_UI[status].label })).filter((entry) => entry.count > 0),
    deck: deck ? describeDeck(deck) : null,
  };
}

/** The decks of the tile `Angepinnte Stapel`, in its order and words. */
function describeDecks(rows: readonly DeckLibraryRow[], pinnedDeckIds: readonly string[], frequentDeckIds: readonly string[]): HomeWidgets["decks"] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const treeDeckIds = [...rows.filter((row) => row.depth === 0), ...rows.filter((row) => row.depth > 0)].map((row) => row.id);
  const shown = fillDashboardDecks(pinnedDeckIds, frequentDeckIds, treeDeckIds, new Set(byId.keys()));
  return {
    title: shown.some((entry) => entry.pinned) ? "Angepinnte Stapel" : "Oft gelernte Stapel",
    rows: shown.map(({ id }) => {
      const row = byId.get(id)!;
      const counts = STATUSES.map(({ status, summary }) => ({ status, count: row.summary[summary], label: LEARNING_STATUS_UI[status].label })).filter((entry) => entry.count > 0);
      const startable = row.dailyLearningSession.startableCount > 0;
      const done = row.summary.totalCards > 0 && !counts.length;
      const note = startable ? null : row.summary.totalCards === 0 ? "Keine Karten" : done ? "Erledigt" : "Später weiterlernen";
      return { ...describeDeck(row.deck), counts, note, done, startable };
    }),
  };
}

function describeExam({ exams, dailyTasks = [] }: ExamPlanningSettings, civilToday: string, today: string): HomeWidgets["exam"] {
  const exam = exams.filter((candidate) => candidate.status === "active" && examDayDistance(civilToday, candidate.examDate) >= 0)
    .sort((left, right) => left.examDate.localeCompare(right.examDate))[0];
  if (!exam) return null;
  // Planning anew needs every card; the tasks of the day are the ones `Heute` has stored.
  const tasks = dailyTasks.filter((task) => task.date === today && task.examId === exam.id && task.kind === "study");
  const open = tasks.filter((task) => task.completed === null);
  const cards = open.reduce((sum, task) => sum + task.cardIds.length, 0);
  return {
    id: exam.id, name: exam.name, color: examColor(exams.indexOf(exam), exam), textColor: examTextColor(exam),
    date: exam.examDate, dateLabel: LONG_DAY.format(noon(exam.examDate)),
    cards: cards ? `${formatExamCount(cards, "Karte", "Karten")} heute` : tasks.length ? "Heute erledigt" : null,
    topics: cards ? `in ${formatExamCount(open.length, "Thema", "Themen")}` : null,
    startable: cards > 0,
  };
}

function describeStreak(heatmap: StudyHeatmapModel): HomeWidgets["streak"] {
  const { todayKey, countsByDay } = heatmap;
  // Day 0 of the index, 1 January 1970, was a Thursday.
  const sunday = shiftDayKey(todayKey, 6 - (dayKeyIndex(todayKey) + 3) % 7);
  return {
    days: heatmap.currentStreak,
    week: createStudyHeatmapWindow(heatmap, { period: "week", anchorKey: sunday }).days.map((day) => ({
      label: WEEKDAY.format(noon(day.key)).replace(".", ""), count: day.isFuture ? null : formatCount(day.count), level: day.level, today: day.isToday,
    })),
    run: Array.from({ length: 7 }, (_, index) => {
      const key = shiftDayKey(todayKey, index - 6);
      return countsByDay.get(key) ? "learned" : key === todayKey ? "open" : "missed";
    }),
  };
}

export function describeWidgets({ plan, rows, decks, pinnedDeckIds, frequentDeckIds, examPlanning, heatmap, civilToday, until }: {
  plan: DailyLearningPlan;
  rows: readonly DeckLibraryRow[];
  decks: readonly Deck[];
  pinnedDeckIds: readonly string[];
  frequentDeckIds: readonly string[];
  examPlanning: ExamPlanningSettings;
  heatmap: StudyHeatmapModel;
  civilToday: string;
  until: number;
}): HomeWidgets {
  return {
    until,
    today: describeToday(plan, decks),
    decks: describeDecks(rows, pinnedDeckIds, frequentDeckIds),
    exam: describeExam(examPlanning, civilToday, heatmap.todayKey),
    streak: describeStreak(heatmap),
  };
}
