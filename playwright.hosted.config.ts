import { defineConfig } from "@playwright/test";
import baseConfig from "./playwright.config.ts";

const rawBaseUrl = String(process.env.CORE_HOSTED_BASE_URL ?? "").trim();
let baseURL: string;

try {
  const parsed = new URL(rawBaseUrl);
  if (parsed.protocol !== "https:") throw new Error("Hosted-Beta-Smokes benötigen HTTPS.");
  baseURL = parsed.toString();
} catch (error) {
  throw new Error(`CORE_HOSTED_BASE_URL muss eine gültige HTTPS-URL sein. ${error instanceof Error ? error.message : ""}`.trim());
}
process.env.CORE_E2E_HOSTED_RUN = baseURL;
// A hosted project has a single test account.
process.env.CORE_E2E_WORKERS = "1";

export default defineConfig({
  ...baseConfig,
  webServer: undefined,
  workers: 1,
  use: {
    ...baseConfig.use,
    baseURL,
    // Production shows the onboarding to a browser that has not seen it; the smokes start at the login.
    storageState: { cookies: [], origins: [{ origin: new URL(baseURL).origin, localStorage: [{ name: "core.onboarding.seen", value: "1" }] }] },
  },
});
