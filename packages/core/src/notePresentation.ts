import type { NoteTypeSource } from "./apkgNoteTranslation.ts";
import { SOUND_ATTRIBUTE, TYPE_IN_ATTRIBUTE, type CardScriptPage, type CardScripts } from "./cardScriptProtocol.ts";
import type { Card, Note, NoteField, NoteInteraction } from "./coreTypes.ts";
import { authorHeadings, compileSafeTemplate, LEFT_OUT_MARK, rubyText, fieldUses, hiddenByScripts, scriptFieldUses, visibleField, visibleTemplate, withoutRemains, type SafeTemplateAstNode, type TemplateDiagnostic } from "./safeTemplate.ts";
import { cssMediaNames, hasNightSurfaces, hasOwnCloze, hasOwnDesign, needsScript, packagedScriptFiles, pictureBlur, readsTemplate, showsOwnTemplate, showsTemplateTexts } from "./originalLayout.ts";
import { deckOptionsCss } from "./deckOptions.ts";
import { CORE_TABLE_CSS, markTables } from "./cardTables.ts";
import { arrangeScriptedGaps, arrangeTemplateTexts, ASKED_MARK, coreCardCss, coreInlineStyles, CORE_LAYOUT_TYPOGRAPHY, FIELD_MARK, markAsked, markFigures } from "./cardTypography.ts";
import { OCCLUSION_CSS, occlusionHtml } from "./occlusionMarkup.ts";
import { mathText, sanitizeLayoutHtml, sanitizeNoteHtml, linkAddresses, sanitizeScriptedAttributes, sanitizeScriptedCss, sanitizeScriptedHtml, withoutKatexLayout } from "./htmlSafety.ts";
import { noteContentMediaRefs, shownMedia } from "./coreModel.ts";
import { buildSrcdoc, markTemplatePictures, UNKNOWN_BLUR, veilOptionPictures, veilPictures, windowLengths, type CoreTheme } from "./presentationFrame.ts";
import { colorContrast, ensureTextContrast, hexToHsv, resolveCssColor } from "./colorMath.ts";
import { clozeAt, nextCloze } from "./clozeSyntax.ts";
import { CONTROL_CSS, CONTROL_LOOK_CSS, FOLD_CSS, FOLD_LOOK_CSS, markCardControls } from "./cardControls.ts";

export const NOTE_THEME_COLORS = ["surface", "surface-muted", "text", "text-muted", "border", "border-interactive", "success", "success-surface", "danger", "danger-surface", "action-primary", "action-soft"] as const;

export interface NotePresentationTheme {
  mode: CoreTheme;
  colors: Record<(typeof NOTE_THEME_COLORS)[number], string>;
}

export interface NotePresentationResult {
  srcdoc: string;
  accessibleText: string;
  mediaReferences: string[];
  interactions: Array<"hint" | "typed-answer" | "tts" | "audio" | "video" | "choice">;
  diagnostics: TemplateDiagnostic[];
  layout: "core" | "original";
  /** In the dark design: the note type has no dark surfaces of its own, so the host darkens its light ones. */
  darkens?: boolean;
  /** The card's scripts ran; clicks on their controls go back to them. */
  scripted?: boolean;
}

