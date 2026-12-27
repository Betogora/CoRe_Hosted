import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createWorldCapitalsSeed } from "../fixtures/worldCapitals.ts";
import { createCoreDeck } from "#core/coreModel.ts";
import { LearnScreen } from "./LearnScreen.tsx";

test("learning rows expose shared counts, direct activation, settings and drag-and-drop", () => {
  const markup = renderToStaticMarkup(
    <LearnScreen
      decks={createWorldCapitalsSeed().decks}
      now="2026-08-06T10:00:00.000Z"
      onStartDeck={() => undefined}
      onCreateDeck={() => null}
      focusedDeckId={null}
      initialParentDeckId=""
      onDeckCreationHandled={() => undefined}
      onFocusDeck={() => undefined}
      onOpenCardCreation={() => undefined}
      onOpenDecks={() => undefined}
      onOpenDeckContent={() => undefined}
      onOpenCardSettings={() => undefined}
      onOpenDeckSettings={() => undefined}
      onSetDeckCoreMode={() => undefined}
      onMoveDeck={() => null}
      onDeleteDeck={async () => false}
      collapsedDeckIds={[]}
      onSetDeckExpanded={() => undefined}
    />,
  );

  assert.match(markup, /Welt-Hauptstädte lernen/);
  assert.match(markup, /Stapeloptionen für Welt-Hauptstädte/);
  assert.match(markup, /data-deck-count="new"/);
  assert.match(markup, /data-deck-count="in-progress"/);
  assert.match(markup, /data-deck-count="due"/);
  assert.doesNotMatch(markup, /data-deck-count="total"/);
  assert.doesNotMatch(markup, /data-donut-|Gesamtfortschritt|deck-explorer|Stapel wechseln|>Ordner</);
  assert.match(markup, /aria-label="Als Kacheln anzeigen"/);
  assert.match(markup, /data-deck-drag-source="true"/);
  assert.match(markup, /data-core-tooltip="Stapeloptionen für Welt-Hauptstädte"/);
  assert.match(markup, /lucide-ellipsis/);
  assert.match(markup, /<h2[^>]*>Lernen<\/h2>/);
  assert.doesNotMatch(markup, /Bereich in Lernen|>Stapelübersicht<|>Kartenverwaltung<\/button>/);
  assert.match(markup, /lucide-settings2/);
  assert.match(markup, />Lerneinstellungen<\/span><\/button>/);
  assert.doesNotMatch(markup, /data-testid="learn-deck-list-header"|Aktive Stapel/);
  assert.ok(markup.indexOf('aria-label="Stapelansicht"') < markup.indexOf(">Lerneinstellungen<"));
  assert.match(markup, /data-testid="learn-deck-create-form"/);
  assert.ok(markup.indexOf('data-testid="deck-summary-header"') < markup.indexOf('data-testid="learn-deck-create-form"'));
  assert.match(markup, /<span class="sr-only">Stapelname<\/span>/);
  assert.match(markup, /placeholder="Neuer Stapel, z\. B\. Anatomie"/);
  assert.match(markup, /<button type="submit"[^>]*core-deck-create-submit[^>]*>[\s\S]*?<span>Anlegen<\/span>/);
  assert.match(markup, /aria-label="Stapelansicht"[^>]*core-icon-segmented-control/);
  assert.match(markup, /aria-pressed="false" aria-label="Als Kacheln anzeigen"/);
  assert.match(markup, /aria-pressed="true" aria-label="Als Liste anzeigen"/);
  assert.doesNotMatch(markup, />Kacheln<|>Liste</);
  assert.match(markup, /data-deck-view="list"/);
  assert.doesNotMatch(markup, /Karten verwalten|Neue Karten|Stapel anlegen|learn-deck-create-toggle|core-overlay/);
  assert.doesNotMatch(markup, /data-testid="deck-summary-header"[^>]*aria-hidden/);
  assert.match(markup, /data-deck-sortable="true"/);
  assert.match(markup, /aria-label="Stapel, aufsteigend sortiert; Richtung umkehren" data-deck-sort="name"/);
  for (const [label, field] of [["Neu", "newCards"], ["Offen", "inProgressCards"], ["Fällig", "dueCards"]]) assert.match(markup, new RegExp(`aria-label="Nach ${label} sortieren" data-deck-sort="${field}"`));
  assert.match(markup, />Stapel<[\s\S]*>Neu<[\s\S]*>Offen<[\s\S]*>Fällig</);
  assert.match(markup, /core-action-ghost/);
  assert.doesNotMatch(markup, /Lernen öffnen/);
  assert.doesNotMatch(markup, /Icon auswählen|Iconfarbe|CoRe aktiv/);
});

