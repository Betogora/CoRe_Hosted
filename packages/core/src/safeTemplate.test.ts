import assert from "node:assert/strict";
import test from "node:test";
import { authorHeadings, compileSafeTemplate, hiddenByScripts, rubyText, visibleField, visibleTemplate } from "./safeTemplate.ts";

test("Vorlagen ohne Skripte lassen weg, was ihr CSS auf dieser Seite versteckt", () => {
  const css = `
    .front .answer, .back > .question { display: none }
    .word .reading { visibility: hidden } .word:hover .reading { visibility: visible }
    [data-side="front"] #note { display: none } .front .shown.answer { display: block }
    @media (max-width: 400px) { .wide { display: none } }`;
  const side = (name: string) => visibleTemplate(
    `<div class="${name}" data-side="${name}"><p class="question">Frage</p><section><p class="answer">Antwort</p></section><p class="answer shown">Hinweis</p>`
    + `<div class="word">Wort<i class="reading">Lesung</i></div><b id="note">Notiz</b><i class="wide">Breit</i></div>`, css, 0).replace(/<[^>]*>/g, " ").split(/\s+/).filter(Boolean);
  assert.deepEqual(side("front"), ["Frage", "Hinweis", "Wort", "Breit"]);
  assert.deepEqual(side("back"), ["Antwort", "Hinweis", "Wort", "Notiz", "Breit"]);
});

test("Auch zusammengeklappt, durchsichtig oder aus dem Bild geschoben ist versteckt", () => {
  const side = (css: string) => visibleTemplate('<b class="a">{{Lösung}}</b>{{Frage}}', css, 0);
  for (const css of [".a{max-height:0;overflow:hidden}", ".a{height:0px;overflow:hidden}", ".a{color:transparent}", ".a{position:absolute;left:-9999px}", ".a{text-indent:-9999px}", ".a{color:rgba(0, 0, 0, 0)}"]) assert.equal(side(css), "{{Frage}}", css);
  for (const css of [".a{height:0}", ".a{max-height:0.5em;overflow:hidden}", ".a{color:transparent;-webkit-background-clip:text}", ".a{left:-10px}", ".a{left:-100%}", ".a{height:0;overflow:hidden;padding-bottom:56.25%}", ".a{color:rgba(0, 0, 0, 0.5)}", ".a{background-color:transparent}"]) assert.match(side(css), /Lösung/, css);
});

test("Läuft das Script nicht, fehlt vorn, was es ausgeblendet hätte", () => {
  const side = (script: string) => {
    const front = `{{Frage}}<b id="a" class="b">{{Lösung}}</b><script>${script}</script>`;
    return visibleTemplate(front, "", 0, hiddenByScripts(front, ".weg{display:none}.rot{color:red}")).includes("Lösung");
  };
  for (const script of ["document.getElementById('a').style.display = 'none'", "const box = document.querySelector('#a'); if (x) { box.hidden = true; }", "$('#a').hide()", "document.getElementById(\"a\").remove()",
    "document.getElementById('a').classList.add('weg')", "document.getElementById('a').className = 'weg'", "$('#a').css('display', 'none')", "$('.b').css({ opacity: 0 })", "document.querySelectorAll('.b').forEach((box) => {\n  box.style.display = 'none'; });", "a.style.display = 'none'",
    "document.getElementById('a').innerHTML = ''", "a.setAttribute('style', 'color:red; display: none')", "a.style.cssText = 'display:none'", "a.style = 'opacity:0'", "$('#a').attr('style', 'display:none')",
    "a.className = 'box weg'", "a.classList.add('box', 'weg')", "a.classList.replace('box', 'weg')", "a.setAttribute('class', 'weg')", "a.toggleAttribute('hidden', true)", "a.hidden = 1", "a.replaceChildren()", "$('#a').empty()", "$('#a').text('')", `const text = "${"a".repeat(200_000)}"; a.hidden = true`]) assert.equal(side(script), false, script.slice(0, 99));
  for (const script of ["document.getElementById('a').style.color = 'red'", "const box = document.querySelector('#a'); other.hidden = true", "document.getElementById('a').style.opacity = 0.5",
    "document.getElementById('a').classList.add('rot')", "// document.getElementById('a').hidden = true", "$('#a').hide().fadeIn()", "a.className = 'box rot'", "a.toggleAttribute('hidden', false)", "a.style.cssText = 'opacity: 0.5'", "a.innerHTML = '<i style=\"display:none\">x</i>'", "$('#a').text('x')"]) assert.equal(side(script), true, script);
});

