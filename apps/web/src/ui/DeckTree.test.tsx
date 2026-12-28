import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createCoreDeck } from "#core/coreModel.ts";
import { createWorldCapitalsSeed } from "../fixtures/worldCapitals.ts";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import { DeckTree } from "./DeckTree.tsx";

const decks = [
  createCoreDeck({ id: "root", name: "Bereich", hierarchyPath: ["Bereich"], source: "manual", cards: [] }),
  createCoreDeck({
    id: "child",
    parentDeckId: "root",
    name: "Grundlagen",
    hierarchyPath: ["Bereich", "Grundlagen"],
    source: "manual",
    cards: [],
  }),
];
const rows = createDeckLibraryModel(decks).rows;

test("deck tree keeps one visual header and all three accessibly labelled metrics in every row", () => {
  const markup = renderToStaticMarkup(
    <DeckTree rows={rows} mode="learn" collapsedDeckIds={[]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.match(markup, /aria-label="Inhalte von Bereich öffnen"/);
  assert.doesNotMatch(markup, /aria-label="Bereich lernen"|aria-label="Bereich \/ Grundlagen lernen"/);
  assert.equal((markup.match(/<span class="core-deck-study-button" aria-hidden="true"><\/span>/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /data-donut-|Gesamtfortschritt/);
  assert.doesNotMatch(markup, />Bereich \/ Grundlagen</);
  assert.equal((markup.match(/data-deck-count="new"/g) ?? []).length, 2);
  assert.equal((markup.match(/data-deck-count="in-progress"/g) ?? []).length, 2);
  assert.equal((markup.match(/data-deck-count="due"/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /data-deck-count="total"|>Gesamt</);
  assert.equal((markup.match(/data-testid="deck-summary-header"/g) ?? []).length, 1);
  assert.match(markup, /data-testid="deck-summary-header"[^>]*aria-hidden="true"[\s\S]*>Stapel<[\s\S]*>Neu<[\s\S]*>Offen<[\s\S]*>Fällig</);
  assert.equal((markup.match(/data-deck-summary-row-content="responsive"/g) ?? []).length, 2);
  assert.match(markup, /class="core-deck-summary-name min-w-0 flex-1 font-semibold text-core-text core-body" data-deck-name-wrap="false">Bereich<\/span>/);
  assert.match(markup, /class="core-deck-summary-name min-w-0 flex-1 font-medium text-core-text core-body" data-deck-name-wrap="false">Grundlagen<\/span>/);
  assert.match(markup, /--core-deck-depth:1;--core-deck-icon-background:transparent/);
  assert.match(markup, /padding-inline-start:calc\(var\(--core-deck-depth\) \* var\(--core-deck-depth-indent, 8px\)\)/);
  assert.equal((markup.match(/data-testid="deck-options-/g) ?? []).length, 2);
  assert.equal((markup.match(/data-deck-count="new"><dt class="sr-only">Neu<\/dt>/g) ?? []).length, 2);
  assert.equal((markup.match(/data-deck-count="in-progress"><dt class="sr-only">Offen<\/dt>/g) ?? []).length, 2);
  assert.equal((markup.match(/data-deck-count="due"><dt class="sr-only">Fällig<\/dt>/g) ?? []).length, 2);
  assert.match(markup, /var\(--core-learning-status-new\)/);
  assert.match(markup, /var\(--core-learning-status-in-progress\)/);
  assert.match(markup, /var\(--core-learning-status-due\)/);
  assert.match(markup, /data-testid="learn-deck-list"/);
  assert.doesNotMatch(markup, /data-testid="learn-deck-list-header"|Aktive Stapel/);
  assert.ok(markup.indexOf("Unterstapel von Bereich ausblenden") < markup.indexOf('data-deck-icon="true"'));
  assert.match(markup, /<button[^>]*aria-label="Unterstapel von Bereich ausblenden" aria-expanded="true"/);
  assert.doesNotMatch(markup, /Unterstapel von Bereich \/ Grundlagen/);
  assert.equal((markup.match(/<button[^>]*data-deck-drag-source="true"[^>]*data-deck-row-activation="true"/g) ?? []).length, 2);
  assert.match(markup, /lucide-ellipsis/);
  assert.match(markup, /data-core-tooltip="Stapeloptionen für Bereich"/);
  assert.match(markup, /<button(?=[^>]*aria-label="Stapeloptionen für Bereich \/ Grundlagen")(?=[^>]*data-core-tooltip="Stapeloptionen für Grundlagen")(?=[^>]*data-core-tooltip-deck-icon-key="[^"]+")(?=[^>]*data-core-tooltip-deck-icon-color="#[0-9A-Fa-f]{6}")/);
  assert.doesNotMatch(markup, /data-core-tooltip="Stapeloptionen für Bereich \/ Grundlagen"/);
});

test("deck tree rows offer `Karten lernen` only for decks with work today", () => {
  const workRows = createDeckLibraryModel(createWorldCapitalsSeed().decks, { now: "2026-08-06T10:00:00.000Z" }).rows;
  const markup = renderToStaticMarkup(
    <DeckTree rows={workRows} mode="learn" collapsedDeckIds={[]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.match(markup, /aria-label="Welt-Hauptstädte lernen"[^>]*class="core-action-primary [^>]*>.*?>Karten lernen<\/span><\/button>/);
});

test("deck tree rows of a finished deck say `Erledigt` in place of the study button", () => {
  const doneRows = rows.map((row) => ({ ...row, summary: { ...row.summary, totalCards: 20 } }));
  const markup = renderToStaticMarkup(
    <DeckTree rows={doneRows} mode="learn" onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.equal((markup.match(/class="core-deck-status core-deck-study-button" data-done="true">.*?Erledigt<\/span>/g) ?? []).length, 2);
  assert.doesNotMatch(markup, /Karten lernen/);
});

test("deck tree places caller content below the collection and omits an empty row frame", () => {
  const content = <form data-testid="panel-content"><input aria-label="Stapelname" /></form>;
  const populated = renderToStaticMarkup(
    <DeckTree rows={rows} mode="learn" contentAfterRows={content} collapsedDeckIds={[]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );
  const empty = renderToStaticMarkup(
    <DeckTree rows={[]} mode="learn" contentAfterRows={content} collapsedDeckIds={[]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.ok(populated.indexOf('data-testid="deck-summary-header"') < populated.indexOf('data-testid="panel-content"'));
  assert.ok(populated.indexOf('data-testid="learn-deck-row-child"') < populated.indexOf('data-testid="panel-content"'));
  for (const markup of [populated, empty]) assert.match(markup, /<div class="core-deck-tree-create"><form data-testid="panel-content">/);
  assert.doesNotMatch(empty, /data-testid="deck-summary-header"|data-deck-group=/);
});

test("deck tree maps six visible levels to group depths and clamps anything deeper", () => {
  const deepDecks = Array.from({ length: 12 }, (_, index) => createCoreDeck({
    id: `depth-${index + 1}`,
    parentDeckId: index === 0 ? null : `depth-${index}`,
    name: `Ebene ${index + 1}`,
    hierarchyPath: Array.from({ length: index + 1 }, (__, pathIndex) => `Ebene ${pathIndex + 1}`),
    source: "anki-apkg",
    cards: [],
  }));
  const markup = renderToStaticMarkup(
    <DeckTree rows={createDeckLibraryModel(deepDecks).rows} mode="learn" collapsedDeckIds={[]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  for (let depth = 0; depth <= 5; depth += 1) {
    assert.match(markup, new RegExp(`data-testid="learn-deck-row-depth-${depth + 1}"[^>]*data-deck-depth="${depth}"`));
  }
  for (let level = 7; level <= 12; level += 1) {
    assert.match(markup, new RegExp(`data-testid="learn-deck-row-depth-${level}"[^>]*data-deck-depth="5"`));
  }
  assert.equal((markup.match(/--core-deck-depth:5;/g) ?? []).length, 7);
  for (let level = 1; level < 12; level += 1) {
    assert.match(markup, new RegExp(`aria-label="Unterstapel von [^"]*Ebene ${level} ausblenden"`));
  }

  const collapsed = renderToStaticMarkup(
    <DeckTree rows={createDeckLibraryModel(deepDecks).rows} mode="learn" collapsedDeckIds={["depth-8"]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );
  assert.match(collapsed, /data-testid="learn-deck-row-depth-8"/);
  assert.doesNotMatch(collapsed, /data-testid="learn-deck-row-depth-9"|data-testid="learn-deck-row-depth-12"/);
});

test("deck tree keeps the compact summary order", () => {
  const learning = renderToStaticMarkup(
    <DeckTree rows={rows} mode="learn" collapsedDeckIds={[]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.match(learning, /Stapeloptionen für Bereich/);
  assert.ok(learning.indexOf('data-deck-count="due"') < learning.indexOf('<span class="core-deck-study-button"'));
  assert.ok(learning.indexOf('<span class="core-deck-study-button"') < learning.indexOf("Stapeloptionen für Bereich"));
  assert.match(learning, /data-deck-drag-source="true"/);
  assert.doesNotMatch(learning, /aria-pressed=|data-selected=/);
});

test("deck tree groups every main deck with its subdecks without a tinted surface", () => {
  const groupedDecks = [
    ...decks,
    createCoreDeck({ id: "second-root", name: "Zweiter Bereich", hierarchyPath: ["Zweiter Bereich"], source: "manual", cards: [] }),
  ];
  const markup = renderToStaticMarkup(
    <DeckTree rows={createDeckLibraryModel(groupedDecks).rows} mode="learn" collapsedDeckIds={["root"]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.equal((markup.match(/aria-label="Stapelgruppe [^"]+" data-deck-group=/g) ?? []).length, 2);
  assert.match(markup, /<section class="core-deck-tree-group" aria-label="Stapelgruppe Bereich" data-deck-group="root">/);
  assert.doesNotMatch(markup, /Hauptstapel<|Unterstapel<\/span>/);
});

test("deck tree tiles show main decks and keep their subdecks in a closed sheet", () => {
  const tileRows = createDeckLibraryModel([
    ...decks,
    createCoreDeck({ id: "leaf-root", name: "Einzelstapel", hierarchyPath: ["Einzelstapel"], source: "manual", cards: [] }),
  ]).rows;
  const markup = renderToStaticMarkup(
    <DeckTree rows={tileRows} mode="learn" view="tiles" onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.match(markup, /data-deck-view="tiles"/);
  assert.ok(markup.indexOf('data-testid="learn-deck-tiles"') < markup.indexOf('data-testid="learn-deck-row-root"'));
  assert.match(markup, /aria-label="Inhalte von Bereich öffnen"/);
  assert.match(markup, /aria-expanded="false"[^>]*aria-label="1 Unterstapel von Bereich anzeigen"/);
  assert.match(markup, /aria-label="Inhalte von Einzelstapel öffnen"/);
  assert.doesNotMatch(markup, /Unterstapel von Einzelstapel/);
  assert.match(markup, /Stapeloptionen für Bereich/);
  assert.doesNotMatch(markup, /learn-deck-row-child|deck-summary-header/);
});

test("deck tree content mode shows one branch with its opened deck as group head", () => {
  const branchRows = createDeckLibraryModel([
    ...decks,
    createCoreDeck({ id: "grandchild", parentDeckId: "child", name: "Vertiefung", hierarchyPath: ["Bereich", "Grundlagen", "Vertiefung"], source: "manual", cards: [] }),
    createCoreDeck({ id: "sibling", parentDeckId: "root", name: "Anwendung", hierarchyPath: ["Bereich", "Anwendung"], source: "manual", cards: [] }),
    createCoreDeck({ id: "other", name: "Anderer Bereich", hierarchyPath: ["Anderer Bereich"], source: "manual", cards: [] }),
  ]).rows;
  const render = (collapsedDeckIds: string[]) => renderToStaticMarkup(
    <DeckTree rows={branchRows} rootDeckIds={["child"]} mode="content" collapsedDeckIds={collapsedDeckIds} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );
  const markup = render([]);

  assert.equal((markup.match(/data-deck-group=/g) ?? []).length, 1);
  assert.match(markup, /aria-label="Stapelgruppe Grundlagen" data-deck-group="child"/);
  assert.match(markup, /data-testid="content-deck-row-child"[^>]*data-deck-depth="0"/);
  assert.match(markup, /data-testid="content-deck-row-grandchild"[^>]*data-deck-depth="1"/);
  assert.doesNotMatch(markup, /content-deck-row-(root|sibling|other)|Aktive Stapel/);
  assert.match(markup, /data-testid="deck-summary-header"/);
  assert.match(markup, /Stapeloptionen für Bereich \/ Grundlagen \/ Vertiefung/);
  assert.doesNotMatch(markup, /Alle (auf|ein)klappen/);
  assert.match(render(["child"]), /Unterstapel von Bereich \/ Grundlagen anzeigen/);
  assert.doesNotMatch(render(["child"]), /content-deck-row-grandchild/);
});

test("deck tree projects a persisted collapsed parent", () => {
  const markup = renderToStaticMarkup(
    <DeckTree rows={rows} mode="learn" collapsedDeckIds={["root"]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.match(markup, /Unterstapel von Bereich anzeigen/);
  assert.doesNotMatch(markup, /learn-deck-row-child/);
});

test("deck tree fills every hovered row neutrally across its activation surface", () => {
  const markup = renderToStaticMarkup(
    <DeckTree rows={rows} mode="learn" collapsedDeckIds={[]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.equal((markup.match(/data-deck-row-activation="true"[^>]*class="[^"]*hover:bg-core-subtle/g) ?? []).length, 2);
});

test("deck tree limits the collection to the selected main decks in their order", () => {
  const selectableRows = createDeckLibraryModel([
    ...decks,
    createCoreDeck({ id: "second-root", name: "Zweiter Bereich", hierarchyPath: ["Zweiter Bereich"], source: "manual", cards: [] }),
    createCoreDeck({ id: "third-root", name: "Dritter Bereich", hierarchyPath: ["Dritter Bereich"], source: "manual", cards: [] }),
  ]).rows;
  const markup = renderToStaticMarkup(
    <DeckTree rows={selectableRows} rootDeckIds={["third-root", "root"]} mode="content" collapsedDeckIds={[]} onDeckExpansionChange={() => undefined} onActivate={() => undefined} onStudy={() => undefined} onOpenSettings={() => undefined} onSetDeckCoreMode={() => undefined} onMoveDeck={() => null} onDeleteDeck={async () => false} />,
  );

  assert.deepEqual([...markup.matchAll(/data-testid="content-deck-row-([^"]+)"/g)].map((match) => match[1]), ["third-root", "root", "child"]);
});
