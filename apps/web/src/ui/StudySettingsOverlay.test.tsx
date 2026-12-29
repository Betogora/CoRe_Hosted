import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { StudySettingsOverlay } from "./StudySettingsOverlay.tsx";

function renderOverlay(overrides: Partial<React.ComponentProps<typeof StudySettingsOverlay>> = {}) {
  return renderToStaticMarkup(
    <StudySettingsOverlay
      open
      canEditCard
      marked={false}
      suspended={false}
      flag={0}
      flagNames={[]}
      reviewOrder="reviews-first"
      autoplaySounds={false}
      pomodoroTimer={null}
      onOpenChange={() => undefined}
      onEditCard={() => undefined}
      onEditDeck={() => undefined}
      onMarkedChange={() => undefined}
      onSuspendedChange={() => undefined}
      onFlagChange={() => undefined}
      onReviewOrderChange={() => undefined}
      onAutoplaySoundsChange={() => undefined}
      onStartPomodoro={() => undefined}
      {...overrides}
    />,
  );
}

test("StudySettingsOverlay renders one responsive dialog with the canonical sections and edit links", () => {
  const markup = renderOverlay();

  assert.match(markup, /role="dialog"/);
  assert.match(markup, /core-study-settings-overlay/);
  assert.match(markup, />Karte</);
  assert.match(markup, />Sitzung</);
  assert.match(markup, /Karte bearbeiten/);
  assert.match(markup, /Stapel bearbeiten/);
  assert.match(markup, /Markieren/);
  assert.match(markup, /Aussetzen/);
  assert.match(markup, /data-card-study-state-controls="true"/);
  assert.match(markup, />Lerntimer</);
  assert.match(markup, /Kartenreihenfolge/);
  assert.match(markup, /Fällige Karten zuerst/);
  assert.match(markup, /role="switch" aria-label="Aussetzen"/);
  assert.doesNotMatch(markup, /Nicht aussetzen/);
  assert.doesNotMatch(markup, />Stapel</);
  assert.doesNotMatch(markup, /Neue Karten pro Tag|Max\. Wiederholungen/);
  assert.doesNotMatch(markup, /<section class="[^"]*(?<![\w-])border(?![\w-])/);
  assert.match(markup, /<section class="border-t border-core-border/);
  assert.doesNotMatch(markup, /Kartenverwaltung öffnen|Reset|Mischen|Nur normale Karten|Ansicht/);
});

test("StudySettingsOverlay keeps deck editing available when card actions are disabled", () => {
  const markup = renderOverlay({ canEditCard: false });
  const deckEditButton = markup.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Stapel bearbeiten(?:(?!<\/button>)[\s\S])*<\/button>/)?.[0];

  assert.match(markup, /aria-label="Karte bearbeiten"|>Karte bearbeiten</);
  assert.ok(deckEditButton);
  assert.doesNotMatch(deckEditButton.match(/^<button[^>]*>/)?.[0] ?? "", /\sdisabled=""/);
  assert.match(markup, /aria-label="Karte markieren"[^>]*disabled/);
  assert.match(markup, /<input type="checkbox" role="switch" aria-label="Aussetzen" disabled=""\/>/);
  assert.match(markup, />Lerntimer</);
  assert.match(markup, /aria-expanded="false"/);
});

test("StudySettingsOverlay renders selected mark and suspended states", () => {
  const markup = renderOverlay({ marked: true, suspended: true });

  assert.match(markup, /aria-pressed="true"/);
  assert.match(markup, /aria-label="Markierung entfernen"/);
  assert.match(markup, /<input type="checkbox" role="switch" aria-label="Aussetzen" checked=""\/>/);
});

test("StudySettingsOverlay shows the persisted mixed card order", () => {
  const markup = renderOverlay({ reviewOrder: "mixed" });

  assert.match(markup, /aria-label="Kartenreihenfolge"/);
  assert.match(markup, /Neue und fällige mischen/);
  assert.doesNotMatch(markup, /Noch nicht verfügbar/);
});

test("StudySettingsOverlay switches the deck's automatic sounds", () => {
  assert.match(renderOverlay(), /role="switch" aria-label="Töne automatisch abspielen"\/>/);
  assert.match(renderOverlay({ autoplaySounds: true }), /role="switch" aria-label="Töne automatisch abspielen" checked=""\/>/);
});

test("StudySettingsOverlay renders nothing while closed", () => {
  assert.equal(renderOverlay({ open: false }), "");
});

test("the session menu sets the card's flag with named flags", () => {
  const markup = renderOverlay({ flag: 4, flagNames: ["", "", "", "Nachschlagen", "", "", ""] });
  assert.match(markup, /aria-pressed="true" aria-label="Flagge Nachschlagen"/);
  assert.doesNotMatch(markup, /Namen bearbeiten/, "the session does not leave for the settings");
});
