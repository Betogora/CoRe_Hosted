import assert from "node:assert/strict";
import test from "node:test";
import { followPersistedDraft } from "./useSettingsDraft.ts";

const baseline = { name: "Biologie", appearance: { iconKey: "book" }, learning: { newCardsPerDay: 20, coreMode: "on", learningProfileSource: { id: "profile-a" } as { id: string } | null } };

test("a change from elsewhere reaches only the fields the open draft left untouched", () => {
  const draft = { ...baseline, name: "Biologie 2", learning: { ...baseline.learning, newCardsPerDay: 30 } };
  const persisted = { ...baseline, appearance: { iconKey: "leaf" }, learning: { newCardsPerDay: 20, coreMode: "off", learningProfileSource: null } };

  assert.deepEqual(followPersistedDraft({ identity: "deck-a", baseline, draft }, "deck-a", persisted), {
    identity: "deck-a",
    baseline: persisted,
    draft: { ...persisted, name: "Biologie 2", learning: { ...persisted.learning, newCardsPerDay: 30 } },
  });
});

test("another deck, or no deck, never inherits the draft of the previous one", () => {
  const state = { identity: "deck-a", baseline, draft: { ...baseline, name: "Biologie 2" } };
  const other = { ...baseline, name: "Chemie" };

  assert.deepEqual(followPersistedDraft(state, "deck-b", other), { identity: "deck-b", baseline: other, draft: other });
  assert.deepEqual(followPersistedDraft<typeof baseline | null>(state, null, null), { identity: null, baseline: null, draft: null });
});
