import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import path from "node:path";
import { createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import { stableId } from "#core/ids.ts";
import { createCoreRepository } from "#core/coreRepository.ts";
import type { Deck, Note } from "#core/coreTypes.ts";
import { DECK_DEPTH_INDENT_PX } from "#core/deckHierarchy.ts";
import { readActiveAccountState, resetToFreshLocalState, signedInTestClient } from "./support/appState.ts";
import { chooseCoreSelectOption } from "./support/coreSelect.ts";
import { loadE2EEnvironment } from "./support/e2eEnvironment.ts";
import { seedAccountState } from "../support/seedAccountState.ts";
import { shellBackButton } from "./support/navigationMenu.ts";

const DECK_IDS = {
  rootA: stableId("batch-root-a"),
  childA: stableId("batch-child-a"),
  rootB: stableId("batch-root-b"),
  childB: stableId("batch-child-b"),
  target: stableId("batch-target"),
};
const MEDIA_APKG_FIXTURE = path.join(process.cwd(), "fixtures", "apkg", "matrix", "media-latest.apkg");

function seedContent(): { decks: Deck[]; notes: Note[] } {
  const notes: Note[] = [];
  const card = (deckId: string, front: string, back: string) => {
    const created = createBasicNote(deckId, front, back);
    notes.push(created.note);
    return created.cards[0];
  };
  const decks = [
    createCoreDeck({ id: DECK_IDS.rootA, name: "Bereich A", hierarchyPath: ["Bereich A"], source: "manual", cards: [] }),
    createCoreDeck({
      id: DECK_IDS.childA,
      parentDeckId: DECK_IDS.rootA,
      name: "Gemeinsam",
      hierarchyPath: ["Bereich A", "Gemeinsam"],
      source: "manual",
      cards: [card(DECK_IDS.childA, "Karte A", "Antwort A")],
    }),
    createCoreDeck({ id: DECK_IDS.rootB, name: "Bereich B", hierarchyPath: ["Bereich B"], source: "manual", cards: [] }),
    createCoreDeck({
      id: DECK_IDS.childB,
      parentDeckId: DECK_IDS.rootB,
      name: "Gemeinsam",
      hierarchyPath: ["Bereich B", "Gemeinsam"],
      source: "manual",
      cards: [card(DECK_IDS.childB, "Karte B", "Antwort B")],
    }),
    createCoreDeck({
      id: DECK_IDS.target,
      name: "Batch-Ziel",
      hierarchyPath: ["Batch-Ziel"],
      source: "manual",
      cards: [card(DECK_IDS.target, "Bestehende Karte", "Bestehende Antwort")],
    }),
    ...Array.from({ length: 5 }, (_, index) => createCoreDeck({
      id: stableId(`batch-scroll-${index + 1}`),
      name: `Scroll-Stapel ${index + 1}`,
      hierarchyPath: [`Scroll-Stapel ${index + 1}`],
      source: "manual",
      cards: [],
    })),
  ];
  return { decks, notes };
}

async function seedAccount() {
  const environment = loadE2EEnvironment();
  const { client, userId } = await signedInTestClient(environment);
  const { error: conflictCleanupError } = await client.from("sync_conflicts").delete().eq("user_id", userId);
  if (conflictCleanupError) throw conflictCleanupError;
  const state = createCoreRepository().getState();
  const content = seedContent();
  await seedAccountState(client, {
    ...state,
    decks: content.decks,
    notes: content.notes,
    profile: { ...state.profile, email: environment.email, displayName: "CoRe E2E", onboardingComplete: true },
  }, stableId("e2e-batch-resilience-reset"));
}

function mainMenu(page: Page) {
  return page.getByRole("navigation", { name: /Hauptmen/ });
}

async function openManualCreation(page: Page) {
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /Karten selbst erstellen/ }).click();
}

