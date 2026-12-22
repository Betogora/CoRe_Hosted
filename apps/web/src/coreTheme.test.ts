import assert from "node:assert/strict";
import test from "node:test";
import { CORE_THEME_STORAGE_KEY, setCoreTheme, resolveCoreTheme } from "./coreTheme.ts";

test("core theme defaults invalid and missing preferences to light", () => {
  assert.equal(resolveCoreTheme(undefined), "light");
  assert.equal(resolveCoreTheme("system"), "light");
  assert.equal(resolveCoreTheme("light"), "light");
  assert.equal(resolveCoreTheme("dark"), "dark");
});

test("setting a theme applies the chosen value to the document and stores it, also when it is already active", () => {
  const stored = new Map<string, string>();
  const attributes = new Map<string, string>();
  const globals = globalThis as { window?: unknown; document?: unknown };
  const previous = { window: globals.window, document: globals.document };
  globals.window = { localStorage: { setItem: (key: string, value: string) => stored.set(key, value) } };
  globals.document = { documentElement: { setAttribute: (name: string, value: string) => attributes.set(name, value) } };
  try {
    for (const theme of ["dark", "dark", "light"] as const) {
      assert.equal(setCoreTheme(theme), theme);
      assert.equal(attributes.get("data-core-theme"), theme);
      assert.equal(stored.get(CORE_THEME_STORAGE_KEY), theme);
    }
  } finally {
    globals.window = previous.window;
    globals.document = previous.document;
  }
});
