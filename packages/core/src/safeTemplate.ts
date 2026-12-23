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