async function enterManualImageCard(page: Page, prefix: string, name: string, buffer: Buffer | null) {
  await openManualCreation(page);
  await chooseCoreSelectOption(page, page.getByRole("combobox", { name: "Kartenstapel" }), "Batch-Ziel");
  await page.getByRole("textbox", { name: "Vorderseite" }).fill(`${prefix} Bildfrage`);
  await page.getByRole("textbox", { name: "Rückseite" }).fill(`${prefix} Bildantwort`);
  const input = page.locator('input[type="file"][accept="image/*"]').first();
  if (buffer) {
    await input.setInputFiles({ name, mimeType: "image/png", buffer });
    return;
  }
  await input.evaluate(async (element, fileName) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1_920;
    canvas.height = 1_080;
    const pixels = new Uint32Array(canvas.width * canvas.height);
    let value = crypto.getRandomValues(new Uint32Array(1))[0] || 1;
    for (let index = 0; index < pixels.length; index += 1) {
      value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
      pixels[index] = value;
    }
    canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer), canvas.width, canvas.height), 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error("Testbild fehlt.")), "image/png"));
    if (blob.size <= 6 * 1_024 * 1_024) throw new Error(`Testbild ist mit ${blob.size} Bytes zu klein.`);
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], fileName, { type: "image/png" }));
    (element as HTMLInputElement).files = transfer.files;
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }, name);
}

async function clickManualSaveTwice(page: Page) {
  const button = page.getByTestId("manual-save-button");
  await expect(button).toBeEnabled();
  await button.evaluate((element) => { (element as HTMLButtonElement).click(); (element as HTMLButtonElement).click(); });
  return button;
}

