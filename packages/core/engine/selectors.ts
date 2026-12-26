/** What a selector asks of an element. */
export interface SelectorNode {
  localName: string;
  namespaceURI: string;
  parentElement: SelectorNode | null;
  parentNode: { children: ArrayLike<SelectorNode> } | null;
  previousElementSibling: SelectorNode | null;
  nextElementSibling: SelectorNode | null;
  childNodes: ArrayLike<{ nodeType: number; nodeValue: string | null }>;
  children: ArrayLike<SelectorNode>;
  getAttribute(name: string): string | null;
}

type Test = (node: SelectorNode, scope: SelectorNode | null) => boolean;
interface Compound { tests: Test[]; combinator: "" | " " | ">" | "+" | "~" }
export interface Selector { parts: Compound[]; specificity: number; pseudoElement: string }

export class SelectorSyntaxError extends Error {}

const NAME = /(?:[-\w\u00a0-\uffff]|\\[\da-f]{1,6}\s?|\\[^\n\da-f])+/iy;
export const unescapeCss = (name: string) => name.replace(/\\([\da-f]{1,6})\s?|\\([\s\S])/gi, (_match, code: string | undefined, character: string) => code ? String.fromCodePoint(Math.min(Number.parseInt(code, 16), 0x10ffff)) : character);
const cache = new Map<string, Selector[]>();

const siblings = (node: SelectorNode, sameType: boolean) => Array.from(node.parentNode?.children ?? [node]).filter((item) => !sameType || item.localName === node.localName);
function nth(formula: string) {
  const text = formula.trim().toLowerCase().replace(/\s+/g, "");
  const [, step, sign, offset] = /^(?:([+-]?\d*)n)?(?:([+-]?)(\d+))?$/.exec(text === "odd" ? "2n+1" : text === "even" ? "2n" : text) ?? [];
  if (!text || (step === undefined && offset === undefined && !/^(?:odd|even)$/.test(text))) throw new SelectorSyntaxError(formula);
  const a = step === undefined ? 0 : step === "" || step === "+" ? 1 : step === "-" ? -1 : Number(step);
  const b = Number(offset ?? 0) * (sign === "-" ? -1 : 1);
  return (position: number) => a === 0 ? position === b : (position - b) / a >= 0 && (position - b) % a === 0;
}

