import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { readActiveAccountState as readAppState, resetToFreshLocalState } from "./support/appState.ts";
import { collectBrowserErrors } from "./support/browserErrors.ts";
import { deckSettingsDialog, openSettingsArea } from "./support/settingsDialog.ts";
import { DECK_IDS, deckReviewEventCount, findOriginLeakBeforeReveal, mainMenu } from "./support/worldCapitalsDecks.ts";
import { stableId } from "#core/ids.ts";

const PDF_SELECTION_FIXTURE = fileURLToPath(new URL("../fixtures/pdf-selection.pdf", import.meta.url));

async function variantReviewEventCount(page: Page, deckId: string) {
  const state = await readAppState(page);
  return state.decks?.find((deck: { id: any; }) => deck.id === deckId)?.reviewEvents?.filter((event: { variantId: string | null }) => event.variantId !== null).length ?? 0;
}

async function storedCard(page: Page, deckId: string, cardId: string) {
  const state = await readAppState(page);
  return state.decks?.find((deck: { id: string }) => deck.id === deckId)?.cards?.find((card: { id: string }) => card.id === cardId) ?? null;
}

function frontHtml(card: any): string | undefined {
  return card?.note?.content.fields.find((field: { id: string }) => field.id === "front")?.html;
}

async function findPdfCreatedCard(page: Page) {
  const state = await readAppState(page);
  return state.decks?.flatMap((deck: { cards: any; }) => deck.cards ?? []).find((card: any) => String(frontHtml(card) ?? card.frontPreview ?? "").includes("Mitochondrien erzeugen ATP")) ?? null;
}

