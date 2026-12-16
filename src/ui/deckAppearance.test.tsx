import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeDeckAppearance } from "../coreModel.ts";
import { createCoreDeck, createDefaultDeckSettings } from "../coreModel.ts";
import { DECK_ICON_PICKER_KEYS, DeckAppearanceIcon, deckIconOptions, getDeckAppearance } from "./deckAppearance.tsx";

test("a deck on the default book shows a look derived from its id, while an own choice wins", () => {
  const decks = Array.from({ length: 12 }, (_, index) => createCoreDeck({ id: `deck-${index}`, name: `Stapel ${index}` }));
  const shown = decks.map((deck) => getDeckAppearance(deck));
  assert.deepEqual(shown, decks.map((deck) => getDeckAppearance(deck.deckSettings.appearance, deck.id)));
  assert.deepEqual(getDeckAppearance(decks[0]), shown[0]);
  assert.ok(new Set(shown.map((appearance) => `${appearance.iconKey}${appearance.iconColor}`)).size > 3);
  assert.ok(shown.every((appearance) => appearance.iconColor !== normalizeDeckAppearance().iconColor));
  assert.deepEqual(getDeckAppearance(decks[0].deckSettings.appearance), normalizeDeckAppearance());

  const own = createCoreDeck({ id: "deck-0", name: "Eigen", deckSettings: createDefaultDeckSettings({ appearance: { iconKey: "flask", iconColor: "#123456" } }) });
  assert.deepEqual(getDeckAppearance(own), { iconKey: "flask", iconColor: "#123456" });
});

test("deck appearance uses the selected color for icon and a borderless translucent tile surface", () => {
  const markup = renderToStaticMarkup(
    <DeckAppearanceIcon appearance={{ iconKey: "brain", iconColor: "#047857" }} className="size-control" />,
  );

  assert.match(markup, /rounded-control size-control/);
  assert.doesNotMatch(markup, /border/);
  assert.match(markup, /color:#047857/);
  assert.match(markup, /background-color:var\(--core-deck-icon-background, #0478571f\)/);
});

test("deck icon picker exposes the curated 5 by 5 selection without narrowing persisted icon support", () => {
  assert.equal(deckIconOptions.length, 25);
  assert.equal(new Set(DECK_ICON_PICKER_KEYS).size, 25);
  assert.equal(normalizeDeckAppearance({ iconKey: "palette", iconColor: "#6f7e9e" }).iconKey, "palette");
  assert.deepEqual(deckIconOptions.map(({ label }) => label), [
    "Ordner", "Finanzen", "Buch", "Studium", "Notiz",
    "Code", "Terminal", "Musik", "Geschenk", "Schere",
    "Medizin", "Stern", "Blume", "Koffer", "Diagramm",
    "Training", "Notizbuch", "Waage", "Globus", "Flugzeug",
    "Werkzeug", "Labor", "Gehirn", "Herz", "Tasche",
  ]);
});
