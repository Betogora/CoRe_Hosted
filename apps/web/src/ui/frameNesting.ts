/** Boxes inside each other whose size a browser works out anew for each level, so that every level doubles the time for all that is inside. */
const nestedBoxes = (elements: number) => elements > 10_000 ? 2 : elements > 1000 ? 4 : 8;
/** Elements inside each other of any kind: Chromium's renderer dies of a few hundred, and WebKit goes through all of them again for each line. */
const nestedElements = (elements: number, letters: number) => elements > 10_000 || letters > 200_000 ? 20 : elements > 1000 || letters > 50_000 ? 40 : 100;

/** A value that another element, a variable or a function decides counts too. */
function isNestedBox(style: CSSStyleDeclaration) {
  const { all, display, flexDirection, flexFlow, columns, columnCount, columnWidth } = style;
  return /grid|inherit|\(/.test(all + display) || /column|inherit|\(/.test(flexDirection + flexFlow) || /inherit|\(|\d/.test(columns + columnCount + columnWidth)
    // WebKit tells no value that `all` takes from a variable.
    || (!display && Array.from(style).includes("display"));
}

const QUOTED = `"(?:\\\\[^]|[^"\\\\])*"`;
const STRUCTURE = "is|where|has|root|empty|first-child|last-child|only-child|first-of-type|last-of-type|only-of-type|nth-[\\w-]+(?!\\([^()]* of )";
/** An attribute that neither CoRe nor a browser changes once the card stands. */
const FIXED = `\\[(?:class|id|data-(?!core-)[\\w-]+)(?:[~|^$*]?=${QUOTED}[^\\]"]*)?\\]`;
/** An escaped character stays; another attribute, `:not(…)`, a state such as `:checked` and `&` are what may hold later or elsewhere. */
const PASSING = new RegExp(`\\\\[^]|${FIXED}|(\\[(?:${QUOTED}|\\\\[^]|[^\\]"\\\\])*\\]|(?<!:):(?!(?:${STRUCTURE})(?![\\w-]))[\\w-]+(?:\\((?:[^()]|\\((?:[^()]|\\([^()]*\\))*\\))*\\))?|&)`, "gi");

function widest(selector: string) {
  const wide = selector.replace(PASSING, (match, passing?: string) => passing ? ":is(*)" : match);
  return /:not\(| of /i.test(wide) ? "*" : wide;
}

/** `outer` is the selector of the rule around: declarations that follow a nested rule have none of their own. */
function selectorsOfNestedBoxes(rules: CSSRuleList, outer = "*"): string[] {
  return Array.from(rules).flatMap((rule) => {
    const { style, selectorText, cssRules } = rule as CSSStyleRule;
    const selector = selectorText ? widest(selectorText) : outer;
    return [...(style && isNestedBox(style) ? [selector] : []), ...(cssRules ? selectorsOfNestedBoxes(cssRules, selector) : [])];
  });
}

function selected(page: Document, selector: string) {
  try { return page.querySelectorAll(selector); } catch { return page.querySelectorAll("*"); }
}

const FORMATTING = "a|b|big|code|em|font|i|nobr|s|small|strike|strong|tt|u";
const FORMATTING_TAG = new RegExp(`^<(?:${FORMATTING})(?![^\\s/>])`, "i");
const FORMATTING_TAGS = new RegExp(`</?(?:${FORMATTING})(?![^\\s/>])[^>]*>`, "gi");
const VOID_TAG = /^<(?:br|hr|img|input|wbr|source|col|area|track|embed|param|link|meta|base)(?![^\s/>])/i;
/** Inside these an end tag does not reach what was opened outside. */
const CELL_TAG = /^<(?:td|th|caption|object|applet|marquee|template)(?![^\s/>])/i;
/** A formatting element left open is opened again in every block that follows: some thousand tags could become millions of elements. */
function multiplies(html: string) {
  const stack: Array<{ tag: string; name: string }> = [];
  const alike = new Map<string, number>();
  let open = 0;
  let elements = 0;
  for (const [tag, end, name] of html.matchAll(/<(\/?)([a-z][^\s/>]*)[^>]*/gi)) {
    if (!end) {
      if (VOID_TAG.test(tag)) continue;
      if (FORMATTING_TAG.test(tag)) {
        const count = (alike.get(tag) ?? 0) + 1;
        alike.set(tag, count);
        // The parser itself keeps at most three equal ones.
        if (count <= 3) open += 1;
      } else elements += open;
      stack.push({ tag, name: name.toLowerCase() });
      continue;
    }
    let at = stack.length - 1;
    const wanted = name.toLowerCase();
    while (at >= 0 && at > stack.length - 20 && stack[at].name !== wanted && !FORMATTING_TAG.test(stack[at].tag) && !CELL_TAG.test(stack[at].tag)) at -= 1;
    if (stack[at]?.name !== wanted) continue;
    const closed = stack[at].tag;
    stack.length = at;
    if (!FORMATTING_TAG.test(closed)) continue;
    const count = alike.get(closed)! - 1;
    alike.set(closed, count);
    if (count < 3) open -= 1;
  }
  return elements > 200_000;
}

/** What lies deeper than any element may, moved up. All at once: level by level, each would move everything below it again. */
function flatten(page: Document) {
  const depths = new Map<Element, number>([[page.body, 0]]);
  let changed = false;
  let deepest = 0;
  const elements = Array.from(page.body.querySelectorAll("*"));
  const allowed = nestedElements(elements.length, page.body.textContent.length);
  for (const element of elements) {
    const above = depths.get(element.parentElement!);
    if (above === undefined) continue;
    const depth = above + 1;
    deepest = Math.max(deepest, depth);
    if (depth < allowed) { depths.set(element, depth); continue; }
    if (!element.firstElementChild) continue;
    const leaves = page.createDocumentFragment();
    const found: Node[] = [];
    const nodes = page.createTreeWalker(element);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) if (!node.firstChild) found.push(node);
    for (const leaf of found) leaves.append(leaf);
    element.replaceChildren(leaves);
    changed = true;
  }
  return { changed, deepest };
}

/** The card with its nesting cut to what every browser lays out at once. No layout happens here: it could not be stopped. */
export function limitNesting(srcdoc: string): string {
  // Static markup made without a browser is not laid out.
  if (typeof DOMParser === "undefined") return srcdoc;
  const stripped = multiplies(srcdoc) ? srcdoc.replace(FORMATTING_TAGS, "") : srcdoc;
  // Counting tags would not do: the parser alone knows which end tag closes what.
  const page = new DOMParser().parseFromString(stripped, "text/html");
  const { changed: flattened, deepest } = flatten(page);
  const elements = Array.from(page.body.querySelectorAll<HTMLElement>("*"));
  const allowed = nestedBoxes(elements.length);
  if (deepest <= allowed) return stripped;
  const boxes = new Set<Element>();
  for (const style of page.querySelectorAll("style")) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(style.textContent ?? "");
    for (const selector of new Set(selectorsOfNestedBoxes(sheet.cssRules))) for (const element of selected(page, selector)) boxes.add(element);
  }
  for (const element of page.querySelectorAll<HTMLElement>("[style]")) if (isNestedBox(element.style)) boxes.add(element);
  const nested = new Map<Element, number>();
  let changed = flattened;
  for (const element of elements) {
    const above = nested.get(element.parentElement!) ?? 0;
    const box = boxes.has(element);
    nested.set(element, above + Number(box));
    if (!box || above < allowed) continue;
    element.style.cssText += ";display:block!important;columns:auto!important";
    changed = true;
  }
  return changed ? `<!doctype html>${page.documentElement.outerHTML}` : stripped;
}
