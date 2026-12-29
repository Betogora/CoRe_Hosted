import assert from "node:assert/strict";
import test from "node:test";
import { arrangeScriptedGaps, arrangeTemplateTexts, ASKED_MARK, coreCardCss, coreInlineStyles, FIELD_MARK, markAsked, markFigures } from "./cardTypography.ts";

const css = (source: string) => coreCardCss(source).css;

test("Alltagsschriften werden zur CoRe-Schrift, besondere und fremde Schriften bleiben", () => {
  assert.match(css('.card{font-family:"Arial Greek", Arial}'), /^\.card\{font-family:"Manrope Variable",Manrope,ui-sans-serif,system-ui,sans-serif\}$/);
  assert.match(css(".card{font-family:'Inter',sans-serif!important}"), /"Manrope Variable".*!important\}$/);
  for (const kept of ['.card{font-family:"Iowan Old Style",Palatino,Georgia,serif}', ".card{font-family:Georgia,Arial,serif}", ".card{font-family:Times New Roman}", "code{font-family:Consolas,monospace}", '@font-face{font-family:"Arial";src:url(_a.woff2)}', ".card{font-family:inherit}"]) assert.equal(css(kept), kept);
  assert.match(css('.card{font-family:Arial,"Noto Sans JP",sans-serif}'), /system-ui,"Noto Sans JP",sans-serif\}$/, "die Schrift für andere Zeichen bleibt dahinter");
  assert.match(css(".jp{font-family:'Kosugi Maru',Arial}"), /\{font-family:'Kosugi Maru',"Manrope Variable"/);
});

test("Drei Schriftgrößen: Lerntext 20, Zusätze 17, Etiketten 14 px; Betontes bleibt größer, Verstecktes versteckt", () => {
  const { css: output, base } = coreCardCss(".card{font-size:18px}.frage{font-size:20px}.zusatz{font-size:15px}.kopf{font-size:12px!important}.gross{font-size:36px}b{font-size:22px}.weg{font-size:1px}.klein{font-size:.6em}.hoch{font-size:12pt}.weit{--extra-font-size:15px}");
  assert.equal(base, 18);
  assert.equal(output, ".card{font-size:20px}.frage{font-size:20px}.zusatz{font-size:17px}.kopf{font-size:14px!important}.gross{font-size:36px}b{font-size:24px}.weg{font-size:1px}.klein{font-size:max(14px,0.6em)}.hoch{font-size:17px}.weit{--extra-font-size:17px}");
  assert.equal(css("html{font-size:10px}.card{font-size:2rem}.zusatz{font-size:1.4rem}"), "html{font-size:10px}.card{font-size:20px}.zusatz{font-size:17px}");
  assert.equal(css(".card.nightMode,.mobile .card{font-size:5vw;line-height:1.2}"), ".card.nightMode,.mobile .card{font-size:20px;line-height:1.5}");
  assert.equal(coreCardCss(".frage{color:red}").base, 15, "ohne eigene Angabe gilt die Grundgröße des Rahmens");
});

test("Zeilenhöhe 1,5: enge Zeilen werden weiter, bewusst gesetzte bleiben", () => {
  assert.equal(css(".a{line-height:1.2}.b{line-height:1.7}.c{line-height:1}.d{line-height:0}.e{line-height:18px}.f{line-height:120%}"), ".a{line-height:1.5}.b{line-height:1.7}.c{line-height:1}.d{line-height:0}.e{line-height:max(18px,1.4em)}.f{line-height:1.5}");
  assert.match(css(".card{font:italic 16px/1.1 Arial,sans-serif}"), /^\.card\{font:italic 20px\/1\.5 "Manrope Variable"/);
});

test("Kästen bekommen gleichmäßige Luft, Knöpfe, Etiketten, Tabellen und feste Höhen bleiben", () => {
  assert.equal(css(".kasten{background:#fff;padding:10px;margin:10px 0}"), ".kasten{background:#fff;padding:16px;margin:16px 0px}");
  assert.equal(css(".kasten{background:#fff;padding:6px 6px;width:100%}"), ".kasten{background:#fff;padding:16px 16px;width:100%;box-sizing:border-box}");
  for (const kept of [".wort{background:#fff;padding:2px 8px}", "td{border:1px solid;padding:4px}", ".button-klinik{border:1px solid;padding:5px}", ".kasten{background:#fff;padding:10px;height:40px}", ".kasten{padding:10px}", ".kasten{display:inline-block;background:#eee;padding:8px}", ".weit{background:#fff;padding:24px}"]) assert.equal(css(kept), kept);
  assert.match(css(".klinik{border:2px solid green}"), /^\.klinik\{border:2px solid green\}:where\(\.klinik\):where\(div,[^)]*\)\{box-sizing:border-box;padding:12px\}$/);
  assert.match(css("@media (min-width:1px){.k{border:1px solid}}"), /\{\.k\{border:1px solid\}:where\(\.k\).*\}\}$/, "die Ergänzung bleibt in ihrer Bedingung");
});

