import { expect, test, type Page, type Locator } from "@playwright/test";
import type { LearningSummary } from "#web/learningSummaries.ts";
import { VISUAL_MATRIX_VIEWPORTS, visualOutput } from "./support/visualMatrix.ts";

test.setTimeout(90_000);
async function openSummaries(page: Page) {
  await page.goto("./docs/ui-elements.html?preview=screens");
  await page.getByRole("button", { name: "Zusammenfassungen öffnen", exact: true }).click();
  const panel = page.getByTestId("deck-summaries-panel");
  await expect(panel.getByTestId("summary-list")).toBeVisible();
  return panel;
}
async function saveOnLeave(page: Page, panel: Locator) {
  await panel.getByRole("button", { name: "Alle Zusammenfassungen", exact: true }).click();
  await page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true }).getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(panel.getByTestId("summary-list")).toBeVisible();
}
const aiForm = (page: Page) => page.getByRole("group", { name: "Zusammenfassung mit KI erstellen", exact: true });
const lengthOption = (form: Locator, name: string) => form.getByRole("group", { name: "Länge", exact: true }).getByRole("button", { name, exact: true });
async function openAiSettings(page: Page, panel: Locator) {
  await panel.getByRole("button", { name: "Zusammenfassung mit KI erstellen", exact: true }).click();
  await aiForm(page).getByRole("button", { name: "Erweiterte Einstellungen", exact: true }).click();
  return aiForm(page);
}

test("Schreiben öffnet einen Entwurf; Speichern erfolgt beim Verlassen und bleibt nach Reload erhalten", async ({ page }) => {
  const panel = await openSummaries(page);
  await panel.getByRole("button", { name: "Zusammenfassung schreiben", exact: true }).click();
  const editor = panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true });
  await expect(editor).toBeEmpty();
  await panel.getByRole("textbox", { name: "Titel der Zusammenfassung", exact: true }).fill("Meine eigene Fassung");
  await editor.fill("Mein selbst geschriebener Überblick.");
  await panel.getByRole("button", { name: "Alle Zusammenfassungen", exact: true }).click();
  const guard = page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true });
  await guard.getByRole("button", { name: "Weiter bearbeiten", exact: true }).click();
  await expect(editor).toHaveText("Mein selbst geschriebener Überblick.");
  await saveOnLeave(page, panel);
  await page.reload();
  await page.getByRole("button", { name: "Zusammenfassungen öffnen", exact: true }).click();
  await panel.getByRole("button", { name: "Zusammenfassung „Meine eigene Fassung“ öffnen", exact: true }).click();
  await expect(editor).toHaveText("Mein selbst geschriebener Überblick.");
  await editor.fill("Nicht übernehmen");
  await panel.getByRole("button", { name: "Alle Zusammenfassungen", exact: true }).click();
  await guard.getByRole("button", { name: "Verwerfen", exact: true }).click();
  await panel.getByRole("button", { name: "Zusammenfassung „Meine eigene Fassung“ öffnen", exact: true }).click();
  await expect(editor).toHaveText("Mein selbst geschriebener Überblick.");
});

test("KI-Einstellungen und Quellen liefern einen Entwurf; erst Speichern übernimmt das bearbeitete Ergebnis", async ({ page }) => {
  const panel = await openSummaries(page);
  const form = await openAiSettings(page, panel);
  await form.locator('input[type="file"]').setInputFiles({ name: "skript.txt", mimeType: "text/plain", buffer: Buffer.from("ATP ist ein Energieträger. ADP besitzt zwei Phosphatgruppen.") });
  await expect(form).toContainText("skript.txt");
  await form.getByRole("group", { name: "Material", exact: true }).getByRole("button", { name: "Nur Quelle", exact: true }).click();
  await lengthOption(form, "Kurz").click();
  await form.getByRole("button", { name: "Mit KI erstellen", exact: true }).click();
  const editor = panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true });
  await expect(editor).toContainText("ATP ist ein Energieträger");
  await panel.getByRole("textbox", { name: "Titel der Zusammenfassung", exact: true }).fill("KI aus einer Textquelle");
  await editor.fill("Mein bearbeitetes KI-Ergebnis.");
  await panel.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Gespeichert", exact: true })).toBeDisabled();
  await page.reload();
  await page.getByRole("button", { name: "Zusammenfassungen öffnen", exact: true }).click();
  await panel.getByRole("button", { name: "Zusammenfassung „KI aus einer Textquelle“ öffnen", exact: true }).click();
  await expect(editor).toHaveText("Mein bearbeitetes KI-Ergebnis.");
});

