import { expect, test, type Page } from "@playwright/test";
import { readActiveAccountState, resetToFreshLocalState } from "./support/appState.ts";
import { e2eAuthStatePath } from "./support/e2eEnvironment.ts";
import { revealNavigation } from "./support/navigationMenu.ts";
import { stableId } from "#core/ids.ts";

const EUROPE_DECK_ID = stableId("deck_world_capitals_europa");

function mainMenu(page: Page) {
  return page.getByRole("navigation", { name: /Hauptmenü|Mobile Hauptnavigation/ }).filter({ visible: true });
}

async function planExam(page: Page, name: string) {
  await mainMenu(page).getByRole("button", { name: "Prüfung", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Prüfungen", exact: true })).toBeVisible();
  await page.getByTestId("exam-planning-screen").getByRole("button", { name: "Prüfung hinzufügen" }).first().click();
  const inspector = page.getByTestId("exam-plan-inspector");
  await inspector.getByRole("textbox", { name: "Name" }).fill(name);
  await inspector.getByRole("button", { name: "Weiter zum Lernstoff" }).click();
  const picker = inspector.getByRole("combobox", { name: /^Stapel wählen/ });
  await picker.click();
  await page.locator('[data-deck-select-content="true"]').getByRole("option", { name: /(^|\/ )Europa$/ }).click();
  await picker.click();
  await inspector.getByRole("button", { name: "Weiter zur Lernzeit" }).click();
  await inspector.getByRole("button", { name: "Lernplan ansehen" }).click();
  const feasibility = page.getByTestId("exam-plan-preview");
  await expect(feasibility.getByText("Karten", { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.getByTestId("exam-plan-editor").getByRole("button", { name: "Plan aktivieren" }).click();
}

test("Prüfungsplanung: globaler Bereich, Plan im Profil, heutige Einheit als Lernsitzung", async ({ page }) => {
  await resetToFreshLocalState(page);
  await planExam(page, "Geografie");

  const card = page.locator('[data-testid^="exam-card-exam"]');
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAccessibleName("Geografie: Prüfung öffnen");
  const today = page.getByTestId("exam-today");
  await expect(today.getByRole("button", { name: "Heutige Einheit lernen" })).toBeEnabled({ timeout: 20_000 });
  await expect(today.locator("[data-exam-block]").first()).toBeVisible();
  await expect(page.getByTestId("exam-calendar")).toBeVisible();
  await expect(page.getByTestId("exam-month-calendar")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nächster Monat", exact: true })).toBeVisible();
  expect(await page.getByTestId("exam-calendar").evaluate((calendar) => Boolean(calendar.compareDocumentPosition(document.querySelector("#exam-list-title")!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);

  const stored = await readActiveAccountState(page);
  const exams = stored.profile.schedulerPreferences.examPlanning.exams;
  expect(exams).toHaveLength(1);
  expect(exams[0]).toMatchObject({ name: "Geografie", status: "active", deckIds: [EUROPE_DECK_ID] });
  const europeSettings = stored.decks.find((deck: { id: string }) => deck.id === EUROPE_DECK_ID).deckSettings;

  await today.getByRole("button", { name: "Heutige Einheit lernen" }).click();
  await page.getByRole("button", { name: "Antwort anzeigen" }).click();
  await page.getByRole("button", { name: /Bewertung Gut/ }).click();
  await expect.poll(async () => (await readActiveAccountState(page)).decks.find((deck: { id: string }) => deck.id === EUROPE_DECK_ID).reviewEvents.length).toBe(1);
  const afterReview = await readActiveAccountState(page);
  expect(afterReview.decks.find((deck: { id: string }) => deck.id === EUROPE_DECK_ID).deckSettings, "die Prüfungssitzung ändert keine Stapeleinstellungen").toEqual(europeSettings);
  expect(afterReview.decks.some((deck: { id: string }) => deck.id === "exam-session"), "der Sitzungsstapel wird nicht gespeichert").toBe(false);

  await page.goBack();
  await expect(page.getByRole("heading", { name: "Prüfungen", exact: true })).toBeVisible();
  await mainMenu(page).getByRole("button", { name: "Heute" }).click();
  await expect(page.getByTestId("dashboard-exam-unit").getByRole("button", { name: "Heutige Einheit lernen" })).toBeVisible();

  await page.reload();
  await mainMenu(page).getByRole("button", { name: "Prüfung", exact: true }).click();
  await card.click();
  const examPage = page.locator('[data-testid^="exam-page-exam"]');
  await expect(examPage.getByRole("heading", { name: "Geografie" })).toBeFocused();
  await examPage.getByRole("button", { name: "Pausieren" }).click();
  await page.getByRole("dialog", { name: "Prüfung pausieren?" }).getByRole("button", { name: "Pausieren", exact: true }).click();
  await expect(examPage).toHaveAttribute("data-status", "paused");
  await examPage.getByRole("button", { name: "Prüfungen", exact: true }).click();
  await expect(card).toBeFocused();
  await expect(card).toHaveAttribute("data-status", "paused");
  await expect(page.getByTestId("exam-today")).toHaveCount(0);
  // Focusing the poster scrolled the page, which collapses the header.
  await revealNavigation(page);
  await mainMenu(page).getByRole("button", { name: "Heute" }).click();
  await expect(page.getByTestId("dashboard-exam-unit")).toHaveCount(0);
});

test("Prüfungskarte bearbeitet inline, schützt Entwürfe und stellt gelöschte Pläne wieder her", async ({ page }) => {
  await resetToFreshLocalState(page);
  await planExam(page, "Geografie");
  const card = page.locator('[data-testid^="exam-card-exam"]').first();
  await expect(card.getByRole("button", { name: "Bearbeiten", exact: true })).toHaveCount(0);
  await card.click();
  const examPage = page.locator('[data-testid^="exam-page-exam"]');
  await expect(examPage.getByRole("term")).toHaveText(["Gefestigt", "Gesehen", "Neu"]);
  await expect(examPage.getByText(/Geschätzte Abrufsicherheit|keine Aussage über sichere Beherrschung/)).toHaveCount(0);
  await examPage.getByRole("button", { name: "Farbe der Prüfung ändern", exact: true }).click();
  await page.getByRole("slider", { name: "Farbkreis: links und rechts ändern den Farbton, oben und unten die Intensität" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await readActiveAccountState(page)).profile.schedulerPreferences.examPlanning.exams[0].color).toMatch(/^#[0-9a-f]{6}$/);
  await examPage.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const editor = examPage.getByTestId("exam-plan-editor");
  await expect(editor).toHaveAttribute("data-embedded", "true");
  await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Europa");
  await editor.getByRole("button", { name: "Prüfungsfarbe auswählen", exact: true }).click();
  const wheel = page.getByRole("slider", { name: "Farbkreis: links und rechts ändern den Farbton, oben und unten die Intensität" });
  await wheel.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await editor.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await page.getByRole("dialog", { name: "Änderungen verwerfen?" }).getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(editor.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Europa");
  await expect(editor.getByTestId("exam-plan-preview").getByText("Karten", { exact: true })).toBeVisible({ timeout: 20_000 });
  await editor.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(examPage.getByRole("heading", { name: "Europa" })).toBeVisible();
  const beforeDelete = (await readActiveAccountState(page)).profile.schedulerPreferences.examPlanning;
  expect(beforeDelete.exams[0].color).toMatch(/^#[0-9a-f]{6}$/);
  await examPage.getByRole("button", { name: "Löschen", exact: true }).click();
  await page.getByRole("dialog", { name: "Prüfung löschen?" }).getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(card).toHaveCount(0);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(card).toHaveCount(1);
  const restored = (await readActiveAccountState(page)).profile.schedulerPreferences.examPlanning;
  expect(restored.exams).toEqual(beforeDelete.exams);
  expect(restored.capacity).toEqual(beforeDelete.capacity);
  expect(restored.dailyTasks ?? []).toEqual(beforeDelete.dailyTasks ?? []);
});

test("Prüfungen bleiben auf dem Handy über die untere Navigation erreichbar", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await resetToFreshLocalState(page);
  const bottomNavigation = page.getByRole("navigation", { name: "Mobile Hauptnavigation" });
  for (const [index, label] of ["Heute", "Lernen", "Erstellen", "Prüfung", "Karten"].entries()) await expect(bottomNavigation.getByRole("button").nth(index)).toHaveAttribute("aria-label", label);
  await bottomNavigation.getByRole("button", { name: "Prüfung", exact: true }).click();
  await expect(page).toHaveURL(/\/pruefungen$/);
  await expect(page.getByRole("heading", { name: "Noch keine Prüfung geplant" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("Wochenkalender ändert und löscht ausgewählte Lernzeit direkt am Block und verschiebt sie per langem Touch mit Vibration", async ({ page }) => {
  await resetToFreshLocalState(page);
  await planExam(page, "Geografie");
  await page.getByRole("button", { name: "Woche", exact: true }).click();
  const calendar = page.getByTestId("exam-week-calendar");
  const day = calendar.locator('[data-week-day][aria-disabled="false"]').first();
  await day.focus();
  await page.keyboard.press("Enter");
  const block = calendar.locator("[data-week-block]").first();
  await expect(block).toHaveAttribute("aria-pressed", "true");
  await expect(block).toHaveAccessibleName(/08:00 bis 08:30/);
  const handle = calendar.getByRole("slider", { name: "Ende der Lernzeit ändern" });
  await expect(handle).toBeEnabled();
  await handle.focus();
  await page.keyboard.press("ArrowDown");
  await expect(block).toHaveAccessibleName(/08:00 bis 09:00/);
  await expect(handle).toBeEnabled();
  await page.keyboard.press("ArrowUp");
  await expect(block).toHaveAccessibleName(/08:00 bis 08:30/);
  await expect(handle).toBeEnabled();
  const grip = await handle.boundingBox();
  if (!grip) throw new Error("Ziehlasche ist nicht sichtbar");
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 32, { steps: 4 });
  await expect(block).toHaveAccessibleName(/08:00 bis 09:30/);
  await page.mouse.up();
  await expect(block).toHaveAccessibleName(/08:00 bis 09:30/);
  await calendar.getByRole("slider", { name: "Lernzeit verschieben" }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(block).toHaveAccessibleName(/08:30 bis 10:00/);
  await expect(calendar.getByRole("button", { name: "Lernzeit im Kalender löschen" })).toBeEnabled();
  await calendar.getByRole("button", { name: "Lernzeit im Kalender löschen" }).click();
  await expect(block).toHaveCount(0);
  await expect(calendar.getByRole("slider", { name: "Ende der Lernzeit ändern" })).toHaveCount(0);
  await expect(page.getByText("Ungespeicherte Kalenderänderungen", { exact: true })).toBeVisible();

  await day.focus();
  await page.keyboard.press("Enter");
  await expect(block).toHaveAccessibleName(/08:00 bis 08:30/);
  await page.evaluate(() => { const calls: unknown[] = []; Object.assign(window, { vibrations: calls }); navigator.vibrate = (pattern) => { calls.push(pattern); return true; }; });
  const box = await block.boundingBox();
  if (!box) throw new Error("Lernzeit ist nicht sichtbar");
  const touch = { pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: box.x + box.width / 2 };
  await block.dispatchEvent("pointerdown", { ...touch, clientY: box.y + 4 });
  await block.dispatchEvent("pointermove", { ...touch, clientY: box.y + 36 });
  await expect(block).toHaveAccessibleName(/08:00 bis 08:30/);
  await block.dispatchEvent("pointerup", { ...touch, clientY: box.y + 36 });
  await block.dispatchEvent("pointerdown", { ...touch, clientY: box.y + 4 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { vibrations: unknown[] }).vibrations.length)).toBe(1);
  await block.dispatchEvent("pointermove", { ...touch, clientY: box.y + 36 });
  await expect(block).toHaveAccessibleName(/09:00 bis 09:30/);
  await block.dispatchEvent("pointerup", { ...touch, clientY: box.y + 36 });
  await expect(block).toHaveAccessibleName(/09:00 bis 09:30/);
});

async function synchronized(page: Page) {
  await page.locator('[data-navigation-utilities="true"][data-sync-status="saved"]').first().waitFor({ state: "attached", timeout: 20_000 });
}

test("Zwei Geräte teilen Plan und Häkchen; offline startet die Einheit aus lokalen Karten; die Hauptnavigation schützt Entwürfe", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await resetToFreshLocalState(page);
  await planExam(page, "Geografie");
  const today = page.getByTestId("exam-today");
  await expect(today.getByRole("button", { name: "Heutige Einheit lernen" })).toBeEnabled({ timeout: 20_000 });
  const firstTask = today.locator('[data-exam-block="study"]').first().getByRole("checkbox");
  await firstTask.check();
  await expect(firstTask).toBeChecked();
  await synchronized(page);

  const second = await browser.newContext({ storageState: e2eAuthStatePath }), other = await second.newPage();
  try {
    await other.goto("/pruefungen");
    const otherCard = other.locator('[data-testid^="exam-card-exam"]');
    await expect(otherCard).toHaveAccessibleName("Geografie: Prüfung öffnen", { timeout: 20_000 });
    await expect(other.getByTestId("exam-today").locator('[data-exam-block="study"]').first().getByRole("checkbox")).toBeChecked({ timeout: 20_000 });
  } finally { await second.close(); }

  // Studying once online keeps the target cards on this device.
  await today.getByRole("button", { name: "Heutige Einheit lernen" }).click();
  await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
  // The card shows a moment before the session's history entry exists; Back in between would leave the exams.
  await expect(page).toHaveURL(/\/review/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Prüfungen", exact: true })).toBeVisible();

  await page.context().setOffline(true);
  try {
    await page.getByRole("button", { name: "Plan neu berechnen" }).click();
    await expect(today.getByText("Offline: zuletzt geplante Aufgaben", { exact: true })).toBeVisible();
    await expect(today.locator('[data-exam-block="study"]').first().getByRole("checkbox")).toBeEnabled();
    await today.getByRole("button", { name: "Heutige Einheit lernen" }).click();
    await expect(page.getByRole("button", { name: "Antwort anzeigen" })).toBeVisible();
    await expect(page).toHaveURL(/\/review/);
    await page.goBack();
  } finally { await page.context().setOffline(false); }
  await expect(today.getByText("Offline: zuletzt geplante Aufgaben", { exact: true })).toHaveCount(0, { timeout: 20_000 });

  const card = page.locator('[data-testid^="exam-card-exam"]').first();
  await card.click();
  const examPage = page.locator('[data-testid^="exam-page-exam"]');
  await examPage.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await examPage.getByRole("textbox", { name: "Name", exact: true }).fill("Europa");
  await revealNavigation(page);
  await mainMenu(page).getByRole("button", { name: "Heute" }).click();
  const leave = page.getByRole("dialog", { name: "Änderungen verwerfen?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Weiter bearbeiten" }).click();
  await expect(page).toHaveURL(/\/pruefungen$/);
  await expect(examPage.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Europa");
  await revealNavigation(page);
  await mainMenu(page).getByRole("button", { name: "Heute" }).click();
  await leave.getByRole("button", { name: "Verwerfen und verlassen" }).click();
  await expect(page).toHaveURL(/\/$|\/heute$/);
});
