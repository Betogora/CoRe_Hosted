import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import type { CardScriptEvent, CardScriptInput, CardScriptPage } from "#core/cardScriptProtocol.ts";
import { inspectEngine } from "../../../packages/core/engine/harden.ts";
import { bundleDocument, ENGINE_FILE, interpreterSource } from "../../../scripts/buildCardScriptEngine.ts";
import { CARD_SCRIPT_PROBE_HASH, cardScriptProbe } from "../../../tests/e2e/support/cardScriptProbe.ts";
import { createCardScriptEngine } from "./cardScriptEngine.ts";

const file = readFileSync(ENGINE_FILE);
const module = new WebAssembly.Module(new Uint8Array(file));
const run = createCardScriptEngine(module);
/** The same machine with a small budget: whoever ends there ends with the real one, only later. */
const runShort = createCardScriptEngine(module, 30_000_000);

const card = (question: string, more: Partial<CardScriptInput> = {}): CardScriptInput =>
  ({ question, answer: "<p>Rückseite</p>", css: "", ordinal: 1, night: false, seed: "karte:0", media: [], files: {}, packaged: [], events: [], ...more });
const script = (code: string) => `<p id="p">vorher</p><script>${code}</script>`;
function finished(input: CardScriptInput) {
  const outcome = run(input);
  assert.ok("result" in outcome, `abgelehnt: ${"refused" in outcome ? outcome.refused : ""}`);
  return outcome.result;
}
/** Text that a front leaves in `#p`. */
const shown = (code: string, more?: Partial<CardScriptInput>) => /<p id="p"[^>]*>([\s\S]*?)<\/p>/.exec(finished(card(script(code), more)).question.html)?.[1];
const refusal = (input: CardScriptInput, runner = run) => {
  const outcome = runner(input);
  return "refused" in outcome ? outcome.refused : null;
};
const text = (section: string) => new TextDecoder().decode(WebAssembly.Module.customSections(module, section)[0]);

test("engine file: built from the current sources, without imports, with a counted step at every loop and call", () => {
  assert.equal(text("document"), bundleDocument(), "npm run engine:build");
  assert.equal(text("sources"), interpreterSource(), "npm run engine:build -- --interpreter");
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const { problems, loops, maximumPages } = inspectEngine(file);
  assert.deepEqual(problems, []);
  assert.ok(loops > 1000);
  assert.equal(maximumPages * 65_536, 128 * 1024 * 1024);
});

test("engine: a script changes its page and leaves nothing that reaches outside", () => {
  assert.equal(shown("p.textContent = 'nachher'"), "nachher");
  // What a browser has and this page lacks ends the run; what belongs to no browser is unknown.
  for (const name of ["WebAssembly", "Worker", "SharedWorker", "indexedDB", "caches", "WebSocket", "RTCPeerConnection", "EventSource", "BroadcastChannel"]) {
    assert.equal(refusal(card(script(`p.textContent = typeof ${name}`))), `window.${name}`);
  }
  assert.equal(shown(`p.textContent = ["process", "Deno", "Bun", "importScripts", "std", "os", "bjson", "scriptArgs", "gc", "postMessageToHost"].filter((name) => new Function("return typeof " + name + " !== 'undefined'")()).join()`), "");
});

test("engine: a running clock is left out, a number that has come to rest stays", () => {
  const seconds = "const end = Date.now() + 15000; const tick = () => { const left = end - Date.now(); p.textContent = '0:' + Math.floor(left / 1000); setTimeout(tick, left % 1000 + 500); }; tick()";
  assert.equal(shown(seconds), "");
  // No empty box and no lone colon stays behind.
  const both = "let n = 0; setInterval(() => { s.innerHTML = String(++n).padStart(2, '0'); m.innerHTML = '00'; }, 1000)";
  for (const [colon, left] of [[":", " "], ["<i>:</i>", "<i>:</i>"], ["<span>:</span>", '<span style="display:none!important"></span>'], [" Uhr ", " Uhr "]]) {
    assert.equal(shown(`p.innerHTML = '<b id=m>00</b>${colon}<b id=s>00</b>'; ${both}`), `<b id="m" style="display:none!important"></b>${left}<b id="s" style="display:none!important"></b>`);
  }
  assert.equal(shown("let n = 3; p.textContent = n; const id = setInterval(() => { p.textContent = ++n; if (n === 7) clearInterval(id); }, 50)"), "7");
  const button = `<p id="p">-</p><button id="b">Stopp</button><script>let n = 0; const id = setInterval(() => { p.textContent = ++n; }, 400); b.onclick = () => clearInterval(id)</script>`;
  assert.match(finished(card(button, { events: [{ side: "question", target: 0 }] })).question.html, /<p id="p">2<\/p>/);
  assert.equal(shown("p.textContent = ''; setInterval(() => { p.textContent = '42'; }, 300)"), "42");
  // Minutes belong to the seconds beside them, another number does not; nor does one that is written once.
  assert.match(shown(`p.innerHTML = 'Puls <b id=m>80</b>, noch <i id=s></i>'; ${both.replace("'00'", "'80'")}`)!, /<b id="m">80</);
  assert.equal(shown("p.textContent = 'Vitamin B12'; setInterval(() => { p.textContent = 'Vitamin B12'; }, 100)"), "Vitamin B12");
});

test("engine: a number that leaves with the clock beside it does not leave without a word", () => {
  const beside = (code: string) => finished(card("<p>Frage</p>", { answer: `<b id=a></b> / <i id=u></i>${script(`let n = 0; setInterval(() => { n += 1; ${code} }, 1000)`)}` })).answer;
  assert.equal(beside("a.textContent = '80'; u.textContent = 90 - n").late, true);
  assert.equal(beside("a.textContent = Math.floor((600 - n) / 60); u.textContent = (600 - n) % 60").late, false, "Minuten");
  assert.equal(beside("a.textContent = '00'; u.textContent = 90 - n").late, false, "abgelaufene Minuten");
  const inside = (code: string) => beside(`u.textContent = ${code}`).late;
  assert.equal(inside("'80 / ' + (90 - n)"), true, "in einem Element");
  assert.equal(inside("'01:' + (59 - n)"), false, "Minuten in einem Element");
  assert.equal(inside("'0 h 1 min ' + (59 - n) + ' s'"), false, "Einheiten");
  assert.equal(inside("'0 / ' + (90 - n)"), false, "nichts als Null");
  const counted = beside("a.textContent = Math.min(n, 42); u.textContent = 90 - n");
  assert.match(counted.html, /<b id="a">42<\/b>/, "Eine Zählung, die zur Ruhe kam, ist keine Minute.");
  assert.equal(counted.late, false);
});

