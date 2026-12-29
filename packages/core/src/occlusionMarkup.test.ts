import assert from "node:assert/strict";
import test from "node:test";
import type { OcclusionShape } from "./coreTypes.ts";
import { occlusionHtml, polygonMarkBox } from "./occlusionMarkup.ts";

type Points = Array<[number, number]>;
const inside = (points: Points, x: number, y: number) => points.reduce((is, [ax, ay], index) => {
  const [bx, by] = points[(index + 1) % points.length];
  return (ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !is : is;
}, false);
const html = (shape: OcclusionShape, side: "question" | "answer", ordinal = 1) =>
  occlusionHtml({ kind: "image-occlusion", image: "bild.png", mode: "hide-all-guess-one", masks: [{ id: "a", ordinal: 1, alwaysOccluded: false, shape }] }, ordinal, side, "Bild");
const mark = /<span class="mask mask-mark" aria-hidden="true" style="([^"]*)"><i(?: style="([^"]*)")?><\/i><\/span>/;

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
