import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { pairedSummary, type PairedRunner } from "#web/pairedPerformance.ts";

const VARIANTS = ["basis", "vergleich"] as const;
/** `.github/workflows/paired-performance.yml` checks out both refs here, each with its own dependencies. */
const VARIANT_ROOT = path.join(process.cwd(), "..", "variants");
const RESULTS = path.join(process.cwd(), "test-results", "paired");

/** Commits before the monorepo keep the web app in the repository root. */
export const webRoot = (directory: string) => existsSync(path.join(directory, "apps", "web")) ? path.join("apps", "web") : ".";

/**
 * Builds both variants, then measures them in turns on this runner against the same Supabase stack: separate runs
 * on separate runners differed by up to 45 %. Every second round starts with the other variant.
 */
export function runPairedPerformance(env: NodeJS.ProcessEnv, rounds = Number(env.CORE_PERF_ROUNDS ?? 3)) {
  const root = process.cwd();
  const playwright = path.join(root, "node_modules", "@playwright", "test", "cli.js");
  mkdirSync(RESULTS, { recursive: true });
  for (const name of VARIANTS) {
    const directory = path.join(VARIANT_ROOT, name);
    const built = spawnSync(process.execPath, [path.join(directory, "node_modules", "vite", "bin", "vite.js"), "build", webRoot(directory), "--mode", "e2e", "--logLevel", "error"], { cwd: directory, env, stdio: "inherit" });
    if (built.status !== 0) throw new Error(`Build der Variante ${name} fehlgeschlagen.`);
  }
  for (let round = 1; round <= rounds; round += 1) {
    for (const name of round % 2 === 1 ? VARIANTS : [...VARIANTS].reverse()) {
      rmSync(path.join(root, "dist"), { recursive: true, force: true });
      cpSync(path.join(VARIANT_ROOT, name, "dist"), path.join(root, "dist"), { recursive: true });
      const output = path.join(root, "test-results", "performance.json");
      rmSync(output, { force: true });
      const measured = spawnSync(process.execPath, [playwright, "test", "--config=playwright.performance.config.ts"], { cwd: root, env, stdio: "inherit" });
      if (measured.status !== 0 || !existsSync(output)) throw new Error(`Messung der Variante ${name} in Runde ${round} fehlgeschlagen.`);
      cpSync(output, path.join(RESULTS, `${name}-${round}.json`));
      console.log(`Variante ${name}, Runde ${round} gemessen.`);
    }
  }
}

/** One folder per runner, each holding the `<variant>-<round>.json` files of `runPairedPerformance`. */
function readRunners(directory: string): PairedRunner[] {
  return readdirSync(directory, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => {
    const files = readdirSync(path.join(directory, entry.name));
    const artifacts = (name: string) => files.filter((file) => file.startsWith(`${name}-`) && file.endsWith(".json"))
      .map((file) => JSON.parse(readFileSync(path.join(directory, entry.name, file), "utf8")) as unknown);
    return { basis: artifacts("basis"), vergleich: artifacts("vergleich") };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const directory = process.argv[2];
  if (!directory) throw new Error("Aufruf: tsx scripts/pairedPerformance.ts <Ordner mit einem Unterordner je Runner>");
  console.log(pairedSummary(readRunners(directory)));
}
