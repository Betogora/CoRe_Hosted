import type { Deck, DeckAppearance, DeckSettings, EasyDays, GlobalSchedulerPreferences, LearningProfileSource, Profile, SyncIntervalMinutes } from "./coreTypes.ts";
import { normalizeDeckAppearance } from "./coreModel.ts";
import { DEFAULT_VARIANT_THRESHOLD_DAYS, normalizeLearnAheadMinutes, normalizeLearningProfileSource, normalizeLeechThreshold, normalizeLearningSettings, type LearningSettingsInput } from "./deckSettings.ts";
import { normalizeEasyDays } from "./easyDays.ts";
import { normalizeDayStartHour } from "./learningDay.ts";
import { normalizeFlagNames } from "./uiPreferences.ts";

export interface GeneralSettingsDraft {
  displayName: string;
  syncIntervalMinutes: SyncIntervalMinutes;
}

export interface GlobalCardSettingsDraft {
  dayStartHour: number;
  learnAheadMinutes: number;
  leechThreshold: number;
  easyDays: EasyDays;
  learning: DeckLearningSettingsDraft;
  /** Own names of the flags 1–7 (`uiPreferences.flagNames`); empty stands for the color name. */
  flagNames: string[];
}

export type DeckLearningSettingsDraft = ReturnType<typeof normalizeLearningSettings> & {
  coreMode: DeckSettings["coreMode"];
  variantThresholdDays: number;
  maxActiveVariantsPerCard: number;
  learningProfileSource: LearningProfileSource | null;
};

export interface DeckSettingsDraft {
  name: string;
  appearance: DeckAppearance;
  learning: DeckLearningSettingsDraft;
  /** Beside `learning`, which global defaults and profiles share. */
  autoplaySounds: boolean;
}

export function createGeneralSettingsDraft(profile: Profile): GeneralSettingsDraft {
  return {
    displayName: String(profile.displayName ?? ""),
    syncIntervalMinutes: profile.uiPreferences.syncIntervalMinutes,
  };
}

export function createGlobalCardSettingsDraft(
  preferences: Pick<GlobalSchedulerPreferences, "dayStartHour" | "learnAheadMinutes" | "leechThreshold" | "easyDays" | "defaultLearningSettings">,
  flagNames: readonly string[],
): GlobalCardSettingsDraft {
  return {
    dayStartHour: normalizeDayStartHour(preferences.dayStartHour),
    learnAheadMinutes: normalizeLearnAheadMinutes(preferences.learnAheadMinutes),
    leechThreshold: normalizeLeechThreshold(preferences.leechThreshold),
    easyDays: normalizeEasyDays(preferences.easyDays),
    learning: createDeckLearningSettingsDraft({
      ...preferences.defaultLearningSettings,
      coreMode: "on",
    }),
    flagNames: normalizeFlagNames(flagNames),
  };
}

export function createDeckLearningSettingsDraft(
  settings: LearningSettingsInput & Partial<Pick<DeckLearningSettingsDraft, "coreMode" | "variantThresholdDays" | "maxActiveVariantsPerCard" | "learningProfileSource">>,
): DeckLearningSettingsDraft {
  return {
    ...normalizeLearningSettings(settings),
    coreMode: settings.coreMode === "off" ? "off" : "on",
    variantThresholdDays: Number.isFinite(Number(settings.variantThresholdDays)) ? Number(settings.variantThresholdDays) : DEFAULT_VARIANT_THRESHOLD_DAYS,
    maxActiveVariantsPerCard: Number.isFinite(Number(settings.maxActiveVariantsPerCard)) ? Number(settings.maxActiveVariantsPerCard) : 2,
    learningProfileSource: normalizeLearningProfileSource(settings.learningProfileSource),
  };
}

export function createDeckSettingsDraft(deck: Deck): DeckSettingsDraft {
  return {
    name: deck.name,
    appearance: normalizeDeckAppearance(deck.deckSettings.appearance),
    learning: createDeckLearningSettingsDraft(deck.deckSettings),
    autoplaySounds: deck.deckSettings.autoplaySounds === true,
  };
}

export function normalizeDeckSettingsDraft(draft: DeckSettingsDraft): DeckSettingsDraft {
  return {
    name: draft.name.trim().replace(/\s+/g, " "),
    appearance: normalizeDeckAppearance(draft.appearance),
    learning: createDeckLearningSettingsDraft(draft.learning),
    autoplaySounds: draft.autoplaySounds,
  };
}

function changedValue<T>(baseline: T, draft: T, target: T): T {
  if (settingsDraftsEqual(baseline, draft)) return target;
  if (!draft || typeof draft !== "object" || Array.isArray(draft) || !target) return draft;
  const baselineRecord = (baseline ?? {}) as Record<string, unknown>;
  const targetRecord = target as Record<string, unknown>;
  return Object.fromEntries(Object.entries(draft).map(([key, value]) => [
    key,
    changedValue(baselineRecord[key], value, targetRecord[key]),
  ])) as T;
}

const DEFAULT_APPEARANCE = normalizeDeckAppearance();
const DERIVED_ICON_KEYS = ["book-open", "folder", "graduation-cap", "pen-line"] as const;
const DERIVED_ICON_COLORS = ["#2c7da0", "#4f93c4", "#78a1b6", "#f5893a", "#ef7d00"] as const;

/** A deck still on the default book shows an icon and colour derived from its id; nothing of it is stored. */
export function shownDeckAppearance(appearance: DeckAppearance, deckId: string): DeckAppearance {
  if (!deckId || appearance.iconKey !== DEFAULT_APPEARANCE.iconKey || appearance.iconColor !== DEFAULT_APPEARANCE.iconColor) return appearance;
  let hash = 0x811c9dc5;
  for (let index = 0; index < deckId.length; index += 1) hash = Math.imul(hash ^ deckId.charCodeAt(index), 0x01000193);
  hash >>>= 0;
  return { iconKey: DERIVED_ICON_KEYS[hash % DERIVED_ICON_KEYS.length], iconColor: DERIVED_ICON_COLORS[(hash >>> 8) % DERIVED_ICON_COLORS.length] };
}

/**
 * Changes are compared with the look each deck shows, so a subdeck takes only the icon or colour that was changed and
 * keeps its own derived rest; a look left untouched stays unstored.
 */
export function applyDeckSettingsDraftChanges(
  baseline: DeckSettingsDraft,
  draft: DeckSettingsDraft,
  target: DeckSettingsDraft,
  deckIds: { source: string; target: string },
): DeckSettingsDraft {
  const appearanceChanged = !settingsDraftsEqual(normalizeDeckAppearance(draft.appearance), normalizeDeckAppearance(baseline.appearance));
  return normalizeDeckSettingsDraft({
    ...target,
    appearance: appearanceChanged
      ? changedValue(shownDeckAppearance(baseline.appearance, deckIds.source), draft.appearance, shownDeckAppearance(target.appearance, deckIds.target))
      : target.appearance,
    learning: changedValue(baseline.learning, draft.learning, target.learning),
    autoplaySounds: changedValue(baseline.autoplaySounds, draft.autoplaySounds, target.autoplaySounds),
  });
}

export function settingsDraftsEqual<T>(left: T, right: T): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Fields the learner left untouched follow a newly persisted value, so saving never writes back a stale one. */
export function rebaseSettingsDraft<T extends object>(draft: T, baseline: T, persisted: T): T {
  return changedValue(baseline, draft, persisted);
}
