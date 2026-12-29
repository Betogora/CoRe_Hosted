import type { AnkiPackage, AnkiPackageMediaFile, AnkiPackageRows, AnkiReviewHistoryEntry } from "./apkgImportInternal.ts";
import type {
  Card,
  ChoiceOption,
  DeckAppearance,
  Note,
  NoteContent,
  NoteField,
  NoteFieldRole,
  NoteSpeech,
  OcclusionMask,
  OcclusionShape,
  RevealPrompt,
  ReviewRating,
  ReviewSchedulerState,
} from "./coreTypes.ts";
import {
  cardStudyFromReviewState,
  clozeOrdinals,
  createNote,
  createReviewState,
  noteContentMediaRefs,
  normalizeTags,
  splitAnkiSystemTags,
} from "./coreModel.ts";
import { closeClozes, nextCloze } from "./clozeSyntax.ts";
import { ankiReviewId, makeId, stableContentHash, stableId } from "./ids.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";
import { sanitizeNoteHtml } from "./htmlSafety.ts";
import { cssMediaNames, hasOwnDesign, needsScript, showsOwnTemplate, SCRIPT_FILES } from "./originalLayout.ts";
import { escapeCardHtmlText } from "./richText.ts";
import { compileSafeTemplate, fieldUses, rubyText, scriptFieldUses, visibleTemplate, type SafeTemplateAstNode } from "./safeTemplate.ts";
import { scheduleWithFsrs } from "./scheduler.ts";
import { sha1DigestHex, sha1HexSync } from "./sha1.ts";

type PackageFacts = Omit<AnkiPackage, keyof AnkiPackageRows | "detected">;

interface TranslatorId { id: string; version: number }
type FieldRole = NoteFieldRole | "consumed";

export interface ImportDeck {
  id: string;
  ankiDeckId: string | null;
  name: string;
  hierarchyPath: string[];
  parentDeckId: string | null;
  /** Absent for Anki imports, which carry no deck appearance. */
  appearance?: DeckAppearance;
}

export interface ImportReviewEvent {
  id: string;
  cardId: string;
  rating: ReviewRating;
  answeredAt: string;
  responseTimeMs: number | null;
  schedulerBefore: unknown;
  schedulerAfter: unknown;
  flags: Record<string, unknown>;
}

/** Invisible Anki template per note type, kept so improved translators can re-translate imports. */
export interface NoteTypeSource {
  id: string;
  ankiNotetypeId: string;
  name: string;
  translator: TranslatorId;
  kind: number;
  originalStockKind: number;
  css: string;
  fields: Array<{ name: string; ordinal: number; tag?: number | null }>;
  templates: Array<{ name: string; ordinal: number; front: string; back: string; targetDeckId: string | null }>;
  config: unknown;
  /** SHA-1 by name of the template's own files, once for all of its notes. Imports before that kept them with each note. */
  media?: Record<string, string>;
}

/** Raw Anki field values of an imported note (media names already canonical), the input of any re-translation. */
export interface NoteSource {
  noteId: string;
  noteTypeSourceId: string;
  fields: string[];
}

type StudyMigration = "fsrs-memory-state" | "revlog-replay" | "classic-state" | "new";

export interface ApkgNotetypeReport {
  ankiNotetypeId: string;
  name: string;
  translator: TranslatorId;
  notes: number;
  cards: number;
  /** Notes that only became a plain field list because the translator's result was invalid. */
  fallbackNotes: number;
  /** Notes without any displayable field; they are skipped. */
  untranslatableNotes: number;
  fieldRoles: Record<string, FieldRole>;
  /** Fields that keep no visible role in the review and remain editor-only notes. */
  unmappedFields: string[];
  /** Of those, the ones that never touch a review, as no template names them. */
  editorOnlyFields: string[];
  addedCards: number;
  droppedCards: number;
  missingMedia: string[];
  study: Record<StudyMigration, number>;
  layout: "original" | "core";
}

export interface ApkgImportWarning {
  message: string;
  /** Names of the note types it comes from. */
  notetypes: string[];
}

export interface ApkgTranslationReport {
  packageFormat: string;
  mediaFormat: string;
  detected: { decks: number; notes: number; cards: number; reviewEvents: number };
  imported: { decks: number; notes: number; cards: number; mediaFiles: number; reviewEvents: number };
  notetypes: ApkgNotetypeReport[];
  /** Cards CoRe derives from the content although the package has none, e.g. after deleted Anki cards. */
  addedCards: number;
  /** Anki cards whose prompt no longer exists in the translated content. */
  droppedCards: number;
  reviewHistory: { skipped: number; unmapped: number; duplicates: number };
  missingMedia: string[];
  warnings: ApkgImportWarning[];
  errors: string[];
}

export interface ApkgImportGraph {
  decks: ImportDeck[];
  notes: Note[];
  cards: Card[];
  mediaFiles: AnkiPackageMediaFile[];
  reviewEvents: ImportReviewEvent[];
  noteTypeSources: NoteTypeSource[];
  noteSources: NoteSource[];
  report: ApkgTranslationReport;
}

interface NotetypePlan {
  translator: TranslatorId;
  fieldRoles: Record<string, FieldRole>;
  promptKey(ordinal: number): string;
  /** Media whose text the content needs (Image Occlusion Enhanced mask SVGs); read before the translation. */
  maskMedia?(values: string[]): string[];
  /**
   * Untrusted content candidate validated by createNote; null when the note does not fit the translator.
   * `maskSvgs` holds the texts of `maskMedia` and is missing when the package media are unavailable.
   */
  content(values: string[], maskSvgs?: ReadonlyMap<string, string>): Omit<NoteContent, "tags"> | null;
  /** Takes the notes that `content` refuses. */
  otherwise?: NotetypePlan;
}

function translateValues(plan: NotetypePlan, values: string[], maskSvgs?: ReadonlyMap<string, string>): { content: Omit<NoteContent, "tags">; plan: NotetypePlan } | null {
  const content = plan.content(values, maskSvgs);
  return content ? { content, plan } : plan.otherwise ? translateValues(plan.otherwise, values) : null;
}

interface AnkiModel {
  name: string;
  kind: number;
  originalStockKind: number;
  css: string;
  fields: string[];
  /** Anki's field tags; image occlusion finds its fields by tag, not by position. */
  fieldTags: Array<number | null>;
  templates: Array<{ ordinal: number; name: string; front: string; back: string; targetDeckId: string | null }>;
  config: unknown;
}

const BASIC = { id: "anki-basic", version: 2 };
const CLOZE = { id: "anki-cloze", version: 3 };
const IMAGE_OCCLUSION = { id: "anki-image-occlusion", version: 7 };
const IMAGE_OCCLUSION_ENHANCED = { id: "image-occlusion-enhanced", version: 4 };
const MULTIPLE_CHOICE = { id: "multiple-choice-for-anki", version: 3 };
const ANKING = { id: "anking", version: 6 };
const GENERIC = { id: "generic", version: 11 };
const FIELD_LIST = { id: "field-list", version: 6 };
const DAY_MS = 86_400_000;

/** Null for a time beyond year 9999: some generators write milliseconds or arbitrary numbers into Anki's seconds. */
function ankiDate(milliseconds: number): string | null {
  return milliseconds > 0 && milliseconds < Date.UTC(10_000, 0) ? new Date(milliseconds).toISOString() : null;
}

function plainText(html: string): string {
  return html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "").replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;/g, "'").replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ").trim();
}

function hasContent(html: string): boolean {
  return plainText(html).length > 0 || /<(?:img|audio|video|svg|iframe)\b|\[sound:/i.test(html);
}

function firstImageSource(html: string): string {
  const match = html.match(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  return match ? decodeHtmlEntities(match[1] ?? match[2] ?? match[3] ?? "").trim() : "";
}

const runsScripts = (model: AnkiModel, translator: TranslatorId) => showsOwnTemplate(translator.id) && model.templates.some(needsScript);

/**
 * The package's own scripts and stylesheets, by Anki convention with a leading `_`: their text names further files. A
 * damaged one ends the import only where a card uses it, as any other file does.
 */
async function scriptFiles(files: AnkiPackageMediaFile[]): Promise<Map<string, string>> {
  const found = files.filter((file) => /^_.*\.(?:js|css|json)$/i.test(file.name));
  return new Map(await Promise.all(found.map(async (file) => [file.name, await file.readBytes().then((bytes) => new TextDecoder().decode(bytes), () => "")] as const)));
}

/** Every `_`-prefixed file whose name stands in the note type or in one of the scripts and stylesheets it uses. */
function scriptMediaNames(model: AnkiModel, files: AnkiPackageMediaFile[], texts: ReadonlyMap<string, string>): string[] {
  const names = files.map((file) => file.name).filter((name) => name.startsWith("_"));
  const used = new Set<string>();
  const pending = [model.css + model.templates.map((template) => template.front + template.back).join("")];
  for (let text = pending.pop(); text !== undefined; text = pending.pop()) {
    for (const name of names) {
      if (used.has(name) || !text.includes(name)) continue;
      used.add(name);
      pending.push(texts.get(name) ?? "");
    }
  }
  return [...used];
}

/**
 * Template media of a note type: `_`-prefixed files, by Anki convention, that its template HTML and, for the original
 * layout, its CSS name. A name may hold fields, as in `_flag-{{Country}}.svg`.
 */
function layoutMediaNames(model: AnkiModel, withCss: boolean): string[] {
  const html = model.templates.flatMap((template) => [...`${template.front}${template.back}`.matchAll(/\ssrc\s*=\s*(?:"([^"]+)"|'([^']+)')/gi)].map((match) => match[1] ?? match[2]));
  return [...new Set([...(withCss ? cssMediaNames(model.css) : []), ...html].map((name) => name.trim()).filter((name) => name.startsWith("_")))];
}

const filledMediaName = (name: string, model: AnkiModel, values: string[]) =>
  name.replace(/\{\{([^}]*)\}\}/g, (_match, field: string) => plainText(values[model.fields.indexOf(field.split(":").at(-1)!.trim())] ?? ""));

/** Old templates may switch to `<%Field%>`, which Anki still reads beside its own braces. */
const templateText = (source: unknown) => {
  const text = String(source ?? "");
  return text.includes("{{=<% %>=}}") ? text.replaceAll("{{=<% %>=}}", "").replace(/<%([^%]*)%>/g, "{{$1}}") : text;
};

function normalizeModel(raw: any): AnkiModel {
  const config = raw?.config ?? {};
  const fields = [...(Array.isArray(raw?.flds) ? raw.flds : [])].sort((left, right) => Number(left.ord ?? 0) - Number(right.ord ?? 0));
  const templates = [...(Array.isArray(raw?.tmpls) ? raw.tmpls : [])].sort((left, right) => Number(left.ord ?? 0) - Number(right.ord ?? 0));
  return {
    name: String(raw?.name ?? "Unbekannter Notiztyp"),
    kind: Number(config.kind ?? raw?.type ?? 0),
    originalStockKind: Number(config.originalStockKind ?? raw?.originalStockKind ?? 0),
    css: String(config.css ?? raw?.css ?? ""),
    fields: fields.map((field, index) => String(field.name ?? `Feld ${index + 1}`)),
    fieldTags: fields.map(({ tag }) => tag == null || !Number.isFinite(Number(tag)) ? null : Number(tag)),
    templates: templates.map((template, index) => ({
      ordinal: Number(template.ord ?? index),
      name: String(template.name ?? `Karte ${index + 1}`),
      front: templateText(template.qfmt),
      back: templateText(template.afmt),
      targetDeckId: template.did == null ? null : String(template.did),
    })),
    config: jsonSafe(config),
  };
}

function jsonSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value ?? null, (_key, item) => typeof item === "bigint" ? String(item) : item instanceof Uint8Array ? undefined : item));
}

