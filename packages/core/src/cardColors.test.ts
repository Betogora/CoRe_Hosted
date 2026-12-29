import assert from "node:assert/strict";
import test from "node:test";
import { cardColorChanges, type CardColorNode, type CardColors } from "./cardColors.ts";
import { colorContrast, hexToHsv, resolveCssColor } from "./colorMath.ts";

const NIGHT = { ink: "rgb(252, 252, 252)", ground: "rgb(44, 44, 44)" };
const DAY = { ink: "rgb(34, 34, 34)", ground: "rgb(255, 255, 255)" };
const NONE = "rgba(0, 0, 0, 0)";
const colors = (ink: string, ground = NONE, picture = false): CardColors => ({ ink, ground, picture });
const node = (parent: number, day: CardColors, shown = day, more: Partial<CardColorNode> = {}): CardColorNode => ({ parent, day, shown, shows: "text", floats: false, ...more });
const theme = { behind: "#0e141b", surface: "#161d25", raised: "#1f2730" };

/** Page and body as Anki colours them by night, or by day in both. */
const page = (day = colors(DAY.ink, DAY.ground), night = true) => [
  node(-1, colors(day.ink), colors(night ? NIGHT.ink : day.ink), { shows: null }),
  node(0, day, night ? colors(NIGHT.ink, NIGHT.ground) : day, { shows: null }),
];
const dark = (...nodes: CardColorNode[]) => {
  const changes = cardColorChanges([...page(), ...nodes], { darkens: true, ...theme });
  return (index: number) => changes.find((change) => change.index === index + 2);
};
const light = (...nodes: CardColorNode[]) => {
  const changes = cardColorChanges([...page(undefined, false), ...nodes], { darkens: false, ...theme, behind: "#ffffff" });
  return (index: number) => changes.find((change) => change.index === index + 2);
};

const hex = (color: string) => resolveCssColor(color)!;

test("Zu schwache Schrift behält ihren Farbton und wird lesbar, gute bleibt unangetastet", () => {
  const change = light(node(1, colors("rgb(76, 175, 80)")), node(1, colors("rgb(200, 30, 30)")), node(1, colors("rgb(255, 215, 0)"), undefined, { shows: "sign" }));
  assert.ok(colorContrast(change(0)!.ink!, "#ffffff") >= 4.5);
  assert.ok(Math.abs(hexToHsv(change(0)!.ink!).hue - hexToHsv("#4caf50").hue) <= 2);
  assert.equal(change(1), undefined);
  assert.equal(change(2), undefined, "ein goldener Stern bleibt golden");
});

test("Graue Schrift behält im Dunkeln ihren Rang", () => {
  const change = dark(node(1, colors("rgb(51, 51, 51)")), node(1, colors("rgb(85, 85, 85)")), node(1, colors("rgb(136, 136, 136)")));
  const [strong, middle, quiet] = [0, 1, 2].map((index) => colorContrast(change(index)?.ink ?? "#888888", theme.surface));
  assert.ok(strong > 11 && middle > 7 && middle < 8 && quiet >= 4.5 && quiet < 5);
});

test("Die zurückgenommene Frage bleibt gut lesbar, und die Antwort hebt sich ab", () => {
  for (const [pale, toned] of [["rgb(150, 160, 175)", "rgba(150, 160, 175, 0.68)"], ["rgb(111, 120, 132)", "rgba(111, 120, 132, 0.68)"]]) {
    const body = [...page(colors(pale, DAY.ground), false)];
    const contrasts = (nodes: CardColorNode[]) => {
      const changes = cardColorChanges(nodes, { darkens: false, ...theme, behind: "#ffffff" });
      return nodes.map((one, index) => colorContrast(hex(changes.find((change) => change.index === index)?.ink ?? one.shown.ink), "#ffffff"));
    };
    const [front] = contrasts([...body, node(1, colors(pale))]).slice(2);
    const [question, emphasized, answer, coloured, source] = contrasts([...body,
      node(1, colors(toned), undefined, { asked: true }), node(1, colors("rgb(230, 120, 40)"), undefined, { asked: true }),
      node(1, colors(pale)), node(1, colors("rgb(230, 120, 40)")), node(1, colors("rgb(136, 136, 136)")),
    ]).slice(2);
    assert.ok(question >= 5.3 && question < 5.6);
    assert.ok(answer >= 8 && answer < 8.4);
    assert.ok(front >= question, "beim Aufdecken wird die Frage nicht kräftiger");
    for (const other of [emphasized, coloured, source]) assert.ok(other >= 4.5 && other < 4.8);
  }
});

test("Ohne Dunkelfassung werden helle Kästen im eigenen Farbton dunkel, dunkle und leere bleiben", () => {
  const box = (ground: string, more: Partial<CardColorNode> = {}) => node(1, colors(DAY.ink, ground), colors(NIGHT.ink, ground), more);
  const change = dark(box("rgb(226, 242, 239)"), box("rgb(255, 255, 255)"), box("rgb(29, 78, 137)"), box("rgb(255, 213, 79)", { shows: null }));
  const green = change(0)!.ground!;
  assert.ok(Math.abs(hexToHsv(green).hue - hexToHsv("#e2f2ef").hue) <= 3 && hexToHsv(green).value < .3);
  assert.equal(change(1)!.ground, theme.raised);
  assert.equal(change(2)?.ground, undefined);
  assert.equal(change(3), undefined, "ein Farbfeld ohne Inhalt ist ein Symbol");
});

