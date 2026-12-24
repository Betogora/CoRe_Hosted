import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createCoreDeck } from "#core/coreModel.ts";
import type { StatisticsDeckRow } from "#core/statisticsModel.ts";
import { StatisticsDeckTable } from "./StatisticsDeckTable.tsx";

const own = { reviews: 0, successful: 0, again: 0, remembered: 0, retentionTotal: 0, intervalTotal: 0, intervalCount: 0, nextDueAt: null };
const row = (values: Partial<StatisticsDeckRow> & Pick<StatisticsDeckRow, "id" | "name">): StatisticsDeckRow => ({
  parentDeckId: null, depth: 0, path: values.name, hasChildren: false, own, reviewCount: 0, successPercent: null, againPercent: null, trueRetentionPercent: null, averageIntervalDays: null, nextDueAt: null, ...values,
});
const rows = [
  row({ id: "root", name: "Medizin", hasChildren: true, reviewCount: 4, successPercent: 0, againPercent: 100 }),
  row({ id: "leaf", name: "Anatomie", path: "Medizin / Anatomie", parentDeckId: "root", depth: 1 }),
];

function render(tableRows: StatisticsDeckRow[]) {
  return renderToStaticMarkup(<StatisticsDeckTable rows={tableRows} decks={tableRows.map((entry) => createCoreDeck({ id: entry.id, name: entry.name, source: "manual" }))} labelledBy="title" formatNumber={(value) => value.toLocaleString("de-DE")} formatDueDate={(value) => value ?? ""} onOpenDeck={() => undefined} />);
}

test("the deck comparison is a sortable tree table with links into the deck contents", () => {
  const markup = render(rows);
  assert.match(markup, /aria-sort="ascending"[^>]*><button[^>]*>Stapel</);
  assert.equal(markup.match(/aria-sort="none"/g)?.length, 6);
  assert.match(markup, /aria-expanded="true" aria-label="Unterstapel von Medizin ausblenden"/);
  assert.match(markup, /--deck-depth:1[\s\S]*?aria-label="Stapelinhalte öffnen: Anatomie"/);
});

test("a measured zero shows as a number, a missing sample as a named dash", () => {
  const markup = render(rows);
  const [root, leaf] = [...markup.matchAll(/<tr[^>]*><th scope="row">[\s\S]*?<\/tr>/g)].map((match) => match[0]);
  assert.match(root, /<td>0 %<\/td>/);
  assert.doesNotMatch(leaf, /0 %/);
  assert.match(leaf, /<td><span aria-hidden="true">–<\/span><span class="sr-only">Keine Daten<\/span><\/td>/);
});

test("without subdecks no row reserves space for a toggle", () => {
  assert.doesNotMatch(render([row({ id: "single", name: "Einzeln" })]), /core-statistics-deck-toggle/);
});
