import assert from "node:assert/strict";
import test from "node:test";
import { createBasicNote, createCoreDeck, createDefaultDeckSettings } from "./coreModel.ts";
import { createCoreRepository } from "./coreRepository.ts";
import { getGlobalSchedulerPreferences } from "./deckSettings.ts";
import type { Deck } from "./coreTypes.ts";
import { applyDeckSettingsDraftChanges, createDeckSettingsDraft, shownDeckAppearance, createGeneralSettingsDraft, createGlobalCardSettingsDraft, normalizeDeckSettingsDraft, rebaseSettingsDraft, settingsDraftsEqual } from "./settingsDraft.ts";

function biologyDeck(): Deck {
  const deck = createCoreDeck({ name: "Biologie" });
  return { ...deck, cards: createBasicNote(deck.id, "Frage", "Antwort").cards };
}

test("general and global card drafts keep their settings domains separate", () => {
  const profile = createCoreRepository().getState().profile;
  const preferences = getGlobalSchedulerPreferences(profile);
  const generalDraft = createGeneralSettingsDraft(profile);
  const cardDraft = createGlobalCardSettingsDraft({
    ...preferences,
    dayStartHour: 29,
    learnAheadMinutes: 999,
    leechThreshold: 140,
    easyDays: { ...preferences.easyDays, monday: "minimum" },
  }, ["  Wichtig  ", "x".repeat(60)]);

  assert.deepEqual(cardDraft.flagNames, ["Wichtig", "x".repeat(40), "", "", "", "", ""]);
  assert.equal(generalDraft.displayName, profile.displayName);
  assert.equal(generalDraft.syncIntervalMinutes, profile.uiPreferences.syncIntervalMinutes);
  assert.equal(cardDraft.dayStartHour, 23);
  assert.equal(cardDraft.learnAheadMinutes, 720);
  assert.equal(cardDraft.leechThreshold, 99, "the account-wide leech threshold is clamped like Anki's");
  assert.equal(cardDraft.easyDays.monday, "minimum");
  assert.equal(cardDraft.learning.newCardsPerDay, 20);
  assert.deepEqual(cardDraft.learning.learningProfileSource, { id: "builtin:standard", contentVersion: 1 });
});

test("deck draft compares and normalizes identity, appearance, learning, scheduler, and CoRe values", () => {
  const deck = biologyDeck();
  const baseline = createDeckSettingsDraft(deck);
  const changed = {
    ...baseline,
    name: "  Neue   Biologie  ",
    appearance: { iconKey: "invalid", iconColor: "rot" },
    learning: {
      ...baseline.learning,
      newCardsPerDay: 42,
      schedulerProfile: { ...baseline.learning.schedulerProfile, presetId: "custom" as const, desiredRetention: 0.95 },
      coreMode: "off" as const,
    },
  };

  assert.equal(settingsDraftsEqual(baseline, changed), false);
  const normalized = normalizeDeckSettingsDraft(changed);
  assert.equal(normalized.name, "Neue Biologie");
  assert.equal(normalized.learning.newCardsPerDay, 42);
  assert.equal(normalized.learning.schedulerProfile.desiredRetention, 0.95);
  assert.equal(normalized.learning.coreMode, "off");
  assert.notEqual(normalized.appearance.iconKey, "invalid");
  assert.match(normalized.appearance.iconColor, /^#[0-9a-f]{6}$/);
  assert.equal(settingsDraftsEqual(baseline, baseline), true);
});

test("deck-tree save applies only changed settings and keeps descendant identity and individual values", () => {
  const parent = biologyDeck();
  const child = createCoreDeck({
    name: "Zellen",
    source: "manual",
    cards: [],
    deckSettings: createDefaultDeckSettings({
      appearance: { iconKey: "flask", iconColor: "#123456" },
      newCardsPerDay: 7,
      maximumReviewsPerDay: 80,
      schedulerProfile: { desiredRetention: 0.82 },
    }),
  });
  const baseline = createDeckSettingsDraft(parent);
  const changed = normalizeDeckSettingsDraft({
    ...baseline,
    name: "Neue Biologie",
    appearance: { ...shownDeckAppearance(baseline.appearance, parent.id), iconColor: "#abcdef" },
    learning: {
      ...baseline.learning,
      newCardsPerDay: 42,
      schedulerProfile: { ...baseline.learning.schedulerProfile, presetId: "custom", desiredRetention: 0.94 },
    },
  });

  const propagated = applyDeckSettingsDraftChanges(baseline, changed, createDeckSettingsDraft(child), { source: parent.id, target: child.id });

  assert.equal(propagated.name, "Zellen");
  assert.equal(propagated.appearance.iconKey, "flask");
  assert.equal(propagated.appearance.iconColor, "#abcdef");
  assert.equal(propagated.learning.newCardsPerDay, 42);
  assert.equal(propagated.learning.maximumReviewsPerDay, 80);
  assert.equal(propagated.learning.schedulerProfile.desiredRetention, 0.94);
});

test("a colour change on a derived look spreads only the colour, and an untouched default spreads nothing", () => {
  const parentDeck = biologyDeck();
  const parent = createDeckSettingsDraft(parentDeck);
  const ownDeck = createCoreDeck({ name: "Zellen", deckSettings: createDefaultDeckSettings({ appearance: { iconKey: "flask", iconColor: "#123456" } }) });
  const defaultDeck = createCoreDeck({ name: "Organe" });
  const own = createDeckSettingsDraft(ownDeck);
  const standard = createDeckSettingsDraft(defaultDeck);
  const ids = (target: { id: string }) => ({ source: parentDeck.id, target: target.id });

  const recoloured = normalizeDeckSettingsDraft({ ...parent, appearance: { ...shownDeckAppearance(parent.appearance, parentDeck.id), iconColor: "#abcdef" } });
  assert.deepEqual(applyDeckSettingsDraftChanges(parent, recoloured, own, ids(ownDeck)).appearance, { iconKey: "flask", iconColor: "#abcdef" });
  assert.deepEqual(applyDeckSettingsDraftChanges(parent, recoloured, standard, ids(defaultDeck)).appearance, { iconKey: shownDeckAppearance(standard.appearance, defaultDeck.id).iconKey, iconColor: "#abcdef" });

  const renamed = normalizeDeckSettingsDraft({ ...parent, name: "Neu" });
  assert.deepEqual(applyDeckSettingsDraftChanges(parent, renamed, own, ids(ownDeck)).appearance, own.appearance);
  assert.deepEqual(applyDeckSettingsDraftChanges(parent, renamed, standard, ids(defaultDeck)).appearance, standard.appearance);
});

test("ein offener Entwurf übernimmt neu gespeicherte Werte nur für unberührte Felder", () => {
  const baseline = { dayStartHour: 0, leechThreshold: 8 };
  const draft = { dayStartHour: 0, leechThreshold: 5 };
  assert.deepEqual(rebaseSettingsDraft(draft, baseline, { dayStartHour: 4, leechThreshold: 8 }), { dayStartHour: 4, leechThreshold: 5 });
});
