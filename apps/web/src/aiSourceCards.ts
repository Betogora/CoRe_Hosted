import type { SupabaseClient } from "@supabase/supabase-js";
import * as v from "valibot";
import { postAiRoute } from "#data/aiRouteRequest.ts";
import {
  AI_SOURCE_CARDS_DEADLINE_MS, AI_SOURCE_CARDS_ENDPOINT, AiSourceCardsError, MAX_SOURCE_CARDS_PER_PORTION, MAX_SOURCE_PORTION_CHARS, MAX_SOURCE_PORTION_UNITS,
  MAX_SOURCE_SELECT_CHARS, MAX_SOURCE_SELECT_ITEMS, parseAiSourceCardsRequest, parseAiSourceCardsSuccess, questionKey,
  type AiSourceCardsJob, type AiSourceCardsRequest, type AiSourceStageRequest, type AiSourceStageResult, type GeneratedSourceCard,
} from "#core/aiSourceCardsContract.ts";
import { AI_NOT_IN_PLAN, AI_QUOTA_EXHAUSTED } from "#core/aiQuota.ts";
import { MAX_AI_SOURCE_CHARS, aiSourceCardTarget, aiSourceFileError, type AiSourceCreationDraft, type AiSourceSettings } from "#core/aiSourceCreation.ts";
import { makeId } from "#core/ids.ts";
import { createManualNoteContent, type ManualNoteInput } from "#core/coreModel.ts";
import type { Deck, NoteContent } from "#core/coreTypes.ts";
import type { Database } from "#data/database.types.ts";
import type { TransientSourceDocument } from "./documentModel.ts";
import { escapeCardHtmlText } from "#core/richText.ts";

const MAX_UNIT_CHARS = 4_000;
const MAX_HEADING_CHARS = 80;
/** A paragraph shorter than this joins the next one. */
const MIN_PARAGRAPH_CHARS = 300;
/** Text without blank lines (pasted from word processors) still ends a place at a line break after this size. */
const MAX_LINE_BLOCK_CHARS = 1_200;
const TABLE_ROWS_PER_UNIT = 10;
const CONCURRENT_REQUESTS = 4;
/** Cards one write call formulates, well inside its output budget. */
const ITEMS_PER_WRITE = 12;
const ANALYSIS_SURPLUS = 2.5;
const MIN_ANALYSIS_ITEMS = 3;

/** Errors every further portion would hit the same way; the run stops instead of repeating them. */
const STOPPING_ERROR_CODES = new Set<string>([
  "unauthorized", "auth_unavailable", "network_error", "missing_openrouter_api_key", "openrouter_auth_failed",
  "provider_budget_exhausted", "rate_limited", "no_provider_endpoint", "quota_unavailable", AI_QUOTA_EXHAUSTED, AI_NOT_IN_PLAN,
]);

export interface SourceUnit { label: string; text: string; }
export interface ReadSource { units: SourceUnit[]; notices: string[]; }
export interface SourceCardProposal extends GeneratedSourceCard { id: string; sourceLabels: string[]; }
export interface ProposalDraft { id: string; content: NoteContent; }
type SaveProposal = (input: { deckId: string | null; deckName: string; content: NoteContent; media: Record<string, string> }) => Promise<{ deck: { id: string }; cardIds: string[] } | null>;
export interface AiSourceCardsRunResult {
  proposals: SourceCardProposal[];
  warnings: string[];
  discarded: number;
  /** Places of the source whose analysis or cards failed; the run went on without them. */
  failed: Array<{ range: string; message: string }>;
  /** Cards the order aimed for. */
  target: number;
  /** Cards one order can give from a source of this length. */
  limit: number;
  /** Chosen learning items whose cards were not written. */
  unwritten: number;
  /** Places of the source no call evaluated because the run stopped. */
  unevaluated: string[];
  stopped: { reason: "cancelled" } | { reason: "error"; message: string } | null;
}
export interface AiSourceCardsProgress { stage: "analyze" | "select" | "write"; done: number; total: number }
export type AiSourceCardsRequester = <R extends AiSourceCardsRequest>(request: R, signal: AbortSignal, jobId: string) => Promise<AiSourceStageResult<R>>;

