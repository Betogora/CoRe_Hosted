import { readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, searchForWorkspaceRoot, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { FEATURE_CHUNKS_ELEMENT_ID } from "./src/appFeaturePreload.ts";
import { AUTH_REDIRECT_PARAMETER, STORED_SESSION_KEY } from "./src/startSession.ts";

const REPOSITORY = new URL("../../", import.meta.url);
const packageJson = JSON.parse(readFileSync(new URL("package.json", REPOSITORY), "utf8"));

/** The browser runs React's API on `preact/compat` (about 50 KiB gzip less at start); Node scripts and tests keep React. */
export const PREACT_COMPAT_ALIASES = [
  { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
  { find: /^react-dom$/, replacement: "preact/compat" },
  { find: /^react\/jsx(-dev)?-runtime$/, replacement: "preact/compat/jsx$1-runtime" },
  { find: /^react$/, replacement: "preact/compat" },
];

export function manualChunkForModule(moduleId = "") {
  const id = String(moduleId).replaceAll("\\", "/");
  if (/\/node_modules\/preact\//.test(id)) return "react-vendor";
  if (id.includes("/node_modules/@supabase/")) return "supabase-vendor";
  if (id.includes("/node_modules/ts-fsrs/")) return "scheduler-vendor";
  if (id.includes("/node_modules/xss/")) return "html-safety-vendor";
  if (/\/packages\/data\/src\/cloud(?:Repository|Queries|Rows|Conflicts|RevisionedWrites|ImportVerification)\.ts$/.test(id)) return "cloud-repository";
  // Rollup merges small shared modules into any chunk but a named one, and their screens would then load the KaTeX styles.
  if (/\/apps\/web\/src\/noteMathAssets\.ts$|\/node_modules\/katex\/dist\/(?:fonts\/|katex\.min\.css)/.test(id)) return "noteMathAssets";
  return undefined;
}

interface StartChunk {
  type: string;
  fileName: string;
  moduleIds?: string[];
  isEntry?: boolean;
  imports?: string[];
  viteMetadata?: { importedCss: Set<string> };
}

function chunkClosure<Chunk extends StartChunk>(chunks: Map<string, Chunk>, files: Iterable<string>, collected = new Set<string>()) {
  for (const file of files) {
    const chunk = chunks.get(file);
    if (!chunk || collected.has(file)) continue;
    collected.add(file);
    chunkClosure(chunks, chunk.imports ?? [], collected);
  }
  return collected;
}

const chunksByFile = <Chunk extends StartChunk>(bundle: Record<string, Chunk>) => new Map(Object.values(bundle).filter((chunk) => chunk.type === "chunk").map((chunk) => [chunk.fileName, chunk]));

/** `login` is the entry with its static imports, `app` what the app shell and the sign-in load on top of it. */
export function startFiles(bundle: Record<string, StartChunk>) {
  const chunks = chunksByFile(bundle);
  const isStart = (chunk: StartChunk) => (chunk.moduleIds ?? []).some((id) => /[\\/]src[\\/](?:App\.tsx|loginActions\.ts)$/.test(id));
  const login = chunkClosure(chunks, [...chunks.values()].filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
  const all = chunkClosure(chunks, [...chunks.values()].filter(isStart).map((chunk) => chunk.fileName), new Set(login));
  const app = [...all].filter((file) => !login.has(file));
  const cssOf = (files: Iterable<string>) => new Set([...files].flatMap((file) => [...chunks.get(file)?.viteMetadata?.importedCss ?? []]));
  const loginCss = cssOf(login);
  return { login: [...login], app, appCss: [...cssOf(app)].filter((file) => !loginCss.has(file)) };
}

/**
 * Lists the app's files in an inert template, so the login does not wait for them. A browser that probably holds a
 * session requests them at once: otherwise the entry would have to run before the first of them started loading. The
 * service worker finds them in the HTML too.
 */
export function startFileTags(bundle: Record<string, StartChunk>, base = "/", supabaseUrl = "") {
  const { app, appCss } = startFiles(bundle);
  const supabaseOrigin = URL.parse(supabaseUrl.trim())?.origin;
  return [
    // supabase-js sends no credentials, so the warmed connection must be the anonymous CORS one.
    ...(supabaseOrigin ? [`<link rel="preconnect" crossorigin href="${supabaseOrigin}">`] : []),
    `<template id="core-app-files">${[
      ...appCss.map((file) => `<link rel="preload" as="style" crossorigin href="${base}${file}">`),
      ...app.map((file) => `<link rel="modulepreload" crossorigin href="${base}${file}">`),
    ].join("")}</template>`,
    `<script>try{if(${AUTH_REDIRECT_PARAMETER}.test(location.search+location.hash)||Object.keys(localStorage).some(function(key){return ${STORED_SESSION_KEY}.test(key)}))document.head.append(document.getElementById("core-app-files").content)}catch(error){}</script>`,
  ].join("\n    ");
}

function listStartFiles(): Plugin {
  let base = "/";
  let supabaseUrl = "";
  return {
    name: "core-start-files",
    apply: "build",
    configResolved(config) {
      base = config.base;
      supabaseUrl = loadEnv(config.mode, config.envDir || config.root, "VITE_SUPABASE_URL").VITE_SUPABASE_URL ?? "";
    },
    transformIndexHtml: {
      order: "post",
      // Before the stylesheet: an inline script behind it would wait for its download.
      handler: (html, context) => context.bundle ? html.replace("</title>", () => `</title>\n    ${startFileTags(context.bundle as unknown as Record<string, StartChunk>, base, supabaseUrl)}`) : html,
    },
  };
}

interface FeatureChunk extends StartChunk {
  name?: string;
  dynamicImports?: string[];
  code?: string;
}

/** Largest single file a feature's sub-areas prefetch; heavier ones (PDF, charts, formulas) load only when used. */
export const FEATURE_PART_MAX_BYTES = 80_000;

/** The client downloads these files ahead without running them. */
export function featureChunkMap(bundle: Record<string, FeatureChunk>) {
  const chunks = chunksByFile(bundle);
  const closure = (files: Iterable<string>, collected?: Set<string>) => chunkClosure(chunks, files, collected);
  const dynamicImportsOf = (files: Iterable<string>) => [...files].flatMap((file) => chunks.get(file)?.dynamicImports ?? []);
  const { login, app } = startFiles(bundle);
  const start = new Set([...login, ...app]);
  return Object.fromEntries([...new Set(dynamicImportsOf(start))].filter((file) => !start.has(file)).map((file) => {
    // The start graph is loaded already; walking into it would add every screen it imports dynamically.
    const own = [...closure([file], new Set(start))].filter((ownFile) => !start.has(ownFile));
    const loaded = new Set([...start, ...own]);
    return [chunks.get(file)?.name ?? file, {
      files: own,
      parts: [...closure(dynamicImportsOf(own), new Set(loaded))].filter((part) => !loaded.has(part) && (chunks.get(part)?.code?.length ?? 0) <= FEATURE_PART_MAX_BYTES),
    }];
  }));
}

function listFeatureChunks(): Plugin {
  return {
    name: "core-feature-chunks",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (_html, context) => context.bundle ? [{
        tag: "script",
        attrs: { type: "application/json", id: FEATURE_CHUNKS_ELEMENT_ID },
        children: JSON.stringify(featureChunkMap(context.bundle as unknown as Record<string, FeatureChunk>)).replaceAll("<", "\\u003c"),
        injectTo: "body",
      }] : [],
    },
  };
}

/**
 * V8 otherwise compiles each function lazily on its first call, on the main thread; this compile hint (Chrome 136+)
 * compiles the start chunks eagerly while they stream in.
 */
function compileStartChunksEagerly(): Plugin {
  return {
    name: "core-compile-start-chunks",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const { login, app } = startFiles(bundle);
        for (const file of [...login, ...app]) {
          const chunk = bundle[file];
          if (chunk.type === "chunk") chunk.code = `//# allFunctionsCalledOnLoad\n${chunk.code}`;
        }
      },
    },
  };
}

/** `public/sw.js` reads this list to drop cached assets of older builds. */
function listBuildAssets(): Plugin {
  return {
    name: "core-build-assets",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const files = Object.keys(bundle).filter((file) => file.startsWith("assets/")).map((file) => `/${file}`).sort();
        this.emitFile({ type: "asset", fileName: "sw-assets.json", source: JSON.stringify(files) });
      },
    },
  };
}

