import { expect, test, type Locator, type Page } from "@playwright/test";
import { matrixThemes, visualOutput } from "./support/visualMatrix.ts";
import { switchColorScheme } from "./support/navigationMenu.ts";

async function selectFirstDeck(page: Page, editor: Locator) {
  const picker = editor.getByTestId("exam-deck-selection").getByRole("combobox");
  await picker.click();
  await page.locator('[data-deck-select-content="true"]').getByRole("option").first().click();
  await picker.click();
}

// Ordinary runs keep phone, desktop and the 200 % layout; visual runs add every matrix and breakpoint size.
const viewports = visualOutput
  ? [[320, 720, 1], [360, 800, 1], [390, 844, 1], [430, 932, 1], [639, 900, 1], [640, 900, 1], [1279, 900, 1], [1280, 720, 1], [1280, 900, 1], [1440, 900, 1], [720, 450, 2]]
  : [[390, 844, 1], [1440, 900, 1], [720, 450, 2]];

for (const [width, height, scale] of viewports) test.describe(`${width}×${height} · ${scale === 2 ? "200%-Layout" : "Standard"}`, () => {
  test.use({ viewport: { width, height }, deviceScaleFactor: scale });
  for (const theme of matrixThemes) {
  test(`FSRS-Kontaktplanung ${width}×${height} ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.goto("/docs/ui-elements.html?preview=screens");
    await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
    if (theme === "dark") await switchColorScheme(page, "dark");
    await page.getByRole("button", { name: "Prüfungen öffnen", exact: true }).click();
    const product = page.locator(".catalog-product-preview");
    await expect(product.getByTestId("exam-month-calendar")).toBeVisible();
    if (visualOutput) await product.screenshot({ path: info.outputPath("01-monat.png") });
    await product.getByRole("button", { name: "Woche", exact: true }).click();
    await expect(product.getByTestId("exam-week-calendar")).toBeVisible();
    if (visualOutput) await product.screenshot({ path: info.outputPath("02-woche.png") });
    await product.getByRole("button", { name: "Prüfung hinzufügen", exact: true }).click();
    const editor = product.getByTestId("exam-plan-editor");
    await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Klausur mit sehr langem Namen: Herz und Lunge");
    const goals = editor.getByRole("group", { name: "Ziel", exact: true });
    await expect(goals.getByRole("radio")).toHaveCount(4);
    await expect(goals.getByRole("radio", { name: "Gute Note", exact: true })).toBeChecked();
    await goals.getByRole("radio", { name: "Sehr gute Note", exact: true }).check();
    await expect(goals.getByRole("radio", { name: "Sehr gute Note", exact: true })).toHaveValue("0.95");
    if (visualOutput) await product.screenshot({ path: info.outputPath("01b-pruefungsziel.png") });
    await editor.getByRole("button", { name: "Weiter zum Lernstoff", exact: true }).click();
    await selectFirstDeck(page, editor);
    await expect(editor.getByRole("spinbutton", { name: "Puffer vor der Prüfung (Tage)", exact: true })).toHaveValue("4");
    if (visualOutput) await product.screenshot({ path: info.outputPath("03-lernstoff.png") });
    await editor.getByText("Themenreihenfolge ändern", { exact: true }).click();
    const topicList = editor.getByRole("list", { name: "Themenreihenfolge", exact: true });
    await topicList.scrollIntoViewIfNeeded();
    let changedOrder: Array<string | undefined> | null = null;
    if (width === 1440 && theme === "light") {
      const before = await topicList.locator(":scope > li").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.topicId));
      await topicList.locator(":scope > li").first().getByRole("button", { name: /nach unten$/ }).click();
      changedOrder = await topicList.locator(":scope > li").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.topicId));
      expect(changedOrder[0]).toBe(before[1]);
    }
    if (visualOutput) await product.screenshot({ path: info.outputPath("03b-themenfolge.png") });
    await editor.getByRole("button", { name: "Weiter zur Lernzeit", exact: true }).click();
    await editor.getByRole("switch", { name: "Vor neuen Themen Zusammenfassung lesen", exact: true }).check();
    await expect(editor.getByRole("combobox", { name: "Abrufziel für Wiederholungen", exact: true })).toHaveCount(0);
    await editor.getByRole("spinbutton", { name: "Lernzeit pro Lerntag (Min.)", exact: true }).fill("15");
    await expect(editor.getByTestId("exam-calendar")).toHaveCount(0);
    await expect(editor.getByText("Genaue Uhrzeiten legst du später im Kalender fest.", { exact: true })).toBeVisible();
    if (visualOutput) await product.screenshot({ path: info.outputPath("04-lernzeit.png") });
    await editor.getByRole("button", { name: "Lernplan ansehen", exact: true }).click();
    await expect(editor.getByTestId("exam-plan-preview").getByText("Noch neu", { exact: true })).toBeVisible();
    await expect(editor.getByRole("button", { name: "Plan aktivieren", exact: true })).toBeEnabled();
    if (visualOutput) await product.screenshot({ path: info.outputPath("05-vorschau.png") });
    await editor.getByRole("button", { name: "Plan aktivieren", exact: true }).click();
    await expect(product.getByRole("button", { name: "Klausur mit sehr langem Namen: Herz und Lunge: Prüfung öffnen", exact: true })).toBeVisible();
    if (visualOutput) await product.screenshot({ path: info.outputPath("06-gespeichert.png") });
    const overflow = await product.evaluate((element) => element.scrollWidth > element.clientWidth + 1);
    expect(overflow).toBe(false);
    if (changedOrder) {
      await product.getByRole("button", { name: "Klausur mit sehr langem Namen: Herz und Lunge: Prüfung öffnen", exact: true }).click();
      await product.getByRole("button", { name: "Bearbeiten", exact: true }).click();
      await editor.locator("summary").filter({ hasText: /^Lernstoff: \d+ Stapel$/ }).click();
      await editor.getByText("Themenreihenfolge ändern", { exact: true }).click();
      await expect.poll(() => editor.getByRole("list", { name: "Themenreihenfolge", exact: true }).locator(":scope > li").evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.topicId))).toEqual(changedOrder);
    }
  });
}
});

test("der Kalender startet mit der aktuellen Woche und lässt frühere Wochen gezielt öffnen", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Prüfungen öffnen", exact: true }).click();
  const calendar = page.getByTestId("exam-month-calendar"), cells = calendar.locator("[data-date]");
  const today = await calendar.locator('[aria-current="date"]').getAttribute("data-date");
  const monday = new Date(`${today}T12:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const first = monday.toISOString().slice(0, 10), title = (await calendar.getByRole("heading").textContent())!;
  await expect(cells.first()).toHaveAttribute("data-date", first);
  expect(await cells.count()).toBeGreaterThanOrEqual(28);
  await calendar.getByRole("button", { name: "Frühere Wochen", exact: true }).click();
  expect((await cells.first().getAttribute("data-date"))! < first).toBe(true);
  await expect(calendar.getByRole("heading")).toHaveText(title);
  await calendar.getByRole("button", { name: "Vorheriger Monat", exact: true }).click();
  await expect(calendar.getByRole("heading")).not.toHaveText(title);
  await calendar.getByRole("button", { name: "Nächster Monat", exact: true }).click();
  await expect(calendar.getByRole("heading")).toHaveText(title);
  await calendar.getByRole("button", { name: "Heute", exact: true }).click();
  await expect(cells.first()).toHaveAttribute("data-date", first);
  await calendar.getByRole("button", { name: "Nächster Monat", exact: true }).click();
  await expect(calendar.getByRole("heading")).not.toHaveText(title);
  await calendar.getByRole("button", { name: "Heute", exact: true }).click();
  await expect(cells.first()).toHaveAttribute("data-date", first);
});

test("Stapelzweige, Suche und individuelle Wochentagszeiten bleiben beim Speichern erhalten", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Prüfungen öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview"), editor = product.getByTestId("exam-plan-editor");
  await product.getByRole("button", { name: "Prüfung hinzufügen", exact: true }).click();
  await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Wochentagsplan");
  await editor.getByRole("radio", { name: "Bestmöglich abschneiden", exact: true }).check();
  await editor.getByRole("button", { name: "Weiter zum Lernstoff", exact: true }).click();
  const picker = editor.getByTestId("exam-deck-selection").getByRole("combobox");
  const menu = page.locator('[data-deck-select-content="true"]');
  const root = menu.getByRole("option").first(), heart = menu.getByRole("option", { name: /Herz und Kreislauf$/ });
  await picker.click();
  await expect(menu.getByRole("option", { name: "Gesamte Sammlung" }), "der Planer kennt keine gesamte Sammlung").toHaveCount(0);
  await expect(root.locator(".core-checkbox"), "der Planer wählt mit Haken wie die übrigen Stapelmenüs").toHaveCount(0);
  await menu.getByRole("textbox", { name: "Stapel suchen" }).fill("Herz");
  await heart.click();
  await expect(heart).toHaveAttribute("aria-selected", "true");
  await menu.getByRole("button", { name: "Suche leeren" }).click();
  await expect(root).toHaveAttribute("aria-selected", "false");
  await root.click();
  await expect(heart).toHaveAttribute("aria-selected", "true");
  await heart.click();
  await expect(menu, "das Menü bleibt beim Wählen offen").toBeVisible();
  await expect(heart).toHaveAttribute("aria-selected", "false");
  await expect(root).toHaveAttribute("aria-selected", "true");
  await expect(root.locator(".lucide-check")).toHaveCount(1);
  await expect(heart.locator(".lucide-check")).toHaveCount(0);
  await picker.click();
  await expect(menu).toBeHidden();
  await expect(picker).toHaveAccessibleName(/^Stapel wählen\. Aktuell: \d+ Stapel, \d+ Karten$/);
  await expect(editor.getByRole("list", { name: "Themenreihenfolge", exact: true })).toBeHidden();
  await editor.getByRole("button", { name: "Weiter zur Lernzeit", exact: true }).click();
  await editor.getByRole("switch", { name: "Vor neuen Themen Zusammenfassung lesen", exact: true }).check();
  await editor.getByRole("button", { name: "Lernzeit je Wochentag festlegen", exact: true }).click();
  await editor.getByRole("spinbutton", { name: "Montag (Min.)", exact: true }).fill("30");
  await editor.getByRole("spinbutton", { name: "Dienstag (Min.)", exact: true }).fill("180");
  await expect(editor.getByRole("spinbutton", { name: "Samstag (Min.)", exact: true })).toBeEnabled();
  await expect(editor.getByRole("spinbutton", { name: "Samstag (Min.)", exact: true })).toHaveValue("0");
  await expect(editor.getByRole("spinbutton", { name: "Sonntag (Min.)", exact: true })).toBeEnabled();
  await expect(editor.getByRole("spinbutton", { name: "Sonntag (Min.)", exact: true })).toHaveValue("0");
  await expect(editor.getByRole("group", { name: "Lerntage", exact: true })).toHaveCount(0);
  await editor.getByRole("spinbutton", { name: "Samstag (Min.)", exact: true }).fill("45");
  await expect(editor.getByTestId("exam-setup-context")).toContainText("Lernzeit pro Woche10 Std. 15 Min.");
  await editor.getByRole("spinbutton", { name: "Samstag (Min.)", exact: true }).fill("0");
  await expect(editor.getByTestId("exam-setup-context")).toContainText("Lernzeit pro Woche9 Std. 30 Min.");
  await editor.getByRole("button", { name: "Lernplan ansehen", exact: true }).click();
  await expect(editor.getByTestId("exam-plan-preview").getByText("Lerntage", { exact: true })).toBeVisible();
  await expect(editor.getByTestId("exam-plan-preview").getByText("Einführungstage", { exact: true })).toHaveCount(0);
  await expect(editor.getByTestId("exam-setup-context")).toHaveCount(0);
  await expect(editor.getByRole("complementary", { name: "Themenvorschau" })).toBeVisible();
  await expect(editor.getByTestId("exam-topic-exam-date")).toContainText("Prüfung");
  await expect(editor.getByTestId("exam-plan-actions")).toBeInViewport({ ratio: 1 });
  await expect(editor.getByTestId("exam-topic-exam-date")).toBeInViewport({ ratio: 1 });
  await editor.getByRole("button", { name: "Plan aktivieren", exact: true }).click();
  await product.getByRole("button", { name: "Wochentagsplan: Prüfung öffnen", exact: true }).click();
  const card = product.locator('[data-testid^="exam-page-"]');
  await card.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await expect(editor.getByRole("radio", { name: "Bestmöglich abschneiden", exact: true })).toBeChecked();
  await expect(editor.getByRole("radio", { name: "Bestmöglich abschneiden", exact: true })).toHaveValue("0.97");
  // The finished forecast is taller than its status line and moves the page, also under a click.
  await expect(editor.getByText("Eingeplante Lernzeit", { exact: true })).toBeVisible();
  await editor.getByText("Lernzeit und weitere Einstellungen", { exact: true }).click();
  await expect(editor.getByRole("switch", { name: "Vor neuen Themen Zusammenfassung lesen", exact: true })).toBeChecked();
  await expect(editor.getByRole("spinbutton", { name: "Montag (Min.)", exact: true })).toHaveValue("30");
  await expect(editor.getByRole("spinbutton", { name: "Dienstag (Min.)", exact: true })).toHaveValue("180");
  await expect(editor.getByRole("spinbutton", { name: "Samstag (Min.)", exact: true })).toHaveValue("0");
  await expect(editor.getByRole("spinbutton", { name: "Sonntag (Min.)", exact: true })).toHaveValue("0");
  await editor.getByText(/^Lernstoff:/).click();
  await picker.click();
  await expect(heart, "ein abgewählter Unterstapel bleibt nach dem Speichern abgewählt").toHaveAttribute("aria-selected", "false");
  await expect(root).toHaveAttribute("aria-selected", "true");
});


test("Lernzeit-Eingabewege übernehmen Defaults, aktivieren Tage direkt und erhalten die genaue Planung", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Prüfungen öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview"), editor = product.getByTestId("exam-plan-editor");
  await product.getByRole("button", { name: "Prüfung hinzufügen", exact: true }).click();
  await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Zeitplan");
  await editor.getByRole("button", { name: "Weiter zum Lernstoff", exact: true }).click();
  await selectFirstDeck(page, editor);
  await editor.getByRole("button", { name: "Weiter zur Lernzeit", exact: true }).click();
  const average = editor.getByRole("button", { name: "Lerntage und durchschnittliche Lernzeit", exact: true });
  const exact = editor.getByRole("button", { name: "Lernzeit je Wochentag festlegen", exact: true });
  const minutes = (day: string) => editor.getByRole("spinbutton", { name: `${day} (Min.)`, exact: true });
  await expect(average).toHaveAttribute("aria-expanded", "true");
  await expect(exact).toHaveAttribute("aria-expanded", "false");
  await editor.getByRole("checkbox", { name: "Donnerstag", exact: true }).uncheck();
  await editor.getByRole("checkbox", { name: "Freitag", exact: true }).uncheck();
  await exact.click();
  await expect(average).toHaveAttribute("aria-expanded", "false");
  for (const day of ["Montag", "Dienstag", "Mittwoch"]) await expect(minutes(day)).toHaveValue("120");
  for (const day of ["Donnerstag", "Freitag", "Samstag", "Sonntag"]) {
    await expect(minutes(day)).toHaveValue("0");
    await expect(minutes(day)).toBeEnabled();
  }
  await minutes("Montag").fill("0");
  await minutes("Samstag").fill("45");
  await average.click();
  await expect(editor.getByRole("spinbutton", { name: "Lernzeit pro Lerntag (Min.)", exact: true })).toHaveValue("95");
  await expect(editor.getByRole("checkbox", { name: "Montag", exact: true })).not.toBeChecked();
  await expect(editor.getByRole("checkbox", { name: "Samstag", exact: true })).toBeChecked();
  await exact.click();
  await expect(minutes("Samstag")).toHaveValue("95");
  await minutes("Samstag").fill("45");
  await editor.getByRole("button", { name: "Lernplan ansehen", exact: true }).click();
  await editor.getByRole("button", { name: "Plan aktivieren", exact: true }).click();
  await product.getByRole("button", { name: "Zeitplan: Prüfung öffnen", exact: true }).click();
  await product.locator('[data-testid^="exam-page-"]').getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await expect(editor.getByText("Eingeplante Lernzeit", { exact: true })).toBeVisible();
  await editor.getByText("Lernzeit und weitere Einstellungen", { exact: true }).click();
  await expect(exact).toHaveAttribute("aria-expanded", "true");
  await expect(minutes("Montag")).toHaveValue("0");
  await expect(minutes("Dienstag")).toHaveValue("95");
  await expect(minutes("Samstag")).toHaveValue("45");
  await expect(editor.getByTestId("exam-calendar")).toHaveCount(0);
});


