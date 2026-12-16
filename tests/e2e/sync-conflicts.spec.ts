import { expect, test } from "@playwright/test";

test("537 Konflikte: Zusammenfassung, Einzelprüfen in Gruppen zu höchstens 20, eine Gruppenentscheidung lässt die übrigen stehen", async ({ page }) => {
  await page.goto("./docs/ui-elements.html?preview=conflict");
  const panel = page.getByTestId("sync-conflict-panel");
  await expect(panel.getByTestId("sync-conflict-count")).toContainText("537 offene Konflikte");
  await expect(panel.locator("article")).toHaveCount(0);
  const review = panel.getByRole("button", { name: "Einzeln prüfen", exact: true });
  await review.click();

  const dialog = page.getByRole("dialog", { name: "Konflikte einzeln prüfen", exact: true });
  const deleted = dialog.locator('[data-conflict-group="cards:deleted"]');
  await expect(deleted.getByRole("heading", { name: "Karten: auf einer Seite gelöscht (536)", exact: true })).toBeVisible();
  await expect(deleted.locator("article")).toHaveCount(20);
  await expect(dialog.locator("article")).toHaveCount(21);
  await expect(deleted.getByText("536 Karten hinzufügen.", { exact: false })).toBeVisible();

  await deleted.getByRole("button", { name: "Gelöschte Karte 1: Später entscheiden", exact: true }).click();
  await expect(deleted.getByRole("button", { name: "Gelöschte Karte 2: Diesen Browser übernehmen", exact: true })).toBeFocused();
  await expect(dialog.getByRole("heading", { name: "Für später zurückgestellt (1)", exact: true })).toBeVisible();
  await expect(deleted.getByRole("heading", { name: "Karten: auf einer Seite gelöscht (535)", exact: true })).toBeVisible();

  await deleted.getByRole("button", { name: "Cloud-Stand für diese Gruppe übernehmen", exact: true }).click();
  await expect(deleted).toHaveCount(0);
  await expect(dialog.getByTestId("sync-conflict-catalog-conflict")).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "Karten: auf beiden Seiten geändert (1)", exact: true })).toBeFocused();
  await expect(dialog.getByRole("heading", { name: "Für später zurückgestellt (1)", exact: true })).toBeVisible();

  await dialog.getByRole("button", { name: "Konfliktprüfung schließen", exact: true }).click();
  await expect(review).toBeFocused();
  await expect(panel.getByTestId("sync-conflict-count")).toContainText("1 offener Konflikt");
});
