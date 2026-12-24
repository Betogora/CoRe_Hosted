import { summarySettingsSchema, summaryChoices, type SummarySettings } from "#core/learningSummarySettings.ts";
export { createSummarySettings, summaryChoices, type SummarySettings } from "#core/learningSummarySettings.ts";
import * as v from "valibot";
import { createLearningDocumentStore, type LearningContentAccount } from "./learningDocumentStore.ts";
import { sanitizeCardHtml, stripHtml } from "#core/htmlSafety.ts";
import type { Deck } from "#core/coreTypes.ts";
import { makeId } from "#core/ids.ts";
import { buildSortedDeckChildren } from "#core/deckOrdering.ts";

const identifier = v.pipe(v.string(), v.minLength(1), v.maxLength(200));
const generationSchema = v.strictObject({
  model: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  privacyMode: v.picklist(["zdr", "non_zdr"]),
  promptVersion: v.picklist(["learning-summary-v1", "learning-summary-v2", "learning-summary-v3", "learning-summary-v4", "learning-summary-v5", "learning-summary-v6", "learning-summary-v7", "learning-summary-v8"]),
  generatedAt: v.pipe(v.string(), v.isoTimestamp()),
  materialUnits: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(500)),
  relations: v.optional(v.pipe(v.array(v.strictObject({ from: v.pipe(v.string(), v.minLength(1), v.maxLength(160)), to: v.pipe(v.string(), v.minLength(1), v.maxLength(160)) })), v.maxLength(12))),
  evidence: v.optional(v.pipe(v.array(v.strictObject({
    heading: v.pipe(v.string(), v.minLength(1), v.maxLength(160)),
    references: v.pipe(v.array(v.strictObject({ label: v.pipe(v.string(), v.minLength(1)), href: v.nullable(v.string()) })), v.minLength(1), v.maxLength(500)),
  })), v.maxLength(240))),
});
export type SummaryGeneration = v.InferOutput<typeof generationSchema>;
const pageFormatSchema = v.picklist(["portrait", "landscape", "infinity"]);
export type SummaryPageFormat = v.InferOutput<typeof pageFormatSchema>;
const coordinate = v.pipe(v.number(), v.finite(), v.minValue(-1_000_000), v.maxValue(1_000_000));
export const SUMMARY_FONT_SIZE = { min: 10, max: 32 } as const;
const summaryStrokeSchema = v.strictObject({
  id: identifier,
  tool: v.picklist(["pen", "marker"]),
  space: v.optional(pageFormatSchema),
  color: v.pipe(v.string(), v.regex(/^#[0-9a-f]{6}$/i)),
  width: v.pipe(v.number(), v.finite(), v.minValue(1), v.maxValue(24)),
  points: v.pipe(v.array(v.tuple([coordinate, coordinate])), v.minLength(1), v.maxLength(10_000)),
});
const summaryPageSchema = v.strictObject({
  id: identifier,
  html: v.pipe(v.string(), v.maxLength(100_000)),
  strokes: v.pipe(v.array(summaryStrokeSchema), v.maxLength(2000)),
});
export type SummaryStroke = v.InferOutput<typeof summaryStrokeSchema>;
export type SummaryPage = v.InferOutput<typeof summaryPageSchema>;
const summarySchema = v.strictObject({
  version: v.literal(1), id: identifier, deckId: identifier,
  title: v.pipe(v.string(), v.minLength(1), v.maxLength(120)),
  html: v.pipe(v.string(), v.maxLength(100_000)),
  pages: v.optional(v.pipe(v.array(summaryPageSchema), v.minLength(1), v.maxLength(100))),
  pageFormat: v.optional(pageFormatSchema),
  settings: summarySettingsSchema,
  generation: v.optional(generationSchema),
  font: v.picklist(["sans", "serif"]), fontSize: v.pipe(v.number(), v.integer(), v.minValue(SUMMARY_FONT_SIZE.min), v.maxValue(SUMMARY_FONT_SIZE.max)),
  createdAt: v.pipe(v.string(), v.isoTimestamp()), updatedAt: v.pipe(v.string(), v.isoTimestamp()),
});
export type LearningSummary = v.InferOutput<typeof summarySchema>;
/** The mind map translator skips this heading. */
export const SUMMARY_NOTES_HEADING = "Hinweise zum Material";

export function readLearningSummary(value: unknown): LearningSummary {
  const parsed = v.safeParse(summarySchema, value);
  if (!parsed.success || !parsed.output.title.trim() || Date.parse(parsed.output.updatedAt) < Date.parse(parsed.output.createdAt)) {
    throw new Error("Die gespeicherte Zusammenfassung ist ungültig und kann nicht geöffnet werden.");
  }
  const pages = parsed.output.pages?.map((page) => ({ ...page, html: sanitizeCardHtml(page.html) }));
  if (pages && new Set(pages.map((page) => page.id)).size !== pages.length) {
    throw new Error("Die gespeicherten Seiten sind ungültig.");
  }
  const html = pages ? pages.map((page) => page.html).join("\n") : sanitizeCardHtml(parsed.output.html);
  if (html.length > 100_000) throw new Error("Die Zusammenfassung ist zu lang. Kürze den Text vor dem Speichern.");
  return { ...parsed.output, title: parsed.output.title.trim(), html, ...(pages ? { pages } : {}) };
}

export function createLearningSummary(deckId: string, title: string, settings: SummarySettings, now = new Date().toISOString()): LearningSummary {
  return readLearningSummary({ version: 1, id: makeId(), deckId, title: title.trim(), html: "", settings, font: "sans", fontSize: 16, createdAt: now, updatedAt: now });
}

export function duplicateLearningSummary(summary: LearningSummary, now = new Date().toISOString(), prefix = "Kopie von"): LearningSummary {
  return readLearningSummary({ ...summary, id: makeId(), title: `${prefix} ${summary.title}`.slice(0, 120), createdAt: now, updatedAt: now });
}

export function summaryPlainText(html: string): string {
  return stripHtml(html.replace(/<(?:br|hr)\b[^>]*>/gi, "\n").replace(/<\/(?:p|div|h[1-6]|li|blockquote|pre|tr)>/gi, "\n")).replace(/[\t ]*\n[\t ]*/g, "\n").trim();
}

export function getSummaryReadingMinutes(html: string): number {
  const words = summaryPlainText(html).split(/\s+/).filter(Boolean).length;
  return words ? Math.max(1, Math.ceil(words / 200)) : 0;
}

export function summaryDescription(summary: LearningSummary): string {
  const length = summaryChoices.length.find((choice) => choice.value === summary.settings.length)!.label;
  const detail = summaryChoices.detail.find((choice) => choice.value === summary.settings.detail)!.label;
  const minutes = getSummaryReadingMinutes(summary.html);
  return `Länge:\u00a0${length}, Detailgrad:\u00a0${detail}, ${minutes ? `${minutes}\u00a0Min.\u00a0Lesezeit` : "Leerer Entwurf"}`;
}

const store = createLearningDocumentStore({
  table: "learning_summaries",
  name: "core.learningSummaries.v2",
  label: "Zusammenfassungen",
  store: "summaries",
  field: "summary",
  read: readLearningSummary,
  saveFailure: "Die Zusammenfassung konnte nicht lokal gespeichert werden. Dein Entwurf bleibt geöffnet.",
  resolveConflict: (draft) => duplicateLearningSummary(draft, undefined, "Konfliktfassung von"),
});

export async function loadLearningSummaries(account: LearningContentAccount, deckIds: readonly string[]): Promise<{ summaries: LearningSummary[]; unsynced: Set<string> }> {
  const { documents, unsynced } = await store.load(account, deckIds);
  return { summaries: documents.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id)), unsynced };
}

