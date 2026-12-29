import { test, expect, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { matrixThemes, matrixViewports, VISUAL_MATRIX_VIEWPORTS, visualOutput } from "./support/visualMatrix.ts";

test.setTimeout(60_000);

test.beforeEach(async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=cards");
  await page.getByLabel("Katalog durchsuchen", { exact: true }).fill("Kartenbausteine");
  await expect(page.locator('[data-note-demo="typed"] input')).toBeVisible();
});

test("Kartenbausteine: Eintippen deckt mit Enter auf und vergleicht Zeichen", async ({ page }) => {
  const demo = page.locator('[data-note-demo="typed"]');
  await demo.getByLabel("Antwort eingeben").fill("Hertz");
  await demo.getByLabel("Antwort eingeben").press("Enter");
  await expect(demo.getByLabel("Antwort eingeben")).toHaveCount(0);
  const comparison = demo.frameLocator('iframe[title="Antwort"]').locator(".core-typed-comparison");
  await expect(comparison).toContainText("Deine Antwort Hertz");
  await expect(comparison).toContainText("Richtig Herz");
  await expect(comparison.locator(".typed-wrong")).toHaveText("t");
  await demo.getByRole("button", { name: "Zurücksetzen", exact: true }).click();
  await expect(demo.getByLabel("Antwort eingeben")).toHaveValue("");
});

test("Kartenbausteine: Eine Anki-Vorlage mit Eintippen fragt die Lücke ab und vergleicht unter dem ganzen Satz", async ({ page }) => {
  const demo = page.locator('[data-note-demo="typed-cloze"]');
  const plain = page.locator('[data-note-demo="cloze"]');
  const input = demo.getByLabel("Antwort eingeben");
  const question = demo.frameLocator('iframe[title="Frage"]').locator("body");
  const answer = demo.frameLocator('iframe[title="Aufgedeckte Karte"]').locator("body");
  const comparison = answer.locator(".core-typed-comparison");

  // The plain cloze has its answer loaded unseen by now; the typed one must not hold it anywhere.
  await expect(plain.locator("iframe")).toHaveCount(2);
  await expect(plain.locator("input")).toHaveCount(0);
  await expect(input).toBeVisible();
  await expect(demo.locator("iframe")).toHaveCount(1);
  await expect(question).toContainText("Die Hauptstadt von Portugal ist");
  await expect(question).not.toContainText("Lissabon");
  expect(await demo.evaluate((element) => element.outerHTML)).not.toContain("Lissabon");
  const [frame, field] = await Promise.all([demo.locator('iframe[title="Frage"]').boundingBox(), input.boundingBox()]);
  expect(field!.y).toBeGreaterThanOrEqual(frame!.y + frame!.height);

  await input.fill("Lissbon");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(demo.locator("iframe")).toHaveCount(1);
  await expect(answer).toContainText("Die Hauptstadt von Portugal ist");
  await expect(answer.locator(".core-active-cloze")).toHaveText("Lissabon");
  await expect(comparison).toHaveCount(1);
  await expect(comparison).toContainText("Deine Antwort Lissbon");
  await expect(comparison).toContainText("Richtig Lissabon");
  await expect(comparison.locator(".typed-missing")).toHaveText("a");

  await demo.getByRole("button", { name: "Zurücksetzen", exact: true }).click();
  await expect(input).toHaveValue("");
  await demo.getByRole("button", { name: "Aufdecken", exact: true }).click();
  await expect(comparison).toContainText("Keine Eingabe");

  await demo.getByRole("button", { name: "Vorschau", exact: true }).click();
  await input.fill("Lissabon");
  await input.press("Enter");
  await expect(comparison).toHaveAttribute("data-correct", "true");
  await expect(comparison).not.toContainText("Deine Antwort");
});

test("Lernmodus: Die Lücke zum Eintippen lädt ohne Lösung vor und beginnt jede Wiederholung leer", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async (host) => (await import(host)).mountTypedClozeReview(), cardHost);
  const content = page.getByTestId("study-card-content");
  const input = content.getByLabel("Antwort eingeben");
  const next = content.locator('iframe[title="Nächste Karte"]');
  const answer = content.frameLocator('iframe[title="Aufgedeckte Karte"]:not([aria-hidden="true"] *)').locator("body");
  const comparison = answer.locator(".core-typed-comparison");

  await expect(content.frameLocator('iframe[title="Frage"]').locator("body")).toContainText("Spanien");
  await expect(next).toHaveCount(1);
  await expect(next.contentFrame().locator("body")).toContainText("Portugal");
  await expect(next.contentFrame().locator("body")).not.toContainText("Lissabon");
  await expect(input).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(answer.locator(".core-active-cloze")).toHaveText("Madrid");
  await expect(comparison).toHaveCount(0);
  await page.keyboard.press("4");

  await input.fill("Lissbon");
  // Only reveals: the card stays until it is rated.
  await input.press("Enter");
  await expect(comparison).toContainText("Deine Antwort Lissbon");
  await page.keyboard.press("1");

  // The only card left comes back at once and keeps its place on screen, but not what was typed.
  await expect(input).toHaveValue("");
  await expect(content.locator("iframe")).toHaveCount(1);
  await expect(content.frameLocator('iframe[title="Frage"]').locator("body")).not.toContainText("Lissabon");
  await input.fill("Lissabon");
  await input.press("Enter");
  await expect(comparison).toHaveAttribute("data-correct", "true");
  await expect(comparison).not.toContainText("Lissbon");
});

