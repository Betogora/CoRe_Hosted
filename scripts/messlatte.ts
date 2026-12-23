import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { compareStarts, joinRunners, formatChange, formatSeconds, startScore, startTable, START_SCENARIOS, type StartNetworkId, type StartScenarioId } from "#web/startMatrix.ts";
import { loadE2EEnvironment } from "../tests/e2e/support/e2eEnvironment.ts";
import { resetTestAccount } from "../tests/e2e/support/appState.ts";
import { createLocalE2ERuntimeEnvironment, createLocalPrivilegedTestEnvironment, parseSupabaseStatusEnvironment, provisionLocalE2EAccounts } from "./localE2EEnvironment.ts";
import { webRoot } from "./pairedPerformance.ts";
import { CLOUD_ENVIRONMENT, measureStarts, recordCloud, type StartMeasurement } from "./startMatrix.ts";

const ROOT = path.join(import.meta.dirname, "..");
const WORK = path.join(ROOT, "test-results", "messlatte");
/** Like the checkout below outside a synchronized project folder, which moves fresh files to the cloud while they are served. */
const BUILDS = path.join(os.tmpdir(), "core-messlatte-builds");
/** `main` right before the rebuild began (docs/todo.md, „Umbau“). */
const REBUILD_START = "72ae664d";
const TOUCH_TARGET_PX = 44;

const argument = (name: string) => process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const list = (name: string) => argument(name)?.split(",");
const git = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
const node = (cwd: string, script: string, args: string[], env = {}) => execFileSync(process.execPath, [path.join(cwd, "node_modules", script), ...args], { cwd, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, ...env } });

/**
 * Runs a task in a checkout of the earlier commit; with equal dependencies it borrows the installed ones. It lies in the
 * temporary folder, because a synchronized project folder would upload the fresh files during the measurement.
 */
async function withCheckout(ref: string, task: (directory: string) => void | Promise<void>) {
  const parent = mkdtempSync(path.join(os.tmpdir(), "core-messlatte-"));
  const directory = path.join(parent, "war");
  const modules = path.join(directory, "node_modules");
  const borrowed = !git("diff", "--name-only", ref, "--", "package-lock.json");
  git("worktree", "add", "--quiet", "--detach", directory, ref);
  // The link goes first, so removing the checkout can never reach the installed packages behind it.
  const remove = () => {
    if (borrowed && existsSync(modules)) unlinkSync(modules);
    git("worktree", "remove", "--force", directory);
    rmSync(parent, { recursive: true, force: true });
  };
  process.once("SIGINT", () => { remove(); process.exit(1); });
  try {
    if (borrowed) symlinkSync(path.join(ROOT, "node_modules"), modules, "junction");
    else execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: directory, shell: true, stdio: "ignore" });
    await task(directory);
  } finally {
    remove();
  }
}

function build(directory: string, output: string) {
  const unfinished = `${output}.teil`;
  node(directory, "vite/bin/vite.js", ["build", webRoot(directory), "--outDir", unfinished, "--emptyOutDir", "--logLevel", "error"], CLOUD_ENVIRONMENT);
  rmSync(output, { recursive: true, force: true });
  renameSync(unfinished, output);
}

function localData(directory: string) {
  const output = path.join(WORK, "daten.json");
  node(directory, "tsx/dist/cli.mjs", ["scripts/benchmarkLocalData.ts", `--json=${output}`]);
  const { catalogPullMs, batchMs } = JSON.parse(readFileSync(output, "utf8")) as { catalogPullMs: number; batchMs: Record<string, number> };
  return { catalogPullMs, batchMs: Math.max(...Object.values(batchMs)) };
}

/** Screens of the UI catalog that show a touch target below 44 px on a narrow phone. */
async function smallTargetScreens(directory: string) {
  const url = `${pathToFileURL(path.join(directory, "docs", "ui-elements.html")).href}?preview=screens`;
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const overview = await context.newPage();
    await overview.goto(url);
    const names = await overview.locator("#screens button", { hasText: /öffnen$/ }).allInnerTexts();
    const queue = names.map((name, index) => ({ name, index }));
    const small: string[] = [];
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const page = await context.newPage();
        await page.goto(url);
        await page.locator("#screens button", { hasText: /öffnen$/ }).nth(next.index).click();
        await page.waitForTimeout(1_000);
        const count = await page.evaluate((minimum) => [...document.querySelectorAll(".catalog-product-preview :is(button, a[href], input, select, textarea, [role=tab], summary)")].filter((element) => {
          const boxes = [element, element.closest("label")].flatMap((entry) => entry ? [entry.getBoundingClientRect()] : []);
          const [width, height] = [Math.max(...boxes.map((box) => box.width)), Math.max(...boxes.map((box) => box.height))];
          return boxes[0].width > 0 && boxes[0].height > 0 && !element.closest("[inert]") && getComputedStyle(element).visibility !== "hidden" && Math.min(width, height) < minimum - 0.5;
        }).length, TOUCH_TARGET_PX);
        if (count > 0) small.push(next.name.replace(/ öffnen$/, ""));
        await page.close();
      }
    }));
    return { small: small.sort(), total: names.length };
  } finally {
    await browser.close();
  }
}

