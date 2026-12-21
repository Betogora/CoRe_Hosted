import { expect, type Page } from "@playwright/test";
import { SHELL_REVEAL_EVENT } from "../../../src/ui/shellBack.ts";
import { openSettingsArea, settingsDialog } from "./settingsDialog.ts";

export const shellBackButton = (page: Page) => page.locator("header[data-navigation-layout]:visible [data-navigation-back]");

/** Clicking further down the page may have scrolled the navigation head away. */
export async function revealNavigation(page: Page) {
  // Revealed in a frame callback: the browser dispatches the scroll that hid the head only with the next frame, and
  // that scroll would hide it again.
  await page.evaluate((event) => new Promise<void>((resolve) => requestAnimationFrame(() => {
    window.dispatchEvent(new Event(event));
    resolve();
  })), SHELL_REVEAL_EVENT);
}

export async function openNavigationMenuItem(page: Page, item: "Einstellungen" | "Statistik" | "Hilfe") {
  await revealNavigation(page);
  await page.locator("header[data-navigation-layout]:visible").getByRole("button", { name: "Menü", exact: true }).click();
  await page.locator("[data-navigation-menu]").getByRole("button", { name: item, exact: true }).click();
}

export async function switchColorScheme(page: Page, scheme: "dark" | "light") {
  await openNavigationMenuItem(page, "Einstellungen");
  const dialog = settingsDialog(page);
  await openSettingsArea(dialog, "darstellung");
  await dialog.getByRole("group", { name: "Farbschema" }).getByRole("button", { name: scheme === "dark" ? "Dunkel" : "Hell", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-core-theme", scheme);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}
