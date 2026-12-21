import assert from "node:assert/strict";
import test from "node:test";
import { restoreScroll, type ScrollOffsets } from "./historyScroll.ts";

/** A page whose content is `height` tall: writes past it stop at its end, as the browser clamps them. */
function fakePage(height: number) {
  let offsets: ScrollOffsets = { window: 0, region: 0 };
  let frames: Array<() => void> = [];
  let userScroll: (() => void) | null = null;
  let time = 0;
  const page = {
    height,
    writes: 0,
    read: () => offsets,
    write(next: ScrollOffsets) {
      page.writes += 1;
      offsets = { window: Math.min(next.window, page.height), region: Math.min(next.region, page.height) };
    },
    frame(callback: () => void) {
      frames.push(callback);
      return () => {
        frames = frames.filter((frame) => frame !== callback);
      };
    },
    now: () => time,
    onUserScroll(callback: () => void) {
      userScroll = callback;
      return () => {
        userScroll = null;
      };
    },
    /** Runs one frame 16 ms later. */
    tick() {
      time += 16;
      const due = frames;
      frames = [];
      due.forEach((frame) => frame());
    },
    get pending() {
      return frames.length;
    },
    get listening() {
      return userScroll !== null;
    },
    scrollByUser() {
      userScroll?.();
    },
  };
  return page;
}

test("restores the offsets once they hold, and stops", () => {
  const page = fakePage(2000);
  restoreScroll({ window: 0, region: 640 }, page);
  for (let frame = 0; frame < 10; frame += 1) page.tick();
  assert.deepEqual(page.read(), { window: 0, region: 640 });
  assert.equal(page.pending, 0);
  assert.equal(page.listening, false);
});

test("keeps writing while a late list grows until the offset fits", () => {
  const page = fakePage(300);
  restoreScroll({ window: 900, region: 0 }, page);
  for (let frame = 0; frame < 5; frame += 1) page.tick();
  assert.equal(page.read().window, 300);
  page.height = 2000;
  for (let frame = 0; frame < 10; frame += 1) page.tick();
  assert.equal(page.read().window, 900);
  assert.equal(page.pending, 0);
});

test("gives up when the offset never fits", () => {
  const page = fakePage(300);
  restoreScroll({ window: 900, region: 0 }, page);
  for (let frame = 0; frame < 200; frame += 1) page.tick();
  assert.equal(page.pending, 0);
  assert.ok(page.writes < 200);
});

test("the user's own scrolling ends the restore", () => {
  const page = fakePage(300);
  restoreScroll({ window: 900, region: 0 }, page);
  page.tick();
  page.scrollByUser();
  const writes = page.writes;
  page.tick();
  assert.equal(page.writes, writes);
  assert.equal(page.pending, 0);
});

test("cancel stops before the first write", () => {
  const page = fakePage(2000);
  const cancel = restoreScroll({ window: 400, region: 0 }, page);
  cancel();
  page.tick();
  assert.equal(page.writes, 0);
  assert.equal(page.listening, false);
});