test.beforeEach(async ({ page }) => {
  await seedAccount();
  await resetToFreshLocalState(page, { resetCloud: false });
});
test("[Vertrag: Batch, Pins, Deckpfade und Draftschutz] @beta-core fünf Karten bleiben in einer sicheren Session", async ({ page }) => {
  await openManualCreation(page);
  const targetSelect = page.getByRole("combobox", { name: "Kartenstapel" });
  await targetSelect.click();
  const rootAOption = page.getByRole("option", { name: "Bereich A", exact: true });
  const childAOption = page.getByRole("option", { name: "Bereich A / Gemeinsam", exact: true });
  const rootBOption = page.getByRole("option", { name: "Bereich B", exact: true });
  const childBOption = page.getByRole("option", { name: "Bereich B / Gemeinsam", exact: true });
  await expect(childAOption).toHaveCount(1);
  await expect(childBOption).toHaveCount(1);
  await expect(childAOption.locator('[data-deck-icon="true"]')).toHaveCount(1);
  const optionDeckIds = await page.locator("[data-deck-select-option]").evaluateAll((options) => options.map((option) => option.getAttribute("data-deck-select-option")));
  expect(optionDeckIds.slice(0, 5)).toEqual([DECK_IDS.target, DECK_IDS.rootA, DECK_IDS.childA, DECK_IDS.rootB, DECK_IDS.childB]);
  const [rootPadding, childPadding] = await Promise.all([
    rootAOption.evaluate((option) => Number.parseFloat(getComputedStyle(option).paddingInlineStart)),
    childAOption.evaluate((option) => Number.parseFloat(getComputedStyle(option).paddingInlineStart)),
  ]);
  expect(childPadding - rootPadding).toBe(DECK_DEPTH_INDENT_PX);
  const [rootBackground, childBackground] = await Promise.all([
    rootBOption.evaluate((option) => getComputedStyle(option).backgroundColor),
    childBOption.evaluate((option) => getComputedStyle(option).backgroundColor),
  ]);
  expect(childBackground).toBe(rootBackground);
  const selectContent = page.locator('[data-deck-select-content="true"]');
  const selectViewport = page.locator('[data-deck-select-viewport="true"]');
  expect((await selectContent.boundingBox())?.height).toBeLessThanOrEqual(400);
  expect(await selectViewport.evaluate((viewport) => viewport.scrollHeight > viewport.clientHeight)).toBe(true);
  await page.getByRole("option", { name: "Batch-Ziel", exact: true }).click();

  for (let index = 1; index <= 5; index += 1) {
    await page.getByRole("textbox", { name: "Vorderseite" }).click();
    await page.keyboard.type(`Batch-Frage ${index}`);
    await page.getByRole("textbox", { name: "Rückseite" }).click();
    await expect(page.getByRole("textbox", { name: "Rückseite" })).toBeFocused();
    await page.keyboard.type(`Batch-Antwort ${index}`);
    await page.getByRole("button", { name: "Karte speichern" }).click();
    await expect(page.getByRole("status")).toContainText("Karte gespeichert.");
    await expect(page.getByRole("heading", { name: "Karte selbst erstellen" })).toBeVisible();
    await expect(page.getByText(`${index} ${index === 1 ? "Karte" : "Karten"} in dieser Sitzung erstellt.`)).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Vorderseite" })).toBeFocused();
  }

  await page.getByRole("button", { name: "Fertig" }).click();
  await expect(page.getByRole("heading", { name: "Deine Karten sind bereit" })).toBeVisible();
  await expect(page.getByText(/5 Karten wurden in „Batch-Ziel“ gespeichert/)).toBeVisible();
  const state = await readActiveAccountState(page);
  expect(state.decks.find((deck: Deck) => deck.id === DECK_IDS.target).cards).toHaveLength(6);

  await page.getByRole("button", { name: "Karten prüfen" }).click();
  await expect(page).toHaveURL(new RegExp(`deck=${DECK_IDS.target}&content=1&tab=cards`));
  for (let index = 1; index <= 5; index += 1) {
    await expect(page.getByText(`Batch-Frage ${index}`, { exact: true })).toBeVisible();
  }

  await resetToFreshLocalState(page, { resetCloud: false });
  await openManualCreation(page);
  await chooseCoreSelectOption(page, targetSelect, "Batch-Ziel");
  await page.getByRole("switch", { name: "Vorderseite nach dem Speichern behalten" }).check();
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Angeheftete Frage");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Einmalige Antwort");
  await page.getByRole("button", { name: "Karte speichern" }).click();
  await expect(page.getByRole("status")).toContainText("Karte gespeichert.");
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toContainText("Angeheftete Frage");
  await expect(page.getByRole("textbox", { name: "Rückseite" })).toHaveText("");
  await expect(page.getByRole("switch", { name: "Vorderseite nach dem Speichern behalten" })).toBeChecked();

  await page.getByRole("switch", { name: "Vorderseite nach dem Speichern behalten" }).uncheck();
  await page.getByRole("switch", { name: "Rückseite nach dem Speichern behalten" }).check();
  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Einmalige Frage");
  await page.getByRole("textbox", { name: "Rückseite" }).fill("Angeheftete Antwort");
  await page.getByRole("button", { name: "Karte speichern" }).click();
  await expect(page.getByRole("status")).toContainText("Karte gespeichert.");
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toHaveText("");
  await expect(page.getByRole("textbox", { name: "Rückseite" })).toContainText("Angeheftete Antwort");
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toBeFocused();

  await page.getByRole("textbox", { name: "Vorderseite" }).fill("Ungespeicherter Entwurf");
  // Der Klick auf „Karte speichern“ scrollt nach unten und blendet die Kopfleiste aus.
  await page.mouse.wheel(0, -2000);
  await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
  await expect(page.getByRole("heading", { name: "Lernen", exact: true })).toBeFocused();
  await expect(page.getByRole("dialog", { name: "Ungespeicherten Entwurf verlassen?" })).toHaveCount(0);
  await openManualCreation(page);
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toContainText("Ungespeicherter Entwurf");
  await expect(page.getByRole("textbox", { name: "Rückseite" })).toContainText("Angeheftete Antwort");
  await expect(targetSelect).toContainText("Batch-Ziel");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toContainText("Ungespeicherter Entwurf");
  await expect(targetSelect).toContainText("Batch-Ziel");

  await page.getByRole("button", { name: "Entwurf verwerfen" }).click();
  const discardDialog = page.getByRole("dialog", { name: "Entwurf verwerfen?" });
  await discardDialog.getByRole("button", { name: "Verwerfen", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toHaveText("");
  await expect(page.getByRole("textbox", { name: "Rückseite" })).toHaveText("");
  await expect(page.getByRole("button", { name: "Entwurf verwerfen" })).toBeDisabled();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Vorderseite" })).toHaveText("");
});

test("[Vertrag: große manuelle Bilder] Speichern bleibt exklusiv und zeigt Byte-Fortschritt", async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await enterManualImageCard(page, "Große", "großes-bild.png", null);

  let releaseUpload!: () => void;
  const uploadReleased = new Promise<void>((resolve) => { releaseUpload = resolve; });
  let heldUploadResponse = false;
  await page.route("**/storage/v1/upload/resumable**", async (route) => {
    const response = await route.fetch();
    if (!heldUploadResponse) {
      heldUploadResponse = true;
      await uploadReleased;
    }
    await route.fulfill({ response });
  });

  try {
    const saveButton = await clickManualSaveTwice(page);
    const progress = page.getByTestId("manual-save-progress");
    await expect(progress).toBeVisible();
    await expect(saveButton).toBeDisabled();
    await expect(saveButton).toHaveAttribute("aria-busy", "true");
    await expect(page.getByTestId("manual-draft-controls")).toHaveAttribute("inert", "");
    await expect(page.getByRole("button", { name: "Fertig" })).toHaveCount(0);
    await expect.poll(() => heldUploadResponse).toBe(true);
    await expect(progress).toContainText(/großes-bild\.png wird hochgeladen/);
    await expect(progress).toContainText(/von .*MB/);
    await expect.poll(async () => Number(await progress.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(20);
    expect(await page.getByTestId("manual-save-progress-fill").evaluate((element) => Number.parseFloat(getComputedStyle(element).transitionDuration))).toBeLessThan(0.001);

    await mainMenu(page).getByRole("button", { name: "Lernen" }).click();
    await expect(progress).toBeFocused();
    await expect(page.getByRole("dialog", { name: "Ungespeicherten Entwurf verlassen?" })).toHaveCount(0);

    releaseUpload();
    await expect(progress).toHaveAttribute("aria-valuenow", "100", { timeout: 30_000 });
    await expect(page.locator('[data-toast-region="true"]')).toContainText("Karte gespeichert.");
    await expect(page.getByText("1 Karte in dieser Sitzung erstellt.")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Vorderseite" })).toBeFocused();
    const state = await readActiveAccountState(page);
    expect(state.decks.find((deck: Deck) => deck.id === DECK_IDS.target).cards).toHaveLength(2);
  } finally {
    releaseUpload();
  }
});

test("[Vertrag: Offline-Medien] genau eine lokale Karte erhält eine eindeutige Sync-Warnung", async ({ page, context }) => {
  await enterManualImageCard(page, "Offline", "offline-bild.png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));

  try {
    await context.setOffline(true);
    await clickManualSaveTwice(page);
    const warning = "Karte und Bilder sind lokal gespeichert. Die Cloud-Synchronisierung wird automatisch fortgesetzt.";
    await expect(page.getByRole("status").filter({ hasText: warning }).last()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Karte gespeichert.", { exact: true })).toHaveCount(0);
    await expect(page.getByText("1 Karte in dieser Sitzung erstellt.")).toBeVisible();
    const state = await readActiveAccountState(page);
    expect(state.decks.find((deck: Deck) => deck.id === DECK_IDS.target).cards).toHaveLength(2);
  } finally {
    await context.setOffline(false);
  }
});

test("[Vertrag: Karten- und Stapellöschung] @beta-core Bestätigung, Undo und Auswirkungen bleiben sichtbar", async ({ page }) => {
  await mainMenu(page).getByRole("button", { name: "Karten", exact: true }).click();
  const targetState = await readActiveAccountState(page);
  const existingCardId = targetState.decks.find((deck: Deck) => deck.id === DECK_IDS.target).cards[0].id;
  await page.goto(`/kartenstapel?deck=${DECK_IDS.target}&content=1&tab=cards`);
  await page.getByTestId(`deck-card-${existingCardId}`).click();
  const deleteCardButton = page.getByRole("button", { name: "Löschen", exact: true });
  await deleteCardButton.click();
  const cardDialog = page.getByRole("dialog", { name: "Karte löschen" });
  await expect(cardDialog).not.toContainText("Bestehende Karte");
  await expect(cardDialog).toContainText("Die Karte wird auf allen Geräten gelöscht.");
  await expect(cardDialog.getByRole("button", { name: "Abbrechen", exact: true })).toBeVisible();
  await expect(cardDialog.getByRole("button", { name: "Löschen", exact: true })).toHaveClass(/core-action-destructive/);
  await page.getByTestId("action-dialog-backdrop").click({ position: { x: 5, y: 5 } });
  await expect(cardDialog).toBeHidden();
  await expect(page.getByTestId("card-detail-dialog")).toHaveCount(0);
  await expect(page.getByTestId(`deck-card-${existingCardId}`)).toContainText("Bestehende Karte");
  await expect(page.getByTestId(`deck-card-${existingCardId}`)).toBeFocused();

  await page.getByTestId(`deck-card-${existingCardId}`).click();
  await page.getByTestId("card-detail-dialog").getByRole("tab", { name: "Inhalt", exact: true }).click();
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await cardDialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "Feld Vorderseite" })).toContainText("Bestehende Karte");
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  await cardDialog.getByRole("button", { name: "Löschen", exact: true }).click();
  await expect.poll(async () => !(await readActiveAccountState(page)).decks.some((deck: Deck) => deck.cards.some((card) => card.id === existingCardId))).toBe(true);
  const deletionToast = page.locator('[data-toast-region="true"]');
  await expect(deletionToast).toContainText("„Bestehende Karte“ gelöscht.");
  await expect(page.getByTestId(`deck-card-${existingCardId}`)).toHaveCount(0);
  await expect(page.getByTestId("card-detail-dialog")).toHaveCount(0);
  await deletionToast.getByRole("button", { name: "Rückgängig" }).click();
  await expect(deletionToast).toContainText("Rückgängig gemacht.");
  await expect(page.getByTestId("card-detail-dialog").getByRole("heading", { level: 2 })).toHaveText("Bestehende Karte");
  await expect.poll(async () => (await readActiveAccountState(page)).decks.some((deck: Deck) => deck.cards.some((card) => card.id === existingCardId))).toBe(true);
  await page.reload();
  await expect(page.getByTestId("card-detail-dialog").getByRole("heading", { level: 2 })).toHaveText("Bestehende Karte");
  await page.getByRole("button", { name: "Detailansicht schließen" }).click();

  await mainMenu(page).getByRole("button", { name: "Lernen", exact: true }).click();
  await page.getByTestId(`deck-options-${DECK_IDS.rootA}`).click();
  await page.getByTestId(`deck-options-menu-${DECK_IDS.rootA}`).getByRole("button", { name: "Einstellungen", exact: true }).click();
  const deckSettings = page.getByRole("region", { name: "Stapel", exact: true });
  await deckSettings.getByRole("button", { name: "Löschen", exact: true }).click();
  const deckDialog = page.getByRole("dialog", { name: "Stapelbaum löschen?" });
  await expect(deckDialog).toContainText("Bereich A");
  await expect(deckDialog).toContainText("1 Unterstapel");
  await expect(deckDialog).toContainText("1 aktive Karte");
  await deckDialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(page.getByTestId(`deck-settings-${DECK_IDS.rootA}`)).toBeVisible();
  await deckSettings.getByRole("button", { name: "Löschen", exact: true }).click();
  await deckDialog.getByRole("button", { name: "Stapelbaum löschen" }).click();
  await expect(page.getByTestId(`card-group-${DECK_IDS.rootA}`)).toHaveCount(0);
  // The route leaves the deck dialog once the confirmation's history entry is gone; a reload before would be cancelled by that step back.
  await expect(page).not.toHaveURL(/settingsDeck=/);
  await page.reload();
  await expect(page.getByTestId(`card-group-${DECK_IDS.rootA}`)).toHaveCount(0);

  await mainMenu(page).getByRole("button", { name: "Lernen", exact: true }).click();
  await page.getByTestId(`deck-options-${DECK_IDS.rootB}`).click();
  await page.getByTestId(`deck-delete-button-${DECK_IDS.rootB}`).click();
  await expect(deckDialog).toContainText("Bereich B");
  await expect(deckDialog).toContainText("1 Unterstapel");
  await deckDialog.getByRole("button", { name: "Stapelbaum löschen" }).click();
  await expect(page.locator('[data-toast-region="true"]')).toContainText("Stapel „Bereich B“ gelöscht.");
  await expect(page.getByTestId(`deck-options-${DECK_IDS.rootB}`)).toHaveCount(0);
  await expect.poll(async () => (await readActiveAccountState(page)).decks.some((deck: Deck) => deck.id === DECK_IDS.rootB || deck.id === DECK_IDS.childB)).toBe(false);
});

test("[Vertrag: Offline-Kartenlöschung] lokal gelöschte Karten werden nach Reconnect nicht reaktiviert", async ({ page, context }) => {
  await mainMenu(page).getByRole("button", { name: "Karten", exact: true }).click();
  const targetState = await readActiveAccountState(page);
  const existingCardId = targetState.decks.find((deck: Deck) => deck.id === DECK_IDS.target).cards[0].id;
  await page.goto(`/kartenstapel?deck=${DECK_IDS.target}&content=1&tab=cards`);
  await page.getByTestId(`deck-card-${existingCardId}`).click();
  await expect(page.getByRole("button", { name: "Löschen", exact: true })).toBeVisible();

  try {
    await context.setOffline(true);
    await page.getByRole("button", { name: "Löschen", exact: true }).click();
    await page.getByRole("dialog", { name: "Karte löschen" }).getByRole("button", { name: "Löschen", exact: true }).click();

    await expect.poll(async () => !(await readActiveAccountState(page)).decks.some((deck: Deck) => deck.cards.some((card) => card.id === existingCardId))).toBe(true);
    await expect(page.locator('[data-toast-region="true"]')).toContainText("„Bestehende Karte“ gelöscht.");
    await expect(page.getByTestId(`deck-card-${existingCardId}`)).toHaveCount(0);
    await expect(page.getByTestId("card-detail-dialog")).toHaveCount(0);
    expect(await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })))).toBe(true);
  } finally {
    await context.setOffline(false);
  }

  const environment = loadE2EEnvironment();
  const client = createClient(environment.supabaseUrl, environment.publishableKey, { global: { headers: CORE_API_HEADERS }, auth: { autoRefreshToken: false, persistSession: false } });
  const login = await client.auth.signInWithPassword({ email: environment.email, password: environment.password });
  expect(login.data.user).toBeTruthy();
  await expect.poll(async () => {
    const { data } = await client.from("cards").select("deleted_at").eq("id", existingCardId).maybeSingle();
    return Boolean(data?.deleted_at);
  }, { timeout: 15_000 }).toBe(true);
  await client.auth.signOut({ scope: "local" });
  client.auth.dispose?.();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Batch-Ziel", exact: true })).toBeVisible();
  await expect(page.getByTestId(`deck-card-${existingCardId}`)).toHaveCount(0);
});

