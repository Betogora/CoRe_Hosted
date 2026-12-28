import assert from "node:assert/strict";
import test from "node:test";
import type { ApkgNotetypeReport, ApkgTranslationReport } from "#core/apkgNoteTranslation.ts";
import { affectedLine, shortList, summarizeImport } from "./apkgImportReport.ts";

const notetype = (name: string, overrides: Partial<ApkgNotetypeReport> = {}): ApkgNotetypeReport => ({
  ankiNotetypeId: name, name, translator: { id: "generic", version: 1 }, notes: 1, cards: 1, fallbackNotes: 0, untranslatableNotes: 0, addedCards: 0, droppedCards: 0,
  fieldRoles: {}, unmappedFields: [], editorOnlyFields: [], missingMedia: [], study: { "fsrs-memory-state": 0, "revlog-replay": 0, "classic-state": 0, new: 1 }, layout: "core", ...overrides,
});

const report = (notetypes: ApkgNotetypeReport[], overrides: Partial<ApkgTranslationReport> = {}): ApkgTranslationReport => ({
  packageFormat: "", mediaFormat: "", detected: { decks: 1, notes: 1, cards: 1, reviewEvents: 0 }, imported: { decks: 1, notes: 1, cards: 1, mediaFiles: 0, reviewEvents: 0 },
  notetypes, addedCards: 0, droppedCards: 0, reviewHistory: { skipped: 0, unmapped: 0, duplicates: 0 }, missingMedia: [], warnings: [], errors: [], ...overrides,
});

test("ein Paket ohne Auffälligkeit hat nur Zahlen und Notiztypen", () => {
  assert.deepEqual(summarizeImport(report([notetype("Basic", { cards: 1_200 })], { imported: { decks: 2, notes: 1, cards: 1_200, mediaFiles: 1, reviewEvents: 0 } })), {
    contents: "1.200 Karten, 2 Stapel, 1 Mediendatei",
    fieldLists: null,
    missingMedia: null,
    warnings: [],
    notetypes: [{ id: "Basic", name: "Basic", cards: "1.200 Karten", findings: [] }],
  });
});

test("Notiztypen mit einem Problem stehen vorn, gleichnamige werden einmal genannt", () => {
  const summary = summarizeImport(report([
    notetype("Basic", { editorOnlyFields: ["Notiz"] }),
    notetype("Bild", { missingMedia: ["a.png", "b.png"], editorOnlyFields: ["Comments"] }),
    notetype("Quiz", { fallbackNotes: 1, editorOnlyFields: ["Titel"] }),
    notetype("Bild", { ankiNotetypeId: "Bild-2", missingMedia: ["a.png"], addedCards: 1 }),
  ], { missingMedia: ["a.png", "b.png"] }));

  assert.deepEqual(summary.notetypes.map(({ id, findings }) => [id, findings]), [
    ["Bild", ["2 Dateien fehlen", "Nur beim Bearbeiten sichtbar: Comments"]],
    ["Quiz", ["1 Inhalt als Feldliste"]],
    ["Bild-2", ["1 Datei fehlt", "1 fehlende Karte ergänzt"]],
    ["Basic", ["Nur beim Bearbeiten sichtbar: Notiz"]],
  ], "eine Feldliste zeigt jedes Feld, auch den Titel");
  assert.deepEqual(summary.missingMedia, { message: "Im Paket fehlen 2 Dateien. Auf manchen Karten kann deshalb Bild oder Ton fehlen.", notetypes: ["Bild"] });
  assert.deepEqual(summary.fieldLists, { message: "Bei 1 Inhalt zeigt CoRe die Felder als Liste.", notetypes: ["Quiz"] });
});

test("betroffene Notiztypen stehen direkt da, solange alle zusammen kurz bleiben", () => {
  const long = "ProjektAnkiCloze (Ankizin / Projekt_Anki_Germany) Innere Medizin und Chirurgie";
  assert.equal(affectedLine(["EKG", "Physiologie", "Bildkarten"]), "Betroffen: „EKG“, „Physiologie“ und „Bildkarten“");
  assert.equal(affectedLine([long]), `Betroffen: „${long}“`);
  assert.equal(affectedLine([long, "EKG"]), null);
  assert.equal(affectedLine(Array.from({ length: 12 }, (_, index) => `Typ ${index}`)), null);
});

test("lange Aufzählungen enden mit der Zahl der übrigen", () => {
  assert.deepEqual([[], ["A"], ["A", "B"], ["A", "B", "C"], ["A", "B", "C", "D"]].map((names) => shortList(names, 2)), ["", "A", "A und B", "A, B und C", "A, B und 2 weitere"]);
});
