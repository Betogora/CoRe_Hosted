import assert from "node:assert/strict";
import test from "node:test";
import { createCoreDeck } from "#core/coreModel.ts";
import { addQuickCard, readQuickCards, readQuickDecks, removeQuickCard, storeQuickDecks } from "./quickCards.ts";

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const decks = ["Anatomie", "Physiologie"].map((name) => createCoreDeck({ id: name, name, source: "manual", cards: [] }));
const card = { id: "karte-1", deckId: "Physiologie", front: "Was ist das?", back: "Ein Muskel" };

test("das Schnellfenster kennt die Stapel ohne deren Karten und schlägt zuletzt benutzte vor", () => {
  const storage = createStorage();
  assert.equal(readQuickDecks(storage), null, "ohne Anmeldung gibt es nichts");
  storeQuickDecks({ accountId: "konto-a", decks, frequentDeckId: "gelöscht" }, storage);
  assert.equal(readQuickDecks(storage)?.deckId, "Anatomie");
  addQuickCard("konto-a", card, storage);
  assert.equal(readQuickDecks(storage)?.deckId, "Physiologie");
  storeQuickDecks({ accountId: "konto-a", decks: decks.slice(0, 1) }, storage);
  assert.equal(readQuickDecks(storage)?.deckId, "Anatomie", "ein gelöschter Stapel wird nicht mehr vorgeschlagen");
  storeQuickDecks(null, storage);
  assert.equal(readQuickDecks(storage), null, "nach dem Abmelden bleibt nichts stehen");
});

test("eine Schnellkarte wartet beim eigenen Konto und lässt sich zurücknehmen, bis CoRe sie übernommen hat", () => {
  const storage = createStorage();
  addQuickCard("konto-a", card, storage);
  addQuickCard("konto-a", { ...card, id: "karte-2" }, storage);
  assert.deepEqual(readQuickCards("konto-b", storage), []);
  assert.equal(removeQuickCard("konto-a", "karte-1", storage), true);
  assert.deepEqual(readQuickCards("konto-a", storage).map(({ id }) => id), ["karte-2"]);
  assert.equal(removeQuickCard("konto-a", "karte-1", storage), false);
});