test("Auch ein Script aus lauter Leerraum oder Wiederholungen ist schnell geprüft", () => {
  const started = performance.now();
  for (const start of ["<script ", "a.className =", "display ", "setAttribute('class',", ".style='", "a.className='x',", "' "]) hiddenByScripts(`<b id="a">x</b><script>${start.repeat(30_000)}</script>`, "");
  for (const word of ["display", "opacity", "a"]) hiddenByScripts(`<b id="a">x</b><script>${word}${" ".repeat(100_000)}</script>`, "");
  assert.ok(performance.now() - started < 2000);
});

test("Abschnittsmarken in versteckten Elementen bleiben, spätere Regeln und Inline-Stile gehen vor", () => {
  assert.equal(visibleTemplate(`<i class="a">x{{#Feld}}y</i>z{{/Feld}}`, ".a { display: none }", 0), "{{#Feld}}z{{/Feld}}");
  assert.equal(visibleTemplate(`<i class="a">x</i>`, ".a { display: none } .a { display: inline }", 0), "<i>x</i>");
  assert.equal(visibleTemplate("<template><template>{{Lösung}}</template></template><dialog>x</dialog><dialog open>y</dialog>{{Wort}}", "", 0), "<dialog open>y</dialog>{{Wort}}");
  assert.equal(visibleTemplate(`<i class="a" style="display: inline">x</i><i hidden>y</i>`, ".a { display: none }", 0), `<i style="display: inline">x</i>`);
});

test("Kartennummer, !important und getrennte Angaben für display und visibility entscheiden wie im Browser", () => {
  const shown = (css: string, ordinal = 0) => visibleTemplate(`<i id="a" class="b">x</i>`, css, ordinal) !== "";
  assert.equal(shown(".b { opacity: 0; transition: opacity .3s }"), false);
  assert.equal(shown(".b { opacity: 0.0 } #a { opacity: 0.5 }"), true);
  assert.equal(shown(".b { opacity: 0; animation: fade 1s forwards }"), true);
  assert.equal(shown(".card2 .b { display: none }"), true);
  assert.equal(shown(".card2 .b { display: none }", 1), false);
  assert.equal(shown(".b { display: none !important } #a { display: block }"), false);
  assert.equal(shown(".b { display: block; visibility: hidden }"), false);
  assert.equal(shown('@import url("_f.css"); .b { display: none }'), false);
  assert.equal(shown(".b { display: none"), false);
});

test("Die Schreibrichtung aus dem CSS bleibt am Element, das übrige Design nicht", () => {
  assert.equal(visibleTemplate(`<div class="wort">{{Wort}}<i class="zahl">1</i></div><p dir="auto" class="wort">x</p>`, ".wort { direction: rtl; color: red } .zahl { direction: ltr }", 0),
    `<div dir="rtl">{{Wort}}<i dir="ltr">1</i></div><p dir="auto">x</p>`);
});

test("Ein Link mit Ziel ist kein Bedienelement, auch mit onclick", () => {
  assert.equal(visibleTemplate('<a href="{{Link}}" onclick="f()">Quelle</a><a href="#" onclick="f()">Mehr</a><a onclick="f()">Mehr</a>', "", 0), '<a href="{{Link}}">Quelle</a>');
});

test("Zeichnungen der Vorlage hängen an ihrem CSS und hinterlassen ohne es nur ihren Text", () => {
  assert.equal(visibleTemplate(`<svg viewBox="0 0 9 9"><rect class="box"/><text class="number">{{Nummer}}</text><text>{{Symbol}}</text></svg>`, "", 0).replace(/\s+/g, " ").trim(), "{{Nummer}} {{Symbol}}");
});

