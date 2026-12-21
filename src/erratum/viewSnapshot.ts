import type { ErratumBox } from "./boxHistory.ts";

type Point = { x: number; y: number };
export type ViewRect = { x: number; y: number; width: number; height: number };

/** A visible element of the view; geometry in CSS pixels of the app's viewport, also for elements inside card frames. */
export interface ViewNode {
  tag: string;
  /** Empty where neither the element nor its tag carries a role. */
  role: string;
  name: string;
  text: string;
  classes: string[];
  data: Record<string, string>;
  states: string[];
  rect: ViewRect;
  /** Typed value of a form field; null for a password field, whose value is never read; absent on other elements. */
  value?: string | null;
  children: ViewNode[];
}

// Type aliases, not interfaces: only they fit the index signature of the generated `Json` type.
export type ShownCard = { noteId: string; cardId: string; promptKey: string; contentRevision: number; studyRevision: number };
type Labelled = { role: string; name: string };
export type ErratumAnchor = {
  heading: string | null;
  region: Labelled | null;
  role: string;
  name: string;
  data: Record<string, string>;
  card: ShownCard | null;
};
export type ViewLocation = { heading: string | null; overlays: Labelled[] };

const SKIPPED_TAGS = new Set(["script", "style", "template", "noscript", "link", "meta"]);
const INLINE_TAGS = new Set(["b", "i", "em", "strong", "small", "sub", "sup", "mark", "code", "br", "span", "abbr", "u", "s", "kbd", "q", "cite", "time", "wbr"]);
const TAG_ROLES: Record<string, string> = {
  button: "button", nav: "navigation", main: "main", aside: "complementary", dialog: "dialog", form: "form",
  ul: "list", ol: "list", li: "listitem", table: "table", tr: "row", td: "cell", th: "columnheader",
  img: "img", svg: "img", textarea: "textbox", progress: "progressbar",
  h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
};
const INPUT_ROLES: Record<string, string> = {
  checkbox: "checkbox", radio: "radio", range: "slider", button: "button", submit: "button", reset: "button", search: "searchbox", number: "spinbutton",
};
const VALUELESS_INPUTS = new Set(["checkbox", "radio", "range", "button", "submit", "reset", "file", "image", "hidden", "color"]);
const REGION_ROLES = new Set(["main", "navigation", "complementary", "dialog", "alertdialog", "region", "form", "search", "menu", "listbox", "tabpanel"]);
const OVERLAY_ROLES = new Set(["dialog", "alertdialog", "menu", "listbox"]);

const collapse = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
const intersects = (a: ViewRect, b: ViewRect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
function overlap(a: ViewRect, b: ViewRect): ViewRect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - x), height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - y) };
}

function roleOf(element: Element): string {
  const explicit = element.getAttribute("role")?.trim().split(/\s+/)[0];
  if (explicit) return explicit;
  const tag = element.localName;
  if (tag === "input") return INPUT_ROLES[(element as HTMLInputElement).type] ?? "textbox";
  if (tag === "a") return element.hasAttribute("href") ? "link" : "";
  if (tag === "section") return element.hasAttribute("aria-label") || element.hasAttribute("aria-labelledby") ? "region" : "";
  return TAG_ROLES[tag] ?? "";
}

const shown = (element: Element) => typeof element.checkVisibility !== "function" || element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
// A label may wrap its field; React keeps a textarea's typed text as the element's text, which must never become its name.
const labelText = (element: Element): string => [...element.childNodes]
  .map((node) => node.nodeType === 3 ? node.textContent : node.nodeType === 1 && (node as Element).localName !== "textarea" ? labelText(node as Element) : "").join(" ");

function nameOf(element: Element): string {
  const label = collapse(element.getAttribute("aria-label"));
  if (label) return label;
  const ids = element.getAttribute("aria-labelledby");
  if (ids) return collapse(ids.split(/\s+/).map((id) => { const target = element.ownerDocument.getElementById(id); return target ? labelText(target) : ""; }).join(" "));
  const labels = (element as Partial<HTMLInputElement>).labels;
  if (labels?.length) return collapse([...labels].map(labelText).join(" "));
  return collapse(element.getAttribute("placeholder") ?? element.getAttribute("alt") ?? element.getAttribute("title"));
}