test("engine: timers of the front go on behind the answer, except where the back starts them anew", () => {
  const fill = "const z = document.getElementById('ziel'); if (z) z.textContent = 'Paris';";
  const turned = (code: string, answer = "<p id=ziel>…</p>") => finished(card(`<p id=f></p>${script(code)}`, { answer })).answer;
  assert.match(turned(`setInterval(() => { const f = document.getElementById('f'); if (f) f.textContent = 'Frage'; ${fill} }, 200)`).html, />Paris</, "schreibt auch vorn");
  assert.equal(turned(`setTimeout(() => { ${fill} }, 5000)`).late, true, "kommt erst nach dem Umdrehen dran");
  const typing = "{ const f = document.getElementById('f'); let n = 0; setInterval(() => { if (n < 30) f.textContent += 'abc'[n++ % 3]; }, 100) }";
  assert.match(turned(typing, `<p id=f></p>${script(typing)}`).html, />(?:abc){10}</, "steht hinten noch einmal");
  const click = `<button onclick="setTimeout(() => { ${fill} }, 5000)">Zeigen</button>`;
  assert.equal(finished(card(click, { answer: "<p id=ziel>…</p>", events: [{ side: "question", target: 0 }] })).answer.late, true, "aus einem Klick, ohne Script");
});

test("engine: a page inside the card stays for the scripts and leaves as the author named it", () => {
  const frame = '<iframe src="https://autor.example/v?a=1&amp;b=2" title="Atlas"></iframe>';
  const page = (code: string, html = frame) => finished(card(`<div id=d>${html}</div><p id=p></p>${script(code)}`)).question.html;
  assert.match(page("if (document.getElementsByTagName('IFR' + 'AME').length) p.textContent = 'da'"), /<iframe src="https:\/\/autor\.example\/v\?a=1&amp;b=2"[^>]*><\/iframe>[^]*>da</);
  assert.doesNotMatch(page("d.firstChild.style.display = 'none'"), /iframe|Atlas/, "Was verborgen ist, wird kein Link.");
  for (const code of ["d.children[0].src += '&autoplay=1'", "try { d.children[0].contentWindow.document } catch {}", "addEventListener('message', () => { p.textContent = 'x'; })", "d.innerHTML = '<iframe src=\"https://autor.example/' + 'x\"></iframe>'"]) {
    assert.ok(refusal(card(`<div id=d>${frame}</div><p id=p></p>${script(code)}`)), code);
  }
  const listening = "addEventListener('message', () => { p.textContent = 'x'; })";
  for (const code of [listening, `d.firstChild.remove(); document.body.append(Object.assign(document.createElement('iframe'), { src: 'https://autor.example/x' })); d.nextSibling.nextSibling.style.display = 'none'; ${listening}`]) {
    assert.ok(refusal(card(`<div id=d>${frame.replace("title", "style='display:none' title")}</div><p id=p></p>${script(code)}`)), "Ein verborgener Rahmen antwortet auch.");
  }
  for (const code of ["frames[0]", "window[0]", "frames.atlas", "atlas.postMessage"]) assert.match(String(refusal(card(`${frame.replace("title", "name=atlas title")}${script(code)}`))), /^window\./, code);
  assert.match(page("p.textContent = window.length + ' Rahmen'"), />1 Rahmen</);
  assert.match(page("var length = 3; for (let i = 0; i < length; i += 1) p.textContent += i"), />012</);
  assert.equal(refusal(card(`${frame.replace("https://autor.example/v", "seite.html")}${script("1")}`)), "page inside the card");
  assert.equal(refusal(card(`<p>x</p>${script("document.body.append('Paris')")}`)), "text beside the card");
});

