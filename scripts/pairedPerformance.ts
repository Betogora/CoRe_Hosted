import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

// Misst alle Varianten abwechselnd auf demselben Runner gegen denselben Supabase-Stack.
export async function runPairedPerformance(env: NodeJS.ProcessEnv) {
  const variants = (process.env.CORE_PERF_VARIANTS ?? "").split(",").filter(Boolean);
  const rounds = Number(process.env.CORE_PERF_ROUNDS ?? 2);
  const root = process.cwd();
  const vite = path.join(root, "node_modules", "vite", "bin", "vite.js");
  const playwright = path.join(root, "node_modules", "@playwright", "test", "cli.js");
  mkdirSync(path.join(root, "test-results", "paired"), { recursive: true });
  for (const name of variants) {
    const dir = path.join(root, "..", "variants", name);
    const viteBin = existsSync(path.join(dir, "node_modules", "vite", "bin", "vite.js")) ? path.join(dir, "node_modules", "vite", "bin", "vite.js") : vite;
    const built = spawnSync(process.execPath, [viteBin, "build", "--mode", "e2e", "--logLevel", "error"], { cwd: dir, env, stdio: "inherit" });
    if (built.status !== 0) throw new Error(`Build ${name} fehlgeschlagen`);
    cpSync(path.join(dir, "dist"), path.join(root, "perf-dists", name), { recursive: true });
    console.log(`Variante ${name} gebaut`);
  }
  for (let round = 1; round <= rounds; round += 1) {
    const order = round % 2 === 1 ? variants : [...variants].reverse();
    for (const name of order) {
      rmSync(path.join(root, "dist"), { recursive: true, force: true });
      cpSync(path.join(root, "perf-dists", name), path.join(root, "dist"), { recursive: true });
      const output = path.join(root, "test-results", "performance.json");
      rmSync(output, { force: true });
      const measured = spawnSync(process.execPath, [playwright, "test", "--config=playwright.performance.config.ts"], { cwd: root, env, stdio: "inherit" });
      if (existsSync(output)) cpSync(output, path.join(root, "test-results", "paired", `${name}-${round}.json`));
      console.log(`Variante ${name}, Runde ${round}: Exit ${measured.status}`);
    }
  }
}
