import { defineConfig, devices } from "@playwright/test";
import { CATALOG_SHARDS, CATALOG_SPECS } from "./tests/e2e/support/catalogSpecs.ts";

// Catalog flows and intercepted app flows never reach Supabase; the URL only has to be configured.
process.env.VITE_SUPABASE_URL ||= "http://127.0.0.1:54321";
process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||= "catalog-e2e";

const shards = process.env.CORE_CATALOG_SHARD;
const specs = shards ? shards.split(",").flatMap((shard) => {
  const names = CATALOG_SHARDS[Number(shard) - 1];
  if (!names) throw new Error(`Unbekannter Katalog-Shard ${shard}; erlaubt sind 1 bis ${CATALOG_SHARDS.length}.`);
  return names;
}) : CATALOG_SPECS;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: specs.map((name) => `${name}.spec.ts`),
  outputDir: "test-results/catalog",
  globalSetup: "./tests/e2e/support/catalogWarmup.ts",
  fullyParallel: true,
  // Playwright starts half as many workers as cores; on the 4-core runner one worker per core measured fastest.
  workers: process.env.CI ? 4 : undefined,
  timeout: 30_000,
  retries: 0,
  reporter: process.env.CI
    ? [["line"], ["html", { open: "never", outputFolder: "playwright-report" }], ["json", { outputFile: "test-timings/catalog.json" }]]
    : "list",
  expect: {
    timeout: 8_000,
  },
  use: {
    baseURL: "http://127.0.0.1:5195/",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // Real touches need Chromium's protocol. Playwright's WebKit also lacks video codecs, `file:` pages while offline and
    // images in IndexedDB without a profile, and like Safari it does not focus a clicked button.
    // On the runner it needs about three times as long as Chromium.
    { name: "webkit", timeout: 90_000, use: { ...devices["Desktop Safari"] }, grepInvert: /@chromium/ },
  ],
  webServer: {
    command: "npm run dev -- --mode e2e --port 5195",
    url: "http://127.0.0.1:5195/",
    env: { ...process.env, CORE_VITE_CACHE_DIR: "node_modules/.vite/e2e-catalog" },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
