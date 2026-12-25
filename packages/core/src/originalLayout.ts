// Classes and IDs Anki itself puts on a card and its platform. Rules on them or on plain elements only restyle Anki's
// default card; a name of the author's own means markup built for that design.
const ANKI_NAMES = /^(?:card\d*|night_?mode|cloze(?:-inactive|-hidden)?|mobile|win|mac|lin|linux|android|ankidroid|iphone|ipad|chrome|safari|gecko|js|hint|replay-?button|soundlink|answer|typeans|type(?:good|bad|missed)|qa)$/i;

/** Rules in source order; `within` is the block around one, such as `@media (…)`, and "" at the top level. */
export function cssRules(css: string): Array<{ selector: string; body: string; within: string }> {
  const rules: Array<{ selector: string; body: string; within: string }> = [];
  const open: Array<{ selector: string; body: string; within: string }> = [];
  let text = "";
  // Split at the braces: a pattern for "everything before a brace" takes minutes on embedded fonts.
  for (const part of css.replace(/\/\*[\s\S]*?\*\//g, "").split(/([{}])/)) {
    if (part === "{") {
      const start = text.lastIndexOf(";") + 1;
      if (open.length) open.at(-1)!.body += text.slice(0, start);
      const rule = { selector: text.slice(start).trim(), body: "", within: open.at(-1)?.selector ?? "" };
      open.push(rule);
      rules.push(rule);
    } else if (part === "}") {
      const rule = open.pop();
      if (rule) rule.body += text;
    } else {
      text = part;
      continue;
    }
    text = "";
  }
  if (open.length) open.at(-1)!.body += text;
  return rules;
}

export function hasOwnDesign(css: string): boolean {
  return cssRules(css).filter(({ selector }) => !selector.startsWith("@"))
    .some(({ selector }) => [...selector.replace(/"[^"]*"|'[^']*'/g, "").matchAll(/[.#](-?[a-z_][\w-]*)/gi)].some(([, name]) => !ANKI_NAMES.test(name)));
}

/**
 * Whether contents of a translator can appear in the note type's own template. The others draw them with CoRe's own
 * controls; AnKing's and unfitting contents are a plain list, which stands in where the template's scripts do not run.
 */
export const showsOwnTemplate = (translatorId: string | undefined) => translatorId === "generic" || translatorId === "anking" || translatorId === "field-list";

// Templates can hold a hundred kilobytes of script, and every card asks again.
const scripted = new WeakMap<object, boolean>();
export function needsScript(template: { front: string; back: string }): boolean {
  let needs = scripted.get(template);
  if (needs === undefined) scripted.set(template, needs = /<script\b|\son[a-z]+\s*=|<button\b|javascript:/i.test(template.front + template.back));
  return needs;
}

/** Stands beside Anki's own settings of a note type. */
export const UNSTORED_FILES = "coreUnstoredFiles";

/** Files of the package that scripts could ask for and that the notes do not keep; null for an import that did not record them. */
export function unstoredFiles({ config }: { config: unknown }): string[] | null {
  const names = (config as Record<string, unknown> | null)?.[UNSTORED_FILES];
  return Array.isArray(names) ? names.map(String) : null;
}

export function cssMediaNames(css: string): string[] {
  return [...css.matchAll(/url\(['"\s]*([^'")\s][^'")]*)(?=['")])/gi)].map((match) => match[1].trim()).filter((name) => !/^(?:data|blob):|\/\//i.test(name));
}
