import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createSecureServer, type Http2SecureServer, type Http2ServerRequest, type Http2ServerResponse } from "node:http2";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { promisify } from "node:util";
import { brotliCompress, constants, gunzipSync, gzipSync } from "node:zlib";
import { chromium, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { LOCAL_STARTS, sequentialSteps, unusedShare, START_NETWORKS, START_SCENARIOS, type StartNetworkId, type StartRun, type StartScenarioId } from "#web/startMatrix.ts";

/** The app is built with this address; the replaying cloud answers on it. */
export const CLOUD_PORT = 5198;
export const CLOUD_ENVIRONMENT = { VITE_SUPABASE_URL: `https://localhost:${CLOUD_PORT}`, VITE_SUPABASE_PUBLISHABLE_KEY: "startmessung", VITE_ENABLE_MAGIC_LINK: "" };
const RECORDING = path.join(import.meta.dirname, "..", "tests", "performance", "start-cloud.json.gz");
/** A request to the production project takes about this long on the server, on top of the network. */
const CLOUD_ANSWER_MS = 60;
const CPU_SLOWDOWN = 4;
const LOGIN_TYPING_MS = 4_000;
const REOPEN_AFTER_MS = 1_000;

interface RecordedAnswer { status: number; type: string; body: string }
type Recording = Record<string, RecordedAnswer>;

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".wasm": "application/wasm" };

/** HTTP/2 needs TLS; the throwaway certificate is only accepted by the measuring browser. */
function certificate() {
  const directory = mkdtempSync(path.join(os.tmpdir(), "core-start-"));
  const gitOpenssl = path.join(process.env.ProgramFiles ?? "", "Git", "usr", "bin", "openssl.exe");
  try {
    const [key, cert] = [path.join(directory, "key.pem"), path.join(directory, "cert.pem")];
    execFileSync(process.platform === "win32" && existsSync(gitOpenssl) ? gitOpenssl : "openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost", "-keyout", key, "-out", cert], { stdio: "ignore" });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Trusting this one key, unlike ignoring certificate errors, lets Chromium keep the answers in its cache. */
function launch({ cert }: ReturnType<typeof certificate>) {
  const key = createHash("sha256").update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" })).digest("base64");
  return chromium.launch({ args: [`--ignore-certificate-errors-spki-list=${key}`] });
}

function listen(server: Http2SecureServer, port: number) {
  return new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  });
}

/** Serves a build as Vercel does: HTTP/2, Brotli, immutable assets, the shell for every route. */
async function serveBuild(directory: string, tls: ReturnType<typeof certificate>) {
  const files = new Map<string, { body: Buffer; type: string }>();
  const scriptSizes = new Map<string, number>();
  await Promise.all(readdirSync(directory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(async (entry) => {
    const file = path.join(entry.parentPath, entry.name);
    const extension = path.extname(entry.name);
    const raw = readFileSync(file);
    const body = extension === ".woff2" ? raw : await promisify(brotliCompress)(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
    const pathname = `/${path.relative(directory, file).replaceAll("\\", "/")}`;
    if (extension === ".js") scriptSizes.set(pathname, gzipSync(raw).length);
    files.set(pathname, { body, type: TYPES[extension] ?? "application/octet-stream" });
  }));
  const server = createSecureServer(tls, (request: Http2ServerRequest, response: Http2ServerResponse) => {
    const pathname = new URL(request.url, "https://localhost").pathname;
    const file = files.get(pathname) ?? (path.extname(pathname) ? undefined : files.get("/index.html"));
    if (!file) { response.writeHead(404).end(); return; }
    response.writeHead(200, {
      "content-type": file.type,
      ...(file.type === "font/woff2" ? {} : { "content-encoding": "br" }),
      "cache-control": pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : pathname.startsWith("/fonts/") ? "public, max-age=604800" : "no-cache",
    });
    response.end(file.body);
  });
  return { server, scriptSizes };
}

function requestKey(method: string, url: URL, body: string) {
  const cursor = url.pathname.endsWith("/pull_account_catalog_delta") ? `#${createHash("sha1").update(body).digest("hex").slice(0, 8)}` : "";
  return `${method} ${url.pathname}${cursor}`;
}

function startCloud(tls: ReturnType<typeof certificate>, recording: Recording, upstream: string | null, missing = new Set<string>()) {
  return createSecureServer({ ...tls, allowHTTP1: true }, (request: Http2ServerRequest, response: Http2ServerResponse) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": String(request.headers["access-control-request-headers"] ?? "*"), "access-control-allow-methods": "*", "access-control-expose-headers": "*" };
    if (request.method === "OPTIONS") { response.writeHead(200, cors).end(); return; }
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => void (async () => {
      const url = new URL(request.url, `https://localhost:${CLOUD_PORT}`);
      const body = Buffer.concat(chunks).toString("utf8");
      const key = requestKey(request.method, url, body);
      if (upstream) {
        const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !name.startsWith(":") && !["host", "origin", "referer", "accept-encoding", "content-length"].includes(name))) as Record<string, string>;
        const answer = await fetch(`${upstream}${request.url}`, { method: request.method, headers, body: request.method === "GET" ? undefined : body });
        recording[key] ??= { status: answer.status, type: answer.headers.get("content-type") ?? "application/json", body: await answer.text() };
      }
      const answer = recording[key];
      if (!upstream) await new Promise((resolve) => setTimeout(resolve, CLOUD_ANSWER_MS));
      if (!answer) missing.add(key);
      const empty = !answer || answer.status === 204 || answer.status === 201 && !answer.body;
      response.writeHead(answer?.status ?? 404, { ...cors, "content-type": answer?.type ?? "application/json", ...(empty ? {} : { "content-encoding": "gzip" }) });
      if (empty) response.end();
      else response.end(gzipSync(answer.body));
    })().catch((error: unknown) => { console.error(error); response.writeHead(500, cors).end(); }));
  });
}