test("Kartenbausteine: Single, Multiple und Kprim prüfen unterschiedliche Antwortregeln", async ({ page }) => {
  const single = page.locator('[data-note-demo="single"]');
  await single.getByRole("button", { name: "Antwortoption A: Das Herz pumpt Blut.", exact: true }).click();
  await expect(single.getByRole("button", { name: "Antwortoption A: Das Herz pumpt Blut. (richtig)", exact: true })).toHaveAttribute("data-tone", "correct");
  await single.getByRole("button", { name: "Zurücksetzen", exact: true }).click();
  await single.getByRole("button", { name: "Antwortoption B: Die Lunge produziert Blut.", exact: true }).click();
  await expect(single.getByRole("button", { name: "Antwortoption A: Das Herz pumpt Blut. (richtig, nicht gewählt)", exact: true })).toHaveAttribute("data-tone", "missed");
  await expect(single.getByRole("button", { name: "Antwortoption B: Die Lunge produziert Blut. (falsch gewählt)", exact: true })).toHaveAttribute("data-tone", "wrong");
  const multiple = page.locator('[data-note-demo="multiple"]');
  await multiple.getByRole("button", { name: "Antwortoption A: Das Herz pumpt Blut.", exact: true }).click();
  await multiple.getByRole("button", { name: "Antwortoption C: Blut transportiert Sauerstoff.", exact: true }).click();
  await multiple.getByRole("button", { name: "Aufdecken", exact: true }).click();
  await expect(multiple.locator('[data-tone="correct"]')).toHaveCount(2);
  const kprim = page.locator('[data-note-demo="kprim"]');
  for (let index = 0; index < 4; index += 1) await kprim.getByRole("radiogroup", { name: `Aussage ${"ABCD"[index]}`, exact: true }).getByRole("radio", { name: index % 2 === 0 ? "Richtig" : "Falsch", exact: true }).click();
  await kprim.getByRole("button", { name: "Aufdecken", exact: true }).click();
  await expect(kprim.locator('[data-tone="correct"]')).toHaveCount(4);
  await expect(kprim.getByRole("radiogroup", { name: "Aussage A", exact: true }).getByRole("radio", { name: "Richtig", exact: true })).toBeDisabled();
  await expect(kprim.getByText("Lösung: falsch", { exact: true })).toHaveCount(2);
});

test("Kartenbausteine: Kprim-Aussagen lassen sich mit Tab und Pfeiltasten beurteilen", async ({ page }) => {
  const kprim = page.locator('[data-note-demo="kprim"]');
  const verdict = (statement: string, name: string) => kprim.getByRole("radiogroup", { name: `Aussage ${statement}`, exact: true }).getByRole("radio", { name, exact: true });
  await verdict("A", "Richtig").focus();
  await page.keyboard.press("Space");
  await expect(verdict("A", "Richtig")).toBeChecked();
  await page.keyboard.press("ArrowRight");
  await expect(verdict("A", "Falsch")).toBeFocused();
  await expect(verdict("A", "Falsch")).toBeChecked();
  await expect(verdict("A", "Richtig")).not.toBeChecked();
  await page.keyboard.press("Tab");
  await expect(verdict("B", "Richtig")).toBeFocused();
  await expect(verdict("B", "Richtig")).not.toBeChecked();
});

test("Nur üben: Tasten im Tonmenü decken keine Karte auf, bewerten und beenden die Übung nicht", { tag: "@chromium" }, async ({ page }) => {
  const src = await page.locator('[data-note-demo="rich-media"] audio').evaluate((audio: HTMLAudioElement) => audio.src || audio.querySelector("source")!.src);
  await page.goto("/");
  await page.evaluate(async ({ host, src }) => (await import(host)).mountSoundPractice(src), {
    host: `/@fs/${path.resolve("tests/e2e/support/cardPreviewHost.tsx").replaceAll("\\", "/")}`, src,
  });
  const practice = page.getByTestId("hit-practice");
  const card = page.getByTestId("hit-practice-card");
  const menu = page.getByRole("dialog", { name: "Weitere Tonoptionen", exact: true });
  for (const side of ["Frage", "Antwort"]) {
    await practice.getByRole("button", { name: "Weitere Tonoptionen" }).click();
    await expect(menu).toBeFocused();
    await page.keyboard.press("Space");
    await page.keyboard.press("3");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(card).toHaveAccessibleName(side);
    await practice.focus();
    await page.keyboard.press(side === "Frage" ? "Space" : "Escape");
  }
  await expect(practice).toHaveCount(0);
});

