import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createLocalE2ERuntimeEnvironment,
  createLocalPrivilegedTestEnvironment,
  parseSupabaseStatusEnvironment,
  provisionLocalE2EAccounts,
} from "./localE2EEnvironment.ts";
import { synchronizeDatabaseTypes } from "./databaseTypes.ts";
import { affectedE2ESpecs, shardSelection } from "./affectedE2ESpecs.ts";
import { runPairedPerformance } from "./pairedPerformance.ts";

const SUPABASE_CLI_PATH = path.join(process.cwd(), "node_modules", "supabase", "dist", "supabase.js");
const PLAYWRIGHT_CLI_PATH = path.join(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
const TSX_CLI_PATH = path.join(process.cwd(), "node_modules", "tsx", "dist", "cli.mjs");
const NPM_CLI_PATH = String(process.env.npm_execpath ?? "").trim();
const OWNERSHIP_RLS_TEST_NAME = "ownership-smoke.test.ts";
const GOLDEN_E2E_TAG = "@golden-e2e";
const BETA_CORE_TAG = "@beta-core";
const GATES = ["pr", "golden", "beta", "core-rls", "rls", "release", "affected", "performance", "paired-performance"] as const;
type LocalGate = (typeof GATES)[number];
const RLS_TEST_PATHS = readdirSync(path.join(process.cwd(), "tests", "rls"))
  .filter((fileName) => fileName.endsWith(".test.ts"))
  .sort()
  .map((fileName) => path.join(process.cwd(), "tests", "rls", fileName));

interface CommandOptions {
  capture?: boolean;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

interface CommandResult {
  stdout: string;
  stderr: string;
}

function runSupabase(args: string[], options: CommandOptions = {}): Promise<CommandResult> {
  return runCommand(process.execPath, [SUPABASE_CLI_PATH, ...args], options);
}

function runCommand(command: string, args: readonly string[], { capture = false, env = process.env, timeoutMs = 0 }: CommandOptions = {}): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: process.cwd(),
      env,
      shell: false,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timeout = timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          child.kill();
        }, timeoutMs)
      : null;

    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      if (timeout) clearTimeout(timeout);
      reject(error);
    });
    child.once("close", (code, signal) => {
      if (timeout) clearTimeout(timeout);
      if (timedOut) {
        reject(new Error(`${command} ${args.join(" ")} hat nach ${timeoutMs} ms nicht geantwortet.`));
        return;
      }
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      const detail = capture ? `\n${stderr || stdout}`.trimEnd() : "";
      reject(new Error(`${command} ${args.join(" ")} ist fehlgeschlagen (${signal ?? `Exit ${code}`}).${detail}`));
    });
  });
}

