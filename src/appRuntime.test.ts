import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { FEATURE_PART_MAX_BYTES, PREACT_COMPAT_ALIASES, featureChunkMap, manualChunkForModule, resolveReleaseInfo, sessionClientPreloadTags, startChunkFiles } from "../vite.config.ts";
import { normalizeAppRuntimeInfo } from "./appRuntime.ts";

test("release info exposes only the package version", () => {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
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

test("the browser build resolves React, its DOM renderer, JSX runtimes and react-is to Preact", () => {
  const resolve = (specifier: string) => {
    const alias = PREACT_COMPAT_ALIASES.find(({ find }) => find.test(specifier));
    return alias ? specifier.replace(alias.find, alias.replacement) : specifier;
  };
  assert.deepEqual(
    ["react", "react-dom", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime", "react-is", "react-dom/server", "reactflow"].map(resolve),
    ["preact/compat", "preact/compat", "preact/compat/client", "preact/compat/jsx-runtime", "preact/compat/jsx-dev-runtime", "preact/compat", "react-dom/server", "reactflow"],
  );
});

test("build chunking isolates Preact and Supabase without inventing broad vendor buckets", () => {
  assert.equal(manualChunkForModule("C:/repo/node_modules/preact/compat/dist/compat.mjs"), "react-vendor");
  assert.equal(manualChunkForModule("C:/repo/node_modules/@supabase/auth-js/index.js"), "supabase-vendor");
  assert.equal(manualChunkForModule("C:/repo/node_modules/ts-fsrs/dist/index.js"), "scheduler-vendor");
  assert.equal(manualChunkForModule("C:/repo/node_modules/xss/dist/xss.js"), "html-safety-vendor");
  assert.equal(manualChunkForModule("C:/repo/src/indexedDbCoreRepository.ts"), "local-persistence");
  assert.equal(manualChunkForModule("C:/repo/src/indexedDbCardBodies.ts"), "local-persistence");
  assert.equal(manualChunkForModule("C:/repo/src/indexedDbStore.ts"), undefined);
  assert.equal(manualChunkForModule("C:/repo/src/cloudRepository.ts"), "cloud-repository");
  assert.equal(manualChunkForModule("C:/repo/src/cloudRevisionedWrites.ts"), "cloud-repository");
  assert.equal(manualChunkForModule("C:/repo/src/cloudRepositoryValidation.ts"), undefined);
  assert.equal(manualChunkForModule("C:/repo/src/mediaStore.ts"), undefined);
  assert.equal(manualChunkForModule("C:/repo/node_modules/lucide-react/dist/index.js"), undefined);
  assert.equal(manualChunkForModule("C:\\repo\\src\\App.tsx"), undefined);
});

test("the entry preloads the Supabase client chunk for the session check", () => {
  const bundle = {
    "assets/index.js": { type: "chunk", fileName: "assets/index.js", facadeModuleId: "/app/src/main.tsx", imports: [] },
    "assets/supabaseClient.js": { type: "chunk", fileName: "assets/supabaseClient.js", facadeModuleId: "/app/src/supabaseClient.ts", imports: ["assets/supabase-vendor.js", "assets/index.js"] },
  };
  assert.deepEqual(
    sessionClientPreloadTags(bundle, '<script type="module" src="/assets/index.js"></script>').map((tag) => tag.attrs?.href),
    ["/assets/supabase-vendor.js", "/assets/supabaseClient.js"],
  );
  assert.deepEqual(sessionClientPreloadTags({}, ""), []);
  assert.deepEqual(sessionClientPreloadTags(bundle, "", "/", " https://project.supabase.co/ \n")[0]?.attrs, { rel: "preconnect", crossorigin: true, href: "https://project.supabase.co" });
  assert.equal(sessionClientPreloadTags(bundle, "", "/", "kein-url").some((tag) => tag.attrs?.rel === "preconnect"), false);
});

test("die Chunkliste nennt je Bildschirm seine Dateien außerhalb des Startgraphen und seine kleinen Unterbereiche", () => {
  const chunk = (fileName: string, extra: Record<string, unknown> = {}) => ({ type: "chunk", fileName, code: "x", ...extra });
  const bundle = {
    "index.js": chunk("index.js", { isEntry: true, imports: ["vendor.js"], dynamicImports: ["Decks.js", "Learn.js"] }),
    "vendor.js": chunk("vendor.js"),
    // Importing the entry must not make the entry's other screens parts of this one.
    "Decks.js": chunk("Decks.js", { name: "DecksScreen", imports: ["index.js", "shared.js"], dynamicImports: ["Summary.js", "Pdf.js"] }),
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

test("eager compilation covers the entry graph and the session client, not lazy screens", () => {
  const bundle = {
    "assets/index.js": { type: "chunk", fileName: "assets/index.js", isEntry: true, imports: ["assets/react-vendor.js"] },
    "assets/react-vendor.js": { type: "chunk", fileName: "assets/react-vendor.js", imports: [] },
    "assets/supabaseClient.js": { type: "chunk", fileName: "assets/supabaseClient.js", facadeModuleId: "C:\\app\\src\\supabaseClient.ts", imports: ["assets/supabase-vendor.js"] },
    "assets/supabase-vendor.js": { type: "chunk", fileName: "assets/supabase-vendor.js", imports: [] },
    "assets/DecksScreen.js": { type: "chunk", fileName: "assets/DecksScreen.js", imports: ["assets/react-vendor.js"] },
    "assets/index.css": { type: "asset", fileName: "assets/index.css" },
  };
  assert.deepEqual([...startChunkFiles(bundle)].sort(), ["assets/index.js", "assets/react-vendor.js", "assets/supabase-vendor.js", "assets/supabaseClient.js"]);
});