function chunk(text: string, max: number): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const cut = rest.lastIndexOf(" ", max);
    const end = cut > max / 2 ? cut : max;
    parts.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** `prefix` (a table header) heads every part. */
function pushUnits(units: SourceUnit[], label: string, text: string, prefix = "") {
  const parts = chunk(text, MAX_UNIT_CHARS - (prefix ? prefix.length + 1 : 0));
  parts.forEach((part, index) => units.push({ label: parts.length > 1 ? `${label}, Teil ${index + 1}` : label, text: prefix ? `${prefix}\n${part}` : part }));
}

const lineRange = (first: number, last: number) => first === last ? `Zeile ${first}` : `Zeilen ${first}–${last}`;
const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

interface LineBlock { first: number; last: number; lines: string[]; size: number; content: boolean; }

function textUnits(text: string): SourceUnit[] {
  const units: SourceUnit[] = [];
  let heading = "";
  let fenced = false;
  let block: LineBlock | null = null;
  const flush = () => {
    if (block?.content) pushUnits(units, heading ? `${heading} · ${lineRange(block.first, block.last)}` : lineRange(block.first, block.last), block.lines.join("\n"));
    block = null;
  };
  text.replace(/\r\n?/g, "\n").split("\n").forEach((line, index) => {
    const blank = !line.trim();
    const headingMatch = fenced ? null : HEADING.exec(line);
    if (FENCE.test(line)) fenced = !fenced;
    if (headingMatch) flush();
    else if (block && !fenced && (blank ? block.size >= MIN_PARAGRAPH_CHARS : block.size >= MAX_LINE_BLOCK_CHARS)) flush();
    else if (block && !blank && block.size + line.length + 1 > MAX_UNIT_CHARS) flush();
    if (headingMatch) heading = headingMatch[1].length > MAX_HEADING_CHARS ? `${headingMatch[1].slice(0, MAX_HEADING_CHARS - 1).trimEnd()}…` : headingMatch[1];
    if (blank && !block) return;
    block ??= { first: index + 1, last: index + 1, lines: [], size: 0, content: false };
    block.lines.push(line);
    block.size += line.length + 1;
    if (!blank) block.last = index + 1;
    if (!blank && !headingMatch) block.content = true;
  });
  flush();
  return units;
}

