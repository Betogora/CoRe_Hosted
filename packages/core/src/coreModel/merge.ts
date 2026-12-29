import type { Card, CardVariant, ChoiceOption, Deck, Note, NoteContent, NoteField } from "../coreTypes.ts";
import { layoutMediaOf, noteMediaFor } from "./notes.ts";
import { parseNoteContent } from "./noteContent.ts";
import { mergeImportedTags } from "./tags.ts";

export interface MergeEntities {
  decks: Omit<Deck, "cards" | "reviewEvents">;
  notes: Note;
  cards: Omit<Card, "variants">;
  card_variants: CardVariant;
}
export type MergeTable = keyof MergeEntities;

/** The values that changes on two devices are merged by: each text of a content and each deck setting on its own. */
type Fields = Record<string, unknown>;

const PLAIN_FIELDS: { [Table in MergeTable]: ReadonlyArray<keyof MergeEntities[Table] & string> } = {
  decks: ["name", "description", "parentDeckId", "deletedAt"],
  notes: ["marked", "media", "importedTags", "importedContentRevision", "importedAnkiModifiedAt", "translator", "noteTypeSourceId", "deletedAt"],
  cards: ["deckId", "status", "ankiFlag", "variantRefusal", "deletedAt"],
  card_variants: ["front", "back", "isActive", "qualityStatus", "feedback", "meta", "variantLevel", "deletedAt"],
};
const FIELD_TEXT = "field:";
const OPTION_TEXT = "option:";
const SETTING = "setting:";
const VARIANT_TEXTS: ReadonlySet<string> = new Set(["front", "back"]);

/** Text that is asked about once two devices changed it; every other value merges or the later change wins. */
const isText = (table: MergeTable, key: string) => table === "card_variants" ? VARIANT_TEXTS.has(key) : key.startsWith(FIELD_TEXT) || key.startsWith(OPTION_TEXT);

/** Key order differs between this device and the cloud's `jsonb`; `null` and an absent value mean the same. */
function same(left: unknown, right: unknown): boolean {
  if (left === right || (left ?? null) === (right ?? null)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) return false;
  const [a, b] = [left as Fields, right as Fields];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same(a[key], b[key]));
}

const optionsOf = (content: NoteContent): ChoiceOption[] => content.interaction.kind === "choice" ? content.interaction.options : [];

function fieldsOf<Table extends MergeTable>(table: Table, entity: MergeEntities[Table]): Fields {
  const fields: Fields = Object.fromEntries(PLAIN_FIELDS[table].map((key) => [key, entity[key]]));
  if (table === "decks") {
    const { deckSettings } = entity as MergeEntities["decks"];
    // Decks stored before this setting existed lack it; filling in its default is no change of the learner's.
    const settings = { ...deckSettings, autoplaySounds: deckSettings?.autoplaySounds ?? false };
    for (const [key, value] of Object.entries(settings)) fields[`${SETTING}${key}`] = value;
  } else if (table === "notes") {
    const { content } = entity as Note;
    fields.tags = content.tags;
    fields.structure = {
      ...content,
      tags: [],
      fields: content.fields.map((field) => ({ ...field, html: "" })),
      interaction: content.interaction.kind === "choice" ? { ...content.interaction, options: optionsOf(content).map((option) => ({ ...option, html: "" })) } : content.interaction,
    };
    for (const field of content.fields) fields[`${FIELD_TEXT}${field.id}`] = field.html;
    for (const option of optionsOf(content)) fields[`${OPTION_TEXT}${option.id}`] = option.html;
  }
  return fields;
}

