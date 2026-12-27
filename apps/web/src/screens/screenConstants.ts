import { RATING_SHORTCUT_KEYS } from "../reviewShortcuts.ts";

export const ratingButtons = [
  { key: "again", shortcutKey: RATING_SHORTCUT_KEYS.again, label: "Nochmal", className: "core-rating-again" },
  { key: "hard", shortcutKey: RATING_SHORTCUT_KEYS.hard, label: "Schwer", className: "core-rating-hard" },
  { key: "good", shortcutKey: RATING_SHORTCUT_KEYS.good, label: "Gut", className: "core-rating-good" },
  { key: "easy", shortcutKey: RATING_SHORTCUT_KEYS.easy, label: "Leicht", className: "core-rating-easy" },
];

export const DECK_CONTENT_TABS = [
  { value: "children", label: "Unterstapel" },
  { value: "summary", label: "Zusammenfassungen" },
  { value: "mind-map", label: "Mind Map" },
  { value: "quiz", label: "Quiz" },
  { value: "cards", label: "Karten" },
] as const;

export function formatLimitSummary(hiddenDueCount: number, hiddenNewCount: number) {
  const parts = [
    hiddenDueCount > 0 ? `${hiddenDueCount} ${hiddenDueCount === 1 ? "fällige Karte" : "fällige Karten"}` : "",
    hiddenNewCount > 0 ? `${hiddenNewCount} ${hiddenNewCount === 1 ? "neue Karte" : "neue Karten"}` : "",
  ].filter(Boolean);
  return `${parts.join(" und ")} ${hiddenDueCount + hiddenNewCount === 1 ? "kommt" : "kommen"} später dran, weil dein Tageslimit erreicht ist.`;
}

export function formatReviewIntervalLabel(label: string) {
  return label.replace(/ Min\.$/, " min");
}

export function formatBytes(size: number) {
  if (!size) return "0 KB";
  const units = ["B", "KB", "MB", "GB"];
  const unitIndex = Math.min(Math.floor(Math.log(size) / Math.log(1000)), units.length - 1);
  const value = size / 1000 ** unitIndex;
  return `${new Intl.NumberFormat("de-DE", {
    maximumFractionDigits: value >= 10 || unitIndex === 0 ? 0 : 1,
  }).format(value)} ${units[unitIndex]}`;
}