function tableUnits(text: string): SourceUnit[] {
  const units: SourceUnit[] = [];
  const [header = "", ...lines] = text.replace(/\r\n?/g, "\n").split("\n");
  const prefix = header.length <= MAX_UNIT_CHARS / 4 ? header : "";
  let block: (LineBlock & { records: number }) | null = null;
  let open = false;
  const flush = () => {
    if (block) pushUnits(units, lineRange(block.first, block.last), block.lines.join("\n"), prefix);
    block = null;
  };
  if (!prefix && lines.some((line) => line.trim())) pushUnits(units, lineRange(1, 1), header);
  lines.forEach((line, index) => {
    if (!open && !line.trim()) return;
    if (!open && block && (block.records === TABLE_ROWS_PER_UNIT || prefix.length + block.size + line.length + 2 > MAX_UNIT_CHARS)) flush();
    block ??= { first: index + 2, last: index + 2, lines: [], size: 0, content: true, records: 0 };
    block.lines.push(line);
    block.size += line.length + 1;
    block.last = index + 2;
    if (!open) block.records += 1;
    // An odd number of quotes opens or closes a quoted cell that continues on the next line.
    if ((line.match(/"/g)?.length ?? 0) % 2) open = !open;
  });
  flush();
  return units;
}

const pdfPagesSchema = v.array(v.looseObject({ pageNumber: v.number(), text: v.string(), textItemCount: v.number() }));

export async function readAiSource(draft: Pick<AiSourceCreationDraft, "sourceMode" | "sourceText" | "file">): Promise<ReadSource> {
  if (draft.sourceMode === "text") return splitAiSource({ fileName: "", text: draft.sourceText, textExtractionStatus: "success", metadata: {} });
  const file = draft.file;
  if (!file) throw new AiSourceCardsError("missing_source", "Wähle eine Datei aus.");
  const fileError = aiSourceFileError(file);
  if (fileError) throw new AiSourceCardsError("invalid_source", fileError);
  const { createDocumentFromFile } = await import("./documentModel.ts");
  return splitAiSource(await createDocumentFromFile(file));
}

export function splitAiSource(document: Pick<TransientSourceDocument, "fileName" | "text" | "textExtractionStatus" | "metadata">): ReadSource {
  if (document.textExtractionStatus === "error") throw new AiSourceCardsError("unreadable_source", "Die Datei konnte nicht gelesen werden. Vielleicht ist sie beschädigt oder mit einem Passwort geschützt.");
  if (document.text.length > MAX_AI_SOURCE_CHARS) throw new AiSourceCardsError("source_too_large", `Der Text ist zu lang (höchstens ${MAX_AI_SOURCE_CHARS.toLocaleString("de-DE")} Zeichen). Nimm einen kürzeren Abschnitt.`);
  const notices: string[] = [];
  let units: SourceUnit[] = [];
  const pages = v.safeParse(pdfPagesSchema, document.metadata.pages);
  if (pages.success) {
    const readable = pages.output.filter((page) => page.textItemCount > 0 && page.text.trim());
    const skipped = pages.output.filter((page) => !readable.includes(page)).map((page) => page.pageNumber);
    if (skipped.length && readable.length) notices.push(`Auf ${skipped.length === 1 ? "Seite" : "den Seiten"} ${skipped.join(", ")} fand CoRe keinen Text. Vielleicht ${skipped.length === 1 ? "ist" : "sind"} sie eingescannt.`);
    for (const page of readable) pushUnits(units, `Seite ${page.pageNumber}`, page.text);
  } else if (document.textExtractionStatus === "success") {
    units = /\.(csv|tsv)$/i.test(document.fileName) ? tableUnits(document.text) : textUnits(document.text);
  }
  if (!units.length) throw new AiSourceCardsError("unreadable_source", "CoRe findet keinen Text. Nimm eine andere Quelle.");
  return { units, notices };
}

export function sourcePortions(units: SourceUnit[]): SourceUnit[][] {
  const portions: SourceUnit[][] = [];
  let current: SourceUnit[] = [];
  let size = 0;
  for (const unit of units) {
    if (current.length && (size + unit.text.length > MAX_SOURCE_PORTION_CHARS || current.length === MAX_SOURCE_PORTION_UNITS)) {
      portions.push(current);
      current = [];
      size = 0;
    }
    current.push(unit);
    size += unit.text.length;
  }
  if (current.length) portions.push(current);
  return portions;
}

const portionRange = (labels: readonly string[]) => labels.length === 1 ? labels[0] : `${labels[0]} bis ${labels[labels.length - 1]}`;
const withIds = (units: readonly SourceUnit[]) => units.map((unit, index) => ({ id: `s${index + 1}`, ...unit }));
const unitIndex = (id: string) => Number(id.slice(1)) - 1;

/** A learning item of the whole source; `units` index the units of the source. */
interface SourceItem { id: string; text: string; weight: 1 | 2 | 3; units: number[] }

/**
 * Items an analysis may name: more than the portion's share of the target, so the selection can still prefer one portion
 * over another, and a few even in a short portion, so a late central chapter can win a target of one.
 */
function analysisCount(target: number, portionChars: number, sourceChars: number) {
  return Math.min(MAX_SOURCE_CARDS_PER_PORTION, Math.ceil(ANALYSIS_SURPLUS * target * portionChars / sourceChars) + MIN_ANALYSIS_ITEMS);
}

/** Splits in source order into requests the selection accepts at once. */
function selectionBatches(items: readonly SourceItem[]) {
  const batches: SourceItem[][] = [[]];
  let chars = 0;
  for (const item of items) {
    const batch = batches[batches.length - 1];
    if (batch.length && (batch.length === MAX_SOURCE_SELECT_ITEMS || chars + item.text.length > MAX_SOURCE_SELECT_CHARS)) { batches.push([]); chars = 0; }
    batches[batches.length - 1].push(item);
    chars += item.text.length;
  }
  return batches;
}

/** Packs the chosen items in source order with the units they cite; an item's units beyond the portion size are left out. */
function writeBatches(items: readonly SourceItem[], units: readonly SourceUnit[]) {
  const batches: Array<{ items: SourceItem[]; units: number[] }> = [];
  let chars = 0;
  for (const item of [...items].sort((a, b) => a.units[0] - b.units[0])) {
    const own: number[] = [];
    for (const index of item.units) if (own.reduce((sum, i) => sum + units[i].text.length, 0) + units[index].text.length <= MAX_SOURCE_PORTION_CHARS) own.push(index);
    const batch = batches[batches.length - 1];
    const added = batch ? own.filter((index) => !batch.units.includes(index)) : own;
    const addedChars = added.reduce((sum, index) => sum + units[index].text.length, 0);
    if (!batch || batch.items.length === ITEMS_PER_WRITE || chars + addedChars > MAX_SOURCE_PORTION_CHARS || batch.units.length + added.length > MAX_SOURCE_PORTION_UNITS) {
      batches.push({ items: [{ ...item, units: own }], units: [...own] });
      chars = own.reduce((sum, index) => sum + units[index].text.length, 0);
      continue;
    }
    batch.items.push({ ...item, units: own });
    batch.units.push(...added);
    chars += addedChars;
  }
  return batches.map((batch) => ({ ...batch, units: batch.units.sort((a, b) => a - b) }));
}

/** Runs `work` for every entry, at most `limit` at a time, and starts none once `stopped` returns true. */
async function inParallel<T>(entries: readonly T[], limit: number, stopped: () => boolean, work: (entry: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, entries.length) }, async () => {
    while (next < entries.length && !stopped()) {
      const index = next++;
      await work(entries[index], index);
    }
  }));
}

