import assert from "node:assert/strict";
import test from "node:test";
import { createBasicNote, createCoreDeck } from "#core/coreModel.ts";
import type { Card } from "#core/coreTypes.ts";
import type { CardTableSort } from "#core/libraryModel.ts";
import { catalogEntryFromCard } from "#core/workspaceReplica.ts";
import { createDeckGroups, createHitListModel } from "./cardListModel.ts";

const SORT: CardTableSort = { field: "sortField", direction: "asc" };

function card(id: string, front = "Frage"): Card {
  return { ...createBasicNote("deck_child", front, "Antwort").cards[0], id };
}

test("Stapel stehen in Baumreihenfolge mit Pfad, Suchwörter treffen auch den Pfad", () => {
  const parent = createCoreDeck({ id: "deck_parent", name: "Medizin", source: "manual", hierarchyPath: ["Medizin"], cards: [] });
  const child = createCoreDeck({ id: "deck_child", name: "Anatomie", source: "manual", parentDeckId: parent.id, hierarchyPath: ["Medizin", "Anatomie"], cards: [] });
  const matches = (query: string) => createDeckGroups([child, parent], query).filter((group) => group.deckMatches).map((group) => group.id);

  const groups = createDeckGroups([child, parent], "");
  assert.deepEqual(groups.map((group) => group.id), ["deck_parent", "deck_child"]);
  assert.equal(groups[1].deck, child);
  assert.match(groups[1].path, /Medizin.*Anatomie/);
  assert.deepEqual(matches(""), []);
  assert.deepEqual(matches("anatomie"), ["deck_child"]);
  assert.deepEqual(matches("medizin"), ["deck_parent", "deck_child"]);
});

test("eine Liste setzt geladene Seiten an ihre Stelle und reserviert die übrigen Zeilen (KV3)", () => {
  const entry = (id: string) => catalogEntryFromCard(card(id), null);
  const list = { pages: { 0: [entry("a"), entry("b")], 3: [entry("x")] }, pageSize: 2, totalCount: 9, query: "herz", sort: SORT };
  const hits = createHitListModel(list, { query: "herz", cardSort: SORT });
  assert.equal(hits.totalCardCount, 9);
  assert.deepEqual([...hits.rowsByIndex.keys()], [0, 1, 6]);
  assert.deepEqual(hits.cardRows.map((row) => row.id), ["a", "b", "x"]);
  assert.equal(hits.loading, false);
  const changed = createHitListModel(list, { query: "lunge", cardSort: SORT });
  assert.equal(changed.loading, true, "eine geänderte Suche wartet auf ihre erste Seite");
  assert.deepEqual(changed.cardRows.map((row) => row.id), ["a", "b", "x"], "bis dahin bleibt die vorige Liste stehen");
  assert.equal(hits.rowsByIndex.get(0), createHitListModel(list, { query: "herz", cardSort: SORT }).rowsByIndex.get(0), "eine Zeile entsteht je Eintrag nur einmal");
  assert.equal(createHitListModel(undefined, { query: "herz", cardSort: SORT }).totalCardCount, 0);
});

test("eine leere Folgeseite einer kürzeren Suche verlängert die Liste nicht (KV3b)", () => {
  const items = [catalogEntryFromCard(card("card_cote", "Côte d'Ivoire"), null)];
  const list = { pages: { 0: items, 1: [] }, pageSize: 50, totalCount: 1, query: "côte", sort: SORT };
  const model = createHitListModel(list, { query: "côte", cardSort: SORT });
  assert.equal(model.totalCardCount, 1, "keine 49 Platzhalter, die ihre Seite immer wieder anfordern");
});