export function resolveReleaseInfo({ version = packageJson.version } = {}) {
  return { version };
}

/**
 * `docs/*.html` are self-contained bundles from `docs:build`; Vite's HTML transform would re-process their inlined
 * styles and scripts (about 5 MB) on every request, which cost the catalog tests one to four seconds per page.
 */
function serveBuiltDocs(): Plugin {
  return {
    name: "core-built-docs",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0] ?? "";
        if (!/^\/docs\/[\w-]+\.html$/.test(path)) { next(); return; }
        readFile(fileURLToPath(new URL(`.${path}`, REPOSITORY))).then((html) => {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(html);
        }, () => next());
      });
    },
  };
}

/** The onboarding pages as text, assembled from their sources; empty while `VITE_ENABLE_ONBOARDING` is off. */
function onboardingViews(): Plugin {
  const PREFIX = "virtual:core-onboarding/";
  let enabled = false;
  return {
    name: "core-onboarding-views",
    configResolved(config) { enabled = config.env.VITE_ENABLE_ONBOARDING === "true"; },
    resolveId: (id) => id.startsWith(PREFIX) ? `\0${id}` : undefined,
    async load(id) {
      if (!id.startsWith(`\0${PREFIX}`)) return undefined;
      if (!enabled) return "export default '';";
      const { einzelansicht } = await import(new URL("entwuerfe/onboarding/build.mjs", REPOSITORY).href);
      return `export default ${JSON.stringify(einzelansicht(id.slice(PREFIX.length + 1)))};`;
    },
  };
}

