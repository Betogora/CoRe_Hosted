import { decodeHtmlEntities } from "./htmlEntities.ts";
import { unescapeCss } from "./htmlSafety.ts";
import { cssRules } from "./originalLayout.ts";

export type SafeTemplateAstNode =
  | { kind: "text"; value: string }
  | { kind: "field"; fieldId: string; sourceName: string; filters: string[] }
  | { kind: "front-side" }
  | { kind: "conditional"; fieldId: string; sourceName: string; inverted: boolean; children: SafeTemplateAstNode[] };

export interface TemplateDiagnostic { code: string; level: "info" | "warning" | "error"; message: string; detail: string | null }

export function compileSafeTemplate(source: string, fields: readonly { id: string; name: string }[]): { ast: { nodes: SafeTemplateAstNode[] } } {
  const root: SafeTemplateAstNode[] = [];
  const stack: Array<{ sourceName: string; nodes: SafeTemplateAstNode[] }> = [{ sourceName: "", nodes: root }];
  let cursor = 0;
  for (const match of source.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
    const index = match.index ?? 0;
    if (index > cursor) stack.at(-1)?.nodes.push({ kind: "text", value: source.slice(cursor, index) });
    cursor = index + match[0].length;
    // Anki ignores further braces before the name, as in `{{{Field}}}`.
    const expression = match[1].replace(/^\{+/, "").trim();
    const control = expression[0];
    if (control === "#" || control === "^") {
      const sourceName = expression.slice(1).trim();
      const field = fields.find((candidate) => candidate.name === sourceName);
      const node: SafeTemplateAstNode = { kind: "conditional", fieldId: field?.id ?? `special:${sourceName}`, sourceName, inverted: control === "^", children: [] };
      stack.at(-1)?.nodes.push(node);
      stack.push({ sourceName, nodes: node.children });
      continue;
    }
    if (control === "/") {
      const sourceName = expression.slice(1).trim();
      if (stack.length > 1 && stack.at(-1)?.sourceName === sourceName) stack.pop();
      continue;
    }
    if (expression === "FrontSide") {
      stack.at(-1)?.nodes.push({ kind: "front-side" });
      continue;
    }
    const segments = expression.split(":").map((segment) => segment.trim());
    const sourceName = segments.pop() ?? "";
    const field = fields.find((candidate) => candidate.name === sourceName);
    stack.at(-1)?.nodes.push({ kind: "field", fieldId: field?.id ?? `special:${sourceName}`, sourceName, filters: segments });
  }
  if (cursor < source.length) stack.at(-1)?.nodes.push({ kind: "text", value: source.slice(cursor) });
  return { ast: { nodes: root } };
}

interface TemplateElement {
  tag: string;
  /** Between single spaces, also at both ends. */
  classes: string;
  attributes: Map<string, string>;
  /** From 1 among its siblings; null behind a field, whose elements are not known here. */
  place: number | null;
}

interface StyleRule {
  property: Declaration["property"] | "before" | "after";
  /** Of `::before` and `::after` the HTML they add. */
  value: string;
  /** Outermost first; `child` marks a part directly below the one before it. */
  parts: Array<{ child: boolean; matches: (element: TemplateElement) => boolean }>;
  /** Without this text, a class or an opening tag, HTML holds no element for the rule; empty if unknown. */
  needs: string;
  /** Counts siblings, so it can hide a part of a field without any class. */
  counts: boolean;
  active: boolean;
  specificity: number;
}

const SIMPLE_SELECTOR = /([a-z][\w-]*|\*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:([*^$]?)=["']?([^"'\]]*)["']?)?\]|(:(?:first-child|nth-child\(\d+\))|:not\(:(?:first-child|nth-child\(\d+\))\))/iy;