test("Lernmodus: angeklickte Tonmenüs bleiben offen und bedienbar, andere Tonknöpfe geben den Fokus an die Karte zurück", { tag: "@chromium" }, async ({ page }) => {
  const src = await page.locator('[data-note-demo="rich-media"] audio').evaluate((audio: HTMLAudioElement) => audio.src || audio.querySelector("source")!.src);
  // The app's own start: it sets when effects run after a click, and with it whether the menu sees the focus move.
  await page.goto("/");
  await page.evaluate(async ({ host, src }) => (await import(host)).mountSoundReview(src), {
    host: `/@fs/${path.resolve("tests/e2e/support/cardPreviewHost.tsx").replaceAll("\\", "/")}`, src,
  });
  const card = page.getByTestId("study-card-content");
  const audio = card.locator("audio").first();
  const volume = page.getByRole("dialog", { name: /^Lautstärke(, stumm)?$/ });
  const options = page.getByRole("dialog", { name: "Weitere Tonoptionen", exact: true });
  for (const side of ["Frage", "Antwort"]) {
    await expect(card).toHaveAccessibleName(side);
    await card.getByRole("button", { name: "Lautstärke", exact: true }).click();
    await expect(volume).toBeFocused();
    const mute = volume.getByRole("switch", { name: "Stumm", exact: true });
    await mute.click();
    await expect(mute).toBeChecked();
    await mute.click();
    await page.keyboard.press("Escape");
    await expect(volume).toHaveCount(0);

    await card.getByRole("button", { name: "Weitere Tonoptionen", exact: true }).click();
    await expect(options).toBeFocused();
    await options.getByRole("button", { name: "1,5×", exact: true }).click();
    expect(await audio.evaluate((element: HTMLMediaElement) => element.playbackRate)).toBe(1.5);
    await page.keyboard.press("Escape");
    await expect(options).toHaveCount(0);
    await expect(card).toHaveAccessibleName(side);

    await card.getByRole("button", { name: "Ton abspielen", exact: true }).click();
    await expect(card).toBeFocused();
    if (side === "Frage") await page.keyboard.press("Space");
  }
});

const cardHost = `/@fs/${path.resolve("tests/e2e/support/cardPreviewHost.tsx").replaceAll("\\", "/")}`;

/** The review with three cards with sounds: what has started so far, and what still plays. */
async function soundSession(page: Page, autoplaySounds: boolean) {
  await page.goto("/");
  await page.evaluate(async ({ host, autoplaySounds }) => (await import(host)).mountSoundSession(autoplaySounds), { host: cardHost, autoplaySounds });
  const card = page.getByTestId("study-card-content");
  return {
    card,
    shows: (text: string) => expect(card.locator("iframe:not([aria-hidden] *)").last().contentFrame().locator("body")).toContainText(text),
    started: () => page.evaluate(() => (window as unknown as { soundLog: string[] }).soundLog.join(" ")),
    playing: () => page.evaluate(() => [...document.querySelectorAll("audio")].filter((audio) => !audio.paused).length),
  };
}

