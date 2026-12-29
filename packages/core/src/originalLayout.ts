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

type NoteTypeStyles = { css: string; templates: Array<{ front: string; back: string }> };
const stylesOf = ({ css, templates }: NoteTypeStyles) => [css, ...templates.flatMap(({ front, back }) => [...`${front}${back}`.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)].map((match) => match[1]))];

/** Whether a note type colours surfaces for the dark design itself; one that only turns its text or deletions light does not. */
export function hasNightSurfaces(source: NoteTypeStyles): boolean {
  const styles = stylesOf(source).filter((style) => /night_?mode/i.test(style));
  return styles.length > 0 && cssRules(styles.join("\n")).some(({ selector, body }) => /night_?mode/i.test(selector) && !/:hover/i.test(selector) && /(?:^|[;\s])(?:background(?:-color|-image)?|--[\w-]+)\s*:/i.test(body));
}

const ANKI_CLOZE = /^(?:font-weight\s*:\s*(?:bold|700)|color\s*:\s*(?:blue|lightblue|#00f|#0000ff))?$/i;
/** Whether the author chose how deletions look. Anki's own bold blue, which every new note type starts with, is no choice. */
export const hasOwnCloze = (css: string) => cssRules(css).some(({ selector, body }) => /\.cloze(?![\w-])/.test(selector) && !body.split(";").every((declaration) => ANKI_CLOZE.test(declaration.trim())));

/** How strongly a note type blurs the pictures of its class `blur`, which warns of what they show; null if that class means something else there. */
export function pictureBlur(source: NoteTypeStyles): string | null {
  const styles = stylesOf(source);
  if (!styles.some((style) => style.includes(".blur"))) return null;
  for (const { selector, body, within } of cssRules(styles.join("\n"))) {
    const amount = !within && selector.split(",").some((single) => /^(?:\.card\s+)?(?:img)?\.blur$/.test(single.trim())) && /(?:^|;)\s*(?:-webkit-)?filter\s*:[^;]*\bblur\(\s*([\d.]+(?:px|r?em))\s*\)/i.exec(body)?.[1];
    if (amount && Number.parseFloat(amount) > 0) return amount;
  }
  return null;
}

/**
 * Whether contents of a translator can appear in the note type's own template. The others draw them with CoRe's own
 * controls; AnKing's and unfitting contents are a plain list, which stands in where the template's scripts do not run.
 */
export const showsOwnTemplate = (translatorId: string | undefined) => translatorId === "generic" || translatorId === "anking" || translatorId === "field-list";

const TEMPLATE_TEXTS = new Set(["generic", "anki-image-occlusion", "image-occlusion-enhanced", "multiple-choice-for-anki"]);
/** Whether the CoRe design shows the texts and pictures that the note type's template puts around the fields. */
export const showsTemplateTexts = (translatorId: string | undefined) => TEMPLATE_TEXTS.has(translatorId ?? "");
export const readsTemplate = (translatorId: string | undefined) => showsTemplateTexts(translatorId) || showsOwnTemplate(translatorId);

// Templates can hold a hundred kilobytes of script, and every card asks again.
const scripted = new WeakMap<object, boolean>();
export function needsScript(template: { front: string; back: string }): boolean {
  let needs = scripted.get(template);
  if (needs === undefined) scripted.set(template, needs = /<script\b|\son[a-z]+\s*=|<button\b|javascript:/i.test(template.front + template.back));
  return needs;
}

/** Stands beside Anki's own settings of a note type. */
export const SCRIPT_FILES = "coreScriptFiles";

/** Files of the package that scripts could ask for, whether or not a note keeps them; null for an import that did not record them. */
export function packagedScriptFiles({ config }: { config: unknown }): string[] | null {
  const names = (config as Record<string, unknown> | null)?.[SCRIPT_FILES];
  return Array.isArray(names) ? names.map(String) : null;
}

/**
 * The config of a note type that another package replaces while notes of the earlier one stay. Those must not take a file
 * that only the earlier package held for one that Anki lacks too, so without its list there is none.
 */
export function withEarlierScriptFiles(config: unknown, earlier: string[] | null): unknown {
  const names = packagedScriptFiles({ config });
  return names ? { ...config as object, [SCRIPT_FILES]: earlier && [...new Set([...earlier, ...names])] } : config;
}

export function cssMediaNames(css: string): string[] {
  return [...css.matchAll(/url\(['"\s]*([^'")\s][^'")]*)(?=['")])/gi)].map((match) => match[1].trim()).filter((name) => !/^(?:data|blob):|\/\//i.test(name));
}