/** What a run asks first: one card request for a short source, otherwise one analysis per portion. */
export function sourceCardsPlan(units: SourceUnit[], settings: AiSourceSettings) {
  const sourceChars = units.reduce((sum, unit) => sum + unit.text.length, 0);
  const target = aiSourceCardTarget(sourceChars, settings);
  const portions = sourcePortions(units);
  const direct: AiSourceStageRequest<"cards"> | null = portions.length === 1 ? { stage: "cards", settings, units: withIds(portions[0]), count: Math.min(target, MAX_SOURCE_CARDS_PER_PORTION), items: [] } : null;
  const analyses: AiSourceStageRequest<"analyze">[] = direct ? [] : portions.map((portion) => ({
    stage: "analyze", settings, units: withIds(portion), count: analysisCount(target, portion.reduce((sum, unit) => sum + unit.text.length, 0), sourceChars),
  }));
  return { target, portions, direct, analyses };
}

export async function runAiSourceCards({ units, settings, request, signal, onProgress = () => undefined }: {
  units: SourceUnit[];
  settings: AiSourceSettings;
  request: AiSourceCardsRequester;
  signal: AbortSignal;
  onProgress?: (progress: AiSourceCardsProgress) => void;
}): Promise<AiSourceCardsRunResult> {
  const plan = sourceCardsPlan(units, settings);
  const { portions } = plan;
  const jobId = makeId();
  const limit = plan.direct?.count ?? plan.analyses.reduce((sum, analysis) => sum + analysis.count, 0);
  const result: AiSourceCardsRunResult = { proposals: [], warnings: [], discarded: 0, failed: [], target: plan.target, limit, unwritten: 0, unevaluated: [], stopped: null };
  const addWarnings = (warnings: readonly string[]) => { for (const warning of warnings) if (!result.warnings.includes(warning)) result.warnings.push(warning); };
  const stopped = () => result.stopped !== null || signal.aborted;
  /**
   * `null` when the call failed. A cancellation, a failure every further call would repeat, or any failure without
   * `failure` (the place it leaves out) stops the run.
   */
  async function call<R extends AiSourceCardsRequest>(input: R, failure: string | null): Promise<AiSourceStageResult<R> | null> {
    try {
      return await request(input, signal, jobId);
    } catch (error) {
      if (signal.aborted) { result.stopped ??= { reason: "cancelled" }; return null; }
      const message = error instanceof Error ? error.message : "Die KI ist gerade nicht erreichbar. Versuche es später erneut.";
      if (failure === null || (error instanceof AiSourceCardsError && STOPPING_ERROR_CODES.has(error.code))) result.stopped ??= { reason: "error", message };
      else result.failed.push({ range: failure, message });
      return null;
    }
  }
  const portionRanges = portions.map((portion) => portionRange(portion.map((unit) => unit.label)));
  const evaluated = new Set<number>();
  const fronts = new Set<string>();
  const written: SourceCardProposal[][] = [];
  async function write(batches: ReadonlyArray<{ units: number[]; items: string[] }>) {
    let done = 0;
    onProgress({ stage: "write", done, total: batches.length });
    await inParallel(batches, CONCURRENT_REQUESTS, stopped, async (batch, index) => {
      const batchUnits = batch.units.map((i) => units[i]);
      const input = plan.direct ?? { stage: "cards" as const, settings, units: withIds(batchUnits), count: batch.items.length, items: batch.items };
      const response = await call(input, portionRange(batchUnits.map((unit) => unit.label)));
      onProgress({ stage: "write", done: ++done, total: batches.length });
      if (!response) return;
      if (plan.direct) evaluated.add(0);
      // Batches cannot see each other's questions.
      const fresh = response.cards.filter((card) => {
        const key = questionKey(card.front);
        if (fronts.has(key)) return false;
        fronts.add(key);
        return true;
      });
      result.discarded += response.discarded + response.cards.length - fresh.length;
      written[index] = fresh.map((card) => ({ ...card, id: "", sourceLabels: card.sources.map((id) => batchUnits[unitIndex(id)].label) }));
      addWarnings(response.warnings);
    });
    result.unwritten = batches.reduce((sum, batch, index) => sum + (written[index] ? 0 : batch.items.length), 0);
  }
  const finish = () => {
    result.proposals = written.flat().map((proposal, index) => ({ ...proposal, id: `p${index + 1}` }));
    if (signal.aborted) result.stopped ??= { reason: "cancelled" };
    if (result.stopped) result.unevaluated = portionRanges.filter((range, index) => !evaluated.has(index) && !result.failed.some((failure) => failure.range === range));
    return result;
  };

  if (portions.length === 1) {
    await write([{ units: units.map((_, index) => index), items: [] }]);
    return finish();
  }

  const found: SourceItem[][] = [];
  let analyzed = 0;
  let offset = 0;
  const starts = portions.map((portion) => { const start = offset; offset += portion.length; return start; });
  onProgress({ stage: "analyze", done: 0, total: portions.length });
  await inParallel(portions, CONCURRENT_REQUESTS, stopped, async (portion, index) => {
    const response = await call(plan.analyses[index], portionRanges[index]);
    onProgress({ stage: "analyze", done: ++analyzed, total: portions.length });
    if (!response) return;
    evaluated.add(index);
    addWarnings(response.warnings);
    found[index] = response.items.map((item) => ({ id: "", text: item.text, weight: item.weight, units: item.sources.map((id) => starts[index] + unitIndex(id)).sort((a, b) => a - b) }));
  });
  const items = found.flat().map((item, index) => ({ ...item, id: `i${index + 1}` }));
  if (stopped() || !items.length) return finish();

  // The selection ranks central items first; equal weights keep their source order.
  let candidates = items;
  let selected: SourceItem[] | null = null;
  while (!selected && !stopped()) {
    const batches = selectionBatches(candidates);
    const round: SourceItem[] = [];
    let done = 0;
    onProgress({ stage: "select", done, total: batches.length });
    await inParallel(batches, CONCURRENT_REQUESTS, stopped, async (batch) => {
      const byId = new Map(batch.map((item) => [item.id, item]));
      const ranked = [...batch].sort((a, b) => b.weight - a.weight);
      const response = await call({
        stage: "select", settings, count: Math.min(result.target, batch.length),
        items: ranked.map((item) => ({ id: item.id, text: item.text, weight: item.weight, place: units[item.units[0]].label })),
      }, null);
      onProgress({ stage: "select", done: ++done, total: batches.length });
      if (!response) return;
      round.push(...response.selected.map((id) => byId.get(id)!));
    });
    if (batches.length === 1 || round.length >= candidates.length) selected = round;
    else candidates = items.filter((item) => round.includes(item));
  }
  if (!selected || stopped()) return finish();

  await write(writeBatches(selected, units).map((batch) => ({ units: batch.units, items: batch.items.map((item) => item.text) })));
  return finish();
}

