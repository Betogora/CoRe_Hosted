import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { FEATURE_PART_MAX_BYTES, PREACT_COMPAT_ALIASES, featureChunkMap, manualChunkForModule, resolveReleaseInfo, startFileTags, startFiles } from "../vite.config.ts";
import { normalizeAppRuntimeInfo } from "./appRuntime.ts";

test("release info exposes only the package version", () => {
  const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
  assert.deepEqual(resolveReleaseInfo(), { version });
  assert.deepEqual(resolveReleaseInfo({ version: "1.2.3-beta.1" }), { version: "1.2.3-beta.1" });
});

test("runtime info normalizes only the version and ignores extra input fields", () => {
  assert.deepEqual(
    normalizeAppRuntimeInfo({
      version: "<script>",
      commit: "secret-token",
      environment: "private-production-name",
      providerSecret: "must-not-appear",
    }),
    { version: "0.0.0" },
  );
  assert.deepEqual(normalizeAppRuntimeInfo({
    version: "0.2.0",
    commit: "abcdef123456",
    environment: "production",
    rawPrompt: "must-not-appear",
  }), { version: "0.2.0" });
});

test("the browser build resolves React, its DOM renderer and JSX runtimes to Preact", () => {
  const resolve = (specifier: string) => {
    const alias = PREACT_COMPAT_ALIASES.find(({ find }) => find.test(specifier));
    return alias ? specifier.replace(alias.find, alias.replacement) : specifier;
  };
  assert.deepEqual(
    ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom/server", "reactflow"].map(resolve),
    ["preact/compat", "preact/compat", "preact/compat/client", "preact/compat/jsx-runtime", "preact/compat/jsx-dev-runtime", "react-dom/server", "reactflow"],
  );
});

test("build chunking isolates Preact and Supabase without inventing broad vendor buckets", () => {
  assert.equal(manualChunkForModule("C:/repo/node_modules/preact/compat/dist/compat.mjs"), "react-vendor");
  assert.equal(manualChunkForModule("C:/repo/node_modules/@supabase/auth-js/index.js"), "supabase-vendor");
  assert.equal(manualChunkForModule("C:/repo/node_modules/ts-fsrs/dist/index.js"), "scheduler-vendor");
  assert.equal(manualChunkForModule("C:/repo/node_modules/xss/dist/xss.js"), "html-safety-vendor");
  assert.equal(manualChunkForModule("C:/repo/packages/data/src/cloudRepository.ts"), "cloud-repository");
  assert.equal(manualChunkForModule("C:/repo/packages/data/src/cloudRevisionedWrites.ts"), "cloud-repository");
  for (const file of ["apps/web/src/noteMathAssets.ts", "node_modules/katex/dist/katex.min.css?raw", "node_modules/katex/dist/fonts/KaTeX_Main-Regular.woff2?url"]) {
    assert.equal(manualChunkForModule(`C:/repo/${file}`), "noteMathAssets");
  }
  assert.equal(manualChunkForModule("C:/repo/node_modules/katex/dist/katex.mjs"), undefined);
  assert.equal(manualChunkForModule("C:/repo/packages/data/src/cloudRepositoryValidation.ts"), undefined);
  assert.equal(manualChunkForModule("C:/repo/apps/web/src/mediaStore.ts"), undefined);
  assert.equal(manualChunkForModule("C:/repo/node_modules/lucide-react/dist/index.js"), undefined);
  assert.equal(manualChunkForModule("C:\\repo\\apps\\web\\src\\App.tsx"), undefined);
});