test("Mit eigener Dunkelfassung bleiben alle Flächen, nur die Schrift passt sich an", () => {
  const changes = cardColorChanges([...page(), node(1, colors(DAY.ink, "rgb(255, 255, 255)"), colors(NIGHT.ink, "rgb(255, 255, 255)"))], { darkens: false, ...theme });
  assert.deepEqual(changes, [{ index: 2, ink: DAY.ink }]);
});

test("Dunkler Grund und Hintergrundbild des Autors kehren mit ihrer Schriftfarbe zurück, heller weicht der Kartenfläche", () => {
  const body = (day: CardColors) => cardColorChanges([...page(day)], { darkens: true, ...theme }).find(({ index }) => index === 1);
  assert.deepEqual(body(colors("rgb(255, 230, 150)", "rgb(20, 49, 52)")), { index: 1, ground: "rgb(20, 49, 52)", ink: "rgb(255, 230, 150)" });
  assert.deepEqual(body(colors(DAY.ink, DAY.ground)), { index: 1, ground: theme.surface });
  const pictured = page(colors(DAY.ink, DAY.ground, true));
  pictured[1].shown = colors(NIGHT.ink, NIGHT.ground, true);
  assert.deepEqual(cardColorChanges(pictured, { darkens: true, ...theme }), [{ index: 1, ground: DAY.ground, ink: DAY.ink }]);
});

test("Versteckter Text bleibt versteckt: am Tag unverändert, im Dunkeln in der Farbe des neuen Grundes", () => {
  const white = colors("rgb(255, 255, 255)");
  const black = colors("rgb(0, 0, 0)", "rgb(0, 0, 0)");
  assert.equal(light(node(1, white))(0), undefined);
  assert.equal(light(node(1, black))(0), undefined);
  const box = "rgb(238, 246, 255)";
  const change = dark(node(1, white), node(1, black), node(1, colors(DAY.ink, box), colors(NIGHT.ink, box)), node(4, colors(box)), node(1, white, undefined, { shows: "sign" }), node(1, colors(NONE)));
  assert.deepEqual(change(0), { index: 2, hidden: theme.surface });
  assert.equal(change(1), undefined);
  assert.deepEqual(change(3), { index: 5, hidden: change(2)!.ground });
  assert.deepEqual(change(4), { index: 6, hidden: theme.surface }, "auch ein Haken kann die Lösung verraten");
  assert.equal(change(5), undefined);
});

test("Mit eigener Dunkelfassung bleibt fest gefärbter versteckter Text versteckt, eine eigene Nachtfarbe gilt", () => {
  const changes = cardColorChanges([...page(), node(1, colors("rgb(255, 255, 255)")), node(1, colors("rgb(255, 255, 255)"), colors("rgb(255, 230, 150)"))], { darkens: false, ...theme });
  assert.deepEqual(changes, [{ index: 2, hidden: "#2c2c2c" }]);
});

test("Weiße Schrift einer ganzen Karte gilt nicht als versteckt", () => {
  const nodes = [...page(colors("rgb(255, 255, 255)", DAY.ground), false), node(1, colors("rgb(255, 255, 255)"))];
  const changes = cardColorChanges(nodes, { darkens: false, ...theme, behind: "#ffffff" });
  assert.ok(colorContrast(changes.find(({ index }) => index === 2)!.ink!, "#ffffff") >= 4.5);
});

test("Ein Kind behält seine Farbe auf eigenem Grund, wenn sich die geerbte ändert", () => {
  const change = light(node(1, colors("rgb(255, 235, 59)")), node(2, colors("rgb(255, 235, 59)", "rgb(20, 20, 20)")));
  assert.ok(change(0)!.ink);
  assert.equal(change(1)!.ink, "rgb(255, 235, 59)");
});

test("Bilder im verdunkelten Kasten behalten ihren hellen Grund, Zeichnungen nur, wenn ihre Linien sonst verschwänden", () => {
  const box = node(1, colors(DAY.ink, "rgb(255, 255, 255)"), colors(NIGHT.ink, "rgb(255, 255, 255)"));
  const image = (strokes?: string[]) => node(2, colors(DAY.ink), colors(NIGHT.ink), { shows: "image", strokes });
  const change = dark(box, image(), image(["rgb(0, 0, 0)"]), image(["rgb(255, 193, 7)"]), image([]));
  assert.equal(change(1)!.ground, "#ffffff");
  assert.deepEqual(change(2), { index: 4, ground: "#ffffff", ink: DAY.ink });
  assert.equal(change(3), undefined);
  assert.equal(change(4), undefined);
});

test("Schrift über einem Bild oder Verlauf ändert CoRe nicht auf Verdacht", () => {
  const change = dark(node(1, colors("rgb(255, 255, 255)"), undefined, { floats: true }), node(1, colors(DAY.ink, NONE, true), colors(NIGHT.ink, NONE, true)));
  assert.equal(change(0), undefined);
  assert.equal(change(1)!.ink, DAY.ink, "auf einem Verlauf gilt die Farbe, die der Autor dafür gewählt hat");
});

test("Farben, die sich nicht berechnen lassen, bleiben", () => {
  assert.equal(light(node(1, colors("oklch(0.9 0.1 90)")), node(1, colors("rgb(250, 250, 250)", "color(srgb 0.9 0.9 0.9)")))(0), undefined);
});

test("Zehntausend Elemente kosten keine spürbare Zeit", () => {
  const nodes = page(undefined, false);
  for (let index = 0; index < 10_000; index += 1) nodes.push(node(index % 50 ? index + 1 : 1, colors(`rgb(${index % 200}, 200, 120)`)));
  const start = performance.now();
  cardColorChanges(nodes, { darkens: false, ...theme, behind: "#ffffff" });
  assert.ok(performance.now() - start < 1_000);
});
