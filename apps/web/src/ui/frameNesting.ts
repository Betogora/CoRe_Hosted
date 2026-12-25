/** Elements inside each other from which on a page is looked at more closely; most cards stay far below. */
const DEEP = 10;
/** Boxes inside each other whose size a browser works out anew for each level, so that every level doubles the time. */
const NESTED_BOXES = 8;
/** Elements inside each other of any kind; Chromium's renderer dies of a few hundred. */
const NESTED_ELEMENTS = 100;
const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;

function depthOf(html: string) {
  let [depth, deepest] = [0, 0];
  for (const [, end, name] of html.matchAll(/<(\/?)([a-z][^\s/>]*)/gi)) {
    if (VOID.test(name)) continue;
    depth = Math.max(0, depth + (end ? -1 : 1));
    deepest = Math.max(deepest, depth);
  }
  return deepest;
}

const isNestedBox = ({ display, flexDirection, flexFlow, columns, columnCount, columnWidth }: CSSStyleDeclaration) =>
  /grid|var\(/.test(display) || /column|var\(/.test(flexDirection + flexFlow) || /var\(|\d/.test(columns + columnCount + columnWidth);

/** What holds only at times, such as `:hover`, depends on an outer rule or excludes something counts as held. */
function widest(selector: string) {
  const wide = selector.replace(/:not\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|:(?:hover|active|focus(?:-\w+)?|target|scope)\b|&/gi, ":is(*)");
  return /:not\(/i.test(wide) ? "*" : wide;
}

function selectorsOfNestedBoxes(rules: CSSRuleList): string[] {
  return Array.from(rules).flatMap((rule) => {
    const { style, selectorText, cssRules } = rule as CSSStyleRule;
    const own = style && isNestedBox(style) ? [selectorText ? widest(selectorText) : "*"] : [];
    return cssRules ? [...own, ...selectorsOfNestedBoxes(cssRules)] : own;
  });
}

/** The card with its nesting cut to what every browser lays out at once. No layout happens here: it could not be stopped. */
export function limitNesting(srcdoc: string): string {
  if (depthOf(srcdoc) <= DEEP) return srcdoc;
  const page = new DOMParser().parseFromString(srcdoc, "text/html");
  const boxes = new Set<Element>();
  for (const style of page.querySelectorAll("style")) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style.textContent ?? "");
    for (const selector of selectorsOfNestedBoxes(sheet.cssRules)) try { page.querySelectorAll(selector).forEach((element) => boxes.add(element)); } catch { /* A selector that this browser does not know has no effect either. */ }
  }
  for (const element of page.querySelectorAll<HTMLElement>("[style]")) if (isNestedBox(element.style)) boxes.add(element);
  const nesting = new Map<Element, [elements: number, boxes: number]>();
  let changed = false;
  for (const element of Array.from(page.body.querySelectorAll<HTMLElement>("*"))) {
    const [elements, above] = nesting.get(element.parentElement!) ?? [0, 0];
    const box = boxes.has(element);
    nesting.set(element, [elements + 1, above + Number(box)]);
    if (elements >= NESTED_ELEMENTS) element.replaceWith(...element.childNodes);
    else if (box && above >= NESTED_BOXES) element.style.cssText += ";display:block!important;columns:auto!important";
    else continue;
    changed = true;
  }
  return changed ? `<!doctype html>${page.documentElement.outerHTML}` : srcdoc;
}
