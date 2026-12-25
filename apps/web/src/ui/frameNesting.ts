/** Boxes inside each other whose size a browser works out anew for each level, so that every level doubles the time for all that is inside. */
const NESTED_BOXES = 8;
const NESTED_BOXES_OF_MANY = 4;
const MANY_ELEMENTS = 1000;
/** Elements inside each other of any kind; Chromium's renderer dies of a few hundred. */
const NESTED_ELEMENTS = 100;

/** A value that another element, a variable or a function decides counts too. */
const isNestedBox = ({ display, flexDirection, flexFlow, columns, columnCount, columnWidth }: CSSStyleDeclaration) =>
  /grid|inherit|\(/.test(display) || /column|inherit|\(/.test(flexDirection + flexFlow) || /inherit|\(|\d/.test(columns + columnCount + columnWidth);

const STRUCTURE = "is|where|has|root|empty|lang|dir|first-child|last-child|only-child|first-of-type|last-of-type|only-of-type|nth-[\\w-]+";
const PASSING = new RegExp(`:not\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\)|(?<!:):(?!(?:${STRUCTURE})(?![\\w-]))[\\w-]+(?:\\([^()]*\\))?|\\[[^\\]]*\\bopen\\b[^\\]]*\\]|&`, "gi");

/** What holds only at times, such as `:checked`, depends on an outer rule or excludes something counts as held. */
function widest(selector: string) {
  const wide = selector.replace(PASSING, ":is(*)");
  return /:not\(/i.test(wide) ? "*" : wide;
}

/** `outer` is the selector of the rule around: declarations that follow a nested rule have none of their own. */
function selectorsOfNestedBoxes(rules: CSSRuleList, outer = "*"): string[] {
  return Array.from(rules).flatMap((rule) => {
    const { style, selectorText, cssRules } = rule as CSSStyleRule;
    const selector = selectorText ? widest(selectorText) : outer;
    return [...(style && isNestedBox(style) ? [selector] : []), ...(cssRules ? selectorsOfNestedBoxes(cssRules, selector) : [])];
  });
}

/** Without what a browser may not know, such as `::-webkit-scrollbar`, which holds no elements. */
function selected(page: Document, selector: string) {
  try { return page.querySelectorAll(selector); } catch { return page.querySelectorAll(selector.includes("::") ? ":not(*)" : "*"); }
}

/** The card with its nesting cut to what every browser lays out at once. No layout happens here: it could not be stopped. */
export function limitNesting(srcdoc: string): string {
  // Counting tags would not do: the parser alone knows which end tag closes what.
  const page = new DOMParser().parseFromString(srcdoc, "text/html");
  const elements = Array.from(page.body.querySelectorAll<HTMLElement>("*"));
  const depths = new Map<Element, number>([[page.body, 0]]);
  let deepest = 0;
  for (const element of elements) {
    const depth = depths.get(element.parentElement!)! + 1;
    depths.set(element, depth);
    deepest = Math.max(deepest, depth);
  }
  const allowed = elements.length > MANY_ELEMENTS ? NESTED_BOXES_OF_MANY : NESTED_BOXES;
  if (deepest <= allowed) return srcdoc;
  const boxes = new Set<Element>();
  for (const style of page.querySelectorAll("style")) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style.textContent ?? "");
    for (const selector of new Set(selectorsOfNestedBoxes(sheet.cssRules))) for (const element of selected(page, selector)) boxes.add(element);
  }
  for (const element of page.querySelectorAll<HTMLElement>("[style]")) if (isNestedBox(element.style)) boxes.add(element);
  const nested = new Map<Element, number>();
  let changed = false;
  for (const element of elements) {
    const depth = depths.get(element)!;
    if (depth > NESTED_ELEMENTS) continue;
    const above = nested.get(element.parentElement!) ?? 0;
    const box = boxes.has(element);
    nested.set(element, above + Number(box));
    if (box && above >= allowed) element.style.cssText += ";display:block!important;columns:auto!important";
    else if (depth < NESTED_ELEMENTS || !element.firstElementChild) continue;
    changed = true;
    if (depth < NESTED_ELEMENTS) continue;
    // All at once: level by level, each would move everything below it again.
    const leaves: Node[] = [];
    const nodes = page.createTreeWalker(element);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) if (!node.firstChild) leaves.push(node);
    element.replaceChildren(...leaves);
  }
  return changed ? `<!doctype html>${page.documentElement.outerHTML}` : srcdoc;
}