test("KI-Fehler erhalten Formular und vorhandene Fassungen", async ({ page }) => {
  const panel = await openSummaries(page);
  await page.getByRole("combobox", { name: "KI-Demoantwort", exact: true }).click();
  await page.getByRole("option", { name: "Fehler", exact: true }).click();
  const form = await openAiSettings(page, panel);
  await lengthOption(form, "Kurz").click();
  await form.getByRole("button", { name: "Mit KI erstellen", exact: true }).click();
  await expect(form).toContainText("Der KI-Dienst ist momentan nicht erreichbar");
  await expect(lengthOption(form, "Kurz")).toHaveAttribute("aria-pressed", "true");
  await form.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true }).getByRole("button", { name: "Verwerfen", exact: true }).click();
  await expect(panel.getByTestId("summary-list").getByRole("button", { name: /öffnen$/ })).toHaveCount(3);
});

test("Ein Oberstapel zeigt die Fassungen seiner Unterstapel gruppiert und öffnet sie wie eigene", async ({ page }) => {
  const panel = await openSummaries(page), list = panel.getByTestId("summary-list");
  const subdeck = "Europa – ein sehr langer Name für schmale Ansichten";
  const group = list.locator("section").filter({ has: page.getByRole("heading", { name: `Unterstapel Welt-Hauptstädte / ${subdeck}`, exact: true }) });
  const own = list.locator("section").first();
  await expect(own.getByRole("heading", { name: "Welt-Hauptstädte", exact: true })).toBeVisible();
  await expect(own.getByRole("button", { name: /öffnen$/ })).toHaveCount(2);
  await expect(group.getByRole("button", { name: /öffnen$/ })).toHaveCount(1);
  await panel.getByRole("textbox", { name: "Zusammenfassungen durchsuchen", exact: true }).fill("Paris");
  await expect(list.getByRole("button", { name: /öffnen$/ })).toHaveCount(1);
  await group.getByRole("button", { name: "Zusammenfassung „Westeuropa“ öffnen", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "Titel der Zusammenfassung", exact: true })).toHaveValue("Westeuropa");
  await panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true }).fill("Paris liegt an der Seine.");
  await saveOnLeave(page, panel);
  await page.reload();
  await page.getByRole("button", { name: "Zusammenfassungen öffnen", exact: true }).click();
  await expect(group).toContainText("Paris liegt an der Seine.");
});

test("Modulladefehler nach einem Update erhalten die Einstellungen ohne Reload", async ({ page }) => {
  const panel = await openSummaries(page);
  await page.getByRole("combobox", { name: "KI-Demoantwort", exact: true }).click();
  await page.getByRole("option", { name: "Ladefehler nach Update", exact: true }).click();
  const form = await openAiSettings(page, panel);
  await form.getByRole("textbox", { name: "Fokus (optional)", exact: true }).fill("Energiehaushalt");
  await lengthOption(form, "Kurz").click();
  await form.getByRole("button", { name: "Mit KI erstellen", exact: true }).click();
  await expect(form).toContainText("Ein Teil von CoRe konnte nicht geladen werden.");
  await expect(form.getByRole("textbox", { name: "Fokus (optional)", exact: true })).toHaveValue("Energiehaushalt");
  await expect(lengthOption(form, "Kurz")).toHaveAttribute("aria-pressed", "true");
  await expect(form.getByRole("button", { name: "Mit KI erstellen", exact: true })).toBeEnabled();
});

test("Speicherfehler bleiben im Verlassen-Dialog sichtbar und der Entwurf geht nicht verloren", async ({ page }) => {
  const panel = await openSummaries(page);
  await panel.getByRole("button", { name: "Zusammenfassung schreiben", exact: true }).click();
  const editor = panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true });
  await editor.fill("Mein eigener Text");
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args: Parameters<typeof original>) {
      if (args[1] === "readwrite") throw new Error("Der lokale Speicher ist nicht verfügbar.");
      return original.apply(this, args);
    };
  });
  await panel.getByRole("button", { name: "Alle Zusammenfassungen", exact: true }).click();
  const guard = page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true });
  await guard.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(guard).toContainText("Der lokale Speicher ist nicht verfügbar.");
  await guard.getByRole("button", { name: "Weiter bearbeiten", exact: true }).click();
  await expect(editor).toHaveText("Mein eigener Text");
});

