/**
 * How CoRe sets imported cards: its own font for everyday ones, three sizes (20 px question and answer, 17 px additions,
 * 14 px labels), even gaps and quiet logos and sources. What an author visibly chose stays: special fonts, colours,
 * boxes, order and larger words. Works on text only, so that each note type's CSS is prepared once and no card needs a DOM.
 */

const CORE_FONT = '"Manrope Variable",Manrope,ui-sans-serif,system-ui,sans-serif';
/** Marks the question of a card whose answer is on screen. */
export const ASKED_ATTRIBUTE = "data-core-asked";
/** Paler, but at 5.3 to 1 or more on CoRe's own surfaces. Text with a colour of its own keeps it. */
const quieter = (color: string) => `color-mix(in srgb,${color} 68%,transparent)`;
const TEXT = 20;
const ADDITION = 17;
const LABEL = 14;
const BOX_SPACE = 16;
/** What the frame gives a card without a size of its own, before CoRe's sizes: 93.75 % of 16 px. */
const FRAME_SIZE = 15;

/** Fonts that systems, Office and web kits set by default: naming one is no choice of a look. */
const EVERYDAY_FONTS = new Set([
  "arial", "arial greek", "arial unicode ms", "arimo", "helvetica", "helvetica neue", "liberation sans", "verdana", "geneva", "tahoma", "calibri", "carlito", "candara", "corbel", "aptos",
  "segoe ui", "trebuchet ms", "lucida grande", "lucida sans unicode", "microsoft sans serif", "ms sans serif", "roboto", "droid sans", "open sans", "lato", "inter", "noto sans", "source sans pro", "ubuntu", "oxygen", "cantarell",
  "dejavu sans", "san francisco", "sf pro", "sf pro text", "sf pro display", "-apple-system", "blinkmacsystemfont", "system-ui", "ui-sans-serif", "sans-serif", "sans", "initial", "manrope", "manrope variable",
]);
/** Comes along with text pasted from Word; in a stylesheet someone wrote it down. */
const PASTED_FONTS = new Set(["times new roman", "times", "serif"]);

