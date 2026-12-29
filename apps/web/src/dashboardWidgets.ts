import { createAccountStorage } from "#data/accountStorage.ts";
import { colorHexPattern } from "#core/colorMath.ts";
import type { Profile } from "#core/coreTypes.ts";
import { getGlobalSchedulerPreferences } from "#core/deckSettings.ts";
import { getLearningDayKey, getLearningTimeZone } from "#core/learningDay.ts";

export const DASHBOARD_WIDGETS = [
  { id: "learning", title: "Dein Lernen heute", description: "Tagesziel und Fortschritt auf einen Blick.", width: "small" },
  { id: "motivation", title: "Dein Impuls", description: "Jeden Tag eine kurze Anregung zum Lernen.", width: "small" },
  { id: "timer", title: "Lerntimer", description: "Timer für Lernzeit und Pausen", width: "small" },
  { id: "decks", title: "Angepinnte Stapel", description: "Angepinnte Stapel sofort lernen.", width: "small" },
  { id: "todos", title: "To-dos", description: "Eigene Aufgaben und die aus dem Planer.", width: "small" },
  { id: "heatmap", title: "Lernaktivität", description: "Wann du gelernt hast und was ansteht.", width: "small" },
  { id: "retention", title: "Erinnerungsquote", description: "Wie viel du bei Wiederholungen noch weißt.", width: "small" },
  { id: "study-time", title: "Lernzeit", description: "Wie lange du in den letzten 7 Tagen gelernt hast.", width: "small" },
  { id: "hard-cards", title: "Schwierige Karten", description: "Karten, die du oft vergisst, sofort lernen.", width: "small" },
] as const;
export type DashboardWidgetId = typeof DASHBOARD_WIDGETS[number]["id"];
/** `color` is the tile colour chosen in the editor; heatmap and timer keep their own browser-local colour instead. */
export interface DashboardWidget { id: DashboardWidgetId; color?: string }
/** Added later and only on request: start pages that exist keep their layout. */
const OPTIONAL_WIDGETS: ReadonlySet<string> = new Set(["retention", "study-time", "hard-cards"]);
export const defaultDashboardWidgets = (): DashboardWidget[] => DASHBOARD_WIDGETS.filter(({ id }) => !OPTIONAL_WIDGETS.has(id)).map(({ id }) => ({ id }));
interface DashboardTodo { id: string; text: string; done: boolean }
export interface DashboardPreferences { widgets: DashboardWidget[]; todos: DashboardTodo[] }

export function normalizeDashboardPreferences(value: unknown): DashboardPreferences {
  const defaults = { widgets: defaultDashboardWidgets(), todos: [] };
  if (!value || typeof value !== "object") return defaults;
  const data = value as Record<string, unknown>;
  const seen = new Set<string>();
  const widgets: DashboardWidget[] = [];
  if (Array.isArray(data.widgets)) for (const item of data.widgets) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    const definition = DASHBOARD_WIDGETS.find((entry) => entry.id === candidate.id);
    if (!definition || seen.has(definition.id)) continue;
    seen.add(definition.id);
    widgets.push(typeof candidate.color === "string" && colorHexPattern.test(candidate.color) ? { id: definition.id, color: candidate.color } : { id: definition.id });
  }
  const todos: DashboardTodo[] = [];
  const todoIds = new Set<string>();
  if (Array.isArray(data.todos)) for (const item of data.todos.slice(0, 500)) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.id !== "string" || !candidate.id || todoIds.has(candidate.id) || typeof candidate.text !== "string" || !candidate.text.trim()) continue;
    todoIds.add(candidate.id);
    todos.push({ id: candidate.id, text: candidate.text.trim().slice(0, 500), done: candidate.done === true });
  }
  return { widgets: Array.isArray(data.widgets) ? widgets : defaults.widgets, todos };
}

export function moveDashboardWidget(widgets: DashboardWidget[], from: DashboardWidgetId, to: DashboardWidgetId) {
  const start = widgets.findIndex((widget) => widget.id === from);
  const end = widgets.findIndex((widget) => widget.id === to);
  if (start < 0 || end < 0 || start === end) return widgets;
  const next = [...widgets];
  next.splice(end, 0, ...next.splice(start, 1));
  return next;
}

const STORAGE_KEY = "core.dashboard.widgets.v1";
export function readDashboardPreferences(userId: string): DashboardPreferences {
  try {
    const stored: unknown = JSON.parse(createAccountStorage(userId).getItem(STORAGE_KEY) ?? "null");
    const preferences = normalizeDashboardPreferences(stored);
    if (stored && typeof stored === "object" && !("motivationIntroduced" in stored && stored.motivationIntroduced === true)) {
      if (!preferences.widgets.some((widget) => widget.id === "motivation")) preferences.widgets.push({ id: "motivation" });
      writeDashboardPreferences(userId, preferences);
    }
    return preferences;
  }
  catch { return normalizeDashboardPreferences(null); }
}
export function writeDashboardPreferences(userId: string, preferences: DashboardPreferences): boolean {
  try { createAccountStorage(userId).setItem(STORAGE_KEY, JSON.stringify({ ...preferences, motivationIntroduced: true })); return true; }
  catch { return false; }
}

/** Today's learning day by real time, so a simulated learning clock neither hides nor freezes study days. */
export function currentLearningDay(profile: Profile) {
  const now = new Date();
  return getLearningDayKey(now, { timeZone: getLearningTimeZone(profile), dayStartHour: getGlobalSchedulerPreferences(profile).dayStartHour }) ?? now.toISOString().slice(0, 10);
}