const INPUT = /^(?:input|button|select|textarea|option|optgroup|fieldset)$/;
/** `refuse` ends the run for a selector that a browser knows and this one does not. */
export function parseSelectors(source: string, refuse: (what: string) => never): Selector[] {
  const known = cache.get(source);
  if (known) return known;
  let position = 0;
  const fail = (): never => { throw new SelectorSyntaxError(`'${source}' is not a valid selector.`); };
  const name = () => {
    NAME.lastIndex = position;
    const match = NAME.exec(source) ?? fail();
    position = NAME.lastIndex;
    return unescapeCss(match[0]);
  };
  const space = () => { const start = position; while (/\s/.test(source[position] ?? "")) position += 1; return position > start; };
  const argument = () => {
    if (source[position] !== "(") fail();
    const start = position += 1;
    for (let depth = 1; depth; position += 1) {
      if (position >= source.length) fail();
      if (source[position] === "(") depth += 1;
      if (source[position] === ")") depth -= 1;
    }
    return source.slice(start, position - 1);
  };
  const selectors: Selector[] = [];
  for (;;) {
    const selector: Selector = { parts: [], specificity: 0, pseudoElement: "" };
    let combinator: Compound["combinator"] = "";
    space();
    for (;;) {
      const tests: Test[] = [];
      const start = position;
      for (;;) {
        const character = source[position];
        if (character === "*") { position += 1; tests.push(() => true); }
        else if (character === "#") { position += 1; const id = name(); tests.push((node) => node.getAttribute("id") === id); selector.specificity += 10_000; }
        else if (character === ".") {
          position += 1;
          const className = name();
          tests.push((node) => { const value = node.getAttribute("class"); return value !== null && value.includes(className) && value.split(/\s+/).includes(className); });
          selector.specificity += 100;
        } else if (character === "[") {
          position += 1;
          space();
          const key = name();
          space();
          const operator = /^(?:[~|^$*]?=)/.exec(source.slice(position, position + 2))?.[0] ?? "";
          position += operator.length;
          space();
          let expected = "";
          if (operator) {
            const quote = source[position];
            if (quote === '"' || quote === "'") {
              const from = position += 1;
              while (source[position] !== quote) { if (position >= source.length) fail(); position += source[position] === "\\" ? 2 : 1; }
              expected = unescapeCss(source.slice(from, position));
              position += 1;
            } else expected = name();
            space();
          }
          const ignoreCase = /^[is]\s*\]/i.test(source.slice(position)) ? source[position].toLowerCase() === "i" && Boolean(position += 1) : /^(?:type|dir|lang|align|disabled|checked)$/i.test(key);
          space();
          if (source[position] !== "]") fail();
          position += 1;
          if (ignoreCase) expected = expected.toLowerCase();
          tests.push((node) => {
            const raw = node.getAttribute(key) ?? node.getAttribute(key.toLowerCase());
            if (raw === null || !operator) return raw !== null;
            const value = ignoreCase ? raw.toLowerCase() : raw;
            if (operator === "=") return value === expected;
            if (operator === "|=") return value === expected || value.startsWith(`${expected}-`);
            if (operator === "~=") return value.split(/\s+/).includes(expected);
            return expected !== "" && (operator === "^=" ? value.startsWith(expected) : operator === "$=" ? value.endsWith(expected) : value.includes(expected));
          });
          selector.specificity += 100;
        } else if (character === ":") {
          position += 1;
          if (source[position] === ":") { position += 1; selector.pseudoElement = name(); if (source[position] === "(") argument(); tests.push(() => true); continue; }
          const pseudo = name().toLowerCase();
          if (/^(?:before|after|first-line|first-letter)$/.test(pseudo)) { selector.pseudoElement = pseudo; tests.push(() => true); continue; }
          selector.specificity += pseudo === "where" ? 0 : 100;
          if (/^(?:not|is|where|matches|-webkit-any|has)$/.test(pseudo)) {
            const text = argument();
            const relative = pseudo === "has" && /^\s*[>+~]/.test(text);
            if (relative && !/^\s*>/.test(text)) refuse(`selector :has(${text})`);
            const inner = parseSelectors(relative ? text.replace(/^\s*>/, "") : text, refuse);
            if (pseudo !== "where") selector.specificity += Math.max(...inner.map((item) => item.specificity)) - 100;
            if (pseudo === "has") {
              const below = (node: SelectorNode): boolean => Array.from(node.children).some((child) => inner.some((item) => matchesSelector(item, child, null)) || (!relative && below(child)));
              tests.push(below);
            } else tests.push((node, scope) => inner.some((item) => matchesSelector(item, node, scope)) !== (pseudo === "not"));
          } else if (pseudo.startsWith("nth-")) {
            const text = argument();
            if (/\bof\b/.test(text)) refuse(`selector :${pseudo}(${text})`);
            const counts = nth(text);
            const ofType = pseudo.endsWith("of-type");
            const last = pseudo.includes("last");
            if (!/^nth-(?:last-)?(?:child|of-type)$/.test(pseudo)) fail();
            tests.push((node) => { const all = siblings(node, ofType); const index = all.indexOf(node); return counts(last ? all.length - index : index + 1); });
          } else {
            const simple: Record<string, Test> = {
              "first-child": (node) => !node.previousElementSibling, "last-child": (node) => !node.nextElementSibling,
              "only-child": (node) => !node.previousElementSibling && !node.nextElementSibling,
              "first-of-type": (node) => siblings(node, true)[0] === node, "last-of-type": (node) => siblings(node, true).at(-1) === node, "only-of-type": (node) => siblings(node, true).length === 1,
              root: (node) => node.localName === "html", scope: (node, scope) => scope ? node === scope : node.localName === "html",
              empty: (node) => !Array.from(node.childNodes).some((child) => child.nodeType === 1 || (child.nodeType === 3 && child.nodeValue !== "")),
              checked: (node) => node.localName === "option" ? Boolean((node as { selected?: boolean }).selected) : node.localName === "input" && /^(?:checkbox|radio)$/i.test(node.getAttribute("type") ?? "") && Boolean((node as { checked?: boolean }).checked),
              disabled: (node) => INPUT.test(node.localName) && node.getAttribute("disabled") !== null, enabled: (node) => INPUT.test(node.localName) && node.getAttribute("disabled") === null,
              link: (node) => node.localName === "a" && node.getAttribute("href") !== null, "any-link": (node) => node.localName === "a" && node.getAttribute("href") !== null,
              hover: () => false, active: () => false, focus: () => false, "focus-visible": () => false, "focus-within": () => false, visited: () => false, target: () => false,
            };
            tests.push(simple[pseudo] ?? (/^(?:dir|lang|default|defined|fullscreen|future|host|indeterminate|in-range|invalid|modal|optional|out-of-range|past|picture-in-picture|placeholder-shown|popover-open|read-only|read-write|required|state|user-invalid|user-valid|valid|autofill|open)$|^-/.test(pseudo) ? refuse(`selector :${pseudo}`) : fail()));
          }
        } else if (position === start && NAME.test((NAME.lastIndex = position, source))) {
          const tag = name();
          const lower = tag.toLowerCase();
          tests.push((node) => node.localName === lower || node.localName === tag);
          selector.specificity += 1;
        } else break;
      }
      if (!tests.length) fail();
      selector.parts.push({ tests, combinator });
      const spaced = space();
      const character = source[position];
      if (character === ">" || character === "+" || character === "~") { combinator = character; position += 1; space(); }
      else if (character === undefined || character === ",") break;
      else if (spaced) combinator = " ";
      else fail();
    }
    selectors.push(selector);
    if (source[position] !== ",") break;
    position += 1;
  }
  if (position < source.length) fail();
  cache.set(source, selectors);
  return selectors;
}

export function matchesSelector({ parts }: Selector, node: SelectorNode, scope: SelectorNode | null): boolean {
  const matches = (index: number, element: SelectorNode): boolean => {
    if (!parts[index].tests.every((test) => test(element, scope))) return false;
    const { combinator } = parts[index];
    if (!combinator) return true;
    const step = combinator === " " || combinator === ">" ? "parentElement" : "previousElementSibling";
    for (let other = element[step]; other; other = other[step]) {
      if (matches(index - 1, other)) return true;
      if (combinator === ">" || combinator === "+") return false;
    }
    return false;
  };
  return matches(parts.length - 1, node);
}
