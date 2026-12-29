import assert from "node:assert/strict";
import test from "node:test";
import type { OcclusionShape } from "./coreTypes.ts";
import { parseEnhancedMaskSvg, parseImageOcclusionField } from "./apkgNoteTranslation.ts";
import { hasRestMasks, occlusionHtml, polygonMarkBox } from "./occlusionMarkup.ts";

type Points = Array<[number, number]>;
const inside = (points: Points, x: number, y: number) => points.reduce((is, [ax, ay], index) => {
  const [bx, by] = points[(index + 1) % points.length];
  return (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !is : is;
}, false);
const html = (shape: OcclusionShape, side: "question" | "answer", ordinal = 1) =>
  occlusionHtml({ kind: "image-occlusion", image: "bild.png", mode: "hide-all-guess-one", masks: [{ id: "a", ordinal: 1, alwaysOccluded: false, shape }] }, ordinal, side, "Bild");
const mark = /<span class="mask mask-mark" aria-hidden="true" style="([^"]*)"><i(?: style="([^"]*)")?><\/i><\/span>/;

test("Bei importierten Masken bestimmt die Abfrage die Farbe, auch wenn die Vorlage mehrere Füllfarben verwendet", () => {
  const native = parseImageOcclusionField("{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.2:fill=#1234ab:oi=1}}"
    + "{{c2::image-occlusion:rect:left=.5:top=.1:width=.2:height=.2:fill=#56cd78:oi=1}}");
  const enhanced = parseEnhancedMaskSvg('<svg width="100" height="100"><g><title>Masks</title>'
    + '<rect class="qshape" x="10" y="10" width="20" height="20" fill="#1234ab"/>'
    + '<rect x="50" y="10" width="20" height="20" fill="#56cd78"/></g></svg>');
  assert.ok(enhanced);
  for (const masks of [native, enhanced]) {
    const markup = occlusionHtml({ kind: "image-occlusion", image: "bild.png", mode: "hide-all-guess-one", masks }, 1, "question", "Bild");
    assert.match(markup, /mask-target/);
    assert.match(markup, /mask-muted/);
    assert.doesNotMatch(markup, /#1234ab|#56cd78/i);
  }
});

test("das Fragezeichen liegt ganz in der freien Form, auch wo deren Mitte leer ist", () => {
  const shapes: Record<string, Points> = {
    C: [[.1, .1], [.5, .1], [.5, .3], [.25, .3], [.25, .7], [.5, .7], [.5, .9], [.1, .9]],
    Sichel: [[.55, .1], [.92, .14], [.95, .5], [.9, .88], [.55, .9], [.78, .72], [.84, .5], [.78, .28]],
    Dreieck: [[.2, .8], [.8, .8], [.5, .2]],
    "über den Rand": [[-.2, .2], [.3, .2], [.3, .5], [-.2, .5]],
  };
  for (const [name, points] of Object.entries(shapes)) {
    const box = polygonMarkBox(points);
    assert.ok(box && box.width > .02, name);
    for (let at = .01; at < 1; at += .049) for (const [x, y] of [[at, .01], [at, .99], [.01, at], [.99, at]]) {
      const [px, py] = [box.left + x * box.width, box.top + y * box.height];
      assert.ok(inside(points, px, py) && px >= 0 && py >= 0, `${name}: ${px}, ${py}`);
    }
  }
  const middle = polygonMarkBox([[.1, .4], [.9, .4], [.9, .6], [.1, .6]])!;
  assert.ok(Math.abs(middle.left + middle.width / 2 - .5) < .01, "ein langer Balken trägt es in der Mitte");
  for (const empty of [[], [[.1, .1], [.2, .2]], [[.1, .1], [.5, .5], [.9, .9]], [[1.2, 1.2], [1.5, 1.2], [1.5, 1.5]], [[Number.NaN, 0], [1, 0], [1, 1]]] as Points[]) assert.equal(polygonMarkBox(empty), null);
  assert.equal(polygonMarkBox(Array.from({ length: 100_000 }, (_one, index) => [index % 2, index / 100_000])), null);
});

test("nur die gefragte Maske trägt ein Fragezeichen: aufrecht, im sichtbaren Teil und nur auf der Vorderseite", () => {
  const rect: OcclusionShape = { kind: "rect", left: .2, top: .3, width: .2, height: .1, angle: 0 };
  assert.equal(mark.exec(html(rect, "question"))?.[1], "left:20%;top:30%;width:20%;height:10%");
  const [, box, sign] = mark.exec(html({ ...rect, angle: 90 }, "question"))!;
  assert.match(box, /transform:rotate\(90deg\)$/);
  assert.equal(sign, "transform:rotate(-90deg)");
  assert.equal(mark.exec(html({ ...rect, left: .9 }, "question"))?.[1], "left:90%;top:30%;width:10%;height:10%");
  assert.doesNotMatch(html(rect, "question", 2), /mask-mark/);
  assert.doesNotMatch(html(rect, "answer"), /mask-mark/);
  assert.doesNotMatch(html(rect, "question"), /\?/);
  assert.doesNotMatch(html({ kind: "overlay", question: "q.svg", answer: null }, "question"), /mask-mark/);
});

test("die Lösung wird außen umrandet, an derselben Stelle und erst auf der Rückseite", () => {
  const place = "left:20%;top:30%;width:20%;height:10%;transform:rotate(45deg)";
  const rect: OcclusionShape = { kind: "rect", left: .2, top: .3, width: .2, height: .1, angle: 45 };
  assert.ok(html(rect, "question").includes(`mask-target" style="${place}"`));
  assert.ok(html(rect, "answer").includes(`mask-outline" style="${place}"`));
  assert.doesNotMatch(html(rect, "question"), /mask-outline|mask-solution/);
  const polygon = html({ kind: "polygon", points: [[0, 0], [.1, .2], [.2, .1]] }, "answer");
  assert.match(polygon, /<polygon class="mask-outline"[^>]* points="0,0 0\.1,0\.2 0\.2,0\.1" mask="url\(#core-mask-0\)"\/>/);
  assert.match(polygon, /<mask id="core-mask-0"[^>]*>.*<polygon class="mask-inside"[^>]* points="0,0 0\.1,0\.2 0\.2,0\.1"\/><\/mask>/);
});

test("übrig sind auf der Rückseite nur Masken mit eigener Karte, nie dauerhafte, Beschriftungen, die Lösung oder ganze Maskenbilder", () => {
  const rect = (left: number): OcclusionShape => ({ kind: "rect", left, top: .1, width: .1, height: .1, angle: 0 });
  const masks = [
    { id: "gefragt", ordinal: 1, alwaysOccluded: true, shape: rect(.1) },
    { id: "eigene", ordinal: 2, alwaysOccluded: false, shape: rect(.2) },
    // Anki's „Alle verdecken“ keeps its masks covered on the other cards, but each has a card of its own.
    { id: "importiert", ordinal: 3, alwaysOccluded: true, shape: { kind: "polygon" as const, points: [[.3, .1], [.4, .1], [.4, .2]] as Points } },
    { id: "dauerhaft", ordinal: 0, alwaysOccluded: true, shape: rect(.5) },
    { id: "text", ordinal: 2, alwaysOccluded: true, shape: { kind: "text" as const, left: .6, top: .1, text: "Vorhof", scale: 1, fontSize: null, angle: 0 } },
  ];
  const show = (mode: "hide-all-guess-one" | "hide-one-guess-one", side: "question" | "answer", shown = masks) => occlusionHtml({ kind: "image-occlusion", image: "bild.png", mode, masks: shown }, 1, side, "Bild");
  const places = (html: string) => [...html.matchAll(/mask-rest"(?: style="left:(\d+)%|[^>]* points="([^"]*)")/g)].map((match) => match[1] ?? match[2]).sort();
  assert.deepEqual(places(show("hide-all-guess-one", "answer")), ["0.3,0.1 0.4,0.1 0.4,0.2", "20"].sort());
  assert.deepEqual(places(show("hide-one-guess-one", "answer")), ["0.3,0.1 0.4,0.1 0.4,0.2"]);
  assert.match(show("hide-all-guess-one", "answer"), /mask-muted" style="left:50%/);
  for (const mode of ["hide-all-guess-one", "hide-one-guess-one"] as const) {
    assert.equal(hasRestMasks(show(mode, "answer")), true);
    assert.equal(hasRestMasks(show(mode, "question")), false, "die Vorderseite verrät nichts");
    assert.equal(hasRestMasks(show(mode, "answer", masks.filter(({ id }) => ["gefragt", "dauerhaft", "text"].includes(id)))), false);
  }
  assert.equal(hasRestMasks(show("hide-all-guess-one", "answer", [{ id: "bild", ordinal: 1, alwaysOccluded: false, shape: { kind: "overlay", question: "q.svg", answer: "a.svg" } }])), false);
});