function fieldId(ordinal: number) {
  return `f${ordinal}`;
}
const fieldOrdinal = (id: string) => Number(id.slice(1));

function contentFields(model: AnkiModel, roles: Record<string, FieldRole>, values: string[], transform: (ordinal: number, html: string) => string = (_ordinal, html) => html): NoteField[] {
  return model.fields.flatMap((name, ordinal) => {
    const role = roles[name];
    return role === "consumed" ? [] : [{ id: fieldId(ordinal), name, role, html: transform(ordinal, values[ordinal] ?? "") }];
  });
}

interface TemplateRef {
  ordinal: number;
  filters: string[];
  conditions: number[];
  /** Fields of the enclosing `{{^Field}}` sections, which must be empty. */
  negations: number[];
  answerSide: boolean;
  /** Inside a `{{#Field}}` section with a button, i.e. only shown on demand. */
  behindButton: boolean;
  /** Inside an element hidden with `display:none` until a control reveals it. */
  hidden: boolean;
  /** Static text on the same line before and after the field, and the line above it. */
  line: { before: string; after: string; previous: string };
  /** `href="…{{Field}}…"`: the field holds a link target, or only a part of one after a fixed address. */
  href: "target" | "part" | null;
}

const BLOCK_BREAK = /<(?:br|p|hr|li|tr|table|h[1-6])\b[^>]*>|<\/(?:p|li|tr|table|h[1-6])>/i;
// Note-type metadata keeps its role wherever the template shows it, e.g. in a header on both sides.
const METADATA_FIELD = /^(?:note ?id|ankihub[_ ]?id|guid|date[- ]?stamp|id \(hidden\))$/i;
const SOURCE_FIELD = /^(?:sources?|quellen?)$|\b(?:amboss|links?|url)\b/i;
const EXTRA_FIELD = /^(?:back )?extra$/i;

function withoutScripts(source: string) {
  return source.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, "");
}

/** Visible template text without buttons and links, which are Anki controls rather than card text. */
function staticText(html: string) {
  return plainText(decodeHtmlEntities(html.replace(/<(button|a)\b[\s\S]*?<\/\1>/gi, " "))).replace(/\u200b/g, "").trim();
}

const LEADING_SEPARATOR = /^[\s·•|/,;–—-]+/;

