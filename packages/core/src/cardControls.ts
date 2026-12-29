import { TARGET_ATTRIBUTE } from "./cardScriptProtocol.ts";
import { decodeHtmlEntities } from "./htmlEntities.ts";
import { cssRules } from "./originalLayout.ts";

/**
 * What a control of a card's scripts is for: `fold` opens the part below it, `extra` does the same with a picture of its
 * author's, `step` uncovers what comes next, `aside` uncovers all of them beside such a step, and `button` is any other one, which
 * keeps its author's colours because a script may show a result by them. `flow` allows CoRe to set the display type.
 */
const CONTROL_ATTRIBUTE = "data-core-control";
/** The opened part of a `fold` or `extra`; `alone` where its control has gone. */
const FOLD_ATTRIBUTE = "data-core-fold";

interface PageElement {
  name: string;
  tag: string;
  start: number;
  inner: number;
  innerEnd: number;
  end: number;
  parent: PageElement | null;
  children: PageElement[];
}

const TAG = /<(\/?)([a-z][\w-]*)((?:[^<>"]|"[^"]*")*)>/gi;
const VOID = /^(?:area|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const HIDDEN = /\shidden(?=[\s=/>])|\sstyle\s*=\s*"[^"]*\bdisplay\s*:\s*none/i;
const DISPLAYED = /\sstyle\s*=\s*"[^"]*\bdisplay\s*:\s*(?!none)[a-z]/i;
const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag)?.slice(1).find((value) => value !== undefined) ?? "";

/** The elements of a sanitized page, whose attributes stand in double quotes. */
function pageElements(html: string): PageElement[] {
  const elements: PageElement[] = [];
  const open: PageElement[] = [];
  for (const match of html.matchAll(TAG)) {
    const name = match[2].toLowerCase();
    if (match[1]) {
      // A closing tag without its opening one is left out; looking for it stays short.
      let from = open.length - 1;
      while (from >= 0 && open.length - from <= 32 && open[from].name !== name) from -= 1;
      if (from < 0 || open[from].name !== name) continue;
      for (const element of open.splice(from)) { element.innerEnd = match.index; element.end = match.index + (element.name === name ? match[0].length : 0); }
      continue;
    }
    const parent = open.at(-1) ?? null;
    const inner = match.index + match[0].length;
    const element: PageElement = { name, tag: match[0], start: match.index, inner, innerEnd: inner, end: inner, parent, children: [] };
    parent?.children.push(element);
    elements.push(element);
    if (!VOID.test(name) && !match[0].endsWith("/>")) open.push(element);
  }
  for (const element of open) element.innerEnd = element.end = html.length;
  return elements;
}

