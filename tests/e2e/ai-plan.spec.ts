import { expect, test } from "@playwright/test";
import { resetToFreshLocalState, signedInTestClient } from "./support/appState.ts";
import { settingsDialog } from "./support/settingsDialog.ts";

test("[Vertrag: Tarif] Free erklärt vor dem Start, was fehlt, und ein Wechsel gibt die Funktion frei", async ({ page }) => {
  await resetToFreshLocalState(page);
  const { client } = await signedInTestClient();
  expect((await client.rpc("choose_ai_plan", { p_plan: "free" })).error).toBeNull();

  await page.goto("/neue-karten?method=ai-source");
  const creation = page.getByTestId("ai-source-creation");
  await expect(creation.getByTestId("ai-quota-notice")).toContainText(/Karten aus einer Quelle gibt es ab Plus\..*Du hast Free\./);
  await creation.getByRole("button", { name: "Tarif ansehen" }).click();

  const plans = settingsDialog(page).getByRole("group", { name: "Tarif wählen" });
  await expect(plans.getByRole("button", { name: /^Free/ })).toHaveAttribute("aria-pressed", "true");
  await plans.getByRole("button", { name: /^Plus/ }).click();
  await expect(plans.getByRole("button", { name: /^Plus/ })).toHaveAttribute("aria-pressed", "true");
  await expect(settingsDialog(page).getByTestId("ai-usage")).toContainText(/Karten aus einer QuelleNoch \d+ von 30/);

  await settingsDialog(page).getByRole("button", { name: "Einstellungen schließen" }).click();
  await expect(creation.getByRole("button", { name: "Datei auswählen", exact: true })).toBeVisible();
});