const startBundle = {
  "assets/index.js": { type: "chunk", fileName: "assets/index.js", isEntry: true, moduleIds: ["/app/src/main.tsx"], imports: ["assets/react-vendor.js"], viteMetadata: { importedCss: new Set(["assets/index.css"]) } },
  "assets/react-vendor.js": { type: "chunk", fileName: "assets/react-vendor.js" },
  "assets/App.js": { type: "chunk", fileName: "assets/App.js", moduleIds: ["/app/src/deckCommands.ts", "C:\\app\\src\\App.tsx"], imports: ["assets/index.js", "assets/supabaseClient.js"], viteMetadata: { importedCss: new Set(["assets/App.css"]) } },
  "assets/loginActions.js": { type: "chunk", fileName: "assets/loginActions.js", moduleIds: ["/app/src/loginActions.ts"], imports: ["assets/supabaseClient.js"] },
  "assets/supabaseClient.js": { type: "chunk", fileName: "assets/supabaseClient.js", imports: ["assets/supabase-vendor.js"] },
  "assets/supabase-vendor.js": { type: "chunk", fileName: "assets/supabase-vendor.js" },
  "assets/DecksScreen.js": { type: "chunk", fileName: "assets/DecksScreen.js", imports: ["assets/App.js"] },
  "assets/index.css": { type: "asset", fileName: "assets/index.css" },
};

test("the start splits into the login package and the app on top of it, without lazy screens", () => {
  const { login, app, appCss } = startFiles(startBundle);
  assert.deepEqual(login, ["assets/index.js", "assets/react-vendor.js"]);
  assert.deepEqual(app.sort(), ["assets/App.js", "assets/loginActions.js", "assets/supabase-vendor.js", "assets/supabaseClient.js"]);
  assert.deepEqual(appCss, ["assets/App.css"]);
});

test("the HTML lists the app's files where the service worker finds them, and requests them only with a session", () => {
  const html = startFileTags(startBundle, "/", " https://project.supabase.co/ \n");
  const requested = (storage: object, location: object) => {
    const appended: unknown[] = [];
    const document = { head: { append: (content: unknown) => appended.push(content) }, getElementById: () => ({ content: "files" }) };
    new Function("localStorage", "location", "document", /<script>(.*)<\/script>/.exec(html)![1])(storage, location, document);
    return appended;
  };
  assert.match(html, /<link rel="preconnect" crossorigin href="https:\/\/project\.supabase\.co">/);
  assert.deepEqual([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((match) => match[1]).sort(), ["/assets/App.css", "/assets/App.js", "/assets/loginActions.js", "/assets/supabase-vendor.js", "/assets/supabaseClient.js"]);
  assert.deepEqual(requested({ "core.theme.v1": "dark" }, { search: "", hash: "" }), []);
  assert.deepEqual(requested({ "sb-project-auth-token": "{}" }, { search: "", hash: "" }), ["files"]);
  assert.deepEqual(requested({}, { search: "", hash: "#access_token=abc" }), ["files"]);
  assert.doesNotMatch(startFileTags(startBundle, "/", "kein-url"), /preconnect/);
});

test("die Chunkliste nennt je Bildschirm seine Dateien außerhalb des Startgraphen und seine kleinen Unterbereiche", () => {
  const chunk = (fileName: string, extra: Record<string, unknown> = {}) => ({ type: "chunk", fileName, code: "x", ...extra });
  const bundle = {
    "index.js": chunk("index.js", { isEntry: true, imports: ["vendor.js"], dynamicImports: ["App.js"] }),
    "App.js": chunk("App.js", { moduleIds: ["/app/src/App.tsx"], imports: ["index.js"], dynamicImports: ["Decks.js", "Learn.js"] }),
    "vendor.js": chunk("vendor.js"),
    // Importing the app must not make the app's other screens parts of this one.
    "Decks.js": chunk("Decks.js", { name: "DecksScreen", imports: ["App.js", "shared.js"], dynamicImports: ["Summary.js", "Pdf.js"] }),
    "Learn.js": chunk("Learn.js", { name: "LearnScreen", imports: ["shared.js"] }),
    "shared.js": chunk("shared.js"),
    "Summary.js": chunk("Summary.js", { imports: ["shared.js", "editor.js"] }),
    "editor.js": chunk("editor.js"),
    "Pdf.js": chunk("Pdf.js", { code: "x".repeat(FEATURE_PART_MAX_BYTES + 1) }),
    "index.css": { type: "asset", fileName: "index.css" },
  };
  assert.deepEqual(featureChunkMap(bundle), {
    DecksScreen: { files: ["Decks.js", "shared.js"], parts: ["Summary.js", "editor.js"] },
    LearnScreen: { files: ["Learn.js", "shared.js"], parts: [] },
  });
});