test("quick deck creation asks only for a name and optional parent deck", () => {
  const markup = renderToStaticMarkup(
    <LearnScreen
      decks={createWorldCapitalsSeed().decks}
      now="2026-08-06T10:00:00.000Z"
      initialParentDeckId={createWorldCapitalsSeed().decks[0].id}
      onStartDeck={() => undefined}
      onCreateDeck={() => null}
      focusedDeckId={null}
      onDeckCreationHandled={() => undefined}
      onFocusDeck={() => undefined}
      onOpenCardCreation={() => undefined}
      onOpenDecks={() => undefined}
      onOpenDeckContent={() => undefined}
      onOpenCardSettings={() => undefined}
      onOpenDeckSettings={() => undefined}
      onSetDeckCoreMode={() => undefined}
      onMoveDeck={() => null}
      onDeleteDeck={async () => false}
      collapsedDeckIds={[]}
      onSetDeckExpanded={() => undefined}
    />,
  );

  assert.match(markup, /Stapelname/);
  assert.match(markup, /role="combobox"[^>]*aria-label="Ebene"/);
  assert.match(markup, /data-deck-select-trigger="true"/);
  assert.match(markup, /data-deck-icon="true"/);
  assert.match(markup, />Welt-Hauptstädte</);
  assert.doesNotMatch(markup, /Iconfarbe|Icon auswählen/);
});

test("quick deck creation remains visible without existing decks", () => {
  const markup = renderToStaticMarkup(
    <LearnScreen
      decks={[]}
      now="2026-08-06T10:00:00.000Z"
      onStartDeck={() => undefined}
      onCreateDeck={() => null}
      focusedDeckId={null}
      initialParentDeckId=""
      onDeckCreationHandled={() => undefined}
      onFocusDeck={() => undefined}
      onOpenCardCreation={() => undefined}
      onOpenDecks={() => undefined}
      onOpenDeckContent={() => undefined}
      onOpenCardSettings={() => undefined}
      onOpenDeckSettings={() => undefined}
      onSetDeckCoreMode={() => undefined}
      onMoveDeck={() => null}
      onDeleteDeck={async () => false}
      collapsedDeckIds={[]}
      onSetDeckExpanded={() => undefined}
    />,
  );

  assert.doesNotMatch(markup, /Aktive Stapel/);
  assert.match(markup, /data-testid="learn-deck-create-form"/);
  assert.match(markup, /Keine Karten/);
  assert.doesNotMatch(markup, /data-testid="deck-summary-header"/);
});

test("learning keeps duplicate subdeck names distinguishable and handles unavailable links safely", () => {
  const decks = [
    createCoreDeck({ id: "root-a", name: "Bereich A", hierarchyPath: ["Bereich A"], source: "manual", cards: [] }),
    createCoreDeck({ id: "child-a", parentDeckId: "root-a", name: "Gemeinsam", hierarchyPath: ["Bereich A", "Gemeinsam"], source: "manual", cards: [] }),
    createCoreDeck({ id: "root-b", name: "Bereich B", hierarchyPath: ["Bereich B"], source: "manual", cards: [] }),
    createCoreDeck({ id: "child-b", parentDeckId: "root-b", name: "Gemeinsam", hierarchyPath: ["Bereich B", "Gemeinsam"], source: "manual", cards: [] }),
  ];
  const hierarchyMarkup = renderToStaticMarkup(
    <LearnScreen
      decks={decks}
      now="2026-08-06T10:00:00.000Z"
      onStartDeck={() => undefined}
      onCreateDeck={() => null}
      focusedDeckId={null}
      initialParentDeckId=""
      onDeckCreationHandled={() => undefined}
      onFocusDeck={() => undefined}
      onOpenCardCreation={() => undefined}
      onOpenDecks={() => undefined}
      onOpenDeckContent={() => undefined}
      onOpenCardSettings={() => undefined}
      onOpenDeckSettings={() => undefined}
      onSetDeckCoreMode={() => undefined}
      onMoveDeck={() => null}
      onDeleteDeck={async () => false}
      collapsedDeckIds={[]}
      onSetDeckExpanded={() => undefined}
    />,
  );
  const fallbackMarkup = renderToStaticMarkup(
    <LearnScreen
      decks={decks}
      now="2026-08-06T10:00:00.000Z"
      focusedDeckId="missing-deck"
      onStartDeck={() => undefined}
      onCreateDeck={() => null}
      initialParentDeckId=""
      onDeckCreationHandled={() => undefined}
      onFocusDeck={() => undefined}
      onOpenCardCreation={() => undefined}
      onOpenDecks={() => undefined}
      onOpenDeckContent={() => undefined}
      onOpenCardSettings={() => undefined}
      onOpenDeckSettings={() => undefined}
      onSetDeckCoreMode={() => undefined}
      onMoveDeck={() => null}
      onDeleteDeck={async () => false}
      collapsedDeckIds={[]}
      onSetDeckExpanded={() => undefined}
    />,
  );

  assert.match(hierarchyMarkup, /aria-label="Inhalte von Bereich A \/ Gemeinsam öffnen"/);
  assert.match(hierarchyMarkup, /aria-label="Inhalte von Bereich B \/ Gemeinsam öffnen"/);
  assert.match(fallbackMarkup, /Stapel nicht gefunden[\s\S]*Er wurde gelöscht oder gehört zu einem anderen Konto\./);
  assert.match(fallbackMarkup, /Zu Lernen/);
  assert.match(fallbackMarkup, /Zur Kartenverwaltung/);
  assert.match(fallbackMarkup, /data-testid="learn-deck-create-form"/);
  assert.doesNotMatch(fallbackMarkup, /Karten verwalten|Neue Karten|Stapel anlegen|data-testid="deck-summary-header"/);
});
