import { readFileSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv, searchForWorkspaceRoot, type HtmlTagDescriptor, type Plugin } from "vite";
import preact from "@preact/preset-vite";
import { FEATURE_CHUNKS_ELEMENT_ID } from "./src/appFeaturePreload.ts";

const packageJson = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/**
 * The browser runs React's API on `preact/compat` (about 50 KiB gzip less at start); Node scripts and tests keep React.
 * recharts recognizes fragments through `react-is`, which must therefore know Preact's elements.
 */
export const PREACT_COMPAT_ALIASES = [
  { find: /^react-dom\/client$/, replacement: "preact/compat/client" },
  { find: /^react-dom$/, replacement: "preact/compat" },
  { find: /^react\/jsx(-dev)?-runtime$/, replacement: "preact/compat/jsx$1-runtime" },
  { find: /^react(?:-is)?$/, replacement: "preact/compat" },
];

export function manualChunkForModule(moduleId = "") {
  const id = String(moduleId).replaceAll("\\", "/");
  if (/\/node_modules\/preact\//.test(id)) return "react-vendor";
  if (id.includes("/node_modules/@supabase/")) return "supabase-vendor";
  if (id.includes("/node_modules/ts-fsrs/")) return "scheduler-vendor";
  if (id.includes("/node_modules/xss/")) return "html-safety-vendor";
  if (/\/src\/indexedDb(?:CoreRepository|Outbox|CatalogSearch|CatalogSync|StudyOverview|CardBodies|ImportCommit)\.ts$/.test(id)) return "local-persistence";
  if (/\/src\/cloud(?:Repository|Queries|Rows|Conflicts|RevisionedWrites|ImportVerification)\.ts$/.test(id)) return "cloud-repository";
  return undefined;
}

interface PreloadableChunk {
  type: string;
  fileName: string;
  facadeModuleId?: string | null;
  imports?: string[];
}

/**
 * The session check needs the Supabase client before anything else; as a dynamic chunk it would only start
 * loading after the first render. Preloading it with the entry overlaps its download with the app bundle.
 */
export function sessionClientPreloadTags(bundle: Record<string, PreloadableChunk>, html: string, base = "/", supabaseUrl = ""): HtmlTagDescriptor[] {
  const client = Object.values(bundle).find((chunk) => chunk.type === "chunk" && String(chunk.facadeModuleId ?? "").replaceAll("\\", "/").endsWith("/src/supabaseClient.ts"));
  if (!client) return [];
  const supabaseOrigin = URL.parse(supabaseUrl.trim())?.origin;
  return [
    // supabase-js sends no credentials, so the warmed connection must be the anonymous CORS one.
    ...(supabaseOrigin ? [{ tag: "link", attrs: { rel: "preconnect", crossorigin: true, href: supabaseOrigin }, injectTo: "head" } as const] : []),
    ...[...(client.imports ?? []), client.fileName]
      .filter((fileName) => !html.includes(fileName))
      .map((fileName) => ({ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href: `${base}${fileName}` }, injectTo: "head" } as const)),
  ];
}

function preloadSessionClient(): Plugin {
  let base = "/";
  let supabaseUrl = "";
  return {
    name: "core-preload-session-client",
    apply: "build",
    configResolved(config) {
      base = config.base;
      supabaseUrl = loadEnv(config.mode, config.root, "VITE_SUPABASE_URL").VITE_SUPABASE_URL ?? "";
    },
    transformIndexHtml: {
      order: "post",
      handler: (html, context) => context.bundle ? sessionClientPreloadTags(context.bundle as unknown as Record<string, PreloadableChunk>, html, base, supabaseUrl) : [],
    },
  };
}

interface FeatureChunk {
  type: string;
  fileName: string;
  name?: string;
  isEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  code?: string;
}

/** Largest single file a feature's sub-areas prefetch; heavier ones (PDF, charts, formulas) load only when used. */
export const FEATURE_PART_MAX_BYTES = 80_000;

/** The client downloads these files ahead without running them. */
export function featureChunkMap(bundle: Record<string, FeatureChunk>) {
  const chunks = new Map(Object.values(bundle).filter((chunk) => chunk.type === "chunk").map((chunk) => [chunk.fileName, chunk]));
  const closure = (files: Iterable<string>, collected = new Set<string>()) => {
    for (const file of files) {
      const chunk = chunks.get(file);
      if (!chunk || collected.has(file)) continue;
      collected.add(file);
      closure(chunk.imports ?? [], collected);
    }
    return collected;
  };
  const dynamicImportsOf = (files: Iterable<string>) => [...files].flatMap((file) => chunks.get(file)?.dynamicImports ?? []);
  const start = closure([...chunks.values()].filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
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

/** The entry, its static imports and the preloaded session client: everything every start runs. */
export function startChunkFiles(bundle: Record<string, PreloadableChunk & { isEntry?: boolean }>) {
  const chunks = new Map(Object.values(bundle).filter((chunk) => chunk.type === "chunk").map((chunk) => [chunk.fileName, chunk]));
  const files = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file) || !chunks.has(file)) return;
    files.add(file);
    for (const imported of chunks.get(file)!.imports ?? []) visit(imported);
  };
  for (const chunk of chunks.values()) {
    if (chunk.isEntry || String(chunk.facadeModuleId ?? "").replaceAll("\\", "/").endsWith("/src/supabaseClient.ts")) visit(chunk.fileName);
  }
  return files;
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
        for (const file of startChunkFiles(bundle)) {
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
        readFile(fileURLToPath(new URL(`.${path}`, import.meta.url))).then((html) => {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(html);
        }, () => next());
      });
    },
  };
}

function localAiRoutes(): Plugin {
  return {
    name: "core-local-ai-routes",
    apply: "serve",
    configResolved(config) {
      const local = loadEnv(config.mode, config.root, ["OPENROUTER_", "SUPABASE_", "VITE_SUPABASE_"]);
      for (const name of ["OPENROUTER_API_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"]) {
        if (process.env[name] === undefined && local[name] !== undefined) process.env[name] = local[name];
      }
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split("?")[0];
        if (path !== "/api/ai/summary" && path !== "/api/ai/card-variant" && path !== "/api/ai/card-help" && path !== "/api/ai/source-cards") { next(); return; }
        void server.ssrLoadModule(`${path}.ts`).then((module) => module.default(req, res)).catch(() => {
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
  cacheDir: process.env.CORE_VITE_CACHE_DIR || undefined,
  build: {
    manifest: true,
    rollupOptions: {
      output: {
        manualChunks: manualChunkForModule,
        onlyExplicitManualChunks: true,
      },
    },
  },
  define: {
    __CORE_RELEASE_INFO__: JSON.stringify(resolveReleaseInfo()),
  },
  plugins: [preact({ reactAliasesEnabled: false }), preloadSessionClient(), listFeatureChunks(), listBuildAssets(), compileStartChunksEagerly(), serveBuiltDocs(), localAiRoutes()],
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
    fs: { allow: [searchForWorkspaceRoot(process.cwd()), realpathSync(fileURLToPath(new URL("./node_modules", import.meta.url)))] },
  },
  preview: {
    host: "127.0.0.1",
    port: 5190,
    strictPort: true,
  },
});
