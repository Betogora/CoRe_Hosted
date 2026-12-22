import assert from "node:assert/strict";
import test from "node:test";
import { findPdfMatches } from "./pdfSearch.ts";

test("finds every hit in reading order, ignoring case", () => {
  const pages = [[{ str: "Das Herz pumpt" }], [{ str: "kein Treffer" }], [{ str: "HERZ und herz" }]];
  assert.deepEqual(findPdfMatches(pages, "herz"), [
    { page: 1, ranges: [{ item: 0, from: 4, to: 8 }] },
    { page: 3, ranges: [{ item: 0, from: 0, to: 4 }] },
    { page: 3, ranges: [{ item: 0, from: 9, to: 13 }] },
  ]);
});

test("a hit spread over several items names its part in each", () => {
  const pages = [[{ str: "Links" }, { str: "ventri" }, { str: "kel" }]];
  assert.deepEqual(findPdfMatches(pages, "ventrikel"), [
    { page: 1, ranges: [{ item: 1, from: 0, to: 6 }, { item: 2, from: 0, to: 3 }] },
  ]);
});

test("a line break matches a space and the line end belongs to no item", () => {
  const pages = [[{ str: "rechter", hasEOL: true }, { str: "Vorhof" }]];
  assert.deepEqual(findPdfMatches(pages, "rechter  vorhof "), [
    { page: 1, ranges: [{ item: 0, from: 0, to: 7 }, { item: 1, from: 0, to: 6 }] },
  ]);
});

test("an empty query finds nothing", () => {
  assert.deepEqual(findPdfMatches([[{ str: "Text" }]], "   "), []);
});
