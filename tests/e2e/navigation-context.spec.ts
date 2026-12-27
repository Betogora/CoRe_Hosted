import { expect, test, type Page } from "@playwright/test";
import type { Deck } from "#core/coreTypes.ts";
import { stableId } from "#core/ids.ts";
import { readActiveAccountState, resetToFreshLocalState } from "./support/appState.ts";
import { card, CARD_IDS, DECK_IDS, mainMenu, resetToNavigationDecks, seedAccount, seedDecks, startDeckFromCards, waitForApp } from "./support/navigationDecks.ts";
import { deckSettingsDialog, openSettingsArea, settingsDialog } from "./support/settingsDialog.ts";
import { openNavigationMenuItem } from "./support/navigationMenu.ts";

type CardDetailObserverWindow = typeof window & {
  __coreCardDetailRemoved?: boolean;
  __coreCardDetailObserver?: MutationObserver;
};

async function completeReview(page: Page) {
  for (let index = 0; index < 4; index += 1) {
    if (await page.getByRole("heading", { name: "Sitzung abgeschlossen" }).isVisible().catch(() => false)) return;
    await page.getByRole("button", { name: "Antwort anzeigen" }).click();
    await page.getByRole("button", { name: /Bewertung Gut/ }).click();
  }
  await expect(page.getByRole("heading", { name: "Sitzung abgeschlossen" })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await resetToNavigationDecks(page);
});

test("[Vertrag: Kartenliste] Karten von einem anderen Gerät erscheinen in der offenen Liste ohne Neuladen", async ({ page }) => {
  await page.goto("/kartenstapel");
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toBeVisible();
  await page.locator('[data-navigation-utilities="true"][data-sync-status="saved"]:visible').waitFor();
  const cardId = stableId("navigation-other-device");
  await seedAccount(seedDecks().map((deck) => deck.id === DECK_IDS.childA ? { ...deck, cards: [...deck.cards, card(cardId, deck.id, "Karte vom anderen Gerät", "Antwort")] } : deck));
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByTestId(`deck-card-${cardId}`)).toBeVisible();
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toBeVisible();
});

test("[Vertrag: Stapelinhalte] Flächeneinstieg, Vorschautabs und gemeinsamer Editor behalten den Stapel", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/lernen");
  await waitForApp(page);
  const row = page.getByTestId(`learn-deck-row-${DECK_IDS.childB}`);
  await row.getByRole("button", { name: "Inhalte von Bereich B / Gemeinsam öffnen", exact: true }).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}&content=1`);
  await expect(page.getByRole("navigation", { name: "Stapelpfad" })).toContainText("Gemeinsam");
  await expect(page.getByTestId("deck-content-substacks")).toBeVisible();
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toHaveCount(0);
  const tabs = page.getByRole("tablist", { name: "Stapelinhalte", exact: true });
  for (const width of [320, 390, 430, 640, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const label of ["Zusammenfassungen", "Mind Map", "Unterstapel", "Karten"]) {
      const tab = tabs.getByRole("tab", { name: label, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      if (label === "Karten") {
        await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toBeVisible();
        await expect(page.getByTestId(`deck-card-${CARD_IDS.a}`)).toHaveCount(0);
        await expect(page.getByTestId(`deck-header-${DECK_IDS.childB}`)).toHaveCount(0);
      } else if (label === "Unterstapel") {
        await expect(page.getByTestId("deck-content-substacks")).toBeVisible();
      } else {
        await expect(page.getByTestId(label === "Mind Map" ? "deck-mindmaps-panel" : "deck-summaries-panel")).toBeVisible();
        await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toHaveCount(0);
      }
    }
    await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}&content=1&tab=cards`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await page.getByRole("textbox", { name: "Karten durchsuchen", exact: true }).fill("Antwort B1");
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b2}`)).toHaveCount(0);
  await page.getByTestId(`deck-card-${CARD_IDS.b1}`).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b1}&cardTab=general&content=1&tab=cards`);
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b1}&cardTab=content&content=1&tab=cards`);
  await page.reload();
  await page.getByRole("textbox", { name: "Feld Vorderseite", exact: true }).fill("Geändert im Stapel");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Karte gespeichert.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Detailansicht schließen", exact: true }).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}&content=1&tab=cards`);
  await page.goto(`/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b1}&cardTab=content`);
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite", exact: true })).toContainText("Geändert im Stapel");
  await page.getByRole("textbox", { name: "Feld Rückseite", exact: true }).fill("Geändert in Gesamtverwaltung");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Karte gespeichert.", { exact: true })).toBeVisible();
  await page.goto(`/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b1}&cardTab=content&content=1`);
  await expect(page.getByRole("textbox", { name: "Feld Rückseite", exact: true })).toContainText("Geändert in Gesamtverwaltung");
  await page.goto("/lernen");
  await row.getByRole("button", { name: "Bereich B / Gemeinsam lernen", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/decks/${DECK_IDS.childB}/review`));
});

test("[Vertrag: Stapelinhalte] Elternstapel zeigt Unterkarten und erhält den Inhaltskontext beim Bearbeiten", async ({ page }) => {
  await page.goto(`/kartenstapel?deck=${DECK_IDS.rootB}&content=1&tab=cards`);
  await waitForApp(page);
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toBeVisible();
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b2}`)).toBeVisible();
  await expect(page.locator('[data-testid^="deck-header-"]')).toHaveCount(0);
  await expect(page.getByTestId(`deck-card-${CARD_IDS.a}`)).toHaveCount(0);
  await page.getByRole("textbox", { name: "Karten durchsuchen", exact: true }).fill("Antwort B1");
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toBeVisible();
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b2}`)).toHaveCount(0);
  await page.getByTestId(`deck-card-${CARD_IDS.b1}`).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.rootB}&card=${CARD_IDS.b1}&cardTab=general&content=1&tab=cards`);
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.rootB}&card=${CARD_IDS.b1}&cardTab=content&content=1&tab=cards`);
  await page.reload();
  await page.getByRole("textbox", { name: "Feld Vorderseite", exact: true }).fill("Unterkarte im Hauptstapel geändert");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Karte gespeichert.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Detailansicht schließen", exact: true }).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.rootB}&content=1&tab=cards`);
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toContainText("Unterkarte im Hauptstapel geändert");
  await page.goto(`/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b1}&cardTab=content`);
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite", exact: true })).toContainText("Unterkarte im Hauptstapel geändert");
});

