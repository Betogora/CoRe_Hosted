import path from "node:path";
import { expect, type Page } from "@playwright/test";

/**
 * Calls a mount function of a host file in `tests/e2e/support` inside the page. The page keeps the outcome and is asked
 * for it: as the awaited answer of one `evaluate` across the import it once got lost in CI, reported as a destroyed
 * context, with the card standing in the page.
 */
export async function mountFromHost(page: Page, host: "cardPreviewHost" | "cardScriptHost", mount: string, ...args: unknown[]) {
  await page.evaluate(({ url, mount, args }) => {
    const target = window as unknown as { mountOutcome?: string };
    target.mountOutcome = undefined;
    void import(url).then((module) => module[mount](...args)).then(() => "ok", String).then((outcome) => { target.mountOutcome = outcome; });
  }, { url: `/@fs/${path.resolve(`tests/e2e/support/${host}.tsx`).replaceAll("\\", "/")}`, mount, args });
  const outcome = await page.waitForFunction(() => (window as unknown as { mountOutcome?: string }).mountOutcome);
  expect(await outcome.jsonValue()).toBe("ok");
}
