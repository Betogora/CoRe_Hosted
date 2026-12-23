import assert from "node:assert/strict";
import test from "node:test";
import { defaultViewId, documentTitle, isMenuViewId, navigationItems } from "./menuModel.ts";

test("lists the navigation items in product order", () => {
  assert.deepStrictEqual(navigationItems, [
    { id: "uebersicht", label: "Heute", iconKey: "home" },
    { id: "lernen", label: "Lernen", iconKey: "learn" },
    { id: "neue-karten", label: "Erstellen", iconKey: "plus" },
    { id: "pruefungen", label: "Prüfung", iconKey: "exam" },
    { id: "kartenstapel", label: "Karten", iconKey: "layers" },
  ]);
});

test("uses today as the default view", () => {
  assert.equal(defaultViewId, "uebersicht");
});

test("keeps statistics, help and simulator routable outside the primary navigation, settings not", () => {
  for (const viewId of ["statistik", "hilfe", "simulator"]) {
    assert.equal(isMenuViewId(viewId), true);
    assert.equal(navigationItems.some((item) => item.id === viewId), false);
  }
  assert.equal(isMenuViewId("einstellungen"), false);
});

test("titles the browser tab with the area, in a study session with its deck", () => {
  assert.equal(documentTitle("kartenstapel"), "Karten – CoRe");
  assert.equal(documentTitle("pruefungen"), "Prüfung – CoRe");
  assert.equal(documentTitle("hilfe"), "Hilfe – CoRe");
  assert.equal(documentTitle("lernen", "Anatomie"), "Lernen – Anatomie – CoRe");
});
