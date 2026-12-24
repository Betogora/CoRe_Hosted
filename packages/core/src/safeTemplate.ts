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
    const expression = match[1].trim();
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

const HIDING_SELECTOR = /^(?:(?:html|body|#qa|\.card\d*)\s+)*[a-z\d]*([.#][\w-]+)$/i;

/** Classes and ids, with their `.` or `#`, that the CSS hides on every card. */
function hiddenNames(css: string): Set<string> {
  const names = new Set<string>();
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/gi, "");
  for (const [, selectors, body] of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const value = /(?:^|;)\s*(?:display|visibility)\s*:\s*([\w-]+)/i.exec(body)?.[1].toLowerCase();
    if (!value) continue;
    for (const selector of selectors.split(",")) {
      const name = HIDING_SELECTOR.exec(selector.trim())?.[1];
      if (name) names[value === "none" || value === "hidden" ? "add" : "delete"](name);
    }
  }
  return names;
}

const TEMPLATE_PART = /(\{\{[\s\S]*?\}\})|<!--[\s\S]*?(?:-->|$)|<(script|style|button|select|textarea|iframe|object)\b[^>]*>[\s\S]*?(?:<\/\2\s*>|$)|<(\/?)([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*|[^>]*)>/gi;
const DESIGN_ATTRIBUTE = /\s(?:class|id|data-[\w-]+|on\w+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi;
const VOID_ELEMENT = /^(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;

/**
 * What a card shows of a template side without its scripts: no hidden elements and no controls, which only a script
 * reveals or drives, and no names that only its CSS and scripts use. Section markers stay, so a section that begins inside a dropped element still ends.
 */
export function visibleTemplate(source: string, css: string): string {
  const hidden = hiddenNames([css, ...[...source.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((match) => match[1])].join("\n"));
  const open: Array<{ tag: string; hides: boolean }> = [];
  let output = "";
  let cursor = 0;
  let depth = 0;
  for (const match of source.matchAll(TEMPLATE_PART)) {
    const [whole, mustache, , closing, name, attributes] = match;
    if (!depth) output += source.slice(cursor, match.index);
    cursor = match.index + whole.length;
    if (mustache) {
      if (!depth || /^\{\{\s*[#^/]/.test(mustache)) output += mustache;
      continue;
    }
    if (!name) continue;
    const tag = name.toLowerCase();
    if (closing) {
      const start = open.map((element) => element.tag).lastIndexOf(tag);
      const inside = depth > 0;
      if (start >= 0) for (const element of open.splice(start)) if (element.hides) depth -= 1;
      if (!inside) output += whole;
      continue;
    }
    const attribute = (key: string) => new RegExp(`\\s${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attributes)?.slice(1).find((value) => value !== undefined) ?? "";
    const hides = /\shidden(?=[\s=/]|$)/i.test(attributes.replace(/"[^"]*"|'[^']*'/g, ""))
      || /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attribute("style"))
      || attribute("class").split(/\s+/).some((value) => hidden.has(`.${value}`))
      || hidden.has(`#${attribute("id")}`)
      || (tag === "a" && (/\sonclick\s*=/i.test(attributes) || /^\s*(?:#|javascript:)/i.test(attribute("href"))));
    if (!depth && !hides) output += whole.replace(DESIGN_ATTRIBUTE, "");
    if (!VOID_ELEMENT.test(tag)) {
      open.push({ tag, hides });
      if (hides) depth += 1;
    }
  }
  if (!depth) output += source.slice(cursor);
  return /<pre\b/i.test(output) ? output : output.replace(/\s*\n\s*/g, "\n");
}
