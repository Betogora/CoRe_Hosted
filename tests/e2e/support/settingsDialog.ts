import { expect, type Locator, type Page } from "@playwright/test";

export const settingsDialog = (page: Page) => page.getByTestId("settings-dialog");
export const deckSettingsDialog = (page: Page) => page.getByTestId("deck-settings-dialog");

const NEW_DECK_DEFAULTS: Record<string, string> = { tagesrunde: "Tagesrunde & Lernprofile", scheduler: "Scheduler & CoRe" };

export async function openSettingsArea(dialog: Locator, section: string) {
  const area = dialog.locator(`[data-settings-section="${section}"]`);
  // The dialog is lazy-loaded; check the area list only once its frame is rendered.
  await expect(dialog).toBeVisible();
  const defaultLabel = NEW_DECK_DEFAULTS[section];
  if (defaultLabel && await dialog.getAttribute("data-testid") === "settings-dialog") {
    // In the global settings the defaults for new decks are reached from the deck area, on every width.
    await openSettingsArea(dialog, "stapel");
    await dialog.getByRole("button", { name: defaultLabel, exact: true }).click();
    await expect(area).toHaveAttribute("aria-current", "page");
    return;
  }
  if (!(await area.isVisible())) {
    const back = dialog.getByRole("button", { name: /^Zurück zu (den Bereichen|Stapel)$/ });
    await back.click();
    if (!(await area.isVisible())) await dialog.getByRole("button", { name: "Zurück zu den Bereichen" }).click();
  }
  await area.click();
  await expect(area).toHaveAttribute("aria-current", "page");
}
