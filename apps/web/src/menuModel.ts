export type MenuViewId =
  | "uebersicht"
  | "kartenstapel"
  | "neue-karten"
  | "lernen"
  | "pruefungen"
  | "statistik"
  | "simulator"
  | "hilfe";

export const defaultViewId: MenuViewId = "uebersicht";

/** The primary navigation in its order. */
export const navigationItems: Array<{ id: MenuViewId; label: string; iconKey: string }> = [
  { id: "uebersicht", label: "Heute", iconKey: "home" },
  { id: "lernen", label: "Lernen", iconKey: "learn" },
  { id: "neue-karten", label: "Erstellen", iconKey: "plus" },
  { id: "pruefungen", label: "Prüfung", iconKey: "exam" },
  { id: "kartenstapel", label: "Karten", iconKey: "layers" },
];

export const viewLabels = new Map<string, string>([
  ...navigationItems.map(({ id, label }) => [id, label] as const),
  ["statistik", "Statistik"],
  ["simulator", "Simulator"],
  ["hilfe", "Hilfe"],
]);

export function isMenuViewId(value: string): value is MenuViewId {
  return viewLabels.has(value);
}

/** The browser tab's title: the area as the navigation names it, in a study session with its deck. */
export function documentTitle(viewId: string, deckName = "") {
  return `${[viewLabels.get(viewId), deckName].filter(Boolean).join(" – ")} – CoRe`;
}
