import assert from "node:assert/strict";
import test from "node:test";
import { installFocusRing } from "./focusRing.ts";

function fakeDocument() {
  const target = new EventTarget();
  const attributes = new Map<string, string>();
  const documentElement = {
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
  } as unknown as HTMLElement;
  const fake = Object.assign(target, { documentElement }) as unknown as Document;
  installFocusRing(fake);
  const key = (value: string) => target.dispatchEvent(Object.assign(new Event("keydown"), { key: value }));
  const focus = () => target.dispatchEvent(new Event("focusin"));
  return { ring: () => attributes.get("data-focus-ring"), key, focus, pointer: () => target.dispatchEvent(new Event("pointerdown")) };
}

test("a focus move after Enter, Space or Escape hides the ring until a navigation key", () => {
  for (const action of ["Enter", " ", "Escape"]) {
    const page = fakeDocument();
    page.key(action);
    page.focus();
    assert.equal(page.ring(), "off", action);
    page.key("Tab");
    assert.equal(page.ring(), undefined, "Tab zeigt den Rahmen sofort wieder");
    page.focus();
    assert.equal(page.ring(), undefined);
  }
});

test("without a focus move or after a pointer the ring keeps the browser's behaviour", () => {
  const page = fakeDocument();
  page.key("Enter");
  assert.equal(page.ring(), undefined, "Enter ohne Fokuswechsel");
  page.pointer();
  page.focus();
  assert.equal(page.ring(), undefined);
  page.key("ArrowDown");
  page.focus();
  assert.equal(page.ring(), undefined);
});
