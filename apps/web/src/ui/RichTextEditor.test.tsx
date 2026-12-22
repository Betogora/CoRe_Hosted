import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  findRichTextClozeSpan,
  RichTextEditor,
  selectionOverlapsRichTextCloze,
} from "./RichTextEditor.tsx";

const toolLabels = (markup: string) => Array.from(markup.matchAll(/<button[^>]*aria-label="([^"]+)"/g), (match) => match[1]);
const documentFormatLabels = ["Fett", "Kursiv", "Unterstrichen", "Durchgestrichen", "Textfarbe", "Hervorheben", "Stichpunkte", "Nummerierte Liste", "Formatierung entfernen"];

test("renders the grouped document toolbar without an overflow menu", () => {
  const markup = renderToStaticMarkup(<RichTextEditor ariaLabel="Zusammenfassung" documentTools />);
  assert.deepEqual(toolLabels(markup), ["Rückgängig", "Wiederholen", ...documentFormatLabels]);
  assert.match(markup, /aria-label="Fett" aria-pressed="false"/);
});

test("leaves undo and redo to a caller with its own history", () => {
  const markup = renderToStaticMarkup(<RichTextEditor ariaLabel="Kartentext" documentTools documentHistory={false} />);
  assert.deepEqual(toolLabels(markup), documentFormatLabels);
});

test("keeps only the essential text tools for a narrow side panel", () => {
  const markup = renderToStaticMarkup(<RichTextEditor ariaLabel="Zusammenfassung" documentTools="essential" />);
  assert.deepEqual(toolLabels(markup), ["Fett", "Kursiv", "Unterstrichen", "Hervorheben", "Stichpunkte", "Nummerierte Liste"]);
});

test("adds the card tools of a field to the document toolbar", () => {
  const markup = renderToStaticMarkup(<RichTextEditor ariaLabel="Vorderseite" documentTools clozeActions={{ groupId: 2 }} imageActions={{ mediaUrls: {}, prepare: async () => ({ reference: "", previewUrl: "", alt: "" }) }} />);
  assert.deepEqual(toolLabels(markup), ["Rückgängig", "Wiederholen", "Fett", "Kursiv", "Unterstrichen", "Durchgestrichen", "Bild an Cursorposition einfügen", "Auswahl als Lücke c2 markieren", "Lücke entfernen", "Auswahl als Formel setzen", ...documentFormatLabels.slice(4)]);
  assert.match(markup, /role="group" aria-label="Einfügen"/);
});

test("renders no toolbar while another field owns the shared host", () => {
  const markup = renderToStaticMarkup(<RichTextEditor ariaLabel="Rückseite" documentTools toolbarHost={null} />);
  assert.doesNotMatch(markup, /role="toolbar"/);
  assert.match(markup, /rich-text-field[^"]*rounded-control/);
});

test("finds the one cloze surrounding a selection or caret", () => {
  const text = "A {{c2::Berlin::Stadt}} B";
  const expectedSpan = { start: 2, end: 23, contentStart: 8, contentEnd: 14 };

  assert.deepEqual(findRichTextClozeSpan(text, { start: 8, end: 14 }), expectedSpan);
  assert.deepEqual(findRichTextClozeSpan(text, { start: 10, end: 10 }), expectedSpan);
  assert.deepEqual(findRichTextClozeSpan(text, { start: 2, end: 23 }), expectedSpan);
  assert.equal(findRichTextClozeSpan(text, { start: 0, end: 1 }), null);
});

test("detects selections that intersect an existing cloze", () => {
  const text = "Vor {{c1::Lücke}} nach";

  assert.equal(selectionOverlapsRichTextCloze(text, { start: 4, end: 10 }), true);
  assert.equal(selectionOverlapsRichTextCloze(text, { start: 9, end: 9 }), true);
  assert.equal(selectionOverlapsRichTextCloze(text, { start: 0, end: 3 }), false);
});

test("renders optional cloze actions with normalized group labels", () => {
  const markup = renderToStaticMarkup(
    <RichTextEditor ariaLabel="Inhalt" clozeActions={{ groupId: 3.8 }} />,
  );

  assert.match(markup, /aria-label="Auswahl als Lücke c3 markieren"/);
  assert.match(markup, /aria-label="Lücke entfernen"/);
  assert.doesNotMatch(markup, /role="status"/);
});

test("keeps optional actions absent and extra formatting collapsed by default", () => {
  const markup = renderToStaticMarkup(<RichTextEditor ariaLabel="Inhalt" />);

  assert.doesNotMatch(markup, /Auswahl als Lücke/);
  assert.doesNotMatch(markup, /Lücke entfernen/);
  assert.doesNotMatch(markup, /Bild an Cursorposition einfügen/);
  assert.match(markup, /aria-label="Weitere Textwerkzeuge" aria-expanded="false" aria-controls=/);
  assert.match(markup, /hidden="" class="core-rich-text-extra-tools/);
  assert.match(markup, /aria-label="Unterstrichen"/);
  const [firstRow] = markup.split("core-rich-text-extra-tools");
  assert.match(firstRow, /aria-label="Stichpunkte"[\s\S]*aria-label="Nummerierte Liste"[\s\S]*aria-label="Weitere Textwerkzeuge"/, "lists stay in the first row of the short toolbar");
});

test("renders the optional inline-image action and hidden multi-file picker", () => {
  const markup = renderToStaticMarkup(
    <RichTextEditor
      ariaLabel="Inhalt"
      imageActions={{ mediaUrls: {}, prepare: async () => ({ reference: "a".repeat(40), previewUrl: "blob:test", alt: "bild.png" }) }}
    />,
  );

  assert.match(markup, /aria-label="Bild an Cursorposition einfügen"/);
  assert.match(markup, /type="file"/);
  assert.match(markup, /accept="image\/\*"/);
  assert.match(markup, /multiple=""/);
});

test("a field of a column shows its toolbar only while focused", () => {
  const markup = renderToStaticMarkup(<RichTextEditor ariaLabel="Feld Vorderseite" toolbarOnFocus />);
  assert.doesNotMatch(markup, /role="toolbar"/);
  assert.match(markup, /rich-text-field min-w-0 rounded-control border/);
});
