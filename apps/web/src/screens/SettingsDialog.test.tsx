import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SettingsSection } from "../appNavigation.ts";
import { SettingsDialog } from "./SettingsDialog.tsx";

function renderDialog(section: SettingsSection) {
  return renderToStaticMarkup(
    <SettingsDialog section={section} onSelectSection={() => undefined} onClose={() => undefined}>
      <p>Bereichsinhalt</p>
    </SettingsDialog>,
  );
}

test("the settings dialog is one labelled modal with its three area groups in the sidebar", () => {
  const html = renderDialog("lerntag");
  assert.match(html, /role="dialog" aria-modal="true" aria-labelledby="[^"]+" data-testid="settings-dialog"/);
  assert.match(html, /<h2[^>]*>Einstellungen<\/h2>/);
  assert.match(html, /aria-label="Einstellungen schließen"/);
  assert.match(html, /<nav aria-label="Bereiche der Einstellungen"/);
  for (const label of ["Allgemein", "Konto", "Darstellung", "Daten &amp; Synchronisierung", "Über uns", "Lernen", "Lerntag &amp; Planung", "Flaggen", "Fokuswerkzeuge", "Stapel"]) {
    assert.match(html, new RegExp(`>${label}<`));
  }
  assert.ok(html.indexOf(">Stapel</p>") < html.indexOf('data-settings-section="stapel"'), "die Stapelwahl steht in der Gruppe Stapel");
  assert.match(html, /<div class="grid gap-0.5 pl-6 invisible -mt-1 h-0 overflow-hidden" inert="">/, "die Standards für neue Stapel erreicht man über Stapel; verborgen halten sie nur ihre Breite frei");
  assert.equal(html.match(/aria-current="page"/g)?.length, 1);
  assert.match(html, /aria-current="page" data-settings-section="lerntag"/);
  assert.match(html, />Bereichsinhalt</);
});

test("an open default for new decks appears indented under Stapel, and the narrow back button leads to Stapel", () => {
  for (const section of ["tagesrunde", "scheduler"] as const) {
    const html = renderDialog(section);
    assert.match(html, /data-settings-section="stapel"[\s\S]*data-settings-nested="true"><p[^>]*>Standard für neue Stapel<\/p>[\s\S]*data-settings-section="tagesrunde"[\s\S]*data-settings-section="scheduler"/);
    assert.match(html, new RegExp(`aria-current="page" data-settings-section="${section}"`));
    assert.match(html, /aria-label="Zurück zu Stapel"/);
    assert.doesNotMatch(html, /Zurück zu den Bereichen/);
  }
});

test("the start area shows the area list on narrow screens and Konto beside it on wide ones", () => {
  const start = renderDialog("start");
  assert.match(start, /data-settings-view="areas"/);
  assert.doesNotMatch(start, /aria-current="page"|Zurück zu den Bereichen/);
  assert.match(start, /data-settings-section="konto"[^>]*class="[^"]*md:bg-core-subtle/);

  const area = renderDialog("konflikte");
  assert.match(area, /data-settings-view="area"/);
  assert.match(area, /aria-label="Zurück zu den Bereichen"/);
  assert.match(area, /aria-current="page" data-settings-section="daten"/);
});
