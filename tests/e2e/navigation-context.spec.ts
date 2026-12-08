import { expect, test, type Page } from "@playwright/test";
import { AI_LEARNING_SUMMARY_PROMPT_VERSION } from "../../src/aiLearningSummaryContract.ts";
import { addCardVariant, cardStudyFromReviewState, createBasicNote, createCoreDeck, createReviewState, setNoteMarked } from "../../src/coreModel.ts";
import { createCoreRepository } from "../../src/coreRepository.ts";
import type { Deck, Note } from "../../src/coreTypes.ts";
import { readActiveAccountState, resetToFreshLocalState, signedInTestClient } from "./support/appState.ts";
import { e2eAuthStatePath, loadE2EEnvironment } from "./support/e2eEnvironment.ts";
import { seedAccountState } from "../support/seedAccountState.ts";
import { deckSettingsDialog, openSettingsArea, settingsDialog } from "./support/settingsDialog.ts";
import { openNavigationMenuItem } from "./support/navigationMenu.ts";

const DECK_IDS = {
  rootA: "navigation-root-a",
  childA: "navigation-child-a",
  rootB: "navigation-root-b",
  childB: "navigation-child-b",
};

const CARD_IDS = {
  a: "navigation-card-a",
  b1: "navigation-card-b-1",
  b2: "navigation-card-b-2",
};

type CardDetailObserverWindow = typeof window & {
  __coreCardDetailRemoved?: boolean;
  __coreCardDetailObserver?: MutationObserver;
};

const SEEDED_NOTES = new Map<string, Note>();

function card(id: string, deckId: string, front: string, back: string, options: { dueAt?: string; hasActiveVariant?: boolean; marked?: boolean } = {}) {
  const { note, cards: [created] } = createBasicNote(deckId, `<p>${front}</p>`, `<p>${back}</p>`);
  SEEDED_NOTES.set(note.id, options.marked ? setNoteMarked(note, true) : note);
  const seeded = {
    ...created,
    id,
    study: options.dueAt ? cardStudyFromReviewState(createReviewState({ state: "review", dueAt: options.dueAt, reps: 1 })) : created.study,
  };
  return options.hasActiveVariant
    ? addCardVariant(seeded, { id: `${id}-variant`, front: `${front} Variante`, back, qualityStatus: "active" })
    : seeded;
}

function seedDecks(): Deck[] {
  return [
    createCoreDeck({ id: DECK_IDS.rootA, name: "Bereich A", hierarchyPath: ["Bereich A"], source: "manual", cards: [] }),
    createCoreDeck({
      id: DECK_IDS.childA,
      parentDeckId: DECK_IDS.rootA,
      name: "Gemeinsam",
      hierarchyPath: ["Bereich A", "Gemeinsam"],
      source: "manual",
      cards: [card(CARD_IDS.a, DECK_IDS.childA, "Karte A", "Antwort A")],
    }),
    createCoreDeck({ id: DECK_IDS.rootB, name: "Bereich B", hierarchyPath: ["Bereich B"], source: "manual", cards: [] }),
    createCoreDeck({
      id: DECK_IDS.childB,
      parentDeckId: DECK_IDS.rootB,
      name: "Gemeinsam",
      hierarchyPath: ["Bereich B", "Gemeinsam"],
      source: "manual",
      cards: [
        card(CARD_IDS.b1, DECK_IDS.childB, "Karte B1", "Antwort B1", { dueAt: "2026-08-23T12:00:00.000Z", marked: true }),
        card(CARD_IDS.b2, DECK_IDS.childB, "Karte B2", "Antwort B2", { hasActiveVariant: true }),
      ],
    }),
  ];
}

async function seedAccount(decks: Deck[] = seedDecks(), account?: { email: string; password: string }) {
  const environment = { ...loadE2EEnvironment(), ...account };
  const { client } = await signedInTestClient(environment);
  const state = createCoreRepository().getState();
  const noteIds = new Set(decks.flatMap((deck) => deck.cards.map((seededCard) => seededCard.noteId)));
  await seedAccountState(client, {
    ...state,
    decks,
    notes: [...SEEDED_NOTES.values()].filter((note) => noteIds.has(note.id)),
    profile: { ...state.profile, email: environment.email, displayName: "CoRe E2E", onboardingComplete: true },
  }, "e2e-navigation-context-reset");
}

function mainMenu(page: Page) {
  return page.getByRole("navigation", { name: /Hauptmenü/ });
}

async function waitForApp(page: Page) {
  await page.getByRole("navigation", { name: /Hauptmenü/ }).waitFor({ state: "visible" });
}

async function completeReview(page: Page) {
  for (let index = 0; index < 4; index += 1) {
    if (await page.getByRole("heading", { name: "Sitzung abgeschlossen" }).isVisible().catch(() => false)) return;
    await page.getByRole("button", { name: "Antwort anzeigen" }).click();
    await page.getByRole("button", { name: /Bewertung Gut/ }).click();
  }
  await expect(page.getByRole("heading", { name: "Sitzung abgeschlossen" })).toBeVisible();
}

