import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { fileURLToPath } from "node:url";
import type { Deck } from "#core/coreTypes.ts";
import { readActiveAccountState, resetToFreshLocalState } from "./support/appState.ts";
import { e2eAuthStatePath, loadE2EEnvironment } from "./support/e2eEnvironment.ts";
import { openSettingsArea, settingsDialog } from "./support/settingsDialog.ts";
import { openNavigationMenuItem } from "./support/navigationMenu.ts";

const REIMPORT_FIXTURE = fileURLToPath(new URL("../../fixtures/apkg/matrix/standard-legacy2.apkg", import.meta.url));

test.setTimeout(120_000);

/** Cloud rows return `timestamptz` as `+00:00`; the study state is compared by instant. */
function comparableStudy(study: any) {
  const instant = (value: string | null) => value === null ? null : Date.parse(value);
  return { ...study, dueAt: instant(study.dueAt), lastReviewedAt: instant(study.lastReviewedAt) };
}

function fieldHtml(card: any, fieldName: string): string | undefined {
  return card?.note?.content.fields.find((field: { name: string }) => field.name === fieldName)?.html;
}

async function waitForCloudCard(cardId: string, predicate: (card: { content: any; variants: any[]; reps: number }) => boolean) {
  const environment = loadE2EEnvironment();
  const client = createClient(environment.supabaseUrl, environment.publishableKey, {
    global: { headers: CORE_API_HEADERS },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.signInWithPassword({ email: environment.email, password: environment.password });
  if (error || !data.user) throw error ?? new Error("Der E2E-Lebenszyklusaccount fehlt.");

  try {
    await expect.poll(async () => {
      const { data: card, error: cardError } = await client.from("cards").select("note_id, reps").eq("user_id", data.user.id).eq("id", cardId).is("deleted_at", null).maybeSingle();
      if (cardError) throw cardError;
      if (!card) return false;
      const [{ data: note, error: noteError }, { data: variants, error: variantError }] = await Promise.all([
        client.from("notes").select("content").eq("user_id", data.user.id).eq("id", card.note_id).is("deleted_at", null).maybeSingle(),
        client.from("card_variants").select("front, back, meta").eq("user_id", data.user.id).eq("card_id", cardId).is("deleted_at", null),
      ]);
      if (noteError || variantError) throw noteError ?? variantError;
      return Boolean(note && predicate({ content: note.content, variants: variants ?? [], reps: card.reps }));
    }, { timeout: 30_000 }).toBe(true);
  } finally {
    await client.auth.signOut({ scope: "local" }).catch(() => undefined);
    client.auth.dispose?.();
  }
}

function mainMenu(page: Page) {
  return page.getByRole("navigation", { name: /Hauptmen/ });
}

async function openManualCreation(page: Page, deckName: string, cardType: string) {
  await resetToFreshLocalState(page);
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /Karten selbst erstellen/ }).click();
  await page.getByRole("button", { name: "Neuen Stapel erstellen" }).click();
  await page.getByRole("textbox", { name: "Neuer Kartenstapel" }).fill(deckName);
  if (cardType === "basic-reversed") {
    await page.getByRole("button", { name: "Beide Richtungen", exact: true }).click();
    await expect(page.getByRole("button", { name: "Beide Richtungen", exact: true })).toHaveAttribute("aria-pressed", "true");
  } else if (cardType === "multiple-choice") {
    await page.getByRole("button", { name: "Multiple Choice", exact: true }).click();
    await expect(page.getByRole("button", { name: "Multiple Choice", exact: true })).toHaveAttribute("aria-pressed", "true");
  } else if (cardType !== "basic" && cardType !== "cloze") {
    throw new Error(`Unbekanntes Antwortformat im Test: ${cardType}`);
  }
}

async function finishManualCreation(page: Page, deckName: string, expectedCardCount = 1, beforeFinish?: () => Promise<void>): Promise<Deck> {
  await page.getByRole("button", { name: "Karte speichern" }).click();
  await expect(page.getByTestId("manual-save-progress")).toHaveAttribute("aria-valuenow", "100");
  await beforeFinish?.();
  await page.getByRole("button", { name: "Fertig" }).click();
  await expect(page.getByRole("heading", { name: "Deine Karten sind bereit" })).toBeVisible({ timeout: 30_000 });
  const state = await readActiveAccountState(page);
  const deck = state.decks.find((candidate: { name: string }) => candidate.name === deckName);
  expect(deck).toBeTruthy();
  expect(deck.cards).toHaveLength(expectedCardCount);
  return deck;
}

async function openCreatedCardEditor(page: Page, deck: Deck) {
  await page.getByRole("button", { name: "Karten prüfen" }).click();
  await expect(page).toHaveURL(new RegExp(`deck=${deck.id}&content=1&tab=cards`));
  await page.getByTestId(`deck-card-${deck.cards[0].id}`).click();
  await openEditorTab(page, "Inhalt");
}

async function openEditorTab(page: Page, name: "Allgemein" | "Inhalt" | "Varianten" | "Lernen") {
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name, exact: true }).click();
  await expect(page.getByTestId("card-detail-dialog").getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
}

async function finishApkgImport(page: Page) {
  await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible({ timeout: 30_000 });
}