const base64Url = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

function session(recording: Recording) {
  const user = JSON.parse(recording["GET /auth/v1/user"].body) as { id: string };
  const now = Math.floor(Date.now() / 1_000);
  const token = [base64Url({ alg: "HS256", typ: "JWT" }), base64Url({ sub: user.id, aud: "authenticated", role: "authenticated", iat: now, exp: now + 86_400 }), "startmessung"].join(".");
  return { access_token: token, token_type: "bearer", expires_in: 86_400, expires_at: now + 86_400, refresh_token: "startmessung", user };
}

/**
 * Notes the first frame that shows the login form and the first one with the opened screen, in every build alike.
 * As text, because tsx adds a helper to named functions that the page does not have.
 */
const WATCH_READINESS = `if (window.top === window) {
  const seen = window.__coreStart = {};
  const visible = (selector) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return Boolean(box?.width && box.height);
  };
  const look = () => {
    if (!seen.login && visible('form input[name="email"]')) seen.login = performance.now();
    if (!seen.app && visible('section[aria-label="Seiteninhalt"] [data-screen-heading]')) seen.app = performance.now();
    if (!seen.app) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}`;

async function throttled(context: BrowserContext, network: StartNetworkId, offline: boolean) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const open = new Map<string, { url: string; start: number }>();
  const requests: Array<{ url: string; start: number; end: number; bytes: number }> = [];
  cdp.on("Network.requestWillBeSent", ({ requestId, timestamp, request }) => { if (request.url.startsWith("https:")) open.set(requestId, { url: request.url, start: timestamp }); });
  cdp.on("Network.loadingFinished", ({ requestId, timestamp, encodedDataLength }) => {
    const request = open.get(requestId);
    // Answers from a cache transfer nothing and cost no round trip.
    if (request && encodedDataLength > 0) requests.push({ ...request, end: timestamp, bytes: encodedDataLength });
  });
  await cdp.send("Network.enable");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: CPU_SLOWDOWN });
  const { latencyMs, bytesPerSecond } = START_NETWORKS[network];
  await cdp.send("Network.emulateNetworkConditions", { offline, latency: offline ? 0 : latencyMs, downloadThroughput: offline ? 0 : bytesPerSecond, uploadThroughput: offline ? 0 : bytesPerSecond / 4 });
  return { page, requests };
}

async function readiness(page: Page, key: "login" | "app") {
  const handle = await page.waitForFunction((name) => (window as unknown as { __coreStart?: Record<string, number> }).__coreStart?.[name], key, { timeout: 20_000 });
  return Number(await handle.jsonValue());
}