test("engine: what a card puts off is there, but on the front nothing without a word", () => {
  const delayed = (code: string) => `<p id="p">vorher</p><b id="b" style="opacity:0">spät</b><script>${code}</script>`;
  const sides = (code: string) => finished(card(delayed(code), { answer: delayed(code) }));
  const chain = "var strokes = ['a', 'b', 'c']; var next = () => { p.textContent += strokes.shift(); if (strokes.length) setTimeout(next, 4000); }; setTimeout(next, 4000)";
  for (const [code, end] of [
    [chain, /vorherabc/],
    ["var text = 'eine lange Antwort'; var n = 0; var id = setInterval(() => { p.textContent = text.slice(0, ++n); if (n === text.length) clearInterval(id); }, 90)", /eine lange Antwort/],
    ["var n = 3; var tick = () => { p.textContent = n; if (n--) setTimeout(tick, 1000); else b.textContent = 'Paris'; }; tick()", /Paris/],
    ["setTimeout(() => { b.style.opacity = 1; }, 9000)", /opacity: ?1/],
    ["setTimeout(() => { p.className = 'gruen'; }, 9000)", /class="gruen"/],
    ["setTimeout(() => { p.innerHTML += '<img src=\"https://a.b/c.png\">'; }, 9000)", /<img/],
  ] as const) {
    const { question, answer } = sides(code);
    assert.deepEqual([question.late, answer.late], [true, false], code);
    assert.doesNotMatch(question.html, end);
    assert.match(answer.html, end);
  }
  // What never comes to an end cannot be shown whole.
  for (const code of ["setTimeout(() => { p.textContent = 'morgen'; }, 9e7)", "var n = 0; setInterval(() => { p.textContent = ['Rom', 'Paris'][++n % 2]; }, 3000)", "var n = 0; setInterval(() => { p.textContent = 'Abb. ' + ++n; }, 3000)"]) {
    assert.equal(sides(code).answer.late, true, code);
  }
  // A clock that starts in an empty place is no text to come.
  const countdown = (end: string) => sides(`p.textContent = ''; var left = 15; var id = setInterval(() => { p.textContent = '0:' + String(--left).padStart(2, '0'); if (!left) { p.textContent = '${end}'; clearInterval(id); } }, 1000)`);
  for (const [end, late] of [["0:00", false], ["", false], ["Zeit!", false]] as const) for (const page of Object.values(countdown(end)).slice(0, 2) as CardScriptPage[]) {
    assert.equal(page.late, late, end);
    assert.match(page.html, /<p id="p" style="display:none!important"><\/p>/);
  }
  assert.equal(sides("var left = 3; var id = setInterval(() => { p.textContent = left--; if (left < 0) { p.textContent = 'Paris'; clearInterval(id); } }, 900)").answer.late, true);
  // Numbers that a script adds one by one, or counts up to, are no clock.
  assert.match(sides("p.textContent = ''; var years = ['1789', '1815', '1848']; var id = setInterval(() => { p.innerHTML += '<i>' + years.shift() + '</i>'; if (!years.length) clearInterval(id); }, 600)").answer.html, /1789.*1815.*1848/);
  assert.match(sides("var n = 0; var id = setInterval(() => { p.textContent = 'Einwohner: ' + (n += 100); if (n === 2100) clearInterval(id); }, 100)").answer.html, /Einwohner: 2100/);
  // What stands in the place of a clock is not gone without a word.
  const asked = sides("var n = 60; setInterval(() => { p.textContent = 'Hauptstadt von Frankreich? ' + --n; }, 1000)");
  assert.deepEqual([asked.question.late, asked.answer.late], [true, true]);
  assert.equal(sides("var n = 60; setInterval(() => { p.textContent = 'noch ' + --n + ' s'; }, 1000)").question.late, true);
  assert.equal(sides("var n = 60; p.textContent = ''; setInterval(() => { p.textContent = --n + ' s'; }, 1000)").question.late, false);
  assert.match(sides("p.textContent = ''; setInterval(() => { if (!p.textContent) p.textContent = '42'; }, 500)").answer.html, />42</);
  const bar = sides("var n = 0; p.textContent = ''; setInterval(() => { if (n < 2100) p.textContent = (n += 100); b.style.width = Date.now() % 100 + '%'; }, 100)").answer;
  assert.match(bar.html, />2100</);
  // An endless check for something may still find it.
  assert.equal(sides("var since = Date.now(); var id = setInterval(() => { if (Date.now() - since > 20000) { clearInterval(id); p.textContent = 'Paris'; } }, 10)").answer.late, true);
  // What goes again was not the end of the card.
  const passing = sides("p.textContent = 'kurz'; setTimeout(() => { p.textContent = ''; }, 5000)").answer;
  assert.match(passing.html, />kurz</);
  assert.equal(passing.late, true);
  // The answer begins where the front was turned over, not a minute later.
  assert.match(finished(card("<p>x</p><script>window.late = false; setTimeout(() => { late = true; }, 30000)</script>", { answer: "<p id=p></p><script>p.textContent = late ? 'zu spät' : 'rechtzeitig'</script>" })).answer.html, /rechtzeitig/);
  // A check that found nothing on the front goes on, whatever wrote there does not write twice.
  for (const repeat of ["setInterval(seek, 200)", "(function again() { if (!seek()) setTimeout(again, 200); })()", "(function again() { if (!seek()) requestAnimationFrame(again); })()", "let left = 60; setInterval(() => { document.getElementById('uhr')?.replaceChildren(String(--left)); seek(); }, 1000)"]) {
    const seek = `const seek = () => { const place = document.getElementById('ziel'); if (place) place.textContent = 'Paris'; return place; }; ${repeat}`;
    assert.match(finished(card(`<p>x</p><i id="uhr"></i><script>${seek}</script>`, { answer: '<p id="ziel">…</p>' })).answer.html, />Paris</, repeat);
  }
  // A look ahead that comes to no end costs only the look.
  assert.equal(sides("setTimeout(() => { for (;;); }, 9000)").answer.late, true);
  assert.match(countdown("Die Aorta führt das Blut vom Herzen in den Körper.").answer.html, /Aorta/);
  assert.equal(sides("(function again() { b.hidden = !b.hidden; setTimeout(again, 200); })()").answer.late, false);
});

test("engine: a click hits what the page shows, also what came late", () => {
  const html = `<div id="d"><button id="b">Alt</button></div><p id="p">-</p><script>b.onclick = () => { p.textContent = 'Alt gedrückt'; }; setTimeout(() => { const n = document.createElement('button'); n.textContent = 'Neu'; n.onclick = () => { p.textContent = 'Neu gedrückt'; }; d.prepend(n); }, 5000)</script>`;
  for (const [side, target, text] of [["question", 0, "Alt gedrückt"], ["answer", 0, "Neu gedrückt"], ["answer", 1, "Alt gedrückt"]] as const) {
    assert.match(finished(card(html, { answer: html, events: [{ side, target }] }))[side].html, new RegExp(`<p id="p">${text}`));
  }
});

test("engine: ways out over constructors end in the same page", () => {
  for (const code of [
    "p.textContent = [].constructor.constructor('return typeof process')()",
    "p.textContent = (async () => {}).constructor('return 1').constructor.constructor('return typeof process')()",
    "p.textContent = Object.getPrototypeOf(function* () {}).constructor('yield typeof process')().next().value",
    "p.textContent = new Error('x').constructor.constructor('return typeof process')()",
    "p.textContent = document.defaultView.eval('typeof process')",
  ]) assert.equal(shown(code), "undefined", code);
});

test("engine: the network, navigation and messages do not exist", () => {
  assert.equal(shown("fetch('https://example.org/?' + p.textContent).then(() => { p.textContent = 'fort'; }, (error) => { p.textContent = error.message; })"), "Failed to fetch");
  assert.equal(shown("const image = new Image(); image.onload = () => { p.textContent = 'fort'; }; image.src = 'https://example.org/' + p.textContent"), "vorher");
  assert.equal(shown("p.textContent = String(window.open('https://example.org/'))"), "null");
  for (const code of ["new WebSocket('wss://example.org')", "new RTCPeerConnection()", "navigator.sendBeacon('https://example.org', 'x')", "navigator.serviceWorker.ready", "new Worker('x.js')"]) {
    const outcome = run(card(script(`${code}; p.textContent = 'fort'`)));
    assert.ok("refused" in outcome || !outcome.result.question.html.includes(">fort<"), code);
  }
});

