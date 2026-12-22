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

test("Welt-Hauptstädte: die Client-IDs gleichen den IDs, die die Migration aus den alten Texten bildet", () => {
  const { decks, notes } = createWorldCapitalsSeed();
  const africa = decks.find((deck) => deck.name === "Afrika")!;
  const algiers = africa.cards.find((card) => card.ankiCardId === "1720500000064")!;
  // Values of `extensions.uuid_generate_v5('21dc9fa6-1b4d-4c95-98f3-9523556e3343', <old ID>)` in Postgres.
  const migrated = {
    deck_world_capitals: "5ea707a7-fd01-50ab-b52a-1f2f142b6a84",
    deck_world_capitals_afrika: "21f8c5a0-d8a2-5c27-9aef-8022245a3415",
    card_world_capitals_dza: "337921dd-be76-576f-bb8b-18a4e59c1571",
    note_world_capitals_dza: "179a91a4-7e0d-52c8-9bde-b399c9e6e82b",
    review_world_capitals_dza_01: "eaa22dd6-6ed9-54a7-aab2-5b5c162def61",
  };
  assert.deepEqual({
    deck_world_capitals: decks.find((deck) => !deck.parentDeckId)!.id,
    deck_world_capitals_afrika: africa.id,
    card_world_capitals_dza: algiers.id,
    note_world_capitals_dza: notes.find((note) => note.id === algiers.noteId)!.id,
    review_world_capitals_dza_01: africa.reviewEvents.filter((event) => event.cardId === algiers.id).sort((a, b) => a.answeredAt.localeCompare(b.answeredAt))[0].id,
  }, migrated);
});