export function describeAiSourceCardsRun(result: AiSourceCardsRunResult): string[] {
  const messages: string[] = [];
  const stopped = result.stopped;
  const unwritten = result.unwritten ? `Die KI hat zu ${result.unwritten.toLocaleString("de-DE")} ${result.unwritten === 1 ? "Lerninhalt" : "Lerninhalten"} keine Karte erstellt.` : "";
  const unevaluated = result.unevaluated.length ? `${result.unevaluated.join("; ")} ${result.unevaluated.length === 1 ? "wurde" : "wurden"} nicht ausgewertet.` : "";
  if (stopped?.reason === "cancelled") messages.push(`Abgebrochen. ${unevaluated} ${unwritten}`.replace(/ +/g, " ").trim());
  if (stopped?.reason === "error") messages.push(`Gestoppt: ${stopped.message} ${unevaluated} ${unwritten}`.replace(/ +/g, " ").trim());
  for (const failure of result.failed) messages.push(`${failure.range} konnte nicht ausgewertet werden: ${failure.message}`);
  if (!stopped && unwritten) messages.push(unwritten);
  if (result.discarded) messages.push(`${result.discarded === 1 ? "1 doppelten oder ungültigen Vorschlag" : `${result.discarded.toLocaleString("de-DE")} doppelte oder ungültige Vorschläge`} entfernt.`);
  if (!stopped && !result.failed.length) {
    if (!result.proposals.length) messages.push("Aus diesem Text sind keine Karten entstanden. Versuche einen anderen Abschnitt.");
    else if (result.proposals.length < result.target) messages.push(`${result.proposals.length.toLocaleString("de-DE")} statt ${result.target.toLocaleString("de-DE")} Karten: ${result.proposals.length >= result.limit ? "Für mehr ist der Text zu kurz." : result.discarded ? "Doppelte oder ungültige Vorschläge entfernt." : "Mehr gibt der Text nicht her."}`);
  }
  return messages;
}

