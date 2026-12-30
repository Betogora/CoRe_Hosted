import { readFileSync } from "node:fs";
import { loadEnv, type Plugin } from "vite";
import { CORE_THEME_STORAGE_KEY } from "../src/coreTheme.ts";

const PAGES = [
  { file: "impressum.html", title: "Impressum" },
  { file: "datenschutz.html", title: "Datenschutzerklärung" },
] as const;

/** Public on the page, but kept out of the public repository. */
export interface LegalOperator {
  name?: string;
  /** Street, postcode and town, separated by commas. */
  address?: string;
  email?: string;
}

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const escaped = (text: string) => text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);

/** Typeface and colours of both themes, so that the pages follow the app without its stylesheet. */
function themeTokens(styles: string) {
  return [/^@font-face \{[\s\S]*?^\}/m, /^:root \{[\s\S]*?^\}/m, /^\[data-core-theme="dark"\] \{[\s\S]*?^\}/m].map((block) => {
    const [found] = block.exec(styles) ?? [];
    if (!found) throw new Error(`Theme-Block fehlt in styles.css: ${block.source}`);
    return found;
  }).join("\n");
}

/** Complete documents without the app: they have to open without a sign-in, without scripts and for the stores' and Google's reviews. */
export function renderLegalPages({ name = "", address = "", email = "" }: LegalOperator): Record<string, string> {
  const missing = (label: string) => `<mark>[${label}]</mark>`;
  const values: Record<string, string> = {
    name: name.trim() ? escaped(name.trim()) : missing("Name"),
    address: address.split(",").flatMap((line) => line.trim() ? [escaped(line.trim())] : []).join("<br />") || missing("Anschrift"),
    email: email.trim() ? `<a href="mailto:${escaped(email.trim())}">${escaped(email.trim())}</a>` : missing("E-Mail-Adresse"),
  };
  const css = `${themeTokens(read("../src/styles.css"))}\n${read("./legal.css")}`;
  return Object.fromEntries(PAGES.map(({ file, title }) => {
    const content = read(`./${file}`).replace(/\{\{(\w+)\}\}/g, (_placeholder, key: string) => values[key]);
    const draft = content.includes("<mark>");
    return [file, `<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${draft ? '<meta name="robots" content="noindex" />\n' : ""}<title>${title} – CoRe</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
<style>${css}</style>
<script>try{if(localStorage.getItem(${JSON.stringify(CORE_THEME_STORAGE_KEY)})==="dark")document.documentElement.dataset.coreTheme="dark"}catch{}</script>
</head>
<body>
<header><a href="/"><img src="/core-brain.svg" alt="" />Zu CoRe</a></header>
<main>
${draft ? '<p class="draft" role="note">Entwurf: Markierte Angaben fehlen noch.</p>\n' : ""}${content}</main>
<footer><nav aria-label="Rechtliches">${PAGES.map((page) => `<a href="/${page.file}"${page.file === file ? ' aria-current="page"' : ""}>${page.title}</a>`).join(" ")}</nav></footer>
</body>
</html>
`];
  }));
}

/** Adds the pages to the build and serves them in development. */
export function legalPages(): Plugin {
  let operator: LegalOperator = {};
  return {
    name: "core-legal-pages",
    configResolved(config) {
      const env = loadEnv(config.mode, config.envDir || config.root, "CORE_LEGAL_");
      operator = { name: env.CORE_LEGAL_NAME, address: env.CORE_LEGAL_ADDRESS, email: env.CORE_LEGAL_EMAIL };
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.split("?")[0].slice(1) ?? "";
        if (!PAGES.some((page) => page.file === file)) { next(); return; }
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(renderLegalPages(operator)[file]);
      });
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(renderLegalPages(operator))) this.emitFile({ type: "asset", fileName, source });
    },
  };
}
