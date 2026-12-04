import assert from "node:assert/strict";
import test from "node:test";
import { RATING_SHORTCUT_KEYS, resolveReviewShortcut, reviewShortcutGroups } from "./reviewShortcuts.ts";

const question = { hasCurrent: true, showAnswer: false };
const answer = { hasCurrent: true, showAnswer: true };

test("review keys follow Anki: Space/Enter reveal and then rate Gut, only 1–4 rate", () => {
  assert.deepEqual(resolveReviewShortcut({ key: " " }, question), { type: "reveal" });
  assert.deepEqual(resolveReviewShortcut({ key: "Enter" }, question), { type: "reveal" });
  assert.deepEqual(resolveReviewShortcut({ key: " " }, answer), { type: "rate", rating: "good" });
  assert.deepEqual(resolveReviewShortcut({ key: "Enter" }, answer), { type: "rate", rating: "good" });
  assert.deepEqual(["1", "2", "3", "4"].map((key) => resolveReviewShortcut({ key }, answer)), ["again", "hard", "good", "easy"].map((rating) => ({ type: "rate", rating })));
  assert.equal(resolveReviewShortcut({ key: "3" }, question), null);
  for (const key of ["a", "h", "g"]) assert.equal(resolveReviewShortcut({ key }, answer), null, key);
});

test("E edits the card, U and Ctrl/Cmd+Z take back the last rating even after the last card", () => {
  assert.deepEqual(resolveReviewShortcut({ key: "e" }, answer), { type: "edit" });
  assert.deepEqual(resolveReviewShortcut({ key: "E" }, question), { type: "edit" });
  assert.deepEqual(resolveReviewShortcut({ key: "u" }, question), { type: "undo" });
  assert.deepEqual(resolveReviewShortcut({ key: "z", ctrlKey: true }, answer), { type: "undo" });
  assert.deepEqual(resolveReviewShortcut({ key: "z", metaKey: true }, { hasCurrent: false }), { type: "undo" });
  assert.equal(resolveReviewShortcut({ key: "e" }, { hasCurrent: false }), null);
  assert.equal(resolveReviewShortcut({ key: "z", ctrlKey: true, shiftKey: true }, answer), null);
});

test("Ctrl/Cmd+1–7 flag the current card, `?` opens the overview also with Shift", () => {
  assert.deepEqual(resolveReviewShortcut({ key: "1", ctrlKey: true }, answer), { type: "flag", flag: 1 });
  assert.deepEqual(resolveReviewShortcut({ key: "7", metaKey: true }, question), { type: "flag", flag: 7 });
  assert.equal(resolveReviewShortcut({ key: "8", ctrlKey: true }, answer), null);
  assert.equal(resolveReviewShortcut({ key: "1", ctrlKey: true }, { hasCurrent: false }), null);
  assert.equal(resolveReviewShortcut({ key: "1", ctrlKey: true, shiftKey: true }, answer), null);
  assert.deepEqual(resolveReviewShortcut({ key: "3", ctrlKey: true, target: { tagName: "INPUT" } }, answer), { type: "flag", flag: 3 }, "auch aus dem Antwortfeld");
  assert.equal(resolveReviewShortcut({ key: "z", ctrlKey: true, target: { tagName: "INPUT" } }, answer), null, "Strg+Z bleibt beim Feld");
  assert.deepEqual(resolveReviewShortcut({ key: "?", shiftKey: true }, { hasCurrent: false }), { type: "shortcuts" });
  assert.equal(resolveReviewShortcut({ key: "?", ctrlKey: true }, answer), null);
  assert.equal(resolveReviewShortcut({ key: "?", target: { tagName: "INPUT" } }, answer), null);
});

test("the overview names the keys the resolver reads", () => {
  const rows = new Map(reviewShortcutGroups("Strg", ["Nochmal", "Schwer", "Gut", "Leicht"]).flatMap((group) => group.shortcuts));
  assert.equal(rows.get(`${RATING_SHORTCUT_KEYS.again}–${RATING_SHORTCUT_KEYS.easy}`), "Bewerten: Nochmal, Schwer, Gut, Leicht");
  assert.deepEqual(resolveReviewShortcut({ key: "e" }, answer), { type: "edit" });
  assert.ok(rows.has("E"));
  assert.ok(rows.has("U oder Strg + Z"));
  assert.ok(rows.has("Strg + 1–7"));
});

test("keys typed into fields stay theirs", () => {
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) {
    assert.equal(resolveReviewShortcut({ key: "z", ctrlKey: true, target: { tagName } }, answer), null, tagName);
    assert.equal(resolveReviewShortcut({ key: "e", target: { tagName } }, answer), null, tagName);
    assert.equal(resolveReviewShortcut({ key: "3", target: { tagName } }, answer), null, tagName);
  }
  assert.equal(resolveReviewShortcut({ key: "u", target: { isContentEditable: true } }, answer), null);
});

test("a focused control keeps only Space and Enter", () => {
  for (const tagName of ["BUTTON", "A", "SUMMARY"]) {
    const target = { tagName };
    for (const key of [" ", "Enter"]) assert.equal(resolveReviewShortcut({ key, target }, answer), null, `${tagName} ${key}`);
    assert.deepEqual(resolveReviewShortcut({ key: "1", target }, answer), { type: "rate", rating: "again" });
    assert.deepEqual(resolveReviewShortcut({ key: "u", target }, answer), { type: "undo" });
    assert.deepEqual(resolveReviewShortcut({ key: "Escape", target }, answer), { type: "exit" });
  }
  assert.deepEqual(resolveReviewShortcut({ key: " ", target: { tagName: "IFRAME" } }, question), { type: "reveal" });
});