test("[Vertrag: Kartenverwaltung] Kartenzeilen bleiben auch in schmalen Viewports kompakt", async ({ page }) => {
  await page.goto(`/kartenstapel?deck=${DECK_IDS.childB}&content=1&tab=cards`);
  await waitForApp(page);

  const cardButton = page.getByTestId(`deck-card-${CARD_IDS.b1}`);
  await expect(cardButton).toBeVisible();

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1024, height: 844 },
    { width: 768, height: 844 },
    { width: 767, height: 844 },
    { width: 484, height: 844 },
    { width: 420, height: 844 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);

    const geometry = await page.evaluate(({ cardId }) => {
      const cardSortField = document.querySelector<HTMLElement>(`[data-testid="deck-card-${cardId}"]`);
      const cardRow = cardSortField?.closest<HTMLElement>("tr");
      const tableScroll = document.querySelector<HTMLElement>('[data-testid="card-library-table"]')?.parentElement;
      const table = document.querySelector<HTMLElement>('[data-testid="card-library-table"]');
      const tableHeader = table?.querySelector<HTMLElement>("thead tr");
      const headers = [...document.querySelectorAll<HTMLElement>('[data-testid="card-library-table"] thead th')];
      const headerRects = headers.map((header) => header.getBoundingClientRect());
      const headerLabels = headers.map((header) => header.querySelector<HTMLElement>(".core-table-header-control span"));
      const cardRows = [...document.querySelectorAll<HTMLElement>('[data-card-row="true"]')];
      const dueCells = cardRows.map((row) => row.querySelectorAll<HTMLElement>("td")[1]);
      const variantCells = cardRows.map((row) => row.querySelectorAll<HTMLElement>("td")[2]);
      const variantLayouts = variantCells.map((cell) => cell?.firstElementChild as HTMLElement | null);
      const variantTags = variantLayouts.map((layout) => layout?.lastElementChild as HTMLElement | null);
      const markSlots = variantLayouts.map((layout) => layout?.children[1] as HTMLElement | null);
      const variantTagRightEdges = variantTags.map((tag) => tag?.getBoundingClientRect().right ?? Number.NaN);
      const sortFieldStyle = cardSortField ? window.getComputedStyle(cardSortField) : null;
      const fitsWithin = (element: HTMLElement | null | undefined, container = element) => {
        if (!element || !container) return false;
        const elementRect = element.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        return element.scrollWidth <= element.clientWidth + 1
          && elementRect.left >= containerRect.left - 1
          && elementRect.right <= containerRect.right + 1;
      };

      return {
        cardRowHeight: cardRow?.getBoundingClientRect().height ?? Number.POSITIVE_INFINITY,
        tableHeaderHeight: tableHeader?.getBoundingClientRect().height ?? Number.POSITIVE_INFINITY,
        documentFitsViewport: document.documentElement.scrollWidth <= window.innerWidth + 1,
        tableScrollsHorizontally: Boolean(tableScroll && tableScroll.scrollWidth > tableScroll.clientWidth),
        tableFitsContainer: Boolean(table && tableScroll && table.scrollWidth <= tableScroll.clientWidth + 1),
        headersDoNotOverlap: headerRects.every((rect, index) => index === 0 || rect.left >= headerRects[index - 1].right - 1),
        headerLabels: headerLabels.map((label) => label?.textContent?.trim()),
        headerAccessibleNames: headers.map((header) => header.querySelector(".core-table-header-control")?.getAttribute("aria-label")),
        headersFit: headerLabels.every((label) => Boolean(label) && label!.scrollWidth <= label!.clientWidth + 1),
        headerRightOffsets: (() => {
          const cells = cardRow ? [...cardRow.querySelectorAll<HTMLElement>("td")] : [];
          const contentRight = (element: HTMLElement | undefined) => element ? element.getBoundingClientRect().right - parseFloat(window.getComputedStyle(element).paddingRight) : Number.NaN;
          return headers.map((header, index) => Math.abs((header.querySelector<HTMLElement>(".core-table-header-control")?.getBoundingClientRect().right ?? Number.NaN) - contentRight(cells[index])));
        })(),
        valueGaps: (() => {
          const firstCell = cardRows[0]?.querySelector<HTMLElement>("td");
          const date = dueCells[0]?.firstChild;
          if (!firstCell || !date || !variantLayouts[0]) return [Number.NaN, Number.NaN];
          const range = document.createRange();
          range.selectNodeContents(date);
          const dateRect = range.getBoundingClientRect();
          const textEnd = firstCell.getBoundingClientRect().right - parseFloat(window.getComputedStyle(firstCell).paddingRight);
          return [dateRect.left - textEnd, variantLayouts[0].getBoundingClientRect().left - dateRect.right];
        })(),
        dueLabels: dueCells.map((cell) => cell?.textContent?.trim()),
        dueLabelsFit: dueCells.every((cell) => fitsWithin(cell)),
        variantLabels: variantTags.map((tag) => tag?.getAttribute("aria-label")),
        variantTagsFit: variantTags.every((tag, index) => fitsWithin(tag, variantCells[index])),
        variantTagsAligned: variantTagRightEdges.every((right) => Math.abs(right - variantTagRightEdges[0]) <= 1),
        markSlotWidths: markSlots.map((slot) => slot?.getBoundingClientRect().width ?? 0),
        dueAlignment: headers[1] ? window.getComputedStyle(headers[1]).textAlign : null,
        variantsAlignment: headers[2] ? window.getComputedStyle(headers[2]).textAlign : null,
        sortFieldOverflow: sortFieldStyle?.textOverflow,
        sortFieldWhiteSpace: sortFieldStyle?.whiteSpace,
      };
    }, { cardId: CARD_IDS.b1 });

    expect(geometry.cardRowHeight).toBeLessThanOrEqual(30);
    expect(geometry.tableHeaderHeight).toBeLessThanOrEqual(30);
    expect(geometry.documentFitsViewport).toBe(true);
    expect(geometry.sortFieldOverflow).toBe("ellipsis");
    expect(geometry.sortFieldWhiteSpace).toBe("nowrap");
    expect(geometry.headerLabels).toEqual(["Sortierfeld", "Fälligkeit", "Varianten"]);
    expect(geometry.headerAccessibleNames).toEqual(["Sortierfeld aufsteigend sortieren", "Fälligkeit aufsteigend sortieren", "Varianten aufsteigend sortieren"]);
    expect(geometry.headersFit).toBe(true);
    for (const offset of geometry.headerRightOffsets) expect(offset, "Sortierkopf schließt rechtsbündig mit seiner Spalte").toBeLessThanOrEqual(1);
    expect(geometry.dueLabels).toEqual(["23.08.2026", "Neu"]);
    if (viewport.width >= 640) expect(Math.abs(geometry.valueGaps[0] - geometry.valueGaps[1]), "Text, Datum und Varianten stehen gleich weit auseinander").toBeLessThanOrEqual(1);
    expect(geometry.dueLabelsFit).toBe(true);
    expect(geometry.variantLabels).toEqual([null, "1 aktive Variante"]);
    expect(geometry.variantTagsFit).toBe(true);
    expect(geometry.variantTagsAligned).toBe(true);
    expect(geometry.markSlotWidths).toEqual([18, 18]);
    expect(geometry.dueAlignment).toBe("right");
    expect(geometry.variantsAlignment).toBe("right");
    expect(geometry.headersDoNotOverlap).toBe(true);
    expect(geometry.tableFitsContainer).toBe(true);
    expect(geometry.tableScrollsHorizontally).toBe(false);
  }
});