export interface SummaryDeckGroup { deckId: string; path: string[]; summaries: LearningSummary[] }
/** The opened deck's group comes first, with an empty path. */
export function groupSummariesByDeckTree(summaries: readonly LearningSummary[], decks: readonly Deck[], rootDeckId: string): SummaryDeckGroup[] {
  const children = buildSortedDeckChildren(decks.filter((deck) => !deck.deletedAt)), groups: SummaryDeckGroup[] = [], byDeck = new Map<string, LearningSummary[]>();
  for (const summary of summaries) byDeck.set(summary.deckId, [...byDeck.get(summary.deckId) ?? [], summary]);
  const visit = (deck: Deck, path: string[]) => {
    const own = byDeck.get(deck.id);
    if (own) groups.push({ deckId: deck.id, path, summaries: own });
    for (const child of children.get(deck.id) ?? []) visit(child, [...path, child.name]);
  };
  const root = decks.find((deck) => deck.id === rootDeckId);
  if (root) visit(root, []);
  return groups;
}

/** The summary now holding the draft, whether it still waits for the cloud, and after a conflict the cloud state of the original. */
export interface SavedLearningSummary { saved: LearningSummary; unsynced: boolean; replaced: { id: string; summary: LearningSummary | null } | null }

export async function saveLearningSummary(account: LearningContentAccount, value: unknown): Promise<SavedLearningSummary> {
  const summary = readLearningSummary(value), { document, unsynced, conflict } = await store.save(account, summary);
  return { saved: document ?? summary, unsynced, replaced: conflict ? { id: summary.id, summary: conflict.cloud } : null };
}

export const deleteLearningSummary = store.remove;
export const uploadPendingSummaries = store.uploadPending;