test("Weiter und die Schrittleiste markieren fehlende Angaben, führen genau einen Schritt vorwärts und beliebig zurück", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Prüfungen öffnen", exact: true }).click();
  await page.getByRole("button", { name: "Prüfung hinzufügen", exact: true }).click();
  const editor = page.getByTestId("exam-plan-editor"), steps = editor.getByRole("list", { name: "Schritte der Prüfungsplanung", exact: true });
  const step = (name: string) => steps.getByRole("button", { name: new RegExp(`^${name}( ?, erledigt)?$`) });
  const current = steps.locator('[aria-current="step"]');
  const name = editor.getByRole("textbox", { name: "Name", exact: true });
  await expect(step("Lernstoff")).toBeEnabled();
  await expect(step("Lernzeit")).toBeDisabled();
  await editor.getByRole("button", { name: "Weiter zum Lernstoff", exact: true }).click();
  await expect(current).toHaveText(/^\d+Prüfung$/);
  await expect(editor.getByRole("alert").filter({ hasText: "Gib der Prüfung einen Namen." })).toBeVisible();
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.fill("Navigationstest");
  await expect(editor.getByRole("alert")).toHaveCount(0);
  await step("Lernstoff").click();
  await expect(current).toHaveText(/^\d+Lernstoff$/);
  await step("Lernzeit").click();
  await expect(current).toHaveText(/^\d+Lernstoff$/);
  await expect(editor.getByRole("alert").filter({ hasText: "Wähle mindestens einen Stapel." })).toBeVisible();
  await expect(editor.getByTestId("exam-deck-selection").getByRole("combobox")).toBeFocused();
  await selectFirstDeck(page, editor);
  await expect(step("Lernplan")).toBeDisabled();
  await step("Lernzeit").focus();
  await page.keyboard.press("Enter");
  await expect(current).toHaveText(/^\d+Lernzeit$/);
  await step("Lernplan").click();
  await expect(current).toHaveText(/^\d+Lernplan$/);
  await expect(editor.getByRole("heading", { name: "Lernplan", exact: true })).toBeFocused();
  await step("Prüfung").click();
  await expect(editor.getByRole("heading", { name: "Prüfung", exact: true })).toBeFocused();
  await expect(name).toHaveValue("Navigationstest");
  await expect(step("Lernstoff")).toBeEnabled();
  await expect(step("Lernzeit")).toBeDisabled();
  await expect(step("Lernplan")).toBeDisabled();
});