function localAiRoutes(): Plugin {
  return {
    name: "core-local-ai-routes",
    apply: "serve",
    configResolved(config) {
      const local = loadEnv(config.mode, config.envDir || config.root, ["OPENROUTER_", "SUPABASE_", "VITE_SUPABASE_", "CORE_SERVER_KEY"]);
      for (const name of ["OPENROUTER_API_KEY", "CORE_SERVER_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"]) {
        if (process.env[name] === undefined && local[name] !== undefined) process.env[name] = local[name];
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0];
        if (path !== "/api/ai/summary" && path !== "/api/ai/card-variant" && path !== "/api/ai/card-help" && path !== "/api/ai/source-cards") { next(); return; }
        void server.ssrLoadModule(fileURLToPath(new URL(`.${path}.ts`, REPOSITORY))).then((module) => module.default(req, res)).catch(() => {
          if (res.writableEnded) return;
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.setHeader("Cache-Control", "private, no-store");
          res.end(JSON.stringify({ error: { code: "local_api_error", message: "Die lokale KI-Route konnte nicht geladen werden." } }));
        });
      });
    },
  };
}

export default defineConfig({
  envDir: fileURLToPath(REPOSITORY),
  // Ready-made modules; the dev server would otherwise bundle them while the first worker waits, then reload.
  optimizeDeps: { exclude: ["@journeyapps/wa-sqlite"] },
  cacheDir: process.env.CORE_VITE_CACHE_DIR ? resolve(process.env.CORE_VITE_CACHE_DIR) : undefined,
  build: {
    outDir: fileURLToPath(new URL("dist", REPOSITORY)),
    emptyOutDir: true,
    manifest: true,
    rollupOptions: {
      output: {
        manualChunks: manualChunkForModule,
        onlyExplicitManualChunks: true,
        // Icons and small helpers shared by a few screens would otherwise become files of a few hundred bytes each.
        experimentalMinChunkSize: 2_500,
      },
    },
  },
  define: {
    __CORE_RELEASE_INFO__: JSON.stringify(resolveReleaseInfo()),
  },
  plugins: [preact({ reactAliasesEnabled: false }), listStartFiles(), listFeatureChunks(), listBuildAssets(), compileStartChunksEagerly(), serveBuiltDocs(), onboardingViews(), localAiRoutes()],
  resolve: {
    alias: [
      // CoRe uses no Realtime channels; the stub keeps the WebSocket client (about 15 KiB gzip) out of the start graph.
      { find: /^@supabase\/realtime-js$/, replacement: fileURLToPath(new URL("./src/supabaseRealtimeStub.ts", import.meta.url)) },
      ...PREACT_COMPAT_ALIASES,
    ],
  },
  worker: {
    format: "es",
  },
  server: {
    host: "127.0.0.1",
    port: 5190,
    strictPort: true,
    // Worktrees link node_modules to the main checkout; without its real path the dev server refuses files loaded by
    // URL, such as the PDF worker.
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), realpathSync(fileURLToPath(new URL("node_modules", REPOSITORY)))] },
  },
  preview: {
    host: "127.0.0.1",
    port: 5190,
    strictPort: true,
  },
});
