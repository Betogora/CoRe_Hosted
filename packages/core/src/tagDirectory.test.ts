import assert from "node:assert/strict";
import test from "node:test";
import { createBasicNote } from "./coreModel.ts";
import { canonicalTagSpelling, createTagDirectoryBuilder, renameDirectoryTags, suggestTags, tagTree } from "./tagDirectory.ts";

function noteWith(tags: string[], importedTags: string[] | null = null) {
  const { note } = createBasicNote("deck", "Frage", "Antwort", { tags });
  return { ...note, importedTags };
}

test("Das lokale Tag-Verzeichnis zählt Inhalte je Tag ohne Rücksicht auf die Schreibweise und trennt die Herkunft", () => {
  const builder = createTagDirectoryBuilder();
  builder.add(noteWith(["#AK::Herz", "Eigen"], ["#AK::Herz"]));
  builder.add(noteWith(["#ak::herz"]));
  builder.add({ ...noteWith(["Gelöscht"]), deletedAt: "2026-10-30T12:00:00.000Z" });
  assert.deepEqual(builder.entries(), [
    { tag: "#AK::Herz", noteCount: 2, importedCount: 1 },
    { tag: "Eigen", noteCount: 1, importedCount: 0 },
  ]);
});

test("Vorschläge sind hierarchisch und häufige Tags zuerst; die gespeicherte Schreibweise gewinnt", () => {
  const directory = [
    { tag: "#AK::Herz::Klappen", noteCount: 3, importedCount: 3 },
    { tag: "#AK::Lunge", noteCount: 9, importedCount: 9 },
    { tag: "Herzinsuffizienz", noteCount: 1, importedCount: 0 },
    { tag: "Pharma::Herzglykoside", noteCount: 5, importedCount: 0 },
  ];
  assert.deepEqual(suggestTags(directory, "herz").map((entry) => entry.tag), ["Herzinsuffizienz", "Pharma::Herzglykoside", "#AK::Herz::Klappen"]);
  assert.deepEqual(suggestTags(directory, "#ak").map((entry) => entry.tag), ["#AK::Lunge", "#AK::Herz::Klappen"]);
  assert.deepEqual(suggestTags(directory, "herz", ["herzinsuffizienz"]).map((entry) => entry.tag), ["Pharma::Herzglykoside", "#AK::Herz::Klappen"]);
  assert.deepEqual(suggestTags(directory, " "), []);
  assert.equal(canonicalTagSpelling(directory, "#ak::lunge"), "#AK::Lunge");
  assert.equal(canonicalTagSpelling(directory, "Neu"), "Neu");
});

test("die Tag-Verwaltung zeigt eine Änderung sofort im Verzeichnis (KV5)", () => {
  const directory = [
    { tag: "EU", noteCount: 2, importedCount: 0 },
    { tag: "Geo::Europa", noteCount: 3, importedCount: 1 },
    { tag: "geo::europa::Nord", noteCount: 1, importedCount: 1 },
    { tag: "Alt", noteCount: 4, importedCount: 0 },
  ];
  assert.deepEqual(renameDirectoryTags(directory, ["Geo::Europa"], "EU"), [
    { tag: "Alt", noteCount: 4, importedCount: 0 },
    { tag: "EU", noteCount: 5, importedCount: 1 },
    { tag: "EU::Nord", noteCount: 1, importedCount: 1 },
  ]);
  assert.deepEqual(renameDirectoryTags(directory, ["geo"], null).map((entry) => entry.tag), ["Alt", "EU"]);
  assert.deepEqual(renameDirectoryTags(directory, ["Alt", "EU"], "Neu").map((entry) => [entry.tag, entry.noteCount]), [["Geo::Europa", 3], ["geo::europa::Nord", 1], ["Neu", 6]]);
});

test("der Tag-Baum ergänzt Eltern, die kein Inhalt selbst trägt, und hält Untertags beisammen", () => {
  const entry = (tag: string, noteCount = 1) => ({ tag, noteCount, importedCount: 0 });
  assert.deepEqual(tagTree([entry("Geo-Quiz"), entry("Geo::Europa::Nord", 2), entry("geo::Asien"), entry("Kapitel::10"), entry("Kapitel::2"), entry("Kapitel", 5)])
    .map(({ tag, label, depth, noteCount, subtagCount }) => [tag, label, depth, noteCount, subtagCount]), [
    ["Geo", "Geo", 0, 0, 3],
    ["geo::Asien", "Asien", 1, 1, 0],
    ["Geo::Europa", "Europa", 1, 0, 1],
    ["Geo::Europa::Nord", "Nord", 2, 2, 0],
    ["Geo-Quiz", "Geo-Quiz", 0, 1, 0],
    ["Kapitel", "Kapitel", 0, 5, 2],
    ["Kapitel::2", "2", 1, 1, 0],
    ["Kapitel::10", "10", 1, 1, 0],
  ]);
});