export async function requestAiSourceCards<R extends AiSourceCardsRequest>(request: R, job: AiSourceCardsJob, supabase: SupabaseClient<Database> | null, signal: AbortSignal, fetchImpl: typeof fetch = globalThis.fetch): Promise<AiSourceStageResult<R>> {
  const body = await postAiRoute(AI_SOURCE_CARDS_ENDPOINT, { ...parseAiSourceCardsRequest(request), job }, supabase, {
    fetchImpl, signal, timeoutMs: AI_SOURCE_CARDS_DEADLINE_MS + 5_000,
    fail: (code, message) => new AiSourceCardsError(code, message),
    messages: {
      timeout: "Das hat zu lange gedauert. Versuche es erneut.",
      network: "Die KI ist gerade nicht erreichbar. Versuche es später erneut.",
      failed: "Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut.",
    },
  });
  return parseAiSourceCardsSuccess(body, request);
}

const html = (value: string) => escapeCardHtmlText(value).replace(/\n/g, "<br>");

/** Without `sourceName` the card names no source. */
export function proposalNoteContent(proposal: SourceCardProposal, sourceName: string | null): NoteContent {
  const source = sourceName === null ? [] : [{ name: "Quelle", role: "source" as const, value: html(`${sourceName} · ${proposal.sourceLabels.join("; ")}`) }];
  const explanation = proposal.explanation ? html(proposal.explanation) : "";
  const input: ManualNoteInput = proposal.form === "basic"
    ? { kind: "basic", front: html(proposal.front), back: html(proposal.back), additionalFields: [...explanation ? [{ name: "Erklärung", role: "extra" as const, value: explanation }] : [], ...source] }
    : {
      kind: proposal.form, front: html(proposal.front), back: explanation, additionalFields: source,
      ...proposal.form === "cloze" ? {} : { answerOptions: proposal.options.map((option) => option.text), correctOptionIndices: proposal.options.flatMap((option, index) => option.correct ? [index] : []) },
    };
  return createManualNoteContent(input);
}