const escapeHtml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Every card is read for screen readers, so each step runs only where its characters occur.
/** Leaves the single spaces, most of a text, untouched. */
const singleSpaced = (text: string) => text.replace(/[^\S ]\s*| \s+/g, " ").trim();
/** A drawing holds no text, only its TeX source as a label. */
const DRAWN_FORMULA = /<span class="core-math[^"]*" role="img" aria-label="([^"]*)">[\s\S]*?<\/svg><\/span>/g;
export function notePlainText(value: string): string {
  if (!/[<&]/.test(value)) return singleSpaced(value);
  const output = !/<(?:annotation|math|span)\b/i.test(value) ? value : mathText(withoutKatexLayout(value.replace(DRAWN_FORMULA, "$1").replace(/<annotation\b[^>]*>[\s\S]*?<\/annotation>/gi, "")));
  const text = output.replace(/<\/?(?:br|hr|p|div|section|details|summary|h[1-6]|li|ul|ol|table|tr|td|th|blockquote|pre)\b[^>]*>/gi, " ").replace(/<[^>]*>/g, "");
  return singleSpaced(!text.includes("&") ? text : text.replace(/&(nbsp|amp|lt|gt|quot|apos);/g, (_match, name: string) => ({ nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[name]!)
    .replace(/&#(x[\da-f]+|\d+);/gi, (match, number: string) => {
      const code = number[0].toLowerCase() === "x" ? Number.parseInt(number.slice(1), 16) : Number(number);
      return code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }));
}
/** What a learner can type: like Anki without the sounds of the field. */
const typedText = (html: string) => notePlainText(html.replace(/\[sound:[^\]]*\]/gi, ""));
const showsContent = (html: string, text?: string) => /^\s*[^\s<&]/.test(html) || /<(?:img|audio|video|svg|iframe)\b|\[sound:/i.test(html) || Boolean(text ?? notePlainText(html));

// Inline: \(…\) and [$]…[/$]; display: \[…\], [$$]…[/$$] and [latex]…[/latex].
const MATH = /\\\(([\s\S]*?)\\\)|\[\$\]([\s\S]*?)\[\/\$\]|\\\[([\s\S]*?)\\\]|\[\$\$\]([\s\S]*?)\[\/\$\$\]|\[latex\]([\s\S]*?)\[\/latex\]/gi;
const MATH_START = /\\[([]|\[latex\]|\[\$\$?\]/i;
const CHEMISTRY = /\\(?:ce|pu)\s*\{/;
// Templates can hold a hundred kilobytes of script, and every card asks again.
const templateMatches = new WeakMap<NoteTypeSource, Map<RegExp, boolean>>();
function inTemplates(pattern: RegExp, source: NoteTypeSource) {
  let matches = templateMatches.get(source);
  if (!matches) templateMatches.set(source, matches = new Map());
  let found = matches.get(pattern);
  if (found === undefined) matches.set(pattern, found = source.templates.some((template) => pattern.test(template.front) || pattern.test(template.back)));
  return found;
}
/** A pattern in the texts of a content or in the note type whose template it shows. */
const inNoteTexts = (pattern: RegExp, note: Note, source: NoteTypeSource | null | undefined) => note.content.fields.some((field) => pattern.test(field.html))
  || (note.content.interaction.kind === "choice" && note.content.interaction.options.some((option) => pattern.test(option.html)))
  || (readsTemplate(note.translator?.id) && Boolean(source && inTemplates(pattern, source)));
export const noteHasMath = (note: Note, source?: NoteTypeSource | null) => inNoteTexts(MATH_START, note, source);

/** What defines commands for the formulas after it. */
const DEFINITIONS = /\\(?:(?:re)?newcommand|newenvironment|def|let|DeclareMathOperator)(?![a-z])/i;

const COMMAND = /\\(?:[a-z]+|[^a-z])/gi;
const DEFINED = /\\(?:(?:re)?newcommand|def|let|DeclareMathOperator)\*?\s*\{?\s*(\\(?:[a-z]+|[^a-z]))/gi;

/** MathJax once a formula has asked for it, null where it cannot load, such as offline. */
type MathJax = typeof import("./mathJaxFormula.ts") | null | undefined;
const MATHJAX_WANTED = Symbol("MathJax");
let loadedMathJax: MathJax;
let mathJaxFailed = false;
/** Whether MathJax could not load last time, so that a card may show the source of a formula it could draw. */
export const formulasUnavailable = () => mathJaxFailed;

/** Few cards hold a formula beyond KaTeX: only then the larger MathJax loads, and the card is rendered again. */
async function withMathJax<Result>(render: (mathJax: MathJax) => Promise<Result>): Promise<Result> {
  try {
    return await render(loadedMathJax);
  } catch (error) {
    if (error !== MATHJAX_WANTED) throw error;
    loadedMathJax = await import("./mathJaxFormula.ts").catch(() => undefined);
    mathJaxFailed = !loadedMathJax;
    return render(loadedMathJax ?? null);
  }
}

async function loadKatex(note: Note, source: NoteTypeSource | null | undefined) {
  if (!noteHasMath(note, source)) return null;
  const katex = await import("katex");
  if (inNoteTexts(CHEMISTRY, note, source)) await import("katex/contrib/mhchem");
  return katex;
}

/** Anki's own markup, which scripts read: the hidden text stands in `data-cloze`. */
function pageCloze(token: { ordinals: number[]; hint: string }, hidden: boolean, active: boolean, text: string) {
  const data = hidden ? ` data-cloze="${escapeHtml(text)}"` : "";
  return `<span class="cloze${active ? "" : "-inactive"}"${data} data-ordinal="${token.ordinals.join(",")}">${hidden ? `[${token.hint || "..."}]` : text}</span>`;
}

const clozeEdge = (bracket: string) => `<span class="core-cloze-edge">${bracket}</span>`;
/** The mark of a deletion. The brackets of a gap are only heard and read as text; the surface shows it. */
function markedCloze(text: string, hint: string | null) {
  return hint === null ? `<mark class="core-active-cloze">${text}</mark>`
    : `<mark class="core-active-cloze core-cloze-asked${showsContent(hint) ? "" : " core-cloze-empty"}">${clozeEdge("[")}${showsContent(hint) ? hint : "…"}${clozeEdge("]")}</mark>`;
}

/** The strut gives every gap in a formula one height around the axis of the formula, on which the dots stand. */
function formulaGap(hint: string) {
  const text = `\\text{${hint.replace(/[\\{}$%&#_^~]/g, (character) => `\\char"${character.charCodeAt(0).toString(16)}{}`)}}`;
  return `\\rule[-.15em]{0em}{.8em}${hint === "…" ? `\\vcenter{${text}}` : text}`;
}

/** `layout` leaves deletions to the author's rule for `.cloze`; without one, `marked` shows them as CoRe does. `spoken` keeps the brackets of a gap in a formula, where no surface shows it. */
function renderClozes(value: string, ordinal: number, side: "question" | "answer", math: boolean | "grouped", accent: string, anki: false | "layout" | "marked" | "page" | "spoken" = false): string {
  let output = "";
  let cursor = 0;
  // A deletion inside a formula is left for the formula's own pass; one around a whole formula is marked here.
  const formulas = math || anki || !MATH_START.test(value) ? [] : [...value.matchAll(MATH)];
  for (let start = nextCloze(value, 0); start >= 0; start = nextCloze(value, Math.max(cursor, start + 1))) {
    if (formulas.some((formula) => formula.index < start && start < formula.index + formula[0].length)) continue;
    const token = clozeAt(value, start);
    if (!token) continue;
    output += value.slice(cursor, start);
    const active = token.ordinals.includes(ordinal);
    if (anki === "page") {
      output += pageCloze(token, active && side === "question", active, renderClozes(token.text, ordinal, side, math, accent, anki));
      cursor = token.end;
      continue;
    }
    const asked = active && side === "question";
    const hint = notePlainText(token.hint) || "…";
    const inner = !asked ? renderClozes(token.text, ordinal, side, math, accent, anki) : math ? accent && anki !== "spoken" ? hint : `[${hint}]` : `[${showsContent(token.hint) ? token.hint : "…"}]`;
    const marked = !active || (math && !accent) ? inner : math
      ? `\\colorbox{${accent}}{$${asked ? formulaGap(inner) : inner}$}`
      : anki === "layout" ? `<span class="cloze">${inner}</span>` : markedCloze(inner, asked ? token.hint : null);
    output += math === "grouped" ? `{${marked}}` : marked;
    cursor = token.end;
  }
  return output + value.slice(cursor);
}

function adjustedColors(html: string, colors: NotePresentationTheme["colors"]): string {
  const adjust = (value: string, backdrop: string) => { const hex = resolveCssColor(value, backdrop); return hex ? ensureTextContrast(hex, backdrop) : value; };
  // Unreadable black, white or grey text (pasted from dark or light web pages) takes the card's text colour.
  const textColor = (separator: string, value: string, backdrop: string) => {
    const hex = resolveCssColor(value, backdrop);
    if (!hex) return `${separator}color:${value}`;
    return hexToHsv(hex).saturation < .15 && colorContrast(hex, backdrop) < 4.5 ? separator : `${separator}color:${ensureTextContrast(hex, backdrop)}`;
  };
  // Only inside tags, where a `>` follows: a card on HTML shows such attributes as text.
  return html.replace(/style="([^"]*)"(?=[^<>]*>)/gi, (_match, style: string) => {
    let backdrop = colors.surface;
    const withMarker = style.replace(/(^|;)\s*background(?:-color)?\s*:\s*([^;]+)/gi, (part, separator: string, value: string) => {
      const hex = resolveCssColor(value, colors.surface);
      if (!hex) return part;
      if (hexToHsv(hex).saturation < .15) return separator;
      backdrop = ensureTextContrast(hex, colors.text);
      return `${separator}background-color:${backdrop}`;
    });
    return `style="${withMarker.replace(/(^|;)\s*color\s*:\s*([^;]+)/gi, (_part, separator: string, color: string) => textColor(separator, color, backdrop))}"`;
  }).replace(/\s(math)?color="([^"]*)"(?=[^<>]*>)/gi, (_match, math: string | undefined, color: string) => ` ${math ?? ""}color="${adjust(color, colors.surface)}"`);
}

// Both sides of a card and every visit show the same field; `html` guards against a changed object.
const cleanFields = new WeakMap<NoteField, { html: string; clean: string }>();
function cleanHtml(field: NoteField): string {
  let entry = cleanFields.get(field);
  if (entry?.html !== field.html) cleanFields.set(field, entry = { html: field.html, clean: sanitizeNoteHtml(field.html) });
  return entry.clean;
}

// What Anki's MathJax sets and KaTeX refuses: these environments in a line of text and the matrices of plain TeX.
const DISPLAY_ENVIRONMENT = /\\begin\{(?:align|alignat|gather|equation)\*?\}/;
const PLAIN_TEX_MACROS = Object.fromEntries(["matrix", "pmatrix", "cases"].map((name) => [`\\${name}`, `\\begin{${name}}#1\\end{${name}}`]));
/** MathJax takes `%`, `#`, `&`, `_` and `^` inside `\text{…}` literally; content with commands of its own stays. */
const literalText = (tex: string) => tex.replace(/(\\(?:text(?:tt|bf|it|rm|sf|normal)?|mbox)\s*\{)((?:[^{}]|\{[^{}]*\})*)(?=\})/g, (match, open: string, content: string) =>
  /\\(?:[a-z]+|\()|(?<!\\)\$/i.test(content) ? match : open + content.replace(DEFINITIONS.test(tex) ? /(?<!\\)(?:[%&_]|#(?!\d))/g : /(?<!\\)[%#&_]/g, "\\$&").replace(/(?<!\\)\^/g, "\\textasciicircum "));
const LATEX_MATH = /(?<!\\)\$\$([\s\S]+?)(?<!\\)\$\$|(?<!\\)\\\[([\s\S]+?)\\\]|(?<!\\)\$([\s\S]+?)(?<!\\)\$|\\\(([\s\S]+?)\\\)|(\\begin\{((?:align|equation|gather)\*?)\}[\s\S]+?\\end\{\6\})/g;
const LATEX_STYLES: Record<string, string> = { textbf: "b", textit: "i", emph: "i", textsl: "i", underline: "u", textrm: "span", text: "span", mbox: "span" };

/**
 * `[latex]` holds a document body: text with formulas in it. null for a block that is one formula, which Anki's LaTeX
 * would refuse outside `$` but authors mean.
 */
function latexText(source: string, formula: (tex: string, display: boolean) => string): string | null {
  const body = source.split(/<\/?(?:br|div|p)\b[^>]*>|\n/i).map((line) => notePlainText(line).replace(/(?<!\\)%.*/, "")).join(" ").trim();
  const words = body.replace(/\\(?:text|mbox)\s*\{[^{}]*\}|\\[a-z]+/gi, " ");
  if (!/(?<!\\)\$|\\[([]/.test(body) && (/[\^_=]|\\begin\{(?!itemize|enumerate)/.test(body) || !/[a-zäöüß]{2,} [a-zäöüß]{2,}/i.test(words))) return null;
  const text = (value: string) => {
    let html = escapeHtml(value);
    // One pass per level of nesting.
    for (let level = 0; level < 8; level += 1) {
      html = html.replace(/\\([a-z]+)\s*\{([^{}]*)\}/gi, (match, command: string, content: string) => {
        const tag = LATEX_STYLES[command];
        return tag ? `<${tag}>${content}</${tag}>` : match;
      });
    }
    return html.replace(/\\(begin|end)\{(itemize|enumerate)\}/g, (_match, edge: string, list: string) => `<${edge === "end" ? "/" : ""}${list === "itemize" ? "ul" : "ol"}>`)
      .replace(/\\item\b/g, "<li>").replace(/\\l?dots\b/g, "…").replace(/\\\\(?:\[[^\]]*\])?/g, "<br />").replace(/~/g, "&nbsp;").replace(/\\([%&#_{}$])/g, "$1");
  };
  let output = "";
  let cursor = 0;
  for (const match of body.matchAll(LATEX_MATH)) {
    output += text(body.slice(cursor, match.index)) + formula((match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5]).trim(), (match[1] ?? match[2] ?? match[5]) !== undefined);
    cursor = match.index + match[0].length;
  }
  return output + text(body.slice(cursor));
}

async function createHtmlRenderer(note: Note, card: Pick<Card, "promptKey">, side: "question" | "answer", theme: NotePresentationTheme, diagnostics: TemplateDiagnostic[], interactions: Set<NotePresentationResult["interactions"][number]>, mathJax: MathJax, source: NoteTypeSource | null = null, layout: false | "layout" | "scripted" = false, spoken = false) {
  const interaction = note.content.interaction;
  const clozes = interaction.kind === "cloze" && !layout;
  const ordinal = Number(card.promptKey.split(":")[1]);
  const katex = await loadKatex(note, source);
  // As in Anki, a definition holds for all formulas of the card.
  let macros: Record<string, string> = { ...PLAIN_TEX_MACROS };
  const definitions: string[] = [];
  /** Commands whose definition KaTeX refused; it would set them as something else. */
  const refused = new Set<string>();
  let drawFormula: ReturnType<NonNullable<MathJax>["createMathJaxFormula"]> | undefined;
  const katexFormula = (tex: string, displayMode: boolean): string | null => {
    if (refused.size && tex.match(COMMAND)?.some((name) => refused.has(name))) return null;
    const defines = DEFINITIONS.test(tex);
    const attempt = defines ? { ...macros } : macros;
    // Shown on both sides, a definition comes twice; KaTeX would refuse the second one.
    const known = !defines ? tex : tex.replace(/\\(?:re)?newcommand\*?(\s*\{?\s*)(\\(?:[a-z]+|[^a-z]))/gi, (_match, brace: string, name: string) => {
      attempt[name] ??= "";
      return `\\renewcommand${brace}${name}`;
    });
    try {
      let blocked = false;
      const rendered = katex!.renderToString(known, { displayMode, macros: attempt, globalGroup: defines, throwOnError: true, trust: () => { blocked = true; return false; }, strict: "ignore", maxExpand: 1000, maxSize: 20 });
      if (!blocked) {
        macros = attempt;
        return rendered;
      }
    } catch { /* MathJax takes over. */ }
    if (defines) for (const [, name] of tex.matchAll(DEFINED)) refused.add(name);
    return null;
  };
  const mathJaxFormula = (tex: string, displayMode: boolean, label: string): string | null => {
    if (mathJax === undefined) throw MATHJAX_WANTED;
    if (mathJax && !drawFormula) {
      drawFormula = mathJax.createMathJaxFormula();
      for (const definition of definitions) drawFormula(definition, false);
    }
    // On a box of its own colour the text stays readable, also in the dark design.
    const drawing = drawFormula?.(tex, displayMode)?.replace(/<g\b(?![^>]*\sfill=)(?=[^>]*><rect fill="([^"]*)"[^>]*data-bgcolor)/g, (tag, color: string) => {
      const backdrop = !layout && resolveCssColor(color, theme.colors.surface);
      const text = backdrop && ensureTextContrast(theme.colors.text, backdrop);
      return text ? `${tag} fill="${text}" stroke="${text}"` : tag;
    });
    return drawing ? `<span class="core-math${displayMode ? " core-math-display" : ""}" role="img" aria-label="${escapeHtml(label)}">${drawing}</span>` : null;
  };
  /** `clean` HTML went through the sanitizer before. */
  const html = (raw: string, clean = false) => {
    raw = withoutSpoken(raw);
    let sanitized = layout === "scripted" ? raw : layout ? sanitizeLayoutHtml(raw) : adjustedColors(clean ? raw : sanitizeNoteHtml(raw), theme.colors);
    const accent = side === "question" ? theme.colors["action-soft"] : solvedSurface(theme);
    if (clozes) sanitized = renderClozes(sanitized, ordinal, side, false, accent);
    const formula = (source: string, displayMode: boolean) => {
      const marked = (accent: string, math: true | "grouped" = true) => renderClozes(source, ordinal, side, math, accent, spoken && "spoken");
      // As an exponent or index the mark needs braces of its own; a deletion across cells or lines cannot be marked.
      const candidates = !clozes ? [source] : [marked(accent), marked(accent, "grouped"), ...(side === "answer" ? [marked("")] : [])];
      // `\require` only loads an extension of MathJax. Trimming took the space of a final `\ `.
      const texts = candidates.map((candidate) => literalText(candidate.replace(/\\require\s*\{[^{}]*\}/g, "").replace(/(?<!\\)((?:\\\\)*\\)$/, "$1 ")));
      for (const set of [katexFormula, mathJaxFormula]) for (const tex of texts) {
        const rendered = set(tex, displayMode || DISPLAY_ENVIRONMENT.test(tex), clozes ? marked("") : source);
        if (rendered === null) continue;
        if (DEFINITIONS.test(tex)) definitions.push(tex);
        return rendered;
      }
      const message = mathJax === null ? "Diese Formel konnte nicht geladen werden." : "Diese Formel kann CoRe nicht anzeigen.";
      diagnostics.push({ code: "math-error", level: "warning", message, detail: candidates[0] });
      return `<span class="core-math-error" role="note"><code>${escapeHtml(candidates[0])}</code><span>${message}</span></span>`;
    };
    // Only text becomes a formula or a sound.
    sanitized = sanitized.replace(/\salt="[^"]*[\\[][^"]*"/g, (alt) => alt.replace(/\\/g, "&#92;").replace(/\[/g, "&#91;"));
    let output = "";
    let cursor = 0;
    for (const match of /[\\[]/.test(sanitized) ? sanitized.matchAll(MATH) : []) {
      output += sanitized.slice(cursor, match.index);
      const latex = match[5];
      output += (latex !== undefined && !latex.includes("{{c") ? latexText(latex, formula) : null)
        ?? formula(notePlainText(match.slice(1).find((group) => group !== undefined) ?? ""), match[1] === undefined && match[2] === undefined);
      cursor = match.index + match[0].length;
    }
    output += sanitized.slice(cursor);
    return output.replace(/\[sound:([^\]\r\n]+)\]/gi, (_match, name: string) => {
      const video = /\.(?:mp4|webm|mov)(?:[?#].*)?$/i.test(name);
      interactions.add(video ? "video" : "audio");
      return `<${video ? "video" : "audio"} controls preload="none" src="${escapeHtml(name.trim())}"></${video ? "video" : "audio"}>`;
    }).replace(/<a\b([^>]*?)>/gi, (_match, attrs: string) => `<a${attrs.replace(/\s(?:target|rel)="[^"]*"/gi, "")} target="_blank" rel="noopener noreferrer">`);
  };
  if (katex && inNoteTexts(DEFINITIONS, note, source)) {
    // They may stand in a field or template that the side at hand does not show.
    const reported = diagnostics.length;
    for (const text of [...(source?.templates.map((template) => template.front) ?? []), ...note.content.fields.map((field) => field.html)]) {
      for (const [formula] of text.matchAll(MATH)) if (DEFINITIONS.test(formula)) html(formula);
    }
    diagnostics.length = reported;
  }
  return html;
}

/** Whether a picture may have to stay blurred, which only the note type tells. */
export const noteMayBlur = ({ content: { fields, interaction } }: Note) =>
  [...fields, ...(interaction.kind === "choice" ? interaction.options : [])].some(({ html }) => html.includes("blur") && /<img\b[^<>]*\bblur\b/i.test(html));

function noteBlur(note: Note, source: NoteTypeSource | null | undefined): string | null {
  if (!note.noteTypeSourceId) return null;
  return source?.id === note.noteTypeSourceId ? layoutCss(source).blur : UNKNOWN_BLUR;
}

export async function renderNoteChoiceOptions(note: Note, theme: NotePresentationTheme, source?: NoteTypeSource | null) {
  const { interaction } = note.content;
  if (interaction.kind !== "choice") return [];
  // These stand in the app's own page, whose classes could lay an option over it.
  const plain = (option: string) => veilOptionPictures(sanitizeNoteHtml(option), noteBlur(note, source)).replace(/<[^<>]*>/g, (tag) => tag.replace(/\sclass="[^"]*"/gi, ""));
  return withMathJax(async (mathJax) => {
    const html = await createHtmlRenderer(note, { promptKey: "choice" }, "question", theme, [], new Set(), mathJax);
    return interaction.options.map((option) => ({ id: option.id, html: html(plain(option.html), true) }));
  });
}

/** Anki's `[anki:tts lang=… voices=… speed=…]…[/anki:tts]`: it reads the text aloud instead of showing it. */
const SPOKEN = /\[anki:tts\b([^[\]]*)\]([\s\S]*?)\[\/anki:tts\]/gi;
const SPEECH = /\btts\b/i;
const withoutSpoken = (html: string) => html.includes("[anki:tts") ? html.replace(SPOKEN, "") : html;
const LABEL_SPACE = "\uE005";
/** A field with the filter `tts en_US voices=… speed=…` in the form of such a block. */
const spokenField = (options: string, name: string, html: string) => `[anki:tts label=${name.replace(/[\s[\]]+/g, LABEL_SPACE)} lang=${options.trim().replace(/[[\]]/g, "")}]${html}[/anki:tts]`;

export interface SpokenText {
  language: string;
  /** 1 is the normal speed. */
  speed: number;
  /** Names the author prefers, such as `Apple_Samantha`; most devices know none of them. */
  voices: string[];
  /** The field that is read; empty for a text of the template. */
  label: string;
  text: string;
}

/** What a side reads aloud: where the note shows its own template as that says, the question's before the answer's. */
export async function renderNoteSpeech(note: Note, card: Card, side: "question" | "answer", theme: NotePresentationTheme, source?: NoteTypeSource | null, deckName = ""): Promise<SpokenText[]> {
  if (!note.content.speech.length && !inNoteTexts(SPEECH, note, source)) return [];
  const template = ownTemplate(note, card, source);
  let spoken: string;
  if (template) {
    const ast = layoutAst(source!, template);
    const context = { ...questionContext({ note, card, source: source!, template, deckName, typedAnswer: undefined, typed: null }), side, solved: side === "answer", spoken: true };
    spoken = expandSide(ast.front, context) + (side === "answer" ? expandSide(ast.back, { ...context, shown: new Set(), deletion: false, typedCloze: null }) : "");
  } else {
    const { interaction, fields, speech } = note.content;
    const prompt = interaction.kind === "reveal" ? interaction.prompts.find((item) => item.key === card.promptKey) : null;
    spoken = fields.filter((field) => field.role !== "note" && (field.role === "hint"
      || ((field.role === "prompt" || field.role === "answer") && (prompt ? prompt.questionFieldIds.includes(field.id) || (side === "answer" && prompt.answerFieldIds.includes(field.id)) : field.role === "prompt" || (side === "answer" && field.role === "answer")))
      || (side === "answer" && ["extra", "source"].includes(field.role)))).map((field) => {
      const language = speech.find((entry) => entry.fieldId === field.id)?.language;
      return language ? spokenField(language, field.name, field.html) : field.html;
    }).join("");
  }
  return withMathJax(async (mathJax) => {
    const html = await createHtmlRenderer(note, card, side, theme, [], new Set(), mathJax, source, template ? "layout" : false, true);
    const texts = new Map<string, SpokenText>();
    for (const [, options, content] of spoken.matchAll(SPOKEN)) {
      const option = (name: string) => new RegExp(`(?:^|\\s)${name}=(\\S+)`, "i").exec(options)?.[1] ?? "";
      // A voice would skip the sign or spell it out.
      const text = notePlainText(html(content)).replaceAll("[…]", "Lücke");
      const language = option("lang").replaceAll("_", "-");
      const speed = Number(option("speed"));
      // The answer repeats the question, in most templates also what is read there.
      if (text) texts.set(`${language} ${text}`, { language, speed: speed > 0 ? Math.min(speed, 10) : 1, voices: option("voices").split(",").filter(Boolean), label: option("label").replaceAll(LABEL_SPACE, " ").trim(), text });
    }
    return [...texts.values()];
  });
}

function typedComparisonHtml(expected: string, typed: string, ignoresAccents: boolean): string {
  const result = compareTypedAnswer(expected, typed, ignoresAccents);
  const tokens = (items: TypedToken[]) => items.map((token) => `<span class="typed-${token.kind}">${escapeHtml(token.text)}</span>`).join("");
  const row = (label: string, value: string) => `<p><span class="core-typed-label">${label}</span> <span class="core-typed-value">${value}</span></p>`;
  const typedRow = row("Deine Antwort", typed ? tokens(result.typed) : '<span class="typed-empty">Keine Eingabe</span>');
  return `<div class="core-typed-comparison" data-correct="${result.correct}">${result.correct ? "" : typedRow}${row("Richtig", tokens(result.expected))}</div>`;
}

const LINK_ICON = '<svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>';

/** Also for the options of a choice, which stand in the app's own page. */
export const DRAWN_FORMULA_CSS = ".core-math{display:inline-block;max-width:100%;overflow-x:auto;overflow-y:hidden;vertical-align:middle}.core-math svg{display:inline;max-width:none}.core-math-display{display:block;margin:1em 0;text-align:center}";
/** The surface behind a solution. The dark design's green for whole panels would vanish behind a word. */
function solvedSurface({ mode, colors: { success, "success-surface": surface } }: NotePresentationTheme) {
  if (mode !== "dark" || ![success, surface].every((color) => /^#[\da-f]{6}$/i.test(color))) return surface;
  const part = (color: string, at: number) => Number.parseInt(color.slice(at, at + 2), 16);
  return `#${[1, 3, 5].map((at) => Math.round(part(surface, at) * .8 + part(success, at) * .2).toString(16).padStart(2, "0")).join("")}`;
}

/** What makes a deletion one surface below the text instead of a mark within a line. */
const CLOZE_BLOCK = ":has(img:not(.latex),video,audio,table,ul,ol,p,div,blockquote,pre)";
const CLOZE_CSS = `
  .core-active-cloze{padding:.08em .25em;border-radius:6px;background:var(--core-cloze-solved);color:var(--core-text);font-weight:600;-webkit-box-decoration-break:clone;box-decoration-break:clone}
  .core-cloze-asked{padding-block:0;background:var(--core-action-soft)}
  .core-cloze-empty{display:inline-block;min-width:3.5em;text-align:center;line-height:1.35}
  .core-cloze-edge{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  .core-active-cloze${CLOZE_BLOCK}{display:block;box-sizing:border-box;width:fit-content;max-width:100%;margin:8px 0;padding:12px;border-radius:12px}
  .core-active-cloze${CLOZE_BLOCK} img:not(.latex){display:block;margin:8px 0 0;border-radius:6px}
  .core-active-cloze${CLOZE_BLOCK}>:is(img:first-child,.core-cloze-edge:first-child+img){margin-top:0}
  .core-active-cloze .core-active-cloze{display:inline;margin:0;padding:0;background:none}
  .katex .colorbox{border-radius:4px}
  .katex .vlist:has(.katex-rule)>span>.colorbox{clip-path:inset(.06em .1em round 4px)}
`;
/** An author's box around a deletion stays whole at the end of a line and is not drawn again around one inside it. */
const LAYOUT_CLOZE_CSS = ".cloze{-webkit-box-decoration-break:clone;box-decoration-break:clone}.cloze .cloze{margin:0!important;padding:0!important;border:0!important;background:none!important;box-shadow:none!important}";
const APP_PART_CSS = `
  .core-typed-comparison{display:grid;gap:.625rem;padding:.75rem 1rem;border-radius:.875rem;background:var(--core-danger-surface);box-shadow:inset 0 0 0 2px var(--core-danger)}
  .core-typed-comparison[data-correct="true"]{background:var(--core-success-surface);box-shadow:inset 0 0 0 2px var(--core-success)}
  .core-typed-cloze{margin:1.25rem 0}
  .core-typed-comparison p{display:grid;gap:.125rem;margin:0}
  .core-typed-label{color:color-mix(in srgb,var(--core-text-muted) 60%,var(--core-text));font-size:.875rem;font-weight:600}
  .core-typed-value{font-size:1.125rem;font-weight:600;letter-spacing:.02em}
  .typed-correct{color:color-mix(in srgb,var(--core-success) 70%,var(--core-text))}
  .typed-wrong{border-radius:.2em;background:color-mix(in srgb,var(--core-danger) 14%,transparent);color:var(--core-text);text-decoration:line-through 1.5px var(--core-danger)}
  .typed-missing{text-decoration:underline 2px var(--core-danger);text-underline-offset:.2em}
  .typed-empty{color:color-mix(in srgb,var(--core-text-muted) 60%,var(--core-text));font-weight:400;font-style:italic}
  .core-math-error{display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:.375rem;padding:.125rem .5rem;border-radius:.5rem;background:var(--core-danger-surface)}
  .core-math-error code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:.875em;white-space:pre-wrap}
  .core-math-error>span{color:var(--core-text-muted);font-size:.875rem;font-weight:600}
  .katex{display:inline-block;max-width:100%;overflow-x:auto;vertical-align:middle}
  .katex-display{max-width:100%;overflow:auto}
  ${DRAWN_FORMULA_CSS}
  math{max-width:100%}
  img.latex{vertical-align:middle}
  ${CLOZE_CSS}
`;
/** The pictures that Anki makes of LaTeX are black on transparent. */
const DARK_LATEX_CSS = "img.latex{filter:invert(1)}";

const NOTE_CARD_CSS = `
  body{background:var(--core-surface);color:var(--core-text)}
  .core-card-answer-separator{height:2px;margin:1.25rem 0;max-width:none;background:color-mix(in srgb,var(--core-text) 32%,transparent)}
  .core-note-instruction{margin:0 0 .5rem;color:var(--core-text-muted);font-size:.875rem;font-weight:600}
  [hidden]{display:none!important}
  .core-note-field+.core-note-field{margin-top:.75rem}
  ${FOLD_LOOK_CSS}${FOLD_CSS}
  .core-note-supplement{margin-top:1.25rem}
  .core-note-supplement h3{margin:0 0 .125rem;color:var(--core-text-muted);font-size:.875rem;font-weight:600;line-height:1.5}
  .core-note-sources{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin-top:1.25rem}
  .core-source-link{display:inline-flex;align-items:center;gap:.375rem;min-height:44px;padding:0 .875rem;border:1px solid var(--core-border);border-radius:.75rem;color:var(--core-text);font-size:.875rem;font-weight:600;text-decoration:none}
  .core-source-link svg{flex-shrink:0;color:var(--core-text-muted)}
  .core-source-link:hover{background:var(--core-surface-muted)}
  ${OCCLUSION_CSS}
  audio{display:block;width:100%;max-width:28rem;margin:.75rem 0}
  .core-template-image{max-height:2.25rem}
  ${CORE_LAYOUT_TYPOGRAPHY}
  .core-line{display:block}
  video{display:block;max-width:100%;margin:.75rem 0;border-radius:.75rem}
  svg{max-width:100%}
  svg:not([fill]){fill:currentColor}
  ${APP_PART_CSS}
`;

/** The review frame below the question holds the answer alone; `:first-child` would also match a line below plain text. */
const REVIEW_ANSWER_CSS = "body:has(>.core-card-answer-separator:first-child){padding-top:0}.core-card-answer-separator:first-child{margin-top:.25rem}";

const themeCss = new WeakMap<NotePresentationTheme["colors"], string>();
function themeVariables(theme: NotePresentationTheme) {
  const { colors } = theme;
  let css = themeCss.get(colors);
  if (css === undefined) themeCss.set(colors, css = `:root{${Object.entries(colors).map(([name, value]) => `--core-${name}:${value}`).join(";")};--core-cloze-solved:${solvedSurface(theme)}}`);
  return css;
}

type LayoutTemplate = NoteTypeSource["templates"][number];
type LayoutSide = "question" | "answer";
/** The deletion that `{{type:cloze:Field}}` asks for by keyboard; `comparison` is empty until something was typed. */
interface TypedCloze { fieldId: string; comparison: string }
interface LayoutContext {
  fields: Map<string, NoteField>; special: Record<string, string>; side: LayoutSide; ordinal: number; typedAnswer: string | undefined;
  ignoresAccents: boolean;
  /** How the layout shows deletions; see `renderClozes`. */
  clozes: "layout" | "marked";
  choice: boolean;
  /** Keeps what is read aloud, as blocks for `SPOKEN`. */
  spoken: boolean;
  /** `{{type:}}` shows the answer; the question leaves the input to the app. */
  solved: boolean;
  /** Fields the expansion has shown so far, `special:FrontSide` included. */
  shown: Set<string>;
  /** A deletion of this card was shown. */
  deletion: boolean;
  /** Expands to the markup of Anki's page, which the template's scripts expect. */
  page: boolean;
  /** What becomes of `{{type:cloze:}}`, whose input stands below the card; null until one is met. */
  typedCloze: "hidden" | "shown" | null;
  typed: TypedCloze | null;
}
/** The CoRe design's expansion: `cloze` leaves the deletions of a cloze text to the renderer, null outside of cloze contents. */
interface CoreContext extends LayoutContext {
  cloze: "keep" | "skip" | null; accent: string;
  /** Shown fields with their filters and whether they are folded or in a tag, but not deletions, which an answer shows anew. */
  uses: Set<string>;
  /** Fields the question leaves for the answer, whole or the parts that the template's CSS hides. */
  withheld: Set<string>;
  /** The `uses` of the question above an answer. */
  asked: Set<string> | null;
  /** What takes the place of the fields that became masks or options; null for other contents. */
  stand: typeof PICTURE_MARK | typeof OPTION_MARK | null;
  template: CoreTemplate;
}

interface PreparedLayoutCss { ownDesign: boolean; clozes: "layout" | "marked"; css: string; base: number; media: string[]; rtl: boolean; blur: string | null; nightSurfaces: boolean }
// Each note type's CSS and each template's parsed sides are prepared once, not per card or page turn.
const layoutCssCache = new WeakMap<NoteTypeSource, PreparedLayoutCss>();
const layoutAstCache = new WeakMap<LayoutTemplate, Record<"front" | "back", SafeTemplateAstNode[]>>();
const coreTemplateCache = new WeakMap<LayoutTemplate, CoreTemplate>();

/** `@import` up to its end, also behind an address or comment with semicolons; comments and strings match first and stay. */
const CSS_IMPORTS = /\/\*[\s\S]*?\*\/|"[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*"|'[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*'|@import(?:\/\*[\s\S]*?\*\/|"[^"\n]*"|'[^'\n]*'|\([^"')\n]*\)|[^;"'{}])*;?/gi;

/** `@import` and remote `url()` would load from outside the frame; `</style` would end its style element. */
const frameCss = (css: string) => css.replace(CSS_IMPORTS, (match) => match.startsWith("@") ? "" : match).replace(/url\(['"\s]*(?:[a-z][\w+.-]*:)?\/\/[^)]*\)/gi, "none").replace(/<\/style/gi, "<\\/style");

function layoutCss(source: NoteTypeSource) {
  let prepared = layoutCssCache.get(source);
  if (!prepared) {
    const { css, base } = coreCardCss(frameCss(source.css));
    prepared = {
      ownDesign: hasOwnDesign(source.css),
      clozes: hasOwnCloze(source.css) ? "layout" : "marked",
      css,
      base,
      media: cssMediaNames(css),
      rtl: /\.card\b[^{}]*\{[^}]*direction\s*:\s*rtl/i.test(css),
      blur: pictureBlur(source),
      nightSurfaces: hasNightSurfaces(source),
    };
    layoutCssCache.set(source, prepared);
  }
  return prepared;
}

function ownTemplate(note: Note, card: Card, source: NoteTypeSource | null | undefined): LayoutTemplate | null {
  if (!source || source.id !== note.noteTypeSourceId || !readsTemplate(note.translator?.id)) return null;
  return (source.kind === 1 || note.content.interaction.kind !== "reveal" ? source.templates[0] : source.templates.find((item) => `anki-${item.ordinal}` === card.promptKey)) ?? null;
}

const templateNodes = (source: NoteTypeSource, html: string) =>
  compileSafeTemplate(html, source.fields.map(({ name, ordinal }) => ({ id: `f${ordinal}`, name }))).ast.nodes;

function layoutAst(source: NoteTypeSource, template: LayoutTemplate) {
  let ast = layoutAstCache.get(template);
  if (!ast) {
    ast = { front: templateNodes(source, template.front), back: templateNodes(source, template.back) };
    layoutAstCache.set(template, ast);
  }
  return ast;
}

/** Stands before Anki's `<hr id=answer>` while the sanitizer drops the id. */
const ANSWER_MARK = "\uE000";
/** Stands for the picture with its masks, and for an option or solution, which the app shows itself. */
const PICTURE_MARK = "\uE001";
const OPTION_MARK = "\uE002";
/** Follows the solved sentence whose deletion was typed. */
const SENTENCE_MARK = "\uE008";
const BLOCK_TAG = /(<\/?(?:br|div|hr|li|ol|p|section|table|tbody|td|tr|ul|h[1-6])\b[^>]*>)/i;
/** Equal elements in a row hold the places a script fills with options. */
const PLACEHOLDERS = /(<(\w+)\b[^>]*>([^<>]+)<\/\2>)(?:\s*\1)+/g;
/** What stands in a line of its own above an option or the solution. */
const OPTION_LABEL = /^(?:\(?[a-z\d]{1,2}[).:]?|(?:(?:richtige?|korrekte?|correct|right)\s+)?(?:antwort(?:en|möglichkeiten)?|lösung(?:en)?|optionen|answers?|solutions?|options|choices)\s*:?)$/i;
const tagsOf = (html: string) => (html.match(/<[^>]*>/g) ?? []).join("");

/** A line that only labels an option, the solution or, as `x %`, the result a script fills in goes with it. */
function withoutOptionLines(html: string) {
  const lines = html.replace(PLACEHOLDERS, (row, _first, _tag, text: string) => /\p{L}/u.test(text) ? "" : row).split(BLOCK_TAG);
  let above = false;
  for (let index = lines.length - 1; index >= 0; index -= 2) {
    const line = lines[index];
    if (line.includes(OPTION_MARK) || /\bx %/.test(line)) {
      lines[index] = line.split(FIELD_MARK).map((part) => part.includes(OPTION_MARK) || /\bx %/.test(part) ? tagsOf(part) : part).join(FIELD_MARK);
      above = true;
    } else if (notePlainText(line)) {
      if (above && OPTION_LABEL.test(notePlainText(line))) lines[index] = tagsOf(line);
      above = false;
    }
  }
  return lines.join("").replace(/<li\b[^>]*>\s*<\/li>|<table\b[^>]*>(?:\s|<\/?(?:tbody|thead|tr|td|th)\b[^>]*>)*<\/table>/gi, "");
}

interface FieldPlace { start: number; end: number; role?: NoteField["role"] }
/** Clears the texts of the template of what belonged to parts left out and arranges them; the field values, given by their places, stay as they are. */
function withArrangedTexts(html: string, places: FieldPlace[], core: CoreContext | null) {
  const options = core?.stand === OPTION_MARK;
  const values: Array<{ html: string; role?: string }> = [];
  let texts = "";
  let cursor = 0;
  for (const { start, end, role } of places) {
    const value = html.slice(start, end);
    if (!value.trim()) continue;
    // The additions of a choice hold its solution.
    values.push({ html: value, role: options && role === "extra" ? undefined : role });
    texts += html.slice(cursor, start) + FIELD_MARK;
    cursor = end;
  }
  texts += html.slice(cursor);
  const cleared = options || texts.includes(LEFT_OUT_MARK) ? withoutRemains(options ? withoutOptionLines(texts) : texts) : texts;
  return arrangeTemplateTexts(cleared, values, core !== null);
}

interface CoreTemplate {
  /** Without what a script would have kept for the back; the app itself hides the solution of a picture or a choice. */
  front: SafeTemplateAstNode[];
  wholeFront: SafeTemplateAstNode[];
  back: SafeTemplateAstNode[];
  /** The template's own HTML is sanitized once here; with fields inside its tags only the expanded card can be. */
  clean: boolean;
  /** The back's own texts: whether one shows nothing or the same as one of the front, its tags alone, its HTML without breaks at its start, and whether it goes on with the last line and what it adds to it. */
  leading: Map<SafeTemplateAstNode, { blank: boolean; repeats: boolean; marksAnswer: boolean; tags: string; html: string; line: { continues: boolean; starts: boolean; html: string; tags: string } }>;
  /** Holds a folded section of its own. */
  folds: boolean;
  /** Fields that only a script or a control would reveal, by the side they stand on. */
  concealed: Record<"front" | "back", string[]>;
  /** Fields that only stand inside tags: a link behind a control, or values for a script. */
  inTags: string[];
  inScripts: string[];
  /** Every field the back names, and those that the front hides by CSS while the back shows them: they answer. */
  onBack: string[];
  revealed: string[];
  /** Front fields in `<div hidden>`, unless a script there looks for it or draws: a picture then only loads for the back and may hold its solution. */
  preloaded: string[];
  /** A field as the CSS shows it on a side. */
  field: Record<"question" | "answer", ReturnType<typeof visibleField>>;
}

const headingsCache = new WeakMap<LayoutTemplate, Map<string, string>>();
function templateHeadings(template: LayoutTemplate) {
  let headings = headingsCache.get(template);
  if (!headings) headingsCache.set(template, headings = authorHeadings(template.back));
  return headings;
}

const withoutFields = (nodes: SafeTemplateAstNode[], ids: string[]): SafeTemplateAstNode[] => nodes.map((node) =>
  node.kind === "conditional" ? { ...node, children: withoutFields(node.children, ids) } : node.kind === "field" && ids.includes(node.fieldId) ? { kind: "text", value: LEFT_OUT_MARK } : node);

function coreTemplate(source: NoteTypeSource, template: LayoutTemplate) {
  let prepared = coreTemplateCache.get(template);
  if (!prepared) {
    const flat = (nodes: SafeTemplateAstNode[]): SafeTemplateAstNode[] => nodes.flatMap((node) => node.kind === "conditional" ? flat(node.children) : [node]);
    const fieldIds = (nodes: SafeTemplateAstNode[]) => flat(nodes).flatMap((node) => node.kind === "field" && !node.filters.some((filter) => filter === "type" || filter.startsWith("tts")) ? [node.fieldId] : []);
    const hidden = hiddenByScripts(template.front, source.css);
    const sides = [template.front, template.back.replace(/<hr\b[^>]*\bid\s*=\s*["']?answer\b/gi, `${ANSWER_MARK}$&`)].map((side, index) =>
      // A logo or icon of the template gets its size from the CSS; a picture from a field sits in a tag of its own.
      visibleTemplate(side, source.css, template.ordinal, index ? null : hidden).replace(/<img\b(?![^>]*(?:\{\{|\s(?:(?:width|height)\s*=|class\s*=\s*["']?[^"'>]*\bblur\b)))/gi, '<img class="core-template-image"'));
    const cleaned = sides.map((side) => sanitizeNoteHtml(side).replace(/\{\{[^{}]*\}\}/g, (field) => field.replace(/&lt;/g, "<").replace(/&gt;/g, ">")));
    const clean = ![...sides, ...cleaned].some((html) => /<[a-z/][^<>]*\{\{/i.test(html));
    const [wholeFront, back] = (clean ? cleaned : sides).map((html) => templateNodes(source, html));
    // A back that repeats the front and shows one of its fields again counts on a script that kept the field hidden before, if there is one.
    const again = source.kind !== 1 && /<script\b/i.test(template.front) && flat(back).some((node) => node.kind === "front-side") ? fieldIds(back) : [];
    const keepsBack = fieldIds(wholeFront).some((id) => !again.includes(id)) ? again : [];
    const front = keepsBack.length ? withoutFields(wholeFront, keepsBack) : wholeFront;
    const frontTexts = new Set(flat(front).map((node) => node.kind === "text" ? notePlainText(node.value) : ""));
    const shownBehind = fieldIds(back);
    const visible = new Set([...fieldIds(front), ...shownBehind]);
    const [markupFront, markupBack] = [template.front, template.back].map((html) => html.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/gi, ""));
    const invisible = (html: string) => [...new Set(fieldIds(templateNodes(source, html)))].filter((id) => !visible.has(id));
    const concealed = { front: invisible(markupFront.replace(/<[^>]*>/g, "")), back: invisible(markupBack.replace(/<[^>]*>/g, "")) };
    prepared = {
      front, wholeFront, back, clean,
      folds: sides.some((side) => side.includes("<details")),
      leading: new Map(flat(back).flatMap((node) => {
        if (node.kind !== "text") return [];
        const value = node.value.replaceAll(ANSWER_MARK, "");
        const text = notePlainText(value);
        const [, below] = node.value.split(ANSWER_MARK);
        const partial = /<img\b|<[^>]*$/i.test(value);
        const lines = value.split(/<\/?(?:br|div|hr|li|p|section|table|td|tr|h[1-6])\b[^>]*>/i);
        const tags = (html: string) => (html.match(/<(?!br\b|hr\b)[^>]*>/gi) ?? []).join("");
        return [[node, {
          blank: !text && !partial,
          repeats: frontTexts.has(text) && !partial && !notePlainText(below ?? ""),
          marksAnswer: below !== undefined,
          tags: (text && " ") + tags(value),
          html: value.replace(/^(?:\s|&nbsp;|<[^>]*>)+/, (start) => start.replace(/<[bh]r\b[^>]*>/gi, "")),
          line: { continues: Boolean(notePlainText(lines[0])), starts: lines.length > 1, html: lines.at(-1)!, tags: tags(lines.at(-1)!) },
        }]];
      })),
      concealed,
      onBack: fieldIds(templateNodes(source, fieldUses(template.back).join(""))),
      revealed: fieldIds(templateNodes(source, markupFront.replace(/<[^>]*>/g, ""))).filter((id) => shownBehind.includes(id) && !fieldIds(front).includes(id)),
      inScripts: invisible(scriptFieldUses(`${template.front}${template.back}`).join("")),
      preloaded: /<canvas\b|\[hidden\]|\(\s*["'`][^"'`]*\bimg\b/i.test(template.front) ? [] : fieldIds(templateNodes(source, [...markupFront.matchAll(/<(\w+) hidden>\s*(\{\{[^{}]*\}\})\s*<\/\1>/gi)].map((match) => match[2]).join(""))),
      inTags: invisible(markupFront + markupBack).filter((id) => !concealed.front.includes(id) && !concealed.back.includes(id)),
      field: { question: visibleField(template.front, source.css, template.ordinal, "front"), answer: visibleField(template.back, source.css, template.ordinal, "back") },
    };
    coreTemplateCache.set(template, prepared);
  }
  return prepared;
}

// Like Anki, a field with only ASCII whitespace and bare `<br>` or `<div>` counts as empty in `{{#Field}}`; `&nbsp;` does not.
const emptyField = (html: string) => /^(?:[ \t\n\v\f\r]|<\/?(?:br|div) ?\/?>)*$/i.test(html);

function hasCloze(value: string, ordinal: number) {
  for (let start = nextCloze(value, 0); start >= 0; start = nextCloze(value, start + 1)) if (clozeAt(value, start)?.ordinals.includes(ordinal)) return true;
  return false;
}

/** The deletions of this card alone, as `{{cloze-only:Field}}` shows them. */
function onlyClozes(value: string, context: Pick<LayoutContext, "ordinal" | "side">): string[] {
  const { ordinal, side } = context;
  const texts: string[] = [];
  for (let start = nextCloze(value, 0); start >= 0;) {
    const token = clozeAt(value, start);
    if (token) texts.push(...(!token.ordinals.includes(ordinal) ? onlyClozes(token.text, context) : [side === "question" ? token.hint || "…" : renderClozes(token.text, ordinal, side, false, "", "page").replace(/<\/?span\b[^>]*>/g, "")]));
    start = nextCloze(value, token ? token.end : start + 1);
  }
  return texts;
}

/** What a learner types for the deletions of a card: like Anki, equal ones once and others in a row. */
function clozeSolution(html: string, ordinal: number): string {
  const texts = onlyClozes(sanitizeNoteHtml(html), { ordinal, side: "answer" }).map((text) => typedText(withoutSpoken(text))).filter(Boolean);
  return new Set(texts).size === 1 ? texts[0] : texts.join(", ");
}

const pageTypeIn = (solution: string, context: LayoutContext) =>
  context.solved ? `<code id=typeans>${escapeHtml(solution)}</code>` : `<center><input type=text id=typeans ${TYPE_IN_ATTRIBUTE}></center>`;

function layoutFilter(value: string, filter: string, name: string, context: LayoutContext) {
  // On Anki's page the plain text is markup again, so a script can take a field as JSON.
  if (filter === "text") return context.page ? notePlainText(value.replace(/<!--[\s\S]*?-->|<[^>]*>/g, "")) : escapeHtml(notePlainText(value));
  // Anki shows nothing for a field without a deletion of this card, e.g. `{{cloze:Extra}}` on another card.
  if (filter === "cloze-only") {
    const texts = onlyClozes(value, context);
    if (texts.length && context.side === "question") context.deletion = true;
    return texts.join(", ");
  }
  if (filter === "cloze") {
    // The deletion only made the card of a choice; the import took it out of the question.
    if (context.choice) return value;
    if (!hasCloze(value, context.ordinal) || (isCoreContext(context) && context.cloze === "skip")) return "";
    context.deletion = true;
    // Anki leaves no tag inside a formula, so a script finds it in one piece.
    if (context.page) return renderClozes(value, context.ordinal, context.side, false, "", "page").replace(/\\[([][\s\S]*?\\[\])]/g, (formula) => formula.replace(/<[^>]*>/g, ""));
    return !isCoreContext(context) ? renderClozes(value, context.ordinal, context.side, false, "", context.clozes)
      : context.cloze ? value : renderClozes(value, context.ordinal, context.side, false, context.accent);
  }
  if (filter === "hint") {
    if (context.page && !emptyField(value)) {
      const id = `hint${context.side}${context.shown.size}x${value.length}`;
      return `<a class=hint href="#" onclick="this.style.display='none'; document.getElementById('${id}').style.display='block'; return false;" draggable=false>${name}</a><div id="${id}" class=hint style="display: none">${value}</div>`;
    }
    return emptyField(value) ? "" : isCoreContext(context) ? hintHtml(name, value) : `<details><summary>${escapeHtml(name)}</summary>${value}</details>`;
  }
  if (filter === "type") {
    if (context.page) return pageTypeIn(typedText(value), context);
    if (!context.solved) return "";
    return context.typedAnswer !== undefined ? typedComparisonHtml(typedText(value), context.typedAnswer, context.ignoresAccents) : isCoreContext(context) && context.cloze ? "" : value;
  }
  if (filter === "furigana" || filter === "kana" || filter === "kanji") return rubyText(value, filter);
  // Speech runs through the app's read-aloud buttons; Anki leaves unknown add-on filters' text unchanged.
  return !/^tts(?:\s|$)/.test(filter) ? value : context.spoken ? spokenField(filter.slice(3), name, value) : "";
}

/** Without what `visibleField` adds, so that only parts left out make a difference. */
const unspaced = (html: string) => html.replace(/ class="core-line"| /g, "");
const fieldUse = (node: { fieldId: string; filters: string[] }) => [...node.filters, node.fieldId].join(":");
const hintHtml = (name: string, html: string) => `<details><summary>${escapeHtml(name)}</summary><div class="core-note-hint">${html}</div></details>`;
const isCoreContext = (context: LayoutContext): context is CoreContext => "cloze" in context;

/** Text that ends inside a tag, also one with `>` in a quoted attribute. */
const OPEN_TAG = /<[a-z/](?:[^<>"']|"[^"]*"|'[^']*')*(?:"[^"]*|'[^']*)?$/i;

// Finding the last tag in a long template text is slow, and every card asks again.
const openTags = new WeakMap<SafeTemplateAstNode, boolean>();
function endsInTag(node: SafeTemplateAstNode & { kind: "text" }) {
  let open = openTags.get(node);
  if (open === undefined) openTags.set(node, open = OPEN_TAG.test(node.value));
  return open;
}

/** A field as the card's CSS shows it; the answer adds what the question left out. */
function styledField(field: NoteField, name: string, core: CoreContext) {
  const html = core.template.clean ? cleanHtml(field) : field.html;
  const shown = core.template.field[core.side](name, html);
  if (core.side === "question" && shown !== html && unspaced(shown) !== unspaced(html)) core.withheld.add(field.id);
  return shown;
}

/** Anki's template expansion; a field inside a tag, such as `data-x="{{Field}}"`, is inserted as escaped text. */
function expandLayout(nodes: SafeTemplateAstNode[], context: LayoutContext | CoreContext) {
  let html = "";
  let inTag = false;
  let tagStart = 0;
  let values: FieldPlace[] = [];
  const core = isCoreContext(context) ? context : null;
  // An answer below its question does not begin with a break, nor by repeating the question up to its end mark.
  let leading = Boolean(core?.asked);
  let repeating = leading;
  // The part of the repeated question that stands on the last line.
  let line: { start: number; nodes: SafeTemplateAstNode[] } = { start: 0, nodes: [] };
  const repeated = new Set<string>();
  const value = (fieldId: string, name: string) => fieldId.startsWith("special:") ? context.special[name] ?? "" : context.fields.get(fieldId)?.html ?? (core?.stand === PICTURE_MARK ? PICTURE_MARK : "");
  const shownValue = (fieldId: string, name: string) => {
    const field = context.fields.get(fieldId);
    if (!core) return value(fieldId, name);
    return field ? styledField(field, name, core) : escapeHtml(value(fieldId, name));
  };
  const folded = () => {
    const start = html.lastIndexOf("<details");
    return start > html.lastIndexOf("</details") && !/\sopen\b/.test(html.slice(start, html.indexOf(">", start)));
  };
  const repeatLine = () => {
    if (!repeating || !line.nodes.some((part) => part.kind === "field")) return;
    html = html.slice(0, line.start);
    values = values.filter(({ end }) => end <= line.start);
    walk(line.nodes);
  };
  const walk = (items: SafeTemplateAstNode[]) => {
    for (const node of items) {
      if (node.kind === "text") {
        const length = html.length;
        const start = leading ? core!.template.leading.get(node)! : null;
        leading = Boolean(start && (start.blank || (repeating && start.repeats)));
        if (start?.line.continues && !leading) repeatLine();
        html += !start ? core ? node.value.replaceAll(ANSWER_MARK, "") : node.value : leading ? start.tags : start.html;
        if (leading) {
          if (start!.line.starts) line = { start: html.length - start!.line.tags.length, nodes: [] };
          line.nodes.push({ kind: "text", value: start!.line.html });
        }
        if (start?.marksAnswer) repeating = false;
        if (!inTag) tagStart = length;
        inTag = !core?.template.clean && (inTag ? !node.value.includes(">") || OPEN_TAG.test(html.slice(tagStart)) : endsInTag(node));
      }
      else if (node.kind === "front-side") {
        values.push({ start: html.length, end: html.length + context.special.FrontSide.length });
        html += context.special.FrontSide;
        repeating = false;
        context.shown.add("special:FrontSide");
      }
      else if (node.kind === "conditional") {
        if (emptyField(value(node.fieldId, node.sourceName)) === node.inverted) walk(node.children);
      } else {
        if (core?.stand && !node.fieldId.startsWith("special:") && !context.fields.has(node.fieldId)) {
          if (!inTag && !node.filters.includes("cloze")) html += core.stand;
          continue;
        }
        const typedCloze = node.filters.includes("type") && node.filters.includes("cloze");
        if (typedCloze && context.typedCloze !== "shown") {
          context.typedCloze = "hidden";
          if (context.page) html += pageTypeIn(clozeSolution(value(node.fieldId, node.sourceName), context.ordinal), context);
          continue;
        }
        const role = core?.fields.get(node.fieldId)?.role ?? "";
        // A field that is no card text, such as a colour, still counts inside a tag.
        const supplement = role === "extra" || role === "source" || (role === "note" && !inTag);
        if (supplement && core!.side === "question") {
          if (!node.filters.some((filter) => filter.startsWith("tts"))) core!.withheld.add(node.fieldId);
          if (!inTag) html += LEFT_OUT_MARK;
          continue;
        }
        // One that the back repeats above its answer follows the answer with its name.
        if (supplement && leading && repeating && core!.withheld.has(node.fieldId)) continue;
        // An answer that shows openly what the question folds away or only holds in a tag, such as a link to a dictionary, does not repeat it.
        const use = core && `${inTag ? "tag:" : core.template.folds && folded() ? "folded:" : ""}${fieldUse(node)}`;
        if (leading && repeating && core!.asked!.has(use!)) {
          line.nodes.push(node);
          repeated.add(use!);
          continue;
        }
        // The question left a supplement out, so the texts around it may still repeat the front's.
        if (leading && !supplement && !emptyField(value(node.fieldId, node.sourceName))) {
          leading = false;
          // An answer that goes through the question and adds to its lines, such as reasons to options, repeats the line it adds to.
          if ([...core!.asked!].some((use) => !repeated.has(use))) repeatLine();
        }
        const shown = shownValue(node.fieldId, node.sourceName);
        if (!node.filters.includes("type") && !emptyField(shown)) {
          context.shown.add(node.fieldId);
          if (!(core?.cloze && node.filters.includes("cloze")) && !core?.withheld.has(node.fieldId)) core?.uses.add(use!);
        }
        // Anki applies the filter next to the field name first.
        const filtered = node.filters.reduceRight((current, filter) => typedCloze && filter === "type" ? current : layoutFilter(current, filter, node.sourceName, context), shown);
        const hinted = core?.side === "question" && core.fields.get(node.fieldId)?.role === "hint" && !node.filters.includes("hint") && !emptyField(filtered)
          && html.lastIndexOf("<details") <= html.lastIndexOf("</details");
        const start = html.length;
        html += inTag ? escapeHtml(notePlainText(filtered)) : hinted ? hintHtml(node.sourceName, filtered) : filtered;
        if (context.side === "answer" && node.fieldId === context.typed?.fieldId && node.filters.includes("cloze") && !inTag && hasCloze(shown, context.ordinal)) {
          if (context.page) html += typedCloze ? pageTypeIn(clozeSolution(shown, context.ordinal), context) : "";
          else if (!folded()) html += SENTENCE_MARK;
        }
        if (!inTag) values.push({ start, end: html.length, role: context.fields.get(node.fieldId)?.role });
      }
    }
  };
  walk(nodes);
  return context.page ? html : withArrangedTexts(html, values, core);
}

/** Without a plain `{{cloze:}}` on the side, `{{type:cloze:}}` shows its deletion. */
function expandSide(nodes: SafeTemplateAstNode[], context: LayoutContext | CoreContext) {
  const html = expandLayout(nodes, context);
  if (context.typedCloze !== "hidden" || context.deletion) return html;
  context.typedCloze = "shown";
  return expandLayout(nodes, context);
}

const sentences = (nodes: SafeTemplateAstNode[], fieldId: string): number => nodes.reduce((count, node) =>
  count + (node.kind === "conditional" ? sentences(node.children, fieldId) : Number(node.kind === "field" && node.fieldId === fieldId && node.filters.includes("cloze"))), 0);
/** A template can set the whole sentence as a formula, which would take the comparison in. */
const markBehindFormula = (html: string) => html.replace(MATH, (formula) => formula.includes(SENTENCE_MARK) ? formula.replaceAll(SENTENCE_MARK, "") + SENTENCE_MARK : formula);
const SENTENCE_END = /^(?:[\s.,;:!?)\]]|<\/(?:a|b|em|font|h[1-6]|i|mark|p|small|span|strong|u)>)*/i;
/** Puts the comparison of a typed deletion below its sentence, or at the end where the back shows none. */
function withClozeComparison(html: string, typed: TypedCloze | null): string {
  if (!typed) return html;
  const [sentence, ...others] = markBehindFormula(html).split(SENTENCE_MARK);
  const rest = others.join("");
  if (!typed.comparison) return sentence + rest;
  const end = SENTENCE_END.exec(rest)![0];
  return sentence + end + typed.comparison + rest.slice(end.length).replace(/^(?:\s|&nbsp;|<br\b[^<>]*>|<span class="core-gap"> <\/span>)+/i, "");
}

/** `{{type:nc:Field}}` takes an answer without its accents. */
const ignoresAccents = ({ front, back }: LayoutTemplate) => /\{\{[^{}]*\btype:\s*nc:/.test(front + back);

interface TemplateCard { note: Note; card: Card; source: NoteTypeSource; template: LayoutTemplate; deckName: string; typedAnswer: string | undefined; typed: TypedCloze | null }

/** Anki's card number: the deletion number of a cloze card, otherwise the template's; `{{cloze:}}` and `{{#c2}}` use it. */
function cardNumber({ card, template }: TemplateCard) {
  if (card.promptKey.startsWith("anki-")) return Number(card.promptKey.slice(5)) + 1;
  const deletion = Number(card.promptKey.split(":")[1]);
  return Number.isFinite(deletion) ? deletion : template.ordinal + 1;
}

/** In Anki's order, which imported tags mostly have. */
const sortedTags = (tags: string[]) => tags.every((tag, index) => !index || tags[index - 1].toLowerCase() <= tag.toLowerCase()) ? tags : tags.map((tag) => [tag.toLowerCase(), tag]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, tag]) => tag);

function questionContext(input: TemplateCard, page = false): LayoutContext {
  const { note, card, source, template, deckName, typedAnswer, typed } = input;
  const ordinal = cardNumber(input);
  return {
    fields: new Map(note.content.fields.map((field) => [field.id, field])),
    special: {
      Tags: sortedTags(note.content.tags).join(" "), Type: source.name, Card: template.name, CardID: card.ankiCardId ?? "", CardFlag: card.ankiFlag ? `flag${card.ankiFlag}` : "",
      Deck: deckName, Subdeck: deckName.split("::").at(-1)!,
      FrontSide: "", [`c${ordinal}`]: "1",
    },
    side: "question",
    ordinal,
    // On the back of a typed deletion every other input would compare the same answer again.
    typedAnswer: typed ? undefined : typedAnswer,
    ignoresAccents: typedAnswer !== undefined && ignoresAccents(template),
    clozes: layoutCss(source).clozes,
    choice: note.content.interaction.kind === "choice",
    spoken: false,
    solved: false,
    shown: new Set(),
    deletion: false,
    page,
    typedCloze: null,
    typed,
  };
}

/** Null unless the question of a cloze card shows `{{type:cloze:Field}}` as its first input, which decides as in Anki, and there is text to type. */
function typedClozeOf(input: TemplateCard): TypedCloze | null {
  const { note, source, template, typedAnswer } = input;
  if (note.content.interaction.kind !== "cloze" || !/\{\{[^{}]*\btype\s*:/.test(template.front)) return null;
  const { fields, special, ordinal } = questionContext(input);
  const firstInput = (nodes: SafeTemplateAstNode[]): SafeTemplateAstNode & { kind: "field" } | null => {
    for (const node of nodes) {
      if (node.kind === "field" && node.filters[0] === "type") return node;
      if (node.kind !== "conditional") continue;
      const value = (node.fieldId.startsWith("special:") ? special[node.sourceName] : fields.get(node.fieldId)?.html) ?? "";
      const found = emptyField(value) === node.inverted && firstInput(node.children);
      if (found) return found;
    }
    return null;
  };
  const node = firstInput(coreTemplate(source, template).wholeFront);
  const solution = node?.filters.includes("cloze") ? clozeSolution(fields.get(node.fieldId)?.html ?? "", ordinal) : "";
  if (!node || !solution) return null;
  return { fieldId: node.fieldId, comparison: typedAnswer === undefined ? "" : `<div class="core-typed-cloze">${typedComparisonHtml(solution, typedAnswer, node.filters.includes("nc"))}</div>` };
}

/** Fields added in CoRe's editor have no place in the template; a reverse card answers the forward card's additional questions. */
function addedFields({ content: { fields, interaction } }: Note, { promptKey }: Card) {
  const added = fields.filter((field) => !/^f\d+$/.test(field.id) && field.html.trim());
  if (!added.length) return added;
  const answered = interaction.kind === "reveal" ? interaction.prompts.find((prompt) => prompt.key === promptKey)?.answerFieldIds ?? [] : [];
  return added.map((field) => field.role === "prompt" && answered.includes(field.id) ? { ...field, role: "answer" as const } : field);
}

/** They follow the original layout, which neither the template nor its scripts can know of. */
function addedBelow(note: Note, card: Card, ordinal: number, side: LayoutSide, clozes: LayoutContext["clozes"]): string {
  return addedFields(note, card).map((field) => {
    const html = note.content.interaction.kind === "cloze" ? renderClozes(field.html, ordinal, side, false, "", clozes) : field.html;
    if (field.role === "prompt") return `<div>${html}</div>`;
    if (field.role === "hint") return `<details><summary>${escapeHtml(field.name)}</summary>${html}</details>`;
    return side === "question" || field.role === "note" ? "" : `<div><b>${escapeHtml(field.name)}</b><br>${html}</div>`;
  }).join("");
}

/**
 * The card's own template without its design, for the CoRe design: the text, order, sections and pictures its author
 * put around the fields. Null when the question would show no field.
 */
function expandCoreTemplate(input: TemplateCard, side: LayoutSide, accent: string) {
  const { note, card, source, template } = input;
  const prepared = coreTemplate(source, template);
  const { back, concealed, inTags } = prepared;
  const { interaction } = note.content;
  const front = interaction.kind === "reveal" ? prepared.front : prepared.wholeFront;
  const cloze = interaction.kind === "cloze";
  const occlusion = interaction.kind === "image-occlusion";
  // Its answer takes the place of the question.
  const replacesFront = cloze || occlusion;
  const stand = occlusion ? PICTURE_MARK : interaction.kind === "choice" ? OPTION_MARK : null;
  const context: CoreContext = { ...questionContext(input), cloze: cloze ? "keep" : null, accent, uses: new Set(), withheld: new Set(), asked: null, stand, template: prepared };
  const blocks = (items: NoteField[]) => items.map((field) => `<div class="core-note-field">${styledField(field, field.name, context)}</div>`).join("");
  let question = expandSide(front, context);
  // A script was meant to fill the front: the fields that ask follow its own text, above what it folds away.
  const prompt = interaction.kind === "reveal" && interaction.prompts.find((item) => item.key === card.promptKey);
  const asking = cloze ? context.deletion ? [] : note.content.fields.filter((field) => field.role === "prompt" && hasCloze(field.html, context.ordinal))
    : !prompt ? note.content.fields.filter((field) => field.role === "prompt") : prompt.questionFieldIds.flatMap((id) => context.fields.get(id) ?? []).filter((field) => field.role === "prompt" || field.role === "answer");
  const preloaded = asking.some((field) => prepared.preloaded.includes(field.id) && !notePlainText(field.html));
  const filled = preloaded ? [] : asking.filter((field) => field.html.trim());
  const scripted = cloze ? !context.deletion : !context.shown.size || (filled.length > 0 && !filled.some((field) => context.shown.has(field.id)));
  // A script would have kept the answer apart: a text that the back reveals, or the only one that the card has. For a picture `preloaded` decides.
  const answered = !scripted || !prompt ? [] : filled.filter((field) => notePlainText(field.html) && (prepared.revealed.includes(field.id)
    || (filled.length === 1 && !prepared.onBack.some((id) => id !== field.id && context.fields.get(id)?.html.trim()))));
  const asked = scripted ? filled.filter((field) => !answered.includes(field)) : [];
  if (answered.length && !asked.length) question += '<p class="core-note-instruction">Die Frage entsteht durch ein Script, das hier nicht läuft.</p>';
  else if (scripted && (asked.length || !occlusion)) {
    if (!asked.length && !(preloaded && notePlainText(question))) return null;
    const folded = question.search(/<details\b|$/);
    question = question.slice(0, folded) + blocks(asked) + question.slice(folded);
    for (const field of asked) { context.shown.add(field.id); context.uses.add(field.id); }
  }
  const fields = (ids: string[]) => ids.flatMap((id) => context.fields.get(id) ?? []).filter((field) => field.role !== "note" && field.html.trim());
  const unasked = (ids: string[]) => ids.filter((id) => !asked.some((field) => field.id === id));
  const added = addedFields(note, card).filter((field) => !asked.includes(field));
  const addedText = blocks(added.filter((field) => field.role === "prompt"));
  question += addedText;
  const hints = [...fields(concealed.front), ...added].filter((field) => field.role === "hint");
  const shared = { question, clean: prepared.clean, rtl: layoutCss(source).rtl, hints };
  if (side === "question") return { ...shared, answer: "", extras: [] };
  const answerContext: CoreContext = { ...context, side: "answer", solved: true, shown: new Set(), uses: new Set(), asked: replacesFront ? null : context.uses, deletion: false, typedCloze: null };
  // Of the front only what stands around the text is repeated.
  if (replacesFront) answerContext.special = { ...context.special, FrontSide: expandLayout(front, { ...context, cloze: "skip", shown: new Set() }) };
  let answer = expandSide(back, answerContext);
  if (replacesFront) answer = (cloze ? answerContext.deletion : answer.includes(PICTURE_MARK)) ? answer + addedText : question + (input.typed ? SENTENCE_MARK : "") + answer;
  if (cloze) answer = withClozeComparison(answer, input.typed);
  if (answer.includes("<details")) answer = answer.replace(/<details\b[^>]*>\s*<summary\b[^>]*>\s*<\/summary>\s*<\/details>/gi, "");
  const withheld = [...context.withheld].filter((id) => !answerContext.shown.has(id));
  const extras = [...fields([...new Set([...unasked([...concealed.front, ...concealed.back]), ...withheld])]).filter((field) => !hints.includes(field)), ...fields(unasked(inTags)).filter((field) => scripted || field.role === "source"),
    ...added.filter((field) => field.role === "answer" || field.role === "extra" || field.role === "source")];
  // An answer that would hold nothing beyond the question was up to a script; its fields follow instead.
  const solved = extras.length > 0 || [...answerContext.shown].some((id) => context.fields.has(id) && !context.shown.has(id));
  // So does a field that another card of the note asks or answers, such as the solution a script marks among buttons.
  const scriptFields = fields(unasked(prepared.inScripts)).filter((field) => !solved || (!extras.includes(field) && (field.role === "prompt" || field.role === "answer")));
  const rest = stand ? note.content.fields.filter((field) => (field.role === "extra" || field.role === "source") && !answerContext.shown.has(field.id) && !extras.includes(field) && !scriptFields.includes(field)) : [];
  return { ...shared, answer, extras: [...extras, ...scriptFields, ...rest] };
}

interface LayoutRequest extends TemplateCard { mathJax: MathJax; side: LayoutSide; surface: "review" | "preview" | "management"; theme: NotePresentationTheme; mathCss: string }

/** The sides as Anki's template engine writes them; the answer only for `side` "answer". */
function expandSides(input: TemplateCard, side: LayoutSide, page = false): { question: string; answer: string } {
  const { source, template } = input;
  const ast = layoutAst(source, template);
  const context = questionContext(input, page);
  const question = expandSide(ast.front, context);
  if (side === "question") return { question, answer: "" };
  // In Anki the comparison takes the place of the input, also in the repeated front.
  const FrontSide = expandSide(ast.front, { ...context, solved: true, shown: new Set(), deletion: false, typedCloze: null });
  // Only a question without any of the answer steps back: neither one with a deletion nor with the solution of an input.
  const asksOnly = !page && source.kind === 0 && input.note.content.interaction.kind === "reveal" && question === FrontSide ? ASKED_MARK : "";
  const back: LayoutContext = { ...context, side: "answer", solved: true, special: { ...context.special, FrontSide: FrontSide + asksOnly }, shown: new Set(), deletion: false, typedCloze: null };
  // Below a sentence that the back hides the comparison would be hidden too; then it stands at the end.
  if (!page && back.typed && sentences(ast.back, back.typed.fieldId) !== sentences(coreTemplate(source, template).back, back.typed.fieldId)) back.typed = null;
  const expanded = expandSide(ast.back, back);
  const answer = page ? expanded : withClozeComparison(expanded, input.typed);
  // A back that shows none of the question would leave the answer without it; one that shows a part does so on purpose.
  const asked = [...context.shown].filter((id) => context.fields.has(id));
  if (page || source.kind !== 0 || !asked.length || ["special:FrontSide", ...asked].some((id) => back.shown.has(id))) return { question, answer };
  return { question, answer: `${question}${asksOnly}${/\bid\s*=\s*["']?answer\b/i.test(answer) ? "" : '<hr id="answer">'}${answer}` };
}

/** Null when the question side would show nothing, e.g. because a script was meant to fill it. */
async function renderOriginalLayout(request: LayoutRequest): Promise<NotePresentationResult | null> {
  const { question, answer } = expandSides(request, request.side);
  return showsContent(question) ? layoutFrame(request, request.side === "question" ? question : answer) : null;
}

/** The frame of an original layout around its expanded template, or around what the template's scripts made of it. */
async function layoutFrame(request: LayoutRequest, raw: string, scripted?: { css: string; media: string[] } & Pick<CardScriptPage, "body" | "root" | "late">): Promise<NotePresentationResult> {
  const { side, surface, theme, mathCss, note, card, source, mathJax } = request;
  const diagnostics: TemplateDiagnostic[] = [];
  if (scripted?.late) diagnostics.push({ code: "script-late", level: "warning", message: "Diese Vorlage ändert die Karte später noch. CoRe zeigt das hier nicht.", detail: null });
  const interactions = new Set<NotePresentationResult["interactions"][number]>();
  const ordinal = cardNumber(request);
  const added = addedBelow(note, card, ordinal, side, layoutCss(source).clozes);
  const { css, base, media, blur, nightSurfaces } = layoutCss(source);
  const rendered = (await createHtmlRenderer(note, card, side, theme, diagnostics, interactions, mathJax, source, scripted ? "scripted" : "layout"))(raw + (scripted ? sanitizeLayoutHtml(added) : added));
  const body = markFigures(coreInlineStyles(markAsked(rendered), base, note.content.fields));
  const interaction = note.content.interaction;
  if (interaction.kind === "reveal" && interaction.prompts.find((prompt) => prompt.key === card.promptKey)?.typeInFieldId) interactions.add("typed-answer");
  if (request.typed) interactions.add("typed-answer");
  if (/<details\b/i.test(body)) interactions.add("hint");
  if (note.content.speech.length) interactions.add("tts");
  if (/<audio\b/i.test(body)) interactions.add("audio");
  if (/<video\b/i.test(body)) interactions.add("video");
  const review = surface === "review";
  const own = scripted?.css ?? css;
  const veiled = veilPictures(markTemplatePictures(scripted ? markCardControls(body, own, request.template, note.content.interaction.kind === "choice") : body), blur);
  // Anki's own rule and place: it wins over a `.card` meant for the light design, and loses to the note type's `.card.nightMode`.
  const night = theme.mode === "dark" ? `body{background-color:#fff;color:#020202}body.nightMode{background-color:#2c2c2c;color:#fcfcfc}${DARK_LATEX_CSS}` : "";
  return {
    srcdoc: buildSrcdoc(review ? veiled.html.replace(/<[a-z](?:"[^"]*"|[^<>"])*>/gi, (tag) => tag.replace(/\sstyle="[^"]*"/, (style) => ` style="${windowLengths(style.slice(8, -1))}"`)) : veiled.html,
      `${veiled.css}${themeVariables(theme)}${APP_PART_CSS}${FOLD_LOOK_CSS}${scripted ? CONTROL_LOOK_CSS : LAYOUT_CLOZE_CSS}${night}${review ? windowLengths(own) : own}${scripted ? deckOptionsCss(veiled.html) : ""}${mathCss}${FOLD_CSS}${scripted ? CONTROL_CSS : ""}`, theme.mode, review, `card card${ordinal}`,
      scripted),
    accessibleText: notePlainText(body),
    mediaReferences: [...new Set([...noteContentMediaRefs(note.content), ...media, ...(scripted?.media ?? [])])],
    interactions: [...interactions],
    diagnostics,
    layout: "original",
    ...(theme.mode === "dark" && !nightSurfaces ? { darkens: true } : {}),
    ...(scripted ? { scripted: true } : {}),
  };
}

/** Replaces Anki's places for the typed answer in sanitized HTML; the ends are searched by hand, because a card may hold millions of characters. */
function replaceTypedCodes(html: string, comparison: (solution: string) => string) {
  let result = "";
  let at = 0;
  for (const code of html.matchAll(/<code\b[^<>]*\sid="typeans"[^<>]*>/g)) {
    if (code.index < at) continue;
    const end = html.indexOf("</code>", code.index);
    if (end < 0) break;
    result += html.slice(at, code.index) + comparison(html.slice(code.index, end));
    at = end + "</code>".length;
  }
  return result + html.slice(at);
}

/** The comparison of a page after its scripts, which never see what was typed. */
function withPageComparison(html: string, { side, typed, typedAnswer, template }: LayoutRequest) {
  if (!typed) return typedAnswer === undefined ? html : replaceTypedCodes(html, (code) => typedComparisonHtml(notePlainText(code), typedAnswer, ignoresAccents(template)));
  // Anki's markup of a gap holds its solution for the scripts, which are done here.
  if (side === "question") return html.replace(/\sdata-cloze="[^"]*"(?=[^<>]*>)/g, "");
  // The last place is the back's own; one before it comes from a repeated front.
  const [first, ...others] = markBehindFormula(replaceTypedCodes(html, () => SENTENCE_MARK)).split(SENTENCE_MARK);
  const last = others.pop() ?? "";
  return first + others.join("") + typed.comparison + last;
}

const PAGE_PART = /[^<>]+|<\/?[a-z][^\s<>"'=/]*(?:\s+[^\s<>"'=]+(?:=(?:"[^"<>]*"|'[^'<>]*'|[^\s<>"']+))?){0,100}\s*\/?>/gi;
/**
 * Whether a page consists of text and complete tags, as the engine writes it. A script can forge its result, and on comments or
 * thousands of attributes the patterns of the sanitizer would hang; as many elements would hold the browser up.
 */
function isEnginePage(html: string) {
  let tags = 0;
  const rest = html.replace(PAGE_PART, (part) => { if (part.startsWith("<")) tags += 1; return ""; });
  return !rest && tags <= 40_000;
}
const FORMULAS = [[/\\\(/g, "\\)"], [/\\\[/g, "\\]"], [/\[\$\]/g, "[/$]"], [/\[\$\$\]/g, "[/$$]"], [/\[latex\]/g, "[/latex]"], [/<math\b/g, "</math>"], [/<annotation\b/g, "</annotation>"]] as const;
/** Setting so many or so long formulas would hold the app up; so would the search, which runs from every start without an end to the end of the card. */
const tooManyFormulas = (html: string) => {
  const text = html.toLowerCase();
  return FORMULAS.some(([start, end]) => {
    const last = text.lastIndexOf(end);
    let [count, open, length, at] = [0, 0, 0, 0];
    for (const { index } of text.matchAll(start)) {
      if (index > last) open += 1;
      else if (index >= at) {
        at = text.indexOf(end, index);
        length += at - index;
      }
      if (++count > 500 || open > 10 || length > 10_000) return true;
    }
    return false;
  });
};

/** The HTML of the wanted side; a question that the back repeats above its line is marked if the scripts left it as it was asked. */
function askedPage({ question, answer }: Record<LayoutSide, { html: string }>, { side, template, note, source }: LayoutRequest) {
  if (side === "question") return question.html;
  if (source.kind !== 0 || note.content.interaction.kind !== "reveal" || !template.back.includes("{{FrontSide}}")) return answer.html;
  const line = /<hr\b[^<>]*\sid="?answer\b/i.exec(answer.html)?.index ?? 0;
  const shown = (html: string) => `${notePlainText(html)}|${html.match(/<(?:img|audio|video|svg|input|code)\b/gi)?.join("") ?? ""}`;
  return line && shown(answer.html.slice(0, line)) === shown(question.html) ? answer.html.slice(0, line) + ASKED_MARK + answer.html.slice(line) : answer.html;
}

/** The card after its own scripts, null when they cannot run here or leave nothing to see. */
async function renderScripted(request: LayoutRequest, scripts: CardScripts): Promise<NotePresentationResult | null> {
  const { side, theme, source } = request;
  const expanded = expandSides(request, "answer", true);
  const sound = (html: string) => withoutSpoken(html).replace(/\[sound:([^[\]\r\n]+)\]/gi, (_match, name: string) => `<a class="replay-button soundLink" href="#" ${SOUND_ATTRIBUTE}="${escapeHtml(name.trim())}"><svg class="playImage" viewBox="0 0 64 64"><circle cx="32" cy="32" r="29"/><path d="M56.502,32.301l-37.502,20.101l0.329,-40.804l37.173,20.703Z"/></svg></a>`);
  const style = `<style>${source.css}</style>`;
  const [question, answer] = [sound(expanded.question), sound(expanded.answer)];
  const result = await scripts.run({ question: style + question, answer: style + answer, css: "", ordinal: cardNumber(request), night: theme.mode === "dark", packaged: packagedScriptFiles(source) });
  if (!result || [result.question, result.answer].some(({ html }) => !isEnginePage(html) || tooManyFormulas(html)) || !showsContent(result.question.html)) return null;
  const page = result[side];
  const media: string[] = [];
  const known = new Map([...scripts.media].map((name) => [name.normalize("NFC").toLowerCase(), name]));
  // An address that a script put together could carry the card's text away: only the package's files and the author's own links stay.
  const file = (name: string) => {
    const found = known.get(name.normalize("NFC").toLowerCase()) ?? null;
    if (found) media.push(found);
    return found;
  };
  // A picture the author wrote leaves its place even if the package lacks the file, as in Anki.
  const pictures = new Set([...(question + answer).matchAll(/<img\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((match) => (match[1] ?? match[2]).replace(/&amp;/g, "&")).filter((name) => !/[:/\\?#]/.test(name)));
  // Addresses that stand in the template or in a field as they are; any other one has a field's text put into it.
  const plainLinks = new Set([
    // Each on its own: a tag left open at the end of one would run on into the next.
    ...[request.template.front, request.template.back, ...request.note.content.fields.map((field) => field.html)].flatMap((html) => [...linkAddresses(html)]),
    ...request.note.content.fields.map((field) => notePlainText(field.html).trim()),
  ]);
  // The note type's own CSS stands before what the template and its scripts add. It passes the same rule: over an attribute
  // that a script fills, even fixed CSS could ask for an address by the card's text.
  const prepared = layoutCss(source);
  const styles = [prepared.css, ...page.styles.filter((text) => text !== source.css).map((text) => coreCardCss(text, prepared.base).css)].map((text) => sanitizeScriptedCss(text, file)).join("\n");
  const { html, css } = sanitizeScriptedHtml(arrangeScriptedGaps(askedPage(result, request), request.template, request.note.content.fields), styles, { links: linkAddresses(question + answer), carriesText: (address) => !plainLinks.has(address), file: (name) => file(name) ?? (pictures.has(name) ? name : null) });
  // Like the author's links, a sound the author wrote stays even if the package lacks it.
  const written = new Set([...(expanded.question + expanded.answer).matchAll(/\[sound:([^[\]\r\n]+)\]/gi)].map((match) => match[1].replace(/&amp;/g, "&").trim()));
  const sounds = html.replace(/\[sound:([^[\]\r\n]*)?(\])?/gi, (match, name: string | undefined, end: string | undefined) => {
    if (!name || !end) return `&#91;${match.slice(1)}`;
    const wanted = name.replace(/&amp;/g, "&").trim();
    const found = file(wanted) ?? (written.has(wanted) ? wanted : null);
    return found ? `[sound:${found}]` : "<audio controls></audio>";
  });
  return layoutFrame(request, withPageComparison(sounds, request), { css, media, late: page.late, body: sanitizeScriptedAttributes(page.body, file), root: sanitizeScriptedAttributes(page.root, file) });
}

interface CardRequest {
  note: Note; card: Card; side: "question" | "answer"; surface: "review" | "preview" | "management"; theme: NotePresentationTheme; mathCss?: string;
  typedAnswer?: string;
  noteTypeSource?: NoteTypeSource | null;
  deckName?: string;
  scripts?: CardScripts | null;
}

export const renderCard = (request: CardRequest): Promise<NotePresentationResult> => withMathJax((mathJax) => renderCardWith(request, mathJax));

async function renderCardWith({ note, card, side, surface, theme, mathCss = "", typedAnswer, noteTypeSource, deckName = "", scripts }: CardRequest, mathJax: MathJax): Promise<NotePresentationResult> {
  if (card.noteId !== note.id) throw new Error("Die Karte gehört zu einem anderen Inhalt.");
  const diagnostics: TemplateDiagnostic[] = [];
  const template = ownTemplate(note, card, noteTypeSource);
  const plain = template && { note, card, source: noteTypeSource!, template, deckName, typedAnswer, typed: null };
  const input = plain && { ...plain, mathJax, typed: typedClozeOf(plain) };
  if (input && scripts && showsOwnTemplate(note.translator?.id) && needsScript(input.template)) {
    const scripted = await renderScripted({ ...input, side, surface, theme, mathCss }, scripts);
    if (scripted) return scripted;
  }
  if (input && note.translator?.id === "generic" && layoutCss(input.source).ownDesign && !needsScript(input.template)) {
    const original = await renderOriginalLayout({ ...input, side, surface, theme, mathCss });
    if (original) return original;
    diagnostics.push({ code: "original-layout", level: "warning", message: "Das ursprüngliche Anki-Layout lässt sich nicht anzeigen.", detail: null });
  }
  const interactions = new Set<NotePresentationResult["interactions"][number]>();
  const content = note.content;
  const interaction = content.interaction;
  const ordinal = Number(card.promptKey.split(":")[1]);
  const html = await createHtmlRenderer(note, card, side, theme, diagnostics, interactions, mathJax, noteTypeSource);
  const fieldsHtml = (fields: NoteField[]) => fields.filter((field) => field.role === "prompt" || field.role === "answer").map((field) => `<div class="core-note-field">${html(cleanHtml(field), true)}</div>`).join("");
  const headings = template && templateHeadings(template);
  const heading = (field: NoteField) => headings?.get(field.name) ?? field.name;
  const hintsHtml = (hints: NoteField[]) => {
    if (hints.length) interactions.add("hint");
    return hints.map((hint) => hintHtml(heading(hint), html(cleanHtml(hint), true))).join("");
  };
  /** Links of source fields follow the other sections. */
  const supplements = (fields: NoteField[]) => {
    const links: string[] = [];
    const sections = fields.filter((field) => showsContent(field.html)).map((field) => {
      let value = html(cleanHtml(field), true);
      if (field.role === "source") {
        const url = notePlainText(value);
        if (!/<a\b/.test(value) && /^https?:\/\/\S+$/.test(url)) value = `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(heading(field))}</a>`;
        if (/<a\b/.test(value)) {
          links.push(value.replace(/<a\b/g, '<a class="core-source-link"').replace(/<\/a>/g, `${LINK_ICON}</a>`));
          return "";
        }
      }
      const title = heading(field);
      const named = notePlainText(value).toLowerCase().startsWith(`${title.toLowerCase()}:`);
      return `<section class="core-note-supplement${field.role === "source" ? " core-source" : ""}">${named ? "" : `<h3>${escapeHtml(title)}</h3>`}${value}</section>`;
    }).join("");
    return sections + (links.length ? `<div class="core-note-sources">${links.join("")}</div>` : "");
  };
  const supplementFields = () => [...content.fields.filter((field) => field.role === "extra"), ...content.fields.filter((field) => field.role === "source")];
  let question = "";
  let answer = "";
  const replacesFront = interaction.kind === "cloze" || interaction.kind === "image-occlusion";
  const picture = () => {
    if (interaction.kind !== "image-occlusion") return "";
    const header = notePlainText(html(content.fields.find((field) => field.role === "prompt" && field.html.trim())?.html ?? ""));
    return occlusionHtml(interaction, ordinal, side, header ? `${header} – Bild mit verdeckten Bereichen` : "Bild mit verdeckten Bereichen");
  };
  if (input?.typed) interactions.add("typed-answer");
  const own = input && showsTemplateTexts(note.translator?.id) && expandCoreTemplate(input, side, theme.colors["success-surface"]);
  if (own) {
    const files = shownMedia(note, noteTypeSource);
    const body = (raw: string) => {
      // Notes imported before the template's own images have none of them stored.
      const rendered = html(raw, own.clean).replace(/<img\b[^>]*?\ssrc="(_[^"]*)"[^>]*>/gi, (image, name: string) => name.replace(/&amp;/g, "&") in files ? image : "");
      if (rendered.includes("<details")) interactions.add("hint");
      const [before, ...after] = rendered.split(PICTURE_MARK);
      const placed = after.length ? before + picture() + after.join("") : before + picture();
      return own.rtl && showsContent(placed) ? `<div dir="rtl">${placed}</div>` : placed;
    };
    question = side === "question" || (!replacesFront && surface !== "review") ? body(own.question) + hintsHtml(own.hints) : "";
    const typeIn = interaction.kind === "reveal" && content.fields.find((field) => field.id === interaction.prompts.find((item) => item.key === card.promptKey)?.typeInFieldId);
    if (typeIn) interactions.add("typed-answer");
    if (side === "answer") {
      answer = body(own.answer) + (replacesFront ? hintsHtml(own.hints) : "") + supplements(own.extras);
      // The input often stands on the front only, whose place on the back goes to the question above.
      if (typeIn && typedAnswer !== undefined && !answer.includes('class="core-typed-comparison"')) answer = typedComparisonHtml(typedText(sanitizeNoteHtml(typeIn.html)), typedAnswer, ignoresAccents(template!)) + answer;
    }
  } else if (interaction.kind === "reveal") {
    const prompt = interaction.prompts.find((item) => item.key === card.promptKey);
    if (!prompt) throw new Error("Die Abfrage dieser Karte fehlt im Inhalt.");
    if (prompt.typeInFieldId) interactions.add("typed-answer");
    const byId = new Map(content.fields.map((field) => [field.id, field]));
    question = `${prompt.instruction ? `<p class="core-note-instruction">${escapeHtml(prompt.instruction)}</p>` : ""}${fieldsHtml(prompt.questionFieldIds.flatMap((id) => byId.get(id) ?? []))}`;
    answer = side === "answer" ? prompt.answerFieldIds.flatMap((id) => byId.get(id) ?? []).map((field) => field.id === prompt.typeInFieldId && typedAnswer !== undefined
      ? typedComparisonHtml(typedText(sanitizeNoteHtml(field.html)), typedAnswer, Boolean(template && ignoresAccents(template)))
      : fieldsHtml([field])).join("") : "";
  } else {
    question = fieldsHtml(content.fields.filter((field) => field.role === "prompt"));
    if (interaction.kind === "cloze") {
      if (side === "answer") question += input?.typed?.comparison ?? "";
      answer = question;
    } else if (interaction.kind === "image-occlusion") {
      question += picture();
      answer = question;
    }
    if (side === "answer" && interaction.kind !== "cloze" && interaction.kind !== "image-occlusion") answer = fieldsHtml(content.fields.filter((field) => field.role === "answer"));
  }
  if (interaction.kind === "choice") interactions.add("choice");
  if (!own) question += hintsHtml(content.fields.filter((field) => field.role === "hint" && field.html.trim()));
  if (content.speech.length) interactions.add("tts");
  const shown = question + answer;
  if (/<audio\b/i.test(shown)) interactions.add("audio");
  if (/<video\b/i.test(shown)) interactions.add("video");
  const below = side === "question" || replacesFront ? "" : answer + (own ? "" : supplements(supplementFields()));
  const alone = side === "answer" && !replacesFront && surface === "review";
  const belowText = side === "question" || replacesFront ? "" : notePlainText(below);
  const body = side === "question" ? question : replacesFront ? own ? answer : question + supplements(supplementFields())
    : `${surface === "review" ? "" : showsContent(below, belowText) ? `<div class="core-asked">${question}</div>` : question}${showsContent(below, belowText) ? `<hr class="core-card-answer-separator"/>${below}` : ""}`;
  const figures = markFigures(body);
  const hasTable = figures.includes("<table");
  const veiled = veilPictures(hasTable ? markTables(figures) : figures, noteBlur(note, noteTypeSource));
  return {
    srcdoc: buildSrcdoc(veiled.html, `${veiled.css}${themeVariables(theme)}${NOTE_CARD_CSS}${hasTable ? CORE_TABLE_CSS : ""}${theme.mode === "dark" ? DARK_LATEX_CSS : ""}${surface === "review" ? REVIEW_ANSWER_CSS : ""}${mathCss}`, theme.mode, surface === "review"),
    accessibleText: alone ? belowText : notePlainText(body),
    mediaReferences: noteContentMediaRefs(content),
    interactions: [...interactions],
    diagnostics,
    layout: "core",
  };
}

interface TypedToken { kind: "correct" | "wrong" | "missing"; text: string }
export function compareTypedAnswer(expected: string, typed: string, ignoresAccents = false): { correct: boolean; typed: TypedToken[]; expected: TypedToken[] } {
  const letters = (text: string) => ignoresAccents ? text.normalize("NFC").match(/\P{M}\p{M}*/gu) ?? [] : Array.from(text.normalize("NFC"));
  const plain = (letter: string) => ignoresAccents ? letter.normalize("NFD").replace(/\p{M}/gu, "") : letter;
  const a = letters(expected);
  const b = letters(typed);
  const same = (i: number, j: number) => a[i] === b[j] || plain(a[i]) === plain(b[j]);
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) {
    lengths[i * width + j] = same(i, j) ? 1 + lengths[(i + 1) * width + j + 1] : Math.max(lengths[(i + 1) * width + j], lengths[i * width + j + 1]);
  }
  const actual: TypedToken[] = [];
  const target: TypedToken[] = [];
  let wrongCount = 0;
  const pendingExpected: number[] = [];
  const finishMismatch = () => {
    for (const index of pendingExpected.slice(0, wrongCount)) target[index].kind = "wrong";
    pendingExpected.length = 0;
    wrongCount = 0;
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) { finishMismatch(); actual.push({ kind: "correct", text: b[j++] }); target.push({ kind: "correct", text: a[i++] }); }
    else if (j < b.length && (i === a.length || lengths[i * width + j + 1] >= lengths[(i + 1) * width + j])) { actual.push({ kind: "wrong", text: b[j++] }); wrongCount += 1; }
    else { pendingExpected.push(target.length); target.push({ kind: "missing", text: a[i++] }); }
  }
  finishMismatch();
  return { correct: target.length === actual.length && [...target, ...actual].every((token) => token.kind === "correct"), typed: actual, expected: target };
}

export function evaluateNoteChoice(choice: { kind?: "choice"; mode: "single" | "multiple" | "kprim"; options: ReadonlyArray<{ id: string; correct: boolean }> }, answers: Readonly<Record<string, boolean>>) {
  return choice.options.map((option) => {
    const selected = choice.mode === "kprim" ? answers[option.id] ?? null : answers[option.id] === true;
    return { selected, correct: selected === option.correct };
  });
}
