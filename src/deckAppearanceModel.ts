import type { DeckAppearance } from "./coreTypes.ts";

export const DECK_ICON_KEYS = [
  "book-open",
  "folder",
  "graduation-cap",
  "notebook",
  "pencil",
  "pen-line",
  "braces",
  "terminal",
  "music",
  "gift",
  "scissors",
  "palette",
  "stethoscope",
  "asterisk",
  "flower",
  "briefcase",
  "chart-column",
  "circle",
  "dumbbell",
  "scale",
  "microscope",
  "plane",
  "globe",
  "wrench",
  "flask",
  "brain",
  "heart",
  "shopping-bag",
  "badge-dollar",
  "school",
];
const DEFAULT_DECK_APPEARANCE = {
  iconKey: "book-open",
  iconColor: "#6f7e9e",
};

const deckIconColorPattern = /^#[0-9a-f]{6}$/i;

export function normalizeDeckAppearance(appearance: Partial<DeckAppearance> = {}): DeckAppearance {
  const requestedIconKey = appearance.iconKey;
  const iconKey = typeof requestedIconKey === "string" && DECK_ICON_KEYS.includes(requestedIconKey as typeof DECK_ICON_KEYS[number])
    ? requestedIconKey
    : DEFAULT_DECK_APPEARANCE.iconKey;
  const iconColor = String(appearance?.iconColor ?? "").trim();

  return {
    iconKey,
    iconColor: deckIconColorPattern.test(iconColor) ? iconColor.toLowerCase() : DEFAULT_DECK_APPEARANCE.iconColor,
  };
}