test("Lernmodus: Ohne die Einstellung beginnt kein Ton, eingeschaltet erst mit der nächsten Seite", { tag: "@chromium" }, async ({ page }) => {
  const { card, shows, started, playing } = await soundSession(page, false);
  await shows("Erste Karte");
  await expect(card.getByRole("button", { name: "Ton abspielen", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Lerneinstellungen", exact: true }).click();
  const autoplay = page.getByRole("switch", { name: "Töne automatisch abspielen", exact: true });
  await expect(autoplay).not.toBeChecked();
  await autoplay.click();
  await expect(autoplay).toBeChecked();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  expect(await started()).toBe("");
  await page.keyboard.press("Space");
  // The answer brings the question's sound again, which had its turn.
  await expect.poll(started).toBe("b");
  await page.getByRole("button", { name: "Lerneinstellungen", exact: true }).click();
  await autoplay.click();
  expect(await playing()).toBe(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("3");
  await shows("Zweite");
  await page.keyboard.press("Space");
  await expect(card).toHaveAccessibleName("Antwort");
  await page.waitForTimeout(400);
  expect(await started()).toBe("b");
  await card.getByRole("button", { name: "Ton abspielen", exact: true }).click();
  await expect.poll(started).toBe("b c");
});

test("Lernmodus: Töne beginnen mit ihrer Seite, nacheinander, ohne Wiederholung und enden mit ihr", { tag: "@chromium" }, async ({ page }) => {
  const { card, shows, started, playing } = await soundSession(page, true);
  await expect.poll(started).toBe("a");
  await expect(card.getByRole("button", { name: "Ton anhalten", exact: true })).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect.poll(started).toBe("a b");
  expect(await playing()).toBe(1);

  await page.keyboard.press("4");
  await expect.poll(started).toBe("a b c");
  expect(await playing()).toBe(1);
  // One frame that turns to its back and shows the same sound again.
  await page.keyboard.press("Space");
  await expect(card).toHaveAccessibleName("Antwort");
  await expect.poll(playing).toBe(0);
  await page.waitForTimeout(400);
  expect(await started()).toBe("a b c");

  await page.keyboard.press("4");
  await shows("Dritte Karte");
  await page.waitForTimeout(400);
  expect(await started()).toBe("a b c");
  const hint = card.locator("iframe:not([aria-hidden] *)").contentFrame().getByText("Tipp", { exact: true });
  await hint.click();
  await expect.poll(started).toBe("a b c tipp");
  await hint.click();
  await expect.poll(playing).toBe(0);
  await hint.click();
  await expect(card.getByRole("button", { name: "Ton abspielen", exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await started()).toBe("a b c tipp");
  await hint.click();
  await page.getByRole("button", { name: "Antwort anzeigen", exact: true }).click();
  await expect.poll(started).toBe("a b c tipp d e");
  await expect.poll(playing).toBe(0);

  // The last card comes again at once: a showing of its own.
  await page.keyboard.press("1");
  await expect(card).toHaveAccessibleName("Frage");
  await page.keyboard.press("Space");
  await expect.poll(started).toBe("a b c tipp d e d e");
});

test("Lernmodus: Angehaltene und vom Browser gesperrte Töne bleiben still, von Hand spielen sie", { tag: "@chromium" }, async ({ page }) => {
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    const state = Object.assign(window, { blocked: true, attempts: 0 });
    HTMLMediaElement.prototype.play = function () {
      state.attempts += 1;
      return state.blocked ? Promise.reject(new DOMException("blocked", "NotAllowedError")) : play.call(this);
    };
  });
  const { card, started, playing } = await soundSession(page, true);
  const attempts = () => page.evaluate(() => (window as unknown as { attempts: number }).attempts);
  await expect.poll(attempts).toBe(1);
  await page.waitForTimeout(400);
  expect(await attempts()).toBe(1);
  await expect(card.getByText("Ton lässt sich nicht abspielen")).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { blocked: false }));
  await card.getByRole("button", { name: "Ton abspielen", exact: true }).click();
  await expect.poll(started).toBe("a");

  for (const key of ["Space", "3", "Space", "3", "Space"]) { await page.keyboard.press(key); await page.waitForTimeout(100); }
  await expect.poll(started).toMatch(/ d$/);
  await card.getByRole("button", { name: "Ton anhalten", exact: true }).click();
  await page.waitForTimeout(700);
  expect(await started()).toMatch(/ d$/);
  expect(await playing()).toBe(0);
});

test("Kartenvorschau: Kprim fluchtet mit dem Kartentext und behält seine Pfeiltasten", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.evaluate(async (host) => (await import(host)).mountKprimPreview(), `/@fs/${path.resolve("tests/e2e/support/cardPreviewHost.tsx").replaceAll("\\", "/")}`);
  const dialog = page.getByRole("dialog", { name: "Kartenvorschau", exact: true });
  const statement = dialog.getByRole("radiogroup", { name: "Aussage A", exact: true });
  await expect(dialog.frameLocator('iframe[title="Frage"]').locator("body")).toContainText("Welche Aussagen stimmen?");
  const text = await dialog.frameLocator('iframe[title="Frage"]').locator("body").evaluate((body) => parseFloat(getComputedStyle(body).paddingLeft));
  const [frame, option] = await Promise.all([dialog.locator('iframe[title="Frage"]').boundingBox(), dialog.locator(".core-kprim-option").first().boundingBox()]);
  expect(text).toBeGreaterThan(0);
  expect(option!.x - frame!.x).toBeCloseTo(text, 0);
  expect(frame!.x + frame!.width - option!.x - option!.width).toBeCloseTo(text, 0);
  await statement.getByRole("radio", { name: "Richtig", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(statement.getByRole("radio", { name: "Falsch", exact: true })).toBeChecked();
  await expect(dialog.getByTestId("card-preview-position")).toContainText("Karte 1 von 2");
  await dialog.getByTestId("card-preview-stage").focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByTestId("card-preview-position")).toContainText("Karte 2 von 2");
});

test("Bildverdeckung: Übrige Masken lassen sich erst hinten aus- und wieder einblenden, dauerhafte nie", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const mount = (count: number) => page.evaluate(async ({ host, count }) => (await import(host)).mountOcclusionReview("light", count), {
    host: `/@fs/${path.resolve("tests/e2e/support/cardPreviewHost.tsx").replaceAll("\\", "/")}`, count,
  });
  await mount(3);
  const hide = page.getByRole("button", { name: "Übrige Masken ausblenden", exact: true });
  const show = page.getByRole("button", { name: "Übrige Masken einblenden", exact: true });
  const either = page.getByRole("button", { name: /^Übrige Masken/ });
  const answer = page.frameLocator('iframe[title="Aufgedeckte Karte"]:not([aria-hidden="true"] *)');
  const rest = answer.locator(".mask-rest");
  const permanent = answer.locator(".mask-muted:not(.mask-rest)");
  const covered = async (visible: boolean) => {
    await expect(rest).toHaveCount(2);
    for (const mask of await rest.all()) await expect(mask).toHaveCSS("visibility", visible ? "visible" : "hidden");
    await expect(permanent).toHaveCount(1);
    await expect(permanent).toHaveCSS("visibility", "visible");
    await expect(answer.locator(".mask-outline")).toHaveCSS("visibility", "visible");
    await expect(answer.locator(".mask-label")).toHaveCSS("visibility", "visible");
  };

  for (const title of ["Erstes Bild", "Zweites Bild"]) {
    const question = page.frameLocator('iframe[title="Frage"]');
    await expect(question.locator("body")).toContainText(title);
    await expect(question.locator(".mask-muted")).toHaveCount(3);
    await expect(question.locator(".mask-rest")).toHaveCount(0);
    await expect(either).toHaveCount(0);
    await page.keyboard.press("Space");
    // The card before left its masks off: this one starts with all of them.
    await covered(true);
    const height = await page.locator('iframe[title="Aufgedeckte Karte"]').evaluate((frame) => frame.clientHeight);
    const [frame, button] = await Promise.all([page.locator('iframe[title="Aufgedeckte Karte"]').boundingBox(), hide.boundingBox()]);
    expect(button!.y).toBeGreaterThanOrEqual(frame!.y + frame!.height);
    await hide.focus();
    await page.keyboard.press("Space");
    await expect(show).toBeFocused();
    await covered(false);
    await page.keyboard.press("Enter");
    await expect(hide).toBeFocused();
    await covered(true);
    await hide.click();
    await covered(false);
    expect(await page.locator('iframe[title="Aufgedeckte Karte"]').evaluate((frame) => frame.clientHeight)).toBe(height);
    // A new theme draws the card anew, which must not cover it by itself.
    await page.evaluate(() => { document.documentElement.dataset.coreTheme = document.documentElement.dataset.coreTheme === "dark" ? "light" : "dark"; });
    await covered(false);
    await page.keyboard.press("3");
  }
  await expect(page.frameLocator('iframe[title="Frage"]').locator("body")).toContainText("Drittes Bild");
  await page.keyboard.press("Space");
  await expect(permanent).toHaveCount(1);
  await expect(either).toHaveCount(0);

  // The only card comes back at once and keeps its place on screen, but not what was shown.
  await page.goto("/");
  await mount(1);
  await expect(page.frameLocator('iframe[title="Frage"]').locator(".mask-target")).toHaveCount(1);
  await page.keyboard.press("Space");
  await hide.click();
  await covered(false);
  await page.keyboard.press("1");
  await expect(either).toHaveCount(0);
  await expect(page.frameLocator('iframe[title="Frage"]').locator(".mask-target")).toHaveCount(1);
  await page.keyboard.press("Space");
  await expect(hide).toBeVisible();
  await covered(true);
});

test("Kartenvorschau: Eine zu lange Karte ist vom Anfang der Frage bis zur letzten Option erreichbar", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async ({ host, options }) => (await import(host)).mountKprimPreview(options), {
    host: `/@fs/${path.resolve("tests/e2e/support/cardPreviewHost.tsx").replaceAll("\\", "/")}`,
    options: Array.from({ length: 8 }, (_, index) => `Aussage ${index + 1}: Natrium ist das häufigste Kation im Extrazellularraum.`),
  });
  const dialog = page.getByRole("dialog", { name: "Kartenvorschau", exact: true });
  const stage = dialog.getByTestId("card-preview-stage");
  for (const [side, title] of [["Vorderseite", "Frage"], ["Rückseite", "Aufgedeckte Karte"]]) {
    await dialog.getByRole("button", { name: side, exact: true }).click();
    await expect(dialog.frameLocator(`iframe[title="${title}"]`).locator("body")).toContainText("Welche Aussagen stimmen?");
    // 720 × 450 is 1440 × 900 at 200 percent zoom.
    for (const [width, height] of [[320, 720], [360, 800], [390, 844], [1280, 720], [720, 450]]) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => stage.evaluate((element) => {
        const scroller = element.parentElement!;
        const view = scroller.getBoundingClientRect();
        scroller.scrollTop = 0;
        const start = element.querySelector("iframe")!.getBoundingClientRect().top - view.top;
        scroller.scrollTop = scroller.scrollHeight;
        const end = view.bottom - [...element.querySelectorAll(".core-kprim-option")].at(-1)!.getBoundingClientRect().bottom;
        return { scrolls: scroller.scrollHeight > scroller.clientHeight, start: start >= 0, end: end >= 0 };
      }), `${side} bei ${width} × ${height}`).toEqual({ scrolls: true, start: true, end: true });
    }
  }
});

