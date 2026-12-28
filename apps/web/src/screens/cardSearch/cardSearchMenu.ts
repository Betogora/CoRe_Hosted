import { cardSearchConflicts, cardSearchGroupMembers, withCardSearchTermState } from "#core/cardSearchQuery.ts";
import { Activity, CalendarClock, Flag, Layers, SlidersHorizontal, Sparkles, Tag, CircleHelp, type LucideIcon } from "lucide-react";
import { flagName } from "../../ui/flagUi.tsx";
import type { Deck } from "#core/coreTypes.ts";
import { tagTree, type TagDirectoryEntry } from "#core/tagDirectory.ts";
import { orderDeckTree } from "#core/libraryModel.ts";

export interface CardSearchMenuItem {
  label: string;
  /** Name of the excluded term where `ohne` plus the label would be a double negation. Both names say their category themselves. */
  negatedLabel?: string;
  /** Plural phrase of the cards the term finds, e.g. `überfällige Karten`. */
  description: string;
  term: string;
  flag?: number;
  /** Set for the rows of a tree; its `path` names every level. */
  tree?: { depth: number; path: string; deck?: Deck; noteCount?: number };
}

export interface CardSearchMenuCategory {
  id: "heute" | "status" | "flaggen" | "stapel" | "tags" | "inhalt" | "bedingungen" | "syntax";
  label: string;
  icon: LucideIcon;
  items: CardSearchMenuItem[];
}

const CONTENT_FORMS = [
  { label: "Frage–Antwort", description: "Frage–Antwort-Karten", term: "is:reveal" },
  { label: "Auswahl", description: "Auswahlkarten", term: "is:choice" },
  { label: "Lückentext", description: "Lückentextkarten", term: "is:cloze" },
  { label: "Bildverdeckung", description: "Bildverdeckungskarten", term: "is:occlusion" },
] as const;

/** Quotes hold a tag with parentheses together. */
export const tagSearchTerm = (tag: string) => /[()]/.test(tag) ? `tag:"${tag}"` : `tag:${tag}`;

/** Finds the cards that carry at least one of the tags. */
export function anyTagQuery(tags: readonly string[]): string {
  const terms = tags.map(tagSearchTerm);
  return terms.reduce((query, term) => withCardSearchTermState(query, term, "in", terms), "");
}

/** The fewest searches that together find the cards of all the tags; a quote within a tag would reach into the next term. */
export function tagSearchQueries(tags: readonly string[]): string[] {
  const joined = tags.filter((tag) => !tag.includes('"')).map(tagSearchTerm).join(" or ");
  return [...(joined ? [joined] : []), ...tags.filter((tag) => tag.includes('"')).map(tagSearchTerm)];
}

/** `term(n)` covers today and the n - 1 days before. */
export const CARD_SEARCH_SINCE_OPTIONS = [
  { value: "rated", label: "Gelernt", term: (days: number) => `rated:${days}` },
  { value: "again", label: "Nochmal", term: (days: number) => `rated:${days}:1` },
  { value: "hard", label: "Schwer", term: (days: number) => `rated:${days}:2` },
  { value: "good", label: "Gut", term: (days: number) => `rated:${days}:3` },
  { value: "easy", label: "Leicht", term: (days: number) => `rated:${days}:4` },
  { value: "introduced", label: "Erstmals gelernt", term: (days: number) => `introduced:${days}` },
  { value: "added", label: "Hinzugefügt", term: (days: number) => `added:${days}` },
  { value: "edited", label: "Bearbeitet", term: (days: number) => `edited:${days}` },
  { value: "resched", label: "Neu geplant", term: (days: number) => `resched:${days}` },
] as const;

/** Interval and difficulty only exist for cards that are not new. */
export const CARD_SEARCH_PROP_OPTIONS = [
  { value: "ivl", label: "Intervall", unit: "Tage" },
  { value: "s", label: "Haltbarkeit", unit: "Tage" },
  { value: "d", label: "Schwierigkeit", unit: "" },
  { value: "reps", label: "Wiederholungen", unit: "" },
  { value: "lapses", label: "Fehler", unit: "" },
] as const;

