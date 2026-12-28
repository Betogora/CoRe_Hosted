import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createCoreDeck } from "#core/coreModel.ts";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import { DeckStatus, DeckStatusBar, hasDeckWork } from "./deckStatus.tsx";

const [{ summary: empty }] = createDeckLibraryModel([createCoreDeck({ id: "deck", name: "Anatomie", source: "manual" })]).rows;
const open = { ...empty, totalCards: 20, newCards: 4, dueCards: 9 };

test("deck status counts what waits today and leaves out zeros", () => {
  const markup = renderToStaticMarkup(<DeckStatus summary={open} path="Medizin / Anatomie" />);
  assert.equal(hasDeckWork(open), true);
  assert.match(markup, /<dl class="core-deck-status" aria-label="Lernstand für Medizin \/ Anatomie">/);
  assert.deepEqual([...markup.matchAll(/<dt>([^<]+)<\/dt><dd>([^<]+)<\/dd>/g)].map((match) => match.slice(1)), [["Neu", "4"], ["Fällig", "9"]]);
  assert.equal(renderToStaticMarkup(<DeckStatusBar summary={open} />).match(/<i /g)?.length, 2);
});

test("deck status names a finished and an empty deck in words", () => {
  const done = { ...empty, totalCards: 20 };
  assert.equal(hasDeckWork(done), false);
  assert.match(renderToStaticMarkup(<DeckStatus summary={done} path="Anatomie" />), />Erledigt</);
  assert.match(renderToStaticMarkup(<DeckStatus summary={empty} path="Anatomie" />), />Keine Karten</);
});