test("[Vertrag: Kartenverwaltung] Stapel, Sortierung und ungespeicherte Änderungen bleiben kontrollierbar", async ({ page }) => {
  await page.goto("/kartenstapel");
  await waitForApp(page);
  await expect(page.getByRole("heading", { name: "Kartenverwaltung", exact: true })).toBeVisible();
  await expect(mainMenu(page).getByRole("button", { name: "Karten", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toBeVisible();

  const search = page.getByRole("textbox", { name: "Karten durchsuchen" });
  await search.focus();
  await expect(search).toBeFocused();
  await search.fill("Karte B1");
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toBeVisible();
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b2}`)).toHaveCount(0);
  await search.fill("");
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b2}`)).toBeVisible();

  const dueHeader = page.getByRole("columnheader", { name: /Fälligkeit/ });
  // aria-sort changes at once, the rows only with the sorted page; rows keep their nodes by position, so a click in
  // between lands on whichever card the page puts there.
  const cardRows = page.locator('[data-testid^="deck-card-"]');
  await dueHeader.getByRole("button").click();
  await expect(dueHeader).toHaveAttribute("aria-sort", "ascending");
  await expect(cardRows.first()).toHaveAttribute("data-testid", `deck-card-${CARD_IDS.b1}`);
  await dueHeader.getByRole("button").click();
  await expect(dueHeader).toHaveAttribute("aria-sort", "descending");
  await expect(cardRows.last()).toHaveAttribute("data-testid", `deck-card-${CARD_IDS.b1}`);

  await expect(page.locator('[data-testid^="deck-header-"], [data-testid^="deck-options-"]')).toHaveCount(0);
  await page.getByTestId(`deck-card-${CARD_IDS.b1}`).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  const front = page.getByRole("textbox", { name: "Feld Vorderseite" });
  const changesDialog = page.getByRole("dialog", { name: "Änderungen übernehmen?" });
  await front.fill("");
  await page.keyboard.press("Escape");
  await expect(changesDialog).toBeVisible();
  await changesDialog.getByRole("button", { name: "Speichern" }).click();
  await expect(changesDialog).toBeVisible();
  await expect(page.getByText("Prüfe die markierten Felder.")).toBeVisible();
  await changesDialog.getByRole("button", { name: "Weiter bearbeiten" }).click();

  await front.fill("Ungespeicherte Karte B1");
  await page.keyboard.press("Escape");
  await expect(changesDialog).toBeVisible();
  await changesDialog.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(front).toContainText("Ungespeicherte Karte B1");

  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await changesDialog.getByRole("button", { name: "Speichern" }).click();
  await expect(changesDialog).toBeHidden();
  await page.getByTestId(`deck-card-${CARD_IDS.b2}`).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b2}&cardTab=general`);
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite" })).toContainText("Karte B2");
  await expect.poll(async () => {
    const state = await readActiveAccountState(page);
    return state?.decks?.find((deck: Deck) => deck.id === DECK_IDS.childB)?.cards
      ?.find((candidate: { id: string }) => candidate.id === CARD_IDS.b1)?.note?.content.fields.find((field: { id: string }) => field.id === "front")?.html;
  }).toContain("Ungespeicherte Karte B1");

  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await expect(page.getByTestId("card-detail-dialog")).toHaveCount(0);

  await page.getByTestId(`deck-card-${CARD_IDS.b2}`).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await page.getByRole("textbox", { name: "Feld Vorderseite" }).fill("Diese Änderung wird verworfen");
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await changesDialog.getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByTestId("card-detail-dialog")).toHaveCount(0);
  const finalState = await readActiveAccountState(page);
  expect(finalState.decks.find((deck: Deck) => deck.id === DECK_IDS.childB)?.cards
    .find((candidate: { id: string }) => candidate.id === CARD_IDS.b2)?.note?.content.fields.find((field: { id: string }) => field.id === "front")?.html).toContain("Karte B2");

  await page.getByTestId(`deck-card-${CARD_IDS.b2}`).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await page.getByRole("textbox", { name: "Feld Vorderseite" }).fill("Navigation bleibt geschützt");
  const learnNavigation = mainMenu(page).getByRole("button", { name: "Lernen", exact: true });
  await page.keyboard.press("Escape");
  await expect(changesDialog).toBeVisible();
  await changesDialog.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(page.getByTestId("card-detail-dialog")).toBeVisible();
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await expect(changesDialog).toBeVisible();
  await changesDialog.getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByTestId("card-detail-dialog")).toHaveCount(0);
  await learnNavigation.click();
  await expect(page).toHaveURL(`/lernen?deck=${DECK_IDS.childB}`);
  await expect(page.getByRole("heading", { name: "Lernen", exact: true })).toBeVisible();
  await expect(learnNavigation).toHaveAttribute("aria-current", "page");
});

test("[Vertrag: Kartenverwaltung] Aussetzen aktualisiert die Kartenzeile ohne Editor-Flackern", async ({ page }) => {
  await page.goto(`/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b2}`);
  await waitForApp(page);
  const detail = page.getByTestId("card-detail-dialog");
  await expect(detail).toBeVisible();
  const suspendToggle = detail.getByRole("switch", { name: "Aussetzen", exact: true });

  await page.evaluate(() => {
    const runtimeWindow = window as CardDetailObserverWindow;
    runtimeWindow.__coreCardDetailRemoved = false;
    runtimeWindow.__coreCardDetailObserver = new MutationObserver(() => {
      if (!document.querySelector('[data-testid="card-detail-dialog"]')) runtimeWindow.__coreCardDetailRemoved = true;
    });
    runtimeWindow.__coreCardDetailObserver.observe(document.body, { childList: true, subtree: true });
  });

  await suspendToggle.click();
  await expect(suspendToggle).toBeChecked();
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b2}`)).toBeVisible();
  const cardRow = page.getByTestId(`deck-card-${CARD_IDS.b2}`).locator("xpath=ancestor::tr");
  await expect(cardRow).toHaveAttribute("data-suspended", "true");

  await suspendToggle.click();
  await expect(suspendToggle).not.toBeChecked();
  await expect(cardRow).not.toHaveAttribute("data-suspended");

  const detailWasRemoved = await page.evaluate(() => {
    const runtimeWindow = window as CardDetailObserverWindow;
    runtimeWindow.__coreCardDetailObserver?.disconnect();
    delete runtimeWindow.__coreCardDetailObserver;
    const removed = runtimeWindow.__coreCardDetailRemoved;
    delete runtimeWindow.__coreCardDetailRemoved;
    return removed;
  });
  expect(detailWasRemoved).toBe(false);

  const toast = page.locator('[data-toast-region="true"]');
  await expect(toast).toContainText("Karte reaktiviert.");
  await detail.getByRole("button", { name: "Detailansicht schließen" }).click();
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect(cardRow).toHaveAttribute("data-suspended", "true");
});