test("Lernstart ist heute vorbelegt und bleibt beim Speichern und Bearbeiten erhalten", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Prüfungen öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview");
  await product.getByRole("button", { name: "Weitere Prüfung planen", exact: true }).click();
  const editor = product.getByTestId("exam-plan-editor");
  await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Plan mit späterem Start");
  const start = editor.getByRole("group", { name: "Lernstart auswählen", exact: true });
  await expect(start).toHaveText("14.10.2026");
  await start.getByRole("button", { name: "Lernstart auswählen: Kalender öffnen", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "Lernstart auswählen: Datum auswählen", exact: true });
  await expect(picker.locator('[data-date-key="2026-10-13"]')).toBeDisabled();
  await picker.locator('[data-date-key="2026-10-19"]').click();
  await expect(start).toHaveText("19.10.2026");
  await expect(editor.getByTestId("exam-setup-context")).toContainText("19. Oktober 2026");
  const steps = editor.getByRole("list", { name: "Schritte der Prüfungsplanung", exact: true });
  await steps.getByRole("button", { name: "Lernstoff", exact: true }).click();
  await selectFirstDeck(page, editor);
  for (const name of ["Lernzeit", "Lernplan"]) await steps.getByRole("button", { name, exact: true }).click();
  await expect(editor.getByTestId("exam-topic-preview")).toBeVisible();
  await expect(editor.getByTestId("exam-setup-context")).toHaveCount(0);
  await editor.getByRole("button", { name: "Plan aktivieren", exact: true }).click();
  await product.getByRole("button", { name: "Plan mit späterem Start: Prüfung öffnen", exact: true }).click();
  await product.locator('[data-testid^="exam-page-"]').last().getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await expect(editor.getByRole("group", { name: "Lernstart auswählen", exact: true })).toHaveText("19.10.2026");
});


