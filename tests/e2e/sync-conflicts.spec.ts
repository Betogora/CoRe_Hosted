import { expect, test } from "@playwright/test";

test("viele Konflikte: Zusammenfassung, Einzelprüfen in Gruppen zu höchstens 20, eine Gruppenentscheidung lässt die übrigen stehen", async ({ page }) => {
  await page.goto("./docs/ui-elements.html?preview=conflict");
  const panel = page.getByTestId("sync-conflict-panel");
  await expect(panel.getByTestId("sync-conflict-count")).toContainText("25 offene Konflikte");
  await expect(panel.locator("article")).toHaveCount(0);
  const review = panel.getByRole("button", { name: "Einzeln prüfen", exact: true });
  await review.click();

  const dialog = page.getByRole("dialog", { name: "Konflikte einzeln prüfen", exact: true });
  const variants = dialog.locator('[data-conflict-group="card_variants"]');
  await expect(variants.getByRole("heading", { name: "Varianten (24)", exact: true })).toBeVisible();
  await expect(variants.locator("article")).toHaveCount(20);
  await expect(dialog.locator("article")).toHaveCount(21);

  await variants.getByRole("button", { name: "Variante 1: Später entscheiden", exact: true }).click();
  await expect(variants.getByRole("button", { name: "Variante 2: Andere Fassung übernehmen", exact: true })).toBeFocused();
  await expect(dialog.getByRole("heading", { name: "Für später zurückgestellt (1)", exact: true })).toBeVisible();
  await expect(variants.getByRole("heading", { name: "Varianten (23)", exact: true })).toBeVisible();

  await variants.getByRole("button", { name: "Geltende Fassung für diese Gruppe behalten", exact: true }).click();
  await expect(variants).toHaveCount(0);
  await expect(dialog.getByTestId("sync-conflict-notes:catalog-conflict")).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Für später zurückgestellt (1)", exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "Konfliktprüfung schließen", exact: true }).click();
  await expect(review).toBeFocused();
  await expect(panel.getByTestId("sync-conflict-count")).toContainText("1 offener Konflikt");
});
