import { expect, test, type Page } from "@playwright/test";
import { AI_LEARNING_SUMMARY_PROMPT_VERSION } from "#core/aiLearningSummaryContract.ts";
import { e2eAuthStatePath, loadE2EEnvironment } from "./support/e2eEnvironment.ts";
import { DECK_IDS, mainMenu, resetToNavigationDecks, seedAccount, seedDecks, waitForApp } from "./support/navigationDecks.ts";
import { openNavigationMenuItem } from "./support/navigationMenu.ts";

test.beforeEach(async ({ page }) => {
  await resetToNavigationDecks(page);
});

const CONTENT_URL = `/kartenstapel?deck=${DECK_IDS.childB}&content=1&tab=`;
const SUMMARY_RESULT = { summary: { sections: [{ heading: "Bereich B", paragraphs: ["Karte B1 führt zu Antwort B1."], points: [], references: ["m1"], subsections: [] }], warnings: [], relations: [] }, model: "openai/gpt-6-luna", privacyMode: "zdr", promptVersion: AI_LEARNING_SUMMARY_PROMPT_VERSION, usage: null };

test("[Vertrag: Lerninhalte] Tabs öffnen per URL; Entwürfe sind bei Tab-, Bereichswechsel und Reload geschützt, Verwerfen lässt Fassungen unverändert", async ({ page }) => {
  const summaries = page.getByTestId("deck-summaries-panel"), guard = page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true });
  const tab = (name: string) => page.getByRole("tablist", { name: "Stapelinhalte", exact: true }).getByRole("tab", { name, exact: true });
  const editor = summaries.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true });
  await page.goto(`${CONTENT_URL}summary`);
  await summaries.getByRole("button", { name: "Zusammenfassung schreiben", exact: true }).click();
  await summaries.getByRole("textbox", { name: "Titel der Zusammenfassung", exact: true }).fill("Geschützter Entwurf");
  await tab("Mind Map").click();
  await guard.getByRole("button", { name: "Weiter bearbeiten", exact: true }).click();
  await expect(summaries.getByRole("textbox", { name: "Titel der Zusammenfassung", exact: true })).toHaveValue("Geschützter Entwurf");
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await guard.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page).toHaveURL(/\/lernen/);
  await page.goto(`${CONTENT_URL}summary`);
  await summaries.getByRole("button", { name: "Zusammenfassung „Geschützter Entwurf“ öffnen", exact: true }).click();
  await editor.fill("Ungespeichert");
  // An effect adds the guard, and a passive effect may run only with the next frame.
  await expect.poll(() => page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(true);
  await tab("Mind Map").click(); await guard.getByRole("button", { name: "Verwerfen", exact: true }).click();
  await expect(page).toHaveURL(`${CONTENT_URL}mind-map`);
  await page.reload(); await expect(page.getByTestId("mindmap-canvas")).toBeVisible();
  await tab("Zusammenfassungen").click(); await summaries.getByRole("button", { name: "Zusammenfassung „Geschützter Entwurf“ öffnen", exact: true }).click();
  await expect(editor).not.toContainText("Ungespeichert");
});

test("[Vertrag: Lerninhalte] KI-Ergebnis bleibt Entwurf und wird beim Verlassen gespeichert; neue Erstellung ist abbrechbar", async ({ page }) => {
  const requests: Array<{ units: unknown[] }> = [];
  let hold = false;
  await page.route("**/api/ai/summary", async (route) => {
    requests.push(route.request().postDataJSON());
    if (!hold) await route.fulfill({ json: SUMMARY_RESULT });
  });
  const summaries = page.getByTestId("deck-summaries-panel"), editor = summaries.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true });
  await page.goto(`${CONTENT_URL}summary`);
  await summaries.getByRole("button", { name: "Zusammenfassung mit KI erstellen", exact: true }).click();
  const form = summaries.getByRole("group", { name: "Zusammenfassung mit KI erstellen", exact: true });
  await form.getByRole("button", { name: "Mit KI erstellen", exact: true }).click();
  await expect(editor).toContainText("Karte B1 führt zu Antwort B1.");
  await expect(summaries.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
  expect(requests[0].units).toHaveLength(2);
  await editor.fill("Eigene Fassung.");
  await summaries.getByRole("button", { name: "Alle Zusammenfassungen", exact: true }).click();
  await page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true }).getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(summaries.getByTestId("summary-list")).toContainText("Eigene Fassung.");
  hold = true;
  await summaries.getByRole("button", { name: "Zusammenfassung mit KI erstellen", exact: true }).click();
  await form.getByRole("button", { name: "Mit KI erstellen", exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(form).toContainText("Zusammenfassung wird erstellt …");
  await form.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(form.getByRole("button", { name: "Mit KI erstellen", exact: true })).toBeEnabled();
});

test("[Vertrag: Lerninhalte] Eine Erstellung läuft in anderen Bereichen weiter und meldet sich dort mit ihrem Ergebnis", async ({ page }) => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route("**/api/ai/summary", async (route) => { await held; await route.fulfill({ json: SUMMARY_RESULT }); });
  const requested = page.waitForRequest("**/api/ai/summary");
  await page.goto(`${CONTENT_URL}mind-map`);
  await page.getByRole("button", { name: "Zusammenfassung und Mindmap erstellen", exact: true }).click();
  await requested;
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await expect(page).toHaveURL(/\/lernen/);
  answer();
  await expect(page.getByText(/^Die Mindmap zu „.+“ ist fertig\.$/)).toBeVisible();
  await page.getByRole("button", { name: "Öffnen", exact: true }).click();
  await expect(page).toHaveURL(`${CONTENT_URL}mind-map`);
  await expect(page.getByTestId("mindmap-node").first()).toBeVisible();
});

