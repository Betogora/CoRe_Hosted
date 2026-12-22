import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import autoprefixer from "autoprefixer";
import type { AtRule, Container, Plugin, Root, Rule } from "postcss";
import tailwindcss from "tailwindcss";
import tailwindConfig from "./tailwind.config.ts";

const source = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const PACKAGE_IMPORT = /^#(core|data)\//;

/** The files of the login package: everything `src/main.tsx` imports statically. */
function loginFiles(file = source("./src/main.tsx"), files = new Set<string>()): Set<string> {
  if (files.has(file)) return files;
  files.add(file);
  for (const [, specifier] of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s(?!type\s)[^;]*?["']((?:\.|#(?:core|data)\/)[^"']+\.tsx?)["']/gm)) {
    loginFiles(PACKAGE_IMPORT.test(specifier) ? source(specifier.replace(PACKAGE_IMPORT, "../../packages/$1/src/")) : path.resolve(path.dirname(file), specifier), files);
  }
  return files;
}

/** Selectors in parentheses only narrow a match (`:not(…)`, `:is(…)`), so they do not decide. */
function classesOf(selector: string) {
  let outside = selector;
  while (/\([^()]*\)/.test(outside)) outside = outside.replace(/\([^()]*\)/g, "");
  return [...outside.matchAll(/\.((?:\\.|[\w-])+)/g)].map(([, name]) => name.replaceAll("\\", ""));
}

/** Tailwind only leaves out its own unused classes; this drops the rules of `src/styles.css` the login never names. */
function dropUnusedRules(root: Root, files: Iterable<string>) {
  // lucide-react adds its class at runtime, so no file names it.
  const names = new Set(["lucide", ...[...files].flatMap((file) => readFileSync(file, "utf8").match(/[^\s"'`<>=;{}]+/g) ?? [])]);
  root.walkRules((rule: Rule) => {
    if (rule.parent?.type === "atrule" && (rule.parent as AtRule).name.endsWith("keyframes")) return;
    const kept = rule.selectors.filter((selector) => classesOf(selector).every((name) => names.has(name)));
    if (kept.length === 0) rule.remove();
    else if (kept.length < rule.selectors.length) rule.selectors = kept;
  });
  const animations = new Set<string>();
  root.walkDecls(/^animation(?:-name)?$/, (declaration) => { for (const word of declaration.value.split(/[\s,]+/)) animations.add(word); });
  root.walkAtRules((rule) => {
    if (rule.name.endsWith("keyframes") ? !animations.has(rule.params) : (rule as Container).nodes?.length === 0) rule.remove();
  });
}

/** A Tailwind instance per file: a second configuration by `@config` would stay in effect for every later file. */
const tailwind: Plugin = {
  postcssPlugin: "core-tailwind",
  async Once(root, { result, postcss }) {
    const files = path.basename(root.source?.input.file ?? "") === "login.css" ? loginFiles() : null;
    const config = files ? { ...tailwindConfig, content: [source("./index.html"), ...files] } : source("./tailwind.config.ts");
    const { messages } = await postcss([tailwindcss(config)]).process(root, { from: result.opts.from });
    result.messages.push(...messages);
    if (files) dropUnusedRules(root, files);
  },
};

export default { plugins: [tailwind, autoprefixer()] };
