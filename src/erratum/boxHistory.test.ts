import assert from "node:assert/strict";
import test from "node:test";
import { addBox, boxBetween, EMPTY_BOX_HISTORY, redoBoxes, removeBox, undoBoxes, type ErratumBox } from "./boxHistory.ts";

const viewport = { width: 1440, height: 900 };
const first: ErratumBox = { x: 10, y: 20, width: 100, height: 50 };
const second: ErratumBox = { x: 300, y: 400, width: 80, height: 40 };

test("eine Box entsteht aus zwei Punkten in beliebiger Ziehrichtung und endet am Viewport", () => {
  assert.deepEqual(boxBetween({ x: 200, y: 300 }, { x: 100.4, y: 120.6 }, viewport), { x: 100, y: 121, width: 100, height: 179 });
  assert.deepEqual(boxBetween({ x: 1400, y: 880 }, { x: 1600, y: 1000 }, viewport), { x: 1400, y: 880, width: 40, height: 20 });
  assert.deepEqual(boxBetween({ x: -50, y: -20 }, { x: 30, y: 40 }, viewport), { x: 0, y: 0, width: 30, height: 40 });
});

test("ein Klick oder ein zu kurzer Zug ergibt keine Box", () => {
  assert.equal(boxBetween({ x: 100, y: 100 }, { x: 100, y: 100 }, viewport), null);
  assert.equal(boxBetween({ x: 100, y: 100 }, { x: 107, y: 300 }, viewport), null);
  assert.equal(boxBetween({ x: 100, y: 100 }, { x: 300, y: 107 }, viewport), null);
  assert.deepEqual(boxBetween({ x: 100, y: 100 }, { x: 108, y: 108 }, viewport), { x: 100, y: 100, width: 8, height: 8 });
});

test("Rückgängig und Wiederholen laufen schrittweise durch Anlegen und Entfernen", () => {
  const one = addBox(EMPTY_BOX_HISTORY, first);
  const two = addBox(one, second);
  const removed = removeBox(two, first);
  assert.deepEqual(removed.boxes, [second]);

  const restored = undoBoxes(removed);
  assert.deepEqual(restored.boxes, [first, second]);
  assert.equal(restored.boxes[0], first, "Rückgängig behält die Identität der Box");
  assert.deepEqual(undoBoxes(restored).boxes, [first]);
  assert.deepEqual(undoBoxes(undoBoxes(undoBoxes(restored))).boxes, []);

  const redone = redoBoxes(redoBoxes(redoBoxes(undoBoxes(undoBoxes(undoBoxes(removed))))));
  assert.deepEqual(redone.boxes, [second]);
  assert.equal(redone.future.length, 0);
});

test("ohne Verlauf ändern Rückgängig und Wiederholen nichts", () => {
  assert.equal(undoBoxes(EMPTY_BOX_HISTORY), EMPTY_BOX_HISTORY);
  assert.equal(redoBoxes(EMPTY_BOX_HISTORY), EMPTY_BOX_HISTORY);
  const one = addBox(EMPTY_BOX_HISTORY, first);
  assert.equal(redoBoxes(one), one);
});

test("eine neue Box nach Rückgängig verwirft den Wiederholen-Zweig", () => {
  const undone = undoBoxes(addBox(addBox(EMPTY_BOX_HISTORY, first), second));
  assert.equal(undone.future.length, 1);
  const branched = addBox(undone, { x: 1, y: 2, width: 30, height: 40 });
  assert.equal(branched.future.length, 0);
  assert.equal(redoBoxes(branched), branched);
});

test("eine unbekannte Box zu entfernen legt keinen Verlaufsschritt an", () => {
  const one = addBox(EMPTY_BOX_HISTORY, first);
  assert.equal(removeBox(one, { ...first }), one);
});
