import assert from "node:assert/strict";
import test from "node:test";
import { createManualNoteContent, createNote, noteTextIndex } from "./coreModel.ts";
import { sanitizeNoteHtml } from "./htmlSafety.ts";
import { sanitizedHtmlText } from "./htmlText.ts";

// Expected values are Chromium's `textContent` of the same sanitized HTML after the word-break replacement of
// `stripSanitizedHtml`.
const CHROMIUM_TEXT: Array<[html: string, text: string]> = [
  ["a<br />b", "a b"],
  ["<div>Zeile 1</div><div>Zeile 2</div>", " Zeile 1  Zeile 2 "],
  ["<table><tr><td>1</td><td>2</td></tr></table>", "   1  2   "],
  ["<b>fett</b>&nbsp;normal", "fett normal"],
  ["&lt;b&gt; &amp;lt;", "<b> &lt;"],
  ["&auml;&ouml;&uuml;&szlig;", "äöüß"],
  ["&aumlx", "äx"],
  ["&notit;", "¬it;"],
  ["&notin;", "∉"],
  ["&copy2026", "©2026"],
  ["&ampx", "&x"],
  ["&#228<u>;</u>", "ä;"],
  ["&#x41;&#X42", "AB"],
  ["&#0;", "�"],
  ["&#128;", "€"],
  ["&#xD800;", "�"],
  ["&#1114112;", "�"],
  ["a\r\nb\rc", "a\nb\nc"],
  ["<b>x</b>\r<i>y</i>", "x\ny"],
  ["x\u0000y", "xy"],
  ["&foo; &;", "&foo; &;"],
  ["{{c1::Bern::Hauptstadt}} ist &quot;klein&quot;", "{{c1::Bern::Hauptstadt}} ist \"klein\""],
  ["<img src=\"a.png\" alt=\"x&gt;y\" />Bild", "Bild"],
  ["<span title=\"&amp;\">T</span>", "T"],
  ["<ruby>漢<rt>kan</rt></ruby>", "漢kan"],
  ["&#x1F600;", "😀"],
  ["&NotNestedLessLess;", "⪡̸"],
];

test("Text ohne DOM entspricht textContent des Browsers für bereinigtes HTML", () => {
  for (const [html, text] of CHROMIUM_TEXT) assert.equal(sanitizedHtmlText(html), text, JSON.stringify(html));
});

test("Text ohne DOM trennt Zeilen und Blöcke und dekodiert Zeichen genau einmal", () => {
  const plain = (text: string) => text.replace(/\s+/g, " ").trim();
  assert.equal(plain(sanitizedHtmlText("Höhe des Ösophagus?<br />Th9–Th11<div>Lamina externa</div><ul><li>A</li><li>B</li></ul>")), "Höhe des Ösophagus? Th9–Th11 Lamina externa A B");
  assert.equal(sanitizedHtmlText("<p>K &lt; 1 &amp;&nbsp;K &gt; 1</p>").trim(), "K < 1 & K > 1");
  assert.equal(sanitizedHtmlText("a &amp;lt; b"), "a &lt; b");
  assert.equal(plain(sanitizedHtmlText(sanitizeNoteHtml("<b>ATP</b><script>alert(1)</script>") as string)), "ATP");
});

test("der Textindex ergibt mit Text ohne DOM dieselben Such- und Sortiertexte", () => {
  const cloze = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "cloze", front: "<b>{{c1::ATP}}</b> speichert&nbsp;Energie", back: "Zusatz", tags: ["Bio"] }) });
  const clozeIndex = noteTextIndex(cloze.note.content, sanitizedHtmlText);
  assert.deepEqual({ searchText: clozeIndex.searchText, sortText: clozeIndex.sortText }, { searchText: "atp speichert energie zusatz bio", sortText: "ATP speichert Energie" });
  assert.deepEqual(clozeIndex.searchFields.map((field) => field.text), ["atp speichert energie", "zusatz"]);
  assert.deepEqual(noteTextIndex(cloze.note.content, sanitizedHtmlText), noteTextIndex(cloze.note.content));
  const choice = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "single-choice", front: "Frage", back: "", answerOptions: ["Mitochondrium", "Kern & Hülle"], correctOptionIndices: [0] }) });
  assert.match(noteTextIndex(choice.note.content, sanitizedHtmlText).searchText, /mitochondrium kern & hülle/);
});