/** Without a deck id the first proposal creates the deck. Stops at the first failure and reports how far it came. */
export async function saveProposals(proposals: ProposalDraft[], target: { deckId: string | null; deckName: string }, save: SaveProposal) {
  let deckId = target.deckId;
  let saved = 0;
  let createdCards = 0;
  try {
    for (const proposal of proposals) {
      const result = await save({ deckId, deckName: target.deckName, content: proposal.content, media: {} });
      if (!result) throw new Error("Die Karte konnte nicht gespeichert werden.");
      deckId = result.deck.id;
      saved += 1;
      createdCards += result.cardIds.length;
    }
    return { deckId, saved, createdCards, error: null };
  } catch (error) {
    return { deckId, saved, createdCards, error: error instanceof Error ? error.message : "Die Karte konnte nicht gespeichert werden." };
  }
}

/** Some save errors already end with the retry sentence, which must not appear twice. */
export function partlySavedMessage(saved: number, total: number, error: string | null) {
  const retry = "Versuche es erneut.";
  const reason = error?.endsWith(retry) ? error.slice(0, -retry.length).trim() : error;
  return [`${saved.toLocaleString("de-DE")} von ${total.toLocaleString("de-DE")} gespeichert.`, reason, "Die übrigen sind noch hier.", retry].filter(Boolean).join(" ");
}

/**
 * The deck an adoption attempt stores into: the chosen deck while it exists, otherwise a top-level deck an earlier
 * attempt of this order created (its name may carry a suffix against a sibling of the same name), otherwise none,
 * so the save creates one.
 */
export function adoptionDeckId(decks: readonly Pick<Deck, "id" | "name" | "parentDeckId" | "deletedAt">[], chosenDeckId: string | null, deckName: string, decksBefore: ReadonlySet<string>): string | null {
  const live = decks.filter((deck) => !deck.deletedAt);
  if (chosenDeckId && live.some((deck) => deck.id === chosenDeckId)) return chosenDeckId;
  const key = (value: string) => value.replace(/\s+/g, " ").trim().toLocaleLowerCase("de-DE");
  return live.find((deck) => !decksBefore.has(deck.id) && deck.parentDeckId === null && key(deck.name).startsWith(key(deckName)))?.id ?? null;
}