/** What `next` changed, with the value before; an empty record means nothing worth sending. */
export function changedFields<Table extends MergeTable>(table: Table, previous: MergeEntities[Table], next: MergeEntities[Table]): Fields {
  if (previous === next) return {};
  const [before, after] = [fieldsOf(table, previous), fieldsOf(table, next)];
  return Object.fromEntries([...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap((key) => same(before[key], after[key]) ? [] : [[key, before[key] ?? null]]));
}

export interface ShelvedText { field: string; text: string }

function freeName(name: string, fields: readonly NoteField[]) {
  const taken = new Set(fields.map((field) => field.name.toLocaleLowerCase("de")));
  let free = name;
  for (let copy = 2; taken.has(free.toLocaleLowerCase("de")); copy += 1) free = `${name} (${copy})`;
  return free;
}

/** An edited text whose place is gone for good stays readable in a field of its own. */
const withStrayText = (fields: readonly NoteField[], key: string, html: string): NoteField[] => (
  [...fields, { id: `text-${key.slice(key.indexOf(":") + 1)}`, name: freeName("Weitere Fassung", fields), role: "extra", html }]
);

/** The structure with the merged texts; an edited text whose place the other side removed gets it back. */
function contentFrom(fields: Fields, sources: readonly NoteContent[]): unknown {
  const structure = fields.structure as NoteContent;
  const textOf = (key: string) => (fields[key] ?? sources.map((content) => fieldsOf("notes", { content } as Note)[key]).find((text) => text != null) ?? "") as string;
  let noteFields: NoteField[] = structure.fields.map((field) => ({ ...field, html: textOf(`${FIELD_TEXT}${field.id}`) }));
  let options = optionsOf(structure).map((option) => ({ ...option, html: textOf(`${OPTION_TEXT}${option.id}`) }));
  for (const [key, text] of Object.entries(fields)) {
    if (typeof text !== "string" || !isText("notes", key)) continue;
    if (key.startsWith(FIELD_TEXT)) {
      const id = key.slice(FIELD_TEXT.length);
      if (noteFields.some((field) => field.id === id)) continue;
      const field = sources.flatMap((content) => content.fields).find((candidate) => candidate.id === id)!;
      noteFields.push({ ...field, name: freeName(field.name, noteFields), html: text });
    } else {
      const id = key.slice(OPTION_TEXT.length);
      if (options.some((option) => option.id === id)) continue;
      if (structure.interaction.kind !== "choice") {
        noteFields = withStrayText(noteFields, key, text);
        continue;
      }
      const option = sources.flatMap(optionsOf).find((candidate) => candidate.id === id)!;
      options = [...options, { ...option, html: text, correct: option.correct && !(structure.interaction.mode === "single" && options.some((other) => other.correct)) }];
    }
  }
  return {
    ...structure,
    fields: noteFields,
    interaction: structure.interaction.kind === "choice" ? { ...structure.interaction, options } : structure.interaction,
    tags: fields.tags,
  };
}

const isEdited = (note: Note) => note.importedContentRevision === null || note.contentRevision > note.importedContentRevision;
const withoutTags = (content: NoteContent) => ({ ...content, tags: [] });

/** Two structures that do not fit together: the cloud's stays, and no text of this device gets lost. */
function remoteContentWith(tags: string[], base: Fields, local: Note, remote: Note, shelvedKeys: Set<string>): NoteContent {
  const theirs = fieldsOf("notes", remote);
  let { fields } = remote.content;
  for (const [key, text] of Object.entries(fieldsOf("notes", local))) {
    if (!isText("notes", key) || same(text, theirs[key])) continue;
    if (theirs[key] != null) shelvedKeys.add(key);
    else if (key in base) fields = withStrayText(fields, key, text as string);
  }
  return { ...remote.content, fields, tags };
}

function mergedNote(fields: Fields, base: Fields, local: Note, remote: Note, shelvedKeys: Set<string>): Note {
  const parsed = parseNoteContent(contentFrom(fields, [remote.content, local.content]), (fields.translator as Note["translator"])?.id);
  const value = parsed.ok ? parsed.value : remoteContentWith(fields.tags as string[], base, local, remote, shelvedKeys);
  const media = { ...local.media, ...remote.media };
  const localTexts = fieldsOf("notes", local);
  // Images of a shelved text stay with the content until the learner has decided.
  const shown = { ...value, fields: [...value.fields, ...[...shelvedKeys].map((key): NoteField => ({ id: key, name: key, role: "extra", html: localTexts[key] as string }))] };
  const contentRevision = same(withoutTags(value), withoutTags(remote.content)) ? remote.contentRevision
    : Math.max(local.contentRevision, remote.contentRevision) + (same(withoutTags(value), withoutTags(local.content)) ? 0 : 1);
  const imported = fields.importedContentRevision as number | null;
  return {
    ...remote,
    marked: fields.marked as boolean,
    importedTags: fields.importedTags as Note["importedTags"],
    importedAnkiModifiedAt: fields.importedAnkiModifiedAt as Note["importedAnkiModifiedAt"],
    translator: fields.translator as Note["translator"],
    noteTypeSourceId: fields.noteTypeSourceId as Note["noteTypeSourceId"],
    content: value,
    media: { ...noteMediaFor(shown, media), ...layoutMediaOf(media) },
    contentRevision,
    importedContentRevision: imported === null ? null : isEdited(local) || isEdited(remote) ? Math.min(imported, contentRevision - 1) : contentRevision,
  };
}

/**
 * Brings this device's change onto the cloud's newer version. `base` holds what this device changed with the values it
 * had before (`changedFields`). Different fields, settings and tags come together; of two changes to the same value the
 * later one stays, except for a text: there the cloud's stays and `shelved` holds this device's for the learner to decide.
 * A removal taken back no longer knows which texts were edited before it, so every differing one counts as edited.
 */
export function mergeEntity<Table extends MergeTable>(table: Table, { base, local, remote, localIsNewer }: {
  base: Fields;
  local: MergeEntities[Table];
  remote: MergeEntities[Table];
  localIsNewer: boolean;
}): { merged: MergeEntities[Table]; shelved: ShelvedText[] } {
  const [mine, theirs] = [fieldsOf(table, local), fieldsOf(table, remote)];
  const fields: Fields = { ...theirs };
  const shelvedKeys = new Set<string>();
  for (const [key, before] of Object.entries(base)) {
    if (same(mine[key], theirs[key])) continue;
    if (same(theirs[key], before)) fields[key] = mine[key];
    else if (isText(table, key)) {
      if (theirs[key] == null) fields[key] = mine[key];
      else if (mine[key] != null) shelvedKeys.add(key);
    } else if (key === "tags") fields.tags = mergeImportedTags(theirs.tags as string[], before as string[], mine.tags as string[]);
    else if (localIsNewer) fields[key] = mine[key];
  }
  if (base.deletedAt) {
    for (const key of Object.keys(mine)) {
      if (!isText(table, key) || key in base || mine[key] == null || same(mine[key], theirs[key])) continue;
      if (remote.deletedAt || theirs[key] == null) fields[key] = mine[key];
      else shelvedKeys.add(key);
    }
  }
  let merged: MergeEntities[Table];
  if (table === "notes") {
    merged = mergedNote(fields, base, local as Note, remote as Note, shelvedKeys) as MergeEntities[Table];
  } else {
    merged = { ...remote, ...Object.fromEntries(PLAIN_FIELDS[table].map((key) => [key, fields[key] ?? (key === "variantRefusal" ? undefined : null)])) };
    if (table === "decks") {
      const settings = Object.entries(fields).filter(([key, value]) => key.startsWith(SETTING) && value !== undefined).map(([key, value]) => [key.slice(SETTING.length), value]);
      merged = { ...merged, deckSettings: Object.fromEntries(settings) };
    }
  }
  return {
    merged: { ...merged, deletedAt: null },
    shelved: [...shelvedKeys].map((field) => ({ field, text: mine[field] as string })),
  };
}

/** The text a shelved change belongs to, with its label; null once its place is gone. */
export function mergeText(entity: { table: "notes"; content: NoteContent } | { table: "card_variants"; variant: CardVariant }, field: string): { label: string; text: string } | null {
  if (entity.table === "card_variants") return VARIANT_TEXTS.has(field) ? { label: field === "front" ? "Vorderseite" : "Rückseite", text: entity.variant[field as "front" | "back"] } : null;
  const noteField = entity.content.fields.find((candidate) => `${FIELD_TEXT}${candidate.id}` === field);
  if (noteField) return { label: noteField.name, text: noteField.html };
  const index = optionsOf(entity.content).findIndex((option) => `${OPTION_TEXT}${option.id}` === field);
  return index < 0 ? null : { label: `Antwort ${index + 1}`, text: optionsOf(entity.content)[index].html };
}

/** The content with other texts in the places `mergeText` finds. */
export function withMergeTexts(content: NoteContent, texts: ReadonlyMap<string, string>): NoteContent {
  const html = <Slot extends { id: string; html: string }>(prefix: string) => (slot: Slot): Slot => ({ ...slot, html: texts.get(`${prefix}${slot.id}`) ?? slot.html });
  return {
    ...content,
    fields: content.fields.map(html(FIELD_TEXT)),
    interaction: content.interaction.kind === "choice" ? { ...content.interaction, options: content.interaction.options.map(html(OPTION_TEXT)) } : content.interaction,
  };
}