async function startDeckFromCards(page: Page, deckId: string) {
  const returnCard = new URL(page.url()).searchParams.get("card");
  const query = new URLSearchParams({ returnView: "decks", returnDeck: deckId });
  if (returnCard) query.set("returnCard", returnCard);
  await page.goto(`/decks/${encodeURIComponent(deckId)}/review?${query}`);
  await expect(page).toHaveURL(new RegExp(`/decks/${deckId}/review\\?`));
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await seedAccount();
  await resetToFreshLocalState(page, { resetCloud: false });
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
  await dueHeader.getByRole("button").click();
  await expect(dueHeader).toHaveAttribute("aria-sort", "ascending");
  await dueHeader.getByRole("button").click();
  await expect(dueHeader).toHaveAttribute("aria-sort", "descending");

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
  await expect(page.getByText("Bitte die markierten Felder prüfen.")).toBeVisible();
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
  await page.getByRole("button", { name: "Zurück zum Ausgangspunkt" }).click();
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
  await expect(page.getByText("Stapel nicht gefunden oder nicht verfügbar.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zu Lernen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zur Kartenverwaltung" })).toBeVisible();

  await page.goto(`/kartenstapel?deck=${DECK_IDS.childB}&card=missing-card`);
  await waitForApp(page);
  await expect(page.getByText("Die verlinkte Karte ist in diesem Stapel nicht mehr verfügbar.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Zur Kartenliste" })).toBeVisible();

  await page.goto("/decks/missing-deck/review?returnView=decks&returnDeck=missing-deck&returnCard=missing-card");
  await waitForApp(page);
  await expect(page.getByText("Stapel nicht gefunden oder nicht verfügbar.", { exact: true })).toBeVisible();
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
  await expect(form).toContainText("KI-Zusammenfassung wird erstellt …");
  await form.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(form.getByRole("button", { name: "Mit KI erstellen", exact: true })).toBeEnabled();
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
  const extra = Array.from({ length: 30 }, (_, index) => card(`navigation-island-${index}`, DECK_IDS.childA, `Inselkarte ${index}`, "Antwort"));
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
  const scope = feedback.getByRole("status");
  await page.goto("/lernen");
  await waitForApp(page);
  await page.locator("header[data-navigation-layout]:visible").getByRole("button", { name: "Menü", exact: true }).click();
  await page.locator("[data-navigation-menu]").getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(feedback).toBeVisible();
  await expect(scope).toHaveText("Ganze Ansicht");
  await page.mouse.move(300, 400);
  await page.mouse.down();
  await page.mouse.move(600, 600, { steps: 5 });
  await page.mouse.up();
  await expect(scope).toHaveText("1 Box");
  await feedback.getByRole("button", { name: "Rückgängig" }).click();
  await expect(scope).toHaveText("Ganze Ansicht");
  await feedback.getByRole("button", { name: "Wiederholen" }).click();
  await expect(scope).toHaveText("1 Box");
  await page.keyboard.press("Escape");
  await expect(feedback).toBeHidden();
  await expect(page).toHaveURL("/lernen");

  await openNavigationMenuItem(page, "Einstellungen");
  const displayName = settingsDialog(page).getByLabel("Anzeigename");
  await expect(displayName).toHaveValue("CoRe E2E");
  await page.keyboard.press("Control+Shift+Period");
  await expect(feedback).toBeVisible();
  await feedback.getByRole("button", { name: "Leiste nach unten" }).click();
  await drawAround(page, (await displayName.boundingBox())!);
  await expect(scope).toHaveText("1 Box");
  await feedback.getByLabel("Kommentar").fill("Der Name passt nicht in das Feld.");
  const settingsRequest = page.waitForRequest((candidate) => candidate.url().includes("/rest/v1/erratum_reports") && candidate.method() === "POST");
  await feedback.getByRole("button", { name: "Senden" }).click();
  const settingsReport = (await settingsRequest).postDataJSON();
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
  await feedback.getByRole("button", { name: "Verbesserung" }).click();
  await context.setOffline(true);
  await feedback.getByRole("button", { name: "Senden" }).click();
  await expect(feedback.getByText("Keine Verbindung. Dein Feedback wurde nicht gesendet.")).toBeVisible();
  await expect(feedback.getByLabel("Kommentar")).toHaveValue("Die Antwort steht zu dicht an der Frage.");
  await context.setOffline(false);
  const request = page.waitForRequest((candidate) => candidate.url().includes("/rest/v1/erratum_reports") && candidate.method() === "POST");
  await feedback.getByRole("button", { name: "Erneut senden" }).click();
  const body = (await request).postDataJSON();
  const shownCard = { cardId: CARD_IDS.a, promptKey: "forward" };
  expect(body).toMatchObject({ kind: "improvement", comment: "Die Antwort steht zu dicht an der Frage.", context: { url, cards: [shownCard] } });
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

test("[Vertrag: Feedback] Lernmodus und Dialoge öffnen es im Kopf; Zurück schließt nur den Modus und fragt bei einem Entwurf", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const feedback = page.getByRole("dialog", { name: "Feedback", exact: true });
  const discard = feedback.getByRole("alert");
  await startDeckFromCards(page, DECK_IDS.childA);
  const url = page.url();
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(feedback).toBeVisible();
  await page.goBack();
  await expect(feedback).toBeHidden();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();

  await page.getByRole("button", { name: "Feedback", exact: true }).click();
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