function statesOf(element: Element, role: string): string[] {
  const states: string[] = [];
  const attribute = (name: string) => element.getAttribute(name);
  // `:disabled` also covers controls inside a disabled fieldset, which their own `disabled` property does not.
  if (element.matches(":disabled") || attribute("aria-disabled") === "true") states.push("disabled");
  const checkable = element.localName === "input" && ["checkbox", "radio"].includes((element as HTMLInputElement).type);
  const checked = checkable ? (element as HTMLInputElement).checked || attribute("aria-checked") : attribute("aria-checked");
  if (checked === true || checked === "true") states.push("checked");
  if (checked === "mixed") states.push("mixed");
  if (attribute("aria-selected") === "true") states.push("selected");
  if (attribute("aria-pressed") === "true") states.push("pressed");
  if (attribute("aria-expanded")) states.push(attribute("aria-expanded") === "true" ? "expanded" : "collapsed");
  const current = attribute("aria-current");
  if (current && current !== "false") states.push("current");
  if (attribute("aria-invalid") === "true") states.push("invalid");
  if (role === "heading") states.push(`level=${attribute("aria-level") ?? element.localName.slice(1)}`);
  return states;
}

function valueOf(element: Element): string | null | undefined {
  if (element.localName === "textarea") return (element as HTMLTextAreaElement).value;
  if (element.localName !== "input") return undefined;
  const input = element as HTMLInputElement;
  if (input.type === "password") return null;
  return VALUELESS_INPUTS.has(input.type) ? undefined : input.value;
}

// Inline markup inside running text belongs to that text and would otherwise split it into fragments.
const holdsInlineOnly = (element: Element) => [...element.children].every((child) => INLINE_TAGS.has(child.localName) && !child.hasAttribute("role"));
// Adjacent spans often stand side by side as separate labels; a space keeps their words apart.
const inlineText = (element: Element): string => [...element.childNodes]
  .map((node) => node.nodeType === 3 ? node.textContent : node.nodeType === 1 && (node as Element).localName !== "textarea" && shown(node as Element) ? ` ${inlineText(node as Element)} ` : "").join("");

