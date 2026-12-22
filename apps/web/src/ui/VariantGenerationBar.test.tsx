import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createCoreDeck } from "#core/coreModel.ts";
import { VariantGenerationBar } from "./VariantGenerationBar.tsx";

const deck = createCoreDeck({ id: "deck-bio", name: "Biochemie" });
const actions = { onStop: () => undefined, onClose: () => undefined, onRetry: () => undefined, onReviewRefused: () => undefined };

test("running bar shows processed and ready counts, stopping and a determinate progress bar", () => {
  const html = renderToStaticMarkup(<VariantGenerationBar deck={deck} done={8} created={6} total={12} {...actions} />);
  assert.match(html, />8 von 12 bearbeitet</);
  assert.match(html, />6 Varianten bereit</);
  assert.match(html, />Stoppen</);
  assert.match(html, /role="progressbar"[^>]*aria-valuemax="12"[^>]*aria-valuenow="8"/);
  assert.match(html, /aria-label="Varianten für Biochemie"/);
});

test("an outcome replaces the progress and offers only the steps that are left", () => {
  const html = renderToStaticMarkup(<VariantGenerationBar deck={deck} done={12} created={8} total={12} outcome={{ title: "8 Varianten erstellt", detail: "3 bleiben beim Original, 1 fehlgeschlagen", retryCount: 1, refusedCount: 3 }} {...actions} />);
  assert.match(html, />8 Varianten erstellt</);
  assert.match(html, />1 erneut versuchen</);
  assert.match(html, />3 prüfen</);
  assert.match(html, /aria-label="Schließen"/);
  assert.doesNotMatch(html, /Stoppen|role="progressbar"/);
  const failed = renderToStaticMarkup(<VariantGenerationBar deck={deck} done={0} created={0} total={null} outcome={{ title: "Keine Verbindung", detail: "", retryCount: 0, refusedCount: 0 }} {...actions} />);
  assert.doesNotMatch(failed, /erneut versuchen|prüfen/);
});