test("[Vertrag: URL-Kontext] @beta-core Reload, Direktlink und Review-Rückweg erhalten Stapel und Karte", async ({ page, context }) => {
  test.setTimeout(60_000);
  await page.goto(`/lernen?deck=${DECK_IDS.childB}`);
  await waitForApp(page);
  const linkedDeckRow = page.getByTestId(`learn-deck-row-${DECK_IDS.childB}`);
  await expect(linkedDeckRow).toBeVisible();
  await expect(linkedDeckRow).not.toHaveAttribute("data-selected");
  await page.reload();
  await expect(page).toHaveURL(`/lernen?deck=${DECK_IDS.childB}`);
  await expect(linkedDeckRow).toBeVisible();
  await expect(linkedDeckRow).not.toHaveAttribute("data-selected");

  await mainMenu(page).getByRole("button", { name: "Karten", exact: true }).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}`);
  await page.getByTestId(`deck-card-${CARD_IDS.b2}`).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  const cardUrl = `/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b2}&cardTab=content`;
  await expect(page).toHaveURL(cardUrl);
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite" })).toContainText("Karte B2");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite" })).toContainText("Karte B2");

  const directLinkPage = await context.newPage();
  await directLinkPage.goto(cardUrl);
  await waitForApp(directLinkPage);
  await expect(directLinkPage.getByRole("textbox", { name: "Feld Vorderseite" })).toContainText("Karte B2");
  await directLinkPage.getByRole("button", { name: "Detailansicht schließen" }).click();
  await expect(directLinkPage).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}`);
  await directLinkPage.goBack();
  await expect(directLinkPage.getByRole("textbox", { name: "Feld Vorderseite" })).toContainText("Karte B2");
  await directLinkPage.keyboard.press("Escape");
  await expect(directLinkPage).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childB}`);
  await expect(directLinkPage.getByTestId(`deck-card-${CARD_IDS.b2}`)).toBeFocused();
  await directLinkPage.close();

  await page.goto(`/neue-karten?method=manual&deck=${DECK_IDS.childB}`);
  await waitForApp(page);
  await expect(page.getByRole("heading", { name: "Karte selbst erstellen" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Kartenstapel" })).toContainText("Bereich B / Gemeinsam");
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Kartenstapel" })).toContainText("Bereich B / Gemeinsam");

  await page.goto(cardUrl);
  await waitForApp(page);
  await startDeckFromCards(page, DECK_IDS.childB);
  await expect(page).toHaveURL(new RegExp(
    `/decks/${DECK_IDS.childB}/review\\?returnView=decks&returnDeck=${DECK_IDS.childB}&returnCard=${CARD_IDS.b2}$`,
  ));
  await page.reload();
  await completeReview(page);
  await page.getByRole("button", { name: "Zurück", exact: true }).click();
  await expect(page).toHaveURL(cardUrl.replace("cardTab=content", "cardTab=general"));
  await expect(page.getByTestId("card-detail-dialog").getByRole("heading", { level: 2 })).toContainText("Karte B2");

  await page.goto("about:blank");
  await seedAccount();
  await resetToFreshLocalState(page, { resetCloud: false });
  await page.goto(`/lernen?deck=${DECK_IDS.childB}`);
  await waitForApp(page);
  await expect(page).toHaveURL(`/lernen?deck=${DECK_IDS.childB}`);
  await page.getByRole("button", { name: "Bereich B / Gemeinsam lernen" }).press("Enter");
  await expect(page).toHaveURL(new RegExp(
    `/decks/${DECK_IDS.childB}/review\\?returnView=learn&returnDeck=${DECK_IDS.childB}$`,
  ));
  await page.reload();
  await page.getByRole("button", { name: "Lernmodus verlassen" }).click();
  await expect(page).toHaveURL(`/lernen?deck=${DECK_IDS.childB}`);
});

test("[Vertrag: Review-Karteneditor] Bearbeiten und Schließen kehren reload-fähig zur Sitzung zurück", async ({ page }) => {
  await page.goto(`/lernen?deck=${DECK_IDS.childA}`);
  await waitForApp(page);
  await page.getByRole("button", { name: "Bereich A / Gemeinsam lernen" }).click();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();

  await page.getByRole("button", { name: "Lerneinstellungen" }).click();
  await page.getByRole("dialog", { name: "Lerneinstellungen" }).getByRole("button", { name: "Karte bearbeiten" }).click();
  await expect(page).toHaveURL(new RegExp(
    `/kartenstapel\\?deck=${DECK_IDS.childA}&card=${CARD_IDS.a}&cardTab=content&reviewReturn=`,
  ));
  await page.reload();

  const front = page.getByRole("textbox", { name: "Feld Vorderseite" });
  await expect(front).toContainText("Karte A");
  await front.fill("Karte A bearbeitet");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Karte gespeichert.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();

  await expect(page).toHaveURL(new RegExp(
    `/decks/${DECK_IDS.childA}/review\\?returnView=learn&returnDeck=${DECK_IDS.childA}$`,
  ));
  await expect(page.frameLocator('iframe[title="Frage"]').getByText("Karte A bearbeitet", { exact: true })).toBeVisible();

  const invalidReturn = encodeURIComponent(`/lernen?deck=${DECK_IDS.childA}`);
  await page.goto(`/kartenstapel?deck=${DECK_IDS.childA}&card=${CARD_IDS.a}&reviewReturn=${invalidReturn}`);
  await waitForApp(page);
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await expect(page).toHaveURL(`/kartenstapel?deck=${DECK_IDS.childA}`);
});

test("[Vertrag: Einstellungen und Stapel] ein Stapel aus den Einstellungen führt per Zurück dorthin zurück", async ({ page }) => {
  await page.goto("/lernen");
  await waitForApp(page);
  await openNavigationMenuItem(page, "Einstellungen");
  const openDeckFromSettings = async () => {
    await openSettingsArea(settingsDialog(page), "stapel");
    await page.getByTestId("card-settings-open-deck").click();
    await page.getByRole("option", { name: "Bereich A", exact: true }).click();
    await expect(deckSettingsDialog(page).getByTestId("deck-settings-title-name")).toHaveText("Bereich A");
  };

  await openDeckFromSettings();
  await page.goBack();
  await expect(deckSettingsDialog(page)).toHaveCount(0);
  await expect(settingsDialog(page).locator('[data-settings-section="stapel"]')).toHaveAttribute("aria-current", "page");
  await page.goForward();
  await expect(deckSettingsDialog(page).getByTestId("deck-settings-title-name")).toHaveText("Bereich A");
  await page.goBack();
  await expect(settingsDialog(page).locator('[data-settings-section="stapel"]')).toHaveAttribute("aria-current", "page");

  await openDeckFromSettings();
  await deckSettingsDialog(page).getByRole("button", { name: "Zurück zu Einstellungen" }).click();
  await expect(settingsDialog(page).locator('[data-settings-section="stapel"]')).toHaveAttribute("aria-current", "page");

  await openDeckFromSettings();
  await deckSettingsDialog(page).getByRole("button", { name: "Stapeleinstellungen schließen" }).click();
  await expect(page).toHaveURL("/lernen");
  await expect(settingsDialog(page)).toHaveCount(0);
});

test("[Vertrag: Review-Stapeleinstellungen] der Stapeldialog liegt reload-fähig über der Sitzung", async ({ page }) => {
  await page.goto(`/lernen?deck=${DECK_IDS.rootA}`);
  await waitForApp(page);
  await page.getByRole("button", { name: "Bereich A lernen" }).click();
  await expect(page.frameLocator('iframe[title="Frage"]').getByText("Karte A", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Lerneinstellungen" }).click();
  await page.getByRole("dialog", { name: "Lerneinstellungen" }).getByRole("button", { name: "Stapel bearbeiten" }).click();
  await expect(page).toHaveURL(new RegExp(
    `/decks/${DECK_IDS.rootA}/review\\?returnView=learn&returnDeck=${DECK_IDS.rootA}&settingsDeck=${DECK_IDS.rootA}&settings=start$`,
  ));
  await page.reload();
  const dialog = deckSettingsDialog(page);
  await expect(dialog.getByTestId("deck-settings-title-name")).toHaveText("Bereich A");
  // After the reload the dialog closes by replacing the URL; Escape must not also end the session.
  await page.keyboard.press("Escape");

  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(
    `/decks/${DECK_IDS.rootA}/review\\?returnView=learn&returnDeck=${DECK_IDS.rootA}$`,
  ));
  await expect(page.frameLocator('iframe[title="Frage"]').getByText("Karte A", { exact: true })).toBeVisible();

  await page.goto(`/lernen?deck=${DECK_IDS.rootA}&settingsDeck=${DECK_IDS.rootA}`);
  await waitForApp(page);
  await deckSettingsDialog(page).getByRole("button", { name: "Stapeleinstellungen schließen" }).click();
  await expect(page).toHaveURL(`/lernen?deck=${DECK_IDS.rootA}`);
});

test("[Vertrag: Review-Stapeleinstellungen] gespeicherte Lernschritte gelten sofort für die offene Karte", async ({ page }) => {
  await page.goto(`/lernen?deck=${DECK_IDS.rootA}`);
  await waitForApp(page);
  await page.getByRole("button", { name: "Bereich A lernen" }).click();
  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  await expect(page.getByRole("button", { name: "Bewertung Gut: 10 min" })).toBeVisible();

  await page.getByRole("button", { name: "Lerneinstellungen" }).click();
  await page.getByRole("dialog", { name: "Lerneinstellungen" }).getByRole("button", { name: "Stapel bearbeiten" }).click();
  const dialog = deckSettingsDialog(page);
  await openSettingsArea(dialog, "scheduler");
  await dialog.getByRole("group", { name: "Lernschritte" }).getByRole("button", { name: "Länger", exact: true }).click();
  await page.getByTestId("settings-save-bar").getByRole("button", { name: "Stapel und Unterstapel speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Für „Bereich A“ und Unterstapel gespeichert." })).toBeVisible();
  await dialog.getByRole("button", { name: "Stapeleinstellungen schließen" }).click();

  await expect(page.getByRole("button", { name: "Bewertung Gut: 15 min" })).toBeVisible();
});

test("[Vertrag: Browser-History und sichere Fallbacks] @beta-core Zurück, Vorwärts und ungültige IDs bleiben deterministisch", async ({ page }) => {
  await page.goto(`/lernen?deck=${DECK_IDS.childB}`);
  await waitForApp(page);
  await mainMenu(page).getByRole("button", { name: "Karten", exact: true }).click();
  const deckUrl = `/kartenstapel?deck=${DECK_IDS.childB}`;
  const firstCardUrl = `/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b1}&cardTab=content`;
  const secondCardUrl = `/kartenstapel?deck=${DECK_IDS.childB}&card=${CARD_IDS.b2}&cardTab=content`;
  await page.getByTestId(`deck-card-${CARD_IDS.b1}`).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await expect(page).toHaveURL(firstCardUrl);
  await page.goto(secondCardUrl);
  await waitForApp(page);
  await startDeckFromCards(page, DECK_IDS.childB);

  await page.goBack();
  await expect(page).toHaveURL(secondCardUrl);
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite" })).toContainText("Karte B2");
  await page.goBack();
  await expect(page).toHaveURL(firstCardUrl);
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite" })).toContainText("Karte B1");
  await page.goBack();
  await expect(page).toHaveURL(deckUrl);
  await expect(page.getByTestId("card-detail-dialog")).toHaveCount(0);
  await expect(page.getByTestId(`deck-card-${CARD_IDS.b1}`)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(`/lernen?deck=${DECK_IDS.childB}`);

  await page.goForward();
  await expect(page).toHaveURL(deckUrl);
  await page.goForward();
  await expect(page).toHaveURL(firstCardUrl);
  await page.goForward();
  await expect(page).toHaveURL(secondCardUrl);
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`/decks/${DECK_IDS.childB}/review\\?`));

  await page.goto("/lernen?deck=missing-deck");
  await waitForApp(page);
  await expect(page.getByRole("heading", { name: "Stapel nicht gefunden", exact: true })).toBeVisible();
  await expect(page.getByText("Er wurde gelöscht oder gehört zu einem anderen Konto.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zu Lernen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zur Kartenverwaltung" })).toBeVisible();

  await page.goto(`/kartenstapel?deck=${DECK_IDS.childB}&card=missing-card`);
  await waitForApp(page);
  await expect(page.getByText("Die Karte ist nicht mehr in diesem Stapel.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zur Kartenliste" })).toBeVisible();

  await page.goto("/decks/missing-deck/review?returnView=decks&returnDeck=missing-deck&returnCard=missing-card");
  await waitForApp(page);
  await expect(page.getByRole("heading", { name: "Stapel nicht gefunden", exact: true })).toBeVisible();
  await expect(page.getByText("Er wurde gelöscht oder gehört zu einem anderen Konto.", { exact: true })).toBeVisible();
});

test("Der Lernstart öffnet sofort die Lernsitzung und lässt sich vor der ersten Karte abbrechen", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/rpc/hydrate_account_cards", async (route) => { await held; await route.continue(); });
  await page.goto("/lernen");
  await waitForApp(page);
  const start = page.getByTestId(`learn-deck-row-${DECK_IDS.rootB}`).getByRole("button", { name: "Bereich B lernen", exact: true });
  const loading = page.getByRole("dialog", { name: "Lernsitzung wird vorbereitet" });

  await start.click();
  await expect(loading).toContainText("Bereich B");
  await expect(loading.getByTestId("study-card-placeholder")).toBeVisible();
  await page.goBack();
  await expect(loading).toHaveCount(0);
  await expect(page).toHaveURL(/\/lernen/);

  await start.click();
  await loading.getByRole("button", { name: "Lernmodus verlassen" }).click();
  await expect(start).toBeFocused();

  await page.getByTestId(`learn-deck-row-${DECK_IDS.rootA}`).getByRole("button", { name: "Bereich A lernen", exact: true }).click();
  await expect(loading).toContainText("Bereich A");
  release();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeEnabled();
  await expect(loading).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/decks/${DECK_IDS.rootA}/review`));
});