test("Prüfungsfarben filtern Monat, Woche und Tagesdetails unabhängig ohne Planänderung", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Prüfungen öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview"), calendar = product.getByTestId("exam-calendar");
  const chips = calendar.getByRole("group", { name: "Prüfungen im Kalender", exact: true });
  const anatomy = chips.getByRole("button", { name: "Anatomie", exact: true });
  const physiology = chips.getByRole("button", { name: "Physiologie", exact: true });
  await expect(calendar.getByRole("combobox", { name: "Prüfung im Kalender", exact: true })).toHaveCount(0);
  await expect(anatomy).toHaveAttribute("aria-pressed", "true");
  await expect(physiology).toHaveAttribute("aria-pressed", "true");
  await expect(calendar.locator('[data-exam-appointment="exam-demo-second"]')).toHaveCount(1);
  await physiology.click();
  await expect(physiology).toHaveAttribute("aria-pressed", "false");
  await expect(calendar.locator('[data-exam-appointment="exam-demo-second"]')).toHaveCount(0);
  await calendar.locator('[data-date="2026-10-14"]').click();
  await expect(calendar.locator('[data-exam-day-subject="exam-demo"]')).toHaveCount(1);
  await expect(calendar.locator('[data-exam-day-subject="exam-demo-second"]')).toHaveCount(0);
  await calendar.getByRole("button", { name: "Tagesdetails schließen", exact: true }).click();
  await calendar.getByRole("button", { name: "Woche", exact: true }).click();
  await expect(physiology).toHaveAttribute("aria-pressed", "false");
  await expect(calendar.locator('[data-week-block="catalog-study-block"]')).toHaveCount(1);
  await anatomy.click();
  await expect(calendar.locator('[data-week-block="catalog-study-block"]')).toHaveCount(0);
  await expect(calendar.locator('[data-week-block="catalog-open-block"]')).toHaveCount(1);
  await expect(anatomy).toHaveAttribute("aria-pressed", "false");
  await anatomy.focus();
  await page.keyboard.press("Space");
  await expect(anatomy).toHaveAttribute("aria-pressed", "true");
  await expect(calendar.locator('[data-week-block="catalog-study-block"]')).toHaveCount(1);
  await physiology.click();
  await calendar.getByRole("button", { name: "Monat", exact: true }).click();
  await expect(calendar.locator('[data-exam-appointment="exam-demo-second"]')).toHaveCount(1);
  await expect(product.getByText("Ungespeicherte Kalenderänderungen", { exact: false })).toHaveCount(0);
});