/** `null` for selectors beyond tags, classes, ids, attributes, counted siblings and nesting, such as `:hover`, which holds only at times. */
function styleRule(selector: string, { property, value, active, important }: Omit<Declaration, "property"> & Pick<StyleRule, "property">): StyleRule | null {
  const parts: StyleRule["parts"] = [];
  let specificity = important ? 1_000_000_000 : 0;
  let needs = "";
  let counts = false;
  for (const compound of selector.trim().replace(/\s*>\s*/g, " >").split(/\s+/)) {
    const tests: Array<(element: TemplateElement) => boolean> = [];
    const child = compound.startsWith(">");
    needs = "";
    SIMPLE_SELECTOR.lastIndex = child ? 1 : 0;
    while (SIMPLE_SELECTOR.lastIndex < compound.length) {
      const match = SIMPLE_SELECTOR.exec(compound);
      if (!match) return null;
      const [, tag, className, id, key, operator, expected, position] = match;
      if (tag) tests.push((element) => tag === "*" || element.tag === tag.toLowerCase());
      else if (className) tests.push((element) => element.classes.includes(` ${className} `));
      else if (id) tests.push((element) => element.attributes.get("id") === id);
      else if (position) {
        counts = true;
        const place = Number(/\d+/.exec(position)?.[0] ?? 1);
        tests.push((element) => element.place !== null && (element.place === place) !== position.startsWith(":not"));
      }
      else tests.push((element) => {
        const value = element.attributes.get(key);
        if (value === undefined || expected === undefined) return value !== undefined;
        if (operator === "*") return value.includes(expected);
        if (operator === "^") return value.startsWith(expected);
        if (operator === "$") return value.endsWith(expected);
        return value === expected;
      });
      if (className || (tag && tag !== "*")) needs = className ?? `<${tag.toLowerCase()}`;
      specificity += id ? 10_000 : tag ? 1 : 100;
    }
    if (!tests.length) return null;
    parts.push({ child, matches: (element) => tests.every((test) => test(element)) });
  }
  return { property, value, parts, needs, counts, active, specificity };
}

/** What of a style says more than design: `active` is hidden, right-to-left for the direction, and set for the animation. */
interface Declaration { property: "display" | "visibility" | "opacity" | "height" | "max-height" | "left" | "text-indent" | "color" | "direction" | "animation"; value: string; active: boolean; important: boolean }
const hidesElement = ({ property, active }: Pick<StyleRule, "property" | "active">) => active && !/^(?:direction|animation)$/.test(property);

function styleDeclarations(style: string): Declaration[] {
  return [...style.matchAll(/(?:^|;)\s*(display|visibility|opacity|(?:max-)?height|left|text-indent|color|direction|animation)(?:-name)?\s*:\s*([\w.-]+)([^;]*)/gi)].map(([, name, value, rest]) => {
    const property = name.toLowerCase() as Declaration["property"];
    return {
      property, value: value.toLowerCase(), important: /!\s*important/i.test(rest),
      active: property === "animation" ? !/^none$/i.test(value)
        : property === "left" || property === "text-indent" ? /^-(?:\d{4,}(?:px)?|\d{3,}(?:em|rem|vw))$/i.test(value)
        // Such a letter shows the background that its shape cuts out.
        : property === "color" ? /^(?:transparent|rgba)$/i.test(value) && !/background-clip|text-shadow/i.test(style) && (value.length > 4 || /^\((?:[^,]*,){3}\s*0?(?:\.0+)?\s*\)/.test(rest))
        : property.endsWith("height") ? /^0(?:\.0*)?[a-z]*$/i.test(value) && /overflow(?:-y)?\s*:\s*(?:hidden|clip)/i.test(style) && !/padding-(?:top|bottom)|animation/i.test(style)
        : /^(?:none|hidden|collapse|rtl|0?\.?0+)$/i.test(value),
    };
  });
}

/** The words that a rule for `::before` or `::after` adds; without letters its `content` is decoration. */
function generatedText(body: string, side: string) {
  const content = /(?:^|;)\s*content\s*:\s*(?:"([^"]*)"|'([^']*)'|[^;]*)/i.exec(body);
  if (!content) return null;
  const words = unescapeCss(content[1] ?? content[2] ?? "")
    // Icon fonts draw the private characters.
    .replace(/[\uE000-\uF8FF]/g, "").trim().replace(/&/g, "&amp;").replace(/</g, "&lt;");
  if (!/[\p{L}\p{N}]/u.test(words) || styleDeclarations(body).some(hidesElement)) return "";
  const ownLine = /(?:^|;)\s*(?:display\s*:\s*(?:block|flex)|position\s*:\s*absolute)/i.test(body);
  return ownLine ? side === "before" ? `${words}<br>` : `<br>${words}` : ` ${words} `;
}

