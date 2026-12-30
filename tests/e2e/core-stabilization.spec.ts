import { expect, test, type Locator } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { readActiveAccountState as readAppState, resetToFreshLocalState, shareFreshLocalState } from "./support/appState.ts";
import { collectBrowserErrors } from "./support/browserErrors.ts";
import { chooseCoreSelectOption } from "./support/coreSelect.ts";
import { loadE2EEnvironment } from "./support/e2eEnvironment.ts";
import { deckSettingsDialog, openSettingsArea, settingsDialog } from "./support/settingsDialog.ts";
import { openNavigationMenuItem } from "./support/navigationMenu.ts";
import { matrixViewports, visualOutput } from "./support/visualMatrix.ts";
import { DECK_IDS, deckReviewEventCount, findOriginLeakBeforeReveal, mainMenu } from "./support/worldCapitalsDecks.ts";
import { stableId } from "#core/ids.ts";

async function animationsFinished(locator: Locator) {
  // Chromium can leave a finished CSS transition's `finished` promise unresolved, so poll the play state instead.
  await expect.poll(() => locator.evaluate((element: HTMLElement) => element.getAnimations({ subtree: true }).some((animation) => animation.playState === "running"))).toBe(false);
}

async function hasVisibleOutline(locator: Locator) {
  return locator.evaluate((element) => {
    const style = window.getComputedStyle(element);
    const color = style.outlineColor.replace(/\s/g, "");
    return style.outlineStyle !== "none"
      && Number.parseFloat(style.outlineWidth) > 0
      && color !== "transparent"
      && !color.endsWith(",0)");
  });
}

test("dashboard deck rows start learning from their play action and keep the learning overview separate", async ({ page }: any) => {
  await resetToFreshLocalState(page, { waitForCloud: false });

  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await expect(page).toHaveURL(/\/lernen$/);
  await expect(page.getByRole("heading", { name: "Lernen", exact: true })).toBeVisible();

  await page.goBack();
  const deckRow = page.getByRole("button", { name: "Welt-Hauptstädte lernen", exact: true });
  await deckRow.click();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();

  await page.getByRole("button", { name: "Lernmodus verlassen" }).click();
  await expect(deckRow).toBeVisible();
  await deckRow.press("Enter");
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
});

