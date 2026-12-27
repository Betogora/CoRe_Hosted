import { chromium, webkit, type FullConfig } from "@playwright/test";

/** Loads the app once so Vite finishes dependency optimization before parallel workers request it. */
export default async function warmUpCatalogServer(config: FullConfig) {
  const baseURL = String(config.projects[0].use.baseURL);
  // The WebKit jobs in CI install no Chromium.
  const browser = await chromium.launch().catch(() => webkit.launch());
  try {
    const page = await browser.newPage();
    await page.goto(new URL("neue-karten", baseURL).href, { waitUntil: "networkidle", timeout: 120_000 });
  } finally {
    await browser.close();
  }
}
