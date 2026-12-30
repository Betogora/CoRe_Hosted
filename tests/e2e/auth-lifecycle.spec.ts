import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { deleteCloudAccount } from "#data/accountDeletion.ts";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { clearAuthMailbox, extractAuthConfirmationUrl, waitForAuthEmail } from "./support/authMailbox.ts";
import { loadLocalAuthLifecycleEnvironment } from "./support/e2eEnvironment.ts";
import { openNavigationMenuItem } from "./support/navigationMenu.ts";

const environment = loadLocalAuthLifecycleEnvironment();

test.describe("lokaler Auth-Lifecycle", () => {
  test.skip(!environment, "Benötigt die vom lokalen Supabase-Runner provisionierte Auth-/Mailpit-Umgebung.");
  test.describe.configure({ mode: "serial" });

  test.beforeEach(async () => {
    await clearAuthMailbox(environment!.mailpitUrl);
  });

  test("[Vertrag: erster Account bis erster Review] @golden-e2e @beta-core Registrierung führt über E-Mail-Bestätigung zur ersten Karte", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Account erstellen", exact: true }).click();
    await page.getByLabel("Anzeigename").fill("Auth Lifecycle");
    await page.getByLabel("E-Mail").fill(environment!.signupEmail);
    await page.getByLabel("Passwort", { exact: true }).fill(environment!.signupPassword);
    await page.locator("form").getByRole("button", { name: "Account erstellen", exact: true }).click();

    await expect(page.getByRole("status")).toContainText("Öffne den Link in deiner E-Mail");
    const message = await waitForAuthEmail(environment!.mailpitUrl, {
      recipient: environment!.signupEmail,
      subject: /E-Mail bestätigen/,
    });
    await page.goto(extractAuthConfirmationUrl(message));
    await expectAuthenticated(page);
    await expect(page.getByRole("heading", { name: /Willkommen zurück,/ })).toBeVisible();
    await page.getByRole("button", { name: /Erste Karte erstellen/ }).click();
    await page.getByRole("textbox", { name: "Vorderseite" }).fill("Was schützt dieses Golden-E2E?");
    await page.getByRole("textbox", { name: "Rückseite" }).fill("Den ersten Lernerfolg eines neuen Accounts.");
    await page.getByRole("button", { name: "Karte speichern" }).click();
    await page.getByRole("button", { name: "Fertig" }).click();
    await expect(page.getByRole("heading", { name: "Deine Karten sind bereit" })).toBeVisible();
    await page.getByRole("button", { name: "Jetzt lernen" }).click();
    for (let step = 0; step < 4 && !await page.getByRole("heading", { name: "Sitzung abgeschlossen" }).isVisible().catch(() => false); step += 1) {
      await page.getByRole("button", { name: "Antwort anzeigen" }).click();
      await page.getByRole("button", { name: /Bewertung Gut/ }).click();
    }
    await expect(page.getByRole("heading", { name: "Sitzung abgeschlossen" })).toBeVisible();
  });

  test("Magic Link meldet an und ein verbrauchter Link zeigt eine Ablaufmeldung", async ({ page }) => {
    await requestEmailLink(page, "Magic Link", environment!.magicEmail, "Magic Link senden");
    const message = await waitForAuthEmail(environment!.mailpitUrl, {
      recipient: environment!.magicEmail,
      subject: /Magic Link/,
    });
    const link = extractAuthConfirmationUrl(message);

    await page.goto(link);
    await expectAuthenticated(page);
    await signOut(page);
    await page.goto(link);

    await expect(page.getByRole("heading", { name: "Login" })).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("abgelaufen oder wurde schon benutzt");
  });

  test("@beta-core Recovery ersetzt das Passwort und nur das neue Passwort meldet danach an", async ({ page }) => {
    await requestEmailLink(page, "Passwort vergessen", environment!.recoveryEmail, "Reset-Link senden");
    const message = await waitForAuthEmail(environment!.mailpitUrl, {
      recipient: environment!.recoveryEmail,
      subject: /Passwort zurücksetzen/,
    });
    await page.goto(extractAuthConfirmationUrl(message));

    await expect(page.getByRole("heading", { name: "Neues Passwort setzen" })).toBeVisible();
    await page.getByLabel("Neues Passwort").fill(environment!.recoveryNextPassword);
    await page.getByLabel("Passwort wiederholen").fill(environment!.recoveryNextPassword);
    await page.getByRole("button", { name: "Passwort speichern" }).click();
    await expectAuthenticated(page);
    await signOut(page);

    await signIn(page, environment!.recoveryEmail, environment!.recoveryPassword);
    await expect(page.getByRole("alert")).toHaveText("E-Mail oder Passwort stimmt nicht.");
    await signIn(page, environment!.recoveryEmail, environment!.recoveryNextPassword);
    await expectAuthenticated(page);
  });

  test("unmittelbar wiederholte E-Mail-Anforderung zeigt das lokale Cooldown-Limit", async ({ page }) => {
    await requestEmailLink(page, "Magic Link", environment!.rateEmail, "Magic Link senden");
    await expect(page.getByRole("status")).toContainText("ist ein Anmeldelink unterwegs");
    await page.locator("form").getByRole("button", { name: "Magic Link senden" }).click();
    await expect(page.getByRole("alert")).toContainText("Warte kurz");
  });

  // The last two delete the accounts of the tests above.
  test("ein Konto lädt seine Daten herunter und löscht sich in den Einstellungen ohne Spuren auf dem Gerät", async ({ page, context }) => {
    await page.goto("/");
    await signIn(page, environment!.signupEmail, environment!.signupPassword);
    await expectAuthenticated(page);
    await openNavigationMenuItem(page, "Einstellungen");
    await page.getByRole("button", { name: "Löschen", exact: true }).click();
    const dialog = page.getByTestId("account-deletion");
    // The registration test may have closed its browser before its card reached the cloud.
    await expect(dialog.getByText(/Stapel mit \d+ Karten?$/)).toBeVisible();

    await context.setOffline(true);
    await dialog.getByRole("button", { name: "Herunterladen" }).click();
    await expect(page.getByText(/^Einige Änderungen sind noch nicht synchronisiert/)).toBeVisible({ timeout: 30_000 });
    await context.setOffline(false);

    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Herunterladen" }).click();
    expect((await download).suggestedFilename()).toMatch(/^CoRe-Daten-\d{4}-\d{2}-\d{2}\.zip$/);

    await dialog.getByRole("button", { name: "Weiter" }).click();
    await dialog.getByLabel(/^Passwort für/).fill("falsch");
    await dialog.getByRole("button", { name: "Weiter" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Das Passwort stimmt nicht.");
    await dialog.getByLabel(/^Passwort für/).fill(environment!.signupPassword);
    await dialog.getByRole("button", { name: "Weiter" }).click();
    await dialog.getByRole("button", { name: "Endgültig löschen" }).click();

    await expect(page.getByRole("heading", { name: "Login" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Dein Konto ist gelöscht.")).toBeVisible();
    await expect.poll(() => accountTraces(page), { timeout: 15_000 }).toEqual([]);
    await signIn(page, environment!.signupEmail, environment!.signupPassword);
    await expect(page.getByRole("alert")).toBeVisible();
  });

  test("ein Gerät entfernt seine Kopie, nachdem ein anderes das Konto gelöscht hat", async ({ page }) => {
    await page.goto("/");
    await signIn(page, environment!.recoveryEmail, environment!.recoveryNextPassword);
    await expectAuthenticated(page);
    await expect.poll(() => accountTraces(page)).toEqual(expect.arrayContaining([expect.stringMatching(/^core-v\d+-.+\.db$/), expect.stringMatching(/^sb-.+-auth-token$/)]));

    const otherDevice = createClient(environment!.supabaseUrl, environment!.publishableKey, { global: { headers: CORE_API_HEADERS }, auth: { persistSession: false } });
    await deleteCloudAccount(otherDevice, environment!.recoveryEmail, { password: environment!.recoveryNextPassword });

    await page.reload();
    await expect(page.getByRole("heading", { name: "Login" })).toBeVisible();
    await expect.poll(() => accountTraces(page), { timeout: 15_000 }).toEqual([]);
  });
});

/** Everything in the browser that names an account; what belongs to the device alone stays. */
function accountTraces(page: Page) {
  return page.evaluate(async () => {
    const files: string[] = [];
    for await (const name of (await navigator.storage.getDirectory() as unknown as { keys(): AsyncIterable<string> }).keys()) files.push(name);
    const databases = (await indexedDB.databases()).map(({ name }) => name ?? "");
    const entries = Object.entries(localStorage).filter(([key, value]) => key !== "core.syncDevice.v2" && /[0-9a-f]{8}-[0-9a-f-]{27}/.test(key + value)).map(([key]) => key);
    return [...files.filter((name) => name.startsWith("core-v")), ...databases.filter((name) => /[0-9a-f]{8}-[0-9a-f-]{27}/.test(name)), ...entries];
  });
}

async function requestEmailLink(page: Page, mode: "Magic Link" | "Passwort vergessen", email: string, submitLabel: string) {
  await page.goto("/");
  await page.getByRole("button", { name: mode, exact: true }).click();
  await page.getByLabel("E-Mail").fill(email);
  await page.locator("form").getByRole("button", { name: submitLabel, exact: true }).click();
}

async function expectAuthenticated(page: Page) {
  await expect(page.getByRole("navigation", { name: /Hauptmen/ })).toBeVisible({ timeout: 30_000 });
}

async function signOut(page: Page) {
  await openNavigationMenuItem(page, "Einstellungen");
  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page.getByRole("heading", { name: "Login" })).toBeVisible();
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("E-Mail").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.locator("form").getByRole("button", { name: "Anmelden", exact: true }).click();
}
