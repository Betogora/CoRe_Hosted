import { cardColorChanges, type CardColorNode } from "#core/cardColors.ts";
import { ASKED_ATTRIBUTE } from "#core/cardTypography.ts";
import { resolveCssColor } from "#core/colorMath.ts";

const NIGHT = ["nightMode", "night_mode"];
const DRAWN = "path,rect,circle,ellipse,line,polygon,polyline,text";
/** Masks belong to the card's question, not to its design. */
const MASKED = ".core-occlusion,#image-occlusion-container";
const HIDDEN = "data-core-hidden";
/** Beyond this a card is a data set, and reading it would hold the app up. */
const MOST_ELEMENTS = 5_000;

/** Text of its own; what stands in its children counts for them. */
function ownText(element: Element): CardColorNode["shows"] {
  if (/^(?:INPUT|TEXTAREA|SELECT)$/.test(element.tagName)) return "text";
  let text = "";
  for (let node = element.firstChild; node; node = node.nextSibling) if (node.nodeType === 3) text += node.nodeValue;
  return /[\p{L}\p{N}[\]?]/u.test(text) ? "text" : /\S/.test(text) ? "sign" : null;
}

const plainColors = new Map<string, string>();
let paint: CanvasRenderingContext2D | null = null;
/** Mixed colours and those of other colour spaces as the screen shows them. */
function plain(color: string) {
  if (/^rgb/.test(color)) return color;
  let result = plainColors.get(color);
  if (result === undefined) {
    paint ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
    if (!paint) return color;
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [red, green, blue, alpha] = paint.getImageData(0, 0, 1, 1).data;
    if (plainColors.size > 500) plainColors.clear();
    plainColors.set(color, result = `rgba(${red}, ${green}, ${blue}, ${(alpha / 255).toFixed(3)})`);
  }
  return result;
}

