import { defineConfig, devices } from "@playwright/test";
import { E2E_ACCOUNT_COUNT } from "./scripts/localE2EEnvironment.ts";
import { e2eAuthStatePath } from "./tests/e2e/support/e2eEnvironment.ts";

const localGate = process.env.CORE_E2E_GATE;
const betaCoreGate = localGate === "beta";
const focusedCoreGate = betaCoreGate || localGate === "golden" || localGate === "pr";

// Locally the stack, two dev servers and other work already fill the machine.
const workers = process.env.CI ? E2E_ACCOUNT_COUNT : 1;
// `auth.setup.ts` signs in one account per worker.
process.env.CORE_E2E_WORKERS = String(workers);

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  workers,
  fullyParallel: true,
  retries: 0,
  reporter: process.env.CI
    ? [["line"], ["html", { open: "never", outputFolder: "playwright-report" }], ["json", { outputFile: `test-timings/supabase-${process.env.CORE_E2E_GATE ?? "local"}.json` }]]
    : "list",
  expect: {
    timeout: 8_000,
  },
  use: {
    baseURL: "http://127.0.0.1:5190/",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      name: "configured-app",
      command: "npm run dev -- --mode e2e",
      url: "http://127.0.0.1:5190/",
      env: {
        ...process.env,
        CORE_VITE_CACHE_DIR: "node_modules/.vite/e2e-configured",
        VITE_ENABLE_MAGIC_LINK: betaCoreGate ? "" : "true",
        VITE_AUTH_PROVIDERS: betaCoreGate ? "" : "google,apple",
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    ...(focusedCoreGate ? [] : [{
      name: "unconfigured-app",
      command: "npm run dev -- --mode e2e-unconfigured --port 5191",
      url: "http://127.0.0.1:5191/",
      env: {
        ...process.env,
        CORE_VITE_CACHE_DIR: "node_modules/.vite/e2e-unconfigured",
        VITE_SUPABASE_URL: "",
        VITE_SUPABASE_PUBLISHABLE_KEY: "",
        VITE_ENABLE_MAGIC_LINK: "",
      },
      reuseExistingServer: false,
      timeout: 60_000,
    }]),
  ],
  projects: [
    {
      name: "auth-setup",
      testMatch: /auth\.setup\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        trace: "off",
      },
    },
    {
      name: "auth-gate-chromium",
      testMatch: /auth-gate\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "replica-crash-chromium",
      testMatch: /replica-crash\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "auth-resilience-chromium",
      testMatch: /auth-resilience\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "auth-lifecycle-chromium",
      testMatch: /auth-lifecycle\.spec\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "authenticated-chromium",
      testMatch: [/ai-plan\.spec\.ts/, /apkg-quality-report\.spec\.ts/, /app-navigation\.spec\.ts/, /batch-resilience\.spec\.ts/, /card-content\.spec\.ts/, /card-lifecycle\.spec\.ts/, /core-stabilization\.spec\.ts/, /exam-planning\.spec\.ts/, /feedback\.spec\.ts/, /learning-content\.spec\.ts/, /navigation-context\.spec\.ts/, /product-surfaces\.spec\.ts/, /world-capitals-hierarchy\.spec\.ts/, /zz-media-import\.spec\.ts/],
      dependencies: ["auth-setup"],
      use: {
        ...devices["Desktop Chrome"],
        storageState: e2eAuthStatePath,
        trace: "off",
      },
    },
    {
      name: "first-learning-chromium",
      testMatch: /first-learning\.spec\.ts/,
      dependencies: ["auth-setup"],
      use: {
        ...devices["Desktop Chrome"],
        storageState: e2eAuthStatePath,
      },
    },
  ],
});
