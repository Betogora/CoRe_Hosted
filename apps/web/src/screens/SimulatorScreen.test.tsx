import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { SimulatorScreen } from "./SimulatorScreen.tsx";

test("simulator exposes bounded calendar controls", () => {
  const markup = renderToStaticMarkup(
    <SimulatorScreen
      systemNow="2026-08-06T10:00:00.000Z"
      offsetMinutes={3 * 24 * 60}
      onOffsetChange={() => undefined}
    />,
  );

  assert.match(markup, /Simulator/);
  assert.match(markup, /In 3 Tagen/);
  assert.match(markup, /Heute/);
  assert.match(markup, /\+1 Min\./);
  assert.match(markup, /\+10 Min\./);
  assert.match(markup, /\+15 Min\./);
  assert.match(markup, /\+30 Min\./);
  assert.match(markup, /\+1 Std\./);
  assert.match(markup, /\+4 Std\./);
  assert.match(markup, /Morgen/);
  assert.match(markup, /\+3 Tage/);
  assert.match(markup, /\+30 Tage/);
  assert.match(markup, /aria-label="Simuliertes Datum"/);
  assert.match(markup, /data-core-date-picker="trigger"/);
  assert.match(markup, /aria-label="Tag"[^>]*>09<[\s\S]*?aria-label="Monat"[^>]*>08<[\s\S]*?aria-label="Jahr"[^>]*>2026</);
  assert.doesNotMatch(markup, /type="date"/);
  assert.match(markup, /\d{2}:\d{2} Uhr/);
  assert.match(markup, /zählen deine Bewertungen wirklich/);
  assert.match(markup, /„Heute“ stellt nur die Uhr zurück, nicht deine Bewertungen\./);
});