test("Ein Dokument wächst ohne Seitenumbruch; Text, Schrift und Zeichnungen bleiben beim Speichern erhalten", async ({ page }) => {
  const panel = await openSummaries(page);
  await panel.getByRole("button", { name: "Zusammenfassung „Europa im Überblick“ öffnen", exact: true }).click();
  const editor = panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true });
  const paragraphs = Array.from({ length: 90 }, (_, index) => `<p><strong>Absatz ${index + 1}</strong> erklärt einen Zusammenhang mit Beispielen und erhält alle Inhalte.</p>`).join("");
  await editor.evaluate((element, html) => { element.innerHTML = html; element.dispatchEvent(new InputEvent("input", { bubbles: true })); }, paragraphs);
  await expect(panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten" })).toHaveCount(1);
  await expect(editor).toContainText("Absatz 90");
  expect((await editor.boundingBox())!.height).toBeGreaterThan(2000);
  await panel.getByRole("combobox", { name: "Schrift", exact: true }).click();
  await page.getByRole("option", { name: "Serif", exact: true }).click();
  // The closing list hands the focus back to its field; typing before that would end up there.
  await expect(panel.getByRole("combobox", { name: "Schrift", exact: true })).toBeFocused();
  await panel.getByRole("spinbutton", { name: "Schriftgröße in Pixel", exact: true }).fill("22");
  await panel.getByRole("spinbutton", { name: "Schriftgröße in Pixel", exact: true }).press("Enter");
  await panel.getByRole("button", { name: "Schriftgröße erhöhen", exact: true }).click();
  await expect(editor).toHaveCSS("font-size", "23px");
  await editor.evaluate((element) => { element.innerHTML = "<p>Text mit Zeichnung.</p>"; element.dispatchEvent(new InputEvent("input", { bubbles: true })); });
  await expect(editor.locator("b,strong")).toHaveCount(0);
  await editor.press("ControlOrMeta+a");
  await panel.getByRole("button", { name: "Fett", exact: true }).click();
  await expect(editor.locator("b,strong")).toHaveText("Text mit Zeichnung.");
  await panel.getByRole("button", { name: "Stift", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Fett", exact: true })).toBeHidden();
  await panel.getByRole("button", { name: "Stiftfarbe Rot", exact: true }).click();
  await panel.getByRole("group", { name: "Strichstärke", exact: true }).getByRole("button", { name: "Dick", exact: true }).click();
  const drawing = panel.getByRole("img", { name: "Zeichenfläche Zusammenfassung", exact: true });
  await drawing.scrollIntoViewIfNeeded();
  const box = (await drawing.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 180); await page.mouse.down();
  await page.mouse.move(box.x + 180, box.y + 220, { steps: 8 }); await page.mouse.up();
  await expect(drawing.locator("path")).toHaveCount(1);
  await expect(drawing.locator("path")).toHaveAttribute("stroke", "#e5484d");
  await expect(drawing.locator("path")).toHaveAttribute("stroke-width", "8");
  await panel.getByRole("button", { name: "Zeichenmarker", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Markerfarbe Gelb", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("button", { name: "Gerade auf Textzeile", exact: true })).toHaveAttribute("aria-pressed", "true");
  const row = (await editor.boundingBox())!;
  await page.mouse.move(row.x + 40, row.y + 40); await page.mouse.down();
  await page.mouse.move(row.x + 140, row.y + 30, { steps: 6 }); await page.mouse.up();
  await expect(editor.locator('span[style*="background-color"]')).toHaveCount(1);
  await expect(drawing.locator("path")).toHaveCount(1);
  await panel.getByRole("button", { name: "Radierer", exact: true }).click();
  await drawing.locator("path").last().click();
  await expect(drawing.locator("path")).toHaveCount(0);
  await panel.getByRole("button", { name: "Zeichnung rückgängig", exact: true }).click();
  await panel.getByRole("button", { name: "Stift", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Stiftfarbe Rot", exact: true })).toHaveAttribute("aria-pressed", "true");
  await saveOnLeave(page, panel);
  await page.reload(); await page.getByRole("button", { name: "Zusammenfassungen öffnen", exact: true }).click();
  await panel.getByRole("button", { name: "Zusammenfassung „Europa im Überblick“ öffnen", exact: true }).click();
  await expect(editor.locator("b,strong")).toHaveText("Text mit Zeichnung.");
  await expect(panel.getByRole("combobox", { name: "Schrift", exact: true })).toContainText("Serif");
  await expect(panel.getByRole("spinbutton", { name: "Schriftgröße in Pixel", exact: true })).toHaveValue("23");
  await expect(drawing.locator("path")).toHaveCount(1);
});

test("Alte Seiten öffnen als ein Text; Zeichnungen überstehen Bearbeiten, Radieren und Speichern", async ({ page }) => {
  const panel = await openSummaries(page);
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("core.learningSummaries.v2.catalog-summaries");
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result, transaction = db.transaction("summaries", "readwrite"), store = transaction.objectStore("summaries"), request = store.getAll();
        request.onsuccess = () => {
          const record = (request.result as { id: string; deckId: string; summary: LearningSummary; revision: number | null; pending: boolean }[]).find((item) => item.summary.title === "Europa im Überblick")!;
          record.summary.pageFormat = "landscape";
          record.summary.pages = [
            { id: "old-one", html: "<p>Erste alte Seite.</p>", strokes: [{ id: "same", tool: "pen", space: "landscape", color: "#657494", width: 3, points: [[80, 160], [200, 200]] }] },
            { id: "old-two", html: "<p>Zweite alte Seite.</p>", strokes: [{ id: "same", tool: "marker", space: "portrait", color: "#e4bf63", width: 12, points: [[80, 160], [200, 200]] }] },
          ];
          store.put(record);
        };
        transaction.oncomplete = () => { db.close(); resolve(); };
        transaction.onerror = () => { db.close(); reject(transaction.error); };
      };
    });
  });
  await page.reload(); await page.getByRole("button", { name: "Zusammenfassungen öffnen", exact: true }).click();
  await panel.getByRole("button", { name: "Zusammenfassung „Europa im Überblick“ öffnen", exact: true }).click();
  const editor = panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true });
  await expect(editor).toContainText("Erste alte Seite."); await expect(editor).toContainText("Zweite alte Seite.");
  const drawing = panel.getByRole("img", { name: "Zeichenfläche Zusammenfassung", exact: true });
  await expect(drawing.locator("path")).toHaveCount(2);
  await panel.getByRole("button", { name: "Radierer", exact: true }).click();
  await drawing.locator("g").first().locator("path").last().click();
  await expect(drawing.locator("g")).toHaveCount(1);
  await panel.getByRole("button", { name: "Zeichnung rückgängig", exact: true }).click();
  await panel.getByRole("button", { name: "Schreiben", exact: true }).click();
  await editor.fill("Erste alte Seite. Zweite alte Seite. Neuer Zusatz.");
  await saveOnLeave(page, panel);
  await page.reload(); await page.getByRole("button", { name: "Zusammenfassungen öffnen", exact: true }).click();
  await panel.getByRole("button", { name: "Zusammenfassung „Europa im Überblick“ öffnen", exact: true }).click();
  await expect(editor).toHaveText("Erste alte Seite. Zweite alte Seite. Neuer Zusatz.");
  await expect(drawing.locator("path")).toHaveCount(2);
});

