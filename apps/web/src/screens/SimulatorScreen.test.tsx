import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MAX_SIMULATION_OFFSET_MINUTES, SIMULATION_MINUTES_PER_DAY } from "#core/simulationClock.ts";
import { SimulatorScreen } from "./SimulatorScreen.tsx";

const render = (offsetMinutes: number) => renderToStaticMarkup(
  <SimulatorScreen systemNow="2026-08-06T10:00:00.000Z" offsetMinutes={offsetMinutes} onOffsetChange={() => undefined} />,
);

test("simulator exposes bounded calendar controls", () => {
  const markup = render(3 * SIMULATION_MINUTES_PER_DAY);

  assert.match(markup, /core-heading-2[^>]*>In 3 Tagen</);
  assert.deepEqual(
    [...markup.matchAll(/<button[^>]*aria-pressed="(true|false)"[^>]*>([^<]+)</g)].map(([, pressed, label]) => pressed === "true" ? `[${label}]` : label),
    ["Jetzt", "Morgen", "[In 3 Tagen]", "In 7 Tagen", "In 14 Tagen", "In 30 Tagen", "In 1 Min.", "In 10 Min.", "In 15 Min.", "In 30 Min.", "In 1 Std.", "In 2 Std.", "In 4 Std."],
  );
  assert.match(markup, /aria-label="Simuliertes Datum"/);
  assert.match(markup, /data-core-date-picker="trigger"/);
  assert.match(markup, /aria-label="Tag"[^>]*>09<[\s\S]*?aria-label="Monat"[^>]*>08<[\s\S]*?aria-label="Jahr"[^>]*>2026</);
  assert.doesNotMatch(markup, /type="date"/);
  assert.match(markup, /\d{2}:\d{2} Uhr/);
  assert.match(markup, /zählen deine Bewertungen wirklich/);
  assert.match(markup, /„Jetzt“ stellt nur die Uhr zurück, nicht deine Bewertungen\./);
});

test("day arrows are only active when a whole day fits", () => {
  const disabled = (offsetMinutes: number) => ["zurück", "weiter"].map((direction) => {
    const button = render(offsetMinutes).match(new RegExp(`<button[^>]*aria-label="Einen simulierten Tag ${direction}"[^>]*>`))?.[0];
    assert.ok(button);
    return / disabled=""/.test(button);
  });

  assert.deepEqual(disabled(60), [true, false]);
  assert.deepEqual(disabled(SIMULATION_MINUTES_PER_DAY + 60), [false, false]);
  assert.deepEqual(disabled(MAX_SIMULATION_OFFSET_MINUTES - 60), [false, true]);
});
