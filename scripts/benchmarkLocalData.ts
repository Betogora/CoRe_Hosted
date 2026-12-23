import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { build, type Rollup } from "vite";

const ORIGIN = "http://local-data.localhost";
const argument = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.split("=")[1];
const cardCount = Number(argument("cards") ?? 50_000);
const selectionSize = Number(argument("selection") ?? 1_000);
const reviewCount = Number(argument("reviews") ?? 40);
const output = argument("json");

const bundle = await build({
  configFile: false,
  logLevel: "error",
  worker: { format: "es" },
  build: { write: false, minify: true, target: "es2022", rollupOptions: { input: path.join(import.meta.dirname, "benchmarkLocalDataBrowser.ts") } },
}) as Rollup.RollupOutput;
const files = new Map(bundle.output.map((file) => [`/${file.fileName}`, file.type === "chunk" ? file.code : file.source]));
const entry = bundle.output.find((file) => file.type === "chunk" && file.isEntry)!.fileName;

// SQLite in Node does not show what the browser's file access costs, so this runs in the real browser. An incognito
// context keeps the file in memory; only a profile on disk writes it as the app does.
const profile = mkdtempSync(path.join(os.tmpdir(), "core-local-data-"));
const browser = await chromium.launchPersistentContext(profile);
try {
  const page = browser.pages()[0] ?? await browser.newPage();
  await page.route(`${ORIGIN}/**`, (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: `<!doctype html><script type="module" src="/${entry}"></script>` });
    const body = files.get(pathname);
    return body === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: pathname.endsWith(".wasm") ? "application/wasm" : "text/javascript", body: Buffer.from(body) });
  });
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => "runLocalDataBenchmark" in globalThis);
  const result = await page.evaluate((input) => (globalThis as unknown as { runLocalDataBenchmark(value: typeof input): Promise<{
    catalogPullMs: number;
    batchMs: Record<string, number>;
    reviewPersistP95Ms: number;
  }> }).runLocalDataBenchmark(input), { cardCount, selectionSize, reviewCount });
  const rows = [
    [`Katalog beim Erstabgleich, ${cardCount.toLocaleString("de-DE")} Karten`, result.catalogPullMs],
    ...Object.entries(result.batchMs).map(([label, ms]) => [`Massenaktion ${label}, ${selectionSize.toLocaleString("de-DE")} Karten`, ms] as const),
    [`Review lokal gespeichert p95 (${reviewCount} Antworten)`, result.reviewPersistP95Ms],
  ] as const;
  console.log(["| Messgröße | Dauer |", "| --- | --- |", ...rows.map(([label, ms]) => `| ${label} | ${Math.round(ms).toLocaleString("de-DE")} ms |`)].join("\n"));
  if (output) writeFileSync(output, JSON.stringify(result, null, 2));
} finally {
  await browser.close();
  rmSync(profile, { recursive: true, force: true });
}