const isBlank = (html: string) => !html.replace(/&nbsp;/g, " ").trim();
const isButton = ({ name, tag }: PageElement) => name === "button" || name === "a" || (name === "input" && /\stype\s*=\s*["']?(?:button|submit|reset)\b/i.test(tag));
const labelOf = (html: string, control: PageElement) => (control.name === "input" ? attribute(control.tag, "value") : html.slice(control.inner, Math.min(control.innerEnd, control.inner + 2000)).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
/** What stands right below one of the elements in a row, breaks aside. */
function partBelow(html: string, items: PageElement[], index: number): PageElement | null {
  let at = index + 1;
  let from = items[index].end;
  while (items[at]?.name === "br" && isBlank(html.slice(from, items[at].start))) from = items[at++].end;
  const part = items[at];
  return part && /^(?:div|span|p|section|ul|ol|table|blockquote|figure|aside)$/.test(part.name) && isBlank(html.slice(from, part.start)) ? part : null;
}

const classesOf = (tag: string) => attribute(tag, "class").split(/\s+/).filter(Boolean).map((single) => `.${single}`);
/** Its own name with its classes and its id, as selectors write them. */
const namesOf = (name: string, tag: string) => new Set([name, ...classesOf(tag), `#${attribute(tag, "id")}`]);

interface DisplayRules {
  /** Names in rules that take an element away, wherever it stands. */
  hiding: ReadonlySet<string>;
  /** Rules for an element by its own names alone, by the last of them. */
  plain: ReadonlyMap<string, Array<{ names: string[]; none: boolean; weight: number; order: number }>>;
}
function displayRules(css: string): DisplayRules {
  const hiding = new Set<string>();
  const plain = new Map<string, Array<{ names: string[]; none: boolean; weight: number; order: number }>>();
  let order = 0;
  for (const { selector, body, within } of cssRules(css)) {
    const display = /(?:^|[;\s])display\s*:\s*([a-z-]+)/i.exec(body)?.[1].toLowerCase();
    if (!display) continue;
    for (const single of selector.split(",").map((text) => text.trim().replace(/^\.card\s+/, ""))) {
      const last = single.split(/[\s>+~]+/).at(-1) ?? "";
      const names = last.match(/[.#]?[a-z_][\w-]*/gi) ?? [];
      if (display === "none") for (const name of names) hiding.add(name);
      if (within || !names.length || names.join("") !== single) continue;
      const rule = { names, none: display === "none", weight: names.reduce((sum, name) => sum + (name.startsWith("#") ? 100 : name.startsWith(".") ? 10 : 1), 0), order: order += 1 };
      const alike = plain.get(names.at(-1)!);
      if (alike) alike.push(rule); else plain.set(names.at(-1)!, [rule]);
    }
  }
  return { hiding, plain };
}
/** Whether the page's CSS hides an element, and whether it would without another rule or class that shows it. */
function hiddenByRules({ plain }: DisplayRules, names: ReadonlySet<string>) {
  let [hidden, folds, weight, order] = [false, false, 0, 0];
  for (const own of names) for (const rule of plain.get(own) ?? []) {
    if (!rule.names.every((name) => names.has(name))) continue;
    folds ||= rule.none;
    if (rule.weight > weight || (rule.weight === weight && rule.order > order)) [hidden, weight, order] = [rule.none, rule.weight, rule.order];
  }
  return { hidden, folds };
}

interface FoldedParts {
  ids: ReadonlySet<string>;
  /** The hidden part below each control of a template, by `controlKey`; null for a control that also stands above anything else. */
  below: ReadonlyMap<string, PageElement | null>;
}
/** Finds a control of the template on the page: by its id, which outlasts a changed name, otherwise by its name. */
function controlKey(html: string, control: PageElement) {
  const id = attribute(control.tag, "id");
  const label = id ? "" : decodeHtmlEntities(labelOf(html, control)).replace(/(?:\s|&nbsp;)+/g, " ").trim();
  return id ? `${control.name}#${id}` : label && `${control.name} ${label}`;
}
// Templates can hold a hundred kilobytes of script, and every card asks again.
const foldedParts = new WeakMap<object, FoldedParts>();
/** What a template hides at first. Once open, such a part may carry no trace of it. */
function foldedAtFirst(template: { front: string; back: string }, rules: DisplayRules): FoldedParts {
  const known = foldedParts.get(template);
  if (known) return known;
  const isHidden = (name: string, tag: string) => HIDDEN.test(tag.replace(/'/g, '"')) || hiddenByRules(rules, namesOf(name.toLowerCase(), tag)).hidden;
  const ids = new Set([...(template.front + template.back).matchAll(/<([a-z][\w-]*)\b[^<>]*\sid\s*=[^<>]*>/gi)]
    .filter(([tag, name]) => isHidden(name, tag)).map(([tag]) => attribute(tag, "id")).filter(Boolean));
  const below = new Map<string, PageElement | null>();
  const alike = (one: PageElement, other: PageElement) => one.name === other.name && ["id", "class"].every((name) => attribute(one.tag, name) === attribute(other.tag, name));
  for (const side of [template.front, template.back]) {
    const html = side.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "");
    const elements = pageElements(html);
    for (const items of [elements.filter(({ parent }) => !parent), ...elements.map(({ children }) => children)]) items.forEach((control, index) => {
      const key = isButton(control) && controlKey(html, control);
      if (!key) return;
      const part = partBelow(html, items, index);
      const earlier = below.get(key);
      below.set(key, part && isHidden(part.name, part.tag) && (earlier === undefined || (earlier && alike(earlier, part))) ? part : null);
    });
  }
  const found = { ids, below };
  foldedParts.set(template, found);
  return found;
}
/** Whether a part of the page is the template's hidden one, opened: the same but for classes that hide or show it. */
function isOpened(part: PageElement, folded: PageElement | null | undefined, { hiding, plain }: DisplayRules) {
  if (!folded || folded.name !== part.name || attribute(folded.tag, "id") !== attribute(part.tag, "id")) return false;
  const [before, now] = [folded, part].map(({ tag }) => new Set(classesOf(tag)));
  return [...before].every((single) => now.has(single) || hiding.has(single)) && [...now].every((single) => before.has(single) || plain.get(single)?.some(({ none }) => !none));
}

// The whole name has to say it: an option of a quiz may hold such a word, and pointing at one would mislead.
const NEXT_STEP = /^(?:weiter|next|continue|reveal|aufdecken|(?:reveal|show|uncover)\s+next|(?:reveal\s+|show\s+)?next\s+(?:cloze|step|hint|one)|nächste[nrs]?(?:\s+(?:lücke|schritt|hinweis|teil))?(?:\s+(?:auf)?(?:decken|zeigen))?)[^\p{L}]*$/iu;
const ALL_STEPS = /^(?:(?:toggle|reveal|show|hide|uncover)\s+all|alle?s?(?:\s+lücken)?\s+(?:auf|zu|um)?(?:decken|zeigen|schalten|klappen))[^\p{L}]*$/iu;
const isHeader = ({ name, tag }: PageElement) => /^(?:header|nav)$/.test(name) || /(?:^|[\s_-])header(?:$|[\s_-])/i.test(`${attribute(tag, "class")} ${attribute(tag, "id")}`);

/** Whether an element or one around it passes, each asked once: a script's page can nest thousands, and the host cuts them only later. */
function withinAny(passes: (element: PageElement) => boolean) {
  const known = new Map<PageElement | null, boolean>([[null, false]]);
  return (element: PageElement | null) => {
    const asked: PageElement[] = [];
    let at = element;
    while (at && !known.has(at)) {
      asked.push(at);
      if (passes(at)) { known.set(at, true); break; }
      at = at.parent;
    }
    const found = known.get(at)!;
    for (const each of asked) known.set(each, found);
    return found;
  };
}

/** Tells the controls of a scripted page apart, so that `CONTROL_CSS` can show them as CoRe's. A choice has no step: marking one would point at an option. */
export function markCardControls(html: string, css: string, template: { front: string; back: string }, choice: boolean): string {
  if (!html.includes(TARGET_ATTRIBUTE)) return html;
  const elements = pageElements(html);
  const isControl = (element: PageElement) => element.tag.includes(TARGET_ATTRIBUTE) && isButton(element);
  const all = elements.filter(isControl);
  // A link around a button is one control.
  const around = new Set<PageElement>();
  for (const { parent } of all) if (parent && isControl(parent)) around.add(parent);
  const inHeader = withinAny(isHeader);
  const controls = all.filter((control) => !around.has(control) && !inHeader(control.parent) && !/\s(?:href|data-core-link|data-core-veil)=/i.test(control.tag));
  if (!controls.length) return html;

  const blank = (from: number, to: number) => isBlank(html.slice(from, to));
  const siblings = new Map<PageElement | null, PageElement[]>([[null, elements.filter(({ parent }) => !parent)]]);
  const places = new Map<PageElement, number>();
  const row = (parent: PageElement | null) => {
    const items = parent?.children ?? siblings.get(null)!;
    if (items.length && !places.has(items[0])) items.forEach((item, index) => places.set(item, index));
    return items;
  };
  const targets = elements.filter(({ tag }) => tag.includes(TARGET_ATTRIBUTE));
  const holdsControl = (part: PageElement) => {
    let [low, high] = [0, targets.length];
    while (low < high) { const middle = (low + high) >> 1; if (targets[middle].start < part.inner) low = middle + 1; else high = middle; }
    return low < targets.length && targets[low].start < part.innerEnd;
  };
  const rules = displayRules(css);
  const states = new Map<PageElement, { hidden: boolean; folds: boolean }>();
  const state = (element: PageElement) => {
    let found = states.get(element);
    if (!found) {
      const byRules = hiddenByRules(rules, namesOf(element.name, element.tag));
      const displayed = DISPLAYED.test(element.tag);
      states.set(element, found = { hidden: HIDDEN.test(element.tag) || (byRules.hidden && !displayed), folds: byRules.folds || displayed });
    }
    return found;
  };
  const isConcealed = withinAny((element) => state(element).hidden);
  const folded = foldedAtFirst(template, rules);
  const labels = new Map(controls.map((control) => [control, labelOf(html, control)]));
  /** The part of the page a control stands in, past what holds nothing but the control. */
  const surroundings = (control: PageElement) => {
    let at = control;
    while (at.parent?.children.length === 1 && blank(at.parent.inner, at.start) && blank(at.end, at.parent.innerEnd)) at = at.parent;
    return at.parent;
  };
  const inFold = withinAny((element) => state(element).folds || folded.ids.has(attribute(element.tag, "id")));
  /** Controls that are away at the moment, by name: with one in view of the same name they are the two ends of a switch. The closing end is away with the part it closes, the opening one by itself. */
  const away = new Map<string, { alone: boolean; withPart: boolean }>();
  for (const control of controls) {
    if (!isConcealed(control)) continue;
    const name = labels.get(control)!;
    const ends = away.get(name) ?? { alone: false, withPart: false };
    if (isConcealed(surroundings(control))) ends.withPart = true; else ends.alone = true;
    away.set(name, ends);
  }
  /** Unknown where neither end tells. */
  const switchedOn = (control: PageElement) => {
    const { alone, withPart } = away.get(labels.get(control)!)!;
    return alone && inFold(surroundings(control)) ? true : withPart ? false : undefined;
  };

  const kinds = new Map<PageElement, { kind: string; expanded?: boolean; part?: PageElement }>();
  for (const control of controls) {
    const text = labels.get(control)!;
    const part = partBelow(html, row(control.parent), places.get(control)!);
    const toggles = part && (state(part).hidden || state(part).folds || folded.ids.has(attribute(part.tag, "id")) || isOpened(part, folded.below.get(controlKey(html, control)), rules)) && !holdsControl(part);
    const step = !choice && control.name !== "a" && NEXT_STEP.test(text);
    const twin = Boolean(text) && away.has(text) && !isConcealed(control);
    if (step) kinds.set(control, { kind: "step" });
    else if (toggles || twin) {
      const expanded = toggles ? !state(part).hidden : switchedOn(control);
      const drawn = /<(?:img|svg)\b/i.test(html.slice(control.inner, Math.min(control.innerEnd, control.inner + 2000)));
      kinds.set(control, { kind: drawn || !toggles ? "extra" : "fold", expanded, part: toggles && expanded ? part : undefined });
    } else if (control.name !== "a") kinds.set(control, { kind: "button" });
  }
  for (const parent of new Set([...kinds].filter(([, { kind }]) => kind === "step").map(([{ parent }]) => parent))) {
    for (const item of row(parent)) if (kinds.get(item)?.kind === "button" && ALL_STEPS.test(labels.get(item)!)) kinds.get(item)!.kind = "aside";
  }

  const inserts: Array<{ at: number; text: string }> = [];
  const mark = (element: PageElement, text: string) => inserts.push({ at: element.inner - (element.tag.endsWith("/>") ? 2 : 1), text });
  for (const control of controls) {
    const found = kinds.get(control);
    let added = "";
    // Without an address the browser neither focuses a link nor names it a control.
    if (control.name === "a") added += `${/\srole=/i.test(control.tag) ? "" : ' role="button"'}${/\stabindex=/i.test(control.tag) ? "" : ' tabindex="0"'}`;
    if (found && !state(control).hidden) {
      added += ` ${CONTROL_ATTRIBUTE}="${found.kind}${[...namesOf(control.name, control.tag)].some((name) => rules.hiding.has(name)) ? "" : " flow"}"`;
      if (found.expanded !== undefined && !/\saria-expanded=/i.test(control.tag)) added += ` aria-expanded="${found.expanded}"`;
    }
    if (added) mark(control, added);
    if (found?.part) mark(found.part, ` ${FOLD_ATTRIBUTE}="${state(control).hidden ? "alone" : found.kind}"`);
  }
  // A step gets a line of its own below the text it goes on with.
  const placed = new Set<PageElement>();
  for (const control of controls) {
    if (placed.has(control) || state(control).hidden || kinds.get(control)?.kind !== "step") continue;
    const items = row(control.parent);
    const [first] = items;
    let last = control;
    for (let at = places.get(control)! + 1; items[at] && !state(items[at]).hidden && kinds.get(items[at])?.kind === "aside" && blank(last.end, items[at].start); at += 1) last = items[at];
    for (let at = places.get(control)!; items[at] !== last; at += 1) placed.add(items[at + 1]);
    const [from, to] = control.parent ? [control.parent.inner, control.parent.innerEnd] : [0, html.length];
    if (first === control && last === items.at(-1) && blank(from, control.start) && blank(last.end, to)) continue;
    inserts.push({ at: control.start, text: '<div class="core-control-row">' }, { at: last.end, text: "</div>" });
  }

  let output = "";
  let cursor = 0;
  for (const { at, text } of inserts.sort((a, b) => a.at - b.at)) { output += html.slice(cursor, at) + text; cursor = at; }
  return output + html.slice(cursor);
}

const TINT = "color-mix(in srgb,currentColor 6%,transparent)";
const chevron = (place: string) => `content:"";box-sizing:border-box;flex:none;width:8px;height:8px;border:0 solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg);${place}`;
const OPEN_CHEVRON = "transform:translateY(-2px) rotate(45deg)";

/** The look of a fold that an author's own CSS, which follows, may replace. */
export const FOLD_LOOK_CSS = `details,[${FOLD_ATTRIBUTE}=fold],[${FOLD_ATTRIBUTE}=alone]{border:0;background:${TINT};color:inherit}details details{background:none}`;

/** The shape of a fold, the same for `details` and for a control with the part it opens. It stands after an author's CSS. */
export const FOLD_CSS = `
  body details{box-sizing:border-box;margin:16px 0 0!important;padding:0 16px 0 40px!important;border-radius:12px;font-size:17px;line-height:1.5;text-align:start;overflow:hidden}
  body details[open]{padding-bottom:14px!important}
  body details+details{margin-top:8px!important}
  body details:not(:last-child,:has(+details)){margin-bottom:16px!important}
  body details>summary{position:relative;display:block;box-sizing:border-box;min-height:48px;margin:0 -16px 0 -40px!important;padding:12px 16px 12px 40px!important;border:0;font-size:17px;font-weight:600;line-height:24px;text-align:start;list-style:none;cursor:pointer}
  body details>summary::-webkit-details-marker{display:none}
  body details>summary::before{${chevron("position:absolute;inset-inline-start:17px;top:20px;margin:0")}}
  body details[open]>summary::before{${OPEN_CHEVRON}}
  body details:not([open])>summary:dir(rtl)::before{transform:rotate(135deg)}
  body details>summary+:is(p,ul,ol,div,table){margin-top:0}
  body details>:is(p,ul,ol,div,table):last-child{margin-bottom:0}
  body details>summary:hover{background-color:${TINT}}
  body details>summary:focus-visible{outline:2px solid currentColor;outline-offset:-4px;border-radius:12px}
`;

const control = (kind: string) => `body #qa#qa [${CONTROL_ATTRIBUTE}~=${kind}]`;
/** Buttons with a picture of the author's. */
export const DRAWN_CONTROL = `[${CONTROL_ATTRIBUTE}~=extra]`;
const COLOURED = `:is(${["fold", "extra", "step", "aside"].map((kind) => `[${CONTROL_ATTRIBUTE}~=${kind}]`).join(",")})`;

/** Before an author's CSS: what a button without a look of its own gets instead of the browser's. */
export const CONTROL_LOOK_CSS = `:where([${CONTROL_ATTRIBUTE}~=button]){margin:4px 0;padding:8px 16px;border:1px solid color-mix(in srgb,currentColor 24%,transparent);background:transparent;color:inherit;font-weight:600}`;

/** At a fractional pixel ratio WebKit, the only one to know this property, rounds a side of a one pixel wide line away; two device pixels stay. */
const WHOLE_LINES = `@supports (-webkit-nbsp-mode:space){@media (min-resolution:1.01dppx) and (max-resolution:1.99dppx){${control("extra")},${control("aside")}{border-width:1.85px!important}}}`;

/** CoRe's buttons in a card with an author's design: `ActionButton` in the colours of the card. */
export const CONTROL_CSS = `
  body #qa#qa [${CONTROL_ATTRIBUTE}]{box-sizing:border-box;min-width:44px;min-height:44px!important;border-radius:8px!important;font-family:inherit;font-size:16px!important;line-height:24px!important;cursor:pointer}
  body #qa#qa [${CONTROL_ATTRIBUTE}]:focus-visible{outline:2px solid currentColor!important;outline-offset:2px}
  body #qa#qa ${COLOURED}{width:auto!important;padding:9px 14px!important;border:1px solid color-mix(in srgb,currentColor 24%,transparent)!important;background:transparent!important;box-shadow:none!important;color:inherit!important;font-weight:600!important;text-shadow:none;white-space:normal!important}
  ${WHOLE_LINES}
  body #qa#qa ${COLOURED} :is(b,strong,span){color:inherit!important;font-weight:inherit}
  body #qa#qa ${COLOURED}:hover{background:${TINT}!important}
  body #qa#qa ${COLOURED}[${CONTROL_ATTRIBUTE}~=flow]{display:inline-flex!important;align-items:center;justify-content:center;gap:8px;margin:4px 3px!important}
  ${control("extra")} :is(img,svg){flex:none;width:20px!important;height:20px!important;max-width:none!important;margin:0!important;object-fit:contain;vertical-align:middle}
  ${control("extra")}[aria-expanded]::after{${chevron("display:inline-block;margin:0 2px 0 4px")}}
  ${control("extra")}[aria-expanded=true]::after{${OPEN_CHEVRON}}
  ${control("step")}{border-color:transparent!important;background:var(--core-action-soft)!important;color:var(--core-action-primary)!important}
  ${control("step")}:hover{background:color-mix(in srgb,var(--core-action-soft) 88%,var(--core-action-primary))!important}
  ${control("step")}:focus-visible{outline-offset:-4px}
  ${control("fold")}{position:relative;width:100%!important;max-width:none!important;min-height:48px!important;padding:12px 16px 12px 40px!important;border:0!important;border-radius:12px!important;background:${TINT}!important;font-size:17px!important;text-align:start!important;text-decoration:none!important}
  ${control("fold")}[${CONTROL_ATTRIBUTE}~=flow]{display:block!important;margin:16px 0 0!important}
  ${control("fold")}[${CONTROL_ATTRIBUTE}~=flow]:not([aria-expanded=true],:nth-last-child(-n+2)){margin-bottom:16px!important}
  ${control("fold")}::before{${chevron("position:absolute;inset-inline-start:17px;top:20px;margin:0")}}
  ${control("fold")}[aria-expanded=true]{border-end-start-radius:0!important;border-end-end-radius:0!important}
  ${control("fold")}[aria-expanded=true]::before{${OPEN_CHEVRON}}
  ${control("fold")}:not([aria-expanded=true]):dir(rtl)::before{transform:rotate(135deg)}
  ${control("fold")}:focus-visible{outline-offset:-4px}
  ${control("fold")}+br{display:none}
  body #qa#qa [${FOLD_ATTRIBUTE}=fold]{box-sizing:border-box;width:auto;max-width:none;margin:0!important;padding:0 16px 14px 40px!important;border-radius:0 0 12px 12px;font-size:17px;line-height:1.5;text-align:start}
  body #qa#qa [${FOLD_ATTRIBUTE}=fold]:not(:last-child){margin-bottom:16px!important}
  body #qa#qa [${FOLD_ATTRIBUTE}=alone]{box-sizing:border-box;margin:16px 0 0!important;padding:12px 16px 14px!important;border-radius:12px;font-size:17px;line-height:1.5;text-align:start}
  body #qa#qa [${FOLD_ATTRIBUTE}=extra]{margin-block:8px!important}
  body #qa:has([${CONTROL_ATTRIBUTE}~=extra])::after{content:"";display:block;height:12px}
  .core-control-row{margin:4px -3px 0}
`;
