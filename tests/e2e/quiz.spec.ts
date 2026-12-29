import { expect, test, type Locator, type Page } from "@playwright/test";

test.setTimeout(60_000);

async function openQuizzes(page: Page) {
  await page.goto("/docs/ui-elements.html?preview=quiz");
  const panel = page.getByTestId("deck-quiz-panel");
  await expect(panel.getByTestId("quiz-list")).toBeVisible();
  return panel;
}

test("Ein Durchgang fragt vor dem Verlassen nach, wertet offene Fragen als falsch und wiederholt nur die falschen", async ({ page }) => {
  const panel = await openQuizzes(page);
  await panel.getByRole("button", { name: "Auswertung von „Hauptstädte Europas“ öffnen", exact: true }).click();
  await expect(panel.getByText("6 von 8 richtig", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Quiz wiederholen", exact: true }).click();

  await panel.getByRole("button", { name: "Antwortoption B: Lissabon", exact: true }).click();
  await expect(panel.getByText("1 von 8 beantwortet", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Unterstapel", exact: true }).click();
  const leave = page.getByRole("dialog", { name: "Quiz verlassen?", exact: true });
  await expect(leave).toContainText("Deine Antwort geht verloren.");
  await leave.getByRole("button", { name: "Weitermachen", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Antwortoption B: Lissabon", exact: true })).toHaveAttribute("aria-pressed", "true");

  await panel.getByRole("button", { name: "Abgeben", exact: true }).click();
  await page.getByRole("dialog", { name: "7 Fragen sind noch offen", exact: true }).getByRole("button", { name: "Abgeben", exact: true }).click();
  await expect(panel.getByText("1 von 8 richtig", { exact: true })).toBeVisible();
  await expect(panel.getByRole("img", { name: "13 Prozent richtig", exact: true })).toBeVisible();

  await panel.getByRole("button", { name: "Nur falsche wiederholen", exact: true }).click();
  await expect(panel.getByText("0 von 7 beantwortet", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Alle Quizze", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Quiz „Hauptstädte Europas · nur falsche“ starten", exact: true })).toBeVisible();
});

test("Ein neues Quiz startet sofort; seine Fragen werden ohne Quelle als Karten übernommen", async ({ page }) => {
  const panel = await openQuizzes(page);
  await panel.getByRole("button", { name: "Quiz mit KI erstellen", exact: true }).click();
  await page.getByRole("group", { name: "Quiz mit KI erstellen", exact: true }).getByRole("button", { name: "Quiz erstellen", exact: true }).click();
  await expect(panel.getByText("0 von 8 beantwortet", { exact: true })).toBeVisible();
  await expect(panel.getByText("8 statt 10 Fragen erstellt.", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Alle Quizze", exact: true }).click();
  await expect(panel.getByText("8 statt 10 Fragen erstellt.", { exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Quiz „Welt-Hauptstädte“ starten", exact: true })).toBeVisible();

  await panel.getByRole("button", { name: "Auswertung von „Hauptstädte Europas“ öffnen", exact: true }).click();
  await panel.getByRole("button", { name: "Als Karten speichern", exact: true }).click();
  const proposals = panel.getByTestId("ai-source-proposals");
  await expect(proposals.getByTestId("ai-source-proposal")).toHaveCount(2);
  await expect(proposals).not.toContainText("Quelle");
  await expect(proposals).not.toContainText("Kartenvorschläge");
  await proposals.getByRole("button", { name: "2 Vorschläge übernehmen", exact: true }).click();
  await expect(page.getByText(/2 Karten in „.+“ gespeichert\./)).toBeVisible();
  await expect(panel.getByText("6 von 8 richtig", { exact: true })).toBeVisible();
});

test("Die Erstellung läuft bei einem Reiterwechsel weiter: Der Reiter zeigt sie, eine Meldung öffnet das fertige Quiz", async ({ page }) => {
  const panel = await openQuizzes(page);
  await panel.getByRole("button", { name: "Quiz mit KI erstellen", exact: true }).click();
  await page.getByRole("group", { name: "Quiz mit KI erstellen", exact: true }).getByRole("button", { name: "Quiz erstellen", exact: true }).click();
  await page.getByRole("tab", { name: "Unterstapel", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Quiz , wird erstellt" })).toBeVisible();
  await expect(page.getByText("Das Quiz zu „Welt-Hauptstädte“ ist fertig.", { exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Quiz", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Öffnen", exact: true }).click();
  await expect(panel.getByText("0 von 8 beantwortet", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Alle Quizze", exact: true }).click();
  await expect(panel.getByRole("button", { name: "Quiz „Welt-Hauptstädte“ starten", exact: true })).toBeVisible();
});

test("Ein wieder geöffneter Reiter zeigt den laufenden Auftrag und kann ihn abbrechen", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=quiz&state=erstellung");
  const panel = page.getByTestId("deck-quiz-panel"), form = page.getByRole("group", { name: "Quiz mit KI erstellen", exact: true });
  await expect(form).toContainText("Quiz wird erstellt …");
  await page.getByRole("tab", { name: "Unterstapel", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole("tab", { name: "Quiz , wird erstellt" }).click();
  await expect(form).toContainText("Quiz wird erstellt …");
  await form.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(form.getByRole("button", { name: "Quiz erstellen", exact: true })).toBeEnabled();
});

test("Zusammenfassung und Mindmap entstehen auch bei geschlossenem Reiter und erscheinen beim Öffnen", async ({ page }) => {
  await openQuizzes(page);
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  await tab("Mind Map").click();
  // Both at once: on a slow machine the demo would be done before the tab closes.
  const startAndLeave = async (start: Locator) => {
    const other = await tab("Unterstapel").elementHandle();
    await start.evaluate((button: HTMLElement, next) => { button.click(); (next as HTMLElement).click(); }, other);
  };
  await startAndLeave(page.getByRole("button", { name: "Zusammenfassung und Mindmap erstellen", exact: true }));
  await page.getByText("Die Mindmap zu „Welt-Hauptstädte“ ist fertig.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Öffnen", exact: true }).click();
  await expect(page.getByTestId("mindmap-node").first()).toBeVisible();
  await expect(page.getByTestId("deck-mindmaps-panel").getByRole("status").filter({ hasText: /^Gespeichert$/ })).toBeAttached();

  await tab("Zusammenfassungen").click();
  const summaries = page.getByTestId("deck-summaries-panel");
  await expect(summaries.getByTestId("summary-list").getByRole("button", { name: /öffnen$/ })).toHaveCount(1);
  await summaries.getByRole("button", { name: "Zusammenfassung mit KI erstellen", exact: true }).click();
  await startAndLeave(summaries.getByRole("button", { name: "Mit KI erstellen", exact: true }));
  await page.getByText("Die Zusammenfassung zu „Welt-Hauptstädte“ ist fertig.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Öffnen", exact: true }).click();
  await expect(summaries.getByRole("textbox", { name: "Zusammenfassung bearbeiten", exact: true })).toBeVisible();
  await expect(summaries.getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
});
