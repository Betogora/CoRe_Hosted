import type { ChoiceOption, Note, NoteContent, NoteField, NoteFieldRole, RevealPrompt } from "../coreTypes.ts";
import { stripSanitizedHtml } from "../htmlSafety.ts";
import { escapeCardHtmlText, hasCardRichTextContent } from "../richText.ts";
import { normalizeTags } from "./tags.ts";
import { clozeOrdinals, INVALID_NOTE_CONTENT_MESSAGE, parseNoteContent } from "./noteContent.ts";

export interface NoteEditorValue {
  fields: Record<string, string>;
  options: Array<{ id: string; text: string; correct: boolean }> | null;
  tags: string[];
}

export type NoteEditorErrors = Record<string, string>;

type NoteEditorValidation =
  | { ok: true; content: NoteContent; errors: Record<string, never> }
  | { ok: false; content: null; errors: NoteEditorErrors };

function optionText(option: ChoiceOption): string {
  return stripSanitizedHtml(option.html).replace(/\s+/g, " ").trim();
}

export function noteEditorValue(note: Pick<Note, "content">): NoteEditorValue {
  const { content } = note;
  return {
    fields: Object.fromEntries(content.fields.map((field) => [field.id, field.html])),
    options: content.interaction.kind === "choice"
      ? content.interaction.options.map((option) => ({ id: option.id, text: optionText(option), correct: option.correct }))
      : null,
    tags: [...content.tags],
  };
}

/** Option HTML is only replaced when its text changed. */
export function applyNoteEditorValue(content: NoteContent, value: NoteEditorValue): NoteContent {
  const interaction = content.interaction.kind === "choice" && value.options
    ? {
      ...content.interaction,
      options: value.options.map((option): ChoiceOption => {
        const previous = content.interaction.kind === "choice" ? content.interaction.options.find((candidate) => candidate.id === option.id) : undefined;
        const text = option.text.trim();
        return {
          id: option.id,
          html: previous && optionText(previous) === text ? previous.html : escapeCardHtmlText(text),
          correct: option.correct,
        };
      }),
    }
    : content.interaction;
  return {
    ...content,
    fields: content.fields.map((field) => ({ ...field, html: value.fields[field.id] ?? field.html })),
    interaction,
    tags: normalizeTags(value.tags),
  };
}

export type AddableFieldRole = Extract<NoteFieldRole, "prompt" | "hint" | "extra" | "source">;

function plainRevealPrompts(content: NoteContent): { forward: RevealPrompt; reverse: RevealPrompt | null } | null {
  if (content.interaction.kind !== "reveal") return null;
  const { prompts } = content.interaction;
  const forward = prompts.find((prompt) => prompt.key === "forward");
  if (!forward || prompts.some((prompt) => prompt.key !== "forward" && prompt.key !== "reverse")) return null;
  return { forward, reverse: prompts.find((prompt) => prompt.key === "reverse") ?? null };
}

function reversePrompt(forward: RevealPrompt): RevealPrompt {
  return { key: "reverse", name: "Rückwärts", instruction: "", questionFieldIds: forward.answerFieldIds, answerFieldIds: forward.questionFieldIds, requires: null, typeInFieldId: null };
}

export function noteBlocks(content: NoteContent): { reverse: boolean | null; typeIn: boolean | null; fieldRoles: AddableFieldRole[] } {
  const plain = plainRevealPrompts(content);
  const asksPromptFields = Boolean(plain) || content.interaction.kind === "cloze" || content.interaction.kind === "choice";
  return {
    reverse: plain ? plain.reverse !== null : null,
    typeIn: plain ? plain.forward.typeInFieldId !== null : null,
    fieldRoles: asksPromptFields ? ["prompt", "hint", "extra", "source"] : ["hint", "extra", "source"],
  };
}

export function setNoteReverse(content: NoteContent, enabled: boolean): NoteContent {
  const plain = plainRevealPrompts(content);
  if (!plain || (plain.reverse !== null) === enabled) return content;
  return { ...content, interaction: { kind: "reveal", prompts: enabled ? [plain.forward, reversePrompt(plain.forward)] : [plain.forward] } };
}

