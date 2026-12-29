import assert from "node:assert/strict";
import test from "node:test";
import { markCardControls } from "./cardControls.ts";

const PLAIN = { front: "", back: "" };
const mark = (html: string, { css = "", template = PLAIN, choice = false } = {}) => markCardControls(html, css, template, choice);
/** What each control became, by its text: kind and whether it is open. */
const controls = (html: string) => Object.fromEntries([...html.matchAll(/<(?:button|a)\b([^>]*data-core-control="([^"]*)"[^>]*)>([\s\S]*?)<\/(?:button|a)>/g)].map(([, tag, kind, text]) => [text.replace(/<[^>]*>/g, "").trim(), `${kind.replace(" flow", "")}${/aria-expanded="(\w+)"/.exec(tag)?.[1] === "true" ? " offen" : /aria-expanded/.test(tag) ? " zu" : ""}`]));

test("Kartenknöpfe: ein Knopf über seinem verborgenen Text ist eine Klappe, vor und nach dem Klick", () => {
  const button = '<button data-core-target="0">Tipp</button>';
  assert.deepEqual(controls(mark(`${button}<br /><div style="display:none">Text</div>`)), { Tipp: "fold zu" });
  const open = mark(`${button}<div style="display: block;">Text</div>`);
  assert.deepEqual(controls(open), { Tipp: "fold offen" });
  assert.match(open, /<div style="display: block;" data-core-fold="fold">Text<\/div>/);
  // Opened by taking `hidden` away, the part shows only in the template that it was folded.
  const template = { front: '<button onclick="f()">Tipp</button><div id="t" hidden>{{Tipp}}</div>', back: "" };
  assert.deepEqual(controls(mark(`${button}<div id="t">Text</div>`, { template })), { Tipp: "fold offen" });
  assert.deepEqual(controls(mark(`${button}<div id="u">Text</div>`, { template })), { Tipp: "button" }, "ein anderer Text darunter gehört nicht dazu");
  assert.deepEqual(controls(mark(`${button} und <div hidden>Text</div>`)), { Tipp: "button" });
});

test("Kartenknöpfe: auch Klassen und Kennungen im CSS der Karte klappen einen Text auf und zu", () => {
  const css = ".tipp{display:none}.tipp.auf{display:block}#h{display:none}";
  const button = '<button data-core-target="0">Tipp</button>';
  for (const [part, state] of [['<div class="tipp">x</div>', "zu"], ['<div class="tipp auf">x</div>', "offen"], ['<div id="h">x</div>', "zu"], ['<div id="h" style="display:block">x</div>', "offen"]]) {
    assert.deepEqual(controls(mark(button + part, { css })), { Tipp: `fold ${state}` }, part);
  }
});

test("Kartenknöpfe: ohne Kennung zeigt der Knopf der Vorlage, dass der offene Text darunter verborgen war", () => {
  const css = ".hidden,.zu{display:none}.auf{display:block}.rot{color:red}";
  const hint = (name: string, part = 'class="hidden"') => `<button class="hint" onclick="toggle(this)">${name}</button><div ${part}>{{${name}}}</div>`;
  const page = (name: string, part: string, attributes = 'class="hint"') => `<button ${attributes} data-core-target="0">${name}</button>${part}`;
  const as = (front: string, html: string, back = "") => controls(mark(html, { css, template: { front, back } }));
  const template = { front: `{{#Tipp}}${hint("Tipp")}{{/Tipp}}{{#Quelle}}${hint("Quelle")}{{/Quelle}}`, back: "" };
  const closed = page("Tipp", '<div class="hidden">x</div>') + page("Quelle", '<div class="hidden">y</div>');
  for (const part of ['<div class="">x</div>', "<div>x</div>"]) {
    const open = mark(closed.replace('<div class="hidden">x</div>', part), { css, template });
    assert.deepEqual(controls(open), { Tipp: "fold offen", Quelle: "fold zu" });
    assert.match(open, /<div(?: class="")? data-core-fold="fold">x</);
  }
  assert.deepEqual(controls(mark(closed, { css, template })), { Tipp: "fold zu", Quelle: "fold zu" });
  // Every way to hide counts, and so does a class that takes the place of the hiding one.
  assert.deepEqual(as(hint("Tipp", "hidden"), page("Tipp", "<div>x</div>")), { Tipp: "fold offen" });
  assert.deepEqual(as(hint("Tipp", "style='display:none'"), page("Tipp", '<div style="">x</div>')), { Tipp: "fold offen" });
  assert.deepEqual(as(hint("Tipp", 'class="text zu"'), page("Tipp", '<div class="text auf">x</div>')), { Tipp: "fold offen" });
  assert.deepEqual(as(hint("A &amp;&nbsp;B"), page("A &amp; B", "<div>x</div>")), { "A &amp; B": "fold offen" });
  // An id outlasts the name that a script changes.
  assert.deepEqual(as('<button id="b">Zeigen</button><br><div class="zu">x</div>', page("Verbergen", "<div>x</div>", 'id="b"')), { Verbergen: "fold offen" });
});

test("Kartenknöpfe: ein sichtbarer Text unter einem Knopf macht ihn ohne eindeutige Vorlage nicht zur Klappe", () => {
  const css = ".hidden{display:none}.rot{color:red}";
  const fold = '<button class="opt">Tipp</button><div class="text hidden">x</div>';
  const as = (front: string, name: string, part: string, { back = "", id = "" } = {}) => controls(mark(`<button class="opt"${id} data-core-target="0">${name}</button>${part}`, { css, template: { front, back } }));
  const open = '<div class="text">x</div>';
  assert.deepEqual(as(fold, "Tipp", open), { Tipp: "fold offen" });
  assert.deepEqual(as(fold, "Ambossband", open), { Ambossband: "button" }, "gleiche Klasse, anderer Knopf");
  assert.deepEqual(as(fold, "Tipp", open, { id: ' id="neu"' }), { Tipp: "button" }, "andere Kennung");
  for (const part of ["<div>x</div>", '<div class="text rot">x</div>', '<div class="text" id="neu">x</div>', '<p class="text">x</p>']) assert.deepEqual(as(fold, "Tipp", part), { Tipp: "button" }, part);
  // The same name above a visible text elsewhere in the template leaves it open which one this is.
  for (const other of ['<button>Tipp</button><div class="text">x</div>', "<button>Tipp</button>"]) {
    assert.deepEqual(as(fold + other, "Tipp", open), { Tipp: "button" }, other);
    assert.deepEqual(as(other, "Tipp", open, { back: fold }), { Tipp: "button" }, other);
  }
  // What only a script or a comment says, or a field decides, is no part of the template.
  for (const front of [`<script>x='${fold}'</script>`, `<!--${fold}-->`, '<button>Tipp</button>{{#Text}}<div class="text hidden">x</div>{{/Text}}', '<button>{{Titel}}</button><div class="text hidden">x</div>']) assert.deepEqual(as(front, "Tipp", open), { Tipp: "button" }, front);
});

test("Kartenknöpfe: mit dem Symbol des Autors bleibt es ein Knopf, auch wenn ein zweiter gleichen Namens schließt", () => {
  const drawn = (target: number, name: string) => `<button data-core-target="${target}"><img src="k.png" />${name}</button>`;
  assert.deepEqual(controls(mark(`${drawn(0, "Klinik")}<div style="display:none">Text</div>`)), { Klinik: "extra zu" });
  const pair = (open: boolean) => `<a class="hint" data-core-target="0"${open ? ' style="display: none;"' : ""}>${drawn(1, "Klinik")}</a><div style="display: ${open ? "block" : "none"};"><div>${drawn(2, "Klinik")}<br /><div>Text</div></div></div>`;
  assert.match(mark(pair(false)), /<button data-core-target="1"[^>]*aria-expanded="false"/);
  assert.match(mark(pair(true)), /<button data-core-target="2"[^>]*aria-expanded="true"/);
  // The part may stand above its button, and any text below it.
  const above = (open: boolean) => `<div id="k" style="display:${open ? "block" : "none"}">${drawn(0, "Klinik")}<div>Text</div></div><a data-core-target="1"${open ? ' style="display:none"' : ""}>${drawn(2, "Klinik")}</a><p>Quelle</p>`;
  assert.match(mark(above(false)), /<button data-core-target="2"[^>]*aria-expanded="false"/);
  assert.match(mark(above(true)), /<button data-core-target="0"[^>]*aria-expanded="true"/);
  // Two ends that hide only themselves tell nothing: no arrow rather than a wrong one.
  const lone = mark(`${drawn(0, "Klinik").replace("<button", "<button hidden")}${drawn(1, "Klinik")}<p>Text</p>`);
  assert.match(lone, /<button data-core-target="1" data-core-control="extra flow">/);
  assert.doesNotMatch(lone, /aria-expanded/);
});

test("Kartenknöpfe: nur der ganze Name macht einen nächsten Schritt, bei Auswahlfragen nie", () => {
  const button = (name: string, target = 0) => `<button data-core-target="${target}">${name}</button>`;
  for (const name of ["Weiter", "Weiter ›", "Reveal Next", "Nächste Lücke", "Next"]) assert.deepEqual(controls(mark(button(name))), { [name]: "step" });
  for (const name of ["Weiterer Befund", "Weiter Gang", "Alles", "Prüfen", "Next-Generation-Sequencing"]) assert.deepEqual(controls(mark(button(name))), { [name]: "button" });
  assert.deepEqual(controls(mark(button("Weiter"), { choice: true })), { Weiter: "button" });
  assert.deepEqual(controls(mark(`<div>${button("Reveal Next")}${button("Toggle All", 1)}${button("Richtig", 2)}</div>`)), { "Reveal Next": "step", "Toggle All": "aside", Richtig: "button" });
});

test("Kartenknöpfe: ein Schritt hinter Text bekommt eine eigene Zeile, einer mit Fortsetzung darunter ist keine Klappe", () => {
  const steps = 'Hammer <button data-core-target="0">Weiter</button><div id="zwei" hidden>Amboss <button data-core-target="1">Weiter</button></div>';
  const marked = mark(steps);
  assert.match(marked, /^Hammer <div class="core-control-row"><button data-core-target="0" data-core-control="step flow">Weiter<\/button><\/div><div id="zwei" hidden>/);
  assert.doesNotMatch(marked, /data-core-fold|aria-expanded/);
  // After the last step what was folded at first is the answer itself.
  const last = mark('Hammer <button hidden data-core-target="0">Weiter</button><div id="zwei">Amboss Steigbügel</div>', { template: { front: "", back: '<div id="zwei" hidden></div>' } });
  assert.doesNotMatch(last, /data-core-fold/);
  assert.doesNotMatch(mark('<div><button data-core-target="0">Weiter</button></div>'), /core-control-row/);
});

test("Kartenknöpfe: Ankis Hinweislink ist bedienbar wie ein Knopf und sein Text bleibt als Fläche stehen", () => {
  assert.match(mark('<a class="hint" data-core-target="0">Tipp</a><div class="hint" style="display: none">Text</div>'), /<a class="hint" data-core-target="0" role="button" tabindex="0" data-core-control="fold flow" aria-expanded="false">/);
  const open = mark('<a class="hint" style="display: none;" data-core-target="0">Tipp</a><div class="hint" style="display: block;">Text</div>');
  assert.match(open, /<div class="hint" style="display: block;" data-core-fold="alone">/);
  assert.doesNotMatch(open, /data-core-control/);
});

test("Kartenknöpfe: Kopfzeile, Links und alles ohne Funktion bleiben, wie sie sind; verborgene Knöpfe bleiben verborgen", () => {
  for (const html of ['<button>Prüfen</button>', '<div class="header"><button data-core-target="0">Tags</button></div>', '<header><button data-core-target="0">Weiter</button></header>', '<a href="https://x.example" data-core-target="0">Quelle</a>', '<span class="cloze" data-core-target="0">[...]</span>']) assert.equal(mark(html), html);
  assert.match(mark('<button class="zu" data-core-target="0">A</button>', { css: ".karte .zu{display:none}" }), /data-core-control="button"/, "ohne „flow“ setzt CoRe keine Anzeigeart");
  assert.doesNotMatch(mark('<button hidden data-core-target="0">Weiter</button>'), /data-core-control/);
});

test("Kartenknöpfe: die Kopfzeile und Verborgenes gelten über viele Ebenen hinweg, für jeden Knopf darin", () => {
  const button = (name: string) => `<button data-core-target="0">${name}</button>`;
  const deep = (inside: string, levels = 20_000) => "<i>".repeat(levels) + inside + "</i>".repeat(levels);
  assert.deepEqual(controls(mark(deep(button("Prüfen") + button("Weiter")))), { Prüfen: "button", Weiter: "step" });
  const header = `<div class="header">${button("A")}${deep(button("B"))}${button("C")}</div>`;
  assert.deepEqual(controls(mark(header + button("D"))), { D: "button" });
  // The hidden twin lies deep below what hides it.
  assert.equal(mark(`${button("Klinik")}<p>x</p><div hidden>${deep(`${button("Klinik")}Text`)}</div>`).split("Klinik")[0], '<button data-core-target="0" data-core-control="extra flow" aria-expanded="false">');
});

test("Kartenknöpfe: gleich starke Regeln im CSS entscheidet die letzte, eine stärkere jede", () => {
  const part = '<button data-core-target="0">Tipp</button><div class="b a">x</div>';
  for (const [css, state] of [[".a{display:none}.b{display:block}", "offen"], [".b{display:block}.a{display:none}", "zu"], [".a.b{display:none}.a{display:block}.b{display:block}", "zu"]]) assert.deepEqual(controls(mark(part, { css })), { Tipp: `fold ${state}` }, css);
});

test("Kartenknöpfe: jede Ebene und jeder Nachbar wird nur einmal angesehen", () => {
  const button = (name: string) => `<button data-core-target="0">${name}</button>`;
  const started = performance.now();
  for (const name of ["Tipp", "Weiter"]) mark(`<div>${button(name)}`.repeat(6000) + "</div>".repeat(6000));
  mark(button("Weiter").repeat(12_000));
  mark((button("Weiter") + button("Show all")).repeat(6000));
  mark(`${button("Tipp")}<div class="a b">x</div>`.repeat(3000), { css: Array.from({ length: 3000 }, (_one, index) => `.r${index}{display:none}`).join("") });
  // Every one of them took seconds as long as each control went through all others again.
  assert.ok(performance.now() - started < 2500, `${performance.now() - started}`);
});

test("Kartenknöpfe: große und zerrissene Seiten kosten keine spürbare Zeit", () => {
  const started = performance.now();
  mark('<button data-core-target="0">Tipp</button><div hidden>x</div>'.repeat(12_000), { css: ".a{display:none}".repeat(200) });
  mark(`<button data-core-target="0">x</button>${"<b>".repeat(20_000)}${"</i>".repeat(20_000)}`);
  mark(`<button data-core-target="0">${"<b>x</b>".repeat(18_000)}</button>`.repeat(2));
  mark('<button data-core-target="0">Tipp</button><div>x</div>'.repeat(200), { template: { front: "<button>Tipp</button><div hidden>x</div>".repeat(4000), back: `<script>${"if(a<b)c('<b>');".repeat(8000)}</script>${'<button class="'.repeat(4000)}` } });
  assert.ok(performance.now() - started < 1500, `${performance.now() - started}`);
});
