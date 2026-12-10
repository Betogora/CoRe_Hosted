import assert from "node:assert/strict";
import test from "node:test";
import { createWorldCapitalsSeed } from "./worldCapitals.ts";

test("Welt-Hauptstädte: deutsche Hauptstädte, Fragen mit Artikel und eine Farbe je Kontinent", async () => {
  const { decks, notes } = createWorldCapitalsSeed({ withStudyHistory: false });
  const fronts = new Map(notes.map((note) => [note.content.fields[0].html, note.content.fields[1].html]));
  assert.equal(fronts.get("Was ist die Hauptstadt der Schweiz?"), "Bern");
  assert.equal(fronts.get("Was ist die Hauptstadt von Österreich?"), "Wien");
  assert.equal(fronts.get("Was ist die Hauptstadt der Vereinigten Staaten?"), "Washington, D.C.");
  const continentColors = decks.filter((deck) => deck.name !== "Welt-Hauptstädte").map((deck) => deck.deckSettings.appearance?.iconColor);
  assert.equal(new Set(continentColors).size, 7, "jeder Kontinent hat eine eigene Farbe");
});
