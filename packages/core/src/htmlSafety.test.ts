import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeCardHtml, sanitizeLayoutHtml, sanitizeNoteHtml, sanitizeScriptedCss, sanitizeScriptedHtml, sanitizeStyledNoteHtml, stripHtml, stripSanitizedHtml, withoutHidden } from "./htmlSafety.ts";
import { resolvePresentationMedia } from "./presentationFrame.ts";

test("card HTML sanitizer preserves rich card markup and local media", () => {
  const sanitized = sanitizeCardHtml(
    '<table class="facts"><tr><th scope="row">ATP</th><td><ruby>細胞<rt>さいぼう</rt></ruby></td></tr></table>'
      + '<img src="anki-image.png" alt="Zelle" style="text-align:center;color:#663399">'
      + '<audio controls src="blob:https://core.local/audio"></audio>',
  );

  assert.match(sanitized, /<table class="facts">/);
  assert.match(sanitized, /<ruby>細胞<rt>さいぼう<\/rt><\/ruby>/);
  assert.match(sanitized, /src="anki-image.png"/);
  assert.match(sanitized, /color:#663399/);
  assert.match(sanitized, /<audio controls src="blob:https:\/\/core.local\/audio"><\/audio>/);
});

test("card HTML sanitizer removes active content and external media requests", () => {
  const sanitized = sanitizeCardHtml(
    '<script>alert(1)</script>'
      + '<img src="https://tracker.example/pixel" onerror="alert(2)">'
      + '<a href="javascript:alert(3)" onclick="alert(4)">Link</a>'
      + '<iframe src="https://tracker.example/frame"></iframe>'
      + '<span style="background-image:url(https://tracker.example/x)">Text</span>',
  );

  const link = '<a rel="noopener noreferrer" href="https://tracker.example/frame">Webinhalt auf tracker.example öffnen</a>';
  assert.ok(sanitized.includes(link));
  const rest = sanitized.replace(link, "");
  assert.doesNotMatch(rest, /script|iframe|onerror|onclick|javascript:|tracker\.example/i);
  assert.equal(stripHtml(rest).replace(/\s+/g, " ").trim(), "LinkText");
});

test("card HTML sanitizer preserves accessibility metadata without executable attributes", () => {
  const sanitized = sanitizeCardHtml('<mark data-cloze-group="2" aria-label="Lücke 2" onfocus="x()">Begriff</mark>');
  assert.equal(sanitized, '<mark data-cloze-group="2" aria-label="Lücke 2">Begriff</mark>');
});

test("trusted sanitized card HTML can be projected to text without changing its markup", () => {
  const sanitized = sanitizeCardHtml('<b>ATP</b><script>alert(1)</script>');
  assert.equal(stripSanitizedHtml(sanitized).replace(/\s+/g, " ").trim(), "ATP");
  assert.equal(sanitized, "<b>ATP</b>");
});

test("plain text separates line breaks and blocks in the browser like without a DOM", () => {
  const html = "Höhe des Ösophagus?<br />Th9–Th11<div>Lamina externa</div><ul><li>A</li><li>B</li></ul>";
  const plain = (text: string) => text.replace(/\s+/g, " ").trim();
  const expected = "Höhe des Ösophagus? Th9–Th11 Lamina externa A B";
  assert.equal(plain(stripSanitizedHtml(html)), expected);
  // Like a browser's `textContent`: tags vanish without a separator.
  const element = { set innerHTML(value: string) { this.content.textContent = value.replace(/<[^>]*>/g, ""); }, content: { textContent: "" } };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: (tag: string) => { assert.equal(tag, "template"); return element; } } });
  try {
    assert.equal(plain(stripSanitizedHtml(html)), expected);
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("plain text without a DOM decodes escaped characters once, like textContent", () => {
  assert.equal(stripSanitizedHtml("<p>K &lt; 1 &amp;&nbsp;K &gt; 1</p>").trim(), "K < 1 & K > 1");
  assert.equal(stripSanitizedHtml("a &amp;lt; b"), "a &lt; b");
});

test("note HTML keeps semantic formatting and classes and drops fonts and layout", () => {
  assert.equal(
    sanitizeNoteHtml('<p class="anking" id="x" style="font-family:Arial;font-size:24px;color:#c00;position:absolute;float:right;width:300px">A</p>'),
    '<p class="anking" style="color:#c00">A</p>',
  );
  assert.equal(
    sanitizeNoteHtml('<span style="font-size:1.2em;background-color:yellow;font-weight:bold">B</span><font color="red" face="Comic" size="7">C</font>'),
    '<span style="font-size:1.2em;background-color:yellow;font-weight:bold">B</span><font color="red">C</font>',
  );
  assert.equal(
    sanitizeNoteHtml('<table style="border-collapse:collapse;width:100%"><tr><td style="border:1px solid #999;padding:4px;width:120px" colspan="2">D</td></tr></table>'),
    '<table style="border-collapse:collapse;width:100%"><tr><td style="border:1px solid #999;padding:4px" colspan="2">D</td></tr></table>',
  );
  assert.equal(sanitizeNoteHtml('<ruby>心<rp>(</rp><rt>こころ</rt><rp>)</rp></ruby><sub>2</sub><sup>+</sup>'), '<ruby>心<rp>(</rp><rt>こころ</rt><rp>)</rp></ruby><sub>2</sub><sup>+</sup>');
});

test("note HTML allows only absolute web links and local or embedded media", () => {
  assert.equal(
    sanitizeNoteHtml('<a href="https://next.amboss.com/de/article/abc" target="_blank">AMBOSS</a><a href="/relativ">R</a><a href="javascript:alert(1)">J</a>'),
    '<a rel="noopener noreferrer" href="https://next.amboss.com/de/article/abc">AMBOSS</a><a rel="noopener noreferrer">R</a><a rel="noopener noreferrer">J</a>',
  );
  assert.equal(
    sanitizeNoteHtml('<img src="bild 1.png" onerror="x()"><img src="https://tracker.example/p.png"><img src="blob:https://core.local/x"><img src="data:image/png;base64,AAAA">'),
    '<img src="bild 1.png" /><img src="data:image/png;base64,AAAA" />',
  );
  assert.equal(sanitizeNoteHtml('<video src="v.mp4" controls autoplay></video>'), '<video src="v.mp4" controls></video>');
  assert.equal(
    sanitizeNoteHtml('<div data-x="1" aria-label="Hinweis">E</div><iframe src="x"></iframe><input value="1"><script>1</script><style>p{}</style>'),
    '<div data-x="1" aria-label="Hinweis">E</div>',
  );
});

test("note HTML filters attributes without touching text and decodes entities before checks", () => {
  assert.equal(sanitizeNoteHtml("<p>Das Attribut src &gt; href und style</p>"), "<p>Das Attribut src &gt; href und style</p>");
  assert.equal(sanitizeNoteHtml('<p src="x.png" href="https://example.com">P</p>'), "<p>P</p>");
  assert.equal(
    sanitizeNoteHtml('<a href="&#106;avascript:alert(1)">J</a><img src="&#106;avascript:alert(1)">'),
    '<a rel="noopener noreferrer">J</a>',
  );
});

test("fields for the original layout keep inline styles, but load and play nothing, and stay the same when sanitized again", () => {
  const once = sanitizeStyledNoteHtml('<p style="\n  font-family:&quot;Arial&quot;;font-size:22px;background:url(x.png)">a</p><img src="&#104;ttps://evil.example/p.png"><audio autoplay src="a.mp3"></audio>');
  assert.equal(once, '<p style="font-family:&quot;Arial&quot;;font-size:22px">a</p><audio src="a.mp3"></audio>');
  assert.equal(sanitizeStyledNoteHtml(once), once);
  assert.equal(sanitizeLayoutHtml(once), once);
  assert.doesNotMatch(sanitizeCardHtml('<img src="&#104;ttps://evil.example/p.png"><a href="&#106;avascript:x()">b</a>'), /ttps|avascript/);
});

test("a single < is text, and an active element vanishes without a trace, unclosed ones like in a browser up to the end", () => {
  assert.equal(sanitizeNoteHtml("pH < 7 und <b>Na<sup>+</sup></b> <3"), "pH &lt; 7 und <b>Na<sup>+</sup></b> &lt;3");
  assert.equal(sanitizeNoteHtml(sanitizeNoteHtml("a < b")), "a &lt; b");
  assert.equal(sanitizeNoteHtml('A<embed src="x.swf">B<object data="x">C</object><form>D</form>'), "ABCD");
  assert.equal(sanitizeCardHtml("A<iframe src=x></iframe>B<script>c()"), "AB");
  assert.doesNotMatch(sanitizeNoteHtml("<scr<script></script>ipt>x()</script>"), /<script/i);
  assert.equal(sanitizeNoteHtml('<div id= \n<div class="b">Antwort</div>'), '<div class="b">Antwort</div>');
});

test("drawings in fields keep shapes, paint and size, but nothing that runs, loads or embeds HTML", () => {
  const drawing = '<svg viewBox="0 0 250 100" style="display:inline-block;height:1.5em" onload="f()"><title>Tonhöhe</title><style>*{fill:red}</style>'
    + '<path d="M25 75 L75 25" style="fill:none;stroke:currentColor;background:url(x)" onclick="f()"></path><circle cx="25" cy="75" r="15" fill="url(https://example.com/a#b)"/>'
    + '<text x="5" y="67.5" font-size="20">そ</text><rect width="9" style="fill:url(#muster) red;stroke:red"/><a href="javascript:f()"><foreignObject><img src="https://example.com/a.png"></foreignObject></a><use href="https://example.com/a.svg#b"/><script>f()</script></svg>';
  for (const sanitizer of [sanitizeNoteHtml, sanitizeCardHtml, sanitizeLayoutHtml]) {
    const safe = sanitizer(drawing);
    assert.match(safe, /<svg viewbox="0 0 250 100" style="[^"]*height:1\.5em">/);
    assert.match(safe, /<path d="M25 75 L75 25" style="fill:none;stroke:currentColor">/);
    assert.match(safe, /<circle cx="25" cy="75" r="15"[^>]*><text x="5" y="67\.5" font-size="20">そ<\/text>|<circle cx="25" cy="75" r="15"[^>]*\/><text x="5" y="67\.5" font-size="20">そ<\/text>/);
    assert.match(safe, /r="15" fill="none".*<rect width="9" style="fill:none;stroke:red"/);
    assert.doesNotMatch(safe, /example\.com|url\(|javascript|on(?:load|click)|<style|<use|foreignobject|Tonhöhe|f\(\)/i);
  }
});

test("definitions of a drawing and unclosed leftovers neither cover it nor swallow the text behind it", () => {
  const drawing = '<svg viewBox="0 0 9 9"><title/><style/><defs/><defs><rect width="9" height="9"/></defs><clipPath id="a"><path d="M0 0h9v9z"/></clipPath><circle cx="4" cy="4" r="2"/></svg> danach';
  for (const sanitizer of [sanitizeNoteHtml, sanitizeCardHtml, sanitizeLayoutHtml]) {
    const safe = sanitizer(drawing);
    assert.match(safe, /<circle[^>]*>(?:<\/circle>)?<\/svg> danach$/);
    assert.doesNotMatch(safe, /<rect|<path/);
    assert.equal(sanitizer("davor <!-- <style> -->danach"), "davor danach");
  }
});

test("remote addresses do not pass encoded, with whitespace or with backslashes", () => {
  for (const address of ["&sol;&sol;evil.example/p.png", "h&Tab;ttps://evil.example/p.png", "/\\evil.example/p.png", "&#38;#104;ttps://evil.example/p.png", "https&colon;//evil.example/p.png"]) {
    for (const sanitizer of [sanitizeNoteHtml, sanitizeStyledNoteHtml, sanitizeCardHtml, sanitizeLayoutHtml]) assert.doesNotMatch(sanitizer(`<img alt="Karte" src="${address}">`), /evil/, address);
  }
  assert.doesNotMatch(sanitizeCardHtml('<picture><source srcset="a.png 1x, //evil.example/p.png 2x"></picture>'), /evil/);
  assert.match(sanitizeNoteHtml('<img src="Bild &amp; Text (1).png">'), /src="Bild &amp; Text \(1\)\.png"/);
});

test("lists keep their own numbering", () => {
  const list = '<ol start="3" type="a"><li>drei</li><li value="18">achtzehn</li></ol>';
  for (const sanitizer of [sanitizeNoteHtml, sanitizeCardHtml, sanitizeLayoutHtml]) assert.equal(sanitizer(list), list);
});

test("inline styles from scripts load files of the package or nothing", () => {
  const names = ["Bild (1).png", "l'eau.png", "a&b.png", "x&#39&#41,url&#40&#39&#47&#47evil.example&#47a"];
  const styles = (style: string) => {
    const { html } = sanitizeScriptedHtml(`<p style="${style.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">x</p>`, "", { links: new Set(), carriesText: () => false, file: (name) => names.find((known) => known === name) ?? null });
    return /style="([^"]*)"/.exec(html)?.[1] ?? "";
  };
  assert.equal(styles('color:red;background-image:url("Bild%20(1).png") !important;width:3px'), "color:red;background-image:url('Bild &#92;28 1&#92;29 .png') !important;width:3px");
  assert.equal(resolvePresentationMedia(`<p style="${styles("background:url(Bild%20(1).png)")}">`, {}), `<p style="${styles("background:url(Bild%20(1).png)")}">`);
  assert.equal(resolvePresentationMedia(`<p style="${styles('background:url("Bild%20(1).png")')}">`, { "Bild (1).png": "blob:x" }), `<p style="background:url('blob:x')">`);
  assert.equal(styles("background:url(a&b.png);fill:url(#verlauf) red"), "background:url('a&amp;b.png');fill:none");
  assert.equal(styles("background:url(data:image/png;base64,AA==)"), "background:url('data:image/png;base64,AA==')");
  assert.equal(resolvePresentationMedia(`<p style="${styles('background:url("l\'eau.png")')}">`, { "l'eau.png": "blob:x" }), `<p style="background:url('blob:x')">`);
  assert.equal(resolvePresentationMedia(sanitizeScriptedHtml('<img src="a[1].png">', "", { links: new Set(), carriesText: () => false, file: (name) => name }).html, { "a[1].png": "blob:x" }), '<img src="blob:x" />');
  assert.equal(styles(`background:url(${encodeURIComponent(names[3])})`), `background:url('${names[3].replaceAll("&", "&amp;")}')`);
  for (const attack of [
    "background:url(https://evil.example/a)", "background:url(a&b.png),url(//evil.example/a)", "background:url(a&b.png) image-set('//evil.example/a' 1x)", "background:u\\72l(//evil.example/a)",
    "--x:url(//evil.example/a)", "background:url(a&b.png) url(//evil.example/a", "list-style:'\u2028' image-set('//evil.example/a' 1x)", "content:'\u2028' url(//evil.example/a",
  ]) assert.doesNotMatch(styles(attack).replace(/x-image-set\([^)]*\)/g, ""), /evil/, attack);
  assert.equal(styles(`content:'url("data:x,;background:url(//evil.example/a);x:")'`), "content:'url('data:x,;background:url&#92;28 //evil.example/a&#92;29 ;x:')'");
  assert.doesNotMatch(sanitizeLayoutHtml(`<p style="list-style:'\u2028' image-set('//evil.example/a' 1x)">x</p>`), /evil/);
});

