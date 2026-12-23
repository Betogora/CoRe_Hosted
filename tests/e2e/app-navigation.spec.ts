import { expect, test } from "@playwright/test";
import { card, DECK_IDS, resetToNavigationDecks, seedAccount, seedDecks } from "./support/navigationDecks.ts";
import { stableId } from "#core/ids.ts";

test.beforeEach(async ({ page }) => {
  await resetToNavigationDecks(page);
});

test("[Vertrag: Navigation] ein Direktaufruf zeigt seine Ansicht ab dem ersten Bild, ohne hereingleitende Markierung", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const target = globalThis as typeof globalThis & { __firstNavigationFrame?: { active: string; offset: number } };
    const sample = () => {
      const navigation = document.querySelector('[data-navigation-layout="bottom-bar"]');
      const indicator = navigation?.querySelector<HTMLElement>(".core-mobile-bottom-marker");
      const active = navigation?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!indicator || !active) {
        requestAnimationFrame(sample);
        return;
      }
      target.__firstNavigationFrame = {
        active: active.getAttribute("aria-label") ?? "",
        offset: Math.round(Math.abs(indicator.getBoundingClientRect().x + indicator.getBoundingClientRect().width / 2 - active.getBoundingClientRect().x - active.getBoundingClientRect().width / 2)),
      };
    };
    requestAnimationFrame(sample);
  });
  for (const [path, label] of [["/lernen", "Lernen"], ["/kartenstapel", "Karten"], ["/pruefungen", "Prüfung"]] as const) {
    await page.goto(path);
    await expect.poll(() => page.evaluate(() => (globalThis as typeof globalThis & { __firstNavigationFrame?: unknown }).__firstNavigationFrame ?? null))
      .toEqual({ active: label, offset: 0 });
  }
});

test("[Vertrag: Navigation] auf dem Telefon trägt die Insel die Aktionen des Tabs und weicht dem klebenden Tabellenkopf", async ({ page }) => {
  const extra = Array.from({ length: 30 }, (_, index) => card(stableId(`navigation-island-${index}`), DECK_IDS.childA, `Inselkarte ${index}`, "Antwort"));
  await seedAccount(seedDecks().map((deck) => deck.id === DECK_IDS.childA ? { ...deck, cards: [...deck.cards, ...extra] } : deck));
  await page.setViewportSize({ width: 390, height: 844 });
  const float = page.locator(".core-mobile-float");
  const inIsland = (name: string) => float.locator(".core-island-slide[data-open]").getByRole("button", { name, exact: true });
  const content = page.getByRole("region", { name: "Seiteninhalt", exact: true });

  await page.goto("/pruefungen");
  await expect(content.getByRole("button", { name: "Prüfung hinzufügen", exact: true })).toHaveCount(0);
  await inIsland("Prüfung hinzufügen").click();
  await expect(page.getByTestId("exam-plan-inspector")).toBeVisible();
  await expect(inIsland("Prüfung hinzufügen")).toHaveCount(0);

  await page.goto("/kartenstapel");
  await expect(inIsland("Lerneinstellungen")).toBeVisible();
  await expect(content.getByRole("button", { name: /^Erweiterte Suche/ })).toHaveCount(0);
  const head = page.getByTestId("card-library-table").locator("thead");
  await expect(head).not.toHaveAttribute("data-stuck");
  await expect(page.getByTestId("card-library-table").getByText(/Inselkarte/).nth(15)).toBeAttached();
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 900);
  await expect(head).toHaveAttribute("data-stuck", "");
  await page.mouse.wheel(0, -120);
  await expect(float).toBeHidden();
  await page.mouse.wheel(0, -2000);
  await expect(head).not.toHaveAttribute("data-stuck");
  await expect(float).toBeVisible();
  await inIsland("Erweiterte Suche").click();
  await expect(page.getByRole("region", { name: "Erweiterte Suche" })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 844 });
  await expect(content.getByRole("button", { name: /^Erweiterte Suche/ })).toHaveAttribute("aria-expanded", "true");
  await expect(content.getByRole("button", { name: "Lerneinstellungen", exact: true })).toBeVisible();
  await expect(float.locator(".core-island-slide[data-open]")).toHaveCount(0);
});

test("[Vertrag: Navigation] scheitert das Nachladen der Insel, behalten die Seiten ihre Aktionen", async ({ page }) => {
  await page.route("**/IslandActions*", (route) => route.abort());
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pruefungen");
  await expect(page.getByRole("region", { name: "Seiteninhalt", exact: true }).getByRole("button", { name: "Prüfung hinzufügen", exact: true })).toBeVisible();
});

test("[Vertrag: Navigation] die Marke der Kommandoleiste folgt dem aktiven Ziel auch nach dem Nachladen des Erstellen-Menüs", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await page.goto("/lernen");
  const bar = page.locator('header[data-navigation-layout="top-bar"] nav');
  // Loading the menu remounts the bar; the marker has to measure and observe the new one.
  await expect(bar.getByRole("button", { name: "Erstellen" })).toHaveAttribute("aria-haspopup", "dialog");
  const misfit = () => bar.evaluate((nav) => {
    const marker = nav.querySelector(".core-command-marker")?.getBoundingClientRect();
    const active = nav.querySelector('[aria-current="page"]')?.getBoundingClientRect();
    // `|| 0`: Math.round(-0.4) is -0, which toEqual tells apart from 0.
    return marker && active ? [Math.round(marker.x - active.x) || 0, Math.round(marker.width - active.width) || 0] : null;
  });
  await expect.poll(misfit).toEqual([0, 0]);
  // Below 1024 px the tabs narrow without a change of the active view.
  await page.setViewportSize({ width: 900, height: 844 });
  await expect.poll(misfit).toEqual([0, 0]);
  await bar.getByRole("button", { name: "Karten" }).click();
  await expect.poll(misfit).toEqual([0, 0]);
});