test("Kartenbausteine: Hinweise, einmalige Antwort, Script-Sperre und Textauswahl ohne Einblendung", async ({ page }) => {
  const demo = page.locator('[data-note-demo="roles"]');
  const frame = demo.frameLocator('iframe[title="Frage"]');
  await expect(frame.locator("details")).not.toHaveAttribute("open");
  await frame.locator("summary").focus();
  await frame.locator("summary").press("Enter");
  await expect(frame.locator("details")).toHaveAttribute("open");
  await demo.getByRole("button", { name: "Aufdecken", exact: true }).click();
  await expect(frame.locator("details")).toHaveAttribute("open");
  const answer = demo.frameLocator('iframe[title="Antwort"]');
  await expect(answer.locator("body")).toContainText("Insulin");
  await expect(answer.locator("body")).not.toContainText("Welches Hormon");
  await expect(answer.locator("hr")).toHaveCount(1);
  await expect(answer.locator("hr")).toHaveCSS("height", "2px");
  const separatorWidth = await answer.locator("hr").evaluate((element) => {
    const bodyStyle = getComputedStyle(element.ownerDocument.body);
    return { actual: element.getBoundingClientRect().width, expected: element.ownerDocument.body.clientWidth - parseFloat(bodyStyle.paddingLeft) - parseFloat(bodyStyle.paddingRight) };
  });
  expect(Math.abs(separatorWidth.actual - separatorWidth.expected)).toBeLessThan(1);
  await expect(answer.locator("script")).toHaveCount(0);
  await expect(answer.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute("content", /script-src 'none'/);
  const controls = await demo.locator("button").count();
  await answer.locator("body").evaluate((body) => {
    const text = body.querySelector(".core-note-field")!.firstChild!;
    const range = body.ownerDocument.createRange();
    range.selectNodeContents(text);
    const selection = body.ownerDocument.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await page.waitForTimeout(300);
  await expect(demo.locator("button")).toHaveCount(controls);
});

test("Kartenbausteine: KaTeX lädt eingebettete Schriften, Diagnosen erst auf ihrer Seite", async ({ page }) => {
  const demo = page.locator('[data-note-demo="math"]');
  const question = demo.frameLocator('iframe[title="Frage"]');
  await expect(question.locator(".katex")).toHaveCount(4);
  await expect.poll(() => question.locator("html").evaluate(async (root) => {
    const faces = await Promise.all(['16px "KaTeX_Math"', '16px "Manrope Variable"'].map((font) => root.ownerDocument.fonts.load(font, "x")));
    return faces.every((loaded) => loaded.some((face) => face.status === "loaded"));
  })).toBe(true);
  await expect.poll(() => question.locator("style").textContent()).not.toContain("url(fonts/");
  await expect(demo.getByText("Diese Formel kann CoRe nicht anzeigen.", { exact: true })).toHaveCount(0);
  await demo.getByRole("button", { name: "Aufdecken", exact: true }).click();
  await expect(demo.getByText("Diese Formel kann CoRe nicht anzeigen.", { exact: true })).toBeVisible();
  await expect(demo.frameLocator('iframe[title="Antwort"]').locator("code")).toContainText("\\frac{1}{2");
  await expect(demo.frameLocator('iframe[title="Antwort"]').locator(".core-math svg")).toHaveCount(1);
  const richChoice = page.locator('[data-note-demo="choice-rich"]');
  await expect(richChoice.locator(".katex math mfrac")).toHaveCount(1);
  await expect(richChoice.locator(".katex .vlist").first()).toHaveAttribute("style", /height:/);
  await expect(richChoice.getByRole("img", { name: "Schematisches Herz" })).toBeVisible();
  const occlusion = page.locator('[data-note-demo="occlusion-one"]');
  await occlusion.getByRole("combobox", { name: "Abfrage", exact: true }).click();
  await page.getByRole("option", { name: "Maske 2", exact: true }).click();
  await occlusion.getByRole("button", { name: "Aufdecken", exact: true }).click();
  await expect(occlusion.frameLocator('iframe[title="Aufgedeckte Karte"]').locator("polygon.mask-outline")).toHaveCount(1);
});

test("Kartenbausteine: MP4 spielt im scriptfreien Frame, Ton und Vorlesen bleiben im Host", { tag: "@chromium" }, async ({ page }) => {
  const demo = page.locator('[data-note-demo="rich-media"]');
  const frame = demo.frameLocator('iframe[title="Frage"]');
  await expect(frame.locator("audio")).toHaveCount(0);
  const player = demo.getByRole("group", { name: "Ton", exact: true });
  await player.getByRole("button", { name: "Ton abspielen", exact: true }).click();
  await expect.poll(() => player.locator("audio").evaluate((element: HTMLMediaElement) => element.currentTime)).toBeGreaterThan(0);
  expect(await player.locator("audio").evaluate((element: HTMLMediaElement) => element.error)).toBeNull();
  await player.getByRole("button", { name: "Weitere Tonoptionen", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Weitere Tonoptionen", exact: true });
  await menu.getByRole("button", { name: "1,5×", exact: true }).click();
  expect(await player.locator("audio").evaluate((element: HTMLMediaElement) => element.playbackRate)).toBe(1.5);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  const media = frame.locator("video");
  await media.evaluate(async (element: HTMLMediaElement) => { element.load(); await element.play(); });
  await expect.poll(() => media.evaluate((element: HTMLMediaElement) => element.currentTime)).toBeGreaterThan(0);
  expect(await media.evaluate((element: HTMLMediaElement) => element.error)).toBeNull();
  await media.evaluate((element: HTMLMediaElement) => element.pause());
  const spoken: Array<{ text: string; language: string }> = [];
  await page.exposeFunction("recordNoteSpeech", (text: string, language: string) => spoken.push({ text, language }));
  await page.evaluate(() => {
    window.speechSynthesis.speak = (utterance) => { void (window as unknown as { recordNoteSpeech: (text: string, language: string) => Promise<void> }).recordNoteSpeech(utterance.text, utterance.lang); };
  });
  await page.locator('[data-note-demo="speech"]').getByRole("button", { name: "Frage vorlesen", exact: true }).click();
  await expect.poll(() => spoken).toEqual([{ text: "Herzinsuffizienz bezeichnet eine eingeschränkte Pumpfunktion des Herzens.", language: "de-DE" }]);
});

// Declared as skipped, so `beforeEach` does not load the catalog when the matrix does not run.
(visualOutput ? test : test.skip)("Kartenbausteine: visuelle Pflichtmatrix in beiden Themes und Darstellungen", async ({ page }) => {
  test.setTimeout(900_000);
  const output = path.resolve("test-results/note-presentation/matrix");
  await mkdir(output, { recursive: true });
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  await page.reload();
  await page.getByLabel("Katalog durchsuchen", { exact: true }).fill("Kartenbausteine");
  for (const size of VISUAL_MATRIX_VIEWPORTS) {
    await page.setViewportSize(size);
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate((value) => document.documentElement.dataset.coreTheme = value, theme);
      for (const surface of ["Review", "Vorschau"]) {
        const demos = page.locator("[data-note-demo]");
        for (const demo of await demos.all()) {
          const id = await demo.getAttribute("data-note-demo");
          await demo.getByRole("button", { name: "Zurücksetzen", exact: true }).click();
          await demo.getByRole("group", { name: "Darstellung", exact: true }).getByRole("button", { name: surface, exact: true }).click();
          await expect(demo.locator("iframe").first()).toBeVisible();
          await expect(demo.frameLocator("iframe").first().locator("body")).not.toBeEmpty();
          await demo.locator("iframe").first().evaluate(async (frame: HTMLIFrameElement) => { await frame.contentDocument?.fonts.ready; });
          const prefix = `${size.width}-${theme}-${surface === "Review" ? "review" : "preview"}-${id}`;
          await demo.screenshot({ path: path.join(output, `${prefix}-question.png`), animations: "disabled" });
          await demo.getByRole("button", { name: "Aufdecken", exact: true }).click();
          await expect(demo.getByRole("button", { name: "Aufdecken", exact: true })).toBeDisabled();
          await expect(demo.frameLocator("iframe").last().locator("body")).not.toBeEmpty();
          await demo.locator("iframe").last().evaluate(async (frame: HTMLIFrameElement) => { await frame.contentDocument?.fonts.ready; });
          await demo.screenshot({ path: path.join(output, `${prefix}-answer.png`), animations: "disabled" });
          const overflow = await demo.evaluate((element) => element.scrollWidth > element.clientWidth + 1);
          expect(overflow, prefix).toBe(false);
        }
      }
      console.log(`Visuelle Matrix: ${size.width} × ${size.height}, ${theme}`);
    }
  }
  expect(failures).toEqual([]);
});

test("Kartenbausteine: Eine spät geladene Kartenschrift lädt den Rahmen nicht neu", async ({ page }) => {
  // The built page holds the font as a `data:` URL, so no network route can delay it.
  await page.addInitScript(() => {
    const load = window.fetch;
    const released = new Promise<void>((resolve) => { window.addEventListener("release-card-font", () => resolve(), { once: true }); });
    window.fetch = async (...request) => {
      if (/^data:font\/woff2|manrope-variable/.test(String(request[0]))) await released;
      return load(...request);
    };
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByLabel("Katalog durchsuchen", { exact: true }).fill("Kartenbausteine");
  const root = page.locator('[data-note-demo="math"]').frameLocator('iframe[title="Frage"]').locator("html");
  await expect(root.locator(".katex")).toHaveCount(4);
  await root.evaluate((element) => { element.dataset.firstDocument = "true"; });
  await page.evaluate(() => window.dispatchEvent(new Event("release-card-font")));
  await expect.poll(() => root.locator("style").textContent()).toContain('@font-face{font-family:"Manrope Variable"');
  await expect(root).toHaveAttribute("data-first-document", "true");
  await page.locator('[data-note-demo="math"]').getByRole("button", { name: "Aufdecken", exact: true }).click();
  await expect(page.locator('[data-note-demo="math"]').frameLocator('iframe[title="Antwort"]').locator("code")).toBeAttached();
  await expect(root).toHaveAttribute("data-first-document", "true");
});

test("Bisheriger Kartenrahmen: Review, Inhaltsansicht und Vorschau bleiben bedienbar", async ({ page }) => {
  test.setTimeout(180_000);
  const output = path.resolve("test-results/note-presentation/existing-frames");
  await mkdir(output, { recursive: true });
  await page.goto("/docs/card-types.html#inhalt");
  for (const size of matrixViewports()) {
    await page.setViewportSize(size);
    for (const theme of matrixThemes) {
      await page.evaluate((value) => document.documentElement.dataset.coreTheme = value, theme);
      const section = page.locator("#inhalt");
      const review = page.locator("#frage-antwort article").filter({ hasText: "Mit Bild im Text" });
      const front = section.frameLocator('iframe[title="Vorderseite"]').locator("body");
      await expect(front).toContainText("Welche Hauptstadt siehst du?");
      await expect(section.frameLocator('iframe[title="Vorderseite"]').locator('img[alt="Beispielansicht von Lissabon"]')).toHaveCount(1);
      await front.evaluate(async (body) => { await body.ownerDocument.fonts.ready; });
      if (visualOutput) await section.locator('iframe[title="Vorderseite"]').screenshot({ path: path.join(output, `${size.width}-${theme}-management-question.png`) });
      if (visualOutput) await section.screenshot({ path: path.join(output, `${size.width}-${theme}-content.png`), animations: "disabled" });
      await review.getByRole("button", { name: "Antwort aufdecken", exact: true }).click();
      await expect(review.frameLocator('iframe[title="Antwort"]').locator("body")).not.toBeEmpty();
      if (visualOutput) await review.screenshot({ path: path.join(output, `${size.width}-${theme}-review-answer.png`), animations: "disabled" });
      await review.getByRole("button", { name: "Zurücksetzen", exact: true }).click();
    }
  }
  await page.goto("/docs/ui-elements.html#dialogs");
  await page.getByLabel("Katalog durchsuchen", { exact: true }).fill("Kartenvorschau");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Kartenvorschau öffnen", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Kartenvorschau", exact: true });
  await expect(dialog.frameLocator('iframe[title="Frage"]').locator("body")).not.toBeEmpty();
  await dialog.getByRole("button", { name: "Rückseite", exact: true }).click();
  await expect(dialog.frameLocator('iframe[title="Aufgedeckte Karte"]').locator(".core-card-answer-separator")).toHaveCount(1);
  if (visualOutput) await dialog.screenshot({ path: path.join(output, "390-dark-preview-answer.png"), animations: "disabled" });
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
});

test("Lernsitzung: Die nächste Karte lädt verborgen vor und erscheint mit der Bewertung ohne neuen Rahmen", async ({ page }) => {
  await page.goto("/docs/ui-elements.html?preview=screens");
  await page.getByRole("searchbox", { name: "Katalog durchsuchen", exact: true }).fill("Produktansichten");
  await page.getByRole("button", { name: "Lernsitzung öffnen", exact: true }).click();
  const content = page.getByTestId("study-card-content");
  const shown = content.locator('iframe[title="Frage"]');
  const next = content.locator('iframe[title="Nächste Karte"]');
  await expect(content).toBeFocused();
  for (let step = 0; step < 3; step += 1) {
    await expect(next).toHaveCount(1);
    await expect(next).toBeHidden();
    expect(await next.evaluate((frame) => Boolean(frame.closest("[inert][aria-hidden='true']")))).toBe(true);
    await expect(content.locator("[data-note-card]")).toHaveCount(1);
    await expect.poll(() => next.evaluate((frame: HTMLIFrameElement) => frame.contentDocument?.body?.textContent ?? "")).not.toBe("");
    const nextText = await next.evaluate((frame: HTMLIFrameElement) => {
      Object.assign(frame, { e2ePrepared: true });
      frame.addEventListener("load", () => Object.assign(frame, { e2eReloaded: true }));
      return frame.contentDocument!.body.textContent;
    });
    await page.keyboard.press("Space");
    await page.keyboard.press("4");
    await expect(content).toBeFocused();
    await expect(shown).toHaveCount(1);
    await expect(shown).toBeVisible();
    expect(await shown.evaluate((frame: HTMLIFrameElement & { e2ePrepared?: boolean; e2eReloaded?: boolean }) => [frame.e2ePrepared, frame.e2eReloaded, frame.contentDocument?.body.textContent])).toEqual([true, undefined, nextText]);
  }
  await expect(next).toHaveCount(0);
  await page.keyboard.press("Space");
  await page.keyboard.press("4");
  await expect(page.getByRole("heading", { name: "Sitzung abgeschlossen", exact: true })).toBeFocused();
});

test("Kartenbausteine: Eintippen und Aufdecken bei 200 Prozent CSS-Zoom", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addStyleTag({ content: "body{zoom:2}" });
  await page.evaluate(() => document.documentElement.dataset.coreTheme = "dark");
  const demo = page.locator('[data-note-demo="typed"]');
  await demo.getByLabel("Antwort eingeben").fill("Her");
  await demo.getByLabel("Antwort eingeben").press("Enter");
  const comparison = demo.frameLocator('iframe[title="Antwort"]').locator(".core-typed-comparison");
  await expect(comparison).toContainText("Richtig Herz");
  await expect(comparison.locator(".typed-missing")).toHaveText("z");
  expect(await demo.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  if (visualOutput) await demo.screenshot({ path: path.resolve("test-results/note-presentation/zoom-200-css.png"), animations: "disabled" });
});