export const CARD_SEARCH_OPERATORS = [
  { value: "<", label: "<" },
  { value: "<=", label: "≤" },
  { value: "=", label: "=" },
  { value: "!=", label: "≠" },
  { value: ">=", label: "≥" },
  { value: ">", label: ">" },
] as const;

function writtenTermLabel(bare: string): { label: string; category: string } | null {
  const since = /^(rated|introduced|added|edited|resched):(\d+)(?::([1-4]))?$/.exec(bare);
  if (since) {
    // `rated:n:1` to `4` are the options after `rated`, in rating order.
    const option = since[3] ? CARD_SEARCH_SINCE_OPTIONS[Number(since[3])] : CARD_SEARCH_SINCE_OPTIONS.find((candidate) => candidate.value === since[1])!;
    const days = Number(since[2]);
    return { label: `${option.label}, ${days === 1 ? "heute" : `letzte ${days} Tage`}`, category: "Zeitraum" };
  }
  const prop = /^prop:(ivl|d|s|reps|lapses)(<=|>=|!=|<|>|=)(.+)$/.exec(bare);
  if (prop) {
    const option = CARD_SEARCH_PROP_OPTIONS.find((candidate) => candidate.value === prop[1])!;
    const operator = CARD_SEARCH_OPERATORS.find((candidate) => candidate.value === prop[2])!;
    const unit = option.unit && (prop[3] === "1" ? " Tag" : ` ${option.unit}`);
    return { label: `${option.label} ${operator.label} ${prop[3].replace(".", ",")}${unit}`, category: "Werte" };
  }
  return null;
}

export function createCardSearchMenu({ decks, tags, flagNames, noteTypes = [] }: {
  decks: Deck[];
  tags: readonly TagDirectoryEntry[];
  flagNames: readonly string[];
  /** Anki note types; one row per name (`note:`, spaces as `_`), since several imports bring the same type. */
  noteTypes?: readonly { id: string; name: string }[];
}): CardSearchMenuCategory[] {
  const deckPaths: string[] = [];
  return [
    { id: "heute", label: "Heute", icon: CalendarClock, items: [
      { label: "Fällig", description: "heute fällige Karten", term: "is:due" },
      { label: "Überfällig", description: "überfällige Karten", term: "prop:due<0" },
      { label: "Morgen fällig", description: "morgen fällige Karten", term: "prop:due=1" },
      { label: "Gelernt", description: "heute gelernte Karten", term: "rated:1" },
      { label: "Nochmal", description: "heute mit Nochmal beantwortete Karten", term: "rated:1:1" },
      { label: "Erstmals gelernt", description: "heute erstmals gelernte Karten", term: "introduced:1" },
      { label: "Hinzugefügt", description: "heute hinzugefügte Karten", term: "added:1" },
      { label: "Bearbeitet", description: "heute bearbeitete Karten", term: "edited:1" },
      { label: "Neu geplant", description: "heute neu geplante Karten", term: "resched:1" },
    ] },
    { id: "status", label: "Kartenstatus", icon: Activity, items: [
      { label: "Neu", description: "noch nie gelernte Karten", term: "is:new" },
      { label: "Lernen", description: "Karten in der Lern- oder Wiederlernphase", term: "is:learn" },
      { label: "Jung", description: "junge Karten mit weniger als 21 Tagen Haltbarkeit", term: "is:young" },
      { label: "Reif", description: "reife Karten mit mindestens 21 Tagen Haltbarkeit", term: "is:mature" },
      { label: "Ausgesetzt", description: "ausgesetzte Karten", term: "is:suspended" },
      { label: "Manuell zurückgestellt", description: "heute manuell zurückgestellte Karten", term: "is:buried" },
      { label: "Lernbremse", description: "Karten mit Lernbremse", term: "tag:leech" },
      { label: "Markiert", description: "markierte Karten", term: "tag:marked" },
    ] },
    { id: "flaggen", label: "Flaggen", icon: Flag, items: [
      ...[1, 2, 3, 4, 5, 6, 7].map((flag) => ({ label: flagName(flag, flagNames), description: `Karten mit der Flagge „${flagName(flag, flagNames)}“`, term: `flag:${flag}`, flag })),
      { label: "Ohne Flagge", negatedLabel: "Mit Flagge", description: "Karten ohne Flagge", term: "flag:0", flag: 0 },
    ] },
    { id: "stapel", label: "Stapel", icon: Layers, items: orderDeckTree(decks).map(({ deck, depth }) => {
      deckPaths.splice(depth, Infinity, deck.name);
      return { label: deck.name, description: `Karten im Stapel „${deck.name}“ samt Unterstapeln`, term: `did:${deck.id}`, tree: { depth, path: deckPaths.join("::"), deck } };
    }) },
    { id: "tags", label: "Tags", icon: Tag, items: [
      { label: "Ohne Tags", negatedLabel: "Mit Tags", description: "Karten ohne Tags", term: "tag:none" },
      ...tagTree(tags).map(({ tag, label, depth, noteCount }) => ({ label, description: `Karten mit dem Tag „${tag}“ samt Untertags`, term: tagSearchTerm(tag), tree: { depth, path: tag, noteCount } })),
    ] },
    { id: "inhalt", label: "Inhalt", icon: Sparkles, items: [
      { label: "Variante", description: "Karten mit Variante", term: "has:variant" },
      { label: "Veraltete Variante", description: "Karten mit veralteter Variante", term: "has:outdated" },
      { label: "Bleibt beim Original", description: "Karten, die keine Variante bekommen", term: "is:unrephrasable" },
      { label: "Duplikate", description: "Karten mit doppelter Vorderseite", term: "is:duplicate" },
      ...CONTENT_FORMS,
      { label: "Abfrage 1 (vorwärts)", description: "Karten der ersten Abfrage ihrer Notiz", term: "card:1" },
      { label: "Abfrage 2 (rückwärts)", description: "Karten der zweiten Abfrage ihrer Notiz", term: "card:2" },
      ...[...new Set(noteTypes.map((noteType) => noteType.name))].map((name) => ({ label: `Notiztyp ${name}`, description: `Karten des Notiztyps „${name}“`, term:`note:${name.replace(/\s+/g, "_")}` })),
    ] },
    { id: "bedingungen", label: "Bedingungen", icon: SlidersHorizontal, items: [] },
    { id: "syntax", label: "Gespeichert & Syntax", icon: CircleHelp, items: [] },
  ];
}