test("Monatsansicht zeigt Karten und Lesen in derselben Fachkachel", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Prüfungen öffnen", exact: true }).click();
  const calendar = page.locator(".catalog-product-preview").getByTestId("exam-calendar");
  const day = calendar.locator('[data-date="2026-10-14"]');
  const tile = day.locator('[data-exam-subject="exam-demo"]');
  await expect(tile).toHaveCount(1);
  for (const task of ["study", "summary"]) await expect(tile.locator(`[data-exam-task="${task}"]`)).toHaveCount(1);
  await expect(day.locator('[data-exam-task]')).toHaveCount(await day.locator('[data-exam-subject] [data-exam-task]').count());
  await day.click();
  await expect(calendar.locator('[data-exam-day-subject="exam-demo"]')).toContainText("Zusammenfassung lesen");
});

test("Ohne Prüfung steht über dem Kalender ein einzeiliger Hinweis, dessen Knopf die Planung öffnet", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=exams-empty");
  const hint = page.locator("[data-exam-first]"), plan = page.getByRole("button", { name: "Prüfung planen", exact: true });
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const [area, title, button, calendar] = await Promise.all([hint, hint.getByRole("heading", { name: "Noch keine Prüfung geplant" }), plan, page.getByTestId("exam-month-calendar")].map((locator) => locator.boundingBox()));
    expect(title!.height, `Titel einzeilig bei ${width} px`).toBeLessThan(30);
    expect(button!.x, `Knopf neben dem Titel bei ${width} px`).toBeGreaterThanOrEqual(title!.x + title!.width);
    expect(button!.x + button!.width).toBeLessThanOrEqual(area!.x + area!.width);
    expect(area!.y + area!.height).toBeLessThanOrEqual(calendar!.y);
  }
  await plan.click();
  await expect(page.getByTestId("exam-plan-editor")).toBeVisible();
});