test("[Vertrag: Lerninhalte] Zusammenfassungen und Mind Map gehören zum angemeldeten Konto", async ({ browser }) => {
  const other = { email: process.env.CORE_RLS_USER_B_EMAIL ?? "", password: process.env.CORE_RLS_USER_B_PASSWORD ?? "" };
  test.skip(!other.email || !other.password, "Nur gegen lokales Supabase mit zweitem Testkonto.");
  await seedAccount(seedDecks(), other);
  // Eigener Browser: Abmelden beendet hier nur die Sitzung von Konto B, die gemeinsame Sitzung von Konto A bleibt gültig.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } }), page = await context.newPage();
  try {
    const summaries = page.getByTestId("deck-summaries-panel"), mindMaps = page.getByTestId("deck-mindmaps-panel");
    const signIn = async (account: { email: string; password: string }) => {
      await page.getByLabel("E-Mail").fill(account.email); await page.getByLabel("Passwort", { exact: true }).fill(account.password);
      await page.locator("form").getByRole("button", { name: "Anmelden", exact: true }).click(); await waitForApp(page);
    };
    await page.goto("/"); await signIn(other);
    await page.goto(`${CONTENT_URL}summary`);
    await summaries.getByRole("button", { name: "Zusammenfassung schreiben", exact: true }).click();
    await summaries.getByRole("textbox", { name: "Titel der Zusammenfassung", exact: true }).fill("Nur für Konto B");
    await summaries.getByRole("button", { name: "Alle Zusammenfassungen", exact: true }).click(); await page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true }).getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(summaries.getByRole("button", { name: "Zusammenfassung „Nur für Konto B“ öffnen", exact: true })).toBeVisible();
    await page.goto(`${CONTENT_URL}mind-map`);
    await mindMaps.getByRole("button", { name: "Erstes Thema", exact: true }).click();
    await mindMaps.getByRole("textbox", { name: "Kartentitel bearbeiten", exact: true }).fill("Thema B");
    await mindMaps.getByRole("button", { name: "Bearbeitung abschließen", exact: true }).click();
    await expect(mindMaps.getByRole("status").filter({ hasText: /^Gespeichert$/ })).toBeAttached();
    await page.goto("/"); await openNavigationMenuItem(page, "Einstellungen");
    await page.getByRole("button", { name: "Abmelden" }).click(); await signIn(loadE2EEnvironment());
    await page.goto(`${CONTENT_URL}summary`);
    await expect(summaries.getByTestId("summary-list")).toHaveCount(0);
    await page.goto(`${CONTENT_URL}mind-map`);
    await expect(mindMaps.getByRole("button", { name: "Erstes Thema", exact: true })).toBeVisible();
  } finally { await context.close(); }
});

test("[Vertrag: Lerninhalte] Zusammenfassungen und Mindmaps liegen online: ein zweites Gerät sieht neue Fassungen und die Map samt Bild", async ({ page, browser }) => {
  test.setTimeout(90_000);
  const second = await browser.newContext({ storageState: e2eAuthStatePath }), other = await second.newPage();
  try {
    const open = async (target: Page) => { await target.goto(`${CONTENT_URL}summary`); return target.getByTestId("deck-summaries-panel"); };
    const first = await open(page);
    await first.getByRole("button", { name: "Zusammenfassung schreiben", exact: true }).click();
    await first.getByRole("textbox", { name: "Titel der Zusammenfassung", exact: true }).fill("Auf allen Geräten");
    await first.getByRole("button", { name: "Alle Zusammenfassungen", exact: true }).click(); await page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true }).getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(first.getByRole("button", { name: "Zusammenfassung „Auf allen Geräten“ öffnen", exact: true })).toBeVisible();
    const remote = await open(other), entry = { name: "Zusammenfassung „Auf allen Geräten“ öffnen", exact: true };
    await remote.getByRole("button", entry).click();
    await expect(remote.getByRole("textbox", { name: "Titel der Zusammenfassung", exact: true })).toHaveValue("Auf allen Geräten");
    await page.goto(`${CONTENT_URL}mind-map`); const map = page.getByTestId("deck-mindmaps-panel");
    await map.getByRole("button", { name: "Erstes Thema", exact: true }).click(); await map.getByRole("textbox", { name: "Kartentitel bearbeiten", exact: true }).fill("Geteilt");
    await map.getByRole("group", { name: "Kastenart", exact: true }).getByRole("button", { name: "Textkarte", exact: true }).click();
    await map.getByLabel("Bild hinzufügen", { exact: true }).setInputFiles({ name: "teilen.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4AWKybvr2H4SZGKAAAAAA//8uQ0nRAAAABklEQVQDAEZOBWk7AOH8AAAAAElFTkSuQmCC", "base64") });
    await map.getByRole("button", { name: "Bearbeitung abschließen", exact: true }).click(); await expect(map.getByRole("status").filter({ hasText: /^Gespeichert$/ })).toBeAttached();
    await other.goto(`${CONTENT_URL}mind-map`);
    await expect(other.getByTestId("deck-mindmaps-panel").getByRole("group", { name: "Textkarte „Geteilt“", exact: true }).locator("img")).toHaveAttribute("src", /^blob:/);
  } finally { await second.close(); }
});
