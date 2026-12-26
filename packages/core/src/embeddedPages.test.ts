import assert from "node:assert/strict";
import test from "node:test";
import { linkEmbeddedPages } from "./embeddedPages.ts";
import { sanitizeNoteHtml } from "./htmlSafety.ts";
import { notePlainText } from "./notePresentation.ts";

const parts = (html: string) => { const shown = sanitizeNoteHtml(html); return [/href="([^"]*)"/.exec(shown)?.[1] ?? null, notePlainText(shown)]; };
const masked = (html: string) => html.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

test("Ein eingebettetes Video wird ein Link auf seine Seite, mit Startzeit und Titel", () => {
  const video = "https://www.youtube.com/watch?v=abc_DEF-123";
  for (const [html, address, label] of [
    ['<iframe width="560" src="https://www.youtube.com/embed/abc_DEF-123?si=x&amp;start=211" title="YouTube video player" allowfullscreen></iframe>', `${video}&amp;t=211s`, "Video auf YouTube ansehen"],
    ["<IFRAME src='//www.youtube-nocookie.com/embed/abc_DEF-123' title='3. Herzton: laut'></IFRAME>", video, "Video auf YouTube ansehen: 3. Herzton: laut"],
    ['<iframe src="https://www.youtube.com/embed/videoseries?list=PL12"></iframe>', "https://www.youtube.com/playlist?list=PL12", "Video auf YouTube ansehen"],
    ['<iframe src=https://example.org/a?b=1&amp;c=2 title="Atlas"></iframe>', "https://example.org/a?b=1&amp;c=2", "Webinhalt auf example.org öffnen: Atlas"],
    ['<iframe src="https://example.org/a"><iframe src="https://example.org/b"></iframe></iframe>', "https://example.org/a", "Webinhalt auf example.org öffnen"],
  ]) assert.deepEqual(parts(html), [address, label], html);
  assert.equal(notePlainText(sanitizeNoteHtml('davor<iframe src="https://example.org/a">innen</iframe>danach')), "davorWebinhalt auf example.org öffnendanach");
});

test("Was keine Seite im Netz ist, wird kein Link", () => {
  for (const source of ["javascript:alert(1)", "data:text/html,x", "java&#10;script:alert(1)", " JaVaScript:alert(1)", "vbscript:x", "file:///c:/x", "blob:https://a.b/c", "seite.html", "", "https://nutzer:wort@example.org/", "http://"]) {
    assert.deepEqual(parts(`x<iframe src="${source}" srcdoc="<b>y</b>"></iframe>`), [null, "x"], source);
  }
});

test("Adresse und Titel brechen aus dem Link nicht aus und beenden keine Lücke", () => {
  const html = linkEmbeddedPages(`<iframe src='https://example.org/"onclick="x"><script>' title='{{c1::a}} <img src=x> \\(x\\) [sound:a.mp3]'></iframe>`);
  assert.match(html, /^<a href="https:\/\/example\.org\/%22onclick=%22x%22%3E%3Cscript%3E">[^<>{}[\]\\]*<\/a>$/);
  assert.doesNotMatch(html.slice(html.indexOf(">")), /::|onclick="/);
  assert.match(linkEmbeddedPages('<iframe title="src=https://falsch.example/" src="https://a.b/[sound:x.mp3]?b=\\(y\\)&c={{c1::z}}"></iframe>'), /^<a href="https:\/\/a\.b\/[^"<>[\]\\{}]*">/);
  assert.doesNotMatch(linkEmbeddedPages('<iframe src="https://a.b/?x::y"></iframe>'), /::/);
});

test("Rahmencode in einem Attribut gehört zu dessen Element", () => {
  for (const html of [`<button onclick="box.innerHTML='<iframe src=https://www.youtube.com/embed/ID></iframe>'">Video</button>`, '<img alt="<iframe src=https://a.b/x>" src="bild.png">', `<img alt="${masked('<iframe src="https://www.youtube.com/embed/ID"></iframe>').replace(/"/g, "&quot;")}" src="bild.png">`]) assert.equal(linkEmbeddedPages(html), html);
});

test("Als Text eingefügter Code eines Videos wird ein Link, anderer Code bleibt, was die Karte lehrt", () => {
  const code = '<iframe width="560" src="https://www.youtube.com/embed/abcdefghijk?start=5&end=9" title="Reflexe" allow="autoplay; clipboard-write"></iframe>';
  assert.deepEqual(parts(`<div>Siehe ${masked(code)} hier</div>`), ["https://www.youtube.com/watch?v=abcdefghijk&amp;t=5s", "Siehe Video auf YouTube ansehen: Reflexe hier"]);
  assert.deepEqual(parts(masked(code).replace("https://www.youtube.com/embed/abcdefghijk", '<a href="https://a.b">$&</a>'))[0], "https://www.youtube.com/watch?v=abcdefghijk&amp;t=5s");
  for (const taught of [masked('<iframe src="https://example.org/demo.html"></iframe>'), `<pre>${masked(code)}</pre>`, `<code>${masked(code)}</code>`, "&lt;iframe src=x"]) assert.equal(linkEmbeddedPages(taught), taught);
});

test("Lange Felder voller angefangener Rahmen halten nichts auf", () => {
  const started = performance.now();
  for (const start of ["<iframe ", '<iframe src="', "&lt;iframe ", "&lt;iframe &gt;", "<iframe src=https://a.b>", '<b title="', "<b title='iframe"]) linkEmbeddedPages(start.repeat(20_000));
  assert.ok(performance.now() - started < 2000);
});
