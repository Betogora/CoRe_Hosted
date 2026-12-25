import { expect, test, type Page } from "@playwright/test";
import { CARD_IDS, DECK_IDS, resetToNavigationDecks, startDeckFromCards, waitForApp } from "./support/navigationDecks.ts";
import { settingsDialog } from "./support/settingsDialog.ts";
import { openNavigationMenuItem } from "./support/navigationMenu.ts";

test.beforeEach(async ({ page }) => {
  await resetToNavigationDecks(page);
});

/** The snapshot lines inside the card frame titled `title`, without their indentation. */
function frameLines(snapshot: string, title: string) {
  const lines = snapshot.split("\n");
  const start = lines.findIndex((line) => line.includes(`- iframe "${title}"`));
  const depth = lines[start]?.search(/\S/) ?? 0;
  const end = lines.findIndex((line, index) => index > start && line.search(/\S/) <= depth);
  return lines.slice(start + 1, end < 0 ? undefined : end).map((line) => line.trim());
}

async function drawAround(page: Page, target: { x: number; y: number; width: number; height: number }) {
  await page.mouse.move(target.x - 6, target.y - 6);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width + 6, target.y + target.height + 6, { steps: 5 });
  await page.mouse.up();
}

test("[Vertrag: Feedback] Menü, offener Dialog und Lernmodus melden, ohne Ansicht oder URL zu ändern", async ({ page, context }) => {
  test.setTimeout(90_000);
  const feedback = page.getByRole("dialog", { name: "Feedback", exact: true });
  const removeBox = feedback.getByRole("button", { name: "Box entfernen" });
  await page.goto("/lernen");
  await waitForApp(page);
  await page.locator("header[data-navigation-layout]:visible").getByRole("button", { name: "Menü", exact: true }).click();
  await page.locator("[data-navigation-menu]").getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(feedback).toBeVisible();
  await expect(removeBox).toBeDisabled();
  await drawAround(page, { x: 300, y: 400, width: 300, height: 200 });
  await expect(removeBox).toBeEnabled();
  await feedback.getByRole("button", { name: "Rückgängig" }).click();
  await expect(removeBox).toBeDisabled();
  await feedback.getByRole("button", { name: "Wiederholen" }).click();
  await expect(removeBox).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(feedback).toBeHidden();
  await expect(page).toHaveURL("/lernen");

  await openNavigationMenuItem(page, "Einstellungen");
  const displayName = settingsDialog(page).getByLabel("Anzeigename");
  await expect(displayName).toHaveValue("CoRe E2E");
  await page.keyboard.press("Control+Shift+Period");
  await expect(feedback).toBeVisible();
  await feedback.getByRole("button", { name: "Leiste nach unten" }).click();
  await drawAround(page, { x: 300, y: 400, width: 300, height: 200 });
  await drawAround(page, (await displayName.boundingBox())!);
  await feedback.getByLabel("Kommentar").fill("Der Name passt nicht in das Feld.");
  const settingsRequest = page.waitForRequest((candidate) => candidate.url().includes("/rest/v1/erratum_reports") && candidate.method() === "POST");
  await feedback.getByRole("button", { name: "Senden" }).click();
  const settingsReport = (await settingsRequest).postDataJSON();
  expect(settingsReport.context.boxes, "die zweite Box ersetzt die erste").toHaveLength(1);
  expect(settingsReport.context.location.overlays).toContainEqual({ role: "dialog", name: "Einstellungen" });
  expect(settingsReport.context.boxes[0].anchor).toMatchObject({ role: "textbox", name: "Anzeigename", heading: "Konto", region: { role: "region", name: "Konto" } });
  const nameLine = settingsReport.context.snapshot.split("\n").find((line: string) => line.includes('textbox "Anzeigename"'));
  expect(nameLine).toContain("[value: 8 chars]");
  expect(nameLine).not.toContain("CoRe E2E");
  await expect(feedback).toBeHidden();
  await expect(settingsDialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settingsDialog(page)).toBeHidden();

  await startDeckFromCards(page, DECK_IDS.childA);
  await expect(page.frameLocator("[data-note-card] iframe").first().getByText("Karte A")).toBeVisible();
  // The review frame starts 1 px high and takes its content height only after loading.
  await expect.poll(async () => (await page.locator("[data-note-card] iframe").first().boundingBox())?.height ?? 0).toBeGreaterThan(1);
  const url = page.url();
  await page.keyboard.press("Control+Shift+Period");
  await expect(feedback).toBeVisible();
  await feedback.getByRole("button", { name: "Leiste nach unten" }).click();
  await drawAround(page, (await page.locator("[data-note-card] iframe").first().boundingBox())!);
  await feedback.getByLabel("Kommentar").fill("Die Antwort steht zu dicht an der Frage.");
  await context.setOffline(true);
  await feedback.getByRole("button", { name: "Senden" }).click();
  await expect(feedback.getByText("Keine Verbindung. Dein Feedback wurde nicht gesendet.")).toBeVisible();
  await expect(feedback.getByLabel("Kommentar")).toHaveValue("Die Antwort steht zu dicht an der Frage.");
  await context.setOffline(false);
  const request = page.waitForRequest((candidate) => candidate.url().includes("/rest/v1/erratum_reports") && candidate.method() === "POST");
  await feedback.getByRole("button", { name: "Erneut senden" }).click();
  const body = (await request).postDataJSON();
  const shownCard = { cardId: CARD_IDS.a, promptKey: "forward" };
  expect(body).toMatchObject({ kind: "feedback", comment: "Die Antwort steht zu dicht an der Frage.", context: { url, cards: [shownCard] } });
  expect(body.context.boxes).toHaveLength(1);
  expect(body.context.boxes[0].anchor).toMatchObject({ role: "iframe", name: "Frage", card: shownCard });
  expect(frameLines(body.context.snapshot, "Frage").join("\n")).toContain("Karte A");
  expect(body).not.toHaveProperty("status");
  await expect(page.getByText("Feedback gesendet")).toBeVisible();
  await expect(feedback).toBeHidden();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();

  await page.goto(`/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b1}&cardTab=content`);
  await expect(page.frameLocator(`[data-card-id="${CARD_IDS.b1}"] iframe`).getByText("Karte B1")).toBeVisible();
  await page.keyboard.press("Control+Shift+Period");
  await expect(feedback).toBeVisible();
  await feedback.getByLabel("Kommentar").fill("Die Vorschau zeigt die Rückseite zu klein.");
  const previewRequest = page.waitForRequest((candidate) => candidate.url().includes("/rest/v1/erratum_reports") && candidate.method() === "POST");
  await feedback.getByRole("button", { name: "Senden" }).click();
  const preview = (await previewRequest).postDataJSON();
  expect(preview.context.cards).toEqual([expect.objectContaining({ cardId: CARD_IDS.b1, promptKey: "forward" })]);
  expect(frameLines(preview.context.snapshot, "Frage").join("\n")).toContain("Karte B1");
  await expect(feedback).toBeHidden();
});