test("Texte, Adressen und Kommentare im CSS bleiben, auch wenn sie wie Regeln aussehen", () => {
  const source = '/* .card{font-size:9px} */.a::before{content:"font-size:9px;}"}.b{background:url(data:image/png;base64,AA)}.c{color:red;}';
  assert.equal(css(source), source);
  assert.equal(css(".offen{font-size:12px"), ".offen{font-size:14px");
  const long = `${".x{color:red}".repeat(8000)}@font-face{src:url(data:font/woff2;base64,${"A".repeat(400_000)})}`;
  const start = performance.now();
  assert.equal(css(long), long);
  assert.ok(performance.now() - start < 1500, "lange Vorlagen bleiben linear");
});

test("Mehrzeilige und berechnete Werte: Unbekanntes bleibt wörtlich, !important in jeder Schreibweise gültig", () => {
  for (const value of ["clamp(14px,\n 2vw, 22px)", "clamp(14px,\n2vw,\n22px)\n!important", "calc(1em +\n 2px)", "var(--x,\n14px)", "", " ", "!important", "14px\\9"]) {
    for (const property of ["font-size", "line-height", "font", "padding"]) assert.equal(css(`.text {${property}:${value}}`), `.text {${property}:${value}}`);
    assert.equal(coreInlineStyles(`<p style="font-size:${value}">x</p>`, 20, []), `<p style="font-size:${value}">x</p>`);
  }
  assert.equal(css(".text{font-size:\n 12px\n !important;line-height:1.2 ! important}"), ".text{font-size:\n 14px!important;line-height:1.5!important}");
  assert.equal(css(".card{font-size:0.9em ! important;line-height:1.2\n!important}"), ".card{font-size:20px!important;line-height:1.5!important}");
  assert.match(css(".text{font:italic\n 12px/1.2\n Arial,\n sans-serif ! important}"), /^\.text\{font:italic\n 14px\/1\.5 "Manrope Variable",[^}]*sans-serif !important\}$/);
  assert.match(css(".text{font-family:Arial,\n Helvetica ! important}"), /sans-serif!important\}$/);
  assert.equal(css(".k{background:#fff;color:\n#123 ! important;padding:\n5px\n6px ! important}"), ".k{background:#fff;color:\n#123 ! important;padding:\n16px 16px !important}.k:is([data-core-asked],[data-core-asked] *){color:color-mix(in srgb,#123 68%,transparent)!important}");
  for (const kept of [".k{background: none;color:red;padding:5px}", ".k{border: 0 solid #123;padding:5px}"]) assert.equal(css(kept), kept, "ohne Farbe und Rahmen ist es kein Kasten");
});

test("Lange Leerräume in Werten kosten keine Zeit", () => {
  const space = " ".repeat(20_000);
  const start = performance.now();
  for (const value of [`background:#fff;color:x${space}y!z`, `font:${"a  ".repeat(5000)}x!`, `font-size:x${space}y`, `background:#fff;width:1px;padding:5px${space}x`, `border:${space}none`]) css(`.a{${value}}`);
  assert.ok(performance.now() - start < 500);
});

test("Inline-Größen aus Feldern sind Lerntext, kleine der Vorlage Etiketten", () => {
  const fields = [{ html: '<span style="font-size:13px">Virchow</span>' }];
  assert.equal(coreInlineStyles('<span style="font-size:13px">Virchow</span><i style="font-size:12px">Etikett</i><b style="color:red;font-size:28px">drei</b>', 18, fields),
    '<span style="font-size:17px">Virchow</span><i style="font-size:14px">Etikett</i><b style="color:red;font-size:28px">drei</b>');
  assert.equal(coreInlineStyles('<p style="font-family:&quot;Times New Roman&quot;;line-height:1.7">x</p>', 20, []), "<p style=\"font-family:'Manrope Variable',Manrope,ui-sans-serif,system-ui,sans-serif;line-height:1.7\">x</p>");
  assert.equal(coreInlineStyles('font-size:12px <p title="font-size:12px">x</p>', 20, []), 'font-size:12px <p title="font-size:12px">x</p>');
});

const arrange = (html: string, values: Array<{ html: string; role?: string }>, core = true) => arrangeTemplateTexts(html.replaceAll("#", FIELD_MARK), values, core);