test("[Vertrag: KI-Variante, Reveal, Originalkarte und Variantenverwaltung] @golden-e2e @beta-core @hosted-core Variante zeigt Originalkarte und öffnet die Verwaltung", async ({ page }: any) => {
  await resetToFreshLocalState(page);
  const variantEventsBefore = await variantReviewEventCount(page, DECK_IDS.africa);

  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByRole("button", { name: "Stapeloptionen für Welt-Hauptstädte / Afrika" }).click();
  await page.getByTestId(`deck-options-menu-${DECK_IDS.africa}`).getByRole("button", { name: "Einstellungen" }).click();
  await openSettingsArea(deckSettingsDialog(page), "tagesrunde");
  await page.getByTestId("learning-settings-new-cards").fill("0");
  await page.getByTestId("learning-settings-max-reviews").fill("1");
  // The fixture card lasts about 18 days.
  await openSettingsArea(deckSettingsDialog(page), "scheduler");
  await page.getByRole("group", { name: "Haltbarkeit für Varianten" }).getByRole("button", { name: "7 Tage", exact: true }).click();
  await page.getByTestId("settings-save-bar").getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Für „Afrika“ gespeichert." })).toBeVisible();
  await deckSettingsDialog(page).getByRole("button", { name: "Stapeleinstellungen schließen" }).click();
  await mainMenu(page).getByRole("button", { name: "Karten", exact: true }).click();
  await expect(page.locator("[data-card-row]").first()).toBeVisible();
  await page.getByRole("textbox", { name: "Karten durchsuchen" }).fill("Côte d'Ivoire");
  await page.getByRole("button", { name: "Was ist die Hauptstadt von Côte d'Ivoire?" }).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Varianten", exact: true }).click();
  const variantTools = page.getByTestId("card-variant-tools");
  await expect(variantTools).toBeVisible();
  const variantsBefore = (await storedCard(page, DECK_IDS.africa, stableId("card_world_capitals_civ")))?.variants?.length ?? 0;
  await page.route("**/api/ai/card-variant", (route: any) => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      variant: { front: "Welche Stadt ist der Regierungssitz von Côte d'Ivoire?", back: "Yamoussoukro" },
      model: "provider/model:free",
      privacyMode: "zdr",
      usage: null,
    }),
  }));
  await page.getByRole("button", { name: "Variante generieren" }).click();
  await expect.poll(async () => (await storedCard(page, DECK_IDS.africa, stableId("card_world_capitals_civ")))?.variants?.length ?? 0).toBe(variantsBefore + 1);
  await expect.poll(async () => (await storedCard(page, DECK_IDS.africa, stableId("card_world_capitals_civ")))?.variants
    ?.find((variant: { front: string }) => variant.front === "Welche Stadt ist der Regierungssitz von Côte d'Ivoire?")?.back).toBe("Yamoussoukro");

  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByRole("button", { name: "Stapeloptionen für Welt-Hauptstädte / Afrika" }).click();
  const variantsOnly = page.getByTestId(`deck-variants-button-${DECK_IDS.africa}`);
  await expect(variantsOnly).toContainText("1 bereit");
  await variantsOnly.click();
  await expect(page.getByText("Nur Varianten", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
  await page.goto(`/decks/${DECK_IDS.africa}/review?returnView=decks&returnDeck=${DECK_IDS.africa}`);
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
  expect(await findOriginLeakBeforeReveal(page)).toBeNull();
  await expect(page.getByTestId("base-card-reference")).toHaveCount(0);
  await expect(page.getByTestId("review-variant-badge")).toHaveCount(0);

  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  await expect(page.getByTestId("review-variant-badge")).toHaveText("Variante 1");
  await expect(page.frameLocator('iframe[title="Frage"]').getByText("Welche Stadt ist der Regierungssitz von Côte d'Ivoire?", { exact: true })).toBeVisible();
  await expect(page.frameLocator('iframe[title="Antwort"]').locator("body")).toContainText("Yamoussoukro");
  await expect(page.getByTestId("base-card-reference")).toHaveCount(0);
  await page.getByTestId("review-answer-tools").locator("summary").click();
  const original = page.getByTestId("base-card-reference");
  await expect(original.frameLocator('iframe[title="Frage"]').locator("body")).toContainText("Was ist die Hauptstadt von Côte d'Ivoire?");
  await expect(original.frameLocator('iframe[title="Antwort"]').locator("body")).toContainText("Yamoussoukro");
  await page.getByRole("button", { name: "Varianten verwalten" }).click();
  await expect(page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Varianten", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByTestId("card-variant-tools")).toBeVisible();
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  await page.getByRole("button", { name: /Bewertung Gut/ }).click();

  await expect.poll(() => variantReviewEventCount(page, DECK_IDS.africa)).toBe(variantEventsBefore + 1);
  await expect(page.getByRole("heading", { name: "Sitzung abgeschlossen" })).toBeVisible();
  await expect(page.getByText("1 Karte, 0 Wiederholungen")).toBeVisible();
  await page.getByRole("button", { name: "Zurück zum Ausgangspunkt" }).click();
  await expect(page.getByRole("heading", { name: "Kartenverwaltung", exact: true })).toBeVisible();
  await page.getByPlaceholder("Stapel, Vorderseite, Rückseite, Felder oder Tags durchsuchen").fill("Côte d'Ivoire");
  await expect(page.getByRole("button", { name: "Was ist die Hauptstadt von Côte d'Ivoire?" })).toBeVisible();
});

test("card rescheduling preserves scheduler state and keeps version history out of the editor", async ({ page }: any) => {
  await resetToFreshLocalState(page);
  await mainMenu(page).getByRole("button", { name: "Karten", exact: true }).click();
  await expect(page.locator("[data-card-row]").first()).toBeVisible();
  await page.getByRole("textbox", { name: "Karten durchsuchen" }).fill("Côte d'Ivoire");
  await page.getByRole("button", { name: "Was ist die Hauptstadt von Côte d'Ivoire?" }).click();
  await expect(page.getByTestId("card-detail-dialog").getByRole("heading", { level: 2 })).toHaveText("Was ist die Hauptstadt von Côte d'Ivoire?");
  await expect(page.getByRole("tab", { name: "Allgemein", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Details und Herkunft" })).toHaveCount(0);
  await expect(page.getByText("Änderungslogeinträge")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Version zum Wiederherstellen" })).toHaveCount(0);

  const dueDate = page.getByRole("group", { name: "Nächste Fälligkeit", exact: true });
  await expect(dueDate).toContainText(/\d{2}\.\d{2}\.\d{4}/);
  await expect(page.getByRole("button", { name: "Neu planen" })).toHaveCount(0);
  // Der Schalter ist kontrolliert und folgt dem gespeicherten Zustand erst nach der Mutation.
  await page.getByRole("switch", { name: "Aussetzen", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Aussetzen", exact: true })).toBeChecked();
  await expect(page.locator('[data-toast-region="true"]')).toContainText("Karte ausgesetzt.");
  await expect.poll(async () => (await storedCard(page, DECK_IDS.africa, stableId("card_world_capitals_civ")))?.status).toBe("suspended");
  const before = await storedCard(page, DECK_IDS.africa, stableId("card_world_capitals_civ"));
  const reviewEventsBefore = (await readAppState(page)).decks
    .find((deck: { id: string }) => deck.id === DECK_IDS.africa).reviewEvents.length;

  await dueDate.getByRole("button", { name: "Nächste Fälligkeit: Kalender öffnen", exact: true }).click();
  const datePicker = page.getByRole("dialog", { name: "Nächste Fälligkeit: Datum auswählen" });
  await expect(datePicker).toBeVisible();
  const focusedDay = datePicker.locator('button[data-date-key]:focus');
  await expect(focusedDay).toHaveCount(1);
  const initialFocusKey = await focusedDay.getAttribute("data-date-key");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => focusedDay.getAttribute("data-date-key")).not.toBe(initialFocusKey);
  const selectedDateKey = await focusedDay.getAttribute("data-date-key");
  await page.keyboard.press("Enter");
  await expect(datePicker).toBeHidden();
  const [selectedYear, selectedMonth, selectedDay] = selectedDateKey!.split("-");
  await expect(dueDate).toContainText(`${selectedDay}.${selectedMonth}.${selectedYear}`);
  await expect(page.getByRole("button", { name: "Neu planen" })).toBeEnabled();
  await page.getByRole("button", { name: "Neu planen" }).click();
  const toast = page.locator('[data-toast-region="true"]');
  await expect(toast).toContainText(`Nächste Fälligkeit auf ${selectedDay}.${selectedMonth}.${selectedYear} gelegt.`);
  await expect(toast.getByRole("button", { name: "Rückgängig" })).toBeVisible();

  const scheduled = await storedCard(page, DECK_IDS.africa, stableId("card_world_capitals_civ"));
  expect(scheduled.study.dueAt).not.toBe(before.study.dueAt);
  expect({ ...scheduled.study, dueAt: before.study.dueAt }).toEqual(before.study);
  expect(scheduled.studyRevision).toBe(before.studyRevision + 1);
  expect(scheduled.revision).toBe(before.revision);
  expect(scheduled.note.contentRevision).toBe(before.note.contentRevision);
  expect(scheduled.status).toBe("suspended");
  expect("versionLog" in scheduled).toBe(false);
  const events = (await readAppState(page)).decks
    .find((deck: { id: string }) => deck.id === DECK_IDS.africa).reviewEvents;
  expect(events).toHaveLength(reviewEventsBefore + 1);
  const manualEvents = events.filter((event: { rating: string }) => event.rating === "manual");
  expect(manualEvents).toHaveLength(1);
  expect(manualEvents[0]).toMatchObject({ rating: "manual", cardId: scheduled.id, variantId: null });
  expect(manualEvents[0].schedulerBefore).toEqual({ card: { state: before.study.state, dueAt: before.study.dueAt, intervalDays: before.study.intervalDays } });
  expect(manualEvents[0].schedulerAfter).toEqual({ card: { state: scheduled.study.state, dueAt: scheduled.study.dueAt, intervalDays: scheduled.study.intervalDays } });
  expect(manualEvents[0].flags).toEqual({ kind: "manual_reschedule" });
});

test("a card moved out of the opened deck, moved back and duplicated stays reachable with its copy", async ({ page }: any) => {
  await resetToFreshLocalState(page, { path: `/kartenstapel?deck=${DECK_IDS.europe}&content=1&tab=cards` });
  const row = page.getByTestId(`deck-card-${stableId("card_world_capitals_alb")}`);
  await row.click();
  const editor = page.getByTestId("card-detail-dialog");
  await editor.getByRole("button", { name: "Verschieben", exact: true }).click();
  const moveDialog = page.getByRole("dialog", { name: "Karte verschieben" });
  await moveDialog.getByRole("combobox", { name: "Zielstapel" }).click();
  await page.getByRole("option", { name: /Asien$/ }).click();
  await moveDialog.getByRole("button", { name: "Verschieben", exact: true }).click();

  await expect(editor).toHaveCount(0);
  await expect(row).toHaveCount(0);
  const toast = page.locator('[data-toast-region="true"]');
  await expect(toast).toContainText("Karte nach „Asien“ verschoben.");
  await toast.getByRole("button", { name: "Rückgängig" }).click();
  await expect(editor.getByTestId("card-deck").getByText("Welt-Hauptstädte / Europa", { exact: true })).toBeVisible();
  await expect.poll(async () => Boolean(await storedCard(page, DECK_IDS.europe, stableId("card_world_capitals_alb")))).toBe(true);

  await editor.getByRole("button", { name: "Duplizieren", exact: true }).click();
  await expect(toast).toContainText("Kopie unter der Karte angelegt.");
  await expect(editor.getByRole("heading", { level: 2 })).toHaveText("Was ist die Hauptstadt von Albanien?");
  const europe = (await readAppState(page)).decks.find((deck: { id: string }) => deck.id === DECK_IDS.europe);
  const copy = europe.cards.find((card: any) => card.id !== stableId("card_world_capitals_alb") && frontHtml(card)?.includes("Albanien") && frontHtml(card)?.includes("(Kopie)"));
  expect(copy).toBeTruthy();
  await expect(page.getByTestId(`deck-card-${copy.id}`)).toBeAttached();
});

test("[Vertrag: manuell mit PDF bis Bearbeiten und Review] @golden-e2e @beta-core @hosted-core PDF-Auswahl erzeugt nur Karteninhalt", async ({ page }: any) => {
  await resetToFreshLocalState(page);
  // Hosted latency: saving must not wait for a cloud round trip before the editor counts as saved.
  await page.route(/\/rest\/v1\/rpc\/hydrate_account_cards/, async (route: any) => { await new Promise((resolve) => setTimeout(resolve, 3000)); await route.continue(); });

  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /Karten selbst erstellen/ }).click();
  await page.getByRole("button", { name: "Neuen Stapel erstellen" }).click();
  await page.getByRole("textbox", { name: "Neuer Kartenstapel" }).fill("PDF-Quellenauswahl-Smoke");
  await page.getByRole("button", { name: "PDF/Text anfügen" }).click();
  const sourceInput = page.locator('input[type="file"][accept*=".pdf"]');
  await expect(sourceInput).toHaveAttribute("accept", ".pdf,.txt,.md,.markdown");
  await sourceInput.setInputFiles({ name: "liste.csv", mimeType: "text/csv", buffer: Buffer.from("Frage;Antwort") });
  await expect(page.getByText("„liste.csv“ ist als Quelle nicht möglich. Möglich sind PDF, Text oder Markdown.")).toBeVisible();
  await sourceInput.setInputFiles(PDF_SELECTION_FIXTURE);

  const viewer = page.getByTestId("pdf-document-viewer");
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("status")).toContainText("Seite 1 von 1");
  const textLayer = viewer.locator('[data-pdf-page-number="1"] .core-pdf-text-layer');
  await expect.poll(() => textLayer.locator("span").count()).toBeGreaterThan(0);

  await textLayer.evaluate((layer: any) => {
    const textSpan = [...layer.querySelectorAll("span")].find((span) => span.textContent?.includes("Mitochondrien erzeugen ATP"));
    if (!textSpan) throw new Error("PDF-Testtext wurde nicht im Textlayer gefunden.");
    const range = document.createRange();
    range.selectNodeContents(textSpan);
    const selection = window.getSelection();
// @ts-expect-error
    selection.removeAllRanges();
// @ts-expect-error
    selection.addRange(range);
    layer.closest("[aria-label='PDF-Dokument']").dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });

  await expect(page.getByRole("status").filter({ hasText: "Vorderseite ergänzt." })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toContainText("Mitochondrien erzeugen ATP durch Zellatmung.");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Zellatmung erzeugt ATP.");
  await page.getByRole("button", { name: "Karte speichern" }).click();
  await page.getByRole("button", { name: "Fertig" }).click();

  await expect.poll(async () => Boolean(await findPdfCreatedCard(page))).toBe(true);
  const createdCard = await findPdfCreatedCard(page);
  expect("sourceAnchors" in createdCard).toBe(false);
  expect("sourceAnchors" in createdCard.note).toBe(false);

  const stateAfterCreation = await readAppState(page);
  const createdDeck = stateAfterCreation.decks.find((deck: { cards?: { id: string }[] }) => deck.cards?.some((card) => card.id === createdCard.id));
  expect(createdDeck?.id).toBeTruthy();
  await page.getByRole("button", { name: "Karten prüfen" }).click();
  await page.getByRole("button", { name: /Mitochondrien erzeugen ATP/ }).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await page.getByLabel("Feld Vorderseite").fill("Warum erzeugen Mitochondrien ATP?");
  await page.getByRole("button", { name: "Speichern" }).click();
  await expect.poll(async () => frontHtml(await storedCard(page, createdDeck.id, createdCard.id))).toBe("<p>Warum erzeugen Mitochondrien ATP?</p>");

  const reviewsBefore = await deckReviewEventCount(page, createdDeck.id);
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByTestId(`learn-deck-row-${createdDeck.id}`).getByRole("button", { name: /lernen/ }).click();
  await expect(page.frameLocator('iframe[title="Frage"]').getByText("Warum erzeugen Mitochondrien ATP?", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  await page.getByRole("button", { name: /Bewertung Gut/ }).click();
  await expect.poll(() => deckReviewEventCount(page, createdDeck.id)).toBe(reviewsBefore + 1);
});

test("nach dem Öffnen liegen ohne Klick für die ersten Karten jedes Stapels Varianten bereit; auch ein Unterstapel beginnt umformuliert", async ({ page }) => {
  const runtimeErrors = collectBrowserErrors(page);
  const asked: string[] = [];
  await page.route("**/api/ai/card-variant", async (route) => {
    const { source } = route.request().postDataJSON() as { source: { front: string; back: string } };
    asked.push(source.front);
    await route.fulfill({ json: { variant: { front: `Anders gefragt: ${source.front}`, back: source.back }, model: "provider/model:free", privacyMode: "zdr", usage: null } });
  });
  await resetToFreshLocalState(page);
  // Five for each of six continents and both cards of Antarctica.
  await expect.poll(() => asked.length, { timeout: 20_000 }).toBe(32);
  expect(new Set(asked).size).toBe(32);

  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByTestId(`learn-deck-row-${DECK_IDS.europe}`).getByRole("button", { name: /lernen/ }).click();
  await expect(page.getByTestId("study-card-content")).toHaveAttribute("data-variant-state", "variant");
  await expect(page.frameLocator('iframe[title="Frage"]').first().locator("body")).toContainText("Anders gefragt:");
  expect(runtimeErrors).toEqual([]);
});

const RIPE_CARD_APKG = fileURLToPath(new URL("../../fixtures/apkg/matrix/learning-latest.apkg", import.meta.url));

test("nach dem Import mit CoRe öffnet „Jetzt lernen“ erst mit den ersten Varianten; ohne CoRe sofort und ohne Anfrage", async ({ page }) => {
  const runtimeErrors = collectBrowserErrors(page);
  const asked: string[] = [];
  let answer = () => {};
  const answered = new Promise<void>((resolve) => { answer = resolve; });
  await page.route("**/api/ai/card-variant", async (route) => {
    const { source } = route.request().postDataJSON() as { source: { front: string; back: string } };
    // The decks already there get theirs at once: five failures in a row would pause the preparation for all decks.
    if (source.front.includes("Review mit FSRS")) {
      asked.push(source.front);
      await answered;
    }
    await route.fulfill({ json: { variant: { front: `Anders gefragt: ${source.front}`, back: source.back }, model: "provider/model:free", privacyMode: "zdr", usage: null } });
  });
  await resetToFreshLocalState(page);
  const importPackage = async (coreOn: boolean) => {
    await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
    await page.getByRole("button", { name: /^Import\b/ }).click();
    await page.locator('input[type="file"][accept=".apkg,.colpkg,.txt,.csv,.tsv"]').setInputFiles(RIPE_CARD_APKG);
    const settings = page.getByTestId("apkg-variant-settings");
    const core = settings.getByRole("switch", { name: "CoRe" });
    await expect(core).toBeChecked({ timeout: 30_000 });
    if (coreOn) await settings.getByRole("button", { name: "Alle fälligen" }).click();
    else {
      await core.click();
      await expect(settings.getByRole("button", { name: "Alle fälligen" })).toBeDisabled();
    }
    await page.getByRole("button", { name: "Import übernehmen" }).click();
    await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible({ timeout: 30_000 });
  };
  const learn = page.getByRole("button", { name: "Jetzt lernen" });

  await importPackage(true);
  await expect(page.getByTestId("import-variant-status")).toContainText("Varianten werden vorbereitet: 0 von 1");
  await expect(learn).toBeDisabled();
  await expect(page.getByRole("button", { name: "Zum Stapel" })).toBeEnabled();
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  const createMenuEntry = page.getByRole("button", { name: /^Import\b/ });
  await expect(createMenuEntry).toBeVisible();
  answer();
  await expect(page.getByTestId("import-variant-status")).toHaveText("1 Variante bereit");
  // The synchronization replaces the deck shortly after; the heading used to take the focus again, which closed the menu.
  await expect(page.locator('[data-navigation-utilities="true"][data-sync-status="saved"]:visible')).toBeVisible();
  await page.waitForTimeout(250);
  await expect(createMenuEntry).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(learn).toBeEnabled();
  expect(asked).toHaveLength(1);

  await importPackage(false);
  await expect(learn).toBeEnabled();
  await expect(page.getByTestId("import-variant-status")).toHaveCount(0);
  expect(asked).toHaveLength(1);
  expect(runtimeErrors).toEqual([]);
});

const AI_VARIANT_DEMO_APKG = fileURLToPath(new URL("../../fixtures/apkg/ai-variant-card-kinds.apkg", import.meta.url));

test("[Vertrag: KI-Varianten je Kartenart, Zähler, Stapellauf und Anzeigen] Der Demo-Stapel erhält Varianten für alle Kartenarten und zeigt Karten ohne Variante", async ({ page }: any) => {
  test.setTimeout(120_000);
  const runtimeErrors = collectBrowserErrors(page);
  await resetToFreshLocalState(page);

  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /^Import\b/ }).click();
  await page.locator('input[type="file"][accept=".apkg,.colpkg,.txt,.csv,.tsv"]').setInputFiles(AI_VARIANT_DEMO_APKG);
  await page.getByRole("button", { name: "Import übernehmen" }).click();
  await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible({ timeout: 30_000 });

  const requests: Array<{ kind: string }> = [];
  await page.route("**/api/ai/card-variant", async (route: any) => {
    const request = route.request().postDataJSON() as { kind: string; source: { front: string; back: string }; choice?: { options: Array<{ id: string; text: string }> } };
    requests.push({ kind: request.kind });
    if (request.source.front.includes("Mona Lisa")) {
      await route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ error: { code: "not_rephrasable", message: "Diese Karte lässt sich nicht sinnvoll umformulieren." } }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        variant: {
          front: `Anders gefragt ${requests.length}: ${request.source.front}`,
          back: request.source.back,
          ...(request.choice ? { options: request.choice.options.map(({ id, text }) => ({ id, text: `${text} (neu)` })) } : {}),
        },
        model: "provider/model:free",
        privacyMode: "zdr",
        usage: null,
      }),
    });
  });

  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByRole("button", { name: "Stapeloptionen für CoRe KI-Varianten", exact: true }).click();
  await page.locator('[data-testid^="deck-options-menu-"]').getByRole("button", { name: "Einstellungen" }).click();
  const dialog = deckSettingsDialog(page);
  await expect(dialog.getByRole("switch", { name: "CoRe" })).toBeChecked();

  await expect(dialog.getByTestId("deck-settings-variant-count")).toContainText("18 Karten");
  await dialog.getByRole("button", { name: "Alle vorbereiten" }).click();
  const bar = page.getByTestId("variant-generation-bar");
  await expect(bar.getByRole("status")).toHaveText("17 Varianten erstellt", { timeout: 60_000 });
  await expect(bar).toContainText("1 bleibt beim Original");
  expect(new Set(requests.map((request) => request.kind))).toEqual(new Set(["basic", "type-in", "cloze", "choice"]));
  // The card reported as not rephrasable is refused and no longer waits for a variant.
  await expect(dialog.getByTestId("deck-settings-variant-count")).toHaveText("Keine");
  await expect(dialog.getByRole("button", { name: /vorbereiten/ })).toHaveCount(0);

  await dialog.getByRole("button", { name: "Stapeleinstellungen schließen" }).click();
  await bar.getByRole("button", { name: "1 prüfen" }).click();
  await expect(page).toHaveURL(/[?&]q=did%3A[^&]+is%3Aunrephrasable/);
  await expect(page.locator("[data-card-row]")).toHaveCount(1);
  await expect(page.locator("[data-card-row]").first()).toContainText("Mona Lisa");
  // The mocked 422 of the card reported as not rephrasable is the browser's only resource error.
  expect(runtimeErrors.filter((message) => !message.includes("422"))).toEqual([]);
});
