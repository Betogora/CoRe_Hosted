import assert from "node:assert/strict";
import test from "node:test";
import { anchorFor, cleanView, OUTLINE_LIMITS, shownCards, viewLocation, viewOutline, type ViewNode, type ViewRect } from "./viewSnapshot.ts";

const rect = (x: number, y: number, width: number, height: number): ViewRect => ({ x, y, width, height });
const node = (fields: Partial<ViewNode> & Pick<ViewNode, "rect">): ViewNode => ({ tag: "div", role: "", name: "", text: "", classes: [], data: {}, states: [], children: [], ...fields });

const cardHost = node({
  classes: ["relative", "grid", "min-w-0"],
  data: { "data-note-card": "forward", "data-note-id": "note-1", "data-card-id": "card-1-variant", "data-content-revision": "3", "data-study-revision": "7" },
  rect: rect(100, 200, 600, 300),
  children: [node({ tag: "iframe", name: "Frage", rect: rect(100, 200, 600, 240), children: [
    node({ tag: "p", text: "Welches Organ pumpt Blut?", rect: rect(120, 220, 400, 24) }),
  ] })],
});
const settings = node({ tag: "div", role: "dialog", name: "Einstellungen", classes: ["core-dialog", "fixed", "inset-0"], rect: rect(800, 100, 500, 600), children: [
  node({ tag: "h2", role: "heading", name: "Einstellungen", states: ["level=2"], rect: rect(820, 110, 200, 30) }),
  node({ classes: ["core-settings-row-control"], rect: rect(820, 160, 300, 36), children: [
    node({ tag: "input", role: "textbox", name: "Anzeigename", value: "Mareike", rect: rect(820, 160, 300, 36) }),
  ] }),
  node({ tag: "input", role: "textbox", name: "Passwort", value: null, rect: rect(820, 210, 300, 36) }),
  node({ tag: "input", role: "searchbox", name: "Suchen", value: "", rect: rect(820, 260, 300, 36) }),
] });
const view = cleanView([
  node({ tag: "main", role: "main", classes: ["core-screen-region", "flex"], rect: rect(0, 0, 1440, 900), children: [
    node({ classes: ["flex", "gap-2"], rect: rect(0, 0, 1440, 80), children: [
      node({ tag: "h1", role: "heading", states: ["level=1"], rect: rect(0, 0, 10, 10), children: [node({ tag: "img", role: "img", rect: rect(0, 0, 10, 10) })] }),
      node({ tag: "h2", role: "heading", name: "Lernen", data: { "data-screen-heading": "true" }, states: ["level=2"], rect: rect(20, 20, 200, 40) }),
      node({ tag: "button", role: "button", rect: rect(1300, 20, 100, 40), children: [node({ tag: "span", text: "Starten", rect: rect(1320, 30, 60, 20) })] }),
    ] }),
    node({ tag: "p", text: "Heute fällig sind 12 Karten aus drei Stapeln, die längste Pause war vier Tage.", rect: rect(20, 100, 900, 60) }),
    cardHost,
    node({ tag: "span", classes: ["core-badge"], text: "3", rect: rect(900, 600, 40, 20) }),
  ] }),
  settings,
]);

test("Bereinigung: Layout-Hüllen und Utility-Klassen fallen weg, Text eines schlichten Kinds wandert zum Element", () => {
  const [main, dialog] = view;
  assert.deepEqual(main.classes, ["core-screen-region"]);
  assert.deepEqual(main.children.map((child) => child.role || child.tag), ["heading", "heading", "button", "p", "div", "span"]);
  assert.equal(main.children[2].text, "Starten");
  assert.deepEqual(main.children[2].children, []);
  assert.deepEqual(main.children[4].classes, [], "der Kartenhost bleibt wegen seiner Daten");
  assert.deepEqual(dialog.classes, ["core-dialog"]);
});

test("Gliederung: eine Zeile je Element, Formularwerte nur als Länge, Passwörter ohne Wert", () => {
  const outline = viewOutline(view);
  assert.match(outline, /^- main \.core-screen-region @0,0 1440×900$/m);
  assert.match(outline, /^ {2}- heading "Lernen" \[data-screen-heading=true\] \(level=2\) @20,20 200×40$/m);
  assert.match(outline, /^ {2}- button @1300,20 100×40: Starten$/m);
  assert.match(outline, /^ {4}- iframe "Frage" @100,200 600×240$/m);
  assert.match(outline, /^ {6}- p @120,220 400×24: Welches Organ pumpt Blut\?$/m);
  assert.match(outline, /^ {4}- textbox "Anzeigename" \[value: 7 chars\] @820,160 300×36$/m);
  assert.match(outline, /^ {2}- textbox "Passwort" \[password\] @/m);
  assert.match(outline, /^ {2}- searchbox "Suchen" \[value: empty\] @/m);
  assert.doesNotMatch(outline, /Mareike/);
});