/** What the page shows behind the frame. */
function groundBehind(frame: Element) {
  for (let element: Element | null = frame; element; element = element.parentElement) {
    const color = getComputedStyle(element).backgroundColor;
    if (/^rgb\(/.test(color)) return resolveCssColor(color) ?? "#ffffff";
  }
  return "#ffffff";
}

/** Rules that show text while it is pointed at or chosen keep doing so for text that is hidden anew. */
function revealingSelectors(rules: CSSRuleList, inks: Set<string | null>): string[] {
  return Array.from(rules).flatMap((rule) => {
    const { selectorText, style, cssRules } = rule as CSSStyleRule;
    const reveals = selectorText && style?.color && /:(?:hover|active|focus|checked|target)/.test(selectorText) && !inks.has(resolveCssColor(style.color));
    return [...(reveals ? [selectorText] : []), ...(cssRules ? revealingSelectors(cssRules, inks) : [])];
  });
}

const fitted = new WeakSet<Document>();

/** Fits the colours as soon as the page is read: `load` waits for its media, and a light card would flash in the dark until then. */
export function fitCardColorsEarly(frame: HTMLIFrameElement, darkens: boolean) {
  let request = 0;
  const look = () => {
    const page = frame.contentDocument;
    // Until the new page stands, the frame holds the one before or an empty one.
    if (page && !fitted.has(page) && page.readyState !== "loading" && page.getElementById("qa")) fitCardColors(frame, darkens);
    else request = requestAnimationFrame(look);
  };
  request = requestAnimationFrame(look);
  return () => cancelAnimationFrame(request);
}

/**
 * Makes the words of an original layout readable, in the loaded frame and before it is measured. All styles are read
 * first and all changes written after, so the browser computes them once, and once more by day in the dark design.
 */
export function fitCardColors(frame: HTMLIFrameElement, darkens: boolean) {
  const page = frame.contentDocument;
  const view = page?.defaultView;
  if (!page?.body || !view || fitted.has(page)) return;
  fitted.add(page);
  if (page.body.getElementsByTagName("*").length > MOST_ELEMENTS) return;
  const elements: HTMLElement[] = [];
  const nodes: CardColorNode[] = [];
  const pictures = new Map<Element, Element[]>();
  /** Whether an image lies beside the element, which its parents' grounds do not tell of. */
  const besidePicture = (element: Element) => {
    const around = element.parentElement!;
    let found = pictures.get(around);
    if (!found) {
      const all = around.querySelectorAll("img,svg,video,canvas");
      pictures.set(around, found = all.length ? [all[0], all[all.length - 1]] : []);
    }
    return found.some((picture) => !element.contains(picture));
  };
  const colorsOf = ({ color, backgroundColor, backgroundImage }: CSSStyleDeclaration) => ({ ink: plain(color), ground: plain(backgroundColor), picture: backgroundImage !== "none" });
  const visit = (element: HTMLElement, parent: number) => {
    const image = /^(?:img|svg)$/i.test(element.tagName);
    const masked = !image && element.matches(MASKED);
    const style = view.getComputedStyle(element);
    const shown = colorsOf(style);
    const index = elements.push(element) - 1;
    const node: CardColorNode = { parent, shown, day: shown, shows: image || masked ? "image" : index ? ownText(element) : null, floats: parent > 0 && /absolute|fixed/.test(style.position) && besidePicture(element), asked: nodes[parent].asked || element.hasAttribute(ASKED_ATTRIBUTE) };
    nodes.push(node);
    if (masked || element.matches("img.latex")) node.strokes = [];
    else if (image && element.tagName !== "IMG" && darkens) {
      node.strokes = Array.from(element.querySelectorAll(DRAWN)).slice(0, 40).flatMap((shape) => {
        const { fill, stroke, color } = view.getComputedStyle(shape);
        return [fill, stroke].filter((paint) => paint !== color && /^rgb/.test(paint));
      });
    }
    // Formulas consist of hundreds of elements in the colour of their text.
    if (image || masked) return;
    if (element.matches(".katex") && !element.querySelector('[style*="color"]')) { node.shows = "text"; return; }
    for (const child of Array.from(element.children)) if (!/^(?:style|script|template|noscript|video|audio|canvas|core-sound)$/i.test(child.tagName)) visit(child as HTMLElement, index);
  };
  const still = page.createElement("style");
  still.textContent = "*,::before,::after{transition:none!important}";
  page.head.append(still);
  const root = page.documentElement;
  elements.push(root);
  const theme = view.getComputedStyle(root);
  // Before the night classes go: reading a style in between would compute the page once more.
  const [surface, raised] = ["--core-surface", "--core-surface-muted"].map((name) => theme.getPropertyValue(name).trim());
  const own = colorsOf(theme);
  nodes.push({ parent: -1, shows: null, shown: own, day: own, floats: false });
  visit(page.body, 0);

  const nightly = [root, page.body].filter((element) => NIGHT.some((name) => element.classList.contains(name)));
  if (nightly.length) {
    const classes = nightly.map((element) => element.className);
    // The browser colours buttons and links by it too.
    const scheme = root.style.cssText;
    root.style.setProperty("color-scheme", "light", "important");
    for (const element of nightly) element.classList.remove(...NIGHT);
    elements.forEach((element, index) => { nodes[index].day = colorsOf(view.getComputedStyle(element)); });
    nightly.forEach((element, index) => { element.className = classes[index]; });
    root.style.cssText = scheme;
  }

  const changes = cardColorChanges(nodes, { darkens, behind: groundBehind(frame), surface, raised });
  const concealed: number[] = [];
  for (const { index, ink, ground, hidden } of changes) {
    const { style } = elements[index];
    if (ground) style.setProperty("background-color", ground, "important");
    if (ink) style.setProperty("color", ink, "important");
    if (!hidden) continue;
    style.removeProperty("color");
    style.setProperty("--core-hidden", hidden);
    elements[index].setAttribute(HIDDEN, "");
    concealed.push(index);
  }
  if (concealed.length) {
    const strong = `[${HIDDEN}]:not(#core-hidden):not(#core-hidden)`;
    const inks = new Set(concealed.map((index) => resolveCssColor(nodes[index].day.ink)));
    const reveals = Array.from(page.styleSheets).flatMap((sheet) => revealingSelectors(sheet.cssRules, inks));
    const sheet = page.createElement("style");
    sheet.textContent = `${strong}{color:var(--core-hidden)!important}${reveals.map((selector) => `:is(${selector})${strong}{color:var(--core-text)!important}`).join("")}`;
    page.head.append(sheet);
  }
  // Computed once without transitions; otherwise the new colours would fade in.
  void view.getComputedStyle(page.body).color;
  still.remove();
}
