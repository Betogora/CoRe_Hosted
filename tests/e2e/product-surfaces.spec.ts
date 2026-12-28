import { expect, test, type Page } from "@playwright/test";
import { CORE_THEME_STORAGE_KEY } from "#web/coreTheme.ts";
import { readActiveAccountState, readActiveUserId, resetToFreshLocalState, shareFreshLocalState, signedInTestClient } from "./support/appState.ts";
import { openSettingsArea, settingsDialog } from "./support/settingsDialog.ts";
import { openNavigationMenuItem, shellBackButton, switchColorScheme } from "./support/navigationMenu.ts";
import { matrixThemes, matrixViewports } from "./support/visualMatrix.ts";
import { stableId } from "#core/ids.ts";

function mainMenu(page: Page) {
  return page.getByRole("navigation", { name: /Hauptmenü|Mobile Hauptnavigation/ }).filter({ visible: true });
}

test.describe("ohne Änderung an Konto und App-Zustand, auf einem gemeinsamen Reset", () => {
  const freshPage = shareFreshLocalState();

  test("core navigation exposes only the reliable product areas", async () => {
    const page = await freshPage();

    const menu = mainMenu(page);
    await expect(menu.getByRole("button")).toHaveText(["Heute", "Lernen", "Erstellen", "Prüfung", "Karten"]);

    const createTab = menu.getByRole("button", { name: "Erstellen" });
    // Until the popover has loaded, the tab leads to the creation hub instead.
    await expect(createTab).toHaveAttribute("aria-haspopup", "dialog");
    await createTab.click();
    const createMenu = page.locator('[data-navigation-menu="create"]');
    const ways = createMenu.getByRole("button");
    await expect(ways).toHaveCount(3);
    for (const [index, name] of ["Karten selbst erstellen", "Import", "Karten automatisch erstellen lassen"].entries()) await expect(ways.nth(index)).toHaveAccessibleName(name);
    await expect(ways.nth(1)).toHaveAccessibleDescription("APKG, COLPKG, TXT, CSV, TSV");
    await createMenu.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
    // The menu continues the command bar: same width, hanging from its bottom edge.
    const [bar, panel] = await Promise.all([menu.boundingBox(), createMenu.boundingBox()]);
    expect(Math.abs(panel!.x - bar!.x)).toBeLessThan(1);
    expect(Math.abs(panel!.width - bar!.width)).toBeLessThan(1);
    expect(Math.abs(panel!.y - (bar!.y + bar!.height))).toBeLessThan(1);
    await createMenu.getByRole("button", { name: "Import", exact: true }).click();
    await expect(page).toHaveURL(/\/neue-karten\?method=import$/);
    await expect(createMenu).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Karten importieren" })).toBeVisible();
    await expect(page.locator("header[data-navigation-layout]:visible").getByRole("button", { name: "Menü", exact: true })).toBeVisible();
  });

  test("app chrome switches exactly at the 768 pixel top bar breakpoint", async () => {
    const page = await freshPage();

    const topBar = page.locator('[data-navigation-layout="top-bar"]');
    const mobileHeader = page.locator('[data-navigation-layout="mobile-header"]');
    const bottomNavigation = page.locator('[data-navigation-layout="bottom-bar"]');

    await page.goto("/");
    await page.setViewportSize({ width: 767, height: 900 });
    await expect(topBar).toBeHidden();
    await expect(mobileHeader).toBeVisible();
    await expect(bottomNavigation).toBeVisible();
    const mobileMenuButton = mobileHeader.locator('[data-navigation-utilities="true"] [data-navigation-utility="menu"]');
    await expect(mobileMenuButton).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    await openNavigationMenuItem(page, "Einstellungen");
    await expect(page).toHaveURL(/\?settings=start$/);
    await expect(settingsDialog(page)).toBeVisible();
    await expect(mobileMenuButton).toHaveClass(/!text-core-action/);

    await page.setViewportSize({ width: 768, height: 900 });
    await expect(topBar).toBeVisible();
    await expect(mobileHeader).toBeHidden();
    await expect(bottomNavigation).toBeHidden();
    const desktopUtilities = topBar.locator('[data-navigation-utilities="true"]');
    const desktopMenuButton = desktopUtilities.locator('[data-navigation-utility="menu"]');
    await expect(desktopUtilities.locator('[data-navigation-utility="sync"]')).toHaveCount(0);
    await expect(desktopMenuButton).toBeVisible();
    await expect(desktopMenuButton).toHaveClass(/core-action-ghost/);
    await expect(desktopMenuButton).toHaveClass(/!text-core-action/);
    await expect(page.locator('[aria-label="Seiteninhalt"]')).toHaveCSS("padding-left", "24px");
    const desktopLayout = await topBar.evaluate((element) => {
      const panel = element.querySelector<HTMLElement>("[data-shell-bar]")!;
      const region = document.querySelector<HTMLElement>('[aria-label="Seiteninhalt"]')!;
      const panelRect = panel.getBoundingClientRect();
      const navigationRect = element.querySelector<HTMLElement>("nav")!.getBoundingClientRect();
      const menuLabels = Array.from(element.querySelectorAll<HTMLElement>("nav button > span"));
      const targets = Array.from(element.querySelectorAll<HTMLElement>("nav button, [data-navigation-utility]"));
      const utilities = Array.from(element.querySelectorAll<HTMLElement>("[data-navigation-utility]")).map((target) => target.getBoundingClientRect());
      return {
        endInset: Number.parseFloat(getComputedStyle(region).paddingRight) + region.offsetWidth - region.clientWidth,
        panel: { x: panelRect.x, y: panelRect.y, width: panelRect.width, height: panelRect.height },
        navigationCenterOffset: Math.abs(navigationRect.x + navigationRect.width / 2 - (panelRect.x + panelRect.width / 2)),
        utilitiesRightOfNavigation: utilities.every((rect) => rect.x >= navigationRect.right),
        utilitiesInOneRow: utilities.every((rect) => Math.abs(rect.y - utilities[0].y) < 1),
        labelsFit: menuLabels.every((label) => label.scrollWidth <= label.clientWidth),
        targetsAreLargeEnough: targets.every((target) => {
          const rect = target.getBoundingClientRect();
          return rect.width >= 36 && rect.height >= 36;
        }),
      };
    });
    // The reserved scrollbar gutter plus the end padding mirror the 24 px start padding.
    expect(desktopLayout.endInset).toBe(24);
    expect(desktopLayout.panel).toEqual({ x: 0, y: 0, width: 768, height: 55 });
    expect(desktopLayout.navigationCenterOffset).toBeLessThan(1);
    expect(desktopLayout.utilitiesRightOfNavigation).toBe(true);
    expect(desktopLayout.utilitiesInOneRow).toBe(true);
    expect(desktopLayout.labelsFit).toBe(true);
    expect(desktopLayout.targetsAreLargeEnough).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test("settings save bar keeps its depth and responsive position", async () => {
    const page = await freshPage();
    await openNavigationMenuItem(page, "Einstellungen");
    await page.getByLabel("Anzeigename").fill("Responsive Save-Bar");
    const saveBar = page.getByTestId("settings-save-bar");

    for (const theme of matrixThemes) {
      await page.evaluate((value) => { document.documentElement.dataset.coreTheme = value; }, theme);
      for (const viewport of [...matrixViewports(), { width: 768, height: 900 }]) {
        await page.setViewportSize(viewport);
        await expect(saveBar).toBeVisible();
        await expect(saveBar.getByRole("button", { name: "Speichern" })).toHaveCount(1);
        const layout = await saveBar.evaluate((bar) => {
          const status = bar.querySelector<HTMLElement>('[role="status"]')!;
          const button = [...bar.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.textContent?.trim() === "Speichern")!;
          const dialogRect = bar.closest<HTMLElement>('[data-testid="settings-dialog"]')!.getBoundingClientRect();
          const barRect = bar.getBoundingClientRect();
          const statusRect = status.getBoundingClientRect();
          const buttonRect = button.getBoundingClientRect();
          return {
            barBottom: barRect.bottom,
            barLeft: barRect.left,
            barRight: barRect.right,
            dialogBottom: dialogRect.bottom,
            buttonHeight: buttonRect.height,
            boxShadow: getComputedStyle(bar).boxShadow,
            inline: Math.abs((statusRect.top + statusRect.height / 2) - (buttonRect.top + buttonRect.height / 2)) < 2,
            pageFitsViewport: document.documentElement.scrollWidth <= window.innerWidth + 1,
          };
        });

        expect(layout.buttonHeight).toBeGreaterThanOrEqual(36);
        expect(layout.boxShadow).not.toBe("none");
        expect(layout.pageFitsViewport).toBe(true);
        expect(layout.barLeft).toBeGreaterThanOrEqual(0);
        expect(layout.barRight).toBeLessThanOrEqual(viewport.width);
        expect(layout.inline).toBe(viewport.width >= 640);
        expect(layout.barBottom).toBeLessThanOrEqual(layout.dialogBottom + 1);
        expect(layout.barBottom).toBeLessThanOrEqual(viewport.height);
      }
    }
    await page.evaluate(() => { document.documentElement.dataset.coreTheme = "light"; });
  });

  test("settings dialog switches between side list and area list at 768 px", async () => {
    const page = await freshPage();
    await page.setViewportSize({ width: 1440, height: 900 });
    await openNavigationMenuItem(page, "Einstellungen");
    const dialog = settingsDialog(page);
    const areas = dialog.getByRole("navigation", { name: "Bereiche der Einstellungen" });
    await expect(areas).toBeVisible();
    await expect(areas.locator("[data-settings-section]")).toHaveCount(11);
    await expect(dialog.getByRole("heading", { name: "Konto", exact: true })).toBeVisible();

    await openSettingsArea(dialog, "ueber");
    await page.reload();
    await expect(page).toHaveURL(/\?settings=ueber$/);
    await expect(dialog.locator('[data-settings-section="ueber"]')).toHaveAttribute("aria-current", "page");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(areas).toBeHidden();
    await expect(dialog.getByRole("heading", { name: "Über uns", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Zurück zu den Bereichen" }).click();
    await expect(page).toHaveURL(/\?settings=start$/);
    await expect(areas).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Konto", exact: true })).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    await openSettingsArea(dialog, "daten");
    await expect(dialog.getByRole("heading", { name: "Daten & Synchronisierung", exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("long desktop views use one content scrollbar that starts below the overlaid top bar", async () => {
    const page = await freshPage();
    await page.setViewportSize({ width: 1280, height: 720 });
    for (const view of [
      { path: "/hilfe?topic=spaced-repetition", heading: "Spaced Repetition" },
      { path: "/statistik", heading: "Statistik" },
    ]) {
      await page.goto(view.path);
      await expect(page.getByRole("heading", { name: view.heading })).toBeVisible();
      const contentRegion = page.getByRole("region", { name: "Seiteninhalt" });
      await expect.poll(() => contentRegion.evaluate((screen) => screen.scrollHeight > screen.clientHeight)).toBe(true);

      const layout = await contentRegion.evaluate((screen) => {
        const topBar = document.querySelector<HTMLElement>('[data-navigation-layout="top-bar"]');
        const shell = screen.closest("main");
        return {
          pageScrolls: document.documentElement.scrollHeight > window.innerHeight + 1,
          contentScrolls: screen.scrollHeight > screen.clientHeight,
          contentOverflow: getComputedStyle(screen).overflowY,
          contentPosition: getComputedStyle(screen).position,
          shellHeight: shell?.getBoundingClientRect().height ?? Number.POSITIVE_INFINITY,
          shellOverflow: shell ? getComputedStyle(shell).overflowY : "visible",
          topBarTop: topBar?.getBoundingClientRect().top ?? Number.POSITIVE_INFINITY,
          topBarBottom: topBar?.getBoundingClientRect().bottom ?? Number.POSITIVE_INFINITY,
          contentTop: screen.getBoundingClientRect().top,
          contentPaddingTop: parseFloat(getComputedStyle(screen).paddingTop),
        };
      });

      expect(layout.pageScrolls).toBe(false);
      expect(layout.contentScrolls).toBe(true);
      expect(layout.contentOverflow).toBe("auto");
      expect(layout.contentPosition).toBe("relative");
      expect(layout.shellHeight).toBe(720);
      expect(layout.shellOverflow).toBe("hidden");
      expect(layout.topBarTop).toBe(0);
      expect(layout.contentTop).toBe(0);
      expect(layout.contentPaddingTop).toBeGreaterThanOrEqual(layout.topBarBottom);
    }
  });

  test("the navigation head gives way while scrolling down and returns on scrolling up or Shift+Tab", async () => {
    const page = await freshPage();
    for (const [layout, viewport] of [["mobile-header", { width: 390, height: 640 }], ["top-bar", { width: 1280, height: 720 }]] as const) {
      await page.setViewportSize(viewport);
      await page.goto("/hilfe?topic=spaced-repetition");
      const header = page.locator(`[data-navigation-layout="${layout}"]`);
      await expect(header).toBeVisible();
      await expect(page.getByRole("heading", { name: "Spaced Repetition" })).toBeFocused();
      // Phones scroll the window, the desktop scrolls the content region.
      const scrollTo = (top: number) => page.evaluate((target) => {
        const region = document.querySelector<HTMLElement>('[aria-label="Seiteninhalt"]')!;
        (getComputedStyle(region).overflowY === "auto" ? region : document.scrollingElement!).scrollTo({ top: target });
      }, top);
      await scrollTo(400);
      await expect(header).toBeHidden();
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--shell-offset"))).toBe("0px");
      await scrollTo(340);
      await expect(header).toBeVisible();

      await scrollTo(900);
      await expect(header).toBeHidden();
      await page.evaluate(() => {
        const target = [...document.querySelectorAll<HTMLElement>('[aria-label="Seiteninhalt"] a, [aria-label="Seiteninhalt"] button')].find((element) => {
          const rect = element.getBoundingClientRect();
          return rect.top > window.innerHeight / 2 && rect.bottom < window.innerHeight;
        });
        target?.focus({ preventScroll: true });
      });
      await page.keyboard.press("Shift+Tab");
      await expect(header).toBeVisible();
    }
  });

  test("mobile bottom navigation stays viewport-fixed and keeps its width on short and long pages", async () => {
    const page = await freshPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/hilfe?topic=spaced-repetition");
    await expect(page.getByRole("heading", { name: "Spaced Repetition" })).toBeVisible();

    const bottomNavigation = page.getByRole("navigation", { name: "Mobile Hauptnavigation" });
    await expect(bottomNavigation).toBeVisible();
    const longPageTop = await bottomNavigation.boundingBox();
    expect(longPageTop).not.toBeNull();
    expect(longPageTop!.y + longPageTop!.height).toBeLessThanOrEqual(844);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const longPageBottom = await bottomNavigation.boundingBox();
    expect(longPageBottom).not.toBeNull();
    expect(Math.abs(longPageBottom!.x - longPageTop!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(longPageBottom!.y - longPageTop!.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(longPageBottom!.width - longPageTop!.width)).toBeLessThanOrEqual(1);

    await page.goto("/kartenstapel");
    await expect(page.getByRole("heading", { name: "Kartenverwaltung", exact: true })).toBeVisible();
    const shortPage = await bottomNavigation.boundingBox();
    expect(shortPage).not.toBeNull();
    expect(Math.abs(shortPage!.x - longPageTop!.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(shortPage!.width - longPageTop!.width)).toBeLessThanOrEqual(1);
    expect(shortPage!.y + shortPage!.height).toBeLessThanOrEqual(844);
  });

  test("creation choices stay compact in both desktop target viewports", async () => {
    const page = await freshPage();
    await page.goto("/neue-karten");

    for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
      await page.setViewportSize(viewport);
      const cards = page.getByRole("region", { name: "Erstellungsart" }).getByRole("button");
      await expect(cards).toHaveCount(3);
      for (const card of await cards.all()) {
        const box = await card.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeLessThanOrEqual(360);
        expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    }
  });
});

test("dark mode is switched in the appearance settings and persists across reloads", async ({ page }) => {
  await resetToFreshLocalState(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await switchColorScheme(page, "dark");
  expect(await page.evaluate((key) => localStorage.getItem(key), CORE_THEME_STORAGE_KEY)).toBe("dark");

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-core-theme", "dark");

  await page.setViewportSize({ width: 390, height: 844 });
  await openNavigationMenuItem(page, "Einstellungen");
  const dialog = settingsDialog(page);
  await openSettingsArea(dialog, "darstellung");
  const scheme = dialog.getByRole("group", { name: "Farbschema" });
  await expect(scheme.getByRole("button", { name: "Dunkel", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await scheme.getByRole("button", { name: "Hell", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-core-theme", "light");
  expect(await page.evaluate((key) => localStorage.getItem(key), CORE_THEME_STORAGE_KEY)).toBe("light");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator('[data-navigation-layout="mobile-header"] [data-navigation-utility="menu"]')).toBeFocused();
});

test("general and learning settings each save their sections together through one save bar", async ({ page }) => {
  await resetToFreshLocalState(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await openNavigationMenuItem(page, "Einstellungen");
  const dialog = settingsDialog(page);

  await expect(dialog.getByRole("heading", { name: "Konto", exact: true })).toBeVisible();
  await page.getByLabel("Anzeigename").fill("CoRe Save-Bar E2E");
  await openSettingsArea(dialog, "daten");
  await page.getByRole("group", { name: "Intervall der automatischen Synchronisierung" }).getByRole("button", { name: "15 Min.", exact: true }).click();
  const saveBar = page.getByTestId("settings-save-bar");
  await expect(saveBar).toHaveCount(1);
  await expect(saveBar.getByRole("button", { name: "Speichern", exact: true })).toHaveCount(1);
  await expect(saveBar.getByRole("button", { name: "Änderungen verwerfen", exact: true })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^(Profil|Lerntag|Automatik) speichern$/ })).toHaveCount(0);
  await saveBar.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(saveBar).toHaveCount(0);
  await expect(page.getByText("Einstellungen gespeichert.", { exact: true })).toBeVisible();

  await openSettingsArea(dialog, "lerntag");
  await expect(dialog.getByRole("heading", { name: "Lerntag & Planung", exact: true })).toBeVisible();
  await page.getByTestId("card-settings-day-start-hour").fill("3");
  await page.getByTestId("card-settings-learn-ahead").fill("45");
  await saveBar.getByRole("button", { name: "Auf alle neuen Stapel anwenden", exact: true }).click();
  await expect(saveBar).toHaveCount(0);
  await expect(page.getByText("Gilt ab jetzt für neue Stapel.", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const state = await readActiveAccountState(page);
    return {
      displayName: state.profile.displayName,
      syncIntervalMinutes: state.profile.uiPreferences.syncIntervalMinutes,
      dayStartHour: state.profile.schedulerPreferences.dayStartHour,
      learnAheadMinutes: state.profile.schedulerPreferences.learnAheadMinutes,
    };
  }).toEqual({ displayName: "CoRe Save-Bar E2E", syncIntervalMinutes: 15, dayStartHour: 3, learnAheadMinutes: 45 });

  await page.reload();
  await expect(page).toHaveURL(/\?settings=lerntag$/);
  await expect(page.getByTestId("card-settings-day-start-hour")).toHaveValue("3");
  await expect(page.getByTestId("card-settings-learn-ahead")).toHaveValue("45");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByRole("heading", { name: "Lerntag & Planung", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("deck expansion responds immediately and preserves the complete profile across reload and an isolated browser context", async ({ page, browser }) => {
  await resetToFreshLocalState(page, { path: "/lernen" });
  const before = (await readActiveAccountState(page)).profile;
  const rootRow = page.getByTestId(`learn-deck-row-${stableId("deck_world_capitals")}`);
  const toggle = rootRow.getByRole("button", { name: /Unterstapel von Welt-Hauptstädte (?:anzeigen|ausblenden)/ });
  const child = page.getByTestId(`learn-deck-row-${stableId("deck_world_capitals_afrika")}`);

  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(child).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(child).toHaveCount(0);
  const syncUtilities = page.locator('[data-navigation-utilities="true"]').first();
  await expect(syncUtilities).toHaveAttribute("data-sync-status", "pending");
  await expect(syncUtilities).toHaveAttribute("data-sync-status", "saved", { timeout: 20_000 });

  const expected = {
    displayName: before.displayName,
    email: before.email,
    timezone: before.timezone,
    dayStartHour: String(before.schedulerPreferences.dayStartHour),
    learnAheadMinutes: String(before.schedulerPreferences.learnAheadMinutes),
  };
  const expectProfileSettings = async (target: Page) => {
    if (!(await settingsDialog(target).isVisible())) await openNavigationMenuItem(target, "Einstellungen");
    await openSettingsArea(settingsDialog(target), "konto");
    await expect(target.getByLabel("Anzeigename")).toHaveValue(expected.displayName);
    await expect(target.getByLabel("Login-E-Mail")).toHaveValue(expected.email);
    await openSettingsArea(settingsDialog(target), "lerntag");
    await expect(target.getByText(expected.timezone, { exact: true })).toBeVisible();
    await expect(target.getByTestId("card-settings-day-start-hour")).toHaveValue(expected.dayStartHour);
    await expect(target.getByTestId("card-settings-learn-ahead")).toHaveValue(expected.learnAheadMinutes);
  };

  await expectProfileSettings(page);
  await page.reload();
  await expect(settingsDialog(page).getByRole("heading", { name: "Lerntag & Planung", exact: true })).toBeVisible();
  await expectProfileSettings(page);

  const isolatedContext = await browser.newContext({ storageState: await page.context().storageState() });
  try {
    const isolatedPage = await isolatedContext.newPage();
    await isolatedPage.goto(new URL("/", page.url()).toString());
    await isolatedPage.locator('[data-app-navigation="true"]:visible').first().waitFor({ state: "visible" });
    await isolatedPage.locator('[data-navigation-utilities="true"][data-sync-status="saved"]').first()
      .waitFor({ state: "attached", timeout: 20_000 });
    await expectProfileSettings(isolatedPage);
  } finally {
    await isolatedContext.close();
  }
});

test("pinned decks on Heute stay in the profile and unpin only after confirmation", async ({ page }) => {
  await resetToFreshLocalState(page);
  const widget = page.locator('[data-dashboard-widget="decks"]');
  await expect(widget.getByRole("heading", { name: "Oft gelernte Stapel", exact: true })).toBeVisible();
  await widget.getByRole("combobox", { name: "Stapel anpinnen" }).click();
  await page.getByRole("option", { name: "Welt-Hauptstädte / Afrika", exact: true }).click();
  const pinned = widget.getByTestId(`pinned-deck-${stableId("deck_world_capitals_afrika")}`);
  await expect(pinned).toBeVisible();
  await expect(widget.locator("li").first()).toHaveAttribute("data-testid", `pinned-deck-${stableId("deck_world_capitals_afrika")}`);
  await expect(widget.getByRole("heading", { name: "Angepinnte Stapel", exact: true })).toBeVisible();
  await expect.poll(async () => (await readActiveAccountState(page)).profile.uiPreferences.dashboardPinnedDeckIds).toEqual([stableId("deck_world_capitals_afrika")]);

  await page.reload();
  await expect(pinned).toBeVisible();
  await pinned.getByRole("button", { name: "Welt-Hauptstädte / Afrika lösen", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Stapel lösen?" });
  await expect(dialog).toContainText("„Afrika“ verschwindet nur von der Startseite. Der Stapel bleibt erhalten.");
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(pinned).toBeVisible();
  await pinned.getByRole("button", { name: "Welt-Hauptstädte / Afrika lösen", exact: true }).click();
  await dialog.getByRole("button", { name: "Lösen", exact: true }).click();
  await expect(pinned).toHaveCount(0);
  await expect.poll(async () => (await readActiveAccountState(page)).profile.uiPreferences.dashboardPinnedDeckIds).toEqual([]);
});

test("a pin on this device keeps a newer setting from another device and shows it after the next sync", async ({ page }) => {
  await resetToFreshLocalState(page);
  const { client, userId } = await signedInTestClient();
  const { error } = await client.rpc("patch_account_profile", { p_patch: { scheduler_preferences: { dayStartHour: 5 } } });
  expect(error).toBeNull();

  const widget = page.locator('[data-dashboard-widget="decks"]');
  await widget.getByRole("combobox", { name: "Stapel anpinnen" }).click();
  await page.getByRole("option", { name: "Welt-Hauptstädte / Afrika", exact: true }).click();

  await expect.poll(async () => {
    const { data } = await client.from("profiles").select("scheduler_preferences,ui_preferences").eq("id", userId).single();
    return [(data?.scheduler_preferences as { dayStartHour?: number } | undefined)?.dayStartHour, (data?.ui_preferences as { dashboardPinnedDeckIds?: string[] } | undefined)?.dashboardPinnedDeckIds];
  }, { timeout: 20_000 }).toEqual([5, [stableId("deck_world_capitals_afrika")]]);
  await expect.poll(async () => (await readActiveAccountState(page)).profile.schedulerPreferences.dayStartHour, { timeout: 20_000 }).toBe(5);
});

test("settings drafts block closing, group switches and browser history until saving", async ({ page }) => {
  await resetToFreshLocalState(page);
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await openNavigationMenuItem(page, "Einstellungen");
  const dialog = settingsDialog(page);
  await page.getByLabel("Anzeigename").fill("Schließen blockiert");
  const saveBar = page.getByTestId("settings-save-bar");

  await openSettingsArea(dialog, "daten");
  await expect(page).toHaveURL(/\/lernen\?settings=daten$/);
  await expect(saveBar.getByRole("status")).toHaveText("Änderungen speichern?");

  await openSettingsArea(dialog, "ueber");
  await dialog.locator('[data-settings-section="lerntag"]').click();
  await expect(page).toHaveURL(/\/lernen\?settings=ueber$/);
  await expect(saveBar.getByRole("status")).toHaveText("Zum Verlassen zuerst speichern.");

  await dialog.getByRole("button", { name: "Einstellungen schließen" }).click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();

  await page.goBack();
  await expect(page).toHaveURL(/\/lernen\?settings=ueber$/);
  await expect(saveBar.getByRole("status")).toHaveText("Zum Verlassen zuerst speichern.");
  await saveBar.getByRole("button", { name: "Speichern" }).click();
  await expect(saveBar).toHaveCount(0);
  expect((await readActiveAccountState(page)).profile.displayName).toBe("Schließen blockiert");
  await page.goBack();
  await expect(page).toHaveURL(/\/lernen$/);
  await expect(dialog).toHaveCount(0);

  await page.goto("/lernen?settings=fokus");
  await dialog.getByRole("button", { name: "Simulator öffnen" }).click();
  await expect(page).toHaveURL(/\/simulator$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/lernen\?settings=fokus$/);
  await openSettingsArea(dialog, "konto");
  await page.getByLabel("Anzeigename").fill("Browser-Vorwärts Entwurf");
  await expect(saveBar.getByRole("status")).toHaveText("Änderungen speichern?");
  await page.goForward();
  await expect(page).toHaveURL(/\/lernen\?settings=konto$/);
  await expect(saveBar.getByRole("status")).toHaveText("Zum Verlassen zuerst speichern.");
  await saveBar.getByRole("button", { name: "Speichern" }).click();
  await expect(page).toHaveURL(/\/lernen\?settings=konto$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/simulator$/);
  await expect(dialog).toHaveCount(0);
});

test("Lerntimer starts globally, persists, stays synchronized between tabs and expires with the canonical toast", async ({ page, context }) => {
  await resetToFreshLocalState(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openNavigationMenuItem(page, "Einstellungen");
  await openSettingsArea(settingsDialog(page), "fokus");

  const control = page.locator('[data-pomodoro-control="settings"]');
  await control.locator("button").first().click();
  const minutes = control.getByRole("spinbutton", { name: "Minuten", exact: true });
  await minutes.fill("1.5");
  await expect(minutes).toHaveValue("25");
  const seconds = control.getByRole("spinbutton", { name: "Sekunden", exact: true });
  await minutes.fill("1");
  await seconds.fill("30");
  await expect(control.locator("button").first()).toContainText("1:30 Min.");
  await seconds.fill("");
  await seconds.press("Tab");
  await expect(seconds).toHaveValue("00");
  await minutes.fill("999");
  await seconds.fill("59");
  await seconds.press("Tab");
  await expect(seconds, "die längste Dauer startet so, wie sie dasteht").toHaveValue("59");

  const secondPage = await context.newPage();
  await secondPage.goto("/");
  await secondPage.getByRole("navigation", { name: /Hauptmen/ }).waitFor({ state: "visible" });

  await minutes.fill("25");
  await seconds.fill("00");
  await control.getByRole("button", { name: "Lerntimer starten", exact: true }).click();
  await expect(page.locator('[data-navigation-layout="top-bar"] [data-pomodoro-pill]')).toHaveAttribute("aria-label", "Lerntimer pausieren, noch 25 Min.");
  await expect(secondPage.locator('[data-navigation-layout="top-bar"] [data-pomodoro-pill]')).toHaveAttribute("aria-label", "Lerntimer pausieren, noch 25 Min.");

  await page.reload();
  await expect(page.locator('[data-navigation-layout="top-bar"] [data-pomodoro-pill]')).toHaveAttribute("aria-label", "Lerntimer pausieren, noch 25 Min.");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('[data-navigation-layout="mobile-header"] [data-pomodoro-pill]')).toHaveAttribute("aria-label", "Lerntimer pausieren, noch 25 Min.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 720 });
  const timerKey = `core.accountState.v2.${encodeURIComponent(await readActiveUserId(page))}.core.pomodoroTimer.v1`;
  await secondPage.evaluate((key) => {
    const endsAt = Date.now() + 1_500;
    localStorage.setItem(key, JSON.stringify({
      id: "pomodoro_e2e_expiry",
      durationMinutes: 1,
      startedAt: endsAt - 60_000,
      endsAt,
    }));
  }, timerKey);

  await expect(page.getByText("Lerntimer abgelaufen.", { exact: true })).toBeVisible();
  await expect(page.locator('[data-pomodoro-pill]')).toHaveCount(0);
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), timerKey)).toBeNull();
  await secondPage.close();
});

test("help lets the example be tried, leads through its parts and explains both methods on their own pages", async ({ page }) => {
  await resetToFreshLocalState(page);

  await openNavigationMenuItem(page, "Hilfe");
  await expect(page).toHaveURL("/hilfe");
  await expect(page.getByRole("heading", { name: "Hilfe", exact: true })).toBeFocused();

  const ratings = page.getByRole("group", { name: "Antwort bewerten" });
  await expect(ratings.getByRole("button", { name: /Gut/ })).toHaveAttribute("aria-pressed", "true");
  await ratings.getByRole("button", { name: /Leicht/ }).click();
  await expect(page.getByText("84 Tagen", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Antwort zeigen" }).click();
  await expect(page.getByText("Merkur", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Weiter zu Tag/ }).click();
  await expect(page.getByRole("button", { name: "Antwort zeigen" })).toBeVisible();
  await page.getByRole("button", { name: "Schritt zurück" }).click();
  await expect(ratings.getByRole("button", { name: /Leicht/ })).toHaveAttribute("aria-pressed", "true");

  const parts = page.getByRole("navigation", { name: "Inhalt der Hilfe" });
  await parts.getByRole("button", { name: "Nachschlagen" }).click();
  await expect(parts.getByRole("button", { name: "Nachschlagen" })).toHaveAttribute("aria-current", "location");
  await expect(page.getByRole("heading", { name: "Nachschlagen" })).toBeInViewport();
  await expect(parts).toBeInViewport();
  const examQuestion = page.getByRole("button", { name: "Wie läuft eine Prüfungssitzung ab?" });
  await examQuestion.click();
  await expect(page.getByText(/Deine Aufgaben für heute bleiben bestehen/)).toBeVisible();
  await examQuestion.click();
  await expect(page.getByText(/Deine Aufgaben für heute bleiben bestehen/)).toHaveCount(0);

  await parts.getByRole("button", { name: "Methoden" }).click();
  const variationLink = page.getByRole("link", { name: /Content Variation/ });
  await expect(variationLink).toHaveAttribute("href", "/hilfe?topic=active-recall");
  await variationLink.click();
  await expect(page).toHaveURL("/hilfe?topic=active-recall");
  await expect(page.getByRole("heading", { name: "Content Variation" })).toBeFocused();
  await expect(shellBackButton(page)).toHaveAttribute("aria-label", "Zurück zu Hilfe");
  await expect(parts).toHaveCount(0);
  await page.getByRole("button", { name: "Nächste Frage" }).click();
  await expect(page.getByText("2 von 4")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL("/hilfe");
  await expect(variationLink).toBeFocused();
  await expect(variationLink).toBeInViewport();

  // From one method to the other the entry is no longer the step before; the way back still leads there.
  await variationLink.click();
  await page.getByRole("link", { name: "Spaced Repetition" }).click();
  await expect(page).toHaveURL("/hilfe?topic=spaced-repetition");
  await expect(page.getByRole("heading", { name: "Spaced Repetition" })).toBeFocused();
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>(".core-screen-region")?.scrollTop)).toBe(0);
  await shellBackButton(page).click();
  await expect(page).toHaveURL("/hilfe");

  await page.goto("/hilfe?topic=planung");
  await expect(page.getByRole("heading", { name: "Wie plant CoRe meine Wiederholungen?" })).toBeInViewport();
  await page.goto("/hilfe?topic=kartenverwaltung");
  await expect(page.getByRole("button", { name: "Wie finde ich eine Karte?" })).toHaveAttribute("aria-expanded", "true");

  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["/hilfe", "/hilfe?topic=active-recall", "/hilfe?topic=spaced-repetition"]) {
    await page.goto(path);
    await expect(page.locator("[data-screen-heading]")).toBeAttached();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), path).toBe(true);
  }
});

test("@beta-core @hosted-core Beta-Artefakt enthält weder Labs noch Großdatei-APKG", async ({ page }) => {
  await resetToFreshLocalState(page);

  await expect(page.locator("summary").filter({ hasText: "Labs" })).toHaveCount(0);
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /^Import\b/ }).click();
  await expect(page.getByText("Anki-Paket oder Tabelle hier ablegen", { exact: true })).toBeVisible();
  await expect(page.getByText(/1 GiB|Server-Import|Upload fortsetzen/)).toHaveCount(0);
});