function ownText(element: Element, runningText: boolean): string {
  if (element.localName === "textarea") return "";
  if (runningText) return collapse(inlineText(element));
  return collapse([...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join(" "));
}

interface Reading { offset: Point; viewport: ViewRect }

function readChildren(parent: Element, clip: ViewRect, reading: Reading): ViewNode[] {
  return [...parent.children].flatMap((child) => readElement(child, clip, reading));
}

function readElement(element: Element, clip: ViewRect, reading: Reading): ViewNode[] {
  const tag = element.localName;
  if (SKIPPED_TAGS.has(tag) || (tag === "svg" && element.getAttribute("aria-hidden") === "true")) return [];
  const box = element.getBoundingClientRect();
  const rect = { x: box.x + reading.offset.x, y: box.y + reading.offset.y, width: box.width, height: box.height };
  const sized = rect.width > 0 && rect.height > 0;
  if (sized && !intersects(rect, clip)) return [];
  const style = element.ownerDocument.defaultView!.getComputedStyle(element);
  // A closed `<details>` keeps the size of its hidden content, so only the browser's own visibility test is reliable.
  if (sized ? !shown(element) : style.display === "none") return [];
  const outer = style.position === "fixed" ? reading.viewport : clip;
  const inner = style.overflowX !== "visible" || style.overflowY !== "visible" ? overlap(outer, rect) : outer;
  const runningText = holdsInlineOnly(element);
  const text = ownText(element, runningText);
  let children: ViewNode[] = [];
  if (tag === "iframe") {
    // Card frames share the app's origin; their own coordinates start at the frame's content box.
    const body = (element as HTMLIFrameElement).contentDocument?.body;
    const frame = { x: rect.x + element.clientLeft, y: rect.y + element.clientTop };
    if (body) children = readChildren(body, overlap(clip, rect), { ...reading, offset: frame, viewport: overlap(clip, rect) });
  } else if (tag !== "svg" && !runningText) {
    children = readChildren(element, inner, reading);
  }
  if (!sized) return children;
  const role = roleOf(element);
  const data = Object.fromEntries([...element.attributes].filter((attribute) => attribute.name.startsWith("data-")).map((attribute) => [attribute.name, attribute.value]));
  const value = valueOf(element);
  return [{
    tag, role, name: nameOf(element), text, classes: [...element.classList], data, states: statesOf(element, role),
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    ...(value === undefined ? {} : { value }),
    children,
  }];
}

/** Reads what the window shows, card frames included; elements outside the viewport or their scroll area are left out. */
export function readView(document: Document): ViewNode[] {
  const window = document.defaultView!;
  const viewport = { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  return readChildren(document.body, viewport, { offset: { x: 0, y: 0 }, viewport });
}

const isPlain = (node: ViewNode) => !node.role && !node.name && !node.classes.length && !Object.keys(node.data).length && !node.states.length
  && node.value === undefined && node.tag !== "iframe";

function cleanNode(node: ViewNode): ViewNode[] {
  const children = node.children.flatMap(cleanNode);
  const cleaned = { ...node, classes: node.classes.filter((token) => token.startsWith("core-")), children };
  if (isPlain(cleaned)) return cleaned.text ? [{ ...cleaned, children: [] }, ...children] : children;
  const [only] = children;
  // A frame keeps its content as children: its document is what the box anchors on.
  if (!cleaned.text && node.tag !== "iframe" && children.length === 1 && isPlain(only) && !only.children.length) return [{ ...cleaned, text: only.text, children: [] }];
  return [cleaned];
}

/** Drops layout wrappers and utility classes; what stays has a role, a name, text, a `core-` class, data or a state. */
export function cleanView(nodes: readonly ViewNode[]): ViewNode[] {
  return nodes.flatMap(cleanNode);
}

function describeValue(value: string | null | undefined): string {
  if (value === undefined) return "";
  if (value === null) return " [password]";
  return value ? ` [value: ${[...value].length} chars]` : " [value: empty]";
}

// About twice the largest measured view (docs/test-portfolio.md); `text` counts characters, `bytes` UTF-8 bytes.
export const OUTLINE_LIMITS = { text: 2000, siblings: 60, lines: 1000, bytes: 64 * 1024 } as const;

function shorten(text: string): string {
  const characters = [...text];
  return characters.length > OUTLINE_LIMITS.text ? `${characters.slice(0, OUTLINE_LIMITS.text).join("")}… [${characters.length} chars]` : text;
}

function outlineLines(nodes: readonly ViewNode[], depth: number): string[] {
  const indent = "  ".repeat(depth);
  const lines = nodes.slice(0, OUTLINE_LIMITS.siblings).flatMap((node) => {
    const data = Object.entries(node.data).map(([key, value]) => `${key}=${value}`).join(" ");
    const line = [
      `${indent}- ${node.role || node.tag}`,
      node.name ? ` ${JSON.stringify(shorten(node.name))}` : "",
      node.classes.length ? ` .${node.classes.join(".")}` : "",
      data ? ` [${data}]` : "",
      node.states.length ? ` (${node.states.join(", ")})` : "",
      describeValue(node.value),
      ` @${node.rect.x},${node.rect.y} ${node.rect.width}×${node.rect.height}`,
      node.text && node.text !== node.name ? `: ${shorten(node.text)}` : "",
    ].join("");
    return [line, ...outlineLines(node.children, depth + 1)];
  });
  const hidden = nodes.length - OUTLINE_LIMITS.siblings;
  return hidden > 0 ? [...lines, `${indent}- … ${hidden} more`] : lines;
}

const encoder = new TextEncoder();

/** One indented line per element; form values appear only as their length. Cut to `OUTLINE_LIMITS`; a closing line counts what was left out. */
export function viewOutline(nodes: readonly ViewNode[]): string {
  const lines = outlineLines(nodes, 0);
  let bytes = 0;
  for (const [index, line] of lines.entries()) {
    bytes += encoder.encode(line).length + 1;
    if (index === OUTLINE_LIMITS.lines || bytes > OUTLINE_LIMITS.bytes) return [...lines.slice(0, index), `- … ${lines.length - index} more lines`].join("\n");
  }
  return lines.join("\n");
}

function* walk(nodes: readonly ViewNode[], ancestors: readonly ViewNode[] = []): Generator<{ node: ViewNode; ancestors: readonly ViewNode[] }> {
  for (const node of nodes) {
    yield { node, ancestors };
    yield* walk(node.children, [...ancestors, node]);
  }
}

const firstHeading = (nodes: readonly ViewNode[]) => {
  for (const { node } of walk(nodes)) if (node.role === "heading" && (node.name || node.text)) return node.name || node.text;
  return null;
};

function screenHeading(nodes: readonly ViewNode[]): string | null {
  for (const { node } of walk(nodes)) if ("data-screen-heading" in node.data) return node.name || node.text;
  return firstHeading(nodes);
}

function cardOf(node: ViewNode): ShownCard | null {
  const data = node.data;
  if (!("data-note-card" in data)) return null;
  return {
    noteId: data["data-note-id"] ?? "",
    cardId: data["data-card-id"] ?? "",
    promptKey: data["data-note-card"],
    contentRevision: Number(data["data-content-revision"] ?? 0),
    studyRevision: Number(data["data-study-revision"] ?? 0),
  };
}

/** The screen's heading and the dialogs, menus and lists open above it. */
export function viewLocation(nodes: readonly ViewNode[]): ViewLocation {
  const overlays = [...walk(nodes)].filter(({ node }) => OVERLAY_ROLES.has(node.role)).map(({ node }) => ({ role: node.role, name: node.name }));
  return { heading: screenHeading(nodes), overlays };
}

export function shownCards(nodes: readonly ViewNode[]): ShownCard[] {
  return [...walk(nodes)].flatMap(({ node }) => cardOf(node) ?? []);
}

const area = (rect: ViewRect) => rect.width * rect.height;
type Entry = { node: ViewNode; ancestors: readonly ViewNode[] };
// A control wrapper often has exactly its field's size; the deeper element is the one meant.
const innermost = (a: Entry, b: Entry) => area(a.node.rect) - area(b.node.rect) || b.ancestors.length - a.ancestors.length;

/**
 * The element the box marks: the one it covers most closely, or for a box inside a larger element the smallest
 * element under its centre. Null where the box lies over nothing that was read.
 */
export function anchorFor(nodes: readonly ViewNode[], box: ErratumBox): ErratumAnchor | null {
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2, width: 1, height: 1 };
  const all = [...walk(nodes)];
  // A box drawn on an open dialog means the dialog, not the screen behind its backdrop.
  const overlay = all.filter(({ node }) => OVERLAY_ROLES.has(node.role) && intersects(node.rect, centre)).at(-1)?.node;
  const entries = overlay ? all.filter(({ node, ancestors }) => node === overlay || ancestors.includes(overlay)) : all;
  const scored = entries.map((entry) => {
    const shared = area(overlap(entry.node.rect, box));
    return { entry, score: shared / (area(entry.node.rect) + area(box) - shared) };
  });
  const bestScore = Math.max(0, ...scored.map(({ score }) => score));
  // Wrappers padded around a field cover a generous box about as well as the field; the smaller element is the one meant.
  let best = scored.filter(({ score }) => score > 0 && score >= bestScore * 0.8)
    .map(({ entry }) => entry).sort(innermost)[0] ?? null;
  if (bestScore < 0.25) {
    const under = entries.filter(({ node }) => intersects(node.rect, centre)).sort(innermost);
    best = under[0] ?? best;
  }
  if (!best) return null;
  const { node, ancestors } = best;
  const inward = [node, ...[...ancestors].reverse()];
  const regions = inward.filter((item) => REGION_ROLES.has(item.role));
  return {
    heading: regions.map((region) => firstHeading([region])).find((heading) => heading !== null) ?? screenHeading(nodes),
    region: regions[0] ? { role: regions[0].role, name: regions[0].name } : null,
    role: node.role || node.tag,
    name: node.name || [...node.text].slice(0, 200).join(""),
    data: node.data,
    card: inward.map(cardOf).find((card) => card !== null) ?? null,
  };
}