test("Zusammenfassungseditor: visuelle Pflichtmatrix für Text und Zeichenwerkzeuge", async ({ page }, testInfo) => {
  test.skip(!visualOutput, "Die vollständige Sichtmatrix wird gezielt ausgeführt.");
  test.setTimeout(300_000);
  const panel = await openSummaries(page);
  await panel.getByRole("button", { name: "Zusammenfassung „Europa im Überblick“ öffnen", exact: true }).click();
  for (const size of VISUAL_MATRIX_VIEWPORTS) {
    await page.setViewportSize(size);
    for (const theme of ["light", "dark"]) {
      await page.evaluate((mode) => { document.documentElement.dataset.coreTheme = mode; }, theme);
      for (const mode of ["Schreiben", "Stift", "Zeichenmarker", "Radierer"]) {
        await panel.getByRole("button", { name: mode, exact: true }).click();
        await panel.locator(".core-summary-tools").scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`${size.width}-${theme}-${mode}.png`), animations: "disabled" });
        expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByRole("button", { name: "Schreiben", exact: true }).click();
  await panel.getByRole("button", { name: "Vollbild", exact: true }).click();
  const workspace = page.getByRole("dialog", { name: "Zusammenfassung bearbeiten – Arbeitsfläche", exact: true });
  await workspace.getByRole("button", { name: "Textfarbe", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("390-text-color.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  if (await workspace.isVisible()) await workspace.getByRole("button", { name: "Vollbild beenden", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Vollbild", exact: true })).toBeFocused();
});