/** The first match counts: higher specificity first, then the later rule. */
function styleRules(css: string): StyleRule[] {
  return cssRules(css).filter(({ selector, within }) => !within && !selector.startsWith("@"))
    .flatMap(({ selector, body }) => {
      const declarations = styleDeclarations(body);
      return selector.split(/,(?![^(]*\))/).flatMap((single) => {
        const pseudo = /::?(before|after)\s*$/i.exec(single);
        if (!pseudo) return declarations.flatMap((declaration) => styleRule(single, declaration) ?? []);
        const side = pseudo[1].toLowerCase() as "before" | "after";
        const value = generatedText(body, side);
        return value === null ? [] : styleRule(single.slice(0, pseudo.index), { property: side, active: false, important: false, value }) ?? [];
      });
    })
    .reverse().sort((left, right) => right.specificity - left.specificity);
}

function ruleMatches(parts: StyleRule["parts"], path: TemplateElement[], part = parts.length - 1, index = path.length - 1): boolean {
  if (!parts[part].matches(path[index])) return false;
  if (part === 0) return true;
  for (let above = index - 1; above >= 0; above -= 1) {
    if (ruleMatches(parts, path, part - 1, above)) return true;
    if (parts[part].child) return false;
  }
  return false;
}

function templateElement(tag: string, entries: Array<[string, string]>, place: number | null = null): TemplateElement {
  const attributes = new Map(entries);
  return { tag, attributes, place, classes: ` ${(attributes.get("class") ?? "").replace(/\s+/g, " ")} ` };
}

/** The elements Anki puts around every card. */
const cardPath = (ordinal: number): TemplateElement[] => [
  templateElement("html", []),
  templateElement("body", [["class", `card card${ordinal + 1}`]]),
  templateElement("div", [["id", "qa"]]),
];

