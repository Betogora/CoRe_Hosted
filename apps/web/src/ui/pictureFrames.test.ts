import assert from "node:assert/strict";
import test from "node:test";
import { isLargePicture, letterbox } from "./pictureFrames.ts";

test("only large pictures count as such: no symbols, logos or lines of a formula", () => {
  for (const [width, height] of [[314, 147], [120, 72], [90, 240]]) assert.equal(isLargePicture(width, height), true);
  for (const [width, height] of [[48, 48], [110, 110], [220, 48], [400, 40], [0, 0]]) assert.equal(isLargePicture(width, height), false);
});

test("the empty strips beside a picture in a box of another shape are found", () => {
  assert.deepEqual(letterbox(300, 150, 600, 300), { x: 0, y: 0 });
  assert.deepEqual(letterbox(300, 400, 100, 200), { x: 50, y: 0 });
  assert.deepEqual(letterbox(300, 400, 300, 100), { x: 0, y: 150 });
  assert.deepEqual(letterbox(300, 400, 0, 0), { x: 0, y: 0 });
});
