import assert from "node:assert/strict";
import test from "node:test";
import { cssMediaNames, hasNightSurfaces, hasOwnDesign } from "./originalLayout.ts";

test("Eigene Bausteine erkennt CoRe an eigenen Namen, auch in Medienregeln, nicht an Ankis Namen", () => {
  assert.equal(hasOwnDesign(".card{color:red}/* .eigen{} */.nightMode .cloze{color:blue}@media (max-width:420px){#answer{margin:0}}"), false);
  assert.equal(hasOwnDesign("@media print{.card{color:red}.titel{color:red}}"), true);
  assert.equal(hasOwnDesign("@import url(x.css);.titel{color:red}"), true);
  assert.equal(hasOwnDesign(".card{color:red;".repeat(20_000)), false, "ohne schließende Klammern bleibt die Laufzeit linear");
});

test("Eingebettete Schriften im CSS kosten keine quadratische Zeit", () => {
  const css = `@font-face{font-family:x;src:url(data:font/woff2;base64,${"A".repeat(300_000)})}.card{font-family:x}`;
  const start = performance.now();
  assert.equal(hasOwnDesign(css), false);
  assert.ok(performance.now() - start < 1_000);
});

test("Medien im CSS werden erkannt, auch neben einer kaputten Adresse aus Leerzeichen", () => {
  assert.deepEqual(cssMediaNames(`.a{background:url( "_a b.png" )}.b{src:url(_c.woff2)}.c{src:url('data:x')}.d{src:url(https://x.example/d.png)}.e{src:url()}`), ["_a b.png", "_c.woff2"]);
  const start = performance.now();
  assert.deepEqual(cssMediaNames(`url(${" ".repeat(20_000)}`), []);
  assert.ok(performance.now() - start < 1_000);
});

test("Eine eigene Dunkelfassung hat, wer Flächen für die Nacht färbt, nicht wer nur Schrift aufhellt", () => {
  const night = (css: string, front = "") => hasNightSurfaces({ css, templates: [{ front, back: "" }] });
  assert.equal(night(".card{background:#fff}.nightMode .cloze{color:lightblue}.nightMode .kasten{border-color:#ccc}"), false);
  assert.equal(night("/* .nightMode{background:#000} */.nightMode a:hover{background:#333}"), false);
  assert.equal(night(".nightMode .kasten{color:#eee;background:#143c3c}"), true);
  assert.equal(night("@media (max-width:400px){.night_mode.card{--grund:#222}}"), true);
  assert.equal(night("", "<style>.card.nightMode{background-color:#222}</style>{{Frage}}"), true);
});
