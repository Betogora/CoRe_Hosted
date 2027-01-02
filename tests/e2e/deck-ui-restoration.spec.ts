import { expect, test } from "@playwright/test";
import { matrixThemes, matrixViewports, VISUAL_MATRIX_VIEWPORTS, visualOutput } from "./support/visualMatrix.ts";
import { switchColorScheme } from "./support/navigationMenu.ts";

test("Im Stapelvergleich bleiben lange Namen begrenzt und Unterstapel klappbar", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/docs/ui-elements.html?preview=statistics");
  const product = page.locator(".catalog-product-preview");
  await product.getByRole("tab", { name: "Stapel", exact: true }).click();
  const table = product.getByRole("table", { name: "Stapel" });
  const child = table.getByRole("button", { name: "Stapelinhalte öffnen: Anatomie" });
  await expect(child).toBeVisible();
  await table.getByRole("button", { name: "Unterstapel von Medizin ausblenden" }).click();
  await expect(child).toHaveCount(0);
  await table.getByRole("button", { name: "Unterstapel von Medizin anzeigen" }).click();
  await expect(child).toBeVisible();
  await child.locator("span").last().evaluate((label) => {
    label.textContent = "Anatomie und Physiologie des Herz-Kreislauf-Systems mit klinischen Fallbeispielen und Notfallmedizin";
  });
  const frame = table.locator("..");
  expect(await frame.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

// Zoom extensions set the property. WebKit does not report it, so menus there still miss their trigger.
test("Ein Auswahlmenü öffnet auch bei per CSS vergrößerter Seite an seinem Feld @chromium", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/docs/ui-elements.html?preview=statistics");
  await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
  const trigger = page.getByLabel("Heatmap-Zeitraum");
  await trigger.click();
  const list = page.getByRole("listbox");
  await expect(list).toBeInViewport({ ratio: 1 });
  const left = (element: Element) => element.getBoundingClientRect().left;
  expect(Math.abs(await list.evaluate(left) - await trigger.evaluate(left))).toBeLessThanOrEqual(2);
});

test("Eine lange Frage lässt den Kopf des Karteneditors einzeilig", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  await page.goto("/docs/ui-elements.html?preview=deck-content");
  const product = page.locator(".catalog-product-preview");
  await product.getByRole("tab", { name: /^Karten/ }).click();
  await product.locator('[data-testid^="deck-card-"]').first().click();
  const editor = page.getByTestId("card-detail-dialog");
  await editor.locator("[data-card-editor-heading]").evaluate((heading) => {
    heading.textContent = "Welche Aufgabe haben die Mitochondrien in der Zelle und wie hängt sie mit der Bildung von ATP zusammen?";
  });
  const paging = (await editor.getByTestId("card-hit-navigation").boundingBox())!;
  const close = (await editor.getByRole("button", { name: "Detailansicht schließen", exact: true }).boundingBox())!;
  expect(Math.abs(close.y + close.height / 2 - (paging.y + paging.height / 2))).toBeLessThanOrEqual(2);
  expect(close.x).toBeGreaterThan(paging.x + paging.width);
});