const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const TEMPLATE_PART = /(\{\{[\s\S]*?\}\})|<!--[\s\S]*?(?:-->|$)|<(script|style|select|textarea|object)\b[^>]*>[\s\S]*?(?:<\/\2\s*>|$)|<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*|[^>]*)>/gi;
const DESIGN_ATTRIBUTE = /\s(?:class|id|data-[\w-]+|on\w+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi;
const DRAWING = /^(?:svg|g|path|circle|ellipse|line|polygon|polyline|rect|text|tspan)$/;
const UNSHOWN_ELEMENT = /^(?:template|noscript|datalist)$/;
const INLINE_ELEMENT = /^(?:a|b|big|cite|code|em|font|i|kbd|label|q|s|small|span|strong|u)$/;
const VOID_ELEMENT = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;

/** Stands for a control or field left out until `withoutRemains` has looked at what stands beside it. */
export const LEFT_OUT_MARK = "\uE004";
const NOTHING_SHOWN = String.raw`\s|&nbsp;|&#8203;|&zwnj;|[\u200b\u200c]|<\/?(?:a|b|div|em|font|i|small|span|strong|u)\b(?:[^<>{}]|\{\{[^{}]*\}\})*>|\{\{[#^/][^{}]*\}\}`;
const REMAINS = new RegExp(`(?:${NOTHING_SHOWN}|[|•·]|${LEFT_OUT_MARK})+`, "g");
const ABOVE_LINE = new RegExp(`^((?:${NOTHING_SHOWN}|<\\/?(?:p|br)\\b[^<>{}]*>|${LEFT_OUT_MARK})*)<hr\\b[^>]*>`, "i");

/** Of the separators around what a template leaves out keeps one between two shown parts, and drops the line below when nothing else stands above it. */
export function withoutRemains(html: string): string {
  if (!html.includes(LEFT_OUT_MARK)) return html;
  return html.replace(REMAINS, (run, offset: number) => {
    if (!run.includes(LEFT_OUT_MARK)) return run;
    const [before, after] = [html[offset - 1] ?? ">", html[offset + run.length] ?? "<"];
    let keeps = before !== ">" && after !== "<" && (run.split(/[|•·]/).length > 2 || !/<\/?div\b/i.test(run));
    return run.replace(/[|•·]/g, (separator) => {
      const kept = keeps ? separator : "";
      keeps = false;
      return kept;
    });
  }).replace(ABOVE_LINE, (line, above: string) => above.includes(LEFT_OUT_MARK) ? (above.match(/<[^>]*>|\{\{[^{}]*\}\}/g) ?? []).join("") : line)
    .replaceAll(LEFT_OUT_MARK, "");
}

const templateRules = (source: string, css: string) =>
  styleRules([css, ...[...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((match) => match[1])].join("\n"));

/** `output` leaves out what the rules hide inside `around`; `open` are the elements that `source` does not close, `children` counts the elements beside its end, or null behind a field. A `field` keeps its markup and links, on the back also what the rules hide. */
function visibleParts(source: string, rules: StyleRule[], around: TemplateElement[], field: "front" | "back" | null = null, children: number | null = 0) {
  const open: Array<TemplateElement & { children: number | null; hides: boolean | undefined; row: boolean; inline: "" | "inline" | "box"; after: string; apart: string }> = [];
  let output = "";
  let cursor = 0;
  let depth = 0;
  let button = { end: -1, labelled: false };
  for (const match of source.matchAll(TEMPLATE_PART)) {
    const [whole, mustache, , closing, name, attributes] = match;
    if (!depth) output += source.slice(cursor, match.index);
    cursor = match.index + whole.length;
    if (mustache) {
      if (open.length) open.at(-1)!.children = null; else children = null;
      if (!depth || /^\{\{\s*[#^/]/.test(mustache)) output += mustache;
      continue;
    }
    if (!name) continue;
    const tag = name.toLowerCase();
    // A drawing of the template gets its size and colours from the CSS; without it only its text remains.
    const markup = field ? whole : DRAWING.test(tag) ? " " : whole.replace(DESIGN_ATTRIBUTE, "").replace(/^(<\/?)button\b/i, "$1div")
      // Whether it blurs the picture is for the frame to decide.
      .replace(/^<img\b/i, (start) => /\sclass\s*=\s*(?:"(?:[^"]*\s)?|'(?:[^']*\s)?)?blur(?![\w-])/i.test(whole) ? `${start} class="blur"` : start);
    if (closing) {
      const start = open.map((element) => element.tag).lastIndexOf(tag);
      const inside = depth > 0;
      const closed = start < 0 ? [] : open.splice(start);
      for (const element of closed) if (element.hides) depth -= 1;
      if (!inside) output += (closed[0]?.after ?? "") + (closed[0]?.inline ? `</span>${closed[0].inline === "box" && /^[\p{L}\p{N}{]/u.test(source.slice(cursor, cursor + 2)) ? " " : ""}` : markup) + (closed[0]?.apart ?? "");
      continue;
    }
    const before = open.length ? open.at(-1)!.children : children;
    const place = before === null ? null : before + 1;
    if (open.length) open.at(-1)!.children = place; else children = place;
    const element = templateElement(tag, [...attributes.matchAll(ATTRIBUTE)].map(([, key, double, single, bare]) => [key.toLowerCase(), double ?? single ?? bare ?? ""]), place);
    const attribute = (key: string) => element.attributes.get(key) ?? "";
    const inline = styleDeclarations(attribute("style"));
    const path = [...around, ...open, element];
    const styles: Partial<Record<StyleRule["property"], Pick<StyleRule, "value" | "active">>> = {};
    for (const rule of rules) if (!styles[rule.property] && ruleMatches(rule.parts, path)) styles[rule.property] = rule;
    for (const declaration of inline) styles[declaration.property] = declaration;
    // A button or link that only drives the card goes; one labelled with a field, such as an answer to choose, shows it.
    const href = attribute("href").trim();
    const drives = tag === "button" || (!field && tag === "a" && (href ? /^(?:#|javascript:)/i.test(href) : element.attributes.has("onclick")));
    if (drives && button.end < cursor) {
      const [label, closed] = source.slice(cursor).split(/<\/(button|a)\b/i, 2);
      button = { end: cursor + label.length, labelled: Boolean(closed) && /\{\{\s*(?![#^/]|hint:)/.test(label.replace(/<[^>]*>/g, "")) };
    }
    const shows = !field && !DRAWING.test(tag) && !path.some((above) => above.tag === "label");
    const hides = field !== "back" && ((drives && !button.labelled) || UNSHOWN_ELEMENT.test(tag) || (tag === "dialog" && !element.attributes.has("open")) || element.attributes.has("hidden") || styles.display?.active || styles.visibility?.active || styles.height?.active || styles["max-height"]?.active || styles.left?.active || styles["text-indent"]?.active || styles.color?.active || (styles.opacity?.active && !styles.animation?.active));
    // Without the CSS that sets inline elements apart, their texts would run together.
    const display = styles.display?.value ?? "";
    const inRow = open.at(-1)?.row ?? false;
    const ownLine = !inRow && /^(?:block|flex|grid|table|list-item)$/.test(display);
    // The other way round, a block that the CSS puts into the sentence would break its line.
    const inSentence = !field && tag === "div" && !inRow && /^inline/.test(display);
    const apart = INLINE_ELEMENT.test(tag) && (inRow || ownLine) ? " " : "";
    if (!depth && !hides) {
      const rtl = field || element.attributes.has("dir") ? undefined : styles.direction?.active;
      const added = (rtl === undefined ? "" : ` dir="${rtl ? "rtl" : "ltr"}"`) + (apart && ownLine ? ' class="core-line"' : "");
      // Of two class attributes the first counts; a field keeps its own.
      output += (inSentence && output.endsWith(">") ? " " : apart) + (added || inSentence ? markup.replace(/^<[\w:-]+/, (start) => (inSentence ? "<span" : start) + added) : markup);
      if (shows && !VOID_ELEMENT.test(tag)) output += styles.before?.value ?? "";
    } else if (!depth && !field) output += LEFT_OUT_MARK;
    if (!VOID_ELEMENT.test(tag)) {
      open.push({ ...element, children: 0, hides, row: /^(?:inline-)?(?:flex|grid)$/.test(display), inline: inSentence ? display === "inline" ? "inline" : "box" : "", after: (shows && !hides && styles.after?.value) || "", apart });
      if (hides) depth += 1;
    }
  }
  if (!depth) output += source.slice(cursor);
  return { output, open, children: open.length ? open.at(-1)!.children : children };
}

/** The uses of fields in a source, also in attributes; not the conditions, whose sigil stands first. */
export const fieldUses = (source: string): string[] => source.match(/\{\{[^{}#^/][^{}]*\}\}/g) ?? [];

export const scriptFieldUses = (source: string): string[] => (source.match(/<script\b[\s\S]*?<\/script>/gi) ?? []).flatMap(fieldUses);

/** What takes an element away: `a.style.display = "none"`, `a.style = "display:none"`, `a.hidden = true`, `$(a).hide()`, `a.textContent = ""`, `a.classList.add("hidden")` with the classes as last group. */
const HIDING = new RegExp([
  /display["'`]?\s*\]?\s*[=:,]\s*["'`]none|visibility["'`]?\s*\]?\s*[=:,]\s*["'`]hidden|opacity["'`]?\s*\]?\s*[=:,]\s*["'`]?0(?![.\d])/,
  /(?:\.(?:style|cssText)\s*\+?=|["'`]style["'`]\s*,)\s*["'`][^"'`]{0,500}?(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d]))/,
  /\.hidden\s*=\s*(?:true|!0|1)|(?:setAttribute|toggleAttribute|attr|prop)\(\s*["'`]hidden["'`](?!\s*,\s*(?:false|!1))/,
  /\.(?:hide|fadeOut|slideUp)\((?![^;\n]*\.(?:show|fadeIn|slideDown)\()|\.(?:remove|empty|replaceChildren)\(\s*\)/,
  /\.(?:(?:innerHTML|outerHTML|textContent|innerText)\s*=|(?:text|html)\()\s*(["'`])\1/,
  /(?:(?:classList\.(?:add|toggle|replace)|addClass|toggleClass)\(|\.className\s*\+?=|(?:setAttribute|attr)\(\s*["'`]class["'`]\s*,)((?:\s*["'`][^"'`]{0,200}["'`],?){1,9})/,
].map(({ source }) => source).join("|"), "g");
/** The same statement up to there: a line goes on behind an open bracket, an arrow or a comma. */
const STATEMENT_BEFORE = /(?:[^;\n]|(?<=[{(>,][ \t]*)\n|\n(?=\s*\.))*$/;
const LOOKUP = /(?:(?<![\w$.])([\w$]+)\s*=\s*)?(?:document\s*\.\s*)?(?:(getElementById)|(getElementsByClassName)|querySelector(?:All)?|(?<![\w$])(?:\$|jQuery))\(\s*(["'`])([^"'`{}<>\n]{1,200})\4\s*\)/g;
const lookedUp = ([, , id, className, , name]: RegExpMatchArray) => (id ? "#" : className ? "." : "") + name;

/** Rules for what the scripts of a source hide, by itself or over a variable: without them it would stand there. They may hide more: only running them tells. */
export function hiddenByScripts(source: string, css: string): string {
  const scripts = (source.match(/<script\b[\s\S]*?<\/script>/gi) ?? []).join("\n").replace(/\/\*[\s\S]*?\*\/|(?<![:"'`\\])\/\/[^\n]*/g, "")
    // Long blanks would make the patterns below slow.
    .replace(/\s+/g, (blank) => blank.includes("\n") ? "\n" : " ");
  if (!scripts) return "";
  const hidingClasses = new Set(cssRules(css).flatMap(({ selector, body }) => styleDeclarations(body).some(hidesElement) ? selector.split(",").flatMap((single) => /\.([\w-]+)$/.exec(single.trim())?.[1] ?? []) : []));
  const selectors = new Set<string>();
  const variables = new Set<string>();
  // A browser makes every id a variable.
  const named: Array<[string, string]> = [...[...scripts.matchAll(LOOKUP)].map((lookup): [string, string] => [lookup[1], lookedUp(lookup)]), ...[...source.matchAll(/\sid\s*=\s*["']?([A-Za-z_$][\w$]*)/gi)].map(([, id]): [string, string] => [id, `#${id}`])];
  const names = new Set(named.map(([name]) => name));
  const hidings = [...scripts.matchAll(HIDING)].filter((match) => !match[2] || (match[2].match(/[\w-]+/g) ?? []).some((name) => hidingClasses.has(name)));
  for (const match of hidings) {
    const statement = STATEMENT_BEFORE.exec(scripts.slice(Math.max(0, match.index - 200), match.index))![0];
    const used = [...statement.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)].map(([variable]) => variable).filter((variable) => names.has(variable));
    const found = [...statement.matchAll(LOOKUP)].map(lookedUp);
    for (const variable of used) variables.add(variable);
    for (const selector of found) selectors.add(selector);
  }
  for (const [name, selector] of named) if (variables.has(name)) selectors.add(selector);
  return [...selectors].map((selector) => `\n${selector}{display:none!important}`).join("");
}

/**
 * What a card shows of a template side without its scripts: no hidden elements and no controls, which only a script
 * reveals or drives, and no names that only its CSS and scripts use. `hidden` holds further rules for the front; null
 * stands for a back, where a transparent text waits for the pointer. Section markers stay, so a section that begins inside a dropped element still ends.
 */
export function visibleTemplate(source: string, css: string, ordinal: number, hidden: string | null = ""): string {
  const rules = templateRules(source, css + (hidden ?? ""));
  const output = withoutRemains(visibleParts(source, hidden === null ? rules.filter(({ property }) => property !== "color") : rules, cardPath(ordinal)).output)
    // A link around a dropped button is empty.
    .replace(/<a\b[^>]*>\s*<\/a>/gi, "");
  return /<pre\b/i.test(output) ? output : output.replace(/\s*\n\s*/g, "\n");
}

const HEADING_BREAK = /(<\/?(?:br|p|div|section|hr|li|ul|ol|table|tr|td|th|h[1-6]|header|details|summary|button|label|d[dlt]|legend|figcaption)\b[^>]*>)/gi;
/** An element whose text heads what follows. */
const HEADING_TAG = /^<(?:b|strong|u|td|th|h[1-6]|header|summary|button|label|dt|legend|figcaption)\b|^<\w+\b[^>]*\sclass\s*=\s*["']?[^"'>]*(?:head|titl|titel|label|caption|name|überschrift)/i;
/** What a control does names no field. */
const COMMAND = /^(?:show|hide|tap|click|press|reveal|toggle|open|more|see|(?:hier )?(?:klick|tipp)|zeig|anzeigen|einblenden|aufdecken|öffnen|mehr)|(?:anzeigen|einblenden|zeigen|aufdecken|show|reveal)$/iu;

/**
 * What the author wrote above or before a field, on the button that opens it or as the text of its link, by the field's
 * name. Only what cannot be anything else: it ends with a colon or stands alone in a heading, is no sentence and names one field.
 */
export function authorHeadings(source: string): Map<string, string> {
  const headings = new Map<string, string>();
  const plain = (html: string) => decodeHtmlEntities(html.replace(/<[^>]*>/g, "").replace(/&nbsp;?/gi, " ")).replace(/[\s\u200b]+/g, " ").trim();
  const html = source.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    // A field inside a tag is not shown there; that of a link belongs to the link's text.
    .replace(/<(\w+)\b(?:"[^"]*"|'[^']*'|[^"'<>])*>/g, (tag, name: string) => {
      const inside = tag.match(/\{\{[^#^/{}][^{}]*\}\}/g);
      return inside ? name.toLowerCase() === "a" ? `<label>${inside[0]}<label>` : `<${name}>` : tag;
    }).replace(/<label>(\{\{[^{}]*\}\})<label>((?:(?!<\/a\s*>)[^{}]){1,500})<\/a\s*>/gi, "<label>$2<br>$1");
  // Behind the field before: text there belongs to that one.
  let from = 0;
  for (const match of html.matchAll(/\{\{([#^/]?)([^{}]*)\}\}/g)) {
    const name = match[2].split(":").at(-1)!.trim();
    const end = match.index + match[0].length;
    const chunks = html.slice(from, match.index).split(HEADING_BREAK);
    // A section holds what is above its field; the end of any other begins anew.
    if (!match[1] || match[1] === "/" || !plain(chunks.at(-1)!)) from = end;
    if (match[1]) continue;
    const at = chunks.map((chunk, index) => !(index % 2) && Boolean(plain(chunk))).lastIndexOf(true);
    if (at < 0 || headings.has(name)) continue;
    const said = plain(chunks[at]);
    const colon = /[:：]$/.test(said);
    const alone = [chunks[at - 1] ?? "", chunks[at].trim()].some((start) => HEADING_TAG.test(start)) && (at < chunks.length - 1 || /^<[\s\S]*>$/.test(chunks[at].trim()));
    const text = said.replace(/^[\s•·|–:-]+|[\s•·|–:：-]+$/g, "");
    if ((colon || (alone && text.split(" ").length <= 4)) && text.length <= 40 && /\p{L}{2}/u.test(text) && !/[{}<>=]|&\w+;|[.?!。？！]$|^[^(]*\)|\([^)]*$/.test(text) && !COMMAND.test(text)) headings.set(name, text);
  }
  const named = [...headings.values()];
  for (const [name, text] of headings) if (named.filter((other) => other === text).length > 1) headings.delete(name);
  return headings;
}

/** A field's HTML as the CSS shows it where the template first shows the field: on the front without hidden parts, and on both sides with inline elements set apart. */
export function visibleField(source: string, css: string, ordinal: number, side: "front" | "back"): (name: string, html: string) => string {
  const rules = templateRules(source, css).filter(({ property }) => !/^(?:before|after|direction)$/.test(property));
  const changes = (rule: StyleRule) => hidesElement(rule) || rule.property === "display";
  if (!rules.some(changes)) return (_name, html) => html;
  const counting = rules.filter((rule) => rule.counts && hidesElement(rule));
  // Both sides of a card and every visit show the same field.
  const places = new Map<string, { around: TemplateElement[]; children: number | null; html: string; shown: string }>();
  return (name, html) => {
    if (!html.includes(" class=") && !counting.some((rule) => html.includes(rule.needs))) return html;
    let place = places.get(name);
    if (!place) {
      const start = [...source.matchAll(/\{\{\s*(?![#^/])(?:[^{}]*:)?\s*([^{}:]*?)\s*\}\}/g)].find((match) => match[1] === name)?.index;
      const { open, children } = visibleParts(source.slice(0, start), rules, cardPath(ordinal));
      places.set(name, place = { around: [...cardPath(ordinal), ...open], children, html: "", shown: "" });
    }
    if (place.html !== html) {
      const relevant = rules.filter((rule) => html.includes(rule.needs));
      Object.assign(place, { html, shown: relevant.some(changes) ? visibleParts(html, relevant, place.around, side, place.children).output : html });
    }
    return place.shown;
  };
}

/**
 * Anki's `{{furigana:…}}`: `漢字[かんじ]` becomes ruby text; `[sound:…]` stays, as in Anki. Imported fields already hold
 * ruby text when one side shows it, so `{{kanji:…}}` on the other takes it apart again.
 */
export function rubyText(html: string, mode: "furigana" | "kana" | "kanji"): string {
  if (!/\[|<ruby>/.test(html)) return html.replace(/&nbsp;/g, " ");
  const part = (base: string, reading: string) => mode === "kana" ? reading : mode === "kanji" ? base : `<ruby>${base}<rt>${reading}</rt></ruby>`;
  return html.replace(/<ruby>([^<]*)<rt>([^<]*)<\/rt><\/ruby>/g, (_match, base: string, reading: string) => part(base, reading))
    .replace(/&nbsp;/g, " ").replace(/ ?([^ >[\]]+?)\[([^\]]+?)\]/g, (match, base: string, reading: string) => reading.startsWith("sound:") ? match : part(base, reading));
}