test("[Vertrag: Feedback] Lernmodus öffnet es auf dem Telefon in den Lerneinstellungen, Dialoge im Kopf; Zurück schließt nur den Modus und fragt bei einem Entwurf", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const feedback = page.getByRole("dialog", { name: "Feedback", exact: true });
  const discard = feedback.getByRole("alert");
  await startDeckFromCards(page, DECK_IDS.childA);
  const url = page.url();
  const openInSession = async () => {
    await page.getByRole("button", { name: "Lerneinstellungen", exact: true }).click();
    await page.getByRole("dialog", { name: "Lerneinstellungen" }).getByRole("button", { name: "Feedback", exact: true }).click();
  };
  await openInSession();
  await expect(feedback).toBeVisible();
  await page.goBack();
  await expect(feedback).toBeHidden();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();

  await openInSession();
  await feedback.getByLabel("Kommentar").fill("Die Karte springt beim Aufdecken.");
  await page.goBack();
  await expect(discard).toHaveText("Feedback verwerfen?");
  await feedback.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(feedback.getByLabel("Kommentar")).toHaveValue("Die Karte springt beim Aufdecken.");
  await expect(feedback.getByLabel("Kommentar")).toBeFocused();
  await page.goBack();
  await feedback.getByRole("button", { name: "Verwerfen" }).click();
  await expect(feedback).toBeHidden();
  await expect(page).toHaveURL(url);

  await page.goto("/lernen");
  await openNavigationMenuItem(page, "Einstellungen");
  await settingsDialog(page).getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(feedback).toBeVisible();
  await page.goBack();
  await expect(feedback).toBeHidden();
  await expect(settingsDialog(page)).toBeVisible();
});