async function stopLocalSupabase() {
  try {
    await runSupabase(["stop"], { timeoutMs: 60_000 });
  } catch (error) {
    console.error(`Lokaler Supabase-Stack konnte nicht automatisch gestoppt werden: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function stopOrphanedLocalViteServers() {
  if (process.platform !== "win32") return;
  const script = [
    "$workspace = [IO.Path]::GetFullPath($env:CORE_E2E_WORKSPACE).TrimEnd('\\')",
    "$ports = 5190,5191",
    "$owners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in $ports } | Select-Object -ExpandProperty OwningProcess -Unique",
    "foreach ($ownerPid in $owners) {",
    "  $process = Get-CimInstance Win32_Process -Filter \"ProcessId = $ownerPid\" -ErrorAction SilentlyContinue",
    "  if (-not $process) { continue }",
    "  $command = [string]$process.CommandLine",
    "  if (-not $command.Contains($workspace) -or $command -notmatch 'node_modules[\\\\/].*(?:vite[\\\\/]bin[\\\\/]vite\\.js|[\\\\/]vite(?:\\.cmd)?(?:\\s|$))') { continue }",
    "  $children = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ParentProcessId -eq $ownerPid }",
    "  foreach ($child in $children) { Stop-Process -Id $child.ProcessId -Force -ErrorAction SilentlyContinue }",
    "  Stop-Process -Id $ownerPid -Force -ErrorAction SilentlyContinue",
    "}",
  ].join("; ");
  await runCommand("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, CORE_E2E_WORKSPACE: process.cwd() },
    timeoutMs: 10_000,
  });
}

function specPaths(names: readonly string[]) {
  return names.map((name) => `tests/e2e/${name}.spec.ts`);
}

async function changedFiles() {
  const git = (args: string[]) => runCommand("git", args, { capture: true }).then(({ stdout }) => stdout.split(/\r?\n/).filter(Boolean));
  const [base] = await git(["merge-base", "origin/main", "HEAD"]);
  return [...await git(["diff", "--name-only", base]), ...await git(["ls-files", "--others", "--exclude-standard"])];
}

function startLocalSupabase() {
  console.log("Lokalen Supabase-Stack starten …");
  return runSupabase([
    "start",
    "--exclude",
    "edge-runtime,imgproxy,logflare,postgres-meta,realtime,studio,supavisor,vector",
  ], {
    capture: true,
    // `--exclude realtime` still pulls Realtime and runs its schema job on a fresh volume (about 12 s in CI).
    env: { ...process.env, SUPABASE_REALTIME_ENABLED: "false" },
  });
}

function runCatalogE2E() {
  console.log("Katalogflows ohne Supabase parallel ausführen …");
  return runCommand(process.execPath, [PLAYWRIGHT_CLI_PATH, "test", "--config=playwright.catalog.config.ts"]);
}

export async function runLocalE2E(playwrightArguments: string[] = []) {
  const supabaseOnly = playwrightArguments.includes("--supabase-only");
  const gateArgument = playwrightArguments.find((argument) => argument.startsWith("--gate="));
  const gate = (gateArgument?.slice("--gate=".length) ?? "release") as LocalGate;
  if (!GATES.includes(gate)) throw new Error(`Unbekanntes lokales Testgate: ${gate}.`);
  const forwardedPlaywrightArguments = playwrightArguments.filter((argument) => argument !== "--supabase-only" && !argument.startsWith("--gate="));
  const runCoreRls = gate === "pr" || gate === "beta" || gate === "core-rls";
  const runGoldenE2E = gate === "pr" || gate === "golden";
  const runBetaE2E = gate === "beta";
  const runPerformance = gate === "performance";
  const runPairedPerformanceGate = gate === "paired-performance";
  const shard = gate === "affected" && process.env.CORE_E2E_SHARD ? Number(process.env.CORE_E2E_SHARD) : null;
  const affected = gate === "affected" ? shardSelection(affectedE2ESpecs(await changedFiles()), shard) : null;
  const runFullE2E = gate === "release" || affected?.full === true;
  const primaryShard = affected?.primary ?? true;
  const runFullRls = gate === "rls" || gate === "release" || Boolean(affected?.rls);
  const affectedSupabaseSpecs = affected?.specs ?? [];
  if (affected) {
    const scope = shard === null ? "" : ` (Shard ${shard})`;
    console.log(affected.full && !affected.specs
      ? "Gemeinsame Infrastruktur oder nicht zugeordneter Produktcode geändert: vollständige Browser- und RLS-Suite ausführen …"
      : `Betroffene Browserflows mit Supabase${scope}: ${affectedSupabaseSpecs.join(", ") || "keine"}${affected.rls ? "; vollständige RLS-Suite" : ""}`);
  }
  const needsSupabase = !affected || runFullRls || affectedSupabaseSpecs.length > 0;

  if (needsSupabase) {
    try {
      await runCommand("docker", ["info", "--format", "{{.ServerVersion}}"], { capture: true, timeoutMs: 30_000 });
    } catch {
      throw new Error("Docker Desktop läuft nicht. Starte Docker Desktop und führe den Befehl danach erneut aus.");
    }
  }
  // CI starts the stack while Chromium installs; the later start finds it running and returns at once.
  if (supabaseOnly) {
    if (needsSupabase) await startLocalSupabase();
    return;
  }
  // In pull requests the required job `catalog-e2e` runs the catalog flows.
  if (gate === "release" && forwardedPlaywrightArguments.length === 0) await runCatalogE2E();
  if (!needsSupabase) return;

  let supabaseStartAttempted = false;
  let typeCheck: Promise<void> | undefined;
  try {
    supabaseStartAttempted = true;
    await startLocalSupabase();
    // `supabase start` migrates and seeds only a fresh database, which a CI runner always has.
    if (!process.env.CI) {
      console.log("Ausstehende lokale Migrationen anwenden …");
      await runSupabase(["migration", "up", "--local"]);
      await runSupabase(["db", "query", "--local", "--file", "supabase/seed.sql"], { capture: true });
    }

    if (primaryShard) {
      console.log("Versionierte Supabase-Datenbanktypen prüfen …");
      // `gen types` starts postgres-meta (about 11 s) and only reads the migrated schema, so the RLS suite runs meanwhile.
      typeCheck = synchronizeDatabaseTypes({ mode: "check" });
      // Awaited below; without a handler an early rejection would end the process as unhandled.
      typeCheck.catch(() => {});
    }

    const { stdout } = await runSupabase(["status", "--output-format", "json"], {
      capture: true,
    });
    const statusEnvironment = parseSupabaseStatusEnvironment(stdout);
    const testEnvironment = createLocalE2ERuntimeEnvironment(statusEnvironment, process.env);
    const privilegedTestEnvironment = createLocalPrivilegedTestEnvironment(statusEnvironment, process.env);

    console.log("Bestätigte lokale Auth-/RLS-Testaccounts provisionieren …");
    await provisionLocalE2EAccounts(privilegedTestEnvironment);

    console.log(`Lokales Produktgate „${gate}“ ausführen …`);
    if (primaryShard) {
      console.log("Supabase-Schema, RLS-Policies und Foreign Keys prüfen …");
      await runSupabase(["db", "query", "--local", "--file", "supabase/verify_schema_v1.sql"], {
        capture: true,
      });
    }

    if (runCoreRls || runFullRls) {
      const rlsTestPaths = runCoreRls
        ? RLS_TEST_PATHS.filter((filePath) => path.basename(filePath) === OWNERSHIP_RLS_TEST_NAME)
        : RLS_TEST_PATHS;
      if (rlsTestPaths.length === 0) throw new Error(`Der Kern-RLS-Smoke ${OWNERSHIP_RLS_TEST_NAME} fehlt.`);
      console.log(runCoreRls
        ? "Vertrag Kern-RLS: Account-Isolation, anon-Sperre, Foreign Keys und Storage-Ownership prüfen …"
        : "Vollständige Nutzer-A/Nutzer-B/anon- und Zwei-Geräte-RLS-Suite ausführen …");
      await runCommand(process.execPath, [TSX_CLI_PATH, "--test", "--test-concurrency=1", ...rlsTestPaths], {
        env: { ...privilegedTestEnvironment, CORE_RLS_GATE: runCoreRls ? "core" : "release" },
      });
    }

    await typeCheck;

    if (runPerformance) {
      console.log("Production-Build für die kontrollierte Startmessung erzeugen …");
      if (!NPM_CLI_PATH) throw new Error("Der npm-CLI-Pfad fehlt für den Performance-Build.");
      await runCommand(process.execPath, [NPM_CLI_PATH, "run", "build", "--", "--mode", "e2e"], {
        env: testEnvironment,
      });
      await stopOrphanedLocalViteServers();
      console.log("Vier Startkontexte und den 4G-Preload mit je zehn gedrosselten Chromium-Läufen messen …");
      await runCommand(process.execPath, [PLAYWRIGHT_CLI_PATH, "test", "--config=playwright.performance.config.ts"], {
        env: testEnvironment,
      });
      console.log("100k-Karten-/1m-Review-Statistikbenchmark ausführen …");
      await runCommand(process.execPath, [NPM_CLI_PATH, "run", "benchmark:statistics"], {
        env: testEnvironment,
      });
    } else if (runPairedPerformanceGate) {
      await stopOrphanedLocalViteServers();
      runPairedPerformance(testEnvironment);
    } else if (runGoldenE2E || runBetaE2E || runFullE2E || affectedSupabaseSpecs.length) {
      console.log(runBetaE2E
        ? "Beta-Core-Verträge einschließlich Auth, Medien, Import und Konflikten ausführen …"
        : runGoldenE2E
        ? "Golden-E2E-Produktverträge gegen lokales Supabase ausführen …"
        : "Vollständige Playwright-Suite einschließlich Medien- und Sync-Pfaden ausführen …");
      const selectedTag = runBetaE2E ? BETA_CORE_TAG : GOLDEN_E2E_TAG;
      const selectedArguments = runGoldenE2E || runBetaE2E
        ? ["--grep", selectedTag, ...forwardedPlaywrightArguments]
        : [...specPaths(affectedSupabaseSpecs), ...forwardedPlaywrightArguments];
      await stopOrphanedLocalViteServers();
      await runCommand(process.execPath, [PLAYWRIGHT_CLI_PATH, "test", ...selectedArguments], {
        env: { ...testEnvironment, CORE_E2E_GATE: runFullE2E ? "release" : gate },
      });
      if (runFullE2E && primaryShard && forwardedPlaywrightArguments.length === 0) {
        console.log("E-Mail-/Passwort-Beta-Artefakt im selben Supabase-Lauf prüfen …");
        await runCommand(process.execPath, [PLAYWRIGHT_CLI_PATH, "test", "--project=auth-gate-chromium", "--grep", BETA_CORE_TAG, "--no-deps"], {
          env: { ...testEnvironment, CORE_E2E_GATE: "beta" },
        });
      }
    }
  } finally {
    // CI discards the runner anyway; stopping took about 11 s per job.
    if (supabaseStartAttempted && !process.env.CI) {
      // After an earlier failure `gen types` may still hold postgres-meta, which would make the stop fail instead.
      await typeCheck?.catch(() => {});
      console.log("Lokalen Supabase-Stack stoppen …");
      await stopLocalSupabase();
    }
  }
}

async function main() {
  try {
    await runLocalE2E(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