test("[Vertrag: ein Dateifeld ohne Formatauswahl und Terminalzustände] @beta-core die Dateiendung wählt den Import", async ({ page }) => {
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /^Import\b/ }).click();
  const importCreation = page.getByRole("region", { name: "Import" });
  await expect(importCreation.getByRole("heading", { name: "Karten importieren" })).toBeVisible();
  await expect(shellBackButton(page)).toHaveAttribute("aria-label", "Zurück zu Erstellen");
  await expect(importCreation.getByRole("button", { name: /^(APKG|Text|CSV|Excel\/Tabelle)$/ })).toHaveCount(0);
  await expect(importCreation.getByRole("textbox", { name: "Importinhalt" })).toHaveCount(0);
  await page.locator('input[type="file"][accept=".apkg,.colpkg,.txt,.csv,.tsv"]').setInputFiles({
    name: "kaputt.apkg",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("kein gueltiges apkg"),
  });
  await expect(page.getByTestId("apkg-file-progress").getByText("Fehlgeschlagen", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Andere Datei auswählen" })).toBeVisible();
});

test("[Vertrag: Text- und CSV-Import wie in Anki] @beta-core eine CSV-Datei mit Semikolon wird zu Karten", async ({ page }) => {
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /^Import\b/ }).click();
  await page.locator('input[type="file"][accept=".apkg,.colpkg,.txt,.csv,.tsv"]').setInputFiles({
    name: "Vokabeln.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Haus;house\n\"Baum; groß\";tree\nohne Rückseite;\n", "utf8"),
  });
  await expect(page.getByTestId("text-import-file")).toContainText("Vokabeln.csv");
  await expect(page.getByText("1 Zeile wird übersprungen")).toBeVisible();
  await page.getByRole("button", { name: "2 Karten importieren" }).click();
  await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible();
  await expect(page.getByText("2 Karten wurden aus „Vokabeln“ gespeichert.")).toBeVisible();
  const state = await readActiveAccountState(page);
  const deck = state.decks.find((candidate: Deck) => candidate.name === "Vokabeln");
  expect(deck.cards.map((card: { note: Note }) => card.note.content.fields.map((field) => field.html)).sort()).toEqual([["Baum; groß", "tree"], ["Haus", "house"]]);
});