test("[Vertrag: typgerechter Basic-Lebenszyklus] @beta-core Basic erstellen, bearbeiten, speichern und reviewen", async ({ page }) => {
  const deckName = "Lebenszyklus Basic";
  await openManualCreation(page, deckName, "basic");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Basic Frage alt");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Basic Antwort alt");
  const deck = await finishManualCreation(page, deckName);
  await openCreatedCardEditor(page, deck);
  const frontEditor = page.getByRole("textbox", { name: "Feld Vorderseite", exact: true });
  const backEditor = page.getByRole("textbox", { name: "Feld Rückseite", exact: true });
  await frontEditor.fill("Basic Frage neu");
  await expect(frontEditor).toContainText("Basic Frage neu");
  await backEditor.fill("Basic Antwort neu");
  await expect(backEditor).toContainText("Basic Antwort neu");
  await expect(frontEditor).toContainText("Basic Frage neu");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Karte gespeichert." }).last()).toBeVisible();

  await expect.poll(async () => {
    const state = await readActiveAccountState(page);
    return fieldHtml(state.decks.find((candidate: { id: string }) => candidate.id === deck.id)?.cards[0], "Vorderseite");
  }).toBe("<p>Basic Frage neu</p>");
  const savedState = await readActiveAccountState(page);
  const savedCard = savedState.decks.find((candidate: { id: string }) => candidate.id === deck.id).cards[0];
  expect(fieldHtml(savedCard, "Rückseite")).toBe("<p>Basic Antwort neu</p>");
  expect(savedCard.note.contentRevision).toBe(2);
  expect(comparableStudy(savedCard.study)).toEqual(comparableStudy(deck.cards[0].study));
  expect("immutableOriginal" in savedCard.note).toBe(false);
  expect("versionLog" in savedCard.note).toBe(false);
  const sourceUrl = page.url();
  await page.getByTestId("card-detail-dialog").getByRole("button", { name: "Duplizieren", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Kopie unter der Karte eingefügt." })).toBeVisible();
  await expect(page).toHaveURL(sourceUrl);
  const copiedState = await readActiveAccountState(page);
  const copiedDeck = copiedState.decks.find((candidate: { id: string }) => candidate.id === deck.id);
  expect(copiedDeck.cards).toHaveLength(2);
  const copiedCard = copiedDeck.cards.find((candidate: { id: string }) => candidate.id !== savedCard.id);
  expect(copiedCard).toBeTruthy();
  expect(copiedCard.noteId).not.toBe(savedCard.noteId);
  expect(copiedCard.promptKey).toBe(savedCard.promptKey);
  expect(fieldHtml(copiedCard, "Vorderseite")).toContain("Basic Frage neu");
  expect(fieldHtml(copiedCard, "Vorderseite")!.match(/\(Kopie\)/g)).toHaveLength(1);
  expect(fieldHtml(copiedCard, "Rückseite")).toBe(fieldHtml(savedCard, "Rückseite"));
  await expect(page.getByTestId(`deck-card-${copiedCard.id}`)).toBeAttached();
  await waitForCloudCard(copiedCard.id, (card) => JSON.stringify(card.content).includes("(Kopie)"));
  await page.reload();
  await expect(page.getByRole("heading", { name: deckName, exact: true })).toBeVisible();
  await expect(page.getByTestId(`deck-card-${copiedCard.id}`)).toBeAttached();
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite", exact: true })).toContainText("Basic Frage neu");
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();

  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByTestId(`learn-deck-row-${deck.id}`).getByRole("button", { name: /lernen$/ }).click();
  await expect(page.frameLocator('iframe[title="Frage"]').getByText("Basic Frage neu", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  await expect(page.frameLocator('iframe[title="Antwort"]').getByText("Basic Antwort neu", { exact: true })).toBeVisible();
  await expect(page.getByTestId("review-answer-tools")).toHaveCount(0);
  const ratingButtons = page.getByRole("button", { name: /Bewertung (Nochmal|Schwer|Gut|Leicht)/ });
  await expect(ratingButtons).toHaveCount(4);
  await expect(ratingButtons.nth(0).locator(".core-control-label")).toHaveText("Nochmal");
  await expect(ratingButtons.nth(0)).toHaveAttribute("data-core-tooltip", "Taste 1");
  await expect(ratingButtons.nth(0)).toContainText("1 min");
  await ratingButtons.nth(0).hover();
  await expect(page.getByRole("tooltip")).toHaveText("Taste 1");
  await page.keyboard.press("3");
});

test("[Vertrag: Bearbeiten und Lernen in zwei Tabs] @beta-core Speichern behält die Bewertung des anderen Tabs, auch auf einem weiteren Gerät", async ({ page, browser }) => {
  await openManualCreation(page, "Zwei Tabs", "basic");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Frage alt");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Antwort");
  const deck = await finishManualCreation(page, "Zwei Tabs");
  const cardId = deck.cards[0].id;
  await openCreatedCardEditor(page, deck);
  await page.getByRole("textbox", { name: "Feld Vorderseite", exact: true }).fill("Frage neu");
  const storedCard = async (tab: Page) => (await readActiveAccountState(tab)).decks.find((candidate: { id: string }) => candidate.id === deck.id)?.cards.find((card: { id: string }) => card.id === cardId);

  const learning = await page.context().newPage();
  await learning.goto(`/lernen?deck=${encodeURIComponent(deck.id)}`);
  await learning.getByTestId(`learn-deck-row-${deck.id}`).getByRole("button", { name: /lernen$/ }).click();
  await learning.getByRole("button", { name: "Antwort anzeigen" }).click();
  await learning.getByRole("button", { name: /Bewertung Leicht/ }).click();
  await expect.poll(async () => (await storedCard(learning))?.study.reps).toBe(1);
  const answered = comparableStudy((await storedCard(learning)).study);
  await waitForCloudCard(cardId, (card) => card.reps === 1);
  await learning.close();

  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect.poll(async () => fieldHtml(await storedCard(page), "Vorderseite")).toBe("<p>Frage neu</p>");
  expect(comparableStudy((await storedCard(page)).study)).toEqual(answered);
  await waitForCloudCard(cardId, (card) => JSON.stringify(card.content).includes("Frage neu"));

  const otherDevice = await browser.newContext({ storageState: e2eAuthStatePath });
  try {
    const device = await otherDevice.newPage();
    await device.goto(new URL(page.url()).toString());
    await expect(device.getByTestId(`deck-card-${cardId}`)).toBeAttached({ timeout: 20_000 });
    await expect.poll(async () => fieldHtml(await storedCard(device), "Vorderseite"), { timeout: 20_000 }).toBe("<p>Frage neu</p>");
    const { reps, state, dueAt } = comparableStudy((await storedCard(device)).study);
    expect({ reps, state, dueAt }).toEqual({ reps: answered.reps, state: answered.state, dueAt: answered.dueAt });
  } finally {
    await otherDevice.close();
  }
});

test("[Vertrag: modale Kartenvorschau] @beta-core Erstellung und Editor zeigen den ungespeicherten Entwurf zugänglich und responsiv", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const deckName = "Vorschau-Dialog";
  await openManualCreation(page, deckName, "basic");
  const optionGroups = page.getByTestId("manual-card-options").locator(":scope > div");
  const desktopFirstGroup = await optionGroups.nth(0).boundingBox();
  const desktopSecondGroup = await optionGroups.nth(1).boundingBox();
  expect(desktopFirstGroup).not.toBeNull();
  expect(desktopSecondGroup).not.toBeNull();
  expect(Math.abs((desktopFirstGroup?.y ?? 0) - (desktopSecondGroup?.y ?? 0))).toBeLessThan(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText("Weitere Optionen").click();
  const mobileFirstGroup = await optionGroups.nth(0).boundingBox();
  const mobileSecondGroup = await optionGroups.nth(1).boundingBox();
  expect(mobileFirstGroup).not.toBeNull();
  expect(mobileSecondGroup).not.toBeNull();
  expect((mobileSecondGroup?.y ?? 0)).toBeGreaterThan((mobileFirstGroup?.y ?? 0) + (mobileFirstGroup?.height ?? 0) - 1);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Ungespeicherte Erstellungsfrage");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Ungespeicherte Erstellungsantwort");
  await page.getByRole("textbox", { name: "Vorderseite" }).evaluate((editor) => {
    const text = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT).nextNode();
    if (!text) throw new Error("Vorderseitentext fehlt.");
    const range = document.createRange();
    range.setStart(text, "Ungespeicherte ".length);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    editor.dispatchEvent(new Event("keyup", { bubbles: true }));
  });
  const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const imageInputs = page.locator('input[type="file"][accept="image/*"]');
  await imageInputs.nth(0).setInputFiles({ name: "vorderseite.png", mimeType: "image/png", buffer: pixel });
  await page.getByRole("textbox", { name: "Rückseite" }).evaluate((editor, base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "rueckseite.png", { type: "image/png" }));
    editor.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: transfer }));
  }, pixel.toString("base64"));
  await expect(page.getByRole("textbox", { name: "Vorderseite" }).locator('img[alt="vorderseite.png"]')).toHaveAttribute("src", /^blob:/);
  await expect(page.getByRole("textbox", { name: "Rückseite" }).locator('img[alt="rueckseite.png"]')).toHaveAttribute("src", /^blob:/);
  await page.getByTestId("note-blocks").getByRole("button", { name: "Zusatz", exact: true }).click();
  await expect(page.getByRole("button", { name: /Zusatz( \d+)? nach (oben|unten)/ })).toHaveCount(0);
  const role = page.getByRole("combobox", { name: "Rolle von Zusatz" });
  await expect(role).toContainText("Zusatz");
  await role.click();
  await expect(page.getByRole("option")).toHaveText(["Zusatzfrage", "Hinweis", "Zusatz", "Quelle"]);
  await page.keyboard.press("Escape");
  await page.getByTestId("note-blocks").getByRole("button", { name: "Zusatz", exact: true }).click();
  await expect(page.getByRole("button", { name: "Zusatz nach oben", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Zusatz 2 nach unten", exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Inhalt von Zusatz 2", exact: true }).fill("Zweites Zusatzfeld");
  await page.getByRole("button", { name: "Zusatz 2 nach oben", exact: true }).click();
  await expect(page.locator("[data-additional-field-name]").nth(0)).toHaveValue("Zusatz 2");
  await expect(page.locator("[data-additional-field-name]").nth(1)).toHaveValue("Zusatz");
  await expect(page.getByRole("textbox", { name: "Inhalt von Zusatz 2", exact: true })).toContainText("Zweites Zusatzfeld");
  await page.getByRole("button", { name: "Zusatz 2 nach unten", exact: true }).click();
  await expect(page.locator("[data-additional-field-name]").nth(0)).toHaveValue("Zusatz");
  await expect(page.locator("[data-additional-field-name]").nth(1)).toHaveValue("Zusatz 2");
  await page.getByRole("button", { name: "Zusatz 2 entfernen", exact: true }).click();
  await expect(page.getByRole("button", { name: /Zusatz( \d+)? nach (oben|unten)/ })).toHaveCount(0);
  const additionalEditor = page.getByRole("textbox", { name: "Inhalt von Zusatz", exact: true });
  await additionalEditor.evaluate((editor, base64) => {
    const bytes = Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "zusatz.png", { type: "image/png" }));
    editor.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, pixel.toString("base64"));
  await expect(additionalEditor.locator('img[alt="zusatz.png"]')).toHaveAttribute("src", /^blob:/);
  await expect(page.getByText("Live-Vorschau", { exact: true })).toHaveCount(0);

  const creationPreviewButton = page.getByRole("button", { name: "Vorschau", exact: true });
  await creationPreviewButton.click();
  const dialog = page.getByRole("dialog", { name: "Kartenvorschau" });
  await expect(dialog).toBeVisible();
  await expect(page.getByRole("button", { name: "Kartenvorschau schließen" })).toBeFocused();
  await expect(dialog.getByRole("button", { name: "Vorderseite" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "Antwort anzeigen" })).toHaveCount(0);
  const creationQuestion = dialog.frameLocator('iframe[title="Frage"]');
  await expect(creationQuestion.locator("body")).toContainText("Ungespeicherte Erstellungsfrage");
  await expect(creationQuestion.locator("body")).not.toContainText("Ungespeicherte Erstellungsantwort");
  const creationFrontImage = creationQuestion.locator('img[alt="vorderseite.png"]');
  await expect(creationFrontImage).toHaveAttribute("src", /^blob:/);
  expect(await creationFrontImage.evaluate((image) => ({
    before: image.previousSibling?.textContent,
    after: image.nextSibling?.textContent,
  }))).toEqual({ before: "Ungespeicherte ", after: "Erstellungsfrage" });

  await dialog.getByRole("button", { name: "Rückseite" }).click();
  const creationRevealed = dialog.frameLocator('iframe[title="Aufgedeckte Karte"]');
  await expect(creationRevealed.locator(".core-card-answer-separator")).toHaveCount(1);
  await expect(creationRevealed.locator("body")).toContainText("Ungespeicherte Erstellungsfrage");
  await expect(creationRevealed.locator("body")).toContainText("Ungespeicherte Erstellungsantwort");
  await expect(creationRevealed.locator('img[alt="rueckseite.png"]')).toHaveAttribute("src", /^blob:/);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(creationPreviewButton).toBeFocused();

  await creationPreviewButton.click();
  await expect(dialog.getByRole("button", { name: "Vorderseite" })).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("card-preview-backdrop").click({ position: { x: 4, y: 4 } });
  await expect(dialog).toHaveCount(0);

  const learningDirection = page.getByRole("group", { name: "Lernrichtung" });
  await learningDirection.getByRole("button", { name: "Beide Richtungen" }).click();
  await creationPreviewButton.click();
  const previewPosition = dialog.getByTestId("card-preview-position");
  await expect(previewPosition).toContainText("Karte 1 von 2");
  await expect(previewPosition).toContainText("Vorwärts");
  await dialog.getByRole("button", { name: "Rückseite" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(previewPosition).toContainText("Karte 2 von 2");
  await expect(previewPosition).toContainText("Rückwärts");
  await expect(dialog.getByRole("button", { name: "Vorderseite" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.frameLocator('iframe[title="Frage"]').locator("body")).toContainText("Ungespeicherte Erstellungsantwort");
  await expect(dialog.getByRole("button", { name: "Nächste Karte" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Vorige Karte" }).click();
  await expect(previewPosition).toContainText("Karte 1 von 2");
  await expect(dialog.getByRole("button", { name: "Vorige Karte" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await learningDirection.getByRole("button", { name: "Standard" }).click();

  await page.getByRole("switch", { name: "Vorderseite nach dem Speichern behalten" }).check();
  const deck = await finishManualCreation(page, deckName, 1, async () => {
    await expect(page.getByRole("textbox", { name: "Vorderseite" }).locator('img[alt="vorderseite.png"]')).toHaveAttribute("src", /^blob:/);
  });
  await openCreatedCardEditor(page, deck);
  await expect(page.getByText("Sichere Karten-Vorschau", { exact: true })).toHaveCount(0);
  await page.getByRole("textbox", { name: "Feld Vorderseite", exact: true }).fill("Ungespeicherte Editorfrage");
  await page.getByRole("textbox", { name: "Feld Rückseite", exact: true }).fill("Ungespeicherte Editorantwort");

  const livePreview = page.getByTestId("card-live-preview");
  await expect(page.getByTestId("card-detail-dialog").getByRole("button", { name: "Vorschau", exact: true })).toHaveCount(0);
  const editorFrontBody = livePreview.frameLocator('iframe[title="Frage"]').locator("body");
  await expect(editorFrontBody).toContainText("Ungespeicherte Editorfrage");
  await expect(editorFrontBody).not.toContainText("Ungespeicherte Editorantwort");
  expect((await editorFrontBody.innerText()).match(/Ungespeicherte Editorfrage/g)).toHaveLength(1);
  await livePreview.getByRole("button", { name: "Rückseite" }).click();
  const editorRevealedBody = livePreview.frameLocator('iframe[title="Aufgedeckte Karte"]').locator("body");
  await expect(editorRevealedBody).toContainText("Ungespeicherte Editorantwort");
  await expect(livePreview.locator('iframe[title="Frage"]')).toHaveCount(0);
  expect((await editorRevealedBody.innerText()).match(/Ungespeicherte Editorfrage/g)).toHaveLength(1);
  expect((await editorRevealedBody.innerText()).match(/Ungespeicherte Editorantwort/g)).toHaveLength(1);

  const editorDialog = page.getByTestId("card-detail-dialog");
  const wideBox = await editorDialog.boundingBox();
  expect(wideBox).not.toBeNull();
  expect(Math.abs(wideBox!.width - 1200)).toBeLessThanOrEqual(1);
  expect(Math.abs(wideBox!.x - 40)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite", exact: true })).toContainText("Ungespeicherte Editorfrage");
  await page.getByRole("textbox", { name: "Feld Vorderseite", exact: true }).press("Control+Enter");
  await expect(page.getByText("Karte gespeichert.", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite", exact: true })).toContainText("Ungespeicherte Editorfrage");
  const mobileBox = await editorDialog.boundingBox();
  expect(mobileBox).not.toBeNull();
  expect(mobileBox!.x).toBeLessThanOrEqual(1);
  expect(mobileBox!.y).toBeLessThanOrEqual(1);
  expect(Math.abs(mobileBox!.width - 390)).toBeLessThanOrEqual(1);
  expect(Math.abs(mobileBox!.height - 844)).toBeLessThanOrEqual(1);
  await editorDialog.getByRole("group", { name: "Ansicht" }).getByRole("button", { name: "Vorschau" }).click();
  await expect(livePreview).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite", exact: true })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  expect(consoleErrors.filter((message) => !/status of (?:400|409)/.test(message))).toEqual([]);
});

test("[Vertrag: KI-Basic-Variante] @golden-e2e @beta-core @hosted-core abgefangene Modellantwort wird sofort und reloadfest gespeichert", async ({ page }) => {
  const deckName = "KI-Variante Basic";
  await openManualCreation(page, deckName, "basic");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Welche Aufgabe hat ATP?");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("ATP überträgt chemische Energie.");
  const deck = await finishManualCreation(page, deckName);
  await openCreatedCardEditor(page, deck);

  let releaseProvider!: () => void;
  const providerGate = new Promise<void>((resolve) => { releaseProvider = resolve; });
  await page.route("**/api/ai/card-variant", async (route) => {
    // The app prepares variants for the next cards of the other decks as well.
    if (route.request().postDataJSON().source.front !== "Welche Aufgabe hat ATP?") return route.fallback();
    expect(route.request().postDataJSON()).toEqual({
      kind: "basic",
      source: { front: "Welche Aufgabe hat ATP?", back: "ATP überträgt chemische Energie." },
    });
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    await providerGate;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        variant: { front: "Wofür nutzt die Zelle ATP?", back: "ATP überträgt chemische Energie." },
        model: "provider/model:free",
        privacyMode: "zdr",
        usage: { promptTokens: 100, completionTokens: 30, totalTokens: 130 },
      }),
    });
  });

  await openEditorTab(page, "Varianten");
  await expect(page.getByTestId("card-variant-tools")).toBeVisible();
  const generateButton = page.getByRole("button", { name: "Variante generieren" });
  await generateButton.click();
  await expect(generateButton).toBeDisabled();
  await expect(generateButton).toHaveAttribute("aria-busy", "true");
  releaseProvider();
  await expect(page.getByRole("status").filter({ hasText: "Variante erstellt." }).last()).toBeVisible();

  await expect.poll(async () => {
    const state = await readActiveAccountState(page);
    const card = state.decks.find((candidate: { id: string }) => candidate.id === deck.id)?.cards[0];
    return card?.variants.find((variant: { meta?: { generationSource?: string } }) => variant.meta?.generationSource === "ai_generated")?.front;
  }).toBe("Wofür nutzt die Zelle ATP?");
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  // The editor's message outlives the dialog and lies over the navigation until it is dismissed.
  await page.getByRole("button", { name: "Meldung schließen" }).click();
  await openNavigationMenuItem(page, "Einstellungen");
  await openSettingsArea(settingsDialog(page), "daten");
  await page.getByRole("button", { name: "Jetzt synchronisieren" }).click();
  await waitForCloudCard(deck.cards[0].id, (card) => card.variants.some((variant: { meta?: { generationSource?: string } }) => variant.meta?.generationSource === "ai_generated"));

  await page.reload();
  const reloadedState = await readActiveAccountState(page);
  const reloadedCard = reloadedState.decks.find((candidate: { id: string }) => candidate.id === deck.id)?.cards[0];
  const generated = reloadedCard?.variants.find((variant: { meta?: { generationSource?: string } }) => variant.meta?.generationSource === "ai_generated");
  expect(generated).toMatchObject({ variantLevel: 2, isActive: true });
  expect("reviewState" in generated).toBe(false);
  expect("study" in generated).toBe(false);
  expect("dueAt" in generated).toBe(false);
});

test("[Vertrag: typgerechter Reverse-Lebenszyklus] @beta-core Reverse erzeugt zwei unabhängige reviewbare Karten", async ({ page }) => {
  const deckName = "Lebenszyklus Reverse";
  await openManualCreation(page, deckName, "basic-reversed");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Reverse vorne alt");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Reverse hinten alt");
  const deck = await finishManualCreation(page, deckName, 2);
  const forward = deck.cards.find((card) => card.promptKey === "forward");
  const reverse = deck.cards.find((card) => card.promptKey === "reverse");
  expect(forward).toBeTruthy();
  expect(reverse).toBeTruthy();
  expect(forward!.id).not.toBe(reverse!.id);
  expect(forward!.noteId).toBe(reverse!.noteId);
  expect([forward!.status, reverse!.status]).toEqual(["active", "active"]);
  expect(fieldHtml(forward, "Vorderseite")).toContain("Reverse vorne alt");
  expect(fieldHtml(forward, "Rückseite")).toContain("Reverse hinten alt");
  expect(forward!.variants).toHaveLength(0);
  expect(reverse!.variants).toHaveLength(0);

  await openCreatedCardEditor(page, deck);
  await expect(page.getByTestId("card-live-preview").getByRole("combobox", { name: "Karte in der Vorschau" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite", exact: true })).toContainText("Reverse vorne alt");
  await page.getByRole("textbox", { name: "Feld Vorderseite", exact: true }).fill("Reverse vorne neu");
  await page.getByRole("textbox", { name: "Feld Rückseite", exact: true }).fill("Reverse hinten neu");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Karte gespeichert." }).last()).toBeVisible();

  const savedState = await readActiveAccountState(page);
  const savedDeck = savedState.decks.find((candidate: { id: string }) => candidate.id === deck.id);
  expect(savedDeck.cards).toHaveLength(2);
  for (const card of [forward!, reverse!]) {
    const saved = savedDeck.cards.find((candidate: { id: string }) => candidate.id === card.id);
    expect(saved).toMatchObject({ id: card.id, noteId: card.noteId, promptKey: card.promptKey, studyRevision: card.studyRevision });
    expect(comparableStudy(saved.study)).toEqual(comparableStudy(card.study));
    expect(fieldHtml(saved, "Vorderseite")).toBe("<p>Reverse vorne neu</p>");
    expect(fieldHtml(saved, "Rückseite")).toBe("<p>Reverse hinten neu</p>");
  }
});

test("[Vertrag: Geschwister begraben] @beta-core eine Antwort stellt die Geschwisterkarte bis zum nächsten Lerntag zurück", async ({ page }) => {
  const deckName = "Begraben Reverse";
  await openManualCreation(page, deckName, "basic-reversed");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Hauptstadt von Island");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Reykjavík");
  const deck = await finishManualCreation(page, deckName, 2);

  await page.goto(`/lernen?settingsDeck=${encodeURIComponent(deck.id)}&settings=tagesrunde`);
  const buryNew = page.getByRole("switch", { name: "Neue Karten auf morgen verschieben" });
  await expect(buryNew).not.toBeChecked();
  await expect(page.getByRole("switch", { name: "Wiederholungen auf morgen verschieben" })).not.toBeChecked();
  await buryNew.check();
  await page.getByTestId("settings-save-bar").getByRole("button", { name: "Speichern" }).click();
  await expect.poll(async () => (await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id)?.deckSettings.buryNewSiblings).toBe(true);

  const startLearning = async () => {
    await page.goto(`/lernen?deck=${encodeURIComponent(deck.id)}`);
    await page.getByTestId(`learn-deck-row-${deck.id}`).getByRole("button", { name: /lernen/ }).click();
  };
  await startLearning();
  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  await page.getByRole("button", { name: /Bewertung Leicht/ }).click();
  await expect(page.getByRole("heading", { name: "Sitzung abgeschlossen" })).toBeVisible();

  const answered = (await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id);
  const buried = answered.cards.find((card: { study: { reps: number } }) => card.study.reps === 0);
  const original = deck.cards.find((card) => card.id === buried.id)!;
  expect(answered.reviewEvents).toHaveLength(1);
  expect(comparableStudy(buried.study)).toEqual(comparableStudy(original.study));

  // Without cards for today the row offers no study button; the deck menu still starts learning.
  await page.goto(`/lernen?deck=${encodeURIComponent(deck.id)}`);
  await expect(page.getByTestId(`learn-deck-row-${deck.id}`).getByRole("button", { name: /lernen$/ })).toHaveCount(0);
  await page.getByTestId(`deck-options-${deck.id}`).click();
  await page.getByTestId(`deck-options-menu-${deck.id}`).getByRole("button", { name: "Lernen", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Keine fälligen Karten" })).toBeVisible();
});

test("[Vertrag: Massenaktion mit Rückgängig] @beta-core ausgewählte Karten werden gemeinsam ausgesetzt und wieder reaktiviert", async ({ page }) => {
  const deckName = "Massenaktion";
  await openManualCreation(page, deckName, "basic-reversed");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Hauptstadt von Norwegen");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Oslo");
  const deck = await finishManualCreation(page, deckName, 2);

  await page.goto(`/kartenstapel?deck=${encodeURIComponent(deck.id)}&content=1&tab=cards`);
  const rows = page.locator("[data-card-row]");
  await expect(rows).toHaveCount(2);
  await page.getByTestId("card-selection-start").click();
  await page.getByTestId(`select-card-${deck.cards[0].id}`).click();
  await page.getByTestId("card-selection-close").press("Enter");
  await expect(page.getByTestId("card-selection-bar")).toHaveCount(0);
  await expect(page.getByTestId("card-selection-start"), "der Fokus bleibt im Kopf").toBeFocused();
  await expect(page.getByTestId(`select-card-${deck.cards[0].id}`)).toHaveCount(0);
  await page.getByTestId("card-selection-start").click();
  for (const card of deck.cards) await page.getByTestId(`select-card-${card.id}`).click();
  await expect(page.getByTestId("card-selection-bar")).toContainText("2 Karten ausgewählt");
  await page.getByTestId("card-selection-actions").click();
  await page.getByRole("button", { name: "Aussetzen" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Aussetzen" }).click();
  await expect(page.getByText("2 Karten ausgesetzt")).toBeVisible();
  await expect(page.locator('[data-card-row][data-suspended="true"]')).toHaveCount(2);
  await expect.poll(async () => (await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id)?.cards.filter((card: { status: string }) => card.status === "suspended").length).toBe(2);

  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.getByText("Rückgängig gemacht: 2 Karten")).toBeVisible();
  await expect(page.locator('[data-card-row][data-suspended="true"]')).toHaveCount(0);
  await page.reload();
  await expect(rows).toHaveCount(2);
  await expect(page.locator('[data-card-row][data-suspended="true"]')).toHaveCount(0);
});

test("[Vertrag: Suchen und Ersetzen mit Vorschau und Rückgängig] @beta-core ersetzt Text in den ausgewählten Inhalten", async ({ page }) => {
  const deckName = "Ersetzen";
  await openManualCreation(page, deckName, "basic-reversed");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Hauptstadt von Norwegen");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Oslo");
  const deck = await finishManualCreation(page, deckName, 2);
  const frontOf = async () => (await readActiveAccountState(page)).notes.find((note: { id: string }) => note.id === deck.cards[0].noteId)?.content.fields[0].html;

  await page.goto(`/kartenstapel?deck=${encodeURIComponent(deck.id)}&content=1&tab=cards`);
  const rows = page.locator("[data-card-row]");
  await expect(rows).toHaveCount(2);
  await page.getByTestId("card-selection-start").click();
  await page.getByTestId(`select-card-${deck.cards[0].id}`).click();
  await page.getByTestId("card-selection-actions").click();
  await page.getByRole("button", { name: "Suchen und Ersetzen" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Suchen" }).fill("norwegen");
  await dialog.getByRole("textbox", { name: "Ersetzen durch" }).fill("Schweden");
  await expect(dialog.getByTestId("text-replace-preview")).toContainText("1 Karte ändert sich");
  await expect(dialog.getByTestId("text-replace-preview")).toContainText("Hauptstadt von Schweden");
  await dialog.getByRole("button", { name: "Ersetzen", exact: true }).click();
  await expect(page.getByText("Text in 1 Karte ersetzt")).toBeVisible();
  await expect(rows.filter({ hasText: "Hauptstadt von Schweden" })).toHaveCount(2);
  await expect.poll(frontOf).toBe("<p>Hauptstadt von Schweden</p>");

  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.getByText("Rückgängig gemacht: 1 Karte")).toBeVisible();
  await expect.poll(frontOf).toBe("<p>Hauptstadt von Norwegen</p>");
});

test("[Vertrag: Treffer lernen zieht nicht fällige Karten vor, Nur üben schreibt nichts] @beta-core Treffer und ganze Stapel werden ohne Fälligkeit gelernt oder nur geübt", async ({ page }) => {
  const deckName = "Treffer lernen";
  await openManualCreation(page, deckName, "basic");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Hauptstadt von Island");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Reykjavík");
  const deck = await finishManualCreation(page, deckName, 1);
  const reviewKinds = async () => ((await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id)?.reviewEvents ?? [])
    .map((event: { flags?: { kind?: string } }) => event.flags?.kind ?? "normal");
  const openHits = async (mode: "Vorziehen" | "Nur üben") => {
    await page.goto(`/kartenstapel?deck=${encodeURIComponent(deck.id)}&content=1&tab=cards`);
    await page.getByRole("textbox", { name: "Karten durchsuchen" }).fill("Island");
    await page.getByRole("button", { name: "Treffer lernen" }).click();
    const dialog = page.getByRole("dialog", { name: "Treffer lernen" });
    await expect(dialog.getByTestId("hit-study-dialog")).toContainText("1 Karte");
    await dialog.getByRole("button", { name: mode, exact: true }).click();
    await dialog.getByRole("button", { name: "Lernen", exact: true }).click();
  };
  const studyHits = async () => {
    await openHits("Vorziehen");
    await page.getByRole("button", { name: "Antwort anzeigen" }).click();
    await page.getByRole("button", { name: /Bewertung Leicht/ }).click();
    await expect(page.getByRole("heading", { name: "Sitzung abgeschlossen" })).toBeVisible();
  };

  await studyHits();
  await expect.poll(reviewKinds).toEqual(["hit_review"]);
  // `Leicht` planned the card days ahead; the hits still study it now.
  await studyHits();
  await expect.poll(reviewKinds).toEqual(["hit_review", "hit_review"]);

  const studied = (await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id)!.cards[0].study;
  await openHits("Nur üben");
  const practice = page.getByRole("dialog", { name: "Nur üben" });
  // The closing start dialog returns the focus one frame later; it stays with the practice, so Space reveals instead
  // of reopening the dialog.
  await expect(practice).toBeVisible();
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(practice).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByRole("dialog", { name: "Treffer lernen" })).toHaveCount(0);
  await practice.getByRole("button", { name: "Bewertung Nochmal" }).click();
  await practice.getByRole("button", { name: "Antwort anzeigen" }).click();
  await practice.getByRole("button", { name: "Bewertung Gut" }).click();
  await expect(practice.getByRole("heading", { name: "Übung abgeschlossen" })).toBeVisible();
  await expect(practice).toContainText("1 Karte geübt, 1× Nochmal");
  await practice.getByRole("button", { name: "Fertig" }).click();
  await expect(practice).toHaveCount(0);

  await page.goto("/lernen");
  const deckOptions = page.getByRole("button", { name: `Stapeloptionen für ${deckName}`, exact: true });
  const openDeckPractice = async () => {
    await deckOptions.click();
    await page.getByTestId(`deck-options-menu-${deck.id}`).getByRole("button", { name: "Alle Karten frei üben" }).click();
  };
  const deckPractice = page.getByRole("dialog", { name: "Alle Karten frei üben" });
  await openDeckPractice();
  await deckPractice.getByRole("button", { name: "Abbrechen" }).click();
  await expect(deckOptions).toBeFocused();
  await openDeckPractice();
  await expect(deckPractice.getByTestId("hit-study-dialog")).toContainText(`1 Karte aus „${deckName}“ üben`);
  await expect(deckPractice.getByRole("button", { name: "Vorziehen" })).toHaveCount(0);
  await deckPractice.getByRole("button", { name: "Üben", exact: true }).click();
  await practice.getByRole("button", { name: "Antwort anzeigen" }).click();
  await practice.getByRole("button", { name: "Bewertung Gut" }).click();
  await practice.getByRole("button", { name: "Fertig" }).click();
  await expect(practice).toHaveCount(0);
  await expect(deckOptions).toBeFocused();

  const after = await readActiveAccountState(page);
  expect(comparableStudy(after.decks.find((candidate: { id: string }) => candidate.id === deck.id)!.cards[0].study)).toEqual(comparableStudy(studied));
  expect(await reviewKinds()).toEqual(["hit_review", "hit_review"]);
});

test("[Vertrag: Duplikate als Suchfilter, Überzählige auswählen; Tags verwalten] @beta-core gleiche Vorderseiten stehen beisammen, die überzählige wird getaggt, ihr Tag umbenannt und gelöscht, sie selbst gelöscht", async ({ page }) => {
  // Five dialogs with mass actions and two synchronizations need more than the default under parallel load.
  test.setTimeout(90_000);
  const deckName = "Duplikate";
  await openManualCreation(page, deckName, "basic");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Hauptstadt von Island");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Reykjavík");
  const deck = await finishManualCreation(page, deckName, 2, async () => {
    await page.getByRole("textbox", { name: "Vorderseite" }).fill("hauptstadt von  Island");
    await page.getByRole("textbox", { name: "Rückseite" }).fill("Reykjavik");
    await page.getByRole("button", { name: "Karte speichern" }).click();
    await expect(page.getByTestId("manual-save-progress")).toHaveAttribute("aria-valuenow", "100");
  });
  const [original, surplus] = [...deck.cards].sort((left: { createdAt: string }, right: { createdAt: string }) => left.createdAt.localeCompare(right.createdAt));
  const tagsOf = async () => (await readActiveAccountState(page)).notes
    .filter((note: { id: string }) => note.id === surplus.noteId)
    .map((note: { content: { tags: string[] } }) => note.content.tags.join(","));

  await page.goto(`/kartenstapel?deck=${encodeURIComponent(deck.id)}&content=1&tab=cards`);
  const rows = page.locator("[data-card-row]");
  await expect(rows).toHaveCount(2);
  const advanced = page.getByRole("button", { name: "Erweiterte Suche" });
  const openCategory = async (name: RegExp) => {
    if (await advanced.getAttribute("aria-pressed") !== "true") await advanced.click();
    await page.getByRole("navigation", { name: "Filterkategorien" }).getByRole("button", { name }).click();
  };
  await openCategory(/^Inhalt/);
  await page.getByRole("radio", { name: "Duplikate: nur Karten mit doppelter Vorderseite zeigen" }).click();
  await expect(rows).toHaveCount(2);
  const selectSurplus = async () => {
    await page.getByRole("button", { name: "Überzählige auswählen" }).click();
    await expect(page.getByTestId("card-selection-bar")).toContainText("1 Karte ausgewählt");
  };
  await selectSurplus();
  await expect(page.getByTestId(`select-card-${surplus.id}`), "die ältere bleibt stehen").toBeChecked();
  await expect(page.getByTestId(`select-card-${original.id}`)).not.toBeChecked();
  await page.getByTestId("card-selection-actions").click();
  await page.getByRole("button", { name: "Tags hinzufügen" }).click();
  const tagDialog = page.getByRole("dialog", { name: "Tags hinzufügen" });
  await tagDialog.locator("input").first().fill("Duplikat");
  await tagDialog.locator("input").first().press("Enter");
  await tagDialog.getByRole("button", { name: "Tags hinzufügen" }).click();
  await expect(page.getByText("Tags zu 1 Karte hinzugefügt")).toBeVisible();
  await expect.poll(tagsOf).toEqual(["Duplikat"]);

  const openTagManager = async () => {
    await openCategory(/^Tags/);
    await page.getByRole("button", { name: "Tags verwalten" }).click();
    return page.getByRole("dialog", { name: "Tags verwalten" });
  };
  // Online the directory comes from the cloud, so a fresh tag shows once it is synchronized. Reopening the
  // manager would cancel the directory load in flight, so it opens once and waits for that load.
  await expect(page.locator('[data-navigation-utilities="true"][data-sync-status="saved"]').first()).toBeAttached({ timeout: 20_000 });
  let manager = await openTagManager();
  await expect(manager.locator('li[data-tag="Duplikat"]')).toContainText("1 Inhalt", { timeout: 20_000 });
  await manager.getByText("Duplikat", { exact: true }).click();
  await manager.getByRole("button", { name: "Umbenennen", exact: true }).click();
  await manager.getByRole("textbox", { name: "Neuer Name" }).fill("Geo::Doppelt");
  await manager.getByRole("button", { name: "Umbenennen", exact: true }).click();
  await expect(page.getByText("Tag bei 1 Karte umbenannt")).toBeVisible();
  // The imported catalog brings its own „geo“, under which the renamed tag files itself.
  await manager.getByRole("button", { name: /^geo, aufklappen$/i }).click();
  await expect(manager.locator('li[data-tag="Geo::Doppelt"]')).toBeVisible();
  await expect.poll(tagsOf).toEqual(["Geo::Doppelt"]);
  // The undo toast covers the dialog's close button and pauses while the dialog is open, so the dialog closes by key.
  await page.keyboard.press("Escape");
  await expect(manager).toHaveCount(0);
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(tagsOf).toEqual(["Duplikat"]);

  manager = await openTagManager();
  await manager.getByText("Duplikat", { exact: true }).click();
  await manager.getByRole("button", { name: "Löschen", exact: true }).click();
  await manager.getByRole("group", { name: "Tag löschen" }).getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(page.getByText("Tag bei 1 Karte gelöscht")).toBeVisible();
  await expect.poll(tagsOf).toEqual([""]);
  await page.keyboard.press("Escape");
  await expect(manager).toHaveCount(0);

  await selectSurplus();
  await page.getByTestId("card-selection-actions").click();
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(page.getByText("1 Karte gelöscht")).toBeVisible();
  await expect(rows, "ohne Partner ist der Rest kein Duplikat mehr").toHaveCount(0);
  await expect.poll(async () => (await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id)?.cards.map((card: { id: string }) => card.id)).toEqual([original.id]);
});

test("[Vertrag: Tastenkürzel der Kartenliste] @beta-core Pfeile, Aktionstaste, Strg+Z und Suche ohne Maus", async ({ page }) => {
  const deckName = "Tastatur";
  await openManualCreation(page, deckName, "basic-reversed");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Hauptstadt von Finnland");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Helsinki");
  const deck = await finishManualCreation(page, deckName, 2);

  await page.goto(`/kartenstapel?deck=${encodeURIComponent(deck.id)}&content=1&tab=cards`);
  const rows = page.locator("[data-card-row]");
  await expect(rows).toHaveCount(2);
  const [first, second] = [rows.nth(0), rows.nth(1)];
  await first.locator('[data-testid^="deck-card-"]').focus();
  await page.keyboard.press("ArrowDown");
  await expect(second.locator('[data-testid^="deck-card-"]')).toBeFocused();
  await page.keyboard.press("a");
  const dialog = page.getByRole("dialog", { name: "Aussetzen" });
  await dialog.getByRole("button", { name: "Aussetzen", exact: true }).click();
  await expect(page.getByText("1 Karte ausgesetzt")).toBeVisible();
  await expect(second).toHaveAttribute("data-suspended", "true");
  await expect(second.locator('[data-testid^="deck-card-"]')).toBeFocused();
  await page.keyboard.press("Control+z");
  await expect(page.getByText("Rückgängig gemacht: 1 Karte")).toBeVisible();
  await expect(rows.and(page.locator('[data-suspended="true"]'))).toHaveCount(0);
  await page.keyboard.press("/");
  await expect(page.getByRole("textbox", { name: "Karten durchsuchen" })).toBeFocused();
});

test("[Vertrag: typgerechter Cloze-Lebenszyklus] @beta-core jede Lückengruppe bleibt eine unabhängige Karte", async ({ page }) => {
  const deckName = "Lebenszyklus Cloze";
  await openManualCreation(page, deckName, "cloze");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("{{c1::ATP}} entsteht in {{c2::Mitochondrien}}.");
  await expect(page.getByRole("textbox", { name: "Cloze-Text" })).toBeVisible();
  await page.getByRole("textbox", { name: "Zusatzinfo" }).fill("Zellatmung");
  const deck = await finishManualCreation(page, deckName, 2);
  expect(deck.cards.map((card) => card.promptKey).sort()).toEqual(["cloze:1", "cloze:2"]);
  expect(new Set(deck.cards.map((card) => card.noteId)).size).toBe(1);
  expect(deck.cards.every((card) => card.variants.length === 0)).toBe(true);
  const firstCloze = deck.cards.find((card) => card.promptKey === "cloze:1")!;
  const secondCloze = deck.cards.find((card) => card.promptKey === "cloze:2")!;

  await openCreatedCardEditor(page, deck);
  await page.getByRole("textbox", { name: "Feld Text", exact: true }).fill("{{c1::ATP} entsteht in Mitochondrien.");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Feld „Text“ enthält eine nicht geschlossene Lücke." })).toBeVisible();
  expect(fieldHtml((await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id).cards[0], "Text")).toBe(fieldHtml(deck.cards[0], "Text"));

  await page.getByRole("textbox", { name: "Feld Text", exact: true }).fill("{{c1::ATP}} entsteht in Mitochondrien.");
  await page.getByRole("textbox", { name: "Feld Zusatzinfo", exact: true }).fill("Zellatmung und Phosphorylierung");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  const removalDialog = page.getByRole("dialog", { name: "Karten entfernen?" });
  await expect(removalDialog).toContainText("Mit dieser Änderung wird diese Karte samt Lernstand gelöscht:");
  await expect(removalDialog.getByTestId("removed-cards")).toContainText("Lücke 2");
  await removalDialog.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(removalDialog).toHaveCount(0);
  expect((await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id).cards).toHaveLength(2);

  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await removalDialog.getByRole("button", { name: "Speichern" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Karte gespeichert." }).last()).toBeVisible();

  await expect.poll(async () => (await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id).cards.length).toBe(1);
  const savedDeck = (await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id);
  expect(savedDeck.cards[0]).toMatchObject({ id: firstCloze.id, promptKey: "cloze:1", studyRevision: firstCloze.studyRevision });
  expect(comparableStudy(savedDeck.cards[0].study)).toEqual(comparableStudy(firstCloze.study));
  expect(fieldHtml(savedDeck.cards[0], "Text")).toBe("<p>{{c1::ATP}} entsteht in Mitochondrien.</p>");
  expect(fieldHtml(savedDeck.cards[0], "Zusatzinfo")).toBe("<p>Zellatmung und Phosphorylierung</p>");
  expect(savedDeck.cards.some((card: { id: string }) => card.id === secondCloze.id)).toBe(false);
});

test("[Vertrag: Bildverdeckung erstellen und bearbeiten] @beta-core gezeichnete Masken werden Karten; eine gelöschte Maske entfernt nur ihre Karte", async ({ page }) => {
  const deckName = "Bildverdeckung";
  await openManualCreation(page, deckName, "basic");
  await page.getByRole("button", { name: "Bildverdeckung", exact: true }).click();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480"><rect width="800" height="480" fill="#edf1f6"/><circle cx="250" cy="240" r="120" fill="#e28b68"/><rect x="520" y="150" width="140" height="110" fill="#6f7e9e"/></svg>';
  await page.locator('[data-manual-focus="occlusion"] input[type="file"]').setInputFiles({ name: "herz.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  async function drawMasks(canvas: ReturnType<Page["locator"]>, rects: number[][]) {
    await canvas.scrollIntoViewIfNeeded();
    const box = (await canvas.boundingBox())!;
    for (const [x1, y1, x2, y2] of rects) {
      await page.mouse.move(box.x + box.width * x1, box.y + box.height * y1);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 4 });
      await page.mouse.up();
    }
  }
  await drawMasks(page.locator('[data-testid="occlusion-canvas"] svg'), [[0.2, 0.3, 0.4, 0.6], [0.65, 0.3, 0.85, 0.55]]);
  await expect(page.getByTestId("occlusion-groups").getByRole("button")).toHaveText(["Karte 1", "Karte 2"]);
  const deck = await finishManualCreation(page, deckName, 2);
  expect(deck.cards.map((card: { promptKey: string }) => card.promptKey).sort()).toEqual(["io:1", "io:2"]);

  await openCreatedCardEditor(page, deck);
  const occlusion = page.getByTestId("note-occlusion");
  await expect(occlusion.getByTestId("occlusion-canvas").locator("svg")).toBeVisible();
  await occlusion.getByRole("button", { name: "Auswählen", exact: true }).click();
  await occlusion.locator('[data-mask-id="mask-1"]').click();
  await occlusion.getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(page.getByTestId("draft-change-summary")).toContainText("Beim Speichern: 1 gelöscht (Maske 1).");
  await page.getByRole("button", { name: "Speichern", exact: true }).first().click();
  const removalDialog = page.getByRole("dialog", { name: "Karten entfernen?" });
  await expect(removalDialog.getByTestId("removed-cards")).toContainText("Maske 1");
  await removalDialog.getByRole("button", { name: "Speichern" }).click();
  await expect(removalDialog).toHaveCount(0);
  await expect.poll(async () => (await readActiveAccountState(page)).decks.find((candidate: { id: string }) => candidate.id === deck.id).cards.map((card: { promptKey: string }) => card.promptKey)).toEqual(["io:2"]);
});

test("[Vertrag: typgerechter Multiple-Choice-Lebenszyklus] @beta-core Optionen, Lösung und Erklärung bleiben synchron", async ({ page }) => {
  const deckName = "Lebenszyklus Multiple Choice";
  await openManualCreation(page, deckName, "multiple-choice");
  await page.getByRole("button", { name: "Karte speichern" }).click();
  await expect(page.getByText("Gib eine Frage ein.", { exact: true })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Multiple-Choice-Frage" })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("textbox", { name: "Antwortoption 1", exact: true })).toHaveAttribute("aria-invalid", "true");
  await page.getByRole("textbox", { name: "Multiple-Choice-Frage" }).fill("Welche Option ist richtig?");
  await page.getByRole("textbox", { name: "Antwortoption 1", exact: true }).fill("Alpha");
  await page.getByRole("textbox", { name: "Antwortoption 2", exact: true }).fill("Beta");
  await expect(page.getByRole("textbox", { name: /^Antwortoption \d$/ }), "Auswahlkarten beginnen mit zwei Optionen").toHaveCount(2);
  await expect(page.getByRole("button", { name: "Antwortoption 2 entfernen" })).toBeDisabled();
  await page.getByRole("button", { name: "Option hinzufügen" }).click();
  await page.getByRole("button", { name: "Option hinzufügen" }).click();
  await page.getByRole("button", { name: "Antwortoption 4 entfernen" }).click();
  await page.getByRole("textbox", { name: "Antwortoption 3", exact: true }).fill("Gamma");
  await page.getByLabel("Option 2 als richtig markieren").check();
  await page.getByLabel("Option 1 als richtig markieren").uncheck();
  await page.getByRole("textbox", { name: "Erklärung (optional)" }).fill("Beta war zunächst richtig.");

  await page.getByRole("button", { name: "Vorschau", exact: true }).click();
  const previewDialog = page.getByRole("dialog", { name: "Kartenvorschau" });
  await previewDialog.getByRole("button", { name: "Rückseite" }).click();
  await expect(previewDialog.locator('[data-tone="missed"]')).toContainText("Beta");
  await previewDialog.getByRole("button", { name: "Vorderseite" }).click();
  await previewDialog.getByRole("button", { name: "Antwortoption A: Alpha" }).click();
  await previewDialog.getByRole("button", { name: "Rückseite" }).click();
  await expect(previewDialog.getByRole("button", { name: "Rückseite" })).toHaveAttribute("aria-pressed", "true");
  await expect(previewDialog.locator('[data-tone="wrong"]')).toContainText("Alpha");
  await expect(previewDialog.locator('[data-tone="missed"]')).toContainText("Beta");
  await expect(previewDialog.getByRole("button", { name: /Bewertung/ })).toHaveCount(0);
  await previewDialog.getByRole("button", { name: "Vorderseite" }).click();
  await expect(previewDialog.getByRole("button", { name: "Antwortoption A: Alpha" })).toHaveAttribute("aria-pressed", "false");
  await previewDialog.getByRole("button", { name: "Kartenvorschau schließen" }).click();

  const deck = await finishManualCreation(page, deckName);

  await openCreatedCardEditor(page, deck);
  await page.getByRole("textbox", { name: "Feld Frage", exact: true }).fill("Welche Option ist jetzt richtig?");
  await page.getByRole("textbox", { name: "Antwortoption 3", exact: true }).fill("Gamma neu");
  await page.getByLabel("Option 3 als richtig markieren").check();
  await page.getByLabel("Option 2 als richtig markieren").uncheck();
  await page.getByRole("textbox", { name: "Feld Erklärung", exact: true }).fill("Gamma neu ist nach der Bearbeitung richtig.");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Karte gespeichert." }).last()).toBeVisible();

  const savedState = await readActiveAccountState(page);
  const savedCard = savedState.decks.find((candidate: { id: string }) => candidate.id === deck.id).cards[0];
  expect(savedCard.promptKey).toBe("choice");
  expect(savedCard.note.content.interaction).toMatchObject({ kind: "choice", mode: "multiple" });
  expect(savedCard.note.content.interaction.options.map((option: { html: string }) => option.html)).toEqual(["Alpha", "Beta", "Gamma neu"]);
  expect(savedCard.note.content.interaction.options.map((option: { correct: boolean }) => option.correct)).toEqual([false, false, true]);
  expect(fieldHtml(savedCard, "Frage")).toBe("<p>Welche Option ist jetzt richtig?</p>");
  expect(fieldHtml(savedCard, "Erklärung")).toContain("Gamma neu ist nach der Bearbeitung richtig.");
  await page.reload();
  await expect(page.getByRole("heading", { name: deckName, exact: true })).toBeVisible();
  const detail = page.getByTestId("card-detail-dialog");
  if (!await detail.isVisible().catch(() => false)) await page.getByTestId(`deck-card-${deck.cards[0].id}`).click();
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await page.getByTestId(`learn-deck-row-${deck.id}`).getByRole("button", { name: /lernen$/ }).click();
  await page.getByRole("button", { name: "Antwortoption A: Alpha" }).click();
  await page.getByRole("button", { name: "Antwort prüfen" }).click();
  await expect(page.locator('[data-tone="missed"]')).toContainText("Gamma neu");
  await expect(page.locator('[data-tone="wrong"]')).toContainText("Alpha");
  await expect(page.frameLocator('iframe[title="Antwort"]').getByText("Gamma neu ist nach der Bearbeitung richtig.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Bewertung Gut/ }).click();
});

test("[Vertrag: APKG-Reimport nach lokaler Bearbeitung] @beta-core Reimport übernimmt keinen gleich alten Karteninhalt", async ({ page }) => {
  await resetToFreshLocalState(page);
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /^Import\b/ }).click();
  await page.locator('input[type="file"][accept=".apkg,.colpkg,.txt,.csv,.tsv"]').setInputFiles(REIMPORT_FIXTURE);
  await expect(page.getByRole("button", { name: "Import übernehmen" })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole("button", { name: "Import übernehmen" }).click();
  await finishApkgImport(page);
  await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible({ timeout: 30_000 });

  const importedQuestion = "Welches Hormon senkt den Blutzucker?";
  let state = await readActiveAccountState(page);
  const importedDeck = state.decks.find((deck: { cards?: unknown[] }) => deck.cards?.some((card) => fieldHtml(card, "Front")?.includes(importedQuestion)));
  const importedCard = importedDeck.cards.find((card: unknown) => fieldHtml(card, "Front")?.includes(importedQuestion));
  expect(importedCard.note).toMatchObject({ source: "anki-apkg", ankiGuid: "matrix-basic", contentRevision: 1, importedContentRevision: 1 });
  const studyBeforeReimport = importedCard.study;
  await page.getByRole("button", { name: "Zum Stapel" }).click();
  await page.goto(`/kartenstapel?deck=${encodeURIComponent(importedDeck.id)}&content=1&tab=cards`);
  await page.getByTestId(`deck-card-${importedCard.id}`).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Feld Front", exact: true })).toContainText(importedQuestion);
  await page.getByRole("textbox", { name: "Feld Front", exact: true }).fill("Welches Hormon senkt lokal den Blutzucker?");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect.poll(async () => {
    const current = await readActiveAccountState(page);
    return fieldHtml(current.decks.find((deck: { id: string }) => deck.id === importedDeck.id)?.cards.find((card: { id: string }) => card.id === importedCard.id), "Front");
  }).toBe("<p>Welches Hormon senkt lokal den Blutzucker?</p>");
  await waitForCloudCard(importedCard.id, (card) => JSON.stringify(card.content).includes("Welches Hormon senkt lokal den Blutzucker?"));

  await page.getByRole("button", { name: "Detailansicht schließen" }).click();
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /^Import\b/ }).click();
  await page.locator('input[type="file"][accept=".apkg,.colpkg,.txt,.csv,.tsv"]').setInputFiles(REIMPORT_FIXTURE);
  await expect(page.getByRole("button", { name: "Import übernehmen" })).toBeEnabled({ timeout: 30_000 });
  await page.getByRole("button", { name: "Import übernehmen" }).click();
  await finishApkgImport(page);
  await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible({ timeout: 30_000 });

  state = await readActiveAccountState(page);
  const reimportedCard = state.decks.find((deck: { id: string }) => deck.id === importedDeck.id).cards.find((card: { id: string }) => card.id === importedCard.id);
  expect(fieldHtml(reimportedCard, "Front")).toBe("<p>Welches Hormon senkt lokal den Blutzucker?</p>");
  expect(reimportedCard.note).toMatchObject({ id: importedCard.noteId, contentRevision: 2, importedContentRevision: 1 });
  expect("versionLog" in reimportedCard.note).toBe(false);
  expect(reimportedCard.studyRevision).toBe(importedCard.studyRevision);
  expect(comparableStudy(reimportedCard.study)).toEqual(comparableStudy(studyBeforeReimport));
  expect(state.notes.filter((note: { ankiGuid: string | null }) => note.ankiGuid === "matrix-basic")).toHaveLength(1);
});