function analyzeTemplate(source: string, model: AnkiModel) {
  const fields = model.fields.map((name, ordinal) => ({ id: fieldId(ordinal), name }));
  const { ast } = compileSafeTemplate(withoutScripts(source), fields);
  // Text outside of tags and the fields inside one, so attribute values such as `data-x="{{Field}}"` never count as card text.
  const visibleText = new Map<SafeTemplateAstNode, string>();
  const inTag = new Set<SafeTemplateAstNode>();
  let insideTag = false;
  const scan = (nodes: SafeTemplateAstNode[]) => nodes.forEach((node) => {
    if (node.kind === "conditional") scan(node.children);
    else if (node.kind === "field" && insideTag) inTag.add(node);
    else if (node.kind === "text") {
      const end = insideTag ? node.value.indexOf(">") : -1;
      if (insideTag && end < 0) { visibleText.set(node, ""); return; }
      const rest = node.value.slice(end + 1);
      const open = rest.search(/<[^>]*$/);
      insideTag = open >= 0;
      visibleText.set(node, insideTag ? rest.slice(0, open) : rest);
    }
  });
  scan(ast.nodes);
  const refs: TemplateRef[] = [];
  let answerSide = false;
  const visit = (nodes: SafeTemplateAstNode[], conditions: number[], negations: number[], buttons: number[]) => {
    nodes.forEach((node, index) => {
      if (node.kind === "text") {
        if (/<hr\b[^>]*\bid\s*=\s*["']?answer\b/i.test(node.value)) answerSide = true;
      } else if (node.kind === "front-side") {
        answerSide = true;
      } else if (node.kind === "conditional") {
        const ordinal = model.fields.indexOf(node.sourceName);
        const button = node.children.some((child) => child.kind === "text" && /<button\b|\sonclick\s*=/i.test(child.value));
        visit(node.children, node.inverted || ordinal < 0 ? conditions : [...conditions, ordinal], node.inverted && ordinal >= 0 ? [...negations, ordinal] : negations, button ? [...buttons, ordinal] : buttons);
      } else {
        const ordinal = model.fields.indexOf(node.sourceName);
        if (ordinal < 0) return;
        const previous = nodes[index - 1]?.kind === "text" ? (nodes[index - 1] as { value: string }).value : "";
        const address = /\shref\s*=\s*["']([^"']*)$/i.exec(previous);
        const href = !address ? null : address[1].trim() ? "part" : "target";
        // Other attributes only style the card; `src` keeps showing the field until image sources are translated.
        if (inTag.has(node) && !href && !/\ssrc\s*=\s*["']?[^"'<>]*$/i.test(previous)) return;
        const before = visibleText.get(nodes[index - 1]) ?? "";
        const after = visibleText.get(nodes[index + 1]) ?? "";
        refs.push({
          ordinal,
          filters: node.filters,
          conditions,
          negations,
          answerSide,
          behindButton: buttons.includes(ordinal),
          hidden: /<[a-z][^>]*display\s*:\s*none/i.test(previous.slice(previous.lastIndexOf("</") + 1)),
          line: {
            before: staticText(before.split(BLOCK_BREAK).at(-1)!).replace(LEADING_SEPARATOR, ""),
            after: staticText(after.split(BLOCK_BREAK)[0]),
            previous: before.split(BLOCK_BREAK).slice(0, -1).map(staticText).filter(Boolean).at(-1) ?? "",
          },
          href,
        });
      }
    });
  };
  visit(ast.nodes, [], [], []);
  return { refs, hasAnswerMarker: answerSide };
}

const fieldNames = (uses: string[]) => new Set(uses.map((use) => use.slice(2, -2).split(":").at(-1)!.trim()));

/** The fields only a script names; one that also fills an attribute, such as a colour, is no text there either. */
function scriptedFieldNames(model: AnkiModel): Set<string> {
  const source = templateSource(model);
  const elsewhere = fieldNames(fieldUses(source.replace(/<script\b[\s\S]*?<\/script>/gi, "")));
  return new Set([...fieldNames(scriptFieldUses(source))].filter((name) => !elsewhere.has(name)));
}

/** The `note` fields no template names: a named one steers the card as a condition, in a script or in a tag, or stands on it. */
function editorOnlyFields(model: AnkiModel, roles: Record<string, FieldRole>): string[] {
  const named = fieldNames((templateSource(model).match(/\{\{[^{}]+\}\}/g) ?? []).map((tag) => tag.replace(/^\{\{\s*[#^/]/, "{{")));
  return model.fields.filter((name) => roles[name] === "note" && !named.has(name.trim()));
}

/** A field that only sets something for a script, such as `Shuffle: true`, holds no content of the note. */
const withoutSwitches = (fields: NoteField[], scripted: ReadonlySet<string>) => fields.map((field) =>
  field.role === "extra" && scripted.has(field.name) && /^(?:true|false|yes|no|on|off|[yn])$/i.test(plainText(field.html)) ? { ...field, role: "note" as const } : field);

const isHint = (ref: TemplateRef) => ref.filters.includes("hint");
const isTypeIn = (ref: TemplateRef) => ref.filters.includes("type");
const ttsLanguage = (ref: TemplateRef) => ref.filters.find((filter) => filter.startsWith("tts "))?.split(/\s+/)[1]?.replace("_", "-") ?? null;
const isDisplayed = (ref: TemplateRef) => !isHint(ref) && !isTypeIn(ref) && ttsLanguage(ref) === null && !ref.href && !ref.behindButton;

/** `folding` lets folded fields of a front be hints below its open ones; a note that fills none of those asks with the folded ones. */
function genericPlan(model: AnkiModel, translator: TranslatorId, promptKey: (ordinal: number) => string, folding = true): NotetypePlan {
  const cloze = model.kind === 1;
  const roles: Record<string, FieldRole> = {};
  const assign = (ordinal: number, role: NoteFieldRole) => { roles[model.fields[ordinal]] ??= role; };
  const templatePrompts: RevealPrompt[] = [];
  const speech = new Map<number, string>();
  const rubyModes = new Map<number, "furigana" | "kana" | "kanji">();
  const concealed = new Set<string>();
  const folds = new Set<number>();
  /** Per front with folded fields: those and the open ones above them. */
  const folded: { open: number[]; below: number[] }[] = [];
  /** By the field that asks: the fields a script picks from, in order. */
  const substitutes = new Map<number, number[]>();
  // What only a script writes onto the card follows the answer, as other concealed fields do. The known types name no
  // content there, only switches such as AnKing's `One by one`.
  const scriptedFields = translator === GENERIC ? scriptedFieldNames(model) : new Set<string>();
  /** The fields behind `{{cloze:}}`, those of the front first. */
  const deletions = { front: new Set<number>(), back: new Set<number>() };
  model.fields.forEach((name, ordinal) => {
    if (METADATA_FIELD.test(name.trim())) assign(ordinal, "note");
    else if (SOURCE_FIELD.test(name.trim())) assign(ordinal, "source");
    else if (EXTRA_FIELD.test(name.trim())) assign(ordinal, "extra");
  });

  for (const template of model.templates) {
    const front = analyzeTemplate(template.front, model);
    // A front without any field of its own names them in a script or, failing that, in an attribute; a class or style holds no text.
    if (!front.refs.length) front.refs = analyzeTemplate(scriptFieldUses(template.front).join(" "), model).refs;
    if (!front.refs.length) front.refs = analyzeTemplate(fieldUses(template.front.replace(/\s(?:class|style)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "")).join(" "), model).refs;
    const back = analyzeTemplate(template.back, model);
    const frontOrdinals = new Set(front.refs.map((ref) => ref.ordinal));
    for (const ref of [...front.refs, ...back.refs]) {
      const language = ttsLanguage(ref);
      if (language) speech.set(ref.ordinal, language);
      const ruby = ref.filters.find((filter): filter is "furigana" | "kana" | "kanji" => filter === "furigana" || filter === "kana" || filter === "kanji");
      // Ruby text holds both parts, so a field shown in two ways loses neither.
      if (ruby) rubyModes.set(ref.ordinal, (rubyModes.get(ref.ordinal) ?? ruby) === ruby ? ruby : "furigana");
      if (isHint(ref)) assign(ref.ordinal, "hint");
      if (ref.href === "target") assign(ref.ordinal, "source");
    }
    for (const ref of front.refs) if (ref.behindButton) assign(ref.ordinal, "hint");
    const asksWith = (ordinal: number) => roles[model.fields[ordinal]] === undefined || roles[model.fields[ordinal]] === "prompt" || roles[model.fields[ordinal]] === "answer";
    // The text with the deletions asks, also under a name such as "Extra" or behind `{{type:cloze:}}`.
    const clozeRefs = cloze ? front.refs.filter((ref) => ref.filters.includes("cloze")) : [];
    if (clozeRefs.length && !clozeRefs.some((ref) => isDisplayed(ref) && asksWith(ref.ordinal))) roles[model.fields[clozeRefs[0].ordinal]] = "prompt";
    for (const [side, refs] of [["front", front.refs], ["back", back.refs]] as const) for (const ref of refs) if (cloze && ref.filters.includes("cloze")) deletions[side].add(ref.ordinal);
    const ordinals = (html: string) => new Set(analyzeTemplate(html, model).refs.map((ref) => ref.ordinal));
    const shown = visibleTemplate(template.front, model.css, template.ordinal);
    const visible = ordinals(shown);
    const candidates = front.refs.filter((ref) => isDisplayed(ref) && asksWith(ref.ordinal));
    const unfolded = folding && /<details\b/i.test(shown) ? ordinals(shown.replace(/<details\b(?![^>]*\sopen\b)[\s\S]*?<\/details>/gi, "")) : visible;
    // Fields only a script or a control reveals may hold the answer. When a script builds the whole front from them, the
    // cloze text asks, otherwise the first one that the back does not show as the solution.
    const hidden = candidates.filter((ref) => !visible.has(ref.ordinal));
    // Folded fields are hints below another one, which a script may have to show.
    const open = candidates.filter((ref) => unfolded.has(ref.ordinal));
    const displayed = open.length || hidden.length ? open : candidates;
    const below = candidates.filter((ref) => visible.has(ref.ordinal) && !displayed.includes(ref)).map((ref) => ref.ordinal);
    for (const ordinal of below) folds.add(ordinal);
    if (below.length) folded.push({ open: displayed.map((ref) => ref.ordinal), below });
    for (const ref of hidden) concealed.add(model.fields[ref.ordinal]);
    const clozeText = hidden.filter((ref) => ref.filters.includes("cloze"));
    const solution = hidden.length ? ordinals(visibleTemplate(template.back, model.css, template.ordinal)) : new Set<number>();
    const unsolved = hidden.filter((ref) => !solution.has(ref.ordinal));
    const revealed = (unsolved.length ? unsolved : hidden).sort((left, right) => left.ordinal - right.ordinal);
    const scripted = clozeText.length ? clozeText : revealed.slice(0, 1);
    // As in Anki, any filled field on the front makes a card: a front of only `tts:`, `hint:` or extra fields asks with them.
    const asking = [displayed, scripted, front.refs.filter((ref) => !ref.href && !isTypeIn(ref))].find((refs) => refs.length) ?? [];
    // Speech that stands in for an empty question field, as in `{{Audio}}{{^Audio}}{{tts de_DE:Word}}{{/Audio}}`, asks as well.
    const spoken = front.refs.filter((ref) => ttsLanguage(ref) !== null && ref.negations.some((ordinal) => asking.some((other) => other.ordinal === ordinal)));
    const question = [...new Set([...asking, ...spoken].map((ref) => ref.ordinal))];
    if (!displayed.length) for (const ordinal of question) roles[model.fields[ordinal]] = "prompt";
    const typeIn = front.refs.find(isTypeIn)?.ordinal ?? null;
    const answerRefs = back.refs.filter((ref) => !isHint(ref) && ttsLanguage(ref) === null && !ref.href
      && (back.hasAnswerMarker ? ref.answerSide : !frontOrdinals.has(ref.ordinal) || (!visible.has(ref.ordinal) && solution.has(ref.ordinal))));
    for (const ordinal of question) assign(ordinal, "prompt");
    for (const ref of answerRefs) assign(ref.ordinal, cloze || ref.behindButton || ref.hidden ? "extra" : "answer");
    const answer = [...new Set(answerRefs.map((ref) => ref.ordinal))].filter((ordinal) => !question.includes(ordinal));
    if (cloze || question.length === 0) continue;
    // Only fields of one series, such as `Bild 1` and `Bild 2`: another one may hold the solution.
    const series = (ref: TemplateRef) => model.fields[ref.ordinal].replace(/\d+/g, "");
    const alike = displayed.length ? [] : revealed.filter((ref) => series(ref) === series(revealed[0]));
    if (alike.length > 1) substitutes.set(alike[0].ordinal, alike.map((ref) => ref.ordinal));
    // A front that is entirely wrapped in `{{#Field}}` only exists when that field is filled, one wrapped in
    // `{{^Field}}` only when it is empty; a prompt holds one of the two, and the filled condition wins.
    const enclosing = (of: (ref: TemplateRef) => number[]) => displayed.length
      ? [...new Set(of(displayed[0]))].filter((ordinal) => (question.length > 1 || question[0] !== ordinal) && displayed.every((ref) => of(ref).includes(ordinal)))
      : [];
    const required = enclosing((ref) => ref.conditions);
    const forbidden = enclosing((ref) => ref.negations);
    // Static text on the line of a question field becomes the instruction, with `…` for the field;
    // otherwise a question line directly above the first field, such as "Blickdiagnose?".
    const line = displayed.find((ref) => ref.line.before)?.line;
    const heading = /[?:]$/.test(displayed[0]?.line.previous ?? "") ? displayed[0].line.previous : "";
    templatePrompts.push({
      key: promptKey(template.ordinal),
      name: template.name,
      instruction: line ? `${line.before} …${line.after}`.replace(/\s+/g, " ").trim() : heading,
      questionFieldIds: question.map(fieldId),
      answerFieldIds: answer.filter((ordinal) => roles[model.fields[ordinal]] === "answer" || roles[model.fields[ordinal]] === "prompt").map(fieldId),
      requires: required.length ? { mode: "all", fieldIds: required.map(fieldId) } : forbidden.length ? { mode: "none", fieldIds: forbidden.map(fieldId) } : null,
      typeInFieldId: typeIn === null ? null : fieldId(typeIn),
    });
    if (typeIn !== null) assign(typeIn, "answer");
  }
  model.fields.forEach((name, ordinal) => assign(ordinal, folds.has(ordinal) ? "hint" : concealed.has(name) || speech.has(ordinal) || scriptedFields.has(name) ? "extra" : "note"));
  const original = hasOwnDesign(model.css) || model.templates.some(needsScript);
  const transform = (ordinal: number, source: string) => {
    const html = original || !/\sstyle\s*=/i.test(source) ? source : sanitizeNoteHtml(source);
    const ruby = rubyModes.get(ordinal);
    return ruby ? rubyText(html, ruby) : html;
  };
  return {
    translator,
    fieldRoles: roles,
    promptKey,
    content: (values) => {
      const filled = (ordinals: number[]) => ordinals.some((ordinal) => hasContent(values[ordinal] ?? ""));
      if (!cloze && folded.some(({ open, below }) => open.length && !filled(open) && filled(below))) return null;
      const fields = contentFields(model, roles, values, transform);
      // Of several fields a script picks from, the first filled one asks.
      const asking = (ordinal: number) => filled([ordinal]) ? ordinal : substitutes.get(ordinal)?.find((other) => filled([other])) ?? ordinal;
      const prompts = templatePrompts.map((prompt) => ({
        ...prompt,
        questionFieldIds: prompt.questionFieldIds.map((id) => fieldId(asking(fieldOrdinal(id)))),
        typeInFieldId: prompt.typeInFieldId && filled([fieldOrdinal(prompt.typeInFieldId)]) ? prompt.typeInFieldId : null,
      }));
      // Anki makes a card for every deletion in these fields, also in one called "Extra" or "Quelle", and of the back alone.
      const asked = new Set(fields.flatMap((field) => field.role === "prompt" ? clozeOrdinals(field.html) ?? [] : []));
      for (const side of ["front", "back"] as const) for (const ordinal of deletions[side]) {
        const field = fields.find((item) => item.id === fieldId(ordinal))!;
        const numbers = field.role === "prompt" ? [] : clozeOrdinals(field.html) ?? [];
        if (!numbers.length || (side === "back" && numbers.every((number) => asked.has(number)))) continue;
        field.role = "prompt";
        for (const number of numbers) asked.add(number);
      }
      for (const ordinal of substitutes.keys()) if (!filled([ordinal])) for (const field of fields) if (field.id === fieldId(asking(ordinal))) field.role = "prompt";
      return {
        schemaVersion: 1,
        fields: cloze ? withoutSwitches(fields, scriptedFields) : fields,
        interaction: cloze ? { kind: "cloze" } : { kind: "reveal", prompts },
        speech: [...speech].map(([ordinal, language]): NoteSpeech => ({ fieldId: fieldId(ordinal), language })),
      };
    },
    ...(!cloze && folds.size && { otherwise: genericPlan(model, translator, promptKey, false) }),
  };
}

/** Last resort so no note is lost: the first filled field asks, the remaining fields answer. */
function fieldListContent(model: AnkiModel, values: string[], ordinals: number[]): Omit<NoteContent, "tags"> {
  const question = values.findIndex(hasContent);
  return {
    schemaVersion: 1,
    fields: model.fields.map((name, ordinal) => ({ id: fieldId(ordinal), name, role: ordinal === question ? "prompt" : "answer", html: values[ordinal] ?? "" })),
    interaction: {
      kind: "reveal",
      prompts: ordinals.map((ordinal) => ({
        key: `anki-${ordinal}`,
        name: model.templates.find((template) => template.ordinal === ordinal)?.name ?? `Karte ${ordinal + 1}`,
        instruction: "",
        questionFieldIds: [fieldId(Math.max(0, question))],
        answerFieldIds: model.fields.map((_name, index) => index).filter((index) => index !== question).map(fieldId),
        requires: null,
        typeInFieldId: null,
      })),
    },
    speech: [],
  };
}

function fieldByName(model: AnkiModel, pattern: RegExp): number {
  return model.fields.findIndex((name) => pattern.test(name.trim()));
}

function templateSource(model: AnkiModel) {
  return model.templates.map((template) => `${template.front}\n${template.back}`).join("\n");
}

/** The options of one field: `a) A|b) B`, `A||B` or one per line, without labels in order. Empty when it is unclear where one begins or which letter it has. */
function splitOptions(html: string): string[] {
  const split = (separator: string | RegExp) => html.split(separator).map((part) => part.trim()).filter(hasContent);
  const lines = split(/<br\b[^>]*>|<\/?(?:div|p|li|ul|ol)\b[^>]*>|\n/i);
  const rows = lines.map((line, index) => index < lines.length - 1 ? line.replace(/\|$/, "") : line);
  const separated = lines.slice(0, -1).every((line) => line.endsWith("|"));
  const parts = (html.includes("||") ? split("||") : lines.length < 2 ? split("|") : separated ? rows : lines)
    .map((part) => /^<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]*)<\/summary>\s*<\/details>$/i.exec(part)?.[1] ?? part);
  if (!html.includes("||") && parts.some((part) => part.includes("|"))) return [];
  const label = /^((?:<[^>]*>|\s)*)([a-z])(?:\s?[).:]\s*|(?=<\/span>))/i;
  const letters = parts.map((part) => label.exec(part)?.[2].toLowerCase());
  // A single one, as in `A. Einstein`, belongs to its option.
  if (letters.filter(Boolean).length > 1 && letters.some((letter, index) => letter && letter.charCodeAt(0) !== 97 + index)) return [];
  const unlabeled = parts.map((part) => part.replace(label, "$1"));
  return letters.every(Boolean) && unlabeled.every(hasContent) ? unlabeled : parts;
}

/** An order of its own per note, never the source's, whose first option is always the correct one. */
function mixed<Option extends { html: string }>(options: Option[]): Option[] {
  const list = stableContentHash(options);
  const rank = ({ html }: Option) => stableContentHash([html, list]);
  return options.map((option) => ({ option, rank: rank(option) })).sort((left, right) => left.rank < right.rank ? -1 : 1).map(({ option }) => option);
}

/**
 * Community quiz types whose script builds the options: a field per option or one for all. The correct ones are named by
 * letter or number, flagged in a field per option, or come first in the source.
 */
function letteredChoicePlan(model: AnkiModel): NotetypePlan | null {
  const question = fieldByName(model, /^(?:question|frage|front|stem)(?:[ _]?text)?$/i);
  const answer = fieldByName(model, /^(?:ans|answers?|correct(?:[ _]?(?:answers?|options?))?|antwort|lösung(?:sbuchstabe)?|richtig(?:e[ _](?:antwort(?:en)?|option(?:en)?|lösung(?:en)?))?)$/i);
  const numberedOptions = model.fields.flatMap((name, ordinal) => {
    const label = /^(?:(?:option|choice|antwort|answer)[ _]?([a-rt-z]|\d+)(?:[ _]?\([a-z]\))?|([a-h])\)?)$/i.exec(name.trim())?.slice(1).find(Boolean)?.toLowerCase();
    return label ? [{ ordinal, label }] : [];
  });
  // A series without its first option, as in `Answer, Answer 2, Answer 3`, holds spellings of one answer.
  const options = numberedOptions.some(({ label }) => label === "1" || label === "a") ? numberedOptions.map(({ ordinal }) => ordinal) : [];
  const list = options.length > 1 ? -1 : fieldByName(model, /^(?:options?|choices?|optionen|antworten|选项)$/i);
  const flags = !options.length ? [] : numberedOptions.map(({ label }) => fieldByName(model, new RegExp(`^(?:is[ _-]?)?(?:correct|richtig)(?:[ _-]?(?:answer|option|antwort))?[ _-]?${label}$`, "i")));
  const flagged = answer < 0 && flags.length > 1 && flags.every((ordinal) => ordinal >= 0);
  const firstCorrect = answer < 0 && list >= 0 && /\bid\s*=\s*["']?multiple-choice-choices\b/i.test(model.templates[0]?.front ?? "");
  if (model.templates.length !== 1 || question < 0 || (answer < 0 && !flagged && !firstCorrect) || (options.length < 2 && list < 0) || !needsScript(model.templates[0])) return null;
  const { front } = model.templates[0];
  const scripts = (front.match(/<script\b[\s\S]*?<\/script>/gi) ?? []).join("");
  // Numbers for the parts of one field may count from 0; a script that subtracts one, or adds one to an index, counts from 1.
  const numbered = list < 0 || /(?:parseInt|Number)\([^;\n]*\)\s*-\s*1\b|\b(?:parseInt|Number)\((?:i|idx|index)\)\s*\+\s*1\b/.test(front);
  // A field written into a script string has its backslashes doubled there.
  const inString = list >= 0 && [`"{{${model.fields[list]}}}"`, `'{{${model.fields[list]}}}'`].some((quoted) => scripts.includes(quoted));
  const otherwise = genericPlan(model, GENERIC, (ordinal) => model.kind === 1 ? `cloze:${ordinal + 1}` : `anki-${ordinal}`);
  // Besides the solution, what the back shows openly explains it, also when the front holds it folded for its script.
  const shownAfter = new Set(analyzeTemplate(model.templates[0].back, model).refs.map((ref) => ref.ordinal));
  const hints = new Set(analyzeTemplate(front, model).refs.filter(isHint).map((ref) => ref.ordinal));
  const roleOf = (name: string, ordinal: number): FieldRole => {
    const role = otherwise.fieldRoles[name];
    return role === "answer" || (role === "hint" && shownAfter.has(ordinal) && !hints.has(ordinal)) ? "extra" : role;
  };
  const roles = Object.fromEntries(model.fields.map((name, ordinal): [string, FieldRole] => [name, ordinal === question ? "prompt"
    : ordinal === answer || (flagged && flags.includes(ordinal)) || (list < 0 ? options.includes(ordinal) : ordinal === list) ? "consumed" : roleOf(name, ordinal)]));
  const scripted = scriptedFieldNames(model);
  /** The positions of the correct options; empty when the field holds anything else. */
  const solution = (values: string[]): number[] => {
    if (firstCorrect) return [0];
    if (flagged) {
      const marks = flags.map((ordinal) => plainText(values[ordinal] ?? ""));
      if (!marks.every((mark) => /^(?:0|1|true|false|yes|no|[ynx]|ja|nein|richtig|falsch)?$/i.test(mark))) return [];
      return marks.flatMap((mark, index) => /^(?:1|true|yes|[yx]|ja|richtig)$/i.test(mark) ? [index] : []);
    }
    const keys = plainText(values[answer] ?? "").toLowerCase().split(/[\s,;+&/|).]+/).filter(Boolean);
    const correct = keys.join("");
    // Letters without separators are only a solution in order; "Bad" is a word.
    if (!(numbered ? /^(?:[a-z]+|\d+)$/ : /^[a-z]+$/).test(correct) || (keys.length > 1 ? keys.some((key) => key.length > 1) : [...correct].sort().join("") !== correct)) return [];
    return [...correct].map((key) => /\d/.test(key) ? Number(key) - 1 : key.charCodeAt(0) - 97);
  };
  return {
    translator: MULTIPLE_CHOICE,
    fieldRoles: roles,
    promptKey: () => "choice",
    content: (filledValues) => {
      // An empty deletion only makes the card of a cloze type; a filled one would ask for itself.
      const values = filledValues.map((value, ordinal) => ordinal === question ? value.replace(/\{\{c1::(?:\s|&nbsp;)*\}\}/gi, "") : value);
      if (model.kind === 1 && values.some((value) => nextCloze(value, 0) >= 0)) return null;
      const chosen = new Set(solution(values));
      const parts = (list < 0 ? options.map((ordinal) => values[ordinal] ?? "") : splitOptions(inString ? (values[list] ?? "").replace(/\\\\/g, "\\") : values[list] ?? ""))
        .flatMap((html, index) => hasContent(html) ? [{ html, correct: chosen.has(index) }] : []);
      const filled = firstCorrect ? mixed(parts) : parts;
      if (filled.length < 2 || !chosen.size || filled.filter((option) => option.correct).length !== chosen.size) return null;
      return {
        schemaVersion: 1,
        fields: withoutSwitches(contentFields(model, roles, values), scripted),
        interaction: {
          kind: "choice",
          mode: chosen.size === 1 ? "single" : "multiple",
          options: filled.map((option, index): ChoiceOption => ({ id: `o${index + 1}`, ...option })),
        },
        speech: [],
      };
    },
    otherwise,
  };
}

function multipleChoicePlan(model: AnkiModel): NotetypePlan | null {
  const question = fieldByName(model, /^question$/i);
  const answers = fieldByName(model, /^answers$/i);
  const type = fieldByName(model, /^qtype\b/i);
  const options = model.fields.map((name, ordinal) => ({ ordinal, number: Number(/^q_(\d+)$/i.exec(name.trim())?.[1] ?? NaN) }))
    .filter((option) => Number.isFinite(option.number)).sort((left, right) => left.number - right.number).map((option) => option.ordinal);
  const signature = /\bid\s*=\s*["']?(?:qtable|Q_solutions)\b/i.test(templateSource(model));
  if (question < 0 || answers < 0 || type < 0 || options.length < 2 || !signature) return null;
  const roles: Record<string, FieldRole> = {};
  model.fields.forEach((name, ordinal) => {
    roles[name] = ordinal === question ? "prompt"
      : ordinal === answers || ordinal === type || options.includes(ordinal) ? "consumed"
        : /^title$/i.test(name.trim()) ? "note"
          : /^sources?$/i.test(name.trim()) ? "source" : "extra";
  });
  return {
    translator: MULTIPLE_CHOICE,
    fieldRoles: roles,
    promptKey: () => "choice",
    content: (values) => {
      // QType: 0 = Kprim, 1 = Multiple Choice, 2 = Single Choice; Answers masks the filled options, or all up to an empty one between them.
      const mode = ({ 0: "kprim", 1: "multiple", 2: "single" } as const)[plainText(values[type] ?? "") as "0" | "1" | "2"];
      const filled = options.filter((ordinal) => hasContent(values[ordinal] ?? ""));
      const mask = plainText(values[answers] ?? "").split(/\s+/).filter(Boolean);
      const byPlace = mask.length > filled.length && options.indexOf(filled.at(-1) ?? -1) < mask.length;
      if (mode === undefined || (mask.length !== filled.length && !byPlace) || mask.some((flag) => flag !== "0" && flag !== "1")) return null;
      return {
        schemaVersion: 1,
        fields: contentFields(model, roles, values),
        interaction: {
          kind: "choice",
          mode,
          options: filled.map((ordinal, index): ChoiceOption => ({ id: `o${index + 1}`, html: values[ordinal], correct: mask[byPlace ? options.indexOf(ordinal) : index] === "1" })),
        },
        speech: [],
      };
    },
  };
}

function imageOcclusionEnhancedPlan(model: AnkiModel): NotetypePlan | null {
  const image = fieldByName(model, /^image$/i);
  const question = fieldByName(model, /^question mask$/i);
  const answer = fieldByName(model, /^answer mask$/i);
  if (image < 0 || question < 0 || answer < 0 || fieldByName(model, /^original mask$/i) < 0) return null;
  const roles: Record<string, FieldRole> = {};
  for (const name of model.fields) {
    const key = name.trim().toLowerCase();
    roles[name] = /^(image|question mask|answer mask|original mask)$/.test(key) ? "consumed"
      : key === "header" ? "prompt"
        : key === "remarks" || key === "footer" || key.startsWith("extra") ? "extra"
          : /^sources?$/.test(key) ? "source" : "note";
  }
  return {
    translator: IMAGE_OCCLUSION_ENHANCED,
    fieldRoles: roles,
    promptKey: () => "io:1",
    maskMedia: (values) => [firstImageSource(values[question] ?? "")].filter(Boolean),
    content: (values, maskSvgs) => {
      if (!maskSvgs) return null;
      const questionMask = firstImageSource(values[question] ?? "");
      const svg = maskSvgs.get(questionMask);
      // SVGs that CoRe masks cannot express keep the add-on's own mask images.
      const masks: OcclusionMask[] = (svg ? parseEnhancedMaskSvg(svg) : null)
        ?? [{ id: "m1", ordinal: 1, alwaysOccluded: false, shape: { kind: "overlay", question: questionMask, answer: firstImageSource(values[answer] ?? "") || null } }];
      return {
        schemaVersion: 1,
        fields: contentFields(model, roles, values),
        interaction: { kind: "image-occlusion", image: firstImageSource(values[image] ?? ""), mode: "hide-one-guess-one", masks },
        speech: [],
      };
    },
  };
}

function svgNumber(attributes: string, name: string): number {
  const match = new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i").exec(attributes);
  return match ? Number(match[1]) : Number.NaN;
}

/** Start and length as fractions of the image size, clamped to 0–1; null when empty. */
function unitRange(start: number, end: number): [number, number] | null {
  const [from, to] = [Math.min(1, Math.max(0, start)), Math.min(1, Math.max(0, end))];
  return Number.isFinite(from) && Number.isFinite(to) && to > from ? [Number(from.toFixed(6)), Number((to - from).toFixed(6))] : null;
}

/**
 * Image Occlusion Enhanced draws one note's masks as pixel shapes in an SVG the size of the image: the shape (or
 * group) with `class="qshape"` is asked, every other shape stays occluded without a card of its own. Null when the
 * SVG holds anything CoRe masks cannot express, such as labels, paths or transforms.
 */
export function parseEnhancedMaskSvg(svg: string): OcclusionMask[] | null {
  const root = /<svg\b([^>]*)>/i.exec(svg);
  const [width, height] = root ? [svgNumber(root[1], "width"), svgNumber(root[1], "height")] : [Number.NaN, Number.NaN];
  const labels = /<title>\s*Labels\s*<\/title>([\s\S]*?)<\/g>/i.exec(svg)?.[1] ?? "";
  if (!(width > 0) || !(height > 0) || /<[a-z]/i.test(labels) || /<(?:path|text|line|polyline|circle|image|use)\b|\stransform\s*=/i.test(svg)) return null;
  const masks: OcclusionMask[] = [];
  const askedGroups: boolean[] = [];
  for (const [, closing, tag, attributes] of svg.matchAll(/<(\/?)(g|rect|ellipse|polygon)\b([^>]*)>/gi)) {
    const asked = /\sclass\s*=\s*["'][^"']*\bqshape\b/i.test(attributes) || askedGroups.at(-1) === true;
    const kind = tag.toLowerCase();
    if (kind === "g") {
      if (closing) askedGroups.pop();
      else if (!attributes.trim().endsWith("/")) askedGroups.push(asked);
      continue;
    }
    let shape: OcclusionShape | null = null;
    if (kind === "polygon") {
      const numbers = (/\spoints\s*=\s*["']([^"']*)["']/i.exec(attributes)?.[1] ?? "").trim().split(/[\s,]+/).map(Number);
      const points = Array.from({ length: Math.floor(numbers.length / 2) }, (_, index): [number, number] => [
        Number(Math.min(1, Math.max(0, numbers[index * 2] / width)).toFixed(6)),
        Number(Math.min(1, Math.max(0, numbers[index * 2 + 1] / height)).toFixed(6)),
      ]);
      if (points.length >= 3 && points.flat().every(Number.isFinite)) shape = { kind: "polygon", points };
    } else {
      const ellipse = kind === "ellipse";
      const [rx, ry] = [svgNumber(attributes, "rx"), svgNumber(attributes, "ry")];
      const x = ellipse ? svgNumber(attributes, "cx") - rx : svgNumber(attributes, "x");
      const y = ellipse ? svgNumber(attributes, "cy") - ry : svgNumber(attributes, "y");
      const horizontal = unitRange(x / width, (x + (ellipse ? 2 * rx : svgNumber(attributes, "width"))) / width);
      const vertical = unitRange(y / height, (y + (ellipse ? 2 * ry : svgNumber(attributes, "height"))) / height);
      if (horizontal && vertical) shape = { kind: ellipse ? "ellipse" : "rect", left: horizontal[0], top: vertical[0], width: horizontal[1], height: vertical[1], angle: 0 };
    }
    if (!shape) return null;
    masks.push({ id: `m${masks.length + 1}`, ordinal: asked ? 1 : 0, shape, alwaysOccluded: !asked });
  }
  return masks.some((mask) => mask.ordinal === 1) ? masks : null;
}

/** AnKing/Ankizin family: cloze type with Text, Extra and button sections; roles follow their template position. */
function ankingPlan(model: AnkiModel): NotetypePlan | null {
  const hintButtons = /\{\{#([^}]+)\}\}[\s\S]*?<(?:button|a)\b[^>]*(?:onclick|class\s*=\s*["'][^"']*hint)[\s\S]*?\{\{\/\1\}\}/i.test(templateSource(model));
  if (model.kind !== 1 || fieldByName(model, /^text$/i) < 0 || fieldByName(model, /^extra$/i) < 0 || !hintButtons) return null;
  return genericPlan(model, ANKING, (ordinal) => `cloze:${ordinal + 1}`);
}

function unescapeOcclusion(value: string) {
  return value.replace(/\\(.)/g, "$1");
}

const clamped = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Our positions lie within the image, while Anki's editor lets a mask end beyond it. One by a fraction ends at the
 * edge; one further out becomes the rectangle around its visible part, which reveals nothing that Anki covers.
 */
function withinImage(shape: Extract<OcclusionShape, { kind: "rect" | "ellipse" | "polygon" }>): OcclusionShape {
  const polygon = shape.kind === "polygon";
  const values = polygon ? shape.points.flat() : [shape.left, shape.top, shape.width, shape.height];
  if (values.every((value) => Math.abs(value - clamped(value)) < .01) && (polygon || (shape.width > 0 && shape.height > 0))) {
    return polygon ? { kind: "polygon", points: shape.points.map(([x, y]) => [clamped(x), clamped(y)]) }
      : { ...shape, left: clamped(shape.left), top: clamped(shape.top), width: clamped(shape.width), height: clamped(shape.height) };
  }
  const edges = (axis: 0 | 1) => {
    const [start, size, across] = polygon ? [0, 0, 0] : axis ? [shape.top, shape.height, shape.width] : [shape.left, shape.width, shape.height];
    // The sides of a turned mask are fractions of different lengths, here for an image up to three times as long as wide.
    const turned = polygon || !shape.angle ? 0 : Math.hypot(size, 3 * across);
    const ends = polygon ? shape.points.map((point) => point[axis]) : [start - turned, start + size + turned];
    // A mask outside the image keeps its card.
    const near = Math.min(.999, clamped(Math.min(...ends)));
    return { start: near, size: Math.max(.001, clamped(Math.max(...ends)) - near) };
  };
  const [x, y] = [edges(0), edges(1)];
  return { kind: "rect", left: x.start, top: y.start, width: x.size, height: y.size, angle: 0 };
}

/** Native Image Occlusion stores relative shapes as clozes: `{{c1::image-occlusion:rect:left=.1:…:oi=1}}`. */
export function parseImageOcclusionField(html: string): OcclusionMask[] {
  const masks: OcclusionMask[] = [];
  for (const match of decodeHtmlEntities(html).matchAll(/\{\{c([\d,]+)::image-occlusion:([\s\S]*?)\}\}/g)) {
    const [kind, ...pairs] = match[2].split(/(?<!\\):/);
    const props = new Map(pairs.map((pair) => {
      const separator = pair.indexOf("=");
      return [pair.slice(0, separator).trim(), unescapeOcclusion(pair.slice(separator + 1))] as const;
    }));
    const number = (name: string, fallback = 0) => {
      const value = Number(props.get(name));
      return Number.isFinite(value) ? value : fallback;
    };
    // Anki counts 10,000 steps to a full turn.
    const angle = Number(((number("angle") % 10_000) * .036).toFixed(3));
    let shape: OcclusionShape;
    if (kind === "rect" || kind === "ellipse") {
      const width = props.has("rx") ? number("rx") * 2 : number("width");
      const height = props.has("ry") ? number("ry") * 2 : number("height");
      shape = withinImage({ kind, left: number("left"), top: number("top"), width, height, angle });
    } else if (kind === "polygon") {
      // Anki ignores the angle of polygons and moves their points so that their top-left corner lies at left/top.
      const points = (props.get("points") ?? "").trim().split(/\s+/).map((point) => point.split(",").map(Number) as [number, number]);
      const dx = props.has("left") ? number("left") - Math.min(...points.map(([x]) => x)) : 0;
      const dy = props.has("top") ? number("top") - Math.min(...points.map(([, y]) => y)) : 0;
      shape = withinImage({ kind, points: points.map(([x, y]) => [Number((x + dx).toFixed(6)), Number((y + dy).toFixed(6))]) });
    } else if (kind === "text") {
      shape = { kind, left: clamped(number("left")), top: clamped(number("top")), text: props.get("text") ?? "", scale: number("scale", 1), fontSize: number("fs") || null, angle };
    } else continue;
    // Anki draws `c0` shapes (text labels) on every card without asking them; `{{c1,2::…}}` belongs to both cards.
    for (const ordinal of new Set(match[1].split(",").filter(Boolean).map(Number))) {
      masks.push({ id: `m${masks.length + 1}`, ordinal, shape, alwaysOccluded: props.get("oi") === "1" || ordinal === 0 });
    }
  }
  return masks;
}

function imageOcclusionPlan(model: AnkiModel): NotetypePlan {
  // Anki finds mask and image by tag (by position without tags): 0 and 1. Authors add fields, so the template tells the other roles.
  const tagged = model.fieldTags.some((tag) => tag !== null);
  const tagOf = (ordinal: number) => tagged ? model.fieldTags[ordinal] ?? -1 : ordinal;
  const ordinalOf = (tag: number) => model.fields.findIndex((_, ordinal) => tagOf(ordinal) === tag);
  const shown = genericPlan(model, IMAGE_OCCLUSION, String).fieldRoles;
  const roles = Object.fromEntries(model.fields.map((name, ordinal): [string, FieldRole] =>
    [name, tagOf(ordinal) === 0 || tagOf(ordinal) === 1 ? "consumed" : shown[name] === "answer" ? "extra" : shown[name]]));
  return {
    translator: IMAGE_OCCLUSION,
    fieldRoles: roles,
    promptKey: (ordinal) => `io:${ordinal + 1}`,
    content: (values) => ({
      schemaVersion: 1,
      fields: contentFields(model, roles, values),
      interaction: { kind: "image-occlusion", image: firstImageSource(values[ordinalOf(1)] ?? ""), mode: "hide-one-guess-one", masks: parseImageOcclusionField(values[ordinalOf(0)] ?? "") },
      speech: [],
    }),
  };
}

/** Anki's stock templates for kinds 1–5, with the note type's own (possibly renamed) field names. */
function stockTemplates(kind: number, [first = "", second = "", third = ""]: string[]): Array<[string, string]> | null {
  const answer = (front: string, back: string) => `${front}<hr id=answer>{{${back}}}`;
  const forward: [string, string] = [`{{${first}}}`, answer("{{FrontSide}}", second)];
  const reverse = (front: string): [string, string] => [front, answer("{{FrontSide}}", first)];
  if (kind === 1) return [forward];
  if (kind === 2) return [forward, reverse(`{{${second}}}`)];
  if (kind === 3) return [forward, reverse(`{{#${third}}}{{${second}}}{{/${third}}}`)];
  if (kind === 4) return [[`{{${first}}}{{type:${second}}}`, `{{${first}}}<hr id=answer>{{type:${second}}}`]];
  if (kind === 5) return [[`{{cloze:${first}}}`, `{{cloze:${first}}}<br>{{${second}}}`]];
  return null;
}

/** `originalStockKind` survives cloning and is even set for new note types, so the templates must still be stock. */
function isStock(model: AnkiModel, kind: number): boolean {
  const compact = (value: string) => value.replace(/\s+/g, "");
  const expected = stockTemplates(kind, model.fields);
  return model.originalStockKind === kind && expected !== null && model.fields.length === (kind === 3 ? 3 : 2)
    && model.templates.length === expected.length
    && model.templates.every((template, index) => compact(template.front) === compact(expected[index][0]) && compact(template.back) === compact(expected[index][1]));
}

/** Registry in detection order: native Image Occlusion, add-on and community signatures, stock types, generic. */
function planNotetype(model: AnkiModel): NotetypePlan {
  if (model.originalStockKind === 6) return imageOcclusionPlan(model);
  const specialized = multipleChoicePlan(model) ?? letteredChoicePlan(model) ?? imageOcclusionEnhancedPlan(model) ?? ankingPlan(model);
  if (specialized) return specialized;
  if ([1, 2, 3, 4].some((kind) => isStock(model, kind))) {
    return genericPlan(model, BASIC, (ordinal) => ordinal === 0 ? "forward" : ordinal === 1 ? "reverse" : `anki-${ordinal}`);
  }
  if (model.kind === 1) return genericPlan(model, isStock(model, 5) ? CLOZE : GENERIC, (ordinal) => `cloze:${ordinal + 1}`);
  return genericPlan(model, GENERIC, (ordinal) => `anki-${ordinal}`);
}

/** A higher version re-translates unedited imports automatically. */
export const TRANSLATOR_VERSIONS: Readonly<Record<string, number>> = Object.fromEntries(
  [BASIC, CLOZE, IMAGE_OCCLUSION, IMAGE_OCCLUSION_ENHANCED, MULTIPLE_CHOICE, ANKING, GENERIC, FIELD_LIST].map(({ id, version }) => [id, version]),
);

/**
 * Translates the raw fields of an imported content again with the current translator; null when the translator
 * cannot express them. The result is an unvalidated candidate like during the import.
 */
export function retranslateNoteContent(source: NoteTypeSource, fields: string[], tags: string[]) {
  const sourceFields = [...source.fields].sort((left, right) => left.ordinal - right.ordinal);
  const plan = planNotetype({
    name: source.name,
    kind: source.kind,
    originalStockKind: source.originalStockKind,
    css: source.css,
    fields: sourceFields.map((field) => field.name),
    fieldTags: sourceFields.map((field) => field.tag ?? null),
    templates: source.templates,
    config: source.config,
  });
  const translated = translateValues(plan, source.kind === 1 ? fields.map(closeClozes) : fields);
  return translated && { content: { ...translated.content, tags }, translator: translated.plan.translator, promptKey: translated.plan.promptKey };
}

function readFsrsMemory(data: unknown) {
  if (typeof data !== "string" || !data.trim()) return null;
  try {
    const parsed = JSON.parse(data) as Record<string, unknown>;
    const stability = Number(parsed.s);
    const difficulty = Number(parsed.d);
    if (!(stability > 0) || !(difficulty > 0)) return null;
    const retention = Number(parsed.dr);
    const lastReview = Number(parsed.lrt);
    return {
      stability,
      difficulty,
      desiredRetention: retention > 0 && retention < 1 ? retention : null,
      lastReviewedAt: ankiDate(lastReview * 1_000),
      raw: parsed,
    };
  } catch {
    return null;
  }
}

function ankiPhase(type: number): ReviewSchedulerState {
  return type === 1 ? "learning" : type === 2 ? "review" : type === 3 ? "relearning" : "new";
}

/**
 * The answers that shape the card's memory, as in Anki's FSRS: without cram reviews, from the last reset on and from
 * the last first contact; `complete` when that first contact is in the package.
 */
function memoryHistory(history: AnkiReviewHistoryEntry[], resetAt: string | undefined) {
  const relevant = history.filter((entry) => !entry.cram && (!resetAt || entry.answeredAt > resetAt));
  // The first contact starts the last run of learning answers (v1/v2 log its interval as the negative first step).
  let firstContact = relevant.length - 1;
  while (firstContact >= 0 && relevant[firstContact].reviewType !== 0) firstContact -= 1;
  while (firstContact > 0 && relevant[firstContact - 1].reviewType === 0) firstContact -= 1;
  return firstContact >= 0 ? { entries: relevant.slice(firstContact), complete: true } : { entries: relevant, complete: false };
}

/**
 * Phase, due date, counters and suspension come from the Anki card. Memory follows the established priority: a
 * complete history replayed with the CoRe scheduler, Anki's FSRS memory state, a partial history, the classic interval.
 */
function translateStudy(ankiCard: any, history: AnkiReviewHistoryEntry[], resetAt: string | undefined, collectionCreatedAt: number | null, importedAt: string) {
  const type = Number(ankiCard.type ?? 0);
  const queue = Number(ankiCard.queue ?? type);
  const phase = ankiPhase(type);
  const reps = Math.max(0, Number(ankiCard.reps ?? 0));
  const memory = readFsrsMemory(ankiCard.data);
  const snapshot = {
    due: ankiCard.due ?? null, interval: ankiCard.ivl ?? null, factor: ankiCard.factor ?? null, reps: ankiCard.reps ?? null, lapses: ankiCard.lapses ?? null,
    type: ankiCard.type ?? null, queue: ankiCard.queue ?? null, odue: ankiCard.odue ?? null, odid: ankiCard.odid ?? null, flags: ankiCard.flags ?? null,
    data: typeof ankiCard.data === "string" ? ankiCard.data : null,
  };
  const status = queue === -1 ? "suspended" as const : "active" as const;
  const ankiFlag = Number(ankiCard.flags ?? 0) & 7;
  // A card reset to new in Anki starts fresh; its earlier revlog stays as review events.
  if (phase === "new") {
    return { status, ankiFlag, migration: "new" as const, study: cardStudyFromReviewState(createReviewState({ dueAt: importedAt })) };
  }

  // Anki's longest interval is 100 years; damaged packages hold any number.
  const intervalDays = Math.min(36_500, Math.max(0, Math.round(Number(ankiCard.ivl ?? 0)) || 0));
  const due = Number(Number(ankiCard.odid ?? 0) ? ankiCard.odue : ankiCard.due);
  const dueAt = (due > 1_000_000_000 ? ankiDate(due * 1_000) : collectionCreatedAt !== null ? ankiDate(collectionCreatedAt * 1_000 + due * DAY_MS) : null)
    ?? new Date(Date.parse(importedAt) + intervalDays * DAY_MS).toISOString();
  let migration: StudyMigration;
  let memoryState: { stability: number; stabilityFast?: number; difficulty: number; lastReviewedAt: string | null; desiredRetention?: number | null };
  const replayable = memoryHistory(history, resetAt);
  // Without Anki's `lrt` the last answer marks the last review, as in Anki; without history the due date minus the interval.
  const lastReviewedAt = replayable.entries.at(-1)?.answeredAt
    ?? (phase === "review" && intervalDays > 0 ? new Date(Date.parse(dueAt) - intervalDays * DAY_MS).toISOString() : null);
  // Anki stores an FSRS-6 memory state; a history from the first contact rebuilds both FSRS-7 traces and takes precedence.
  if (replayable.entries.length > 0 && (replayable.complete || !memory)) {
    migration = "revlog-replay";
    let replay = createReviewState({ dueAt: replayable.entries[0].answeredAt });
    for (const entry of replayable.entries) replay = scheduleWithFsrs(replay, entry.rating, { now: entry.answeredAt });
    memoryState = { stability: replay.stability, stabilityFast: replay.stabilityFast, difficulty: replay.difficulty, lastReviewedAt: replayable.entries.at(-1)!.answeredAt, desiredRetention: memory?.desiredRetention };
  } else if (memory) {
    migration = "fsrs-memory-state";
    memoryState = { ...memory, lastReviewedAt: memory.lastReviewedAt ?? lastReviewedAt };
  } else {
    migration = "classic-state";
    const ease = Number(ankiCard.factor) > 0 ? Number(ankiCard.factor) / 1000 : 2.5;
    memoryState = { stability: Math.max(intervalDays, 0.1), difficulty: Math.min(10, Math.max(1, 11 - ease * 2)), lastReviewedAt };
  }
  const state = createReviewState({
    state: phase,
    dueAt,
    intervalDays,
    stability: memoryState.stability,
    stabilityFast: memoryState.stabilityFast ?? 0,
    difficulty: Math.min(10, Math.max(1, memoryState.difficulty)),
    ...(memoryState.desiredRetention ? { desiredRetention: memoryState.desiredRetention } : {}),
    reps,
    lapses: Math.max(0, Number(ankiCard.lapses ?? 0)),
    lastReviewedAt: memoryState.lastReviewedAt,
    sourceSchedulerData: {
      source: "anki",
      migrationVersion: 3,
      migrationMethod: migration,
      rawCardState: snapshot,
      ...(memory ? { rawMemoryState: memory.raw } : {}),
      ...(history.length ? { ankiReviewIds: history.map((entry) => entry.reviewId) } : {}),
    },
  });
  return { status, ankiFlag, migration, study: cardStudyFromReviewState(state) };
}

function reviewEvent(entry: AnkiReviewHistoryEntry, cardId: string): ImportReviewEvent {
  const scheduler = (state: ReviewSchedulerState, days: number, minutes: number | null) => ({ card: { state, intervalDays: days, intervalMinutes: minutes } });
  return {
    id: ankiReviewId(entry.cardId, entry.reviewId),
    cardId,
    rating: entry.rating,
    answeredAt: entry.answeredAt,
    responseTimeMs: entry.responseTimeMs,
    schedulerBefore: scheduler(entry.beforeState, entry.beforeIntervalDays, entry.beforeIntervalMinutes),
    schedulerAfter: scheduler(entry.afterState, entry.afterIntervalDays, entry.afterIntervalMinutes),
    flags: { source: "anki_revlog", ankiReviewId: entry.reviewId, ankiCardId: entry.cardId, ankiReviewType: entry.reviewType, filteredDeckReview: entry.reviewType === 3 },
  };
}

/** What a formula or the simple text of a `[latex]` block may hold; anything else, such as a table or a drawing, needs LaTeX itself. */
const SETTABLE_LATEX = /^(?:itemize|enumerate|(?:align|alignat|flalign|gather|equation|eqnarray|multline|xx?alignat)\*?|(?:align|alignedat|lgather|rgather|gather|multlin)(?:ed)?|split|array|(?:cramped)?subarray|(?:[pbBvV]?(?:small)?matrix|(?:d|r|dr|num|subnum)?cases)\*?|CD|prooftree)$/;
const needsLatex = (source: string) => /\\(?:includegraphics|tikz|chemfig|schemestart|Tree|qtree|verb)(?![a-z])/i.test(source)
  || [...source.matchAll(/\\begin\s*\{([^{}]*)\}/g)].some(([, name]) => !SETTABLE_LATEX.test(name));

function mediaResolver(files: AnkiPackageMediaFile[]) {
  const canonicalBySha1 = new Map<string, AnkiPackageMediaFile>();
  const byName = new Map<string, AnkiPackageMediaFile>();
  for (const file of [...files].sort((left, right) => left.name.localeCompare(right.name))) {
    const canonical = canonicalBySha1.get(file.sha1) ?? file;
    canonicalBySha1.set(file.sha1, canonical);
    byName.set(file.name.normalize("NFC"), canonical);
  }
  const resolve = (raw: string): string => {
    const html = decodeHtmlEntities(raw.trim());
    let url = html;
    try { url = decodeURIComponent(html); } catch { /* a literal percent sign stays */ }
    const candidates = [raw.trim(), html, url].map((name) => name.normalize("NFC"));
    return candidates.map((name) => byName.get(name)?.name).find(Boolean) ?? candidates.at(-1)!;
  };
  // Anki names the picture it made of a block after the block's text; a block with a cloze has one per card and side.
  const latexPicture = (block: string, text?: string, inline?: string, display?: string) => {
    const plain = decodeHtmlEntities((text ?? inline ?? display ?? "").replace(/<br(?: ?\/)?>|<div>/g, "\n").replace(/<[^>]*>/g, "")).replace(/\u00a0/g, " ");
    if (!needsLatex(plain) || /\{\{c\d/i.test(plain)) return block;
    const source = inline !== undefined ? `$${plain}$` : display !== undefined ? `\\begin{displaymath}${plain}\\end{displaymath}` : plain;
    const name = `latex-${sha1HexSync(new TextEncoder().encode(source))}`;
    const file = byName.get(`${name}.svg`) ?? byName.get(`${name}.png`);
    return file ? `<img class="latex" src="${escapeCardHtmlText(file.name)}" alt="${escapeCardHtmlText(plain.trim())}">` : block;
  };
  // Only `src`, `poster` and `[sound:…]` reference media; links (`href`) and template CSS never do.
  const rewrite = (html: string) => (/\[(?:latex|\$)/i.test(html) ? html.replace(/\[latex\]([\s\S]*?)\[\/latex\]|\[\$\]([\s\S]*?)\[\/\$\]|\[\$\$\]([\s\S]*?)\[\/\$\$\]/gi, latexPicture) : html)
    .replace(/(\s(?:src|poster)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi, (match, prefix: string, double?: string, single?: string, bare?: string) => {
      const value = double ?? single ?? bare ?? "";
      if (!value || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value.trim())) return match;
      return `${prefix}"${escapeCardHtmlText(resolve(value))}"`;
    })
    .replace(/\[sound:([^\]\r\n]+)\]/gi, (_match, name: string) => `[sound:${resolve(name)}]`);
  return { rewrite, byName, canonical: new Set(canonicalBySha1.values()) };
}

function deckGraph(pkg: PackageFacts, homeDeckIds: Set<string>, idOf: (key: string) => string) {
  const fallbackName = pkg.file.name.replace(/\.(?:apkg|colpkg)$/i, "") || "Anki-Import";
  const ankiDecks = new Map(pkg.decks.filter((deck) => !deck.filtered).map((deck) => [deck.id, deck]));
  const pathOfAnkiDeck = (ankiDeckId: string) => ankiDecks.get(ankiDeckId)?.name.split("::") ?? [fallbackName];
  const ankiIdByPath = new Map([...ankiDecks.values()].map((deck) => [deck.name, deck.id]));
  const byPath = new Map<string, ImportDeck>();
  // Only decks that contain cards, plus their ancestors, are created; "Default" and filtered decks thus disappear when empty.
  for (const ankiDeckId of homeDeckIds) {
    const parts = pathOfAnkiDeck(ankiDeckId);
    parts.forEach((name, index) => {
      const path = parts.slice(0, index + 1).join("::");
      if (byPath.has(path)) return;
      byPath.set(path, {
        id: idOf(`deck:${path}`),
        ankiDeckId: ankiIdByPath.get(path) ?? null,
        name,
        hierarchyPath: parts.slice(0, index + 1),
        parentDeckId: index === 0 ? null : byPath.get(parts.slice(0, index).join("::"))!.id,
      });
    });
  }
  const deckIdForAnkiDeck = (ankiDeckId: string) => byPath.get(pathOfAnkiDeck(ankiDeckId).join("::"))!.id;
  return { decks: [...byPath.values()].sort((left, right) => left.hierarchyPath.join("::").localeCompare(right.hierarchyPath.join("::"))), deckIdForAnkiDeck };
}

const MAX_MASK_SVG_BYTES = 1024 * 1024;

/** The translation of some of a package's rows; `mergeTranslations` turns all of them into the import graph. */
export interface ApkgTranslationPart extends Omit<ApkgImportGraph, "mediaFiles" | "report"> {
  notetypes: ApkgNotetypeReport[];
  usedMedia: string[];
  addedCards: number;
  droppedCards: number;
  reviewHistory: ApkgTranslationReport["reviewHistory"];
}

/**
 * Translates rows in any number of parts, each with all cards and reviews of its notes. Parts of one package fit
 * together, also from different threads, when `idOf` returns the same ID for the same deck path or note type.
 */
export function createPackageTranslator(pkg: PackageFacts, { importedAt, idOf }: { importedAt: string; idOf(key: string): string }) {
  const ankiDeckIds = new Set(pkg.decks.map((deck) => deck.id));
  const filteredDeckIds = new Set(pkg.decks.filter((deck) => deck.filtered).map((deck) => deck.id));
  const defaultDeckId = pkg.decks.find((deck) => !deck.filtered)?.id ?? "";
  // Cards in a filtered deck belong to their home deck `odid`.
  const homeDeck = (card: any) => {
    const home = Number(card.odid ?? 0) ? String(card.odid) : String(card.did ?? "");
    return ankiDeckIds.has(home) && !filteredDeckIds.has(home) ? home : defaultDeckId;
  };
  const media = mediaResolver(pkg.media.files);
  // Field text references canonical names after `media.rewrite`; each note keeps the SHA-1 of the names it uses.
  const mediaSha1ByName = Object.fromEntries([...media.canonical].map((file) => [file.name, file.sha1]));
  const models = new Map(Object.entries(pkg.models).map(([id, raw]) => [id, normalizeModel(raw)]));
  const planNotetypeId = (notetypeId: string, scriptTexts: ReadonlyMap<string, string>) => {
    const model = models.get(notetypeId) ?? normalizeModel(undefined);
    const plan = planNotetype(model);
    const generic = plan.translator.id === GENERIC.id;
    const scripted = runsScripts(model, plan.translator);
    const layout = scripted || (generic && hasOwnDesign(model.css)) ? "original" as const : "core" as const;
    const layoutNames = generic || scripted || plan.otherwise ? layoutMediaNames(model, layout === "original") : [];
    // Also for a translator of its own: notes that do not fit it show the template instead.
    const needsFiles = runsScripts(model, GENERIC);
    const kept = [...new Set([...layoutNames, ...(needsFiles ? scriptMediaNames(model, pkg.media.files, scriptTexts) : [])])];
    return {
      model,
      plan,
      // A name that holds fields means another file for each note.
      noteFiles: kept.filter((name) => name.includes("{{")),
      templateFiles: kept.flatMap((name) => {
        const file = name.includes("{{") ? undefined : media.byName.get(name);
        return file ? [{ name, file }] : [];
      }),
      source: {
        id: idOf(`notetype:${notetypeId}`),
        ankiNotetypeId: notetypeId,
        name: model.name,
        translator: plan.translator,
        kind: model.kind,
        originalStockKind: model.originalStockKind,
        css: model.css,
        fields: model.fields.map((name, ordinal) => ({ name, ordinal, tag: model.fieldTags[ordinal] })),
        templates: model.templates,
        config: needsFiles ? { ...model.config as object, [SCRIPT_FILES]: pkg.media.files.map((file) => file.name).filter((name) => /^_|\.(?:m?js|css|json)$/i.test(name)) } : model.config,
      },
      report: {
        ankiNotetypeId: notetypeId,
        name: model.name,
        translator: plan.translator,
        notes: 0,
        cards: 0,
        fallbackNotes: 0,
        untranslatableNotes: 0,
        fieldRoles: plan.fieldRoles,
        unmappedFields: Object.entries(plan.fieldRoles).filter(([, role]) => role === "note").map(([name]) => name),
        editorOnlyFields: editorOnlyFields(model, plan.fieldRoles),
        addedCards: 0,
        droppedCards: 0,
        missingMedia: layoutNames.filter((name) => !name.includes("{{") && !media.byName.has(name)),
        study: { "fsrs-memory-state": 0, "revlog-replay": 0, "classic-state": 0, new: 0 },
        layout,
      },
    };
  };
  const notetypePlans = new Map<string, ReturnType<typeof planNotetypeId>>();
  let readScripts: Promise<ReadonlyMap<string, string>> | undefined;

  return async (rows: AnkiPackageRows): Promise<ApkgTranslationPart> => {
    const scriptTexts = await (readScripts ??= [...models.values()].some((model) => runsScripts(model, GENERIC)) ? scriptFiles(pkg.media.files) : Promise.resolve(new Map()));
    const cardsByNote = new Map<string, any[]>();
    for (const card of rows.cards) {
      const noteCards = cardsByNote.get(String(card.nid));
      if (noteCards) noteCards.push(card);
      else cardsByNote.set(String(card.nid), [card]);
    }
    const notesWithCards = rows.notes.filter((note) => cardsByNote.has(String(note.id)));
    const { decks, deckIdForAnkiDeck } = deckGraph(pkg, new Set(notesWithCards.flatMap((note) => cardsByNote.get(String(note.id))!.map(homeDeck))), idOf);
    const historyByCard = new Map<string, AnkiReviewHistoryEntry[]>();
    for (const entry of rows.reviewHistory.entries) {
      const entries = historyByCard.get(entry.cardId);
      if (entries) entries.push(entry);
      else historyByCard.set(entry.cardId, [entry]);
    }
    const plans = new Map<string, ReturnType<typeof planNotetypeId> & { showsTemplate: boolean }>();
    const planFor = (notetypeId: string) => {
      const known = plans.get(notetypeId);
      if (known) return known;
      let planned = notetypePlans.get(notetypeId);
      if (!planned) notetypePlans.set(notetypeId, planned = planNotetypeId(notetypeId, scriptTexts));
      const { report } = planned;
      const entry = { ...planned, showsTemplate: false, report: { ...report, missingMedia: [...report.missingMedia], study: { ...report.study } } };
      plans.set(notetypeId, entry);
      return entry;
    };

    // Mask SVGs are read once up front so the translation itself stays synchronous.
    const maskSvgs = new Map<string, string>();
    for (const ankiNote of notesWithCards) {
      const { plan } = planFor(String(ankiNote.mid));
      if (!plan.maskMedia) continue;
      for (const name of plan.maskMedia(String(ankiNote.flds ?? "").split("\u001f").map(media.rewrite))) {
        const file = media.byName.get(name);
        if (file && !maskSvgs.has(name) && file.size <= MAX_MASK_SVG_BYTES) maskSvgs.set(name, new TextDecoder().decode(await file.readBytes()));
      }
    }

    const notes: Note[] = [];
    const noteSources: NoteSource[] = [];
    const cards: Card[] = [];
    const reviewEvents = new Map<string, ImportReviewEvent>();
    const usedMedia = new Set<string>();
    let addedCards = 0;
    let droppedCards = 0;
    let duplicateEvents = 0;

    for (const ankiNote of notesWithCards) {
      const entry = planFor(String(ankiNote.mid));
      const ankiCards = cardsByNote.get(String(ankiNote.id))!.sort((left, right) => Number(left.ord ?? 0) - Number(right.ord ?? 0));
      const fieldValues = String(ankiNote.flds ?? "").split("\u001f").map(media.rewrite);
      const values = entry.model.kind === 1 ? fieldValues.map(closeClozes) : fieldValues;
      const { tags, marked, leech } = splitAnkiSystemTags(normalizeTags(String(ankiNote.tags ?? "")));
      const createdMs = Number(ankiNote.id);
      const input = {
        deckId: deckIdForAnkiDeck(homeDeck(ankiCards[0])),
        media: mediaSha1ByName,
        source: "anki-apkg" as const,
        ankiGuid: String(ankiNote.guid ?? "") || null,
        importedAnkiModifiedAt: ankiDate(Number(ankiNote.mod) * 1000),
        noteTypeSourceId: entry.source.id,
        createdAt: createdMs > 1_000_000_000_000 && createdMs < Date.parse(importedAt) ? new Date(createdMs).toISOString() : importedAt,
      };
      const layoutMedia = entry.noteFiles.flatMap((name) => {
        const filled = filledMediaName(name, entry.model, values);
        const file = media.byName.get(filled);
        return file ? [{ name: filled, file }] : [];
      });
      const layoutMediaSha1 = Object.fromEntries(layoutMedia.map(({ name, file }) => [name, file.sha1]));
      let created: ReturnType<typeof createNote>;
      let keyOf = entry.plan.promptKey;
      try {
        const translated = translateValues(entry.plan, values, maskSvgs);
        if (!translated) throw new Error("Der Inhalt passt nicht zum Übersetzer.");
        keyOf = translated.plan.promptKey;
        created = createNote({ ...input, content: { ...translated.content, tags }, translator: translated.plan.translator,
          layoutMedia: showsOwnTemplate(translated.plan.translator.id) ? layoutMediaSha1 : {} });
      } catch {
        try {
          created = createNote({ ...input, content: { ...fieldListContent(entry.model, values, ankiCards.map((card) => Number(card.ord ?? 0))), tags }, translator: FIELD_LIST, layoutMedia: layoutMediaSha1 });
          keyOf = (ordinal) => `anki-${ordinal}`;
          entry.report.fallbackNotes += 1;
        } catch {
          entry.report.untranslatableNotes += 1;
          continue;
        }
      }
      const note: Note = { ...created.note, marked };
      const firstCardIndex = cards.length;
      const ankiCardByKey = new Map(ankiCards.map((card) => [keyOf(Number(card.ord ?? 0)), card]));
      const dropped = ankiCards.filter((card) => !created.cards.some((candidate) => candidate.promptKey === keyOf(Number(card.ord ?? 0)))).length;
      droppedCards += dropped;
      entry.report.droppedCards += dropped;
      for (const card of created.cards) {
        const ankiCard = ankiCardByKey.get(card.promptKey);
        if (!ankiCard) {
          addedCards += 1;
          entry.report.addedCards += 1;
          entry.report.study.new += 1;
          cards.push(card);
          continue;
        }
        const ankiCardId = String(ankiCard.id);
        const history = historyByCard.get(ankiCardId) ?? [];
        const study = translateStudy(ankiCard, history, rows.reviewHistory.resetsByCard?.[ankiCardId], pkg.collectionCreatedAt, importedAt);
        entry.report.study[study.migration] += 1;
        cards.push({ ...card, deckId: deckIdForAnkiDeck(homeDeck(ankiCard)), ankiCardId, status: study.status, ankiFlag: study.ankiFlag, study: study.study });
        for (const historyEntry of history) {
          const event = reviewEvent(historyEntry, card.id);
          if (reviewEvents.has(event.id)) duplicateEvents += 1;
          else reviewEvents.set(event.id, event);
        }
      }
      if (leech) {
        // Anki tags the note; CoRe marks its lapsed cards as leeches, or all of them if none lapsed.
        const anyLapse = cards.slice(firstCardIndex).some((card) => card.study.lapses > 0);
        for (let index = firstCardIndex; index < cards.length; index += 1) {
          const card = cards[index];
          if (anyLapse && card.study.lapses === 0) continue;
          cards[index] = { ...card, study: { ...card.study, leechedAt: card.study.lastReviewedAt ?? importedAt } };
        }
      }
      for (const name of noteContentMediaRefs(note.content)) {
        if (media.byName.has(name)) usedMedia.add(media.byName.get(name)!.name);
        else if (!entry.report.missingMedia.includes(name)) entry.report.missingMedia.push(name);
      }
      if (showsOwnTemplate(note.translator?.id)) {
        entry.showsTemplate = true;
        for (const { file } of layoutMedia) usedMedia.add(file.name);
      }
      entry.report.notes += 1;
      entry.report.cards += created.cards.length;
      notes.push(note);
      noteSources.push({ noteId: note.id, noteTypeSourceId: entry.source.id, fields: values });
    }

    const noteTypeSources = [...plans.values()].map(({ source, templateFiles, showsTemplate }): NoteTypeSource => {
      if (!showsTemplate || !templateFiles.length) return source;
      for (const { file } of templateFiles) usedMedia.add(file.name);
      return { ...source, media: Object.fromEntries(templateFiles.map(({ name, file }) => [name, file.sha1])) };
    });
    const importedCardIds = new Set(cards.map((card) => card.ankiCardId));
    return {
      decks,
      notes,
      cards,
      reviewEvents: [...reviewEvents.values()],
      noteTypeSources,
      noteSources,
      notetypes: [...plans.values()].map(({ report }) => report),
      usedMedia: [...usedMedia],
      addedCards,
      droppedCards,
      reviewHistory: {
        skipped: rows.reviewHistory.skippedRows,
        unmapped: rows.reviewHistory.entries.filter((entry) => !importedCardIds.has(entry.cardId)).length,
        duplicates: duplicateEvents,
      },
    };
  };
}

/** Everything of the import graph but the contents themselves, from the parts in package order. */
export function mergeTranslations(
  pkg: PackageFacts,
  detected: AnkiPackage["detected"],
  parts: ReadonlyArray<Omit<ApkgTranslationPart, "notes" | "cards" | "noteSources" | "reviewEvents"> & Record<"noteCount" | "cardCount" | "reviewEventCount", number>>,
): Pick<ApkgImportGraph, "decks" | "mediaFiles" | "noteTypeSources" | "report"> {
  const total = (count: (part: typeof parts[number]) => number) => parts.reduce((sum, part) => sum + count(part), 0);
  const decks = [...new Map(parts.flatMap((part) => part.decks).map((deck) => [deck.id, deck])).values()]
    .sort((left, right) => left.hierarchyPath.join("::").localeCompare(right.hierarchyPath.join("::")));
  const notetypes = new Map<string, ApkgNotetypeReport>();
  for (const report of parts.flatMap((part) => part.notetypes)) {
    const known = notetypes.get(report.ankiNotetypeId);
    if (!known) {
      notetypes.set(report.ankiNotetypeId, { ...report, study: { ...report.study } });
      continue;
    }
    for (const count of ["notes", "cards", "fallbackNotes", "untranslatableNotes", "addedCards", "droppedCards"] as const) known[count] += report[count];
    for (const migration of Object.keys(known.study) as StudyMigration[]) known.study[migration] += report.study[migration];
    known.missingMedia = [...new Set([...known.missingMedia, ...report.missingMedia])];
  }
  // Only a part whose notes show the template names its files.
  const noteTypeSources = new Map<string, NoteTypeSource>();
  for (const source of parts.flatMap((part) => part.noteTypeSources)) if (source.media || !noteTypeSources.has(source.id)) noteTypeSources.set(source.id, source);
  const usedMedia = new Set(parts.flatMap((part) => part.usedMedia));
  const mediaFiles = [...mediaResolver(pkg.media.files).canonical].filter((file) => usedMedia.has(file.name));
  const missingMedia = [...new Set([...notetypes.values()].flatMap((report) => report.missingMedia))].sort();
  const [notes, cards, addedCards, droppedCards] = [total((part) => part.noteCount), total((part) => part.cardCount), total((part) => part.addedCards), total((part) => part.droppedCards)];
  const untranslatableNotes = [...notetypes.values()].reduce((sum, report) => sum + report.untranslatableNotes, 0);
  const warning = (key: "droppedCards" | "addedCards" | "untranslatableNotes", count: number, one: string, many: string): ApkgImportWarning[] =>
    count ? [{ message: count === 1 ? `1 ${one}` : `${count.toLocaleString("de-DE")} ${many}`, notetypes: [...new Set([...notetypes.values()].filter((report) => report[key]).map((report) => report.name))] }] : [];
  const warnings = [
    ...warning("droppedCards", droppedCards, "Karte ohne Frage wurde nicht übernommen.", "Karten ohne Frage wurden nicht übernommen."),
    ...warning("addedCards", addedCards, "fehlende Karte wurde ergänzt.", "fehlende Karten wurden ergänzt."),
    ...warning("untranslatableNotes", untranslatableNotes, "leere Notiz wurde übersprungen.", "leere Notizen wurden übersprungen."),
  ];
  return {
    decks,
    mediaFiles,
    noteTypeSources: [...noteTypeSources.values()],
    report: {
      packageFormat: pkg.packageFormat,
      mediaFormat: pkg.media.format,
      detected: { decks: pkg.decks.length, notes: detected.notes, cards: detected.cards, reviewEvents: detected.reviews },
      imported: { decks: decks.length, notes, cards, mediaFiles: mediaFiles.length, reviewEvents: total((part) => part.reviewEventCount) },
      notetypes: [...notetypes.values()],
      addedCards,
      droppedCards,
      reviewHistory: {
        skipped: total((part) => part.reviewHistory.skipped),
        unmapped: total((part) => part.reviewHistory.unmapped),
        duplicates: total((part) => part.reviewHistory.duplicates),
      },
      missingMedia,
      warnings,
      errors: notes ? [] : ["Keine passenden Karten. Prüfe das Anki-Paket."],
    },
  };
}

/** The IDs of one import: the same key gives the same ID in every thread that knows the seed. */
export const importIds = (seed: string) => (key: string) => stableId(`${seed}:${key}`);

/** Translates a whole package in this thread, for tests and scripts. */
export async function translateAnkiPackage(pkg: AnkiPackage, options: { importedAt?: string } = {}): Promise<ApkgImportGraph> {
  const part = await createPackageTranslator(pkg, { importedAt: options.importedAt ?? new Date().toISOString(), idOf: importIds(makeId()) })(pkg);
  const { notes, cards, noteSources, reviewEvents } = part;
  return {
    ...mergeTranslations(pkg, pkg.detected, [{ ...part, noteCount: notes.length, cardCount: cards.length, reviewEventCount: reviewEvents.length }]),
    notes,
    cards,
    noteSources,
    reviewEvents: reviewEvents.sort((left, right) => left.answeredAt.localeCompare(right.answeredAt)),
  };
}