test("Feste Überschriften bekommen eine eigene Zeile, Sätze und Feldinhalt nicht", () => {
  assert.equal(arrange("#<br><br><b>In der Klinik:</b> #", [{ html: "A<br><br>B" }, { html: "C" }]), 'A<br><br>B<span class="core-gap"> </span><b class="core-heading">In der Klinik:</b> C', "Umbrüche im Feld bleiben");
  assert.equal(arrange('<div class="merke"><b>Merke</b><br>#</div>', [{ html: "C" }], false), '<div class="merke"><b class="core-heading core-first">Merke</b><br class="core-joined" />C</div>');
  for (const kept of ["<b>Nenne</b> #", "Die <b>Antwort:</b> #", "# <b>Einheit:</b> #", "<b>Warum?</b><br>#", "<b>#</b><br>#", "<li><b>Eins:</b> #</li>"]) assert.doesNotMatch(arrange(kept, [...kept.matchAll(/#/g)].map(() => ({ html: "x" }))), /core-heading/, kept);
  assert.doesNotMatch(arrange('<b class="titel">Merke</b><br>#', [{ html: "x" }], false), /core-heading/, "eine gestaltete Überschrift bleibt im Autorenlayout, wie sie ist");
});

test("Themenzeilen, Zusätze und Quellen treten zurück, im Zweifel bleibt der Text", () => {
  assert.equal(arrange("<div>Kapitel Kardiologie</div>#", [{ html: "x" }]), '<div class="core-topic">Kapitel Kardiologie</div>x');
  for (const kept of ["<div>Hauptstadt von</div>#", "<div>Welches Fach ist das?</div>#"]) assert.doesNotMatch(arrange(kept, [{ html: "x" }]), /core-topic/, kept);
  assert.equal(arrange("<div>Nachlesen: #</div>", [{ html: "S. 42", role: "source" }]), '<div class="core-source">Nachlesen: S. 42</div>');
  assert.equal(arrange("#<br><small>#</small>", [{ html: "Wien", role: "extra" }, { html: "Notiz", role: "source" }]), '<span class="core-extra">Wien</span><br><small class="core-source">Notiz</small>');
  assert.equal(arrange("<div># (#)</div>", [{ html: "Antwort", role: "answer" }, { html: "S. 1", role: "source" }]), '<div>Antwort (<span class="core-source">S. 1</span>)</div>', "die Antwort daneben bleibt");
  assert.equal(arrange('<div class="quelle">#</div>', [{ html: "S. 1", role: "source" }], false), '<div class="quelle">S. 1</div>');
});

test("Nach Scripts schrumpfen nur Leerzeilen, die sicher aus der Vorlage stammen", () => {
  const template = { front: "{{A}}<br><br>{{B}}", back: "" };
  assert.equal(arrangeScriptedGaps("x<br><br>y", template, [{ html: "x" }, { html: "y" }]), 'x<span class="core-gap"> </span>y');
  for (const fields of [[{ html: "x<br><br>y" }], [{ html: "x<br>" }]]) assert.equal(arrangeScriptedGaps("x<br><br>y", template, fields), "x<br><br>y");
  assert.equal(arrangeScriptedGaps("x<br><br>y", { front: "{{A}}<br>{{B}}", back: "" }, []), "x<br><br>y");
});

test("Bilder in eigener Zeile stehen frei, Zeichen in der Zeile, Masken und Logos bleiben", () => {
  assert.equal(markFigures('Frage<br /><img src="a.png" />'), 'Frage<br /><img src="a.png" class="core-figure" />'.replace('src="a.png" class="core-figure"', 'class="core-figure" src="a.png"'));
  assert.match(markFigures('<div><img class="blur" src="a.png"></div>'), /class="blur core-figure"/);
  for (const kept of ['Ein <img src="a.png"> Zeichen', '<div class="core-occlusion"><img src="a.png"/><div></div></div>', '<img class="core-template-image" src="_logo.png">']) assert.equal(markFigures(kept), kept);
});

test("Die wiederholte Frage wird ohne neue Hülle markiert, auch in offenen Elementen", () => {
  assert.equal(markAsked(`<div class="k"><b>F</b> x</div>${ASKED_MARK}<hr id="answer">A`), '<div data-core-asked="" class="k"><b>F</b> x</div><hr id="answer">A');
  assert.equal(markAsked(`<main>Frage <img src="a.png">${ASKED_MARK}<p>A</p></main>`), '<main><span data-core-asked="">Frage </span><img src="a.png"><p>A</p></main>');
  assert.equal(markAsked("ohne Marke"), "ohne Marke");
});