test("Zusammenfassungsliste: Reihenfolge, Aktionsflächen und KI-Formular", async ({ page }) => {
  const panel = await openSummaries(page);
  const search = panel.getByRole("textbox", { name: "Zusammenfassungen durchsuchen", exact: true });
  const list = panel.getByTestId("summary-list");
  const ai = panel.getByRole("button", { name: "Zusammenfassung mit KI erstellen", exact: true });
  expect((await ai.boundingBox())!.y).toBeLessThan((await search.boundingBox())!.y);
  expect((await search.boundingBox())!.y).toBeLessThan((await list.boundingBox())!.y);
  await expect(ai.locator("button")).toHaveCount(0);
  await expect(panel).not.toContainText("Auf diesem Gerät gespeichert");
  await search.fill("Lissabon");
  await expect(list.getByRole("button", { name: /öffnen$/ })).toHaveCount(1);
  await search.fill("nicht vorhanden");
  await expect(panel).toContainText("Keine passende Zusammenfassung gefunden.");
  await expect(ai).toBeVisible();
  await ai.click();
  const form = aiForm(page), deckOnly = form.getByRole("group", { name: "Grundlage", exact: true }).getByRole("button", { name: "Nur dieser Stapel", exact: true });
  await expect(ai).toHaveAttribute("aria-expanded", "true");
  await expect(deckOnly).toBeFocused();
  await expect(form.getByRole("combobox", { name: "Darstellung", exact: true })).toHaveCount(0);
  await deckOnly.click();
  await expect(deckOnly).toHaveAttribute("aria-pressed", "true");
  await form.getByRole("button", { name: "Erweiterte Einstellungen", exact: true }).click();
  await expect(form.getByRole("checkbox", { name: "Karten verlinken und Quellenstellen anzeigen", exact: true })).not.toBeChecked();
  await form.getByRole("combobox", { name: "Darstellung", exact: true }).click();
  await page.getByRole("option", { name: "Stichpunkte", exact: true }).click();
  // Until the list has closed, it takes the Escape key itself.
  await expect(form.getByRole("combobox", { name: "Darstellung", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  const guard = page.getByRole("dialog", { name: "Änderungen übernehmen?", exact: true });
  await guard.getByRole("button", { name: "Weiter bearbeiten", exact: true }).click();
  await expect(form.getByRole("combobox", { name: "Darstellung", exact: true })).toContainText("Stichpunkte");
  await form.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await guard.getByRole("button", { name: "Verwerfen", exact: true }).click();
  await expect(form).not.toBeVisible();
  await expect(ai).toBeFocused();
  await panel.getByRole("button", { name: "Zusammenfassung schreiben", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true })).toBeEmpty();
  await expect(panel.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
});

test("Löschen fragt nach, entfernt nur die gewählte Fassung und bleibt nach Reload", async ({ page }) => {
  const panel = await openSummaries(page);
  const list = panel.getByTestId("summary-list");
  const versions = list.getByRole("button", { name: /öffnen$/ });
  const before = await versions.count();
  const title = (await versions.first().getAttribute("aria-label"))!.match(/„(.+)“/)![1];
  const remove = list.getByRole("button", { name: `Zusammenfassung „${title}“ löschen`, exact: true });
  const dialog = page.getByRole("dialog", { name: "Zusammenfassung löschen?", exact: true });
  await remove.click();
  await expect(dialog).toContainText(`„${title}“ wird auf allen Geräten gelöscht.`);
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(versions).toHaveCount(before);
  await remove.click();
  await dialog.getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(versions).toHaveCount(before - 1);
  await expect(list.getByRole("button", { name: `Zusammenfassung „${title}“ öffnen`, exact: true })).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Zusammenfassungen öffnen", exact: true }).click();
  await expect(versions).toHaveCount(before - 1);
});

test("Zusammenfassungsliste und KI-Formular: visuelle Pflichtmatrix", async ({ page }, testInfo) => {
  test.skip(!visualOutput, "Die vollständige Sichtmatrix wird gezielt ausgeführt.");
  test.setTimeout(300_000);
  const catalogPanel = await openSummaries(page);
  await catalogPanel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("catalog-list.png"), animations: "disabled" });
  await page.getByRole("button", { name: "Stapelinhalte öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview");
  await product.getByRole("tablist", { name: "Stapelinhalte", exact: true }).getByRole("tab", { name: "Zusammenfassungen", exact: true }).click();
  const panel = product.getByTestId("deck-summaries-panel");
  await expect(panel.getByTestId("summary-list")).toBeVisible();
  for (const size of [{ width: 320, height: 720 }, { width: 360, height: 800 }, { width: 390, height: 844 }, { width: 430, height: 932 }, { width: 1279, height: 900 }, { width: 1280, height: 900 }, { width: 1280, height: 720 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(size);
    for (const theme of ["light", "dark"]) {
      await page.evaluate((mode) => { document.documentElement.dataset.coreTheme = mode; }, theme);
      await product.evaluate((element) => element.scrollTo({ top: 0 }));
      await page.screenshot({ path: testInfo.outputPath(`${size.width}-${theme}-list-top.png`), animations: "disabled" });
      await panel.getByRole("button", { name: "Zusammenfassung schreiben", exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`${size.width}-${theme}-list.png`), animations: "disabled" });
      expect(await panel.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await panel.getByRole("button", { name: "Zusammenfassung mit KI erstellen", exact: true }).click();
      const form = aiForm(page);
      await page.screenshot({ path: testInfo.outputPath(`${size.width}-${theme}-form.png`), animations: "disabled" });
      const triggerBox = (await panel.getByRole("button", { name: "Zusammenfassung mit KI erstellen", exact: true }).boundingBox())!;
      const box = (await form.boundingBox())!;
      expect(Math.abs(box.x - triggerBox.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.width - triggerBox.width)).toBeLessThanOrEqual(1);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      await form.getByRole("button", { name: "Erweiterte Einstellungen", exact: true }).click();
      await form.getByRole("combobox", { name: "Darstellung", exact: true }).click();
      await page.screenshot({ path: testInfo.outputPath(`${size.width}-${theme}-select.png`), animations: "disabled" });
      await page.keyboard.press("Escape");
      await form.getByRole("button", { name: "Mit KI erstellen", exact: true }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`${size.width}-${theme}-settings.png`), animations: "disabled" });
      expect(await form.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
      await page.keyboard.press("Escape");
      await expect(form).not.toBeVisible();
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
  await panel.scrollIntoViewIfNeeded();
  await panel.getByRole("button", { name: "Zusammenfassung mit KI erstellen", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("200-percent-form.png"), animations: "disabled" });
});

test("Am Desktop schließt das Kreuz das Seitenfenster der Lernsitzung, der Entwurf bleibt und der Fokus kehrt zurück", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("./docs/ui-elements.html?preview=study");
  const toggle = page.getByRole("button", { name: "Zusammenfassung", exact: true });
  await toggle.click();
  const panel = page.getByTestId("study-side-panel");
  const editor = panel.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true });
  await editor.fill(["Entwurf aus der Lernsitzung", ...Array.from({ length: 60 }, (_, index) => `Zeile ${index + 1}`)].join("\n"));
  const close = panel.getByRole("button", { name: "Zusammenfassung schließen", exact: true });
  await expect(close).toBeInViewport();
  expect(await editor.evaluate((element) => {
    const content = element.closest(".core-study-side-content")!;
    content.scrollTo(0, 400);
    return content.scrollTop;
  })).toBeGreaterThan(0);
  await expect(close).toBeInViewport();
  // The catalog's sticky bar lies over the top of the fixed panel, so the button is pressed by keyboard.
  await close.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  await expect(editor).toContainText("Entwurf aus der Lernsitzung");
});
