import { expect, test, type FrameLocator, type Page } from "@playwright/test";
import path from "node:path";

const HOST = `/@fs/${path.resolve("tests/e2e/support/cardScriptHost.tsx").replaceAll("\\", "/")}`;
const mount = async (page: Page, theme: "light" | "dark", css: string, front: string): Promise<FrameLocator> => {
  await page.goto("/");
  await page.evaluate(async ([host, theme, card]) => {
    document.documentElement.dataset.coreTheme = theme;
    (await import(host)).mountCard(card);
  }, [HOST, theme, { css, front, back: "{{Antwort}}" }] as const);
  const frame = page.frameLocator('iframe[title="Frage"]');
  await expect(frame.locator("body")).toContainText("Welches Organ");
  return frame;
};

/** Contrast of an element's text with the nearest opaque ground, as computed by the browser. */
const contrast = (frame: FrameLocator, selector: string) => frame.locator(selector).evaluate((element) => {
  const channels = (color: string) => color.match(/[\d.]+/g)!.map(Number);
  const luminance = (color: string) => channels(color).slice(0, 3).reduce((sum, channel, index) => sum + ((channel / 255 + .055) / 1.055) ** 2.4 * [.2126, .7152, .0722][index], 0);
  let ground: Element | null = element;
  while (ground && (channels(getComputedStyle(ground).backgroundColor)[3] ?? 1) < 1) ground = ground.parentElement;
  const [ink, behind] = [luminance(getComputedStyle(element).color), luminance(ground ? getComputedStyle(ground).backgroundColor : "rgb(255, 255, 255)")];
  return (Math.max(ink, behind) + .05) / (Math.min(ink, behind) + .05);
});

const BOXES = ".card{background:#fffdf7;color:#222}.kasten{background:#e2f2ef;transition:all 2s}.rot{color:#d9534f}.eigen{background:#1d4e89;color:#fff}";
const BOXES_FRONT = '<div class="kasten" id="k">{{Frage}} <b class="rot" id="r">Achtung</b></div><p class="eigen" id="e">Eigener Kasten</p>';

test("Kartenfarben: Ohne Dunkelfassung werden helle Kästen dunkel und jede Schrift lesbar", async ({ page }) => {
  const frame = await mount(page, "dark", BOXES, BOXES_FRONT);
  for (const id of ["#k", "#r", "#e"]) await expect.poll(() => contrast(frame, id), id).toBeGreaterThanOrEqual(4.49);
  // At once, although the template fades its colours.
  const channels = await frame.locator("#k").evaluate((element) => getComputedStyle(element).backgroundColor.match(/\d+/g)!.map(Number));
  expect(Math.max(...channels)).toBeLessThan(80);
  await expect(frame.locator("#e")).toHaveCSS("background-color", "rgb(29, 78, 137)");
});

test("Kartenfarben: Im hellen Design bleiben Flächen und lesbare Schrift, nur zu schwache wird kräftiger", async ({ page }) => {
  const frame = await mount(page, "light", BOXES, BOXES_FRONT);
  await expect.poll(() => contrast(frame, "#r")).toBeGreaterThanOrEqual(4.49);
  await expect(frame.locator("#k")).toHaveCSS("background-color", "rgb(226, 242, 239)");
  await expect(frame.locator("#k")).toHaveCSS("color", "rgb(34, 34, 34)");
});

test("Kartenfarben: Eine eigene Dunkelfassung behält ihre Flächen", async ({ page }) => {
  const frame = await mount(page, "dark", ".kasten{background:#fff}.nightMode .kasten{background:#143c3c}.merke{background:#fff8dc}", '<div class="kasten" id="k">{{Frage}}</div><p class="merke" id="m">Merke</p>');
  await expect.poll(() => contrast(frame, "#m")).toBeGreaterThanOrEqual(4.49);
  await expect(frame.locator("#k")).toHaveCSS("background-color", "rgb(20, 60, 60)");
  await expect(frame.locator("#m")).toHaveCSS("background-color", "rgb(255, 248, 220)");
});

for (const theme of ["light", "dark"] as const) {
  test(`Kartenfarben: Geräteregeln und Ankis Farbnamen folgen im ${theme === "dark" ? "dunklen" : "hellen"} Design CoRe, nicht dem Gerät`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme === "dark" ? "light" : "dark" });
    const frame = await mount(page, theme, ".card{background:#fffdf7}.kasten{background:#e2f2ef}@media (prefers-color-scheme: dark){.card{background:#25272b}.kasten{background:#143c3c}}",
      '<div class="kasten" id="k">{{Frage}}</div><p id="w" style="border:2px solid var(--text-color, var(--fg, #333))">Wörterbuch</p>');
    await expect(frame.locator("#k")).toHaveCSS("background-color", theme === "dark" ? "rgb(20, 60, 60)" : "rgb(226, 242, 239)");
    await expect(frame.locator("body")).toHaveCSS("background-color", theme === "dark" ? "rgb(37, 39, 43)" : "rgb(255, 253, 247)");
    await expect(frame.locator("#w")).toHaveCSS("border-top-color", theme === "dark" ? "rgb(252, 252, 252)" : "rgb(2, 2, 2)");
    await expect.poll(() => contrast(frame, "#k")).toBeGreaterThanOrEqual(4.49);
  });
}

for (const scripted of [false, true]) {
  test(`Kartenfarben: ${scripted ? "Von einem Script" : "In der Vorlage"} versteckter Text bleibt im Dunkeln versteckt und erscheint wie vorgesehen unter dem Zeiger`, async ({ page }) => {
    const hidden = '<span class="geheim" id="g">Das Herz</span>';
    const frame = await mount(page, "dark", ".card{background:white;color:black}.geheim{color:white}.geheim:hover{color:black}.knopf{background:#f5f5f5}",
      `<p>{{Frage}}</p><p id="p">${scripted ? "" : hidden}</p>${scripted ? `<script>document.getElementById("p").innerHTML = '${hidden}'</script><button class="knopf" id="w">Weiter</button>` : ""}`);
    await expect.poll(() => contrast(frame, "#g")).toBeLessThan(1.01);
    if (scripted) await expect.poll(() => contrast(frame, "#w")).toBeGreaterThanOrEqual(4.49);
    await frame.locator("#g").hover({ force: true });
    await expect.poll(() => contrast(frame, "#g")).toBeGreaterThanOrEqual(4.49);
  });
}
