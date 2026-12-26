import assert from "node:assert/strict";
import test from "node:test";
import { cssMediaNames, hasOwnDesign } from "./originalLayout.ts";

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