test("Unterstapel zeigen den Zweig wie die Lernen-Liste und öffnen jeden Stapel direkt", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Stapelinhalte öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview");
  const tree = product.getByTestId("deck-content-substacks");
  const heading = product.getByTestId("deck-content-heading");
  const world = tree.getByTestId("content-deck-row-catalog-world");
  const europe = tree.getByTestId("content-deck-row-catalog-europe");
  const south = tree.getByTestId("content-deck-row-catalog-substack-0");
  const portugal = tree.getByTestId("content-deck-row-catalog-substack-1");
  const lisbon = tree.getByTestId("content-deck-row-catalog-substack-2");
  await expect(tree.getByRole("region", { name: "Stapelgruppe Welt-Hauptstädte", exact: true })).toBeVisible();
  await expect(world).toHaveAttribute("data-deck-depth", "0");
  await expect(europe).toHaveAttribute("data-deck-depth", "1");
  await expect(south).toHaveCount(0);
  await europe.getByRole("button", { name: /^Unterstapel von .* anzeigen$/ }).click();
  await expect(heading).toContainText("Welt-Hauptstädte");
  await expect(south).toBeVisible();
  await expect(portugal).toHaveCount(0);
  await south.getByRole("button", { name: /^Unterstapel von .* anzeigen$/ }).press("Enter");
  await portugal.getByRole("button", { name: /^Unterstapel von .* anzeigen$/ }).press("Space");
  await expect(lisbon).toBeVisible();
  await europe.getByRole("button", { name: /^Unterstapel von .* ausblenden$/ }).click();
  await expect(lisbon).toHaveCount(0);
  await expect(south).toHaveCount(0);
  await europe.getByRole("button", { name: /^Unterstapel von .* anzeigen$/ }).click();
  await expect(lisbon).toBeVisible();
  await portugal.getByRole("button", { name: /^Inhalte von .* öffnen$/ }).click();
  await expect(heading.getByRole("heading", { name: "Portugal", exact: true })).toBeVisible();
  const tabs = product.getByRole("tablist", { name: "Stapelinhalte", exact: true });
  await expect(tabs.getByRole("tab", { name: "Unterstapel", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(europe).toHaveCount(0);
  await expect(tree.getByTestId("content-deck-row-catalog-substack-1")).toHaveAttribute("data-deck-depth", "0");
  await lisbon.getByRole("button", { name: /^Inhalte von .* öffnen$/ }).click();
  await expect(heading.getByRole("heading", { name: "Lissabon", exact: true })).toBeVisible();
  await expect(tree).toContainText("Keine Unterstapel vorhanden");
  await expect(tree.getByRole("button", { name: "Karten lernen", exact: true })).toHaveClass(/core-action-primary/);
  await expect(product.getByTestId("deck-content-study")).toHaveCount(0);
});

test("Mit gewählten Kacheln zeigen Stapelinhalte direkte Unterstapel als Kacheln und tiefere im Blatt", async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem("core.deckView.v1", "tiles"));
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Stapelinhalte öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview");
  const tree = product.getByTestId("deck-content-substacks");
  const heading = product.getByTestId("deck-content-heading");
  const europe = tree.getByTestId("content-deck-row-catalog-europe");
  const portugal = page.getByTestId("content-deck-row-catalog-substack-1");
  const sheet = page.getByRole("dialog", { name: /^Unterstapel von Welt-Hauptstädte \/ Europa/ });
  await expect(europe).toBeVisible();
  await expect(tree.getByTestId("content-deck-row-catalog-world")).toHaveCount(0);
  await expect(portugal).toHaveCount(0);
  await europe.getByRole("button", { name: /^1 Unterstapel von Welt-Hauptstädte \/ Europa.* anzeigen$/ }).click();
  await expect(sheet.locator('[data-deck-row="true"]')).toHaveCount(3);
  await expect(portugal).toHaveAttribute("data-deck-depth", "1");
  await expect(heading).toContainText("Welt-Hauptstädte");
  await portugal.getByRole("button", { name: /^Inhalte von .* öffnen$/ }).click();
  await expect(heading.getByRole("heading", { name: "Portugal", exact: true })).toBeVisible();
  await expect(sheet).toHaveCount(0);
  const tabs = product.getByRole("tablist", { name: "Stapelinhalte", exact: true });
  await expect(tabs.getByRole("tab", { name: "Unterstapel", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(portugal).toHaveCount(0);
});

for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test(`Das Unterstapel-Blatt bleibt bei Menüs offen und gibt den Fokus zurück: ${viewport.width} px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto("/docs/ui-elements.html?preview=screens");
    await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
    await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
    const product = page.locator(".catalog-product-preview");
    await product.getByRole("button", { name: "Als Kacheln anzeigen", exact: true }).click();
    const tile = product.getByTestId("learn-deck-row-catalog-world");
    const before = await tile.boundingBox();
    const toggle = tile.getByRole("button", { name: /^\d+ Unterstapel von Welt-Hauptstädte (anzeigen|ausblenden)$/ });
    const sheet = page.getByRole("dialog", { name: "Unterstapel von Welt-Hauptstädte", exact: true });
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(sheet).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(await tile.boundingBox()).toEqual(before);
    if (viewport.width > 768) expect((await sheet.boundingBox())!.width).toBeCloseTo(before!.width, 0);
    await sheet.getByRole("button", { name: /^Stapeloptionen für Welt-Hauptstädte \/ Europa[^/]*$/ }).click();
    await expect(page.getByTestId("deck-options-menu-catalog-europe")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("deck-options-menu-catalog-europe")).toHaveCount(0);
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(toggle).toBeFocused();
  });
}

test("Escape bricht das Ziehen aus dem Blatt ab, und Drehen schließt das Blatt", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview");
  await product.getByRole("button", { name: "Als Kacheln anzeigen", exact: true }).click();
  const tile = product.getByTestId("learn-deck-row-catalog-world");
  const sheet = page.getByRole("dialog", { name: "Unterstapel von Welt-Hauptstädte", exact: true });
  await tile.getByRole("button", { name: /Unterstapel von Welt-Hauptstädte anzeigen$/ }).click();
  const source = (await sheet.getByTestId("learn-deck-row-catalog-europe").boundingBox())!;
  await page.mouse.move(source.x + 60, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + 90, source.y + source.height / 2 + 30, { steps: 4 });
  await expect(page.getByTestId("drag-chip")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("drag-chip")).toHaveCount(0);
  await page.mouse.up();
  await expect(sheet).toBeVisible();

  // Escape in the moment the chip appears, before the next frame.
  await page.evaluate(() => new MutationObserver((_, observer) => {
    if (!document.querySelector("[data-testid='drag-chip']")) return;
    observer.disconnect();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  }).observe(document.body, { childList: true, subtree: true }));
  await page.mouse.move(source.x + 60, source.y + source.height / 2);
  await page.mouse.down();
  await page.mouse.move(source.x + 90, source.y + source.height / 2 + 30);
  await page.mouse.up();
  await expect(page.getByTestId("drag-chip")).toHaveCount(0);
  await expect(sheet).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sheet).toHaveCount(0);
  await tile.getByRole("button", { name: /Unterstapel von Welt-Hauptstädte anzeigen$/ }).click();
  await expect(sheet).toBeVisible();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(sheet).toHaveCount(0);
});

test("Liste und Kacheln bleiben ohne Explorer und teilen die gespeicherte Auswahl mit dem Dashboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview");
  await expect(product.getByTestId("learn-deck-list")).toHaveAttribute("data-deck-view", "list");
  await expect(product.locator("[data-donut-segment], [data-donut-empty], .core-deck-tree-root-count, .core-deck-group-description")).toHaveCount(0);
  await product.getByRole("button", { name: "Als Kacheln anzeigen", exact: true }).click();
  await expect(product.getByTestId("learn-deck-tiles")).toBeVisible();
  await expect(product.getByTestId("deck-explorer")).toHaveCount(0);
  await expect(product.getByRole("button", { name: "Stapel wechseln", exact: true })).toHaveCount(0);
  await page.reload();
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
  await expect(product.getByTestId("learn-deck-tiles")).toBeVisible();
  await product.getByRole("button", { name: /Unterstapel von Welt-Hauptstädte anzeigen$/ }).click();
  // The focus moves into the sheet a frame after it shows; an Escape before that reaches the catalog view and closes it.
  await expect(page.getByRole("dialog", { name: "Unterstapel von Welt-Hauptstädte", exact: true }).getByRole("button", { name: "Unterstapel schließen", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await product.getByRole("button", { name: "Als Liste anzeigen", exact: true }).click();
  await expect(product.getByRole("button", { name: "Inhalte von Biologie öffnen", exact: true })).toBeVisible();
  await expect(product.getByRole("button", { name: /^Inhalte von Welt-Hauptstädte \/ Europa.*öffnen$/ })).toBeVisible();
  await page.reload();
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
  await expect(product.getByTestId("learn-deck-list")).toHaveAttribute("data-deck-view", "list");

  await product.getByRole("button", { name: "Als Kacheln anzeigen", exact: true }).click();
  await page.getByRole("button", { name: "Produktansicht schließen", exact: true }).click();
  await page.getByRole("button", { name: "Tagesübersicht öffnen", exact: true }).click();
  await expect(product.locator('[data-dashboard-widget="decks"]')).toBeVisible();
  await expect(product.getByRole("button", { name: "Als Liste anzeigen", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Produktansicht schließen", exact: true }).click();
  await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
  await expect(product.getByTestId("learn-deck-tiles")).toBeVisible();
});

test("Stapelinhalte behalten aktuelle Reiter und Lernaktion ohne zusätzliche Köpfe oder Anzahltexte", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Stapelinhalte öffnen", exact: true }).click();
  const product = page.locator(".catalog-product-preview");
  await expect(product.getByRole("group", { name: "Bereich in Lernen", exact: true })).toHaveCount(0);
  await expect(product).not.toContainText("Einschließlich");
  await expect(product).not.toContainText("direkter Unterstapel");
  await expect(product.locator("[data-donut-segment], [data-donut-empty], .core-deck-group-description")).toHaveCount(0);
  const tabs = product.getByRole("tablist", { name: "Stapelinhalte", exact: true });
  await expect(tabs.getByRole("tab")).toHaveCount(4);
  await tabs.getByRole("tab", { name: "Zusammenfassungen", exact: true }).click();
  await expect(product.getByTestId("deck-summaries-panel")).toBeVisible();
  await tabs.getByRole("tab", { name: "Mind Map", exact: true }).click();
  await expect(product.getByTestId("deck-mindmaps-panel")).toBeVisible();
  await expect(product.getByRole("button", { name: "Karten lernen", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Produktansicht schließen", exact: true }).click();
  await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
  const icons = product.locator("[data-deck-icon]");
  await expect(icons.first()).toBeVisible();
  expect(await icons.evaluateAll((elements) => elements.every((element) => {
    const style = getComputedStyle(element);
    return Number.parseFloat(style.borderRadius) < Number.parseFloat(style.width) / 2;
  }))).toBe(true);
});

test("Escape schließt einen Dialog auch nach einem Klick auf seinen Titel", async ({ page }) => {
  await page.goto("/docs/ui-elements.html#dialogs");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Dialoge");
  await page.getByRole("button", { name: "Löschdialog öffnen", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Stapel löschen?", exact: true });
  await dialog.getByRole("heading", { name: "Stapel löschen?", exact: true }).click();
  expect(await page.evaluate(() => document.activeElement?.closest('[role="dialog"]') == null)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("Wer in einem neuen Dialog schon ein Element gewählt hat, behält den Fokus", async ({ page }) => {
  await page.goto("/docs/ui-elements.html#dialogs");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Dialoge");
  // Holds the page's frames as a busy device does, so the choice falls before the dialog sets its start focus.
  await page.evaluate(() => {
    const request = window.requestAnimationFrame;
    const held: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (callback) => held.push(callback);
    Object.assign(window, { releaseFrames: () => {
      window.requestAnimationFrame = request;
      held.splice(0).forEach((callback) => callback(performance.now()));
      return new Promise((resolve) => request(() => request(resolve)));
    } });
  });
  await page.getByRole("button", { name: "Dialog S öffnen", exact: true }).click();
  const save = page.getByRole("dialog", { name: "Tags verwalten", exact: true }).getByRole("button", { name: "Speichern", exact: true });
  await save.focus();
  // Set together with the request for the start focus.
  await expect(page.locator("body")).toHaveCSS("overflow", "hidden");
  await page.evaluate(() => (window as unknown as { releaseFrames: () => Promise<void> }).releaseFrames());
  await expect(save).toBeFocused();
});

test("Gestapelte Dialoge: Escape schließt nur den obersten, Fokus kehrt zurück, die Seite bleibt bis zuletzt gesperrt", async ({ page }) => {
  await page.goto("/docs/ui-elements.html#dialogs");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Dialoge");
  const pageOverflow = () => page.evaluate(() => document.body.style.overflow);
  const unlocked = await pageOverflow();
  const opener = page.getByRole("button", { name: "Dialog S öffnen", exact: true });
  await opener.click();
  const frame = page.getByRole("dialog", { name: "Tags verwalten", exact: true });
  const cancel = frame.getByRole("button", { name: "Abbrechen", exact: true });
  await cancel.click();
  const confirm = page.getByRole("dialog", { name: "Änderungen verwerfen?", exact: true });
  await expect(confirm.getByRole("button", { name: "Weiter bearbeiten", exact: true })).toBeFocused();
  expect(await pageOverflow()).toBe("hidden");
  await confirm.getByRole("heading", { name: "Änderungen verwerfen?", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(frame).toBeVisible();
  await expect(cancel).toBeFocused();
  expect(await pageOverflow()).toBe("hidden");
  await page.keyboard.press("Escape");
  await expect(frame).toHaveCount(0);
  await expect(opener).toBeFocused();
  expect(await pageOverflow()).toBe(unlocked);
});

for (const theme of matrixThemes) {
  for (const viewport of visualOutput ? [...VISUAL_MATRIX_VIEWPORTS, { width: 1279, height: 900 }, { width: 1280, height: 900 }] : matrixViewports()) {
    test(`Stapelansichten: ${theme} bei ${viewport.width}×${viewport.height}`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.goto("/docs/ui-elements.html?preview=screens");
      await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
      if (theme === "dark") await switchColorScheme(page, "dark");
      const product = page.locator(".catalog-product-preview");
      const close = page.getByRole("button", { name: "Produktansicht schließen", exact: true });
      const capture = async (name: string) => {
        await expect(product).toBeVisible();
        expect(await product.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
        if (visualOutput) await page.screenshot({ path: testInfo.outputPath(`${name}.png`) });
      };
      await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
      await capture("learn-list");
      await product.getByRole("button", { name: "Stapeloptionen für Welt-Hauptstädte", exact: true }).click();
      await expect(page.getByTestId("deck-move-button-catalog-world")).toBeVisible();
      await capture("menu");
      await page.keyboard.press("Escape");
      await product.getByRole("button", { name: "Als Kacheln anzeigen", exact: true }).click();
      await capture("learn-tiles");
      await product.getByRole("button", { name: /Unterstapel von Welt-Hauptstädte anzeigen$/ }).click();
      // On the phone the close button takes the focus, otherwise the sheet itself.
      await expect(page.getByRole("dialog", { name: "Unterstapel von Welt-Hauptstädte", exact: true }).and(page.locator(":focus-within"))).toBeVisible();
      await capture("learn-branch");
      await page.keyboard.press("Escape");
      await product.getByRole("button", { name: "Inhalte von Welt-Hauptstädte öffnen", exact: true }).click();
      const tabs = product.getByRole("tablist", { name: "Stapelinhalte", exact: true });
      for (const [label, name] of [
        ["Unterstapel", "children"], ["Zusammenfassungen", "summary"],
        ["Mind Map", "mind-map"], ["Karten", "cards"],
      ]) {
        await tabs.getByRole("tab", { name: label, exact: true }).click();
        await close.press("Control+Home");
        await capture(`content-${name}`);
      }
      await close.click();
      await page.getByRole("button", { name: "Kartenverwaltung öffnen", exact: true }).click();
      await capture("cards");
      await close.click();
      await page.getByRole("button", { name: "Tagesübersicht öffnen", exact: true }).click();
      await capture("dashboard");
    });
  }
}

test("Sammlungsende, Schnellanlage und 200 Prozent Vergrößerung bleiben erreichbar", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  const product = page.locator(".catalog-product-preview");
  const close = page.getByRole("button", { name: "Produktansicht schließen", exact: true });
  for (const theme of matrixThemes) {
    if (theme === "dark") await switchColorScheme(page, "dark");
    for (const viewport of matrixViewports()) {
      await page.setViewportSize(viewport);
      await page.getByRole("button", { name: "Tagesübersicht öffnen", exact: true }).click();
      await close.press("Control+End");
      const decksWidget = product.locator('[data-dashboard-widget="decks"]');
      await expect(decksWidget.getByRole("heading", { name: "Oft gelernte Stapel", exact: true })).toBeVisible();
      const lastDeckRow = decksWidget.getByRole("button", { name: "Alle Stapel ansehen", exact: true });
      await lastDeckRow.scrollIntoViewIfNeeded();
      await expect(lastDeckRow).toBeInViewport({ ratio: 1 });
      if (visualOutput) await page.screenshot({ path: testInfo.outputPath(`${theme}-${viewport.width}-dashboard-decks.png`) });
      await close.click();
      await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
      await close.press("Control+End");
      await expect(product.getByRole("button", { name: "Anlegen", exact: true })).toBeInViewport();
      if (visualOutput) await page.screenshot({ path: testInfo.outputPath(`${theme}-${viewport.width}-learn-create.png`) });
      await close.click();
    }
    await page.evaluate(() => { document.documentElement.style.zoom = "2"; });
    await page.getByRole("button", { name: "Lernen öffnen", exact: true }).click();
    await expect(product.getByRole("button", { name: "Als Kacheln anzeigen", exact: true })).toBeVisible();
    expect(await product.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    if (visualOutput) await page.screenshot({ path: testInfo.outputPath(`${theme}-zoom-200-list.png`) });
    await product.getByRole("button", { name: "Als Kacheln anzeigen", exact: true }).click();
    await product.getByRole("button", { name: /Unterstapel von Welt-Hauptstädte anzeigen$/ }).click();
    await expect(page.getByRole("dialog", { name: "Unterstapel von Welt-Hauptstädte", exact: true })).toBeVisible();
    if (visualOutput) await page.screenshot({ path: testInfo.outputPath(`${theme}-zoom-200-branch.png`) });
    await page.keyboard.press("Escape");
    await product.getByRole("button", { name: "Als Liste anzeigen", exact: true }).click();
    await close.click();
    await page.evaluate(() => { document.documentElement.style.zoom = "1"; });
  }
});

test("Suchfeld: getippte Filter hinterlassen keine Zwischenstände, „Suche löschen“ leert auch das Feld @chromium", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=decks");
  const field = page.getByLabel("Karten durchsuchen", { exact: true }).last();
  await field.pressSequentially("is:due -tag:Unsicher");
  await expect(page.getByTestId("card-search-chips").last().getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: /^Erweiterte Suche/ }).last().click();
  await expect(page.getByTestId("card-search-expression")).toHaveText("is:due -tag:Unsicher");
  await page.getByRole("button", { name: "Suche löschen", exact: true }).click();
  await expect(field).toHaveValue("");
  await expect(page.getByTestId("card-search-expression")).toHaveText("Keine Filter");
});

test("Tags verwalten: suchen, umbenennen, mehrere zusammenführen, löschen und Karten anzeigen @chromium", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=decks");
  await page.getByRole("button", { name: /^Erweiterte Suche/ }).last().click();
  await page.getByRole("navigation", { name: "Filterkategorien" }).getByRole("button", { name: /^Tags/ }).click();
  await page.getByRole("button", { name: "Tags verwalten", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tags verwalten" });
  const row = (tag: string) => dialog.locator(`[data-tag="${tag}"]`);
  const action = (name: string) => dialog.getByRole("button", { name, exact: true });

  await dialog.getByLabel("Tags durchsuchen").fill("medizin herz");
  await expect(row("Medizin::Anatomie::Herz")).toBeVisible();
  await expect(row("Hauptstadt")).toHaveCount(0);
  await dialog.getByLabel("Tags durchsuchen").fill("");

  // Der eigene Name ist keine Zusammenführung; Escape verlässt nur den Schritt.
  await row("Merksatz").locator("label").click();
  await action("Umbenennen").click();
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await expect(action("Umbenennen")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(action("Umbenennen")).toBeFocused();
  await action("Auswahl aufheben").click();

  await row("Klausur-Januar").locator("label").click();
  await row("klausur_januar").locator("label").click();
  await action("Zusammenführen").click();
  await action("Zusammenführen").click();
  await expect(row("klausur_januar")).toHaveCount(0);
  await expect(row("Klausur-Januar")).toContainText("38 Inhalte");
  await expect(page.getByText(/^Tags bei .* zusammengeführt/)).toBeVisible();

  // Eine vom Filter verdeckte Auswahl nennt die Löschfrage beim Namen.
  await row("Vokabel").locator("label").click();
  await dialog.getByLabel("Tags durchsuchen").fill("haupt");
  await action("Löschen").click();
  const question = dialog.getByRole("group", { name: "Tag löschen" });
  await expect(question).toContainText("„Vokabel“ samt 2 Untertags löschen?");
  await question.getByRole("button", { name: "Löschen", exact: true }).click();
  await dialog.getByLabel("Tags durchsuchen").fill("");
  await expect(row("Vokabel")).toHaveCount(0);

  await row("Unsicher").locator("label").click();
  await action("Karten anzeigen").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("card-search-chips").last()).toContainText("Unsicher");
});

test("Tags verwalten in einem Stapel: „Karten anzeigen“ sucht im ganzen Konto", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=deck-content");
  await page.getByRole("tab", { name: "Karten", exact: true }).click();
  await page.getByRole("button", { name: /^Erweiterte Suche/ }).last().click();
  await page.getByRole("navigation", { name: "Filterkategorien" }).getByRole("button", { name: /^Tags/ }).click();
  await page.getByRole("button", { name: "Tags verwalten", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Tags verwalten" });
  await dialog.locator('[data-tag="Unsicher"] label').click();
  await dialog.getByRole("button", { name: "Karten anzeigen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Karten", exact: true })).toHaveCount(0);
  await expect(page.getByPlaceholder("In Stapeln, Karten und Tags suchen")).toBeVisible();
  await expect(page.getByTestId("card-search-chips").last()).toContainText("Unsicher");
});
