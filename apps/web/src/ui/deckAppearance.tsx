import React, { type HTMLAttributes } from "react";
import {
  Asterisk,
  BadgeDollarSign,
  BookOpen,
  Braces,
  Brain,
  Briefcase,
  ChartColumn,
  Circle,
  Dumbbell,
  FlaskConical,
  Flower2,
  Folder,
  Gift,
  Globe,
  GraduationCap,
  Heart,
  Microscope,
  Music,
  Notebook,
  Palette,
  PenLine,
  Pencil,
  Plane,
  Scale,
  School,
  Scissors,
  ShoppingBag,
  SquareTerminal,
  Stethoscope,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { DECK_ICON_KEYS, normalizeDeckAppearance } from "#core/coreModel.ts";
import { shownDeckAppearance } from "#core/settingsDraft.ts";
import type { Deck, DeckAppearance } from "#core/coreTypes.ts";

const iconByKey: Record<string, LucideIcon> = {
  "badge-dollar": BadgeDollarSign,
  "book-open": BookOpen,
  "chart-column": ChartColumn,
  "graduation-cap": GraduationCap,
  "pen-line": PenLine,
  "shopping-bag": ShoppingBag,
  asterisk: Asterisk,
  braces: Braces,
  brain: Brain,
  briefcase: Briefcase,
  circle: Circle,
  dumbbell: Dumbbell,
  flask: FlaskConical,
  flower: Flower2,
  folder: Folder,
  gift: Gift,
  globe: Globe,
  heart: Heart,
  microscope: Microscope,
  music: Music,
  notebook: Notebook,
  palette: Palette,
  pencil: Pencil,
  plane: Plane,
  scale: Scale,
  school: School,
  scissors: Scissors,
  stethoscope: Stethoscope,
  terminal: SquareTerminal,
  wrench: Wrench,
};

const labelByKey: Record<string, string> = {
  "badge-dollar": "Finanzen",
  "book-open": "Buch",
  "chart-column": "Diagramm",
  "graduation-cap": "Studium",
  "pen-line": "Notiz",
  "shopping-bag": "Tasche",
  asterisk: "Stern",
  braces: "Code",
  brain: "Gehirn",
  briefcase: "Koffer",
  circle: "Kreis",
  dumbbell: "Training",
  flask: "Labor",
  flower: "Blume",
  folder: "Ordner",
  gift: "Geschenk",
  globe: "Globus",
  heart: "Herz",
  microscope: "Mikroskop",
  music: "Musik",
  notebook: "Notizbuch",
  palette: "Palette",
  pencil: "Stift",
  plane: "Flugzeug",
  scale: "Waage",
  school: "Schule",
  scissors: "Schere",
  stethoscope: "Medizin",
  terminal: "Terminal",
  wrench: "Werkzeug",
};

export const DECK_ICON_PICKER_KEYS = [
  "folder",
  "badge-dollar",
  "book-open",
  "graduation-cap",
  "pen-line",
  "braces",
  "terminal",
  "music",
  "gift",
  "scissors",
  "stethoscope",
  "asterisk",
  "flower",
  "briefcase",
  "chart-column",
  "dumbbell",
  "notebook",
  "scale",
  "globe",
  "plane",
  "wrench",
  "flask",
  "brain",
  "heart",
  "shopping-bag",
] as const satisfies readonly (typeof DECK_ICON_KEYS)[number][];

export const deckIconOptions = DECK_ICON_PICKER_KEYS.map((key) => ({
  key,
  label: labelByKey[key] ?? key,
  icon: iconByKey[key] ?? BookOpen,
}));

export function getDeckIcon(iconKey: string) {
  return iconByKey[iconKey] ?? BookOpen;
}

type DeckAppearanceSource = DeckAppearance | Deck | {
  appearance?: DeckAppearance;
  deckSettings?: { appearance?: DeckAppearance };
  [key: string]: unknown;
};

/** `deckId` is needed when `deckOrAppearance` is a bare appearance; without an id the stored look is shown as is. */
export function getDeckAppearance(deckOrAppearance: DeckAppearanceSource = {}, deckId?: string): DeckAppearance {
  const appearance = normalizeDeckAppearance(("deckSettings" in deckOrAppearance
    ? deckOrAppearance.deckSettings?.appearance ?? ("appearance" in deckOrAppearance ? deckOrAppearance.appearance : undefined)
    : deckOrAppearance) as Partial<DeckAppearance> | undefined);
  return shownDeckAppearance(appearance, deckId ?? ("id" in deckOrAppearance && typeof deckOrAppearance.id === "string" ? deckOrAppearance.id : ""));
}

interface DeckAppearanceIconProps extends HTMLAttributes<HTMLSpanElement> {
  deck?: DeckAppearanceSource;
  appearance?: DeckAppearance;
  iconSize?: number;
}

export function DeckAppearanceIcon({ deck, appearance, className = "size-10", iconSize = 18, ...props }: DeckAppearanceIconProps) {
  const normalizedAppearance = getDeckAppearance(appearance ?? deck, deck && "id" in deck && typeof deck.id === "string" ? deck.id : undefined);
  const Icon = getDeckIcon(normalizedAppearance.iconKey);

  return (
    <span
      {...props}
      className={`grid shrink-0 place-items-center rounded-control ${className}`}
      style={{
        color: normalizedAppearance.iconColor,
        backgroundColor: `var(--core-deck-icon-background, ${normalizedAppearance.iconColor}1f)`,
        ...(props.style ?? {}),
      }}
    >
      <Icon size={iconSize} aria-hidden="true" />
    </span>
  );
}
