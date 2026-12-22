import assert from "node:assert/strict";
import test from "node:test";
import { createCoreDeck } from "./coreModel.ts";
import { getGlobalSchedulerPreferences, markLearningSettingsCustom, withGlobalSchedulerPreferences } from "./deckSettings.ts";
import { applyGlobalLearningDefaultsToDeck, createGlobalDefaultDeckSettings } from "./globalLearningDefaults.ts";

function customPreferences() {
  return withGlobalSchedulerPreferences({}, {
    defaultLearningSettings: {
      ...markLearningSettingsCustom({ newCardsPerDay: 48, maximumReviewsPerDay: 360 }),
      learningProfileSource: null,
      variantThresholdDays: 60,
      maxActiveVariantsPerCard: 3,
    },
  }).schedulerPreferences;
}

test("new deck settings use the complete global learning default", () => {
  const settings = createGlobalDefaultDeckSettings(customPreferences());

  assert.equal(settings.newCardsPerDay, 48);
  assert.equal(settings.maximumReviewsPerDay, 360);
  assert.equal(settings.variantThresholdDays, 60);
  assert.equal(settings.maxActiveVariantsPerCard, 3);
  assert.equal(settings.coreMode, "on");
});

test("applying global defaults preserves deck identity, appearance, cards, history and core mode", () => {
  const deck = createCoreDeck({
    id: "deck-1",
    name: "Biologie",
    source: "manual",
    cards: [],
    reviewEvents: [{ id: "review-1" } as any],
    deckSettings: {
      ...createGlobalDefaultDeckSettings(getGlobalSchedulerPreferences({})),
      coreMode: "off",
      appearance: { iconKey: "brain", iconColor: "#123456" },
      newCardsTodayOverride: { date: "2026-08-28", limit: 5 },
    },
  });
  const applied = applyGlobalLearningDefaultsToDeck(deck, customPreferences(), "2026-08-28T12:00:00.000Z");

  assert.equal(applied.id, deck.id);
  assert.equal(applied.name, deck.name);
  assert.strictEqual(applied.cards, deck.cards);
  assert.strictEqual(applied.reviewEvents, deck.reviewEvents);
  assert.deepEqual(applied.deckSettings.appearance, deck.deckSettings.appearance);
  assert.equal(applied.deckSettings.coreMode, "off");
  assert.equal(applied.deckSettings.newCardsPerDay, 48);
  assert.equal(applied.deckSettings.newCardsTodayOverride, null);
});

test("ein neues Konto beginnt mit 7 Tagen Haltbarkeit für Varianten, gespeicherte 21 Tage bleiben", () => {
  assert.equal(createGlobalDefaultDeckSettings(getGlobalSchedulerPreferences({})).variantThresholdDays, 7);
  const stored = getGlobalSchedulerPreferences({ schedulerPreferences: { defaultLearningSettings: { variantThresholdDays: 21 } } });
  assert.equal(createGlobalDefaultDeckSettings(stored).variantThresholdDays, 21);
});
