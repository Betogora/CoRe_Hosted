export const RATING_SHORTCUT_KEYS = {
  again: "1",
  hard: "2",
  good: "3",
  easy: "4",
} as const;

const RATING_KEY_MAP: Record<string, "again" | "hard" | "good" | "easy"> = {
  [RATING_SHORTCUT_KEYS.again]: "again",
  [RATING_SHORTCUT_KEYS.hard]: "hard",
  [RATING_SHORTCUT_KEYS.good]: "good",
  [RATING_SHORTCUT_KEYS.easy]: "easy",
};

const UNDO_KEY = "u";
const EDIT_KEY = "e";
const FLAG_KEY = /^[1-7]$/;

/**
 * The review keys as the shortcut overview lists them; `mod` is the command key and `ratingLabels` name the ratings
 * as their buttons do.
 */
export function reviewShortcutGroups(mod: string, ratingLabels: readonly string[]) {
  return [
    { title: "Karte", shortcuts: [
      ["Leertaste oder Enter", "Antwort zeigen, danach mit Gut bewerten"],
      [`${RATING_SHORTCUT_KEYS.again}–${RATING_SHORTCUT_KEYS.easy}`, `Bewerten: ${ratingLabels.join(", ")}`],
      [`${mod} + 1–7`, "Flagge setzen, dieselbe noch einmal entfernt sie"],
      [EDIT_KEY.toUpperCase(), "Karte bearbeiten"],
    ] },
    { title: "Sitzung", shortcuts: [
      [`${UNDO_KEY.toUpperCase()} oder ${mod} + Z`, "Letzte Bewertung zurücknehmen"],
      ["Escape", "Sitzung beenden"],
      ["?", "Diese Übersicht"],
    ] },
  ] satisfies Array<{ title: string; shortcuts: Array<[string, string]> }>;
}

const TEXT_TARGETS = ["input", "textarea", "select"];
const ACTIVATABLE_TARGETS = ["button", "a", "summary"];

// A focused control activates itself with Space and Enter; the other review keys still apply.
function keepsKey(target: EventTarget | null = null, key: string) {
  const element = target && typeof target === "object" ? target as { tagName?: unknown; isContentEditable?: boolean } : null;
  const tagName = String(element?.tagName ?? "").toLowerCase();
  if (TEXT_TARGETS.includes(tagName) || element?.isContentEditable === true) return true;
  return ACTIVATABLE_TARGETS.includes(tagName) && (key === " " || key === "enter");
}

export function resolveReviewShortcut(event: { key: any; target?: any; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }, { hasCurrent = false, showAnswer = false }: any = {}) {
  const key = String(event?.key ?? "").toLowerCase();
  const command = Boolean(event.ctrlKey || event.metaKey);
  // Edits no text, so it flags the card also from the answer field.
  if (command && hasCurrent && !event.altKey && !event.shiftKey && FLAG_KEY.test(key)) return { type: "flag", flag: Number(key) };
  if (keepsKey(event?.target, key)) return null;
  // Most layouts type `?` with Shift.
  if (key === "?" && !command && !event.altKey) return { type: "shortcuts" };
  if (event.altKey || event.shiftKey) return null;
  if (key === UNDO_KEY && !command || key === "z" && command) return { type: "undo" };
  if (!hasCurrent) return null;
  if (command) return null;
  if (key === "escape") return { type: "exit" };
  if (key === EDIT_KEY) return { type: "edit" };
  if (key === " " || key === "enter") return showAnswer ? { type: "rate", rating: "good" } : { type: "reveal" };
  if (showAnswer && RATING_KEY_MAP[key]) return { type: "rate", rating: RATING_KEY_MAP[key] };
  return null;
}