export function setNoteTypeIn(content: NoteContent, enabled: boolean): NoteContent {
  const plain = plainRevealPrompts(content);
  if (!plain) return content;
  const typeInFieldId = enabled ? plain.forward.answerFieldIds[0] ?? null : null;
  const forward = { ...plain.forward, typeInFieldId };
  return { ...content, interaction: { kind: "reveal", prompts: plain.reverse ? [forward, plain.reverse] : [forward] } };
}

const NEW_FIELD_NAMES: Record<AddableFieldRole, string> = { prompt: "Zusatzfrage", hint: "Hinweis", extra: "Zusatz", source: "Quelle" };

export function addNoteField(content: NoteContent, role: AddableFieldRole): { content: NoteContent; fieldId: string } {
  if (!noteBlocks(content).fieldRoles.includes(role)) throw new Error("Dieser Inhalt kann kein solches Feld aufnehmen.");
  const ids = new Set(content.fields.map((field) => field.id));
  let index = 1;
  while (ids.has(`field-${index}`)) index += 1;
  const base = NEW_FIELD_NAMES[role];
  const sameName = content.fields.filter((field) => field.name === base || field.name.startsWith(`${base} `)).length;
  const field: NoteField = { id: `field-${index}`, name: sameName ? `${base} ${sameName + 1}` : base, role, html: "" };
  const plain = role === "prompt" ? plainRevealPrompts(content) : null;
  const interaction = plain
    ? (() => {
      const forward = { ...plain.forward, questionFieldIds: [...plain.forward.questionFieldIds, field.id] };
      return { kind: "reveal" as const, prompts: plain.reverse ? [forward, { ...plain.reverse, answerFieldIds: forward.questionFieldIds }] : [forward] };
    })()
    : content.interaction;
  return { content: { ...content, fields: [...content.fields, field], interaction }, fieldId: field.id };
}

export function canRemoveNoteField(content: NoteContent, fieldId: string): boolean {
  const field = content.fields.find((candidate) => candidate.id === fieldId);
  if (!field) return false;
  const { interaction } = content;
  if (interaction.kind === "reveal") {
    return interaction.prompts.every((prompt) => prompt.questionFieldIds.some((id) => id !== fieldId) && prompt.answerFieldIds.some((id) => id !== fieldId));
  }
  if (interaction.kind === "image-occlusion") return true;
  return field.role !== "prompt" || content.fields.some((candidate) => candidate.id !== fieldId && candidate.role === "prompt");
}

export function removeNoteField(content: NoteContent, fieldId: string): NoteContent {
  if (!canRemoveNoteField(content, fieldId)) throw new Error("Dieses Feld wird abgefragt und kann nicht entfernt werden.");
  const without = (ids: string[]) => ids.filter((id) => id !== fieldId);
  const interaction = content.interaction.kind === "reveal"
    ? {
      kind: "reveal" as const,
      prompts: content.interaction.prompts.map((prompt) => ({
        ...prompt,
        questionFieldIds: without(prompt.questionFieldIds),
        answerFieldIds: without(prompt.answerFieldIds),
        typeInFieldId: prompt.typeInFieldId === fieldId ? null : prompt.typeInFieldId,
        requires: prompt.requires && prompt.requires.fieldIds.includes(fieldId)
          ? (without(prompt.requires.fieldIds).length ? { ...prompt.requires, fieldIds: without(prompt.requires.fieldIds) } : null)
          : prompt.requires,
      })),
    }
    : content.interaction;
  return { ...content, fields: content.fields.filter((field) => field.id !== fieldId), interaction };
}

export function isMovableNoteField(field: NoteField): boolean {
  return field.id !== "front" && field.id !== "back" && (["prompt", "hint", "extra", "source"] as NoteFieldRole[]).includes(field.role);
}