test("Wörter aus ::before und ::after gehören zur Vorlage, Zierzeichen und Versteckte nicht", () => {
  const css = `.note::before { content: "Notizen <1>"; position: absolute } .note.leer::before { content: none } #von::after { content: 'von A' }
    .pfeil::after { content: "\\25BC \\e001" } .loes::after { content: "L\\00f6sung" } .punkt::before { content: "•" } .zu::before { content: "Zu"; display: none } .frage:hover::before { content: "Später" }`;
  const shown = (html: string) => visibleTemplate(html, css, 0);
  assert.equal(shown(`<p class="note">{{Extra}}</p>`), "<p>Notizen &lt;1><br>{{Extra}}</p>");
  assert.equal(shown(`<p class="note leer">x</p><i id="von"></i>`), "<p>x</p><i> von A </i>");
  assert.equal(shown(`<i class="loes"></i>`), "<i> Lösung </i>");
  assert.equal(shown(`<i class="pfeil"></i><i class="punkt">x</i><i class="zu"></i><i class="frage"></i>`), "<i></i><i>x</i><i></i><i></i>");
  assert.equal(shown(`<label>{{Extra}}<input type="checkbox"><i class="loes"></i></label>`), `<label>{{Extra}}<input type="checkbox"><i></i></label>`, "beschriftet nur den Schalter");
});

test("Ein Knopf oder Link ohne Ziel mit Feld als Beschriftung gehört zur Karte, außer das CSS versteckt ihn; andere fehlen", () => {
  const css = "button.loesung { display: none }";
  assert.equal(visibleTemplate(`<button class="wahl" onclick="x()">{{A}}</button><button onclick="los()">{{#A}}Los{{/A}}</button>`, css, 0), "<div>{{A}}</div>{{#A}}{{/A}}");
  assert.equal(visibleTemplate(`{{Frage}}<button class="loesung">{{Antwort}}</button>`, css, 0), "{{Frage}}");
  assert.equal(visibleTemplate(`<script>h='<button>'+t</script>{{Frage}}<button>Prüfen</button>{{Bild}}`, css, 0), "{{Frage}}{{Bild}}");
  assert.equal(visibleTemplate('<a href="#" onclick="suche()">{{Wort}}</a><a href="javascript:hilfe()">Hilfe</a>', "", 0), '<a href="#">{{Wort}}</a>');
});

test("Eine Einblendung aus einer eigenen Regel macht durchsichtige Teile sichtbar", () => {
  const css = ".fade { opacity: 0 } .one { animation: zeige 1s forwards } .aus { animation: none }";
  assert.equal(visibleTemplate(`<i class="fade one">x</i><i class="fade">y</i><i class="fade aus">z</i>`, css, 0), "<i>x</i>");
});

test("Ein Feld bleibt unverändert, solange das CSS darin nichts versteckt", () => {
  const visible = visibleField(`<div class="satz">{{Frage}}</div>`, ".satz .zu { display: none } .ar { direction: rtl }", 0, "front");
  assert.equal(visible("Frage", '<span class="ar">x</span> Wort'), '<span class="ar">x</span> Wort');
  assert.equal(visible("Frage", 'Wort <b class="zu">Lösung</b>'), "Wort ");
  assert.equal(visible("Anderes", 'Wort <b class="zu">Lösung</b>'), 'Wort <b class="zu">Lösung</b>');
});