test("[Vertrag: Importabschluss vor dem Sync] @beta-core Karten sind nach der lokalen Übernahme nutzbar, auch wenn der Medien-Upload scheitert", async ({ page }) => {
  await mainMenu(page).getByRole("button", { name: "Erstellen" }).click();
  await page.getByRole("button", { name: /^Import\b/ }).click();
  await page.locator('input[type="file"][accept=".apkg,.colpkg,.txt,.csv,.tsv"]').setInputFiles(MEDIA_APKG_FIXTURE);
  await expect(page.getByRole("button", { name: "Import übernehmen" })).toBeVisible({ timeout: 30_000 });
  await page.route("**/storage/v1/object/core-media/**", (route) => route.abort("failed"));
  await page.getByRole("button", { name: "Import übernehmen" }).click();
  await expect(page.getByRole("heading", { name: "Import erfolgreich" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Zum Stapel" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Jetzt lernen" })).toBeVisible();
});

test("[Vertrag: Ausfall des Kartenspeichers] eine Bewertung während des Ausfalls wird gespeichert, sobald er neu gestartet ist", async ({ page }) => {
  await page.goto(`/lernen?deck=${encodeURIComponent(DECK_IDS.target)}`);
  await page.getByTestId(`learn-deck-row-${DECK_IDS.target}`).getByRole("button", { name: /lernen$/ }).click();
  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  const worker = page.workers().find((candidate) => candidate.url().includes("replicaWorker"))!;
  const ended = worker.waitForEvent("close");
  await worker.evaluate(() => { setTimeout(() => { throw new Error("Absturz im Test"); }); });
  await ended;
  await page.getByRole("button", { name: /Bewertung Leicht/ }).click();
  await expect(page.getByRole("heading", { name: "Sitzung abgeschlossen" })).toBeVisible();

  const storedReps = async () => (await readActiveAccountState(page)).decks.find((deck: { id: string }) => deck.id === DECK_IDS.target)?.cards[0]?.study.reps;
  await expect.poll(storedReps, { timeout: 20_000 }).toBe(1);
  await page.reload();
  await expect.poll(storedReps).toBe(1);
});
