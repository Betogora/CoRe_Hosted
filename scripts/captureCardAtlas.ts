import { openAsBlob, readFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { build } from "vite";
import { PREACT_COMPAT_ALIASES } from "../apps/web/vite.config.ts";
import { readAnkiPackage } from "#core/apkgImportInternal.ts";
import { translateAnkiPackage } from "#core/apkgNoteTranslation.ts";
import { shownMedia } from "#core/coreModel.ts";

type Reference = { typed: string | null; id: string; title: string; ordinal: number; front: string; back: string; css: string };
const [, , folder, web] = process.argv;
const bundle = path.join(folder, "bundle");
const cards: Reference[] = JSON.parse(readFileSync(path.join(folder, "cards.json"), "utf8"));
const sound = "data:audio/wav;base64," + readFileSync(path.join(folder, "signal.wav")).toString("base64");
const media = "data:image/png;base64," + readFileSync(path.join(folder, "formen.png")).toString("base64");

async function reviewer(page: Page) {
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "http://atlas.local") return route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<!doctype html>
      <meta charset="utf-8"><link rel="stylesheet" href="/css/webview.css"><link rel="stylesheet" href="/css/reviewer.css">
      <script>window.pycmd=window.bridgeCommand=()=>{};</script>
      <script src="/js/mathjax.js"></script><script src="/js/vendor/mathjax/tex-chtml-full.js"></script>
      <body><div hidden id="_mark"></div><div hidden id="_flag"></div><div id="qa"></div><script src="/js/reviewer.js"></script>` });
    const name = url.pathname.replace(/^\/(?:_anki\/)?/, "");
    return route.fulfill({ path: path.join(["formen.png", "signal.wav"].includes(name) ? folder : web, name) });
  });
  await page.goto("http://atlas.local/");
  await page.evaluate("MathJax.startup.promise");
}

async function capture(page: Page, name: string, selector: string) {
  const box = page.locator(selector);
  await box.waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const height = Math.ceil(await box.evaluate(e => e.getBoundingClientRect().bottom)) + 16;
  if (height > 844) throw new Error(name + " zu hoch");
  await page.screenshot({ path: path.join(folder, name + ".png"), animations: "disabled",
    clip: { x: 0, y: 0, width: 390, height: Math.max(100, height) } });
}

async function run() {
  const file = Object.assign(await openAsBlob(path.join(folder, "karten.apkg")), { name: "karten.apkg" });
  const graph = await translateAnkiPackage(await readAnkiPackage(file));
  if (graph.cards.length !== cards.length) throw new Error(JSON.stringify(graph.report));
  await build({ root: "apps/web", configFile: false, logLevel: "error", resolve: { alias: PREACT_COMPAT_ALIASES },
    worker: { format: "es" }, build: { outDir: bundle, target: "es2022", rollupOptions: {
      input: path.resolve("scripts/cardAtlasHost.tsx"), output: { entryFileNames: "host.js", assetFileNames: "[name][extname]" },
    } } });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const anki = await context.newPage(), core = await context.newPage();
    for (const page of [anki, core]) page.on("pageerror", error => console.error(error));
    await reviewer(anki);
    await core.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://atlas.local") return route.abort();
      if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="cardAtlasHost.css"><main></main><script type="module" src="host.js"></script>' });
      return route.fulfill({ path: path.join(bundle, url.pathname) });
    });
    await core.goto("http://atlas.local/");
    await core.waitForFunction(() => typeof window.showSample === "function", undefined, { timeout: 5000 });
    for (const [index, ref] of cards.entries()) {
      const card = graph.cards.find(c => c.ankiCardId === ref.id)!;
      const note = graph.notes.find(n => n.id === card.noteId)!;
      const source = graph.noteTypeSources.find(s => s.id === note.noteTypeSourceId) ?? null;
      const mediaUrls = Object.fromEntries(Object.keys(shownMedia(note, source)).map(key => [key, key === "signal.wav" ? sound : media]));
      console.log(index, ref.title, note.translator?.id);
      for (const theme of ["light", "dark"] as const) {
        await core.emulateMedia({ colorScheme: theme });
        await core.evaluate(args => window.showSample(args.sample, args.theme), { sample: { note, card, source, mediaUrls }, theme });
        await core.locator("main iframe").first().waitFor();
        for (const side of ["front", "back"]) {
          if (side === "back") {
            if (ref.typed) await core.locator("main input").fill(ref.typed);
            await core.evaluate(() => window.revealSample());
          }
          const dark = theme === "dark";
          const classes = "card card" + (ref.ordinal + 1) + " isWin" + (dark ? " nightMode night_mode" : "");
          const style = "<style>" + ref.css + "</style>";
          const args = side === "front" ? [style + ref.front, ref.back, classes] : [style + ref.back, classes];
          await anki.evaluate(`new Promise(resolve => {
            document.documentElement.classList.toggle("night-mode", ${dark});
            document.documentElement.dataset.bsTheme = "${theme}";
            ${side === "front" ? "_showQuestion" : "_showAnswer"}(...${JSON.stringify(args)});
            _queueAction(async () => resolve(true));
          })`);
          const name = index + "-" + theme + "-" + side;
          await Promise.all([capture(anki, name + "-anki", "#qa"), capture(core, name + "-core", "main")]);
        }
      }
    }
  } finally { await browser.close(); }
}

await run();