test("gemeinsame Dropdowns schließen durch erneutes Antippen und behalten Auswahl und Tastaturbedienung", async ({ browser, context }) => {
  const touchContext = await browser.newContext({
    baseURL: "http://127.0.0.1:5190/",
    storageState: await context.storageState(),
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await touchContext.newPage();
    await resetToFreshLocalState(page, { path: "/?settings=tagesrunde" });
    const trigger = page.locator('button[aria-label="Kartenreihenfolge"]');
    const rowTitle = page.locator(".core-settings-row-title", { hasText: /^Kartenreihenfolge$/ });
    const firstOption = "Fällige Karten zuerst";
    const otherOption = "Neue und fällige mischen";
    for (const touch of [true, false]) {
      await page.setViewportSize({ width: touch ? 390 : 1440, height: touch ? 844 : 900 });
      await trigger.scrollIntoViewIfNeeded();
      const box = await trigger.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      const activate = () => touch
        ? page.touchscreen.tap(box!.x + box!.width / 2, box!.y + box!.height / 2)
        : page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
      const selectedLabel = await trigger.textContent();
      for (let repeat = 0; repeat < 3; repeat += 1) {
        await activate();
        await expect(trigger).toHaveAttribute("aria-expanded", "true");
        await activate();
        await expect(trigger).toHaveAttribute("aria-expanded", "false");
        await expect(trigger).toHaveText(selectedLabel!);
        await expect(trigger).toBeFocused();
      }
      await activate();
      if (touch) await page.getByRole("option", { name: otherOption, exact: true }).tap();
      else await page.getByRole("option", { name: otherOption, exact: true }).click();
      await expect(trigger).toHaveText(otherOption);
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await activate();
      await expect(page.getByRole("option", { name: otherOption, exact: true })).toBeFocused();
      const outside = (await rowTitle.boundingBox())!;
      if (touch) await page.touchscreen.tap(outside.x + 2, outside.y + outside.height / 2);
      else await page.mouse.click(outside.x + 2, outside.y + outside.height / 2);
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await trigger.press("Enter");
      await expect(page.getByRole("option", { name: otherOption, exact: true })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await trigger.press("ArrowDown");
      await expect(page.getByRole("option", { name: otherOption, exact: true })).toBeFocused();
      await page.keyboard.press("Home");
      await expect(page.getByRole("option", { name: firstOption, exact: true })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(trigger).toHaveText(firstOption);
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await expect(trigger).toBeFocused();
    }
  } finally {
    await touchContext.close();
  }
});

async function expectYearCells(grid: Locator) {
  const layout = await grid.evaluate((element: HTMLElement) => {
    const dayCells = [...element.querySelectorAll<HTMLElement>("span[aria-label]")];
    const firstDayStyle = window.getComputedStyle(dayCells[0]);
    const firstDayRect = dayCells[0].getBoundingClientRect();
    const today = element.querySelector<HTMLElement>('[class*="ring-2"]');
    const weekdayLabel = element.querySelector<HTMLElement>("span.sticky");
    const scrollerBottom = (element.closest<HTMLElement>("[aria-label^='Horizontal scrollbare Lern-Heatmap']") ?? element).getBoundingClientRect().bottom;
    return {
      allRowsVisible: dayCells.every((cell) => cell.getBoundingClientRect().bottom <= scrollerBottom + 1),
      cellWidth: firstDayRect.width,
      cellHeight: firstDayRect.height,
      cellRadius: firstDayStyle.borderRadius,
      todayShadow: today ? window.getComputedStyle(today).boxShadow : "none",
      weekdayLabelsSticky: weekdayLabel ? window.getComputedStyle(weekdayLabel).position === "sticky" : false,
    };
  });
  expect(layout).toMatchObject({ weekdayLabelsSticky: true, allRowsVisible: true });
  expect(layout.cellHeight).toBeCloseTo(layout.cellWidth, 1);
  expect(layout.cellWidth).toBeGreaterThanOrEqual(12);
  expect(Number.parseFloat(layout.cellRadius)).toBeLessThanOrEqual(layout.cellWidth / 3);
  expect(layout.cellWidth).toBeLessThanOrEqual(32);
  expect(layout.todayShadow).not.toBe("none");
}

test.describe("ohne Änderung an Konto und App-Zustand, auf einem gemeinsamen Reset", () => {
  const freshPage = shareFreshLocalState();

  test("dashboard heatmap keeps band, controls, period views and year cells inside every responsive width", async () => {
    const page = await freshPage();

    const viewports = visualOutput ? [1440, 1280, 1279, 1152, 1024, 900, 768, 700, 640, 639, 390, 320] : [1440, 1280, 1279, 768, 640, 639, 390, 320];
    for (const period of [
      { label: "Woche", value: "week" },
      { label: "Monat", value: "month" },
      { label: "Jahr", value: "year" },
    ]) {
      await page.getByRole("combobox", { name: "Heatmap-Zeitraum" }).click();
      await page.getByRole("option", { name: period.label, exact: true }).click();

      for (const width of viewports) {
        await page.setViewportSize({ width, height: 900 });
        const grid = page.getByTestId("study-heatmap-grid");
        await expect(grid).toBeVisible();
        await expect(grid).toHaveAttribute("data-heatmap-period", period.value);
        await expect.poll(() => grid.locator("span[aria-label]").count()).toBeGreaterThan(0);

        const layout = await page.locator(".core-study-heatmap-container").evaluate((panel: HTMLElement) => {
          const inside = (rect: DOMRect, outer: DOMRect) => rect.left >= outer.left - 1 && rect.right <= outer.right + 1;
          const panelRect = panel.getBoundingClientRect();
          const band = panel.querySelector<HTMLElement>("[data-testid='study-heatmap-header']")!;
          const title = band.querySelector<HTMLElement>("h3")!;
          const controls = panel.querySelector<HTMLElement>("[data-testid='study-heatmap-controls']")!;
          const periodSwitch = controls.querySelector<HTMLElement>("[aria-label='Heatmap-Zeitraum']")!;
          const yearScroller = panel.querySelector<HTMLElement>("[aria-label^='Horizontal scrollbare Lern-Heatmap']");
          const bandRect = band.getBoundingClientRect();
          return {
            bandSpansPanel: Math.abs(bandRect.left - panelRect.left) <= 1 && Math.abs(bandRect.right - panelRect.right) <= 1,
            titleSingleRow: [...title.children].every((part) => part.getBoundingClientRect().top < title.children[0].getBoundingClientRect().bottom),
            controlsInside: [...controls.querySelectorAll<HTMLElement>("button")].every((button) => inside(button.getBoundingClientRect(), panelRect)),
            periodSwitchInside: inside(periodSwitch.getBoundingClientRect(), controls.getBoundingClientRect()),
            pageFitsViewport: document.documentElement.scrollWidth <= window.innerWidth + 1,
            yearScrollIsLocal: !yearScroller || (getComputedStyle(yearScroller).overflowX === "auto" && yearScroller.scrollWidth >= yearScroller.clientWidth),
          };
        });

        expect(layout.bandSpansPanel).toBe(true);
        expect(layout.titleSingleRow).toBe(true);
        expect(layout.controlsInside).toBe(true);
        expect(layout.periodSwitchInside).toBe(true);
        expect(layout.pageFitsViewport).toBe(true);
        expect(layout.yearScrollIsLocal).toBe(true);
        if (period.value === "year" && [1440, 768, 390].includes(width)) await expectYearCells(grid);
      }
    }
  });

  test("statistics uses the shared filtered heatmap without clipped shadows or retired subtitles", async () => {
    const page = await freshPage();
    await openNavigationMenuItem(page, "Statistik");

    await expect(page.getByTestId("study-heatmap-header").getByRole("heading", { name: /Tage? in Folge/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Lernkalender" })).toHaveCount(0);
    await expect(page.locator('section[aria-labelledby="statistics-overview-title"] dt')).toHaveCount(7);
    const areas = page.getByRole("tablist", { name: "Bereiche der Statistik" });
    for (const [area, chart] of [["Karten & Planung", "Zeitplanung"], ["Gedächtnis", "FSRS-Schwierigkeit"], ["Antworten", "Wahre Erinnerungsquote"], ["Stapel", "Stapel"]] as const) {
      await areas.getByRole("tab", { name: area, exact: true }).click();
      await expect(page.getByRole("tabpanel").getByRole("heading", { name: chart, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("button", { name: /^Stapelinhalte öffnen:/ }).first()).toBeVisible();
    await areas.getByRole("tab", { name: "Aktivität", exact: true }).click();
    for (const removedText of [
      "Alle historischen Diagramme",
      "pro aktivem Tag",
      "Schwer, Gut oder Einfach",
      "geeignete Reviews",
      "Messung beginnt mit der nächsten Wiederholung",
      "gemessene Antworten",
      "Längste:",
      "FSRS-Kennzahlen und aktuelle Bestandsverteilungen",
    ]) await expect(page.getByText(removedText, { exact: false })).toHaveCount(0);

    for (const theme of ["light", "dark"]) {
      await page.evaluate((value: string) => { document.documentElement.dataset.coreTheme = value; }, theme);
      const cellBackground = await page.getByTestId("study-heatmap-grid").locator("span[aria-label]").first().evaluate((cell: HTMLElement) => getComputedStyle(cell).backgroundColor);
      expect(cellBackground).not.toBe("rgba(0, 0, 0, 0)");
    }
    await page.evaluate(() => { document.documentElement.dataset.coreTheme = "light"; });

    for (const viewport of matrixViewports()) {
      await page.setViewportSize(viewport);
      const grid = page.getByTestId("study-heatmap-grid");
      await expect(grid).toBeVisible();
      const layout = await page.getByRole("heading", { name: "Statistik" }).evaluate((heading: HTMLElement) => {
        const screenRoot = heading.closest("header")?.parentElement?.parentElement as HTMLElement;
        return {
          overflowX: getComputedStyle(screenRoot).overflowX,
          pageFitsViewport: document.documentElement.scrollWidth <= window.innerWidth + 1,
        };
      });
      expect(layout.overflowX).toBe("visible");
      expect(layout.pageFitsViewport).toBe(true);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    const rangeLabel = page.getByTestId("study-heatmap-range-label");
    const initialRange = await rangeLabel.textContent();
    const previousRange = page.getByRole("button", { name: "Frühere sieben Tage anzeigen" });
    if (await previousRange.isEnabled()) {
      await previousRange.click();
      await expect(rangeLabel).not.toHaveText(initialRange!);
    } else {
      await expect(previousRange).toBeDisabled();
    }

    await page.getByRole("button", { name: "30 Tage" }).click();
    await expect(page.getByRole("button", { name: "30 Tage" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("study-heatmap-grid")).toBeVisible();
  });

  test("CoRe tooltips replace native hints for heatmap and icon actions", async () => {
    const page = await freshPage();
    await page.setViewportSize({ width: 390, height: 844 });

    const grid = page.getByTestId("study-heatmap-grid");
    const dayCells = grid.locator("span[aria-label]");
    await expect.poll(() => dayCells.count()).toBeGreaterThan(1);
    await expect(grid.locator("[title]")).toHaveCount(0);

    const firstDay = dayCells.first();
    const firstLabel = await firstDay.getAttribute("aria-label");
    expect(firstLabel).toBeTruthy();
    await firstDay.hover();

    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText(firstLabel!);
    await expect(tooltip).toHaveCount(1);

    const bounds = await tooltip.evaluate((element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      return { bottom: rect.bottom, left: rect.left, right: rect.right, top: rect.top };
    });
    expect(bounds.left).toBeGreaterThanOrEqual(8);
    expect(bounds.right).toBeLessThanOrEqual(382);
    expect(bounds.top).toBeGreaterThanOrEqual(8);
    expect(bounds.bottom).toBeLessThanOrEqual(836);

    const secondDay = dayCells.nth(1);
    const secondLabel = await secondDay.getAttribute("aria-label");
    await secondDay.hover();
    await expect(tooltip).toHaveText(secondLabel!);
    await tooltip.hover();
    await page.waitForTimeout(150);
    await expect(tooltip).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tooltip).toHaveCount(0);

    await page.getByRole("navigation", { name: "Mobile Hauptnavigation" }).getByRole("button", { name: "Lernen" }).click();
    const deckOptions = page.getByRole("button", { name: "Stapeloptionen für Welt-Hauptstädte / Afrika" });
    await expect(deckOptions).not.toHaveAttribute("title");
    await deckOptions.focus();
    await expect(tooltip).toHaveText("Stapeloptionen für Afrika");
    const deckTooltipIcon = tooltip.locator('[data-core-tooltip-deck-appearance="true"]');
    await expect(deckTooltipIcon).toBeVisible();
    const [deckTooltipLayout, rowIconColor] = await Promise.all([
      tooltip.evaluate((element: HTMLElement) => {
        const icon = element.querySelector<HTMLElement>('[data-core-tooltip-deck-appearance="true"]')!;
        const iconRect = icon.getBoundingClientRect();
        return {
          height: element.getBoundingClientRect().height,
          iconColor: getComputedStyle(icon).color,
          iconHeight: iconRect.height,
          iconWidth: iconRect.width,
        };
      }),
      page.getByTestId(`learn-deck-row-${DECK_IDS.africa}`).locator('[data-deck-icon="true"]').evaluate((icon: HTMLElement) => getComputedStyle(icon).color),
    ]);
    expect(deckTooltipLayout).toEqual({ height: 28, iconColor: rowIconColor, iconHeight: 16, iconWidth: 16 });
    await page.keyboard.press("Escape");
    await expect(tooltip).toHaveCount(0);
  });

  test("shared CoRe date picker updates the simulator within its bounded range", async () => {
    const page = await freshPage("/simulator");
    await expect(page.getByRole("heading", { name: "Simulator", exact: true })).toBeVisible();

    const dateTrigger = page.getByRole("group", { name: "Simuliertes Datum", exact: true });
    const initialLabel = await dateTrigger.innerText();
    await dateTrigger.getByRole("button", { name: "Simuliertes Datum: Kalender öffnen", exact: true }).click();
    const datePicker = page.getByRole("dialog", { name: "Simuliertes Datum: Datum auswählen" });
    await expect(datePicker).toBeVisible();
    await expect(datePicker.locator('button[data-date-key][aria-current="date"]')).toHaveCount(1);
    const nextDate = datePicker.locator('button[data-date-key]:not([disabled]):not([aria-pressed="true"])').first();
    const nextDateKey = await nextDate.getAttribute("data-date-key");
    await nextDate.click();

    const [year, month, day] = nextDateKey!.split("-");
    await expect(dateTrigger).toContainText(`${day}.${month}.${year}`);
    await expect(dateTrigger).not.toHaveText(initialLabel);
  });
});

test("heatmap color is picked on the dashboard widget and persists for the dashboard heatmap", async ({ page }: any) => {
  await resetToFreshLocalState(page);
  await page.evaluate(() => window.localStorage.setItem("core.studyHeatmap.historyColor.v2", "lila"));
  await page.reload();

  const heatmap = page.locator(".core-study-heatmap-container");
  await expect(heatmap).toHaveAttribute("data-heatmap-history-color", "#ef7d00");
  await expect(heatmap.getByRole("button", { name: "Heatmap-Farbe ändern" })).toHaveCount(0);

  await page.getByRole("button", { name: "Seite bearbeiten", exact: true }).click();
  const trigger = page.locator('[data-dashboard-widget="heatmap"]').getByRole("button", { name: "Heatmap-Farbe ändern" });
  await trigger.click();
  const popover = page.getByTestId("color-wheel-popover");
  await expect(page.getByRole("slider", { name: /Farbkreis/ })).toBeVisible();
  await expect(popover.getByRole("radio")).toHaveCount(12);
  await popover.getByRole("radio", { name: "Farbe #2C7DA0" }).click();
  await expect(popover.getByRole("radio", { name: "Farbe #2C7DA0" })).toHaveAttribute("aria-checked", "true");
  await expect(heatmap).toHaveAttribute("data-heatmap-history-color", "#2c7da0");
  await expect.poll(() => page.evaluate(() => window.localStorage.getItem("core.studyHeatmap.historyColor.v2"))).toBe("#2c7da0");
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.goto("/");
  await expect(heatmap).toHaveAttribute("data-heatmap-history-color", "#2c7da0");
});

test("[Vertrag: Tastaturfokus bei Navigation und Overlays] Fokus folgt Seiten- und Overlaywechseln", async ({ page }: any) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await resetToFreshLocalState(page);
  await expect(page.getByRole("heading", { name: /^Willkommen (?:bei CoRe|zurück,)/ })).toBeFocused();

  const learnNavigation = mainMenu(page).getByRole("button", { name: "Lernen" });
  await learnNavigation.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(learnNavigation).toBeFocused();
  await expect.poll(() => hasVisibleOutline(learnNavigation)).toBe(true);
  await page.keyboard.press("Enter");
  const learnHeading = page.getByRole("heading", { name: "Lernen", exact: true });
  await expect(learnHeading).toBeFocused();
  await expect.poll(() => hasVisibleOutline(learnHeading)).toBe(false);

  const deckNameInput = page.getByTestId("learn-deck-name-input");
  await deckNameInput.focus();
  await expect(deckNameInput).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("learn-deck-parent-select")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(deckNameInput).toBeFocused();

  const studyButton = page.getByTestId(`learn-deck-row-${DECK_IDS.europe}`).getByRole("button", { name: /lernen/ });
  await studyButton.focus();
  await page.keyboard.press("Enter");
  const questionContent = page.getByRole("group", { name: "Frage" });
  await expect(questionContent).toBeFocused();
  await expect.poll(() => hasVisibleOutline(questionContent)).toBe(false);

  const settings = page.getByRole("button", { name: "Lerneinstellungen" });
  await settings.focus();
  await page.keyboard.press("Enter");
  const settingsDialog = page.getByRole("dialog", { name: "Lerneinstellungen" });
  await expect(settingsDialog).toBeVisible();
  await expect(settingsDialog.getByRole("button", { name: "Lerneinstellungen schließen" })).toBeFocused();
  const soundSwitch = settingsDialog.getByRole("switch", { name: "Töne automatisch abspielen" });
  const lastLegalLink = settingsDialog.getByRole("link", { name: "Datenschutz" });
  await page.keyboard.press("Shift+Tab");
  await expect(lastLegalLink).toBeFocused();
  await soundSwitch.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(
    settingsDialog.getByRole("combobox", { name: "Kartenreihenfolge" }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(soundSwitch).toBeFocused();
  await lastLegalLink.focus();
  await page.keyboard.press("Tab");
  await expect(settingsDialog.getByRole("button", { name: "Lerneinstellungen schließen" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(questionContent).toBeFocused();

  await page.keyboard.press("Space");
  const answerContent = page.getByRole("group", { name: "Antwort" });
  await expect(answerContent).toBeFocused();
  await expect.poll(() => hasVisibleOutline(answerContent)).toBe(false);
  await page.keyboard.press("3");
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Frage" || document.activeElement?.textContent?.includes("Sitzung abgeschlossen"))).toBe(true);
});

test("Lerneinstellungen wechseln bei 768 px zwischen Bottom Sheet und zentriertem Overlay", async ({ page }: any) => {
  const browserErrors = collectBrowserErrors(page);
  // Reviewing makes cards ready for variants, so the app requests their next variants ahead.
  await page.route("**/api/ai/card-variant", (route: any) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ variant: { front: "Welche Stadt ist Hauptstadt?", back: "Antwort" }, model: "provider/model:free", privacyMode: "zdr", usage: null }),
  }));
  await page.setViewportSize({ width: 767, height: 640 });
  await resetToFreshLocalState(page);
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByTestId(`learn-deck-row-${DECK_IDS.europe}`).getByRole("button", { name: /lernen/ }).click();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();

  const settings = page.getByRole("button", { name: "Lerneinstellungen" });
  await settings.click();
  const dialog = page.getByRole("dialog", { name: "Lerneinstellungen" });
  await expect(dialog).toBeVisible();
  await animationsFinished(dialog);
  await expect(dialog.getByText("Karte", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Sitzung", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Stapel bearbeiten" })).toBeVisible();
  await expect(dialog.getByText("Stapel", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Neue Karten pro Tag", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Max. Wiederholungen", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Reset", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Mischen", { exact: true })).toHaveCount(0);
  await expect(dialog.getByText("Nur normale Karten", { exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("switch", { name: "Aussetzen", exact: true })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Kartenreihenfolge" })).toHaveText(/Fällige Karten zuerst/);

  const mobileGeometry = await dialog.evaluate((element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, bottom: rect.bottom, height: rect.height, viewportHeight: window.innerHeight };
  });
  expect(mobileGeometry.left).toBeLessThanOrEqual(1);
  expect(Math.abs(mobileGeometry.right - 767)).toBeLessThanOrEqual(1);
  expect(mobileGeometry.bottom).toBeLessThanOrEqual(mobileGeometry.viewportHeight);
  expect(mobileGeometry.height).toBeLessThanOrEqual(mobileGeometry.viewportHeight * 0.88 + 1);
  const contentBorders = await dialog.locator("section, section > div > *").evaluateAll((elements: Element[]) => elements.map((element: Element) => {
    const style = window.getComputedStyle(element);
    return { top: style.borderTopWidth, bottom: style.borderBottomWidth };
  }));
  expect(contentBorders.filter((border: { top: string; bottom: string }) => border.top !== "0px" || border.bottom !== "0px")).toEqual([{ top: "1px", bottom: "0px" }]);

  await page.setViewportSize({ width: 768, height: 640 });
  await animationsFinished(dialog);
  const desktopGeometry = await dialog.evaluate((element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, viewportWidth: window.innerWidth, viewportHeight: window.innerHeight };
  });
  expect(desktopGeometry.left).toBeGreaterThan(1);
  expect(desktopGeometry.right).toBeLessThan(desktopGeometry.viewportWidth - 1);
  expect(Math.abs((desktopGeometry.left + desktopGeometry.right) / 2 - desktopGeometry.viewportWidth / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs((desktopGeometry.top + desktopGeometry.bottom) / 2 - desktopGeometry.viewportHeight / 2)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.mouse.click(2, 2);
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("study-card-content")).toBeFocused();
  expect(browserErrors).toEqual([]);
});

test("Lerntimer started in the learning settings remains global after leaving review", async ({ page }: any) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await resetToFreshLocalState(page);
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByTestId(`learn-deck-row-${DECK_IDS.europe}`).getByRole("button", { name: /lernen/ }).click();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();

  await page.getByRole("button", { name: "Lerneinstellungen" }).click();
  const dialog = page.getByRole("dialog", { name: "Lerneinstellungen" });
  const control = dialog.locator('[data-pomodoro-control="study"]');
  const minutes = control.getByRole("spinbutton", { name: "Minuten", exact: true });
  await control.locator("button").first().click();
  await control.getByRole("button", { name: "50 Minuten", exact: true }).click();
  await expect(minutes).toHaveValue("50");
  await expect(page.locator("[data-pomodoro-pill]")).toHaveCount(0);
  const timerRowGeometry = await control.evaluate((element: HTMLElement) => {
    const center = (target: Element | null) => { const rect = target?.getBoundingClientRect(); return rect ? { middle: rect.top + rect.height / 2, left: rect.left, right: rect.right } : null; };
    const clock = center(element.querySelector(".core-study-timer-clock"));
    const presets = center(element.querySelector('[role="group"][aria-label="Dauer wählen"]'));
    const start = center(element.querySelector('[aria-label="Lerntimer starten"]'));
    return clock && presets && start ? { clock, presets, start } : null;
  });
  expect(timerRowGeometry).not.toBeNull();
  expect(Math.abs(timerRowGeometry!.clock.middle - timerRowGeometry!.presets.middle)).toBeLessThanOrEqual(2);
  expect(Math.abs(timerRowGeometry!.presets.middle - timerRowGeometry!.start.middle)).toBeLessThanOrEqual(1);
  expect(timerRowGeometry!.start.left).toBeGreaterThan(timerRowGeometry!.presets.right);
  await minutes.fill("10");
  await control.getByRole("button", { name: "Lerntimer starten", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("study-header").locator("[data-pomodoro-pill]")).toHaveAttribute("aria-label", "Lerntimer pausieren, noch 10 Min.");

  await page.getByRole("button", { name: "Lerneinstellungen" }).click();
  const reopenedControl = page.getByRole("dialog", { name: "Lerneinstellungen" }).locator('[data-pomodoro-control="study"]');
  await expect(reopenedControl.locator("button").first()).toHaveAttribute("aria-expanded", "false");
  await expect(reopenedControl).toContainText("10 Min.");
  await page.getByRole("dialog", { name: "Lerneinstellungen" }).getByRole("button", { name: "Lerneinstellungen schließen" }).click();

  await page.getByRole("button", { name: "Lernmodus verlassen" }).click();
  await expect(page.locator('[data-navigation-layout="top-bar"] [data-pomodoro-pill]')).toHaveAttribute("aria-label", "Lerntimer pausieren, noch 10 Min.");
});

test("Lerneinstellungen speichern Markierung, Aussetzung und Kartenreihenfolge sofort", async ({ page }: any) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await resetToFreshLocalState(page);
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByTestId(`learn-deck-row-${DECK_IDS.europe}`).getByRole("button", { name: /lernen/ }).click();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();

  await page.getByRole("button", { name: "Lerneinstellungen" }).click();
  let dialog = page.getByRole("dialog", { name: "Lerneinstellungen" });
  const markButton = dialog.getByRole("button", { name: "Karte markieren" });
  await expect.poll(() => markButton.evaluate((element: HTMLElement) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--core-warning)";
    document.body.append(probe);
    const usesWarningColor = getComputedStyle(element).color === getComputedStyle(probe).color;
    probe.remove();
    return usesWarningColor;
  })).toBe(true);
  await markButton.click();
  await expect(dialog.getByRole("button", { name: "Markierung entfernen" })).toBeVisible();
  await chooseCoreSelectOption(page, dialog.getByRole("combobox", { name: "Kartenreihenfolge" }), "Neue Karten zuerst");
  await expect.poll(async () => {
    const state = await readAppState(page);
    const currentDeck = state.decks.find((deck: { id: string }) => deck.id === DECK_IDS.europe);
    return {
      marked: currentDeck.cards.filter((card: { note?: { marked?: boolean } }) => card.note?.marked).length,
      order: currentDeck.deckSettings.newReviewOrder,
    };
  }).toEqual({ marked: 1, order: "new-first" });

  await page.reload();
  await page.getByRole("button", { name: "Lerneinstellungen" }).click();
  dialog = page.getByRole("dialog", { name: "Lerneinstellungen" });
  await expect(dialog.getByRole("button", { name: "Markierung entfernen" })).toBeVisible();
  const cardContent = page.getByTestId("study-card-content").frameLocator('iframe[title="Frage"]').locator("body");
  await expect(cardContent).not.toBeEmpty();
  const question = await cardContent.innerText();
  await dialog.getByRole("switch", { name: "Aussetzen", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const confirmSuspend = page.getByRole("dialog", { name: "Karte aussetzen?" });
  await confirmSuspend.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog.getByRole("switch", { name: "Aussetzen", exact: true })).not.toBeChecked();
  await dialog.getByRole("switch", { name: "Aussetzen", exact: true }).click();
  await confirmSuspend.getByRole("button", { name: "Aussetzen", exact: true }).click();
  await expect(confirmSuspend).toHaveCount(0);
  const toast = page.locator('[data-toast-region="true"]');
  await expect(toast).toContainText("Karte ausgesetzt.");
  const suspendedCount = async () => (await readAppState(page)).decks
    .find((deck: { id: string }) => deck.id === DECK_IDS.europe)
    .cards.filter((card: { status?: string }) => card.status === "suspended").length;
  await expect.poll(suspendedCount).toBe(1);
  await expect(cardContent).not.toHaveText(question);

  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(suspendedCount).toBe(0);
  await expect(cardContent).toHaveText(question);
});

test("core actions stay usable in a 200 percent effective viewport", async ({ page }: any) => {
  await page.setViewportSize({ width: 640, height: 360 });
  await resetToFreshLocalState(page);

  const learnNavigation = mainMenu(page).getByRole("button", { name: "Lernen" });
  await expect(learnNavigation).toBeVisible();
  await learnNavigation.click();
  const learnHeading = page.getByRole("heading", { name: "Lernen", exact: true });
  await expect(learnHeading).toBeFocused();
  await expect.poll(() => hasVisibleOutline(learnHeading)).toBe(false);
  await expect(page.getByTestId(`learn-deck-row-${DECK_IDS.europe}`).getByRole("button", { name: /lernen/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("browser back returns from settings to the previous screen", async ({ page }: any) => {
  await resetToFreshLocalState(page);

  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await openNavigationMenuItem(page, "Einstellungen");
  const dialog = settingsDialog(page);
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/\/lernen\?settings=start$/);
  await expect(page.getByRole("button", { name: "Export herunterladen" })).toHaveCount(0);
  for (const label of ["Konto", "Daten & Synchronisierung", "Über uns"]) {
    await expect(dialog.getByRole("navigation", { name: "Bereiche der Einstellungen" }).getByRole("button", { name: label, exact: true })).toBeVisible();
  }
  await expect(dialog.getByRole("heading", { name: "Konto", exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Login-E-Mail")).not.toBeEditable();
  await openSettingsArea(dialog, "ueber");
  await expect(dialog.getByRole("link", { name: "Impressum öffnen in neuem Tab" })).toHaveAttribute("href", "/impressum.html");
  await expect(dialog.getByRole("link", { name: "Datenschutz öffnen in neuem Tab" })).toHaveAttribute("href", "/datenschutz.html");
  await expect(page.getByLabel("Aktuelle Version")).toHaveText("v0.2.0");
  await expect(page.getByLabel("Release-Information")).toHaveCount(0);

  await page.getByRole("button", { name: "Info-Seite öffnen" }).click();
  await expect(page).toHaveURL(/\/hilfe$/);
  await expect(page.getByRole("heading", { name: "Hilfe", exact: true })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/lernen\?settings=ueber$/);
  await expect(dialog).toBeVisible();

  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId(`learn-deck-row-${DECK_IDS.europe}`)).toBeVisible();
  await expect(page).toHaveURL(/\/lernen$/);
});

test("offline changes stay pending and flush when the browser reconnects", async ({ page, context }: any) => {
  await resetToFreshLocalState(page);
  await openNavigationMenuItem(page, "Einstellungen");
  const dialog = settingsDialog(page);
  const displayName = dialog.getByLabel("Anzeigename");
  const originalDisplayName = await displayName.inputValue();

  try {
    await context.setOffline(true);
    await openSettingsArea(dialog, "daten");
    await expect(dialog.getByTestId("settings-sync-state")).toHaveText("Offline");
    await expect(dialog.getByRole("button", { name: "Jetzt synchronisieren" })).toBeEnabled();

    await openSettingsArea(dialog, "konto");
    await displayName.fill(`${originalDisplayName} Offline`);
    await page.getByTestId("settings-save-bar").getByRole("button", { name: "Speichern" }).click();
    await openSettingsArea(dialog, "daten");
    await expect(dialog.getByTestId("settings-sync-state")).toHaveText("Offline, 1 ausstehend");

    await context.setOffline(false);
    await expect(dialog.getByTestId("settings-sync-state")).toHaveText(/^Synchronisiert: /);

    await openSettingsArea(dialog, "konto");
    await displayName.fill(originalDisplayName);
    await page.getByTestId("settings-save-bar").getByRole("button", { name: "Speichern" }).click();
    await openSettingsArea(dialog, "daten");
    await expect(dialog.getByTestId("settings-sync-state")).toHaveText(/^Synchronisiert: /);
  } finally {
    await context.setOffline(false);
  }
});

test("[Vertrag: Review über Offline, Reconnect und Reload] @golden-e2e @beta-core @hosted-core ein offline beantwortetes Review wird genau einmal cloudbestätigt", async ({ page, context }: any) => {
  await resetToFreshLocalState(page);
  const environment = loadE2EEnvironment();
  const client = createClient(environment.supabaseUrl, environment.publishableKey, {
    global: { headers: CORE_API_HEADERS },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const login = await client.auth.signInWithPassword({ email: environment.email, password: environment.password });
  if (login.error || !login.data.user) throw login.error ?? new Error("Golden-E2E-Account fehlt.");

  try {
    const before = await deckReviewEventCount(page, DECK_IDS.europe);
    await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
    await page.getByTestId(`learn-deck-row-${DECK_IDS.europe}`).getByRole("button", { name: /lernen/ }).click();
    await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
    expect(await findOriginLeakBeforeReveal(page)).toBeNull();
    await page.getByRole("button", { name: "Antwort anzeigen" }).click();
    await expect(page.getByTestId("review-variant-badge")).toHaveCount(0);
    await expect(page.getByTestId("base-card-reference")).toHaveCount(0);

    await context.setOffline(true);
    await page.getByRole("button", { name: /Bewertung Gut/ }).click();
    await expect.poll(() => deckReviewEventCount(page, DECK_IDS.europe)).toBe(before + 1);
    const offlineState = await readAppState(page);
    const reviewEvent = offlineState.decks.find((deck: { id: string }) => deck.id === DECK_IDS.europe)?.reviewEvents?.at(-1);
    expect(reviewEvent?.id).toBeTruthy();

    await context.setOffline(false);
    await expect.poll(async () => {
      const result = await client.from("review_events").select("id").eq("id", reviewEvent.id).maybeSingle();
      if (result.error) throw result.error;
      return result.data?.id ?? null;
    }, { timeout: 15_000 }).toBe(reviewEvent.id);

    await page.reload();
    await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
    const reloadedState = await readAppState(page);
    const matchingEvents = reloadedState.decks
      .flatMap((deck: { reviewEvents?: { id: string }[] }) => deck.reviewEvents ?? [])
      .filter((event: { id: string }) => event.id === reviewEvent.id);
    expect(matchingEvents).toHaveLength(1);
  } finally {
    await context.setOffline(false);
    await client.auth.signOut({ scope: "local" }).catch(() => undefined);
    client.auth.dispose?.();
  }
});

test("deck settings save appearance, learning, scheduler and CoRe values together", async ({ page }: any) => {
  const runtimeErrors = collectBrowserErrors(page);
  // The rating below makes a card ready for variants, so the app requests its next variant ahead.
  await page.route("**/api/ai/card-variant", (route: any) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({ variant: { front: "Welche Stadt ist Hauptstadt?", back: "Antwort" }, model: "provider/model:free", privacyMode: "zdr", usage: null }),
  }));

  await resetToFreshLocalState(page);
  const initialState = await readAppState(page);
  const initialDeck = initialState.decks.find((deck: { id: string }) => deck.id === DECK_IDS.africa);
  const initialNewCards = initialDeck.deckSettings.newCardsPerDay;
  const initialMaximumReviews = initialDeck.deckSettings.maximumReviewsPerDay;
  const initialMaximumInterval = initialDeck.deckSettings.schedulerProfile.maximumIntervalDays;
  const initialRetentionPercent = Math.round(initialDeck.deckSettings.schedulerProfile.desiredRetention * 100);
  const nextNewCards = initialNewCards === 17 ? 18 : 17;
  const nextMaximumReviews = initialMaximumReviews === 240 ? 250 : 240;
  const nextMaximumInterval = initialMaximumInterval === 777 ? 778 : 777;
  const nextRetentionPercent = initialRetentionPercent === 96 ? 95 : 96;

  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByRole("button", { name: "Stapeloptionen für Welt-Hauptstädte / Afrika" }).click();
  await page.getByTestId(`deck-options-menu-${DECK_IDS.africa}`).getByRole("button", { name: "Einstellungen" }).click();

  for (const viewport of [...matrixViewports(), { width: 768, height: 900 }]) {
    await page.setViewportSize(viewport);
    await openSettingsArea(deckSettingsDialog(page), "stapel");
    await expect(deckSettingsDialog(page).locator("[data-settings-section]")).toHaveCount(3);
    await expect(deckSettingsDialog(page).getByLabel("Stapelname")).toBeVisible();
    await expect(page.getByRole("button", { name: "Icon auswählen" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Farbe auswählen" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Name und Darstellung speichern" })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    const targetSizes = await page.getByRole("button", { name: /^(Icon auswählen|Farbe auswählen)$/ }).evaluateAll(
      (buttons: HTMLElement[]) => buttons.map((button) => ({ width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height })),
    );
    expect(targetSizes.every(({ width, height }: { width: number; height: number }) => width >= 36 && height >= 36)).toBe(true);
  }

  const iconButton = page.getByRole("button", { name: "Icon auswählen" });
  await iconButton.click();
  await expect(page.getByTestId("deck-icon-grid")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(iconButton).toBeFocused();

  const colorButton = page.getByRole("button", { name: "Farbe auswählen" });
  await colorButton.click();
  await expect(page.getByRole("slider", { name: /Farbkreis/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(colorButton).toBeFocused();

  await expect(page.getByRole("switch", { name: "Kurze Abstände verdoppeln" })).toHaveCount(0);

  await page.setViewportSize({ width: 1440, height: 900 });
  const dialog = deckSettingsDialog(page);
  for (const [section, testId, nextValue] of [
    ["tagesrunde", "learning-settings-new-cards", nextNewCards],
    ["tagesrunde", "learning-settings-max-reviews", nextMaximumReviews],
    ["scheduler", "learning-settings-maximum-interval", nextMaximumInterval],
  ] as const) {
    await openSettingsArea(dialog, section);
    const field = page.getByTestId(testId);
    await field.fill("");
    await expect(field).toHaveValue("");
    await field.pressSequentially(String(nextValue));
    await expect(field).toHaveValue(String(nextValue));
  }
  await page.getByTestId("learning-settings-retention").fill(String(nextRetentionPercent));
  const saveBar = page.getByTestId("settings-save-bar");
  await expect(saveBar).toHaveCount(1);
  expect((await readAppState(page)).decks.find((deck: { id: string }) => deck.id === DECK_IDS.africa).deckSettings.newCardsPerDay).toBe(initialNewCards);
  expect((await readAppState(page)).decks.find((deck: { id: string }) => deck.id === DECK_IDS.africa).deckSettings.maximumReviewsPerDay).toBe(initialMaximumReviews);
  expect((await readAppState(page)).decks.find((deck: { id: string }) => deck.id === DECK_IDS.africa).deckSettings.schedulerProfile.maximumIntervalDays).toBe(initialMaximumInterval);

  await page.getByRole("group", { name: "Haltbarkeit für Varianten" }).getByRole("button", { name: "60 Tage", exact: true }).click();
  await page.getByRole("group", { name: "Aktive Varianten pro Karte" }).getByRole("button", { name: "3", exact: true }).click();
  await expect(saveBar).toHaveCount(1);
  await saveBar.getByRole("button", { name: "Speichern" }).click();
  await expect(saveBar).toHaveCount(0);
  await expect(page.getByText("Für „Afrika“ gespeichert.", { exact: true })).toBeVisible();

  await expect.poll(async () => {
    const deck = (await readAppState(page)).decks.find((candidate: { id: string }) => candidate.id === DECK_IDS.africa);
    return {
      newCardsPerDay: deck.deckSettings.newCardsPerDay,
      maximumReviewsPerDay: deck.deckSettings.maximumReviewsPerDay,
      maximumIntervalDays: deck.deckSettings.schedulerProfile.maximumIntervalDays,
      desiredRetention: deck.deckSettings.schedulerProfile.desiredRetention,
      variantThresholdDays: deck.deckSettings.variantThresholdDays,
      maxActiveVariantsPerCard: deck.deckSettings.maxActiveVariantsPerCard,
    };
  }).toEqual({
    newCardsPerDay: nextNewCards,
    maximumReviewsPerDay: nextMaximumReviews,
    maximumIntervalDays: nextMaximumInterval,
    desiredRetention: nextRetentionPercent / 100,
    variantThresholdDays: 60,
    maxActiveVariantsPerCard: 3,
  });

  await page.reload();
  await expect(deckSettingsDialog(page)).toBeVisible();
  await openSettingsArea(deckSettingsDialog(page), "tagesrunde");
  await expect(page.getByTestId("learning-settings-new-cards")).toHaveValue(String(nextNewCards));
  await expect(page.getByTestId("learning-settings-max-reviews")).toHaveValue(String(nextMaximumReviews));
  await openSettingsArea(deckSettingsDialog(page), "scheduler");
  await expect(page.getByTestId("learning-settings-maximum-interval")).toHaveValue(String(nextMaximumInterval));
  await expect(page.getByTestId("learning-settings-retention")).toHaveValue(String(nextRetentionPercent));
  await expect(page.getByRole("group", { name: "Haltbarkeit für Varianten" }).getByRole("button", { name: "60 Tage", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("learning-settings-variant-threshold")).toContainText("60 Tage");
  await expect(page.getByRole("group", { name: "Aktive Varianten pro Karte" }).getByRole("button", { name: "3", exact: true })).toHaveAttribute("aria-pressed", "true");

  await page.goto(`/decks/${DECK_IDS.africa}/review?returnView=learn&returnDeck=${DECK_IDS.africa}`);
  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  await page.getByRole("button", { name: /Bewertung Gut/ }).click();
  await expect.poll(async () => (await readAppState(page)).decks
    .find((candidate: { id: string }) => candidate.id === DECK_IDS.africa)
    .deckSettings.schedulerProfile.desiredRetention).toBe(nextRetentionPercent / 100);
  await page.goto(`/lernen?settingsDeck=${DECK_IDS.africa}&settings=scheduler`);
  await expect(page.getByTestId("learning-settings-retention")).toHaveValue(String(nextRetentionPercent));
  expect(runtimeErrors).toEqual([]);
});

test("@beta-core @hosted-core settings resolve a text that two devices changed", async ({ page }: any) => {
  await resetToFreshLocalState(page);
  const environment = loadE2EEnvironment();
  const client = createClient(environment.supabaseUrl, environment.publishableKey, {
    global: { headers: CORE_API_HEADERS },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const conflictId = stableId("e2e-settings-conflict");
  const login = await client.auth.signInWithPassword({ email: environment.email, password: environment.password });
  if (login.error || !login.data.user) throw login.error ?? new Error("E2E-Nutzer fehlt.");

  try {
    await client.from("sync_conflicts").delete().eq("id", conflictId);
    const { data: card, error: cardError } = await client.from("cards").select("note_id").eq("deck_id", DECK_IDS.africa).is("deleted_at", null).order("id").limit(1).single();
    if (cardError) throw cardError;
    const readContent = async () => {
      const { data, error } = await client.from("notes").select("content").eq("id", card.note_id).single();
      if (error) throw error;
      return data.content.fields as Array<{ id: string; html: string }>;
    };
    const [field] = await readContent();
    const { error: insertError } = await client.from("sync_conflicts").insert({
      id: conflictId,
      user_id: login.data.user.id,
      entity_table: "notes",
      entity_id: card.note_id,
      field_key: `field:${field.id}`,
      text: "Text vom anderen Gerät",
    });
    if (insertError) throw insertError;

    await page.reload();
    await expect(page.getByRole("navigation", { name: /Hauptmen/ })).toBeVisible();
    await openNavigationMenuItem(page, "Einstellungen");
    await openSettingsArea(settingsDialog(page), "daten");
    const panel = page.getByTestId("sync-conflict-panel");
    await expect(panel.getByTestId("sync-conflict-hint")).toBeVisible();
    await panel.getByRole("button", { name: "Einzeln prüfen", exact: true }).click();
    const review = page.getByTestId("sync-conflict-review");
    const conflict = review.getByTestId(`sync-conflict-notes:${card.note_id}`);
    await expect(conflict.getByText("Text vom anderen Gerät")).toBeVisible();

    await conflict.getByRole("button", { name: /: Später entscheiden$/ }).click();
    await expect(review.getByRole("heading", { name: "Für später zurückgestellt (1)" })).toBeVisible();
    await page.reload();
    await expect(settingsDialog(page)).toBeVisible();
    await expect(panel.getByText("1 für später zurückgestellt")).toBeVisible();
    await panel.getByRole("button", { name: "Einzeln prüfen", exact: true }).click();
    await review.getByRole("button", { name: /: Wieder aufnehmen$/ }).click();
    await conflict.getByRole("button", { name: /: Andere Fassung übernehmen$/ }).click();
    await expect(conflict).toHaveCount(0);

    await expect.poll(async () => (await readContent())[0].html).toBe("Text vom anderen Gerät");
    const { count, error: readError } = await client.from("sync_conflicts").select("id", { count: "exact", head: true }).eq("id", conflictId);
    if (readError) throw readError;
    expect(count).toBe(0);
  } finally {
    await client.from("sync_conflicts").delete().eq("id", conflictId);
    await client.auth.signOut({ scope: "local" }).catch(() => undefined);
    client.auth.dispose?.();
  }
});