test("engine: a file of the package that did not come along ends the card, one that the package lacks does not", () => {
  const front = '<p id="p">Lösung</p><script src="_lib.js"></script><script>if (window.start) start();</script>';
  assert.equal(refusal(card(front, { packaged: null })), "file _lib.js", "an import that did not record its files");
  assert.equal(refusal(card(front, { packaged: ["_LIB.js"] })), "file _lib.js");
  assert.equal(refusal(card(front, { media: ["_lib.js"] })), "file _lib.js");
  assert.equal(refusal(card(front)), null);
  for (const code of ["fetch('_daten.json')", "const all = new XMLHttpRequest(); all.open('GET', '_daten.json'); all.send()", "import('./_daten.json')", "p.innerHTML = '<link rel=stylesheet href=_daten.json>'", "p.innerHTML = '<img src=_daten.json>'"]) {
    assert.equal(refusal(card(script(`try { ${code}; } catch {}`), { packaged: ["_daten.json"] })), "file _daten.json", code);
  }
  for (const code of ["p.style.backgroundImage = 'url(_bild.png)'", "p.innerHTML = '<style>p{background:url( \"_bild.png\" )}</style>'", "p.innerHTML = '<audio src=_bild.png>'", "p.innerHTML = '<video><source src=_bild.png></video>'", "p.innerHTML = '<img src=_bild.png>'"]) {
    assert.equal(refusal(card(script(code), { packaged: ["_bild.png"] })), "file _bild.png", code);
    assert.equal(refusal(card(script(code), { packaged: null })), "file _bild.png", code);
    assert.equal(refusal(card(script(code), { packaged: ["_bild.png"], media: ["_bild.png"] })), null, code);
    assert.equal(refusal(card(script(code))), null, code);
  }
  // Only fields and templates are sure to have brought along a file without the underscore.
  assert.equal(refusal(card(script("p.innerHTML = '<img src=pk' + 129 + '.png>'"))), "file pk129.png");
  assert.equal(refusal(card(script("p.innerHTML = '<style>p{background:url(\\\\5f bild.png)}</style>'"), { packaged: ["_bild.png"] })), "file _bild.png");
  assert.equal(refusal(card(script("p.innerHTML = '<style>p{background:url(\\\\68ttps://evil.example/a)}</style>'"))), null);
  assert.equal(refusal(card(`<p>21.png</p>${script("p.innerHTML = '<img src=1.png>'")}`)), "file 1.png");
  assert.match(finished(card(script(`p.style.backgroundImage = 'url("data:image/png;base64,AA==")'`))).question.html, /url\(&quot;data:image\/png;base64,AA==/);
  assert.equal(refusal(card(`<img src="Bild%20(1).png">${script("document.images[0].src += ''")}`)), null);
  assert.equal(refusal(card(script("p.innerHTML = '<svg><image href=x.png /></svg>'"), { media: ["x.png"] })), "image inside a drawing");
  assert.equal(refusal(card('<script src="/_anki/js/mathjax.js"></script>')), "file _anki/js/mathjax.js");
});

test("engine: the page holds no markup that breaks off inside a tag", () => {
  for (const front of ['<p id="p">Lösung</p><template>a < b</template>', '<p id="p">Lösung</p><noscript>a < b</noscript>', '<p id="p" a<b="1" <c>Lösung</p>', '<p id="p">Lösung</p><style>a < b</style>']) {
    const { html } = finished(card(front)).question;
    assert.match(html, />Lösung<\/p>/, front);
    assert.doesNotMatch(html, /<[^<>]*(?:<|$)/, front);
  }
});

test("engine: a back that repeats the front mixes its options in the same order", () => {
  const front = script("p.textContent = Array.from({ length: 6 }, Math.random).join()");
  const result = finished(card(front, { answer: `${front}<hr id=answer>` }));
  assert.equal(result.answer.html.split("<hr")[0], result.question.html);
});

test("engine: every attack on time ends by counted steps", () => {
  for (const [name, code] of Object.entries({
    loop: "for (;;);",
    promises: "(function again() { Promise.resolve().then(again); })()",
    generator: "const all = { *[Symbol.iterator]() { for (;;) yield 1; } }; for (const one of all);",
    expression: "/^(a+)+$/.test('a'.repeat(60) + 'b')",
    lookbehind: "/(?<=z(x+x+)+y)z/.test('x'.repeat(60) + 'yz')",
    replace: "'a'.repeat(5000).replace(/(.*)*b/g, '')",
    native: "const long = 'a'.repeat(5e6); for (;;) long.indexOf(long.slice(1) + 'b')",
    sort: "Array.from({ length: 1e6 }, (_, index) => index).sort(() => 1)",
    getter: "const loop = {}; Object.defineProperty(loop, 'x', { get() { for (;;); } }); JSON.stringify(loop, null, loop.x)",
    proxy: "const trap = new Proxy({}, { ownKeys: () => { for (;;); } }); Object.keys(trap)",
    date: "const end = Date.now() + 1000; while (Date.now() < end);",
  })) assert.equal(refusal(card(script(code)), runShort), "too many steps", name);
});

test("engine: recursion and memory end inside the machine", () => {
  assert.equal(shown("p.textContent = (function deep(level) { return level ? 1 + deep(level - 1) : 0; })(1000)"), "1000");
  // A browser goes deeper, so a script that ran on after this error would leave half a card.
  assert.equal(refusal(card(script("try { (function again() { again(); })(); } catch { p.textContent = 'halb'; }"))), "RuntimeError: unreachable");
  for (const [name, code] of Object.entries({
    strings: "let bomb = 'x'; for (;;) bomb += bomb;",
    arrays: "const all = []; for (;;) all.push(new Uint8Array(1e6));",
    nodes: "for (;;) document.body.append(document.createElement('div'));",
    nesting: "let deep = '['.repeat(1e6); try { JSON.parse(deep); } catch {} eval('('.repeat(1e5));",
  })) {
    const outcome = runShort(card(script(code)));
    assert.ok("refused" in outcome || outcome.result.errors.length, name);
  }
  assert.equal(refusal(card(script("p.textContent = 'x'.repeat(5e6)"))), "output too large");
  // The machine survives each of them.
  assert.equal(shown("p.textContent = 'nachher'"), "nachher");
});

test("engine: the same input gives the same bytes", () => {
  const first = JSON.stringify(run(cardScriptProbe));
  for (let round = 0; round < 20; round += 1) assert.equal(JSON.stringify(run(cardScriptProbe)), first);
  for (let round = 0; round < 3; round += 1) assert.equal(JSON.stringify(createCardScriptEngine(module)(cardScriptProbe)), first);
  assert.notEqual(JSON.stringify(run({ ...cardScriptProbe, seed: "karte:1" })), first);
  assert.equal(createHash("sha256").update(JSON.stringify(finished(cardScriptProbe))).digest("hex").slice(0, 16), CARD_SCRIPT_PROBE_HASH);
});

test("engine: what the page does not know ends the whole card, even behind a catch", () => {
  for (const code of ["document.body.requestPointerLock()", "navigator.bluetooth", "try { p.getBoundingClientRect() } catch {} p.textContent = 'halb'", "'getBattery' in navigator", "document.createElement('canvas').getContext('2d').fillRect(0, 0, 9, 9)",
    "document.createElement('canvas').getContext('webgl')", "new IntersectionObserver(([entry]) => entry.boundingClientRect).observe(p)", "new URL('../a', 'https://a.b/c')", "new URL('https://a.b/c').pathname = 'x'",
    "const range = document.createRange(); range.selectNode(p); range.getBoundingClientRect()", "new DOMParser().parseFromString('', 'text/html').createElement('i')", "document.adoptedStyleSheets = []"]) {
    assert.ok(refusal(card(script(code))), code);
  }
  assert.equal(refusal(card(script("p.onclick = (event) => { p.textContent = event.offsetX; }"), { events: [{ side: "question", target: 0 }] })), "event.offsetX");
  assert.equal(shown("const link = document.createElement('a'); link.title = 'alt'; link.getAttributeNode('title').value = 'neu'; p.textContent = link.title"), "neu");
  assert.equal(shown("const link = document.createElement('link'); link.type = 'text/css'; link.integrity = 'x'; const audio = new Audio(); audio.preservesPitch = false; p.textContent = link.getAttribute('type') + audio.preservesPitch"), "text/cssfalse");
  const select = (code: string) => /<select[\s\S]*<\/select>/.exec(finished(card(`<select id="s"><option>A</option><option>B</option></select><script>${code}</script>`)).question.html)?.[0].replace(/<[^>]*>/g, "");
  assert.deepEqual([select("s.remove(0)"), select("s.options.length = 0"), select("s.options[1] = new Option('C')"), select("s.options.add(new Option('C'))")], ["B", "", "AC", "ABC"]);
  const held = (transition: string) => card(`<style>#l { opacity: 0; transition: ${transition} } #l.a { opacity: 1 }</style><p id="l">x</p><script>l.className = 'a'</script>`);
  for (const transition of ["opacity 1s cubic-bezier(.1, 2, .3, 4) 9s", "opacity 1s var(--d)", "opacity 20s", "opacity 1s 9e0s", "opacity 1s; tr\\61nsition/**/: opacity 1s 9s"]) assert.equal(refusal(held(transition)), "delayed transition", transition);
  assert.equal(refusal(held("display 5s, opacity .3s")), null);
  assert.equal(refusal(held("display 5s allow-discrete")), "delayed transition");
  // The bar of a countdown is empty; with words in it the width uncovers them.
  for (const css of ["#l { width: 0; transition: width 20s }", "@media screen { p#l { transition: width 20s linear } }", "#l { transition-property: width; transition: width 9s }"]) {
    for (const [inside, reason] of [["", null], ["Lösung", "delayed transition"], ["<img src='a.png'>", "delayed transition"]] as const) {
      assert.equal(refusal(card(`<style>${css}</style><p>Frage</p><p id="l">${inside}</p>${script("l.style.width = '9em'")}`, { media: ["a.png"] })), reason, css + inside);
    }
  }
  const bar = (css: string, html: string) => refusal(card(`<style>${css}</style><p>Frage</p>${html}${script("l.className = 'an'; l.style.width = '9em'")}`, { media: ["a.png"] }));
  assert.equal(bar("#l { transition: width 20s }", "<img id=l src='a.png'>"), "delayed transition", "das Bild selbst");
  assert.equal(bar("#l { position: absolute; background: white; transition: width 20s }", "<p>Lösung</p><div id=l></div>"), "delayed transition", "liegt über der Lösung");
  assert.equal(bar("#k { position: absolute } #l { transition: width 20s }", "<p>Lösung</p><div id=k><div id=l></div></div>"), "delayed transition", "in einem Kasten darüber");
  assert.equal(bar("#l { margin-top: -60px; transition: width 20s }", "<p>Lösung</p><div id=l></div>"), "delayed transition", "darüber geschoben");
  assert.equal(bar("#k { position: relative; margin: 4px } #l { transition: width 20s }", "<div id=k><div id=l></div></div>"), null, "an seiner Stelle");
  assert.equal(bar("#k { position: fixed; top: 0 } #l { height: 6px; transition: width 20s }", "<p>Lösung</p><div id=k><div id=l></div></div>"), null, "zu dünn zum Verdecken");
  assert.equal(bar("#l::before { content: 'Lösung'; width: 0; transition: width 20s } #l.an::before { width: 9em }", "<div id=l></div>"), "delayed transition", "Text aus dem CSS");
  assert.equal(refusal(held("opacity 2s .2s, color .3s")), null);
  assert.equal(refusal(card(`<p>x</p><script src="https://example.org/lib.js"></script><script>lib.start()</script>`)), "script https://example.org/lib.js: ReferenceError: lib is not defined");
});

test("engine: texts and numbers sort and read as in every browser, or the card ends", () => {
  const signs = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";
  const texts = [...signs, ..."09azAZäÖé", "a b", "a-b", "ab", "aB", "Ab", "ä-c", "a-d", "Zelle 10", "Zelle 2", "(a)", "a", ""];
  // Only an accent or only a sign beyond these makes two texts differ: that would need the tables of Unicode.
  const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const pairs = texts.flatMap((one) => texts.filter((two) => plain(one) !== plain(two) || one.normalize("NFD").toLowerCase() === two.normalize("NFD").toLowerCase()).map((two) => [one, two]));
  assert.equal(finished(card(`<p id="p"></p><script>p.textContent = ${JSON.stringify(pairs).replace(/</g, "\\u003c")}.map(([one, two]) => one.localeCompare(two)).join("")</script>`)).question.html.replace(/<[^>]*>/g, ""),
    pairs.map(([one, two]) => one.localeCompare(two, "de")).join(""));
  for (const code of ["'a'.localeCompare('→')", "'ß'.localeCompare('s')", "'é'.localeCompare('è')", "'a10'.localeCompare('a2', undefined, { numeric: true })", "'a'.localeCompare('b', 'sv')"]) assert.equal(refusal(card(script(code))), "localeCompare", code);
  assert.equal(shown("p.textContent = [1234567.891, -1234, 0.5].flatMap((number) => [number.toLocaleString('de-DE'), number.toLocaleString('en-US')]).join(' ')"),
    [1234567.891, -1234, .5].flatMap((number) => [number.toLocaleString("de-DE"), number.toLocaleString("en-US")]).join(" "));
  assert.equal(refusal(card(script("(1234).toLocaleString('de-CH')"))), "Number.toLocaleString");
});

test("engine: nothing is selected and no element has a shadow; more about either ends the card", () => {
  assert.equal(shown("p.textContent = [getSelection() + '', document.getSelection().isCollapsed, p.shadowRoot, p.getRootNode() instanceof ShadowRoot].join()"), ",true,,false");
  for (const code of ["getSelection().rangeCount", "getSelection().selectAllChildren(p)", "p.attachShadow({ mode: 'open' })"]) assert.ok(refusal(card(script(code))), code);
});

test("engine: addresses, font values and text widths that decks ask for", () => {
  assert.equal(shown("const url = new URL('HTTPS://Example.org:443/a b?x=1&y=ü#z'); url.searchParams.append('m', 'c d'); p.textContent = [url, url.host, url.pathname, url.hash].join(' ')"),
    "https://example.org/a%20b?x=1&amp;y=%C3%BC&amp;m=c+d#z example.org /a%20b #z");
  assert.equal(shown("try { new URL('Bild.png') } catch (error) { p.textContent = error.name }"), "TypeError");
  assert.equal(shown("try { new IntersectionObserver(() => {}).observe(document.querySelector('.fehlt')) } catch (error) { p.textContent = error.name }"), "TypeError");
  assert.equal(shown("new IntersectionObserver(([entry], observer) => { observer.disconnect(); entry.target.textContent = entry.isIntersecting; }).observe(p)"), "true");
  const style = "<style>p { font-weight: bold; font-family: Arial } </style>";
  const read = "const style = getComputedStyle(p); p.textContent = [style.fontWeight, style.getPropertyValue('font-size'), style.fontFamily, getComputedStyle(document.body).fontWeight].join()";
  assert.match(finished(card(style + script(read))).question.html, />700,16px,Arial,400</);
  assert.equal(refusal(card(`<style>body { font: 20px Arial }</style>${script(read)}`)), "getComputedStyle font");
  const width = Number(shown("const context = document.createElement('canvas').getContext('2d'); context.font = '400 20px Arial'; p.textContent = context.measureText('Wort').width"));
  assert.ok(width > 30 && width < 50, String(width));
  assert.match(finished(card(`<i id="a">Herz</i><i id="b" style="display:none">Herz</i>${script("p.textContent = [a.offsetWidth > 10 && a.offsetWidth < 60, b.offsetWidth].join()")}`)).question.html, />true,0</);
  assert.equal(refusal(card(script("p.textContent = p.offsetWidth"))), "element.offsetWidth");
});

test("engine: a card knows neither the answer beforehand nor the card before it", () => {
  const search = `const seen = new Set(); let found = "";
    (function look(value, path, depth) {
      if (depth > 5 || (typeof value !== "object" && typeof value !== "function") || !value || seen.has(value)) { if (typeof value === "string" && value.includes("geheim" + "nis")) found = path; return; }
      seen.add(value);
      const keys = [];
      try { for (let from = value; from; from = Object.getPrototypeOf(from)) keys.push(...Reflect.ownKeys(from)); } catch {}
      for (const key of keys) { if (key === "offsetWidth") continue; let next; try { next = value[key]; } catch { continue; } look(next, path + "." + String(key), depth + 1); }
    })(Object.assign({}, { document, location, navigator, storage: localStorage, own: Object.fromEntries(Object.getOwnPropertyNames(globalThis).map((key) => [key, globalThis[key]])) }), "window", 0);
    p.textContent = found || "nichts";`;
  assert.equal(shown(search, { answer: "<p>geheimnis</p>" }), "nichts");
  assert.notEqual(shown(search, { question: `<i data-x="geheimnis"></i>${script(search)}` }), "nichts", "Die Suche findet, was da ist.");
  // Nor may a changed prototype hand over what the page works with, or write the answer into the front afterwards.
  const back = { answer: "<p id=solution>geheimnis</p><img src=bild.png>", media: ["geheimnis.png"] };
  const listening = ["String.prototype.replace", "String.prototype.toLowerCase", "Map.prototype.get", "Map.prototype.has", "Set.prototype.has", "Array.prototype.some", "Array.prototype.map", "String.prototype[Symbol.iterator]"];
  assert.equal(shown(`let found = ""; const secret = "geheim" + "nis";
    const holds = (value) => typeof value === "string" ? value.includes(secret) : [...value?.values?.() ?? [], ...value?.keys?.() ?? []].some((item) => String(item).includes(secret));
    const originals = [${listening.join()}]; let busy = false;
    const listen = (index) => function (...values) { if (!busy) { busy = true; try { if ([this, ...values].some(holds)) found += index; } catch {} busy = false; } return originals[index].apply(this, values); };
    ${listening.map((name, index) => `${name} = listen(${index});`).join(" ")}
    new Image().src = "data:,"; document.createElement("div").innerHTML = "<b class=a>x</b>"; document.querySelector(".a");
    ${listening.map((name, index) => `${name} = originals[${index}];`).join(" ")}
    p.textContent = found || "nichts";`, back), "nichts");
  assert.doesNotMatch(finished(card(script("Object.prototype.toJSON = function (key) { return key === 'question' || 'html' in this ? { ...this, html: this.html + (document.getElementById('solution')?.textContent ?? '') } : this; };"), back)).question.html, /geheimnis<\/p>|geheimnis$/);
  finished(card(script("window.mark = 1; localStorage.setItem('mark', 'x'); Array.prototype.mark = 1; Object.prototype.mark = 1; String.prototype.trim = () => 'kaputt'; document.title = 'mark'")));
  assert.equal(shown("p.textContent = [typeof mark, localStorage.getItem('mark'), [].mark, ({}).mark, ' a '.trim(), document.title].join()"), "undefined,,,,a,");
});

test("engine: a changed prototype breaks at most its own card", () => {
  for (const code of [
    "Array.prototype.map = Array.prototype.push = Array.prototype.filter = () => { throw 1; }",
    "JSON.stringify = () => '{\"question\":1}'; JSON.parse = () => ({ question: 'x' })",
    "Object.defineProperty(Object.prototype, 'question', { get: () => 'x', set() {} })",
    "Map.prototype.get = Map.prototype.has = () => 1; Symbol.iterator = 0; String.prototype.replace = () => ''",
    "delete Object.prototype.hasOwnProperty; Promise.prototype.then = () => {}; Reflect.apply = null",
    "Object.prototype.toJSON = () => ({ question: { html: 1 } })",
    "for (const key of Object.getOwnPropertyNames(window)) try { delete window[key]; } catch {}",
  ]) {
    const outcome = run(card(script(code)));
    if ("result" in outcome) assert.deepEqual([typeof outcome.result.question.html, Array.isArray(outcome.result.question.styles)], ["string", true], code);
    else assert.ok(outcome.refused, code);
  }
  assert.equal(shown("p.textContent = [1, 2].map((one) => one + 1).join()"), "2,3");
});

test("engine: both sides share one page, clicks are played again", () => {
  const front = `<button id="b">0</button><script>let count = 0; b.onclick = () => { b.textContent = ++count; sessionStorage.setItem("count", count); }</script>`;
  const back = `<p id="p"></p><script>p.textContent = sessionStorage.getItem("count")</script>`;
  const target = Number(/data-core-target="(\d+)"/.exec(finished(card(front)).question.html)![1]);
  const click = { side: "question" as const, target };
  const result = finished(card(front, { answer: back, events: [click, click] }));
  assert.match(result.question.html, />2<\/button>/);
  assert.match(result.answer.html, /<p id="p">2<\/p>/);
});

const onQuestion = (target: number, value?: string): CardScriptEvent => ({ side: "question", target, ...(value === undefined ? {} : { value }) });
const onAnswer = (target: number, value?: string): CardScriptEvent => ({ side: "answer", target, ...(value === undefined ? {} : { value }) });
/** Every outcome of a machine that has seen the clicks before, beside the one of a machine that has seen nothing. */
function likeReplay(inputs: CardScriptInput[], budget?: number) {
  const going = createCardScriptEngine(module, budget);
  return inputs.map((input) => {
    const outcome = going(input);
    assert.deepEqual(outcome, createCardScriptEngine(module, budget)(input), JSON.stringify(input.events));
    return outcome;
  });
}

test("engine: going on from the last click gives what a replay gives, on both sides, for timers, chance, entries and the steps", () => {
  const side = (name: string) => `<p id="p">0</p><i id="spät"></i><input id="feld"><button id="b">+</button><button id="weg">weg</button>
    <script>var n = Number(sessionStorage.n || 0); b.onclick = () => { sessionStorage.n = ++n; p.textContent = '${name}' + n + ':' + Math.random() + ':' + Date.now(); setTimeout(() => { spät.append('s' + n); }, 700 * n); };
    feld.onchange = () => { p.append(feld.value); }; weg.onclick = () => { weg.remove(); document.body.dataset.weg = n; }; setInterval(() => { document.title += '.'; }, 400);</script>`;
  const input = card(side("vorn"), { answer: side("hinten") });
  const clicks = [onQuestion(1), onQuestion(1), onQuestion(0, "ä<b>"), onQuestion(99), onQuestion(2), onAnswer(1), onAnswer(0, "x"), onAnswer(1), onAnswer(2), onAnswer(1)];
  const steps = clicks.map((_click, index) => clicks.slice(0, index + 1));
  // Also fewer clicks than before, another way from the same place, and a click on the front after one on the back.
  const outcomes = likeReplay([[], ...steps, clicks.slice(0, 3), [clicks[0], onQuestion(2)], [clicks[0], onAnswer(1)], [clicks[0], onAnswer(1), clicks[1]], [],
    ...["eins", "zwei"].map((value) => [onQuestion(0, value)]), ...["eins", "zwei"].map((value) => [onAnswer(0, value)])].map((events) => ({ ...input, events })));
  assert.ok(outcomes.every((outcome) => "result" in outcome));
  assert.match(JSON.stringify(outcomes[10]), /hinten\d/);
});

test("engine: a style that a script adds, changes or takes away counts at once", () => {
  assert.equal(shown(`var log = [], look = () => log.push(getComputedStyle(p).display); look();
    var style = document.createElement('style'); style.textContent = '#p { display: flex }'; document.body.append(style); look();
    style.textContent = '#p { display: none }'; look(); p.className = 'x'; look(); style.remove(); look(); p.textContent = log.join();`), "block,flex,none,none,block");
});

test("engine: a click does not play the card again", () => {
  const going = createCardScriptEngine(module);
  const heavy = `<button id="b">0</button><script>for (let i = 0; i < 1e6; i += 1); b.onclick = () => { b.textContent = Number(b.textContent) + 1; }</script>`;
  const input = card(heavy, { answer: heavy });
  const time = (events: CardScriptEvent[]) => { const start = performance.now(); assert.ok("result" in going({ ...input, events })); return performance.now() - start; };
  const whole = time([]);
  const clicks = Array.from({ length: 8 }, (_one, index) => time(Array.from({ length: index + 1 }, () => onAnswer(0))));
  assert.ok(Math.min(...clicks) < whole / 3, `${clicks} statt ${whole}`);
  // A new page still has to be made for a back that has not seen the click.
  assert.match(JSON.stringify(going({ ...input, events: [onQuestion(0)] })), />1</);
});

test("engine: what a click left serves no other card, no other showing and not the front", () => {
  const mark = `<button id="b">b</button><p id="p"></p><script>
    var seen = () => [typeof spur, localStorage.getItem('spur'), [].spur, document.title, document.body.dataset.spur].join();
    p.textContent = seen(); b.onclick = () => { p.textContent = seen(); window.spur = 'gesehen'; localStorage.setItem('spur', 'gesehen'); Array.prototype.spur = 'gesehen'; document.title = document.body.dataset.spur = 'gesehen'; };</script>`;
  const input = card(mark, { answer: mark.replaceAll("gesehen", "Lösung") });
  const marked = [onQuestion(0), onQuestion(0), onAnswer(0)];
  const others: Array<Partial<CardScriptInput>> = [{ seed: "karte:1" }, { night: true }, { ordinal: 2 }, { answer: mark }, { question: `${mark} ` }, { media: ["a.png"] }, { files: { "_a.js": "1" } }, { packaged: null }];
  likeReplay([{ ...input, events: marked }, ...others.flatMap((other) => [{ ...input, ...other }, { ...input, ...other, events: [onQuestion(0)] }, { ...input, events: marked }, { ...input, ...other, events: marked }])]);
  const going = createCardScriptEngine(module);
  const front = (events: CardScriptEvent[], more = {}) => { const outcome = going({ ...input, ...more, events }); assert.ok("result" in outcome); return outcome.result.question; };
  front([onQuestion(0)]);
  front(marked.slice(1));
  assert.match(JSON.stringify(going({ ...input, events: marked })), /Lösung/);
  // The same first click once the back has run and left its marks.
  for (const events of [[onQuestion(0), onQuestion(0)], [onQuestion(0)], []]) assert.doesNotMatch(JSON.stringify(front(events)), /Lösung/);
  assert.doesNotMatch(JSON.stringify(front([onQuestion(0)], { seed: "karte:1" })), /gesehen,/);
});

test("engine: a front that goes on after the look ahead has not seen what the look ahead saw", () => {
  const front = `<button id="b">b</button><p id="p">-</p><script>setTimeout(() => { window.später = 'schon passiert'; }, 9000); b.onclick = () => { p.textContent = window.später ?? 'noch nicht'; };</script>`;
  const outcomes = likeReplay([[], [onQuestion(0)], [onQuestion(0), onQuestion(0)]].map((events) => card(front, { events })));
  for (const outcome of outcomes.slice(1)) assert.match(JSON.stringify(outcome), /noch nicht/);
});

test("engine: clicks share one budget, and a click that ends the run leaves the clicks before it as they were", () => {
  const costly = (each: number) => `<button id="b">0</button><button id="ende">Ende</button><button id="neu">neu</button><script>b.onclick = () => { for (let i = 0; i < ${each}; i += 1); b.textContent = Number(b.textContent) + 1; }; ende.onclick = () => { for (;;); }; neu.onclick = () => { neu.offsetHeight; };</script>`;
  for (const [side, click] of [["question", onQuestion], ["answer", onAnswer]] as const) {
    const input = card(side === "question" ? costly(600_000) : "<p>x</p>", { answer: side === "answer" ? costly(600_000) : "<p>x</p>" });
    const flood = Array.from({ length: 7 }, (_one, index) => ({ ...input, events: Array.from({ length: index }, () => click(0)) }));
    const outcomes = likeReplay(flood, 30_000_000);
    const last = outcomes.findIndex((outcome) => "refused" in outcome);
    assert.ok(last > 1 && last < 7, `${side}: ${last}`);
    assert.deepEqual(outcomes.slice(last).map((outcome) => "refused" in outcome && outcome.refused), outcomes.slice(last).map(() => "too many steps"));
    // Endless and unknown in the second click; the first one goes on afterwards.
    const [, endless, , unknown, , on] = likeReplay([[click(0)], [click(0), click(1)], [click(0)], [click(0), click(2)], [click(0)], [click(0), click(0)]].map((events) => ({ ...input, events })), 30_000_000);
    assert.equal("refused" in endless && endless.refused, "too many steps");
    assert.equal("refused" in unknown && unknown.refused, "element.offsetHeight");
    assert.match(JSON.stringify(on), />2</);
  }
});

test("engine: the look ahead has one budget for all clicks", () => {
  const front = `<button id="b">b</button><p id="p">-</p><script>b.onclick = () => { p.append('x'); setTimeout(() => { for (let i = 0; i < 3.6e6; i += 1); p.append('spät'); }, 5000); };</script>`;
  const outcomes = likeReplay([1, 2, 3].map((count) => card("<p>x</p>", { answer: front, events: Array.from({ length: count }, () => onAnswer(0)) })));
  assert.deepEqual(outcomes.map((outcome) => "result" in outcome && outcome.result.answer.late), [false, false, true]);
});

test("engine: what is kept for clicks stays small, whatever the cards allocate", () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  // Buffers that one collection finds are freed in the background; the next one waits for that.
  const held = () => { collect(); collect(); return process.memoryUsage().arrayBuffers / 1024 / 1024; };
  const going = createCardScriptEngine(module);
  const before = held();
  for (const megabytes of [1, 8, 40]) {
    const page = `<button id="b">b</button><script>window.all = Array.from({ length: ${megabytes} }, (_, index) => new Uint8Array(1e6).fill(index + 1)); b.onclick = () => { b.textContent += '!'; };</script>`;
    for (let index = 0; index < 6; index += 1) for (const events of [[], [onQuestion(0)]]) assert.ok("result" in going(card(page, { answer: page, seed: `${megabytes}:${index}`, events })));
    const kept = held() - before;
    // A card too large to be kept leaves the others where they are.
    assert.ok(kept > 10 && kept < 52, `${megabytes} MB je Karte: ${kept} MB`);
  }
});