export function setNoteFieldRole(content: NoteContent, fieldId: string, role: AddableFieldRole): NoteContent {
  const field = content.fields.find((candidate) => candidate.id === fieldId);
  if (!field || field.role === role) return content;
  if (!isMovableNoteField(field) || !noteBlocks(content).fieldRoles.includes(role)) throw new Error("Diese Rolle passt nicht zu diesem Feld.");
  if (field.role === "prompt" && !canRemoveNoteField(content, fieldId)) throw new Error("Dieses Feld wird abgefragt, seine Rolle bleibt.");
  const fields = content.fields.map((candidate) => candidate.id === fieldId ? { ...candidate, role } : candidate);
  const plain = plainRevealPrompts(content);
  if (!plain || (field.role !== "prompt" && role !== "prompt")) return { ...content, fields };
  const questionFieldIds = role === "prompt"
    ? fields.filter((candidate) => candidate.id === fieldId || plain.forward.questionFieldIds.includes(candidate.id)).map((candidate) => candidate.id)
    : plain.forward.questionFieldIds.filter((id) => id !== fieldId);
  const forward = { ...plain.forward, questionFieldIds };
  return { ...content, fields, interaction: { kind: "reveal", prompts: plain.reverse ? [forward, { ...plain.reverse, answerFieldIds: questionFieldIds }] : [forward] } };
}

export function moveNoteField(content: NoteContent, fieldId: string, direction: -1 | 1): NoteContent {
  const movable = content.fields.filter(isMovableNoteField);
  const index = movable.findIndex((field) => field.id === fieldId);
  const neighbour = movable[index + direction];
  if (index < 0 || !neighbour) return content;
  const fields = content.fields.map((field) => field.id === fieldId ? neighbour : field.id === neighbour.id ? movable[index] : field);
  const position = new Map(fields.map((field, fieldIndex) => [field.id, fieldIndex]));
  const ordered = (ids: string[]) => [...ids].sort((left, right) => (position.get(left) ?? 0) - (position.get(right) ?? 0));
  const interaction = content.interaction.kind === "reveal"
    ? { kind: "reveal" as const, prompts: content.interaction.prompts.map((prompt) => ({ ...prompt, questionFieldIds: ordered(prompt.questionFieldIds), answerFieldIds: ordered(prompt.answerFieldIds) })) }
    : content.interaction;
  return { ...content, fields, interaction };
}

export function renameNoteField(content: NoteContent, fieldId: string, name: string): NoteContent {
  return { ...content, fields: content.fields.map((field) => field.id === fieldId ? { ...field, name } : field) };
}

/** Errors are keyed by field id, `options` or `form`. */
export function validateNoteEditorValue(note: Pick<Note, "content" | "source" | "translator">, value: NoteEditorValue): NoteEditorValidation {
  const errors: NoteEditorErrors = {};
  const candidate = applyNoteEditorValue(note.content, value);
  if (note.source === "manual" && candidate.interaction.kind === "reveal") {
    for (const id of ["front", "back"]) {
      const field = candidate.fields.find((entry) => entry.id === id);
      if (field && !hasCardRichTextContent(field.html)) errors[id] = id === "front" ? "Gib eine Vorderseite ein." : "Gib eine Rückseite ein.";
    }
  }
  if (candidate.interaction.kind === "choice") {
    const texts = (value.options ?? []).map((option) => option.text.trim());
    if (texts.some((text) => !text)) errors.options = "Gib mindestens zwei Antworten ein.";
    else if (new Set(texts.map((text) => text.toLocaleLowerCase("de-DE"))).size !== texts.length) errors.options = "Zwei Antworten sind gleich.";
    else {
      const correct = (value.options ?? []).filter((option) => option.correct).length;
      if (candidate.interaction.mode === "single" && correct !== 1) errors.options = "Markiere genau eine richtige Antwort.";
      if (candidate.interaction.mode === "multiple" && correct === 0) errors.options = "Markiere mindestens eine richtige Antwort.";
    }
  }
  if (candidate.interaction.kind === "cloze") {
    const open = candidate.fields.find((field) => field.role === "prompt" && clozeOrdinals(field.html) === null);
    if (open) errors.form = `Feld „${open.name}“ enthält eine nicht geschlossene Lücke.`;
  }
  const parsed = parseNoteContent(candidate, note.translator?.id);
  if (!parsed.ok && Object.keys(errors).length === 0) errors.form = INVALID_NOTE_CONTENT_MESSAGE;
  return Object.keys(errors).length > 0 || !parsed.ok
    ? { ok: false, content: null, errors }
    : { ok: true, content: parsed.value, errors: {} };
}
