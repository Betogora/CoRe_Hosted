import assert from "node:assert/strict";
import test from "node:test";
import { buildSrcdoc } from "./presentationFrame.ts";

const DEVICE = ".a{color:red}@media screen and ( prefers-color-scheme : DARK ){.a{color:white}}@media (prefers-color-scheme:light){.a{color:black}}";

test("Regeln für dunkle und helle Geräte folgen im Originallayout CoRes Design", () => {
  const dark = buildSrcdoc("", DEVICE, "dark", true, "card card1");
  assert.ok(dark.includes(".a{color:red}@media screen and (min-width:0){.a{color:white}}@media (max-width:0){.a{color:black}}"));
  const light = buildSrcdoc("", DEVICE, "light", true, "card card1");
  assert.ok(light.includes("@media screen and (max-width:0){.a{color:white}}@media (min-width:0){.a{color:black}}"));
  const start = performance.now();
  buildSrcdoc("", `@media (${" ".repeat(200_000)}prefers-color-scheme${" ".repeat(200_000)}`, "dark", true, "card card1");
  assert.ok(performance.now() - start < 1_000);
});

test("Ankis Farbnamen gelten nur im Originallayout, folgen der Nachtklasse und weichen jedem Wert des Autors", () => {
  const layout = buildSrcdoc("", ":root{--fg:#123456}", "dark", true, "card card1");
  const names = ":where(:root){--canvas:#ffffff;--fg:#020202}:where(:root.nightMode){--canvas:#2c2c2c;--fg:#fcfcfc}";
  assert.ok(layout.indexOf(names) >= 0 && layout.indexOf(names) < layout.indexOf(":root{--fg:#123456}"));
  assert.doesNotMatch(buildSrcdoc("", "", "dark", true), /--canvas/);
});