async function measured(context: BrowserContext, scriptSizes: ReadonlyMap<string, number>, origin: string, network: StartNetworkId, scenario: StartScenarioId, coverage = false) {
  const { page, requests } = await throttled(context, network, scenario === "offline");
  if (coverage) await page.coverage.startJSCoverage();
  let readyMs: number;
  let from = 0;
  await page.goto(origin, { waitUntil: "commit" });
  if (scenario === "anmeldung" || scenario === "erste-anmeldung") {
    readyMs = await readiness(page, "login");
    if (scenario === "erste-anmeldung") {
      await page.waitForTimeout(LOGIN_TYPING_MS);
      from = requests.length;
      const submitted = await page.evaluate(() => {
        for (const [name, value] of [["email", "start@core.invalid"], ["password", "startmessung"]]) {
          const input = document.querySelector<HTMLInputElement>(`form input[name="${name}"]`)!;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        return new Promise<number>((resolve) => { setTimeout(() => {
          const now = performance.now();
          document.querySelector<HTMLButtonElement>('form button[type="submit"]')!.click();
          resolve(now);
        }, 50); });
      });
      readyMs = await readiness(page, "app") - submitted;
    }
  } else {
    readyMs = await readiness(page, "app");
  }
  const until = requests.slice(from);
  const scripts = coverage ? await page.coverage.stopJSCoverage() : [];
  await page.close();
  return {
    scriptKib: until.reduce((sum, { url }) => sum + (scriptSizes.get(new URL(url).pathname) ?? 0), 0) / 1_024,
    readyMs, kib: until.reduce((sum, request) => sum + request.bytes, 0) / 1_024, steps: sequentialSteps(until),
    unusedKib: scripts.reduce((sum, { url, source, functions }) => sum + (scriptSizes.get(new URL(url).pathname) ?? 0) * unusedShare(source?.length ?? 0, functions), 0) / 1_024,
  };
}

/** A device that has started before: local data and caches are filled, so the next start only has to open them. */
async function visited(browser: Browser, recording: Recording, origin: string, serviceWorkers: "allow" | "block") {
  const context = await signedIn(browser, recording, origin, serviceWorkers);
  const page = await context.newPage();
  await page.goto(origin);
  await page.waitForFunction(() => performance.getEntriesByName("core:cloud_sync_ready", "mark").length > 0, undefined, { timeout: 20_000 });
  if (serviceWorkers === "allow") {
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller) && performance.getEntriesByName("core:cloud_sync_ready", "mark").length > 0, undefined, { timeout: 20_000 });
  }
  await page.waitForTimeout(1_500);
  await page.close();
  return context;
}

async function fresh(browser: Browser, serviceWorkers: "allow" | "block" = "block") {
  const context = await browser.newContext({ serviceWorkers, viewport: { width: 390, height: 844 } });
  await context.addInitScript({ content: WATCH_READINESS });
  return context;
}

async function signedIn(browser: Browser, recording: Recording, origin: string, serviceWorkers: "allow" | "block" = "block") {
  const context = await fresh(browser, serviceWorkers);
  await context.addInitScript(({ value, host }) => { if (location.origin === host && window.top === window) localStorage.setItem("sb-localhost-auth-token", value); }, { value: JSON.stringify(session(recording)), host: origin });
  return context;
}

export interface StartMatrixOptions {
  /** Variant name → directory of its build, made with `CLOUD_ENVIRONMENT`. */
  variants: Record<string, string>;
  runs: number;
  networks?: StartNetworkId[];
  scenarios?: StartScenarioId[];
}

export interface StartMeasurement {
  runs: StartRun[];
  /** Scripts loaded but not run until the start was usable, gzip KiB. */
  unused: Array<{ variant: string; scenario: StartScenarioId; kib: number }>;
}