/** null unless filters of the query contradict each other. */
export function cardSearchConflictMessage(query: string, categories: readonly CardSearchMenuCategory[]): string | null {
  const conflicts = cardSearchConflicts(query).map((sources) => {
    const labels = sources.map((source) => cardSearchTermLabel(source, categories));
    const shared = labels.every((entry) => entry.category === labels[0].category) ? labels[0].category : undefined;
    const names = labels.map(({ label, category, negated }) => `„${negated ? `ohne ${label}` : label}“${category && shared === undefined ? ` (${category})` : ""}`);
    return `${names.slice(0, -1).join(", ")} und ${names.at(-1)}${shared ? ` (${shared})` : ""} passen nicht zusammen.`;
  });
  return conflicts.length ? `${conflicts.join(" ")} Entferne einen.` : null;
}

export function cardSearchTermLabel(term: string, categories: readonly CardSearchMenuCategory[]): { label: string; category: string | null; negated: boolean } {
  const group = cardSearchGroupMembers(term);
  if (group) {
    const members = group.members.map((member) => cardSearchTermLabel(member, categories));
    return { label: members.map((member) => member.label).join(" oder "), category: members.find((member) => member.category)?.category ?? null, negated: group.negated };
  }
  const negated = term.startsWith("-");
  const bare = (negated ? term.slice(1) : term).toLowerCase();
  for (const category of categories) {
    const item = category.items.find((candidate) => candidate.term.toLowerCase() === bare);
    if (item?.negatedLabel) return { label: negated ? item.negatedLabel : item.label, category: null, negated: false };
    if (item) return { label: category.id === "tags" ? item.tree!.path : item.label, category: category.label, negated };
  }
  const written = writtenTermLabel(bare);
  if (written) return { ...written, negated };
  return { label: negated ? term.slice(1) : term, category: null, negated };
}
