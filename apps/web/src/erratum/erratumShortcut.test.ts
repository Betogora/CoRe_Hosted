import assert from "node:assert/strict";
import test from "node:test";
import { erratumShortcutKeys, isErratumShortcut } from "./erratumShortcut.ts";

const key = (overrides: Partial<Parameters<typeof isErratumShortcut>[0]>) => ({ code: "Period", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...overrides });

test("das Kürzel ist Strg+Umschalt+Punkt beziehungsweise ⌘⇧Punkt", () => {
  assert.equal(isErratumShortcut(key({ ctrlKey: true, shiftKey: true })), true);
  assert.equal(isErratumShortcut(key({ metaKey: true, shiftKey: true })), true);
  assert.equal(isErratumShortcut(key({ ctrlKey: true })), false);
  assert.equal(isErratumShortcut(key({ shiftKey: true })), false);
  assert.equal(isErratumShortcut(key({ ctrlKey: true, shiftKey: true, code: "Comma" })), false);
});

test("AltGr (Strg+Alt unter Windows) löst das Kürzel nicht aus", () => {
  assert.equal(isErratumShortcut(key({ ctrlKey: true, altKey: true, shiftKey: true })), false);
});

test("die Beschriftung folgt der Plattform", () => {
  assert.deepEqual(erratumShortcutKeys("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), ["Strg", "Umschalt", "Punkt"]);
  assert.deepEqual(erratumShortcutKeys("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)"), ["⌘", "⇧", "Punkt"]);
});