/** Measures the variants in turns, so a slower moment of the computer meets both. */
export async function measureStarts({ variants, runs, networks = Object.keys(START_NETWORKS) as StartNetworkId[], scenarios = Object.keys(START_SCENARIOS) as StartScenarioId[] }: StartMatrixOptions): Promise<StartMeasurement> {
  const recording = JSON.parse(gunzipSync(readFileSync(RECORDING)).toString("utf8")) as Recording;
  recording["POST /auth/v1/token"] = { status: 200, type: "application/json", body: JSON.stringify(session(recording)) };
  const tls = certificate();
  const missing = new Set<string>();
  const cloud = startCloud(tls, recording, null, missing);
  const servers = await Promise.all(Object.entries(variants).map(async ([name, directory]) => ({ name, ...await serveBuild(directory, tls) })));
  const browser = await launch(tls);
  const results: StartRun[] = [];
  const unused: StartMeasurement["unused"] = [];
  try {
    await listen(cloud, CLOUD_PORT);
    const origins = await Promise.all(servers.map(async ({ name, server, scriptSizes }) => ({ name, scriptSizes, origin: `https://localhost:${await listen(server, 0)}` })));
    for (const scenario of scenarios) {
      const kept = new Map<string, BrowserContext>();
      if (scenario === "wiederkehrend" || scenario === "ohne-service-worker" || scenario === "offline") {
        for (const { name, origin } of origins) kept.set(name, await visited(browser, recording, origin, scenario === "ohne-service-worker" ? "block" : "allow"));
      }
      const start = async ({ name, origin, scriptSizes }: (typeof origins)[number], network: StartNetworkId, coverage: boolean) => {
        const context = kept.get(name) ?? await (scenario === "neues-geraet" ? signedIn(browser, recording, origin) : fresh(browser));
        // The throttling of `throttled` reaches the page only, not its service worker.
        if (scenario === "offline") await context.setOffline(true);
        const { unusedKib, ...values } = await measured(context, scriptSizes, origin, network, scenario, coverage);
        if (!kept.has(name)) await context.close();
        // Nobody reopens a closed tab within milliseconds; its worker would still hold the database then.
        else await pause(REOPEN_AFTER_MS);
        if (coverage) unused.push({ variant: name, scenario, kib: unusedKib });
        else results.push({ variant: name, scenario, network, ...values });
      };
      // The first start of a scenario warms up browser and server, so it only tells which code ran.
      for (const variant of origins) await start(variant, "wlan", true);
      for (const network of LOCAL_STARTS.has(scenario) ? ["wlan"] as const : networks) {
        for (let run = 0; run < (LOCAL_STARTS.has(scenario) ? runs * networks.length : runs); run += 1) for (const variant of run % 2 ? [...origins].reverse() : origins) await start(variant, network, false);
      }
      for (const context of kept.values()) await context.close();
    }
    if (missing.size) throw new Error(`Keine aufgezeichnete Antwort für ${[...missing].join(", ")}; mit --aufzeichnen erneuern.`);
    return { runs: results, unused };
  } finally {
    await browser.close();
    for (const server of [cloud, ...servers.map(({ server }) => server)]) server.close();
  }
}

/** Records the answers a start needs from a running local Supabase; needed again only when their contract changes. */
export async function recordCloud(directory: string, upstream: string, account: { email: string; password: string }) {
  const recording: Recording = {};
  const tls = certificate();
  const cloud = startCloud(tls, recording, upstream);
  const { server: app } = await serveBuild(directory, tls);
  const browser = await launch(tls);
  try {
    await listen(cloud, CLOUD_PORT);
    const origin = `https://localhost:${await listen(app, 0)}`;
    const context = await fresh(browser);
    const page = await context.newPage();
    await page.goto(origin);
    await page.locator('input[name="email"]').fill(account.email);
    await page.locator('input[name="password"]').fill(account.password);
    await page.locator('form button[type="submit"]').click();
    await readiness(page, "app");
    for (let start = 0; start < 2; start += 1) {
      await page.waitForFunction(() => performance.getEntriesByName("core:cloud_sync_ready", "mark").length > 0, undefined, { timeout: 20_000 });
      await page.waitForTimeout(2_000);
      await page.reload();
    }
    await page.waitForTimeout(2_000);
    delete recording["POST /auth/v1/token"];
    writeFileSync(RECORDING, gzipSync(JSON.stringify(recording), { level: 9 }));
    return Object.entries(recording).map(([key, { status, body }]) => `${key} ${status} ${body.length}`);
  } finally {
    await browser.close();
    cloud.close();
    app.close();
  }
}