test("Ein zweites Bild, das das CSS nach seiner Stelle versteckt, steht vorn nicht", () => {
  const css = ".vorn li:not(:first-child) { display: none } p:first-child { display: none } i:nth-child(2) { display: none }";
  const visible = visibleField(`<div class="vorn" style="display:none">{{Bild}}<br></div><div><b>Titel</b>{{Text}}</div><div>{{Text}}{{Zusatz}}</div>`, css, 0, "front");
  assert.equal(visible("Bild", '<ul><li><img src="frage.png"></li><li><img src="beschriftet.png"></li></ul>'), '<ul><li><img src="frage.png"></li></ul>');
  assert.equal(visible("Text", "<p>eins</p><p>zwei</p>"), "<p>eins</p><p>zwei</p>", "Vor dem Feld steht schon ein Element.");
  assert.equal(visible("Text", "<i>zwei</i><i>drei</i>"), "<i>drei</i>");
  assert.equal(visible("Zusatz", "<p>eins</p>"), "<p>eins</p>", "Wie viele Elemente ein Feld davor hat, ist nicht bekannt.");
});

test("Was das CSS in einem Feld nebeneinander oder untereinander setzt, läuft ohne Gestaltung nicht zusammen", () => {
  const css = ".marken { display: flex } .zeile { display: block } .zu { display: none }";
  const visible = (side: "front" | "back") => visibleField("<div>{{Info}}</div>", css, 0, side);
  assert.equal(visible("back")("Info", '<div class="marken"><span>N2</span><span>selten</span></div>'), '<div class="marken"> <span>N2</span>  <span>selten</span> </div>');
  assert.equal(visible("front")("Info", 'Wort<span class="zeile">Satz</span>'), 'Wort <span class="core-line" class="zeile">Satz</span> ');
  assert.equal(visible("back")("Info", '<b class="hl">es</b><b class="zu">sen</b>'), '<b class="hl">es</b><b class="zu">sen</b>', "Versteckte Teile bleiben hinten stehen.");
});

test("Dreifache Klammern und geschützte Leerzeichen vor Lesungen gelten wie in Anki", () => {
  assert.deepEqual(compileSafeTemplate("{{{Wort}}}", [{ id: "f0", name: "Wort" }]).ast.nodes, [{ kind: "field", fieldId: "f0", sourceName: "Wort", filters: [] }, { kind: "text", value: "}" }]);
  assert.equal(rubyText("これは&nbsp;漢字[かんじ]", "furigana"), "これは<ruby>漢字<rt>かんじ</rt></ruby>");
  assert.equal(rubyText("日本&nbsp;語[ご]", "kanji"), "日本語");
});

test("Als Überschrift eines Felds gilt nur, was eindeutig eine ist", () => {
  const headings = (back: string) => Object.fromEntries(authorHeadings(back));
  assert.deepEqual(headings('<h3>Merkhilfe</h3><div>{{A}}</div><b>Zum Schluss:</b> {{B}}<br><b>Kurz</b> {{C}}'), { A: "Merkhilfe", B: "Zum Schluss", C: "Kurz" });
  assert.deepEqual(headings("<dl><dt>⚠️ Nebenwirkungen</dt><dd>{{A}}</dd></dl><fieldset><legend>Klinik</legend>{{B}}</fieldset>"), { A: "⚠️ Nebenwirkungen", B: "Klinik" });
  assert.deepEqual(headings('<a class="x" href="https://a.b/{{text:A}}"><button>Zur&nbsp;Quelle</button></a><button>Rot &amp; Weiß</button>{{B}}'), { A: "Zur Quelle", B: "Rot & Weiß" });
  for (const back of [
    "Was bedeutet {{A}}", "<h3>Was ist zu sehen?</h3>{{A}}", "<div>Created by Max</div>{{A}}", "<b>{{A}}</b><br>mg<br>{{B}}", "<p>Copyright (c) Beispiel GmbH. Alle Rechte vorbehalten.</p>{{A}}", "<div>&nbsp</div>{{A}}", "<h3>&uuml;ben</h3>{{A}}", "<button>Anzeigen</button>{{A}}",
    '<div data-a="{{A}}" id="Kasten">Text</div>', '<div title="Titel" class="{{A}}">', "<style>x</style><!-- Notiz: -->{{A}}", "{{A}}, danach (oder: {{A}}", "<h3>Form</h3>{{A}}<h3>Form</h3>{{B}}", "<h3>12</h3>{{A}}",
  ]) assert.deepEqual(headings(back), {}, back);
});