test("Ort: die markierte Bildschirmüberschrift statt einer leeren davor und offene Dialoge mit Rolle und Namen", () => {
  assert.deepEqual(viewLocation(view), { heading: "Lernen", overlays: [{ role: "dialog", name: "Einstellungen" }] });
  assert.deepEqual(viewLocation([]), { heading: null, overlays: [] });
  assert.equal(viewLocation(view.slice(1)).heading, "Einstellungen", "ohne markierte Überschrift die erste mit Text");
});

test("gezeigte Karten kommen aus den Attributen des Kartenhosts, bei Varianten mit der Varianten-ID", () => {
  assert.deepEqual(shownCards(view), [{ noteId: "note-1", cardId: "card-1-variant", promptKey: "forward", contentRevision: 3, studyRevision: 7 }]);
});

test("Anker: das eng umrahmte Element samt Region, Überschrift, Daten und Karte", () => {
  const field = anchorFor(view, { x: 812, y: 152, width: 316, height: 52 });
  // The field's control wrapper has exactly its size.
  assert.deepEqual(field, { heading: "Einstellungen", region: { role: "dialog", name: "Einstellungen" }, role: "textbox", name: "Anzeigename", data: {}, card: null });

  const button = anchorFor(view, { x: 1290, y: 10, width: 120, height: 60 });
  assert.equal(button?.name, "Starten", "ohne zugänglichen Namen steht der Text");
  assert.deepEqual(button?.region, { role: "main", name: "" });
  assert.equal(button?.heading, "Lernen");

  const inFrame = anchorFor(view, { x: 115, y: 215, width: 410, height: 34 });
  assert.equal(inFrame?.role, "p");
  assert.equal(inFrame?.name, "Welches Organ pumpt Blut?");
  assert.equal(inFrame?.card?.cardId, "card-1-variant");
});

test("Anker: eine kleine Box in einem großen Element trifft das kleinste Element unter ihrer Mitte; über nichts gibt es keinen", () => {
  assert.equal(anchorFor(view, { x: 400, y: 120, width: 30, height: 20 })?.role, "p");
  assert.equal(anchorFor(view, { x: 400, y: 400, width: 600, height: 40 })?.role, "main");
  assert.equal(anchorFor(view.slice(1), { x: 10, y: 10, width: 40, height: 40 }), null);
});

test("Grenzen: lange Texte und Geschwisterlisten werden mit ihrer Gesamtzahl gekürzt", () => {
  const long = node({ tag: "p", text: "🧠".repeat(OUTLINE_LIMITS.text + 5), rect: rect(0, 0, 10, 10) });
  const line = viewOutline([long]);
  assert.ok(line.endsWith(`: ${"🧠".repeat(OUTLINE_LIMITS.text)}… [${OUTLINE_LIMITS.text + 5} chars]`));

  const list = node({ tag: "ul", role: "list", rect: rect(0, 0, 10, 10), children: Array.from({ length: OUTLINE_LIMITS.siblings + 15 }, (_, index) => node({ tag: "li", role: "listitem", text: `Tag ${index}`, rect: rect(0, index, 10, 1) })) });
  const lines = viewOutline([list]).split("\n");
  assert.equal(lines.length, OUTLINE_LIMITS.siblings + 2);
  assert.equal(lines.at(-1), "  - … 15 more");
});

test("Grenzen: die Gliederung endet nach der Zeilen- oder Bytegrenze mit der Zahl der fehlenden Zeilen", () => {
  const rows = (count: number, text: string) => Array.from({ length: count }, (_, index) => node({ tag: "li", text, rect: rect(0, index, 10, 1) }));
  const deep = Array.from({ length: 20 }, (_, index) => node({ tag: "ul", role: "list", rect: rect(0, index, 10, 1), children: rows(OUTLINE_LIMITS.siblings - 1, "Zeile") }));
  const byLines = viewOutline(deep).split("\n");
  assert.equal(byLines.length, OUTLINE_LIMITS.lines + 1);
  assert.equal(byLines.at(-1), `- … ${20 * OUTLINE_LIMITS.siblings - OUTLINE_LIMITS.lines} more lines`);

  const bySize = viewOutline(rows(50, "ä".repeat(OUTLINE_LIMITS.text)));
  assert.ok(new TextEncoder().encode(bySize).length <= OUTLINE_LIMITS.bytes + 40);
  assert.match(bySize, /\n- … \d+ more lines$/);
});

test("Anker: eine Box auf einem offenen Dialog trifft nichts aus der Ansicht hinter ihm", () => {
  assert.equal(anchorFor(view, { x: 890, y: 590, width: 60, height: 40 })?.role, "dialog");
  assert.equal(anchorFor(view.slice(0, 1), { x: 890, y: 590, width: 60, height: 40 })?.role, "span", "ohne Dialog das Element darunter");
});
