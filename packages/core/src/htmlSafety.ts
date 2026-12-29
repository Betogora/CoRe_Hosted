import { LINK_ATTRIBUTE } from "./cardScriptProtocol.js";
import { linkEmbeddedPages } from "./embeddedPages.js";
import { host } from "./host.js";
import xss, { type IFilterXSSOptions } from "xss";

const { FilterXSS, escapeAttrValue, friendlyAttrValue, getDefaultWhiteList, safeAttrValue } = xss as unknown as typeof import("xss");

const GLOBAL_ATTRIBUTES = ["class", "id", "title", "dir", "lang", "style"];
const MEDIA_ATTRIBUTES = new Set(["src", "srcset", "poster"]);
const VOID_TAG_PATTERN = /<(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)(\b[^>]*)>/gi;
const SAFE_CSS_VALUE = /^(?![\s\S]*(?:expression\s*\(|javascript:|(?:url|src|image|image-set)\s*\(|@import|behavior\s*:))[\w\s#(),.%+\-/"']+$/i;
const SAFE_CSS_PROPERTIES = new Set([
  "background-color",
  "color",
  "font-family",
  "font-size",
  "font-style",
  "font-weight",
  "letter-spacing",
  "line-height",
  "text-align",
  "text-decoration",
  "vertical-align",
  "white-space",
]);

const tagAttributes: Record<string, string[]> = {
  a: ["href", "name", "target", "rel"],
  audio: ["src", "controls", "preload", "loop", "muted"],
  img: ["src", "alt", "width", "height", "loading", "decoding"],
  li: ["value"],
  ol: ["start", "type", "reversed"],
  source: ["src", "srcset", "type", "media", "sizes"],
  table: ["summary"],
  td: ["colspan", "rowspan", "headers"],
  th: ["colspan", "rowspan", "headers", "scope"],
  track: ["src", "kind", "srclang", "label", "default"],
  video: ["src", "controls", "preload", "loop", "muted", "poster", "width", "height"],
};

// Drawings inside a field, such as pitch accents and maps. No element that runs, loads, links or embeds HTML.
const SVG_PAINT = [
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "stroke-opacity", "stroke-width",
  "opacity", "font-family", "font-size", "font-weight", "text-anchor",
];
const SVG_TAGS = Object.fromEntries(Object.entries({
  svg: ["viewbox", "preserveaspectratio", "x", "y", "width", "height"],
  g: [],
  path: ["d"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "x2", "y1", "y2"],
  polygon: ["points"],
  polyline: ["points"],
  rect: ["x", "y", "width", "height", "rx", "ry"],
  text: ["x", "y", "dx", "dy"],
  tspan: ["x", "y", "dx", "dy"],
}).map(([tag, attributes]) => [tag, [...attributes, "transform", ...SVG_PAINT]]));
const SVG_STYLE_PROPERTIES = new Set([...SVG_PAINT, "width", "height", "max-width", "vertical-align"]);

/** A pattern or gradient that a drawing refers to does not stay; without any paint its shape would be black. */
const withoutPaintReferences = (style: string) => style.replace(/\b(fill|stroke)\s*:\s*url\s*\([^()]*\)[^;]*/gi, "$1:none");

function sanitizeSvgStyle(value: string) {
  return withoutPaintReferences(value).split(";").filter((declaration) => {
    const [property, ...rest] = declaration.split(":");
    return SVG_STYLE_PROPERTIES.has(property.trim().toLowerCase()) && SAFE_CSS_VALUE.test(rest.join(":").trim());
  }).map((declaration) => declaration.trim()).join(";");
}

// Formulas as MathML, which every browser sets by itself. Neither links nor `maction`, and nothing that embeds HTML.
const MATH_ATTRIBUTES = ["display", "displaystyle", "scriptlevel", "mathvariant", "mathcolor", "mathsize"];
const MATH_TAGS = Object.fromEntries(Object.entries({
  math: [], mrow: [], mi: [], mn: [], ms: [], mtext: [], msqrt: [], mroot: [], mstyle: [], mphantom: [], merror: [], semantics: [],
  mo: ["stretchy", "fence", "separator", "symmetric", "largeop", "movablelimits", "form", "lspace", "rspace", "minsize", "maxsize"],
  mspace: ["width", "height", "depth"], mpadded: ["width", "height", "depth", "lspace", "voffset"], mfrac: ["linethickness"],
  msub: [], msup: [], msubsup: [], mmultiscripts: [], mprescripts: [], none: [],
  munder: ["accentunder"], mover: ["accent"], munderover: ["accent", "accentunder"],
  mtable: [], mtr: [], mtd: ["columnspan", "rowspan"],
}).map(([tag, attributes]) => [tag, [...attributes, ...MATH_ATTRIBUTES]]));

const allowList: Record<string, string[] | undefined> = { ...getDefaultWhiteList(), ...SVG_TAGS, ...MATH_TAGS };
for (const tag of ["audio", "img", "label", "main", "mark", "picture", "rb", "rp", "ruby", "rt", "source", "track", "video"]) {
  allowList[tag] ??= [];
}
for (const [tag, attributes] of Object.entries(allowList)) {
  allowList[tag] = Array.from(new Set([...GLOBAL_ATTRIBUTES, ...(attributes ?? []), ...(tagAttributes[tag] ?? [])]));
}

function sanitizeStyle(value: string) {
  return value
    .split(";")
    .map((declaration) => declaration.trim())
    .filter(Boolean)
    .flatMap((declaration) => {
      const separator = declaration.indexOf(":");
      if (separator <= 0) return [];
      const property = declaration.slice(0, separator).trim().toLowerCase();
      const propertyValue = declaration.slice(separator + 1).trim();
      return SAFE_CSS_PROPERTIES.has(property) && SAFE_CSS_VALUE.test(propertyValue)
        ? [`${property}:${propertyValue}`]
        : [];
    })
    .join(";");
}

/** The address a browser would load for this attribute value, however often its characters are encoded. */
function browserAddress(value: string) {
  for (let previous = ""; previous !== value;) {
    previous = value;
    value = friendlyAttrValue(value).replace(/&(?:tab|newline);?/gi, "").replace(/&b?sol;?/gi, "/").replace(/&colon;?/gi, ":");
  }
  return value.replace(/[\u0000-\u0020\u007f]+/g, "").replace(/\\/g, "/").toLowerCase();
}

function isSafeLink(value: string) {
  const normalized = browserAddress(value);
  return !normalized.startsWith("//")
    && (/^(?:https?:|mailto:)/.test(normalized) || !/^[a-z][a-z\d+.-]*:/i.test(normalized));
}

function isSafeMediaReference(value: string) {
  const normalized = browserAddress(value);
  return !/(?:^|,)(?:\/\/|https?:|javascript:|vbscript:)/.test(normalized)
    && (!/^[a-z][a-z\d+.-]*:/i.test(normalized) || normalized.startsWith("data:") || normalized.startsWith("blob:"));
}

/** Only `sanitizeScriptedHtml` names the address that the host asks about. */
const describes = (attribute: string) => /^(?:data|aria)-[\w-]+$/i.test(attribute) && attribute.toLowerCase() !== LINK_ATTRIBUTE;

const options: IFilterXSSOptions = {
  allowList,
  stripIgnoreTag: true,
  onIgnoreTagAttr(_tag, name, value) {
    return describes(name) ? `${name}="${escapeAttrValue(value)}"` : undefined;
  },
  safeAttrValue(tag, name, rawValue, cssFilter) {
    const value = friendlyAttrValue(rawValue);
    if (name === "style") return escapeAttrValue(tag in SVG_TAGS ? sanitizeSvgStyle(value) : sanitizeStyle(value));
    if (tag in SVG_TAGS && /url\s*\(/i.test(value)) return "none";
    if (name === "href") return isSafeLink(value) ? escapeAttrValue(value) : "";
    if (MEDIA_ATTRIBUTES.has(name)) return isSafeMediaReference(value) ? escapeAttrValue(value) : "";
    return safeAttrValue(tag, name, rawValue, cssFilter);
  },
};

const cardHtmlFilter = new FilterXSS(options);

const NOTE_GLOBAL_ATTRIBUTES = ["class", "title", "dir", "lang", "style", "hidden"];
const NOTE_TAG_ATTRIBUTES: Record<string, string[]> = {
  a: ["href"],
  audio: ["src", "controls"],
  details: ["open"],
  font: ["color"],
  img: ["src", "alt", "width", "height"],
  li: ["value"],
  ol: ["start", "type", "reversed"],
  source: ["src", "type"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan", "scope"],
  video: ["src", "controls", "poster", "width", "height"],
};
const NOTE_STYLE_PROPERTIES = new Set([
  "background-color",
  "border",
  "border-bottom",
  "border-collapse",
  "border-color",
  "border-left",
  "border-right",
  "border-style",
  "border-top",
  "border-width",
  "color",
  "font-style",
  "font-weight",
  "padding",
  "padding-bottom",
  "padding-left",
  "padding-right",
  "padding-top",
  "text-align",
  "text-decoration",
  "text-decoration-line",
  "vertical-align",
]);
const RELATIVE_FONT_SIZE = /^(?:\d+(?:\.\d+)?(?:em|rem|%)|smaller|larger)$/i;
/** Without these the note would show what its author hides, which may be the solution. */
const HIDING_STYLE = /^(?:display:none|visibility:(?:hidden|collapse)|opacity:0*(?:\.0+|0)%?|font-size:0(?:\.0+)?[a-z%]*)(?:\s*!important)?$/i;
const PERCENT_WIDTH = /^\d+(?:\.\d+)?%$/;
const noteAllowList: Record<string, string[] | undefined> = getDefaultWhiteList();
for (const tag of ["audio", "img", "mark", "rb", "rp", "rt", "ruby", "source", "video"]) noteAllowList[tag] = [];
for (const tag of Object.keys(noteAllowList)) {
  noteAllowList[tag] = [...NOTE_GLOBAL_ATTRIBUTES, ...(NOTE_TAG_ATTRIBUTES[tag] ?? [])];
}
for (const [tag, attributes] of Object.entries({ ...SVG_TAGS, ...MATH_TAGS })) noteAllowList[tag] = [...NOTE_GLOBAL_ATTRIBUTES, ...attributes];

function sanitizeNoteStyle(value: string) {
  return value
    .split(";")
    .flatMap((declaration) => {
      const separator = declaration.indexOf(":");
      if (separator <= 0) return [];
      const property = declaration.slice(0, separator).trim().toLowerCase();
      const propertyValue = declaration.slice(separator + 1).trim();
      if (HIDING_STYLE.test(`${property}:${propertyValue}`)) return [`${property}:${propertyValue}`];
      if (!SAFE_CSS_VALUE.test(propertyValue)) return [];
      if (property === "font-size") return RELATIVE_FONT_SIZE.test(propertyValue) ? [`${property}:${propertyValue}`] : [];
      if (property === "width") return PERCENT_WIDTH.test(propertyValue) ? [`${property}:${propertyValue}`] : [];
      return NOTE_STYLE_PROPERTIES.has(property) ? [`${property}:${propertyValue}`] : [];
    })
    .join(";");
}

function isNoteMediaReference(value: string) {
  const normalized = browserAddress(value);
  if (!normalized || normalized.startsWith("//")) return false;
  if (/^data:(?:image|audio|video)\/[\w.+-]+;base64,/.test(normalized)) return true;
  return !/^[a-z][a-z\d+.-]*:/.test(normalized);
}

/** The original layout keeps any inline declaration whose value cannot load or run anything. */
const sanitizeLayoutStyle = (value: string) => withoutPaintReferences(value).split(";")
  .filter((declaration) => HIDING_STYLE.test(declaration.replace(/^\s*([\w-]+)\s*:\s*/, "$1:").trim()) || /^\s*[\w-]+\s*:/.test(declaration) && SAFE_CSS_VALUE.test(declaration.slice(declaration.indexOf(":") + 1).trim())).join(";").trim();

const noteFilter = (sanitizeStyles: (value: string) => string, allowList = noteAllowList) => new FilterXSS({
  allowList,
  stripIgnoreTag: true,
  onIgnoreTagAttr(_tag, name, value) {
    return describes(name) ? `${name}="${escapeAttrValue(value)}"` : undefined;
  },
  onTagAttr(tag, name, rawValue, isWhiteAttr) {
    if (!isWhiteAttr) return undefined;
    const value = friendlyAttrValue(rawValue);
    const trimmed = value.trim();
    const drawing = tag in SVG_TAGS;
    const safe = name === "style"
      ? drawing ? sanitizeSvgStyle(value) : sanitizeStyles(value)
      : name === "href"
        ? /^(?:https?:\/\/|mailto:)/i.test(trimmed) ? trimmed : ""
        : name === "src" || name === "poster"
          ? isNoteMediaReference(value) ? trimmed : ""
          : drawing && /url\s*\(/i.test(value) ? "none" : null;
    if (safe === null) return undefined;
    return safe ? `${name}="${escapeAttrValue(safe)}"` : "";
  },
});
const noteHtmlFilter = noteFilter(sanitizeNoteStyle);
// A template's scripts and stylesheet find elements of a field by their id.
const styledNoteHtmlFilter = noteFilter(sanitizeLayoutStyle, Object.fromEntries(Object.entries(noteAllowList).map(([tag, attributes]) => [tag, [...(attributes ?? []), "id"]])));

/** KaTeX writes every formula twice; without its stylesheet the visual half reads as loose letters. */
export function withoutKatexLayout(html: string): string {
  if (!html.includes("katex-html")) return html;
  let output = "";
  let cursor = 0;
  for (const opening of html.matchAll(/<span\b[^>]*\bclass="katex-html"[^>]*>/gi)) {
    if (opening.index < cursor) continue;
    let depth = 0;
    const tags = /<\/?span\b[^>]*>/gi;
    tags.lastIndex = opening.index;
    for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
      depth += tag[0].startsWith("</") ? -1 : 1;
      if (depth > 0) continue;
      output += html.slice(cursor, opening.index);
      cursor = tags.lastIndex;
      break;
    }
    if (depth > 0) break;
  }
  return output + html.slice(cursor);
}

const group = (text: string) => /^(?:[\p{L}\p{N}.,]*|.)$/u.test(text) ? text : `(${text})`;
const MATH_TEXT: Record<string, (parts: string[]) => string> = {
  msup: ([base, above]) => `${base}^${group(above)}`, mover: ([base, above]) => `${base}^${group(above)}`,
  msub: ([base, below]) => `${base}_${group(below)}`, munder: ([base, below]) => `${base}_${group(below)}`,
  msubsup: ([base, below, above]) => `${base}_${group(below)}^${group(above)}`, munderover: ([base, below, above]) => `${base}_${group(below)}^${group(above)}`,
  mfrac: ([above, below]) => `${group(above)}/${group(below)}`, mroot: ([base, degree]) => `${group(degree)}√${group(base)}`,
  msqrt: (parts) => `√${group(parts.join(""))}`, mtr: (parts) => parts.join(", "), mtable: (parts) => parts.join("; "),
};
/** MathML in one line: `x^2` and `a/b`, where the bare letters would read as `x2` and `ab`. */
export const mathText = (html: string) => html.replace(/<math\b[^>]*>[\s\S]*?<\/math>/gi, (formula) => {
  const open: Array<{ tag: string; parts: string[] }> = [{ tag: "", parts: [] }];
  const close = () => {
    const { tag, parts } = open.pop()!;
    const needed = /^m(?:subsup|underover)$/.test(tag) ? 3 : /^m(?:sup|sub|over|under|frac|root)$/.test(tag) ? 2 : 0;
    open.at(-1)!.parts.push(parts.length < needed || !MATH_TEXT[tag] ? parts.join("") : MATH_TEXT[tag](parts));
  };
  for (const [, tag, text] of formula.replace(/<annotation\b[^>]*>[\s\S]*?<\/annotation>/gi, "").matchAll(/<([^>]*)>|([^<]+)/g)) {
    if (text !== undefined) { if (text.trim()) open.at(-1)!.parts.push(text.trim()); }
    else if (!tag.startsWith("/")) { if (!tag.endsWith("/")) open.push({ tag: /^[\w-]*/.exec(tag)![0].toLowerCase(), parts: [] }); }
    else if (open.length > 1) close();
  }
  while (open.length > 1) close();
  return open[0].parts.join("");
});

const ENDS_PARAGRAPH = /^(?:p|div|ul|ol|table|h[1-6]|hr|blockquote|pre|section)$/;
/** Sanitized HTML without the elements that its own markup hides: what a card shows, for whoever reads it as text. */
export function withoutHidden(html: string): string {
  if (!/\shidden\b|(?:display|visibility|opacity|font-size)\s*:/i.test(html)) return html;
  let output = "";
  let cursor = 0;
  let hidden: { tag: string; depth: number } | null = null;
  for (const match of html.matchAll(/<(\/?)([a-z][\w-]*)((?:"[^"]*"|[^>"])*)>/gi)) {
    const [whole, closing, name, attributes] = match;
    const tag = name.toLowerCase();
    // A paragraph without its end reaches to the next block.
    if (hidden?.tag === "p" && !closing && ENDS_PARAGRAPH.test(tag)) {
      hidden = null;
      cursor = match.index;
    }
    if (hidden) {
      if (tag !== hidden.tag || attributes.endsWith("/")) continue;
      hidden.depth += closing ? -1 : 1;
      if (hidden.depth) continue;
      hidden = null;
    } else {
      const style = /\sstyle="([^"]*)"/i.exec(attributes)?.[1] ?? "";
      const hides = /\shidden\b/i.test(attributes.replace(/"[^"]*"/g, "")) || style.split(";").some((declaration) => HIDING_STYLE.test(declaration.replace(/\s*:\s*/, ":").trim()));
      if (closing || !hides) continue;
      output += html.slice(cursor, match.index);
      if (!attributes.endsWith("/") && !/^(?:br|hr|img|source|wbr)$/.test(tag)) hidden = { tag, depth: 1 };
    }
    cursor = match.index + whole.length;
  }
  return hidden ? output : output + html.slice(cursor);
}

const clozeCount = (html: string) => html.match(/\{\{c\d/g)?.length;

/** Formulas copied from Wikipedia or a KaTeX page carry their TeX source beside MathML that would end up as loose letters. */
function pastedFormulas(html: string): string {
  if (!/application\/x-tex/i.test(html)) return html;
  const formulas = html.replace(/(<span\b[^<>]*>\s*)?(<math\b[\s\S]*?<\/math>)((?:\s*<\/span>)*)(\s*<img\b[^>]*\bmwe-math-fallback-image[^>]*>)?/gi, (match, wrapper: string | undefined, math: string, end: string) => {
    const tex = /<annotation\b[^>]*\bapplication\/x-tex\b[^>]*>([\s\S]*?)<\/annotation>/i.exec(math);
    // Wikipedia hides the source behind the image that goes here.
    return tex ? `${wrapper?.replace(/display\s*:\s*none/i, "") ?? ""}\\(${tex[1]}\\)${end}` : match;
  });
  const output = withoutKatexLayout(formulas).replace(/\sclass="katex(?:-display)?"/gi, "");
  // A deletion inside the MathML is missing from the source, and its card would go with it.
  return clozeCount(output) === clozeCount(html) ? output : html;
}

const FENCED = /<mfenced\b([^>]*)>((?:(?!<mfenced\b)[\s\S])*?)<\/mfenced\s*>/gi;
/**
 * MathML as browsers set it: without the source beside it, and with the brackets of `mfenced`, which they no longer draw.
 * A formula with a deletion inside becomes its letters: the mark of the deletion would not show between its elements.
 */
function plainMath(html: string): string {
  let output = html.replace(/<(annotation(?:-xml)?)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  // One pass per level of nesting.
  for (let level = 0; level < 8 && /<mfenced\b/i.test(output); level += 1) output = output.replace(FENCED, (_match, attributes: string, content: string) => {
    const bracket = (name: string, usual: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"'<>]*)["']`, "i").exec(attributes)?.[1] ?? usual;
    return `<mrow><mo>${bracket("open", "(")}</mo>${content}<mo>${bracket("close", ")")}</mo></mrow>`;
  });
  return output.replace(/<math\b[^>]*>[\s\S]*?<\/math\s*>/gi, (formula) => clozeCount(formula) ? formula.replace(/<\/?(?:m(?!ark\b)[a-z]+|semantics|none)\b[^>]*>/gi, "") : formula);
}

/**
 * Drops elements whose content is no card text, up to the end if unclosed as in a browser, and keeps a `<` that starts
 * no tag, as in `pH < 7`: xss would drop the text up to the next `>`.
 */
function markupOnly(html: string) {
  const uncommented = pastedFormulas(html.replace(/<!--[\s\S]*?-->/g, ""));
  const text = /<math\b/i.test(uncommented) ? plainMath(uncommented) : uncommented;
  // Shapes a drawing only refers to would cover it; its empty elements have no closing tag.
  const drawn = /<svg\b/i.test(text)
    ? text.replace(/<(?:defs|clipPath|mask|marker|pattern|symbol|style|title)\b[^>]*\/>/gi, "").replace(/<(defs|clipPath|mask|marker|pattern|symbol)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    : text;
  // A tag cut short, as in `<div id= <div id="b">`, is part of the next one in a browser.
  return drawn.replace(/<(?:div|span|p|table|tr|td|a|img|font)\b[^<>"']*=\s*(?=<[a-z][^<>]*>)/gi, "").replace(/<(script|style|iframe|template|title)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, "").replace(/<(?![a-z/!?])/gi, "&lt;");
}

/** Most fields: text and allowed tags with at most a class, which the filter would return unchanged at many times the cost. */
const PLAIN_MARKUP = /^[^<>]*(?:<(?:br|(?:b|i|u|s|em|strong|sub|sup|div|p|span|ul|ol|li|table|tbody|thead|tr|td|th|h[1-6]|ruby|rt|rp|code|pre)(?: class="[\w -]+")?|\/(?:b|i|u|s|em|strong|sub|sup|div|p|span|ul|ol|li|table|tbody|thead|tr|td|th|h[1-6]|ruby|rt|rp|code|pre))>[^<>]*)*$/;

function sanitize(filter: { process(html: string): string }, source: string) {
  const html = linkEmbeddedPages(source);
  if (!/[<>]/.test(html)) return html;
  if (PLAIN_MARKUP.test(html)) return html.replaceAll("<br>", "<br />");
  return filter.process(markupOnly(html))
    .replace(VOID_TAG_PATTERN, (_match, tag: string, attributes: string) => /^img$/i.test(tag) && !/\s(?:src|alt)="[^"]/i.test(attributes) ? "" : `<${tag}${attributes.replace(/\s*\/$/, "")} />`)
    .replace(/<a\b(?![^>]*\brel=)/gi, '<a rel="noopener noreferrer"');
}

/**
 * Semantic markup without layout, fonts or remote media. Classes and `data-*` stay for the original layout of imported
 * cards; the CoRe design ignores them.
 */
export function sanitizeNoteHtml(html: unknown) {
  return sanitize(noteHtmlFilter, String(html ?? ""));
}

/** Fields of notes with an original layout: note markup with its inline styles, which `sanitizeNoteHtml` drops for the CoRe design. */
export function sanitizeStyledNoteHtml(html: string) {
  return sanitize(styledNoteHtmlFilter, html);
}

const layoutAllowList = Object.fromEntries(Object.entries(allowList).map(([tag, attributes]) => [tag, [...(attributes ?? []), "hidden"]]));
const layoutHtmlFilter = new FilterXSS({
  ...options,
  allowList: layoutAllowList,
  safeAttrValue(tag, name, value, cssFilter) {
    return name === "style" ? escapeAttrValue(sanitizeLayoutStyle(friendlyAttrValue(value))) : options.safeAttrValue!(tag, name, value, cssFilter);
  },
});

/** Expanded template of an imported card's original layout: classes, ids, `data-*` and inline layout stay. */
export function sanitizeLayoutHtml(html: string) {
  return sanitize(layoutHtmlFilter, html);
}

const CONTROL_ATTRIBUTES: Record<string, string[]> = {
  button: ["type", "disabled"], input: ["type", "name", "value", "checked", "disabled", "placeholder", "min", "max", "step"], textarea: ["rows", "cols", "placeholder", "disabled"],
  select: ["disabled", "multiple"], option: ["value", "selected", "disabled"], optgroup: ["label"], label: ["for"], details: ["open"], dialog: ["open"], summary: [], fieldset: [], legend: [], canvas: ["width", "height"],
};
const SCRIPTED_GLOBAL_ATTRIBUTES = [...GLOBAL_ATTRIBUTES, "hidden"];
const scriptedAllowList: Record<string, string[]> = { ...layoutAllowList, ...Object.fromEntries(Object.entries(CONTROL_ATTRIBUTES).map(([tag, attributes]) => [tag, [...SCRIPTED_GLOBAL_ATTRIBUTES, ...attributes]])) };
/** An inline style, whose quotes stand inside an attribute. */
const sanitizeScriptedStyle = (value: string, file: PackageFile) => sanitizeScriptedCss(withoutPaintReferences(value), file, "'").trim();
const ATTRIBUTE_ENTITIES: Record<string, string> = { "&": "&amp;", '"': "&quot;", "<": "&lt;", ">": "&gt;" };
const scriptedHtmlFilter = (file: PackageFile, elements: Iterable<string> = [], attributes: ReadonlySet<string> = new Set()) => new FilterXSS({
  ...options,
  allowList: { ...scriptedAllowList, ...Object.fromEntries([...elements].map((name) => [`x-${name}`, SCRIPTED_GLOBAL_ATTRIBUTES])) },
  onIgnoreTagAttr(tag, name, value, isWhiteAttr) {
    return attributes.has(name.toLowerCase()) ? `data-x-${name.toLowerCase()}="${escapeAttrValue(value)}"` : options.onIgnoreTagAttr!(tag, name, value, isWhiteAttr);
  },
  safeAttrValue(tag, name, value, cssFilter) {
    return name === "style" ? sanitizeScriptedStyle(friendlyAttrValue(value).replace(/&amp;/g, "&"), file).replace(/[&"<>]/g, (character) => ATTRIBUTE_ENTITIES[character]) : options.safeAttrValue!(tag, name, value, cssFilter);
  },
});

const ATTRIBUTE_SELECTOR = /\[\s*([a-z][\w-]*)((?:\s*[~|^$*]?=\s*(?:"[^"]*"|'[^']*'|[^[\]"'\s]+)(?:\s+[is])?)?\s*)\]/gi;

/** Changes the selectors of a stylesheet. Split at the braces: a pattern takes minutes on embedded fonts. */
function mapSelectors(css: string, change: (selector: string) => string) {
  const parts = css.split(/([{}])/);
  return parts.map((part, index) => {
    if (parts[index + 1] !== "{") return part;
    const start = part.lastIndexOf(";") + 1;
    return part.slice(0, start) + change(part.slice(start));
  }).join("");
}

/**
 * Elements and attributes of the author's own, such as `<setting>` and `theme="…"`, which the design hides or styles by
 * name. They stay under names with a hyphen: no browser will ever give one of those a meaning.
 */
function ownNames(html: string, css: string) {
  const elements = new Set<string>();
  const attributes = new Set<string>();
  const renamed = html.replace(/<(\/?)([a-z][\w-]*)(?=[\s/>])/gi, (match, end: string, name: string) => {
    const tag = name.toLowerCase();
    if (tag in scriptedAllowList || /^(?:script|style|iframe|template|title)$/.test(tag)) return match;
    elements.add(tag);
    return `<${end}x-${tag}`;
  });
  const element = elements.size ? new RegExp(`(^|[\\s,>+~(])(${[...elements].join("|")})(?![\\w-])`, "gi") : null;
  if (!element && !css.includes("[")) return { html: renamed, css, elements, attributes };
  return {
    html: renamed, elements, attributes,
    css: mapSelectors(css, (selector) => {
      const marked = selector.replace(ATTRIBUTE_SELECTOR, (match, name: string, value: string) => {
        if (/^(?:data|aria)-/i.test(name)) return match;
        attributes.add(name.toLowerCase());
        return `:is(${match},[data-x-${name.toLowerCase()}${value}])`;
      });
      return element ? marked.replace(element, "$1x-$2") : marked;
    }),
  };
}

/** Names the package's file behind an address, or null. */
type PackageFile = (name: string) => string | null;

function packageFile(address: string, file: PackageFile) {
  let name = address.replace(/^\.?\//, "").split(/[?#]/)[0];
  try { name = decodeURIComponent(name); } catch { /* A literal percent sign. */ }
  const known = file(address) ?? file(name);
  // A package may call a file like an address elsewhere.
  return known && /^(?:[a-z][a-z\d+.-]*:|\/\/)/.test(browserAddress(known)) ? null : known;
}

const CSS_ESCAPE = /\\(?:([\da-f]{1,6})(?:\r\n|\s)?|([\s\S]))/gi;
export const unescapeCss = (text: string) => text.replace(CSS_ESCAPE, (_match, code: string | undefined, character: string) => code ? String.fromCodePoint(Math.min(Number.parseInt(code, 16), 0x10ffff)) : character);
// Quoted or bare, up to a closing bracket that may be missing.
const CSS_URL = /url\(\s*(?:"([^"\\]*(?:\\[\s\S][^"\\]*)*)"|'([^'\\]*(?:\\[\s\S][^'\\]*)*)'|([^)\\]*(?:\\[\s\S][^)\\]*)*))[^)]*\)?/gi;

/** CSS that a script may have put together: whatever could load loads a file of the package or nothing. */
export function sanitizeScriptedCss(css: string, file: PackageFile, quote = '"') {
  return css
    // A letter means the same with and without an escape, but only without one are the names below found. The space
    // keeps the other escapes from taking in what follows them.
    .replace(CSS_ESCAPE, (match, code: string | undefined) => /^[a-z@-]$/i.test(unescapeCss(match)) ? unescapeCss(match) : code ? `\\${code} ` : match)
    .replace(/@import\s*(?:"[^"\n]*"|'[^'\n]*')?/gi, "@x-import ")
    .replace(/(?<![\w-])(?:-webkit-)?(image-set|image|src|cross-fade)\(/gi, "x-$1(")
    .replace(CSS_URL, (_match, double: string | undefined, single: string | undefined, bare: string | undefined) => {
      const address = unescapeCss(double ?? single ?? bare ?? "").trim();
      const kept = /^(?:#|data:)/i.test(address) ? address : packageFile(address, file);
      // Brackets too: inside a string of the author's, the quotes written here would end it and turn the address into CSS.
      // What is missing is an empty file, not `none`, which would undo a whole list of fonts and hide the mouse pointer.
      return kept ? `url(${quote}${kept.replace(/["'()\\\n\r\f]/g, (character) => character !== quote && /["']/.test(character) ? character : `\\${character.charCodeAt(0).toString(16)} `)}${quote})` : "url(data:,)";
    })
    .replace(/<\//g, "<\\/");
}

/**
 * A card after its own scripts: like the original layout, with its controls. Every address that is no file of the
 * package goes, except those in `links`, which the author wrote. Those that carry text of the card wait for the host.
 */
export function sanitizeScriptedHtml(card: string, styles: string, { links, carriesText, file }: { links: ReadonlySet<string>; carriesText: (address: string) => boolean; file: PackageFile }) {
  const own = ownNames(card, styles);
  // What was compared, not what the script wrote: a second round of decoding would find another address in that.
  const written = (address: string) => escapeAttrValue(address.replace(/&/g, "&amp;"));
  const html = sanitize(scriptedHtmlFilter(file, own.elements, own.attributes), own.html).replace(/<[a-z][^<>]*>/gi, (tag) => tag.replace(/\s(src|srcset|poster|href)="([^"]*)"/gi, (_match, attribute: string, escaped: string) => {
    const value = friendlyAttrValue(escaped).replace(/&amp;/g, "&").trim();
    if (attribute.toLowerCase() === "href") return !links.has(value) || value.startsWith("#") ? "" : carriesText(value) ? ` ${LINK_ATTRIBUTE}="${written(value)}" role="link" tabindex="0"` : ` href="${written(value)}"`;
    if (/^data:(?:image|audio|video)\//i.test(value)) return ` ${attribute}="${escaped}"`;
    const known = packageFile(value, file);
    return known ? ` ${attribute}="${written(known)}"` : "";
    // Only text becomes a formula or a sound.
  }).replace(/\\/g, "&#92;").replace(/\[/g, "&#91;"));
  // A player whose address went would play nothing.
  return { html: html.replace(/<(audio|video)\b(?![^>]*\ssrc=)[^>]*>(?:(?!<source)[^<])*<\/\1>/gi, ""), css: own.css };
}

/** Where the author's own links lead, as `sanitizeScriptedHtml` compares them. */
export const linkAddresses = (html: string) => new Set([...linkEmbeddedPages(html).replace(/<script\b[\s\S]*?(?:<\/script>|$)/gi, "").matchAll(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)]
  .map((match) => friendlyAttrValue(match[1] ?? match[2] ?? match[3]).replace(/&amp;/g, "&").trim()));

/** Class, style and `data-*` that scripts set on the elements around a card. */
export function sanitizeScriptedAttributes(attributes: Record<string, string>, file: PackageFile) {
  const element = scriptedHtmlFilter(file).process(`<div${Object.entries(attributes).filter(([name]) => /^(?:class|style|data-[\w-]+)$/.test(name)).map(([name, value]) => ` ${name}="${escapeAttrValue(value)}"`).join("")}></div>`);
  return Object.fromEntries([...element.matchAll(/\s([\w-]+)="([^"]*)"/g)].map(([, name, value]) => [name, value]));
}

export function sanitizeCardHtml(html: unknown) {
  return sanitize(cardHtmlFilter, String(html ?? ""));
}

export function stripHtml(html: unknown) {
  return stripSanitizedHtml(sanitizeCardHtml(html));
}

/** Line breaks and block boundaries separate words; `textContent` alone would join „Frage?<br>Antwort“. */
export const WORD_BREAK_TAG_PATTERN = /<(?:br|hr|\/?(?:blockquote|dd|div|dl|dt|figcaption|figure|h[1-6]|li|ol|p|pre|table|tbody|td|tfoot|th|thead|tr|ul))\b[^>]*>/gi;

export function stripSanitizedHtml(html: string) {
  // Images in any other element load at once, from an address that does not exist.
  const element = host.document?.createElement?.("template");
  if (element) {
    element.innerHTML = html.replace(WORD_BREAK_TAG_PATTERN, " ");
    return element.content.textContent ?? "";
  }

  // Without a DOM (AI routes) the escaped characters of sanitized HTML are decoded like `textContent` does.
  return html.replace(WORD_BREAK_TAG_PATTERN, " ").replace(/<[^>]*>/g, "").replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (_match, entity: string) => HTML_TEXT_ENTITIES[entity]);
}

const HTML_TEXT_ENTITIES: Record<string, string> = { lt: "<", gt: ">", quot: "\"", "#39": "'", nbsp: " ", amp: "&" };
