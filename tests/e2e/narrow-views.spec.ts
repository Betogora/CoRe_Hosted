import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const open = (view: string) => `/docs/ui-elements.html?preview=${view}`;

test("Reiter zeigen am Rand, dass weitere folgen, und blättern dorthin", async ({ page }) => {
  await page.goto(open("deck-content"));
  const tabs = page.getByRole("tablist").first();
  const last = tabs.getByRole("tab").last();
  await expect(last).not.toBeInViewport({ ratio: 1 });
  const more = page.locator('.core-tabs-more[data-side="end"]');
  await expect(async () => {
    if (await more.isVisible()) await more.click();
    await expect(more).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await expect(last).toBeInViewport({ ratio: 0.95 });
  await expect(page.locator('.core-tabs-more[data-side="start"]')).toBeVisible();
});

test("Karte selbst erstellen zeigt beide Seiten ohne Scrollen und beschriftet Quelle und Vorschau", async ({ page }) => {
  await page.goto(open("manual"));
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("textbox", { name: "Rückseite" })).toBeInViewport({ ratio: 0.75 }); // The catalog adds its own close button above the view.
  await expect(page.getByText("PDF/Text anfügen", { exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("group", { name: "Lernrichtung" })).toBeHidden();
  await page.getByText("Weitere Optionen").click();
  await page.getByRole("group", { name: "Lernrichtung" }).getByRole("button", { name: "Beide Richtungen" }).click();
  await expect(page.locator("summary").filter({ hasText: "Weitere Optionen" })).toContainText("Beide Richtungen");
  await page.getByTestId("manual-actions").getByText("Vorschau", { exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

// `hover: none` follows the emulated device only in Chromium.
test("Import bietet per Finger nur die Dateiauswahl an @chromium", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(open("import"));
  await expect(page.getByRole("button", { name: "Datei auswählen", exact: true })).toBeVisible();
  await expect(page.getByText("APKG, COLPKG, TXT, CSV oder TSV", { exact: true })).toBeVisible();
  await expect(page.getByText("Anki-Paket oder Tabelle hier ablegen", { exact: true })).toHaveCount(0);
  await context.close();
});

test("Lernsitzung zeigt den Timer in Minuten und eine volle Tippfläche für „Erklär mal“ @chromium", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(open("study"));
  await expect(page.locator("[data-pomodoro-pill]")).toHaveText(/\d+ Min\.$/, { useInnerText: true });
  await page.getByRole("button", { name: "Antwort anzeigen", exact: true }).click();
  const entry = page.locator(".core-study-ai-entry");
  await expect(entry).toBeVisible();
  const width = await entry.evaluate((element) => {
    const box = element.getBoundingClientRect(), y = box.top + box.height / 2;
    let left = Math.ceil(box.left);
    while (document.elementFromPoint(left - 1, y) === element) left -= 1;
    return innerWidth - left;
  });
  expect(width).toBeGreaterThanOrEqual(44);
  await context.close();
});
