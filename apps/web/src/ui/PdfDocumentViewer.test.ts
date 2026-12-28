import assert from "node:assert/strict";
import test from "node:test";
import { getPdfPageWindow } from "./PdfDocumentViewer.tsx";

test("PDF page window covers every page in view and one on each side", () => {
  assert.deepEqual(getPdfPageWindow(500, 1, 1), { firstPage: 1, lastPage: 2 });
  assert.deepEqual(getPdfPageWindow(500, 250, 254), { firstPage: 249, lastPage: 255 });
  assert.deepEqual(getPdfPageWindow(500, 497, 500), { firstPage: 496, lastPage: 500 });
});