/** Renews the recorded cloud answers with the local test account; it is reset to the sample deck first. */
async function record() {
  const status = parseSupabaseStatusEnvironment(execFileSync(process.execPath, [path.join(ROOT, "node_modules", "supabase", "dist", "supabase.js"), "status", "--output-format", "json"], { cwd: ROOT, encoding: "utf8" }));
  const environment = createLocalE2ERuntimeEnvironment(status, process.env);
  await provisionLocalE2EAccounts(createLocalPrivilegedTestEnvironment(status, process.env));
  Object.assign(process.env, environment);
  await resetTestAccount(loadE2EEnvironment());
  const output = path.join(BUILDS, "dist-ist");
  build(ROOT, output);
  console.log((await recordCloud(output, environment.VITE_SUPABASE_URL!, { email: environment.CORE_E2E_EMAIL!, password: environment.CORE_E2E_PASSWORD! })).join("\n"));
}

const parts = new Set(list("teile") ?? ["start", "daten", "touch"]);
const rows: string[][] = [];
const details: string[] = [];
const seconds = (label: string, before: number, after: number, target: string) => rows.push([label, formatSeconds(before), formatSeconds(after), formatChange(after / before - 1), target]);

function reportStarts(measurements: StartMeasurement[]) {
  const comparisons = joinRunners(measurements.map(({ runs }) => compareStarts(runs, "war", "ist")));
  const unused = measurements.flatMap((measurement) => measurement.unused);
  const login = comparisons.find(({ scenario }) => scenario === "anmeldung");
  if (login) rows.push(["JavaScript bis zur Anmeldung (gzip)", `${Math.round(login.before.scriptKib)} KiB`, `${Math.round(login.after.scriptKib)} KiB`, formatChange(login.after.scriptKib / login.before.scriptKib - 1), "≤ 100 KiB"]);
  for (const [scenario, label, target] of [["wiederkehrend", "Start, wiederkehrend", "nicht langsamer"], ["neues-geraet", "Start, neues Gerät", "schneller"]] as const) {
    const measured = comparisons.find((entry) => entry.scenario === scenario && entry.network === "4g") ?? comparisons.find((entry) => entry.scenario === scenario);
    if (measured) seconds(label, measured.before.readyMs, measured.after.readyMs, target);
  }
  const unusedOf = (variant: string, scenario: StartScenarioId) => unused.find((entry) => entry.variant === variant && entry.scenario === scenario)?.kib ?? 0;
  for (const scenario of ["anmeldung", "neues-geraet"] as const) if (unusedOf("war", scenario)) rows.push([`Ungenutztes JavaScript, ${START_SCENARIOS[scenario]} (gzip)`, `${Math.round(unusedOf("war", scenario))} KiB`, `${Math.round(unusedOf("ist", scenario))} KiB`, formatChange(unusedOf("ist", scenario) / unusedOf("war", scenario) - 1), "sinkt"]);
  details.push(startTable(comparisons), `Hauptwert des Start-Hillclimbs: ${startScore(comparisons).toLocaleString("de-DE", { maximumFractionDigits: 3 })} (unter 1 ist schneller)`);
}

for (const directory of [WORK, BUILDS]) mkdirSync(directory, { recursive: true });
const merged = list("starts");
let title = "Zusammengeführte Startmessungen";
if (process.argv.includes("--aufzeichnen")) {
  await record();
  process.exit();
}
if (merged) {
  reportStarts(merged.map((file) => JSON.parse(readFileSync(file, "utf8")) as StartMeasurement));
} else {
  const war = git("rev-parse", "--short=8", argument("war") ?? REBUILD_START);
  title = `War: ${war}, Ist: ${git("rev-parse", "--short=8", "HEAD")}${git("status", "--porcelain", "--", "apps", "packages") ? " mit offenen Änderungen" : ""}`;
  const variants = { war: path.join(BUILDS, `dist-${war}`), ist: path.join(BUILDS, "dist-ist") };
  const buildWar = parts.has("start") && !existsSync(path.join(variants.war, "index.html"));
  if (buildWar || parts.has("daten") || parts.has("touch")) await withCheckout(war, async (before) => {
    if (buildWar) build(before, variants.war);
    if (parts.has("daten")) {
      // Other work on the computer only ever slows a run down, so the faster of two counts.
      const runs = [before, ROOT, ROOT, before].map(localData);
      const [first, second] = [[runs[0], runs[3]], [runs[1], runs[2]]].map((pair) => ({ catalogPullMs: Math.min(...pair.map((run) => run.catalogPullMs)), batchMs: Math.min(...pair.map((run) => run.batchMs)) }));
      seconds("Erste Synchronisation, 50.000 Karten, lokaler Anteil", first.catalogPullMs, second.catalogPullMs, "mit Netz ≤ 8 s");
      seconds("Langsamste Aktion auf 1.000 Karten", first.batchMs, second.batchMs, "≤ 1 s");
    }
    if (parts.has("touch")) {
      const [first, second] = [await smallTargetScreens(before), await smallTargetScreens(ROOT)];
      rows.push(["Ansichten mit Touchzielen unter 44 px", `${first.small.length} von ${first.total}`, `${second.small.length} von ${second.total}`, "", "0"]);
      if (second.small.length) details.push(`Zu kleine Touchziele: ${second.small.join(", ")}`);
    }
  });
  if (parts.has("start")) {
    build(ROOT, variants.ist);
    const measurement = await measureStarts({ variants, runs: Number(argument("runs") ?? 3), networks: list("netze") as StartNetworkId[] | undefined, scenarios: list("arten") as StartScenarioId[] | undefined });
    writeFileSync(argument("json") ?? path.join(WORK, "starts.json"), JSON.stringify(measurement));
    reportStarts([measurement]);
  }
}

console.log([title, "", ...[["Messwert", "War", "Ist", "Änderung", "Ziel"], ["---", "---", "---", "---", "---"], ...rows].map((cells) => `| ${cells.join(" | ")} |`), ...details.flatMap((detail) => ["", detail])].join("\n"));