/** Everyday fonts of a list become CoRe's. A special font in front stays, and so do fonts behind that hold other scripts. */
function coreFonts(list: string, pasted = false): string {
  const names = list.split(",").map((name) => name.trim()).filter(Boolean);
  const plain = (name: string) => name.replace(/^(?:["']|&quot;|&#39;)|(?:["']|&quot;|&#39;)$/g, "").trim().toLowerCase();
  const everyday = (name: string) => EVERYDAY_FONTS.has(plain(name)) || (pasted && PASTED_FONTS.has(plain(name)));
  if (!names.length || !names.some(everyday)) return list;
  // `Georgia, Arial, serif` falls back to a serif font where Georgia is missing.
  if (!everyday(names[0]) && names.some((name) => /^(?:ui-)?(?:serif|monospace|cursive|fantasy)$/.test(plain(name)))) return list;
  const first = names.findIndex(everyday);
  const others = names.slice(first).filter((name) => !everyday(name) && !/^(?:serif|monospace|cursive|fantasy)$/.test(plain(name)));
  // The quotes of an inline style stand inside an attribute.
  const core = list.includes("&quot;") || pasted ? CORE_FONT.replaceAll('"', "'") : CORE_FONT;
  return [...names.slice(0, first), core.replace(/,sans-serif$/, ""), ...others, "sans-serif"].join(",");
}

/** A value and its `!important`, which may stand on a line of its own and holds a space where the author put one. */
function splitImportant(value: string): { text: string; important: "" | "!important" } {
  const mark = value.lastIndexOf("!");
  return mark >= 0 && /^!\s*important\s*$/i.test(value.slice(mark)) ? { text: value.slice(0, mark).trim(), important: "!important" } : { text: value.trim(), important: "" };
}

/** The size in px that a value stands for, null where it follows its surroundings or the window. */
function pixels(value: string, root: number): number | null {
  const match = /^([\d.]+)(px|pt|rem)$/i.exec(value.trim());
  if (match) return Number(match[1]) * ({ px: 1, pt: 4 / 3, rem: root }[match[2].toLowerCase()] ?? 1);
  return ({ "xx-small": 9, "x-small": 10, small: 13, medium: 16, large: 18, "x-large": 24, "xx-large": 32 } as Record<string, number>)[value.trim().toLowerCase()] ?? null;
}

/** One of the three sizes, or a larger one for what stands out. Text too small to read is hidden on purpose and stays so. */
function coreSize(size: number, base: number, { learning, word }: { learning: boolean; word: boolean }): number {
  if (size < 6) return size;
  const ratio = size / base;
  if (ratio < .9) return size > 13 || learning ? ADDITION : LABEL;
  return ratio <= (word ? 1.02 : 1.25) ? TEXT : Math.min(Math.round(TEXT * ratio), Math.round(Math.max(size, 24)));
}

/** What names no plain size, such as `clamp(…)`, `calc(…)` or `var(…)`, stays as it is. */
function sizeValue(value: string, base: number, root: number, kind: { learning: boolean; word: boolean }): string {
  const { text: size, important } = splitImportant(value);
  const px = pixels(size, root);
  if (px !== null) return `${coreSize(px, base, kind)}px${important}`;
  const relative = /^([\d.]+)(em|%)$/i.exec(size);
  const share = relative ? Number(relative[1]) / (relative[2] === "%" ? 100 : 1) : size.toLowerCase() === "smaller" ? .85 : null;
  return share !== null && share >= .4 && share < 1 ? `max(${LABEL}px,${share}em)${important}` : value;
}

/** Tight lines get CoRe's height; exactly 1 centres a sign in its place, and less moves or hides something. */
function lineValue(value: string): string {
  const { text, important } = splitImportant(value);
  const match = /^([\d.]+)(px|%|em)?$/i.exec(text);
  if (!match) return value;
  const [, amount, unit] = match;
  if (unit?.toLowerCase() === "px") return Number(amount) < LABEL ? value : `max(${amount}px,1.4em)${important}`;
  const height = Number(amount) / (unit === "%" ? 100 : 1);
  return height > 1 && height < 1.5 ? `1.5${important}` : value;
}

const SHORTHAND_SIZE = /(?:^|\s)([\d.]+(?:px|pt|r?em|%))(?=[\s/])/i;

/** `font: italic 14px/1.2 Arial`; what is written in another way stays. */
function fontShorthand(value: string, change: { size: (value: string) => string; line: (value: string) => string; fonts: (value: string) => string }): string {
  const { text, important } = splitImportant(value);
  const size = SHORTHAND_SIZE.exec(text);
  if (!size) return value;
  const start = size.index + size[0].length - size[1].length;
  const rest = text.slice(start + size[1].length).trimStart();
  const line = /^\/\s*([\d.]+(?:px|%|em)?)(?=\s)/i.exec(rest);
  const fonts = rest.slice(line?.[0].length ?? 0).trim();
  if (!fonts || fonts.startsWith("/") || !/^[a-z\d\s-]*$/i.test(text.slice(0, start))) return value;
  return `${text.slice(0, start)}${change.size(size[1])}/${line ? change.line(line[1]) : 1.5} ${change.fonts(fonts)}${important && ` ${important}`}`;
}

/** The size that a rule gives in plain units, by itself or in `font`. */
function declaredSize(body: string): string | undefined {
  if (!/font/i.test(body)) return undefined;
  for (const { name, value } of declarations(body)) {
    const size = name === "font-size" ? /^[\d.]+(?:px|pt|r?em|%)/i.exec(value)?.[0] : name === "font" ? SHORTHAND_SIZE.exec(value)?.[1] : undefined;
    if (size) return size;
  }
  return undefined;
}

/** The declarations of a rule whose texts and comments are marks; a comment before a name is no part of it. */
function declarations(body: string): Array<{ name: string; value: string }> {
  return body.split(";").flatMap((part) => {
    const colon = part.indexOf(":");
    return colon < 0 ? [] : [{ name: part.slice(0, colon).replace(/\uE000\d+\uE000/g, "").trim().toLowerCase(), value: part.slice(colon + 1).trim() }];
  });
}

/**
 * Edits CSS while addresses, texts and comments, whose signs mean nothing there, are marks. `plain` drops the marks,
 * `restore` brings the texts back. The author's own U+E000 is no mark.
 */
export function outsideStrings(css: string, edit: (css: string, tools: { plain: (part: string) => string; restore: (part: string) => string }) => string): string {
  const kept: string[] = [];
  const masked = css.replace(/\uE000|\/\*[^]*?(?:\*\/|$)|url\([^()"']*\)|"(?:[^"\\\n]|\\[^])*"?|'(?:[^'\\\n]|\\[^])*'?/gi, (text) => `\uE000${kept.push(text) - 1}\uE000`);
  const restore = (part: string) => part.replace(/\uE000(\d+)\uE000/g, (_mark, index) => kept[index]);
  return restore(edit(masked, { plain: (part) => part.replace(/\uE000\d+\uE000/g, ""), restore }));
}

const lastCompound = (selector: string) => selector.trim().split(/[\s>+~]+/).at(-1) ?? "";
/** Anki's names for the page as a whole, such as `body`, `.card.nightMode` or `.mobile .card`. */
const WHOLE_CARD = /^(?=.*(?:body|\.card|#qa))(?:body)?(?:\.(?:card\d*|night_?mode|mobile|win|mac|linux|ipad|iphone|android|ankidroid|chrome)|#qa)*$/i;
const HEADING_OR_WORD = /^(?:h[1-6]|b|strong|em|i|u|span|mark|font)(?![\w-])|\.cloze/i;
/** Controls, tables and lines keep the space their author gave them. */
const NO_BOX = /^(?:hr|ul|ol|li|t[dhr]|thead|tbody|table|kbd|pre|code|sup|sub|mark|span|b|i|a|img|button|input|select|textarea|summary|svg|canvas)(?![\w-])|button|btn|\btag|badge|chip|pill|cloze|header|timer|:(?:before|after|hover)/i;

/** Values of a `padding` or `margin` in order, null for anything but plain lengths. */
function lengths(value: string): Array<{ amount: number; unit: string }> | null {
  const parts = splitImportant(value).text.split(/\s+/).map((part) => /^([\d.]+)(px)?$/i.exec(part));
  return parts.length <= 4 && parts.every((part) => part && (part[2] || Number(part[1]) === 0)) ? parts.map((part) => ({ amount: Number(part![1]), unit: "px" })) : null;
}

/** Inner and outer space of a coloured or framed box, and beside it a rule for what the box says nothing about: missing inner space, and its text as a question that steps back. */
function boxSpace(selector: string, body: string): { body: string; rule: string } {
  const selectors = selector.split(",").map((single) => single.trim());
  if (selectors.some((single) => NO_BOX.test(lastCompound(single)) || WHOLE_CARD.test(lastCompound(single)))) return { body, rule: "" };
  const declared = declarations(body);
  const has = (name: RegExp, value: RegExp) => declared.some((declaration) => name.test(declaration.name) && value.test(declaration.value));
  const framed = has(/^border(?:-left|-inline-start)?$/, /^(?!0|none)[^]*[1-9]/i);
  const coloured = has(/^background(?:-color)?$/, /^(?!none|transparent|inherit|unset|initial)[^]/i);
  if ((!framed && !coloured) || has(/^display$/, /^(?:inline|flex|grid|none)/i) || has(/^position$/, /^(?:absolute|fixed)/i) || has(/^(?:max-)?height$/, /^[\d.]+px/i) || has(/^border-radius$/, /^(?:50%|\d{3,})/)) return { body, rule: "" };
  let widened = false;
  const spaced = body.replace(/(^|;)((?:\s|\uE000\d+\uE000)*)(padding|margin(?:-top|-bottom)?)(\s*:\s*)([^;]+)/gi, (match, start: string, space: string, property: string, colon: string, value: string) => {
    const amounts = lengths(value);
    if (!amounts) return match;
    const padding = property.toLowerCase() === "padding";
    // `2px 8px` belongs to a word, not to a box.
    if (padding && (amounts[0].amount < 4 || (amounts[0].amount < 8 && (amounts[1] ?? amounts[0]).amount > amounts[0].amount * 2))) return match;
    widened ||= padding;
    const wide = amounts.map(({ amount, unit }, index) => `${amount >= (padding ? 4 : 1) && (padding || index % 2 === 0) ? Math.max(amount, BOX_SPACE) : amount}${unit}`).join(" ");
    return `${start}${space}${property}${colon}${wide}${splitImportant(value).important && " !important"}`;
  });
  const sized = widened && has(/^width$/, /[^]/) && !/box-sizing/i.test(body) ? `${spaced.trimEnd().replace(/;$/, "")};box-sizing:border-box` : spaced;
  if (/[:\uE000]/.test(selector)) return { body: sized, rule: "" };
  const padded = framed && !has(/^padding/, /[^]/) ? `:where(${selector}):where(div,section,article,aside,p,blockquote){box-sizing:border-box;padding:12px}` : "";
  // The text colour that comes with a box is no emphasis: a question in it steps back as well.
  const color = coloured ? declared.filter(({ name }) => name === "color").at(-1) : undefined;
  const ink = color && splitImportant(color.value);
  const asked = ink?.text ? `${selectors.map((single) => `${single}:is([${ASKED_ATTRIBUTE}],[${ASKED_ATTRIBUTE}] *)`).join(",")}{color:${quieter(ink.text)}${ink.important}}` : "";
  return { body: sized, rule: padded + asked };
}

export interface CoreCardCss {
  css: string;
  /** The author's own size of the running text, which inline sizes compare with. */
  base: number;
}

/** A note type's stylesheet in CoRe's typography. */
export function coreCardCss(css: string, given = 0): CoreCardCss {
  let base = 0;
  const output = outsideStrings(css, (masked, { plain, restore }) => {
    const parts = masked.split(/([{}])/);
    const within = (index: number) => { const start = parts[index].lastIndexOf(";") + 1; return { declarations: parts[index].slice(0, start), selector: plain(parts[index].slice(start)).trim() }; };
    const whole = (selector: string) => selector.split(",").some((single) => WHOLE_CARD.test(lastCompound(single)));
    let root = FRAME_SIZE;
    let depth = 0;
    parts.forEach((part, index) => {
      if (part === "{") depth += 1;
      else if (part === "}") depth -= 1;
      if (depth || parts[index + 1] !== "{" || !parts[index + 2]) return;
      const { selector } = within(index);
      const size = declaredSize(plain(parts[index + 2]));
      if (!size) return;
      const page = selector.split(",").some((single) => /^(?:html|:root)$/i.test(single.trim()));
      const px = pixels(size, root) ?? Number.parseFloat(size) * (size.endsWith("%") ? .01 : 1) * (page ? 16 : root);
      if (page) root = px;
      // `.ipad .card` and the like stand for no page of CoRe.
      else if (px >= 6 && selector.split(",").some((single) => /^(?:body|(?:body)?\.card)$/i.test(single.trim()))) base = px;
    });
    base = given || base || root;
    const selectors: string[] = [];
    let output = "";
    let extra = "";
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      if (part === "{") { selectors.push(within(index - 1).selector); output += part; continue; }
      if (part === "}") {
        selectors.pop();
        output += part + extra;
        extra = "";
        continue;
      }
      const selector = selectors.at(-1) ?? "";
      const opens = parts[index + 1] === "{";
      const end = opens ? part.lastIndexOf(";") + 1 : part.length;
      let body = part.slice(0, end);
      if (body && selector && !/^@(?:font-face|(?:-\w+-)?keyframes|page|property)/i.test(selectors.find((open) => open.startsWith("@")) ?? "")) {
        const card = whole(selector);
        const page = /^(?:html|:root)$/i.test(selector);
        const kind = { learning: false, word: selector.split(",").some((single) => HEADING_OR_WORD.test(lastCompound(single))) };
        const size = (value: string) => card ? Number.parseFloat(value) === 0 ? value : `${TEXT}px${splitImportant(value).important}` : sizeValue(value, base, root, kind);
        const line = (value: string) => card ? `1.5${splitImportant(value).important}` : lineValue(value);
        const fonts = (value: string) => { const { text, important } = splitImportant(restore(value)); return coreFonts(text) + important; };
        if (/font|line-height/i.test(body)) {
          body = body.replace(/(^|;)((?:\s|\uE000\d+\uE000)*)(?:((?:--[\w-]*)?font-size|(?:--[\w-]*)?font-family|line-height|font)(\s*:\s*))([^;]+)/gi, (match, start: string, space: string, property: string, colon: string, value: string) => {
            const name = property.toLowerCase();
            // Lengths in rem count on it, and the text takes its size from `body`.
            if (page && name !== "font-family" && !name.startsWith("--")) return match;
            const changed = name.endsWith("font-size") ? name.startsWith("--") ? sizeValue(value, base, root, kind) : size(value)
              : name.endsWith("font-family") ? fonts(value) : name === "line-height" ? line(value)
                : fontShorthand(value, { size, line, fonts });
            return changed === value ? match : `${start}${space}${property}${colon}${changed}`;
          });
        }
        if (/padding|border|background/i.test(body) && !selector.startsWith("@")) {
          const box = boxSpace(selector, body);
          body = box.body;
          // Inside `@media` it stays there: it follows the rule that asks for it.
          extra = box.rule;
        }
      }
      output += body + part.slice(end);
    }
    return output;
  });
  return { css: output, base: base || FRAME_SIZE };
}

const TAG_WITH_STYLE = /<[a-z][\w-]*(?=\s)(?:"[^"]*"|[^<>"])*>/gi;

/** Inline sizes, line heights and everyday fonts; sizes that a field sets belong to text to learn, never to a label. */
export function coreInlineStyles(html: string, base: number, fields: readonly { html: string }[]): string {
  if (!/\sstyle="[^"]*(?:font|line-height)|<font\b/i.test(html)) return html;
  const learning = new Set(fields.flatMap(({ html: field }) => /font-size/i.test(field) ? [...field.matchAll(/font-size\s*:\s*([\d.]+(?:px|pt|rem)|[a-z-]+)/gi)].map((match) => match[1].toLowerCase()) : []));
  return html.replace(TAG_WITH_STYLE, (tag) => tag.replace(/(\sstyle=")([^"]*)"/i, (match, start: string, style: string) => {
    if (!/font|line-height/i.test(style)) return match;
    const changed = style.replace(/(^|;)(\s*)(font-size|font-family|line-height)(\s*:\s*)((?:&(?:quot|#39|amp);|[^;])+)/gi, (_declaration, separator: string, space: string, property: string, colon: string, value: string) => {
      const name = property.toLowerCase();
      return `${separator}${space}${property}${colon}${name === "font-size" ? sizeValue(value, base, FRAME_SIZE, { learning: learning.has(value.trim().toLowerCase()), word: true }) : name === "line-height" ? lineValue(value) : coreFonts(value, true)}`;
    });
    return `${start}${changed}"`;
  }).replace(/^(<font\b[^>]*?)\sface="([^"]*)"/i, (match, start: string, face: string) => coreFonts(face, true) === face ? match : start));
}

/** Holds a space, so that what is read aloud does not run together. */
const GAP = '<span class="core-gap"> </span>';
/** Takes the place of a field value while the texts of a template are looked at. */
export const FIELD_MARK = "\uE003";
const BLOCK = "address|article|aside|blockquote|center|dd|details|div|dl|dt|fieldset|figure|footer|h[1-6]|header|hr|li|main|ol|p|pre|section|summary|table|tbody|td|tfoot|th|thead|tr|ul";
export const withClass = (attributes: string, name: string) => /\sclass="/i.test(attributes) ? attributes.replace(/(\sclass="[^"]*)"/i, `$1 ${name}"`) : ` class="${name}"${attributes}`;
const LINE_START = new RegExp(`(?:^|<br\\b[^<>]*>|<\\/?(?:${BLOCK.replace("|li", "").replace("|summary", "").replace("|td", "").replace("|th|", "|")})\\b[^<>]*>|<span class="core-gap"> <\\/span>)(?:\\s|&nbsp;)*$`, "i");
const LINE_END = new RegExp(`^(?:\\s|&nbsp;)*(?:$|<br\\b|<\\/?(?:${BLOCK})\\b)`, "i");
/** The start of the texts or of an element with a look of its own; behind a plain `<div>` text may stand right above. */
const FIRST_IN_BOX = /^(?:\s|&nbsp;)*$|<(?!br\b|hr\b|span\b|\/)[a-z][^<>]*\s(?:class|style|id)=[^<>]*>(?:\s|&nbsp;)*$/i;
/** Words that name where a card belongs. Without one a line may be part of the question. */
const TOPIC = /(?:^|[\s,:])(?:kapitel|thema|themengebiet|testat|fach|fachgebiet|kurs|modul|semester|vorlesung|seminar|lektion|einheit|woche|chapter|topic|subject|course|module|lecture|lesson|unit|week)(?=$|[\s,:.\d])/i;

/**
 * The texts a template puts around its fields, split at the field values: several breaks become one even gap, a fixed
 * heading gets a line of its own, topic lines and sources step back. Breaks inside a field are its content and stay.
 * `core` is the CoRe design; in the author's own layout only what has no look of its own is touched. In doubt a text stays.
 */
export function arrangeTemplateTexts(html: string, values: ReadonlyArray<{ html: string; role?: string }>, core: boolean): string {
  let texts = html
    .replace(/(?:<br\b[^<>]*>(?:\s|&nbsp;)*){2,}/gi, GAP)
    .replace(/(<\/div>\s*)<br\b[^<>]*>/gi, `$1${GAP}`);
  texts = texts.replace(/<(h[1-6]|b|strong)\b([^<>]*)>((?:<u>)?)([^<>\uE000-\uF8FF]{2,41})((?:<\/u>)?)<\/\1>((?:\s|&nbsp;)*<br\b[^<>]*>)?/gi, (match, tag: string, attributes: string, open: string, text: string, close: string, line: string | undefined, offset: number) => {
    const words = text.replace(/&nbsp;/g, " ").trim();
    if (words.length < 3 || words.length > 40 || /[?!…]$/.test(words) || !/\p{L}{2}/u.test(words) || (!core && /\s(?:class|style|id)=/i.test(attributes))) return match;
    const block = /^h/i.test(tag);
    const before = texts.slice(Math.max(0, offset - 240), offset);
    if (!block && (!LINE_START.test(before) || !(line || words.endsWith(":") || LINE_END.test(texts.slice(offset + match.length, offset + match.length + 80))))) return match;
    return `<${tag}${withClass(attributes, FIRST_IN_BOX.test(before) ? "core-heading core-first" : "core-heading")}>${open}${text}${close}</${tag}>${line ? line.replace(/<br\b[^<>]*>/i, '<br class="core-joined" />') : ""}`;
  });
  if (core) texts = texts.replace(/<(div|p)\b([^<>]*)>([^<>\uE000-\uF8FF]{3,60})<\/\1>/gi, (match, tag: string, attributes: string, text: string) =>
    TOPIC.test(text) && !/[?!…:]\s*$/.test(text) ? `<${tag}${withClass(attributes, "core-topic")}>${text}</${tag}>` : match);
  const parts = texts.split(FIELD_MARK);
  if (parts.length !== values.length + 1) return parts.map((part, index) => part + (values[index]?.html ?? "")).join("");
  let output = parts[0];
  values.forEach(({ html: value, role }, index) => {
    const next = parts[index + 1];
    const name = role === "source" ? "core-source" : role === "extra" && core ? "core-extra" : "";
    if (!name || value.includes("<details") || !value.trim()) { output += value + next; return; }
    // „Nachlesen: {{Quelle}}“ is the source as a whole.
    const line = /<(div|p|small)\b([^<>]*)>([^<>\uE000-\uF8FF]{0,24})$/i.exec(output.slice(-400));
    if (line && next.trimStart().toLowerCase().startsWith(`</${line[1].toLowerCase()}>`)) {
      const styled = !core && /\s(?:class|style|id)=/i.test(line[2]);
      output = styled ? output : `${output.slice(0, output.length - line[0].length)}<${line[1]}${withClass(line[2], name)}>${line[3]}`;
      output += value + next;
    } else output += `<span class="${name}">${value}</span>${next}`;
  });
  return output;
}

/** The template's own runs of breaks after its scripts ran. Where a field has such a run too, or one could grow from its end, all stay. */
export function arrangeScriptedGaps(html: string, template: { front: string; back: string }, fields: readonly { html: string }[]): string {
  if (fields.some(({ html: field }) => /^\s*<br\b|<br\b[^<>]*>\s*$|<\/div>\s*$/i.test(field))) return html;
  const own = (template.front + template.back).replace(/<!--[\s\S]*?-->|\{\{[^{}]*\}\}/g, "");
  let output = html;
  for (const [run, gap] of [[/(?:<br\b[^<>]*>(?:\s|&nbsp;)*){2,}/gi, GAP], [/(<\/div>\s*)<br\b[^<>]*>/gi, `$1${GAP}`]] as const) {
    if (own.search(run) >= 0 && !fields.some(({ html: field }) => field.search(run) >= 0)) output = output.replace(run, gap);
  }
  return output;
}

const FIGURE = new RegExp(`(^|<br\\b[^<>]*>|<\\/?(?:${BLOCK})\\b[^<>]*>)(\\s*)(<img\\b(?:"[^"]*"|[^<>"])*>)(?=\\s*(?:$|<br\\b|<\\/?(?:${BLOCK})\\b))`, "gi");
/** Marks pictures that have a line to themselves: they stand off the text, while a small sign inside a line does not move. */
export const markFigures = (html: string) => !html.includes("<img") ? html : html.replace(FIGURE, (match, before: string, space: string, image: string) =>
  /core-occlusion|image-occlusion/.test(before) || /\sclass="[^"]*(?:mask-|latex|core-template-image)/.test(image) ? match : `${before}${space}<img${withClass(image.slice(4), "core-figure")}`);

/** Stands after the question that an answer repeats, until its elements are marked. */
export const ASKED_MARK = "\uE006\uE007\uE006";
const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;

/**
 * Marks what stands before `ASKED_MARK`: whole elements at every level that is still open there, and text beside them. No
 * element is put around the question, because a template's CSS may count on its place.
 */
export function markAsked(html: string): string {
  const end = html.indexOf(ASKED_MARK);
  if (end < 0) return html;
  const asked = html.slice(0, end);
  const rest = html.slice(end + ASKED_MARK.length).replaceAll(ASKED_MARK, "");
  type Level = { tag: string; at: number; children: number[]; texts: Array<[number, number]> };
  const levels: Level[] = [{ tag: "", at: -1, children: [], texts: [] }];
  let cursor = 0;
  const text = (until: number) => { if (asked.slice(cursor, until).trim()) levels.at(-1)!.texts.push([cursor, until]); };
  for (const match of asked.matchAll(/<(\/?)([a-z][\w-]*)(?:"[^"]*"|[^<>"])*>/gi)) {
    const [whole, closing, name] = match;
    text(match.index);
    cursor = match.index + whole.length;
    const tag = name.toLowerCase();
    if (closing) {
      const open = levels.map((level) => level.tag).lastIndexOf(tag);
      if (open < 1) continue;
      const [closed] = levels.splice(open);
      levels.at(-1)!.children.push(closed.at);
    } else if (!VOID.test(tag) && !whole.endsWith("/>")) levels.push({ tag, at: match.index, children: [], texts: [] });
  }
  text(asked.length);
  const edits = levels.flatMap((level) => [
    ...level.children.map((at) => ({ at: at + /^<[a-z][\w-]*/i.exec(asked.slice(at, at + 80))![0].length, insert: ` ${ASKED_ATTRIBUTE}=""` })),
    ...level.texts.flatMap(([from, to]) => [{ at: from, insert: `<span ${ASKED_ATTRIBUTE}="">` }, { at: to, insert: "</span>" }]),
  ]).sort((a, b) => a.at - b.at);
  let output = "";
  let at = 0;
  for (const edit of edits) { output += asked.slice(at, edit.at) + edit.insert; at = edit.at; }
  return output + asked.slice(at) + rest;
}

/** Below the author's CSS, and without weight, so that any rule of theirs wins. */
export const ORIGINAL_LAYOUT_TYPOGRAPHY = `body{font-family:${CORE_FONT};font-size:${TEXT}px;line-height:1.5}:where(button,input,select,textarea){font-family:inherit}`
  + `:where(h1,h2,h3,h4,h5,h6){margin:20px 0 4px;line-height:1.35}:where(h1){font-size:1.4em}:where(h2){font-size:1.2em}:where(h3,h4){font-size:1em}:where(h5,h6,small){font-size:max(${LABEL}px,.85em)}`
  + `:where(hr){height:1px;margin:20px 0;border:0;background:#737373}:where(hr#answer:not([class],[style])){height:2px;background:color-mix(in srgb,currentColor 40%,transparent)}`
  + `:where(.core-heading){display:block;margin:20px 0 4px}:where(.core-first){margin-top:0}`
  + `:where(.core-source){font-size:${LABEL}px}:where(span.core-source){color:color-mix(in srgb,currentColor 78%,transparent)}:where([${ASKED_ATTRIBUTE}]){color:${quieter("currentColor")}}`
  + `.core-gap{display:block;margin:20px 0}.core-joined{display:none}:where(.core-figure){margin-block:12px 8px}`;

export const CORE_LAYOUT_TYPOGRAPHY = `
  :where(h1,h2,h3,h4,h5,h6){margin:1.25rem 0 .25rem;font-size:1.25rem;font-weight:700;line-height:1.35}
  :where(h1,h2){font-size:1.375rem}
  .core-heading{display:block;margin:1.25rem 0 .125rem;font-size:1.0625rem;font-weight:700;line-height:1.5}
  .core-first{margin-top:0}
  .core-occlusion{margin-bottom:.75rem}
  hr:where(:not(.core-card-answer-separator)){height:1px;margin:1.25rem 0;border:0;background:var(--core-border-interactive)}
  .core-topic{margin-bottom:.125rem;color:var(--core-text-muted);font-size:.875rem;font-weight:500}
  .core-extra,.core-note-supplement{font-size:1.0625rem}
  .core-source,.core-note-supplement.core-source{color:var(--core-text-muted);font-size:.875rem}
  span.core-source :is(div,p){margin:0}
  .core-gap{display:block;margin:1.25rem 0}
  .core-joined{display:none}
  .core-figure{margin-block:.75rem .5rem}
  body>.core-figure:first-child{margin-top:0}
  .core-asked,:root[${ASKED_ATTRIBUTE}] body{color:${quieter("var(--core-text)")}}
`;
