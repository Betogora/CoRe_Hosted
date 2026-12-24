// Classes and IDs Anki itself puts on a card and its platform. Rules on them or on plain elements only restyle Anki's
// default card; a name of the author's own means markup built for that design.
const ANKI_NAMES = /^(?:card\d*|night_?mode|cloze(?:-inactive|-hidden)?|mobile|win|mac|lin|linux|android|ankidroid|iphone|ipad|chrome|safari|gecko|js|hint|replay-?button|soundlink|answer|typeans|type(?:good|bad|missed)|qa)$/i;

export function hasOwnDesign(css: string): boolean {
  // Split at the braces: a pattern for "everything before a brace" takes minutes on embedded fonts.
  return css.replace(/\/\*[\s\S]*?\*\//g, "").split("{").slice(0, -1)
    .map((rule) => rule.slice(Math.max(rule.lastIndexOf("}"), rule.lastIndexOf(";")) + 1))
    .filter((selector) => !selector.trim().startsWith("@"))
    .some((selector) => [...selector.replace(/"[^"]*"|'[^']*'/g, "").matchAll(/[.#](-?[a-z_][\w-]*)/gi)].some(([, name]) => !ANKI_NAMES.test(name)));
}

export function needsScript(template: { front: string; back: string }): boolean {
  return /<script\b|\son[a-z]+\s*=|<button\b|javascript:/i.test(template.front + template.back);
}

export function cssMediaNames(css: string): string[] {
  return [...css.matchAll(/url\(\s*['"]?([^'")]+?)['"]?\s*\)/gi)].map((match) => match[1].trim()).filter((name) => !/^(?:data|blob):|\/\//i.test(name));
}
