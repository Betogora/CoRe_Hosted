import { notePromptLabel, planNoteContentChange, type NoteEditorValue } from "#core/coreModel.ts";
import type { Card, CardVariant, Note, NoteContent } from "#core/coreTypes.ts";
import { stripHtml } from "#core/htmlSafety.ts";
import { createCardTableRow } from "#core/libraryModel.ts";
import { catalogEntryFromCard, type NoteGraph } from "#core/workspaceReplica.ts";
import type { CardEditorTab } from "../../appNavigation.ts";

export const CARD_EDITOR_TAB_LABELS: Record<CardEditorTab, string> = {
  general: "Allgemein",
  content: "Inhalt",
  variants: "Varianten",
  study: "Lernen",
};

export type CardLabelOptions = { dayStartHour?: number; timeZone?: string };
export type NoteContentPlan = ReturnType<typeof planNoteContentChange>;

export function valueForStructure(value: NoteEditorValue, structure: NoteContent, addedFieldId?: string): NoteEditorValue {
  const ids = new Set(structure.fields.map((field) => field.id));
  return { ...value, fields: { ...Object.fromEntries(Object.entries(value.fields).filter(([id]) => ids.has(id))), ...(addedFieldId ? { [addedFieldId]: "" } : {}) } };
}

export function noteKindLabel(note: Pick<Note, "content">) {
  const interaction = note.content.interaction;
  if (interaction.kind === "cloze") return "Lückentext";
  if (interaction.kind === "image-occlusion") return "Bildverdeckung";
  if (interaction.kind === "choice") return interaction.mode === "single" ? "Single Choice" : interaction.mode === "multiple" ? "Multiple Choice" : "Kprim";
  return interaction.prompts.length > 1 ? "Frage und Antwort mit Rückrichtung" : "Frage und Antwort";
}

export function cardStateLabel(card: Card, note: Note, options: CardLabelOptions) {
  if (card.status === "suspended") return "ausgesetzt";
  if (card.study.reps === 0) return "neu, ohne Lernstand";
  const { nextStudyLabel } = createCardTableRow(catalogEntryFromCard(card, note), options);
  return `${card.study.reps === 1 ? "1 Wiederholung" : `${card.study.reps} Wiederholungen`}, fällig ${nextStudyLabel}`;
}

export function cardEditorTitle(note: Note) {
  const front = note.content.fields.find((field) => field.role === "prompt") ?? note.content.fields[0];
  return stripHtml(front?.html ?? "").replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, "$1").replace(/\s+/g, " ").trim() || "Karte ohne Fragetext";
}

export function removedCardsDescription(count: number) {
  return count === 1
    ? "Durch diese Änderung entfällt diese Karte samt ihrem Lernstand:"
    : `Durch diese Änderung entfallen ${count} Karten samt ihrem Lernstand:`;
}

export function outdatedVariantCount(graph: NoteGraph, plan: NoteContentPlan) {
  const activeBefore = new Set(graph.cards.flatMap((card) => card.variants.filter((variant) => variant.isActive && !variant.deletedAt).map((variant) => variant.id)));
  return plan.keptCards.flatMap((card) => card.variants).filter((variant) => variant.meta.outdated === true && activeBefore.has(variant.id)).length;
}

/** The effect of saving the draft, or null while only text changes. */
export function draftChangeSummary(graph: NoteGraph, plan: NoteContentPlan) {
  const parts: string[] = [];
  const labels = (cards: Card[], content: NoteContent) => cards.map((card) => notePromptLabel(content, card.promptKey)).join(", ");
  if (plan.newCards.length) parts.push(`${plan.newCards.length === 1 ? "1 neue Karte" : `${plan.newCards.length} neue Karten`} (${labels(plan.newCards, plan.note.content)})`);
  if (plan.removedCards.length) parts.push(`${plan.removedCards.length === 1 ? "1 Karte entfällt" : `${plan.removedCards.length} Karten entfallen`} (${labels(plan.removedCards, graph.note.content)})`);
  const outdated = outdatedVariantCount(graph, plan);
  if (outdated) parts.push(outdated === 1 ? "1 Variante wird veraltet" : `${outdated} Varianten werden veraltet`);
  return parts.length ? `Beim Speichern: ${parts.join(", ")}.` : null;
}

export interface VariantStateMark {
  label: string;
  tone: "neutral" | "info" | "warning" | "success";
}

export const NEXT_VARIANT_MARK: VariantStateMark = { label: "als Nächstes", tone: "info" };

export function variantStateMarks(variant: CardVariant, edited: boolean, next = false): { marks: VariantStateMark[]; reactivatable: boolean } {
  const state: VariantStateMark & { reactivatable: boolean } = variant.meta.outdated === true
    ? { label: "veraltet", tone: "warning", reactivatable: false }
    : variant.qualityStatus === "flagged"
      ? { label: variant.feedback.at(-1)?.type === "unklar_formuliert" ? "gemeldet: unklar formuliert" : "gemeldet: inhaltlich falsch", tone: "warning", reactivatable: true }
      : variant.isActive && variant.qualityStatus === "active"
        ? { label: "aktiv", tone: "success", reactivatable: false }
        : { label: "ausgeschlossen", tone: "neutral", reactivatable: true };
  return {
    marks: [{ label: state.label, tone: state.tone }, ...(next ? [NEXT_VARIANT_MARK] : []), ...(edited ? [{ label: "bearbeitet", tone: "neutral" as const }] : [])],
    reactivatable: state.reactivatable,
  };
}
