import assert from "node:assert/strict";
import test from "node:test";
import { visibleTemplate } from "./safeTemplate.ts";

test("Vorlagen ohne Skripte lassen weg, was ihr CSS auf dieser Seite versteckt", () => {
  const css = `
    .front .answer, .back > .question { display: none }
    .word .reading { visibility: hidden } .word:hover .reading { visibility: visible }
    [data-side="front"] #note { display: none } .front .shown.answer { display: block }
    @media (max-width: 400px) { .wide { display: none } }`;
  const side = (name: string) => visibleTemplate(
    `<div class="${name}" data-side="${name}"><p class="question">Frage</p><section><p class="answer">Antwort</p></section><p class="answer shown">Hinweis</p>`
    + `<div class="word">Wort<i class="reading">Lesung</i></div><b id="note">Notiz</b><i class="wide">Breit</i></div>`, css).replace(/<[^>]*>/g, " ").split(/\s+/).filter(Boolean);
  assert.deepEqual(side("front"), ["Frage", "Hinweis", "Wort", "Breit"]);
  assert.deepEqual(side("back"), ["Antwort", "Hinweis", "Wort", "Notiz", "Breit"]);
});

test("Abschnittsmarken in versteckten Elementen bleiben, spätere Regeln und Inline-Stile gehen vor", () => {
  assert.equal(visibleTemplate(`<i class="a">x{{#Feld}}y</i>z{{/Feld}}`, ".a { display: none }"), "{{#Feld}}z{{/Feld}}");
  assert.equal(visibleTemplate(`<i class="a">x</i>`, ".a { display: none } .a { display: inline }"), "<i>x</i>");
  assert.equal(visibleTemplate(`<i class="a" style="display: inline">x</i><i hidden>y</i>`, ".a { display: none }"), `<i style="display: inline">x</i>`);
});

test("Zeichnungen der Vorlage hängen an ihrem CSS und hinterlassen ohne es nur ihren Text", () => {
  assert.equal(visibleTemplate(`<svg viewBox="0 0 9 9"><rect class="box"/><text class="number">{{Nummer}}</text><text>{{Symbol}}</text></svg>`, "").replace(/\s+/g, " ").trim(), "{{Nummer}} {{Symbol}}");
});