test("text the author hides stays hidden, other layout still goes", () => {
  for (const style of ["display:none", "display: none !important", "visibility:hidden", "opacity:0", "opacity:0.0", "font-size:0px"]) {
    const safe = sanitizeNoteHtml(`<span style="${style};position:absolute">x</span>`);
    assert.equal(safe, `<span style="${style.replace(": ", ":")}">x</span>`);
    assert.equal(sanitizeNoteHtml(safe), safe);
  }
  assert.equal(sanitizeStyledNoteHtml('<b style="left:0;display: none !important">x</b>'), '<b style="left:0;display: none !important">x</b>');
  assert.equal(sanitizeNoteHtml("<p hidden>x</p>"), "<p hidden>x</p>");
  for (const style of ["display:block", "opacity:0.5", "opacity:.05", "font-size:10px", "visibility:visible"]) assert.equal(sanitizeNoteHtml(`<b style="${style}">x</b>`), "<b>x</b>", style);
});

test("CSS from scripts loads files of the package or nothing", () => {
  const file = (name: string) => ["_bild.png", "Schrift (1).woff2"].find((known) => known === name) ?? null;
  for (const css of [
    '@import "https://evil.example/a.css";', "@\\69mport url(//evil.example/a.css);", "p{background:url(https://evil.example/a)}", 'p{background:URL( "//evil.example/a" )}',
    "p{background:\\75 rl(//evil.example/a)}", "p{background:\\u\\rl(//evil.example/a)}", "p{background:url(\\68ttps\\3a //evil.example/a)}", 'p{background:image-set("//evil.example/a" 1x)}',
    'p{background:-webkit-image-set("//evil.example/a" 1x)}', 'p{background:im\\61ge-set("//evil.example/a" 1x)}', 'p{content:"url(";background:url(//evil.example/a)}', "p{content:\"url('\";background:url(//evil.example/a);quotes:\"')\"}",
    '/* url(" */p{background:url(//evil.example/a)}/* ") */', 'p{background:url("\n);background:url(//evil.example/a);x:")}', 'p{background:url("data:x\n);background:url(//evil.example/a);x:")}', "p{background:url(//evil.example/a",
  ]) {
    const safe = sanitizeScriptedCss(css, file);
    assert.doesNotMatch(safe.replace(/@x-import[^;]*;|x-image-set\([^)]*\)|url\("data:[^"]*"\)/g, ""), /evil/, css);
    assert.doesNotMatch(safe, /[\n]/, css);
  }
  // The address stands in a string of the author's, whose end the new quotes would be.
  for (const address of ["data:x,", "#"]) assert.equal(sanitizeScriptedCss(`p{content:"url('${address};background:url(//evil.example/a);x:')"}`, file), `p{content:"url("${address};background:url\\28 //evil.example/a\\29 ;x:")"}`);
  // A package may call its files whatever it likes.
  for (const name of ["https://evil.example/a", "//evil.example/a", "https:evil.example/a", "\\\\evil.example\\a"]) assert.doesNotMatch(sanitizeScriptedCss(`p{background:url("${name.replaceAll("\\", "\\\\")}")}`, () => name), /evil/);
  // Undoing one escape must not complete another.
  assert.equal(sanitizeScriptedCss("p{background:ur\\6\\63(//evil.example/a)}", file), "p{background:ur\\6 c(//evil.example/a)}");
  assert.equal(sanitizeScriptedCss('@i\\6\\64port "//evil.example/a.css";', file), '@i\\6 dport "//evil.example/a.css";');
  assert.equal(sanitizeScriptedCss('.\\31 0{background:url(_bild.png)}@font-face{src:url("Schrift%20(1).woff2")}q{content:"\\201c";fill:url(#a)}', file), '.\\31 0{background:url("_bild.png")}@font-face{src:url("Schrift \\28 1\\29 .woff2")}q{content:"\\201c ";fill:url("#a")}');
  assert.equal(sanitizeScriptedCss('p{content:"</style><img src=x>"}', file), 'p{content:"<\\/style><img src=x>"}');
});

test("Ohne Verstecktes bleibt der Rest eines Feldes, auch nach leeren Elementen und offenen Absätzen", () => {
  assert.equal(withoutHidden('<svg><rect style="opacity:0;fill:none" /><path d="M0 0" /></svg> Welche Struktur?'), '<svg><path d="M0 0" /></svg> Welche Struktur?');
  assert.equal(withoutHidden('<p style="display:none">x<p>Sichtbar</p>'), "<p>Sichtbar</p>");
  assert.equal(withoutHidden('a<div hidden>b<div>c</div>d</div>e'), "ae");
});
