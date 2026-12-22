import { DEFAULT_VARIANT_THRESHOLD_DAYS, normalizeLearningProfileSource, normalizeLearningSettings, type LearningSettingsInput } from "../deckSettings.ts";
import { sha1HexSync } from "../sha1.ts";
import type { CoreMode, DeckAppearance, DeckSettings, DeckSource, ReviewRating, VariantQualityStatus } from "../coreTypes.ts";

interface DeckSettingsInput extends LearningSettingsInput {
  appearance?: Partial<DeckAppearance>;
  newCardsTodayOverride?: { date?: unknown; limit?: unknown } | null;
  variantThresholdDays?: number;
  maxActiveVariantsPerCard?: number;
}
export const CORE_DECK_SOURCES = ["anki-apkg", "manual"] as const satisfies readonly DeckSource[];

const CORE_MODES = ["on", "off"] as const satisfies readonly CoreMode[];
export const DECK_ICON_KEYS = [
  "book-open",
  "folder",
  "graduation-cap",
  "notebook",
  "pencil",
  "pen-line",
  "braces",
  "terminal",
  "music",
  "gift",
  "scissors",
  "palette",
  "stethoscope",
  "asterisk",
  "flower",
  "briefcase",
  "chart-column",
  "circle",
  "dumbbell",
  "scale",
  "microscope",
  "plane",
  "globe",
  "wrench",
  "flask",
  "brain",
  "heart",
  "shopping-bag",
  "badge-dollar",
  "school",
];
const DEFAULT_DECK_APPEARANCE = {
  iconKey: "book-open",
  iconColor: "#6f7e9e",
};
export const VARIANT_STATUSES = ["draft", "active", "rejected", "flagged", "disabled"] as const satisfies readonly VariantQualityStatus[];
export const REVIEW_RATINGS = ["again", "hard", "good", "easy"] as const satisfies readonly ReviewRating[];

const formatUuid = (hex: string) => `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
const hexOf = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** A random UUIDv7: its leading milliseconds keep new rows at the end of the indexes they enter. */
export function makeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const now = Date.now();
  for (let index = 0; index < 6; index += 1) bytes[index] = Math.floor(now / 2 ** (8 * (5 - index))) % 256;
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return formatUuid(hexOf(bytes));
}

// The migration `20261213120000_ids_als_uuid.sql` derives the same IDs from the same namespace.
const STABLE_ID_NAMESPACE = new Uint8Array("21dc9fa61b4d4c9598f39523556e3343".match(/../g)!.map((pair) => parseInt(pair, 16)));

/** The UUIDv5 of `name`: the same name always gives the same ID, such as one per Anki review log entry. */
export function stableId(name: string): string {
  const encoded = new TextEncoder().encode(name);
  const input = new Uint8Array(16 + encoded.length);
  input.set(STABLE_ID_NAMESPACE);
  input.set(encoded, 16);
  const hash = sha1HexSync(input);
  const variant = ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16);
  return formatUuid(`${hash.slice(0, 12)}5${hash.slice(13, 16)}${variant}${hash.slice(18, 32)}`);
}

export function stableContentHash(value: unknown, prefix = "hash"): string {
  const input = JSON.stringify(value ?? "");
  let hash = 2166136261;

  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return `${prefix}_${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

const deckIconColorPattern = /^#[0-9a-f]{6}$/i;

export function normalizeDeckAppearance(appearance: Partial<DeckAppearance> = {}): DeckAppearance {
  const requestedIconKey = appearance.iconKey;
  const iconKey = typeof requestedIconKey === "string" && DECK_ICON_KEYS.includes(requestedIconKey as typeof DECK_ICON_KEYS[number])
    ? requestedIconKey
    : DEFAULT_DECK_APPEARANCE.iconKey;
  const iconColor = String(appearance?.iconColor ?? "").trim();

  return {
    iconKey,
    iconColor: deckIconColorPattern.test(iconColor) ? iconColor.toLowerCase() : DEFAULT_DECK_APPEARANCE.iconColor,
  };
}

export function createDefaultDeckSettings(settings: DeckSettingsInput = {}): DeckSettings {
  const coreMode = typeof settings.coreMode === "string" && CORE_MODES.includes(settings.coreMode as CoreMode)
    ? settings.coreMode as CoreMode
    : "on";
  const learningSettings = normalizeLearningSettings(settings);
  const override = settings.newCardsTodayOverride;
  const newCardsTodayOverride =
    override && typeof override === "object" && String(override.date ?? "").trim()
      ? {
          date: String(override.date).slice(0, 10),
          limit: Math.max(0, Math.round(Number(override.limit ?? learningSettings.newCardsPerDay) || 0)),
        }
      : null;

  return {
    ...learningSettings,
    coreMode,
    appearance: normalizeDeckAppearance(settings.appearance),
    learningProfileSource: normalizeLearningProfileSource(settings.learningProfileSource)
      ?? (learningSettings.schedulerProfile.presetId === "custom"
        ? null
        : { id: `builtin:${learningSettings.schedulerProfile.presetId}`, contentVersion: 1 }),
    newCardsTodayOverride,
    variantThresholdDays: typeof settings.variantThresholdDays === "number" && Number.isFinite(settings.variantThresholdDays) ? settings.variantThresholdDays : DEFAULT_VARIANT_THRESHOLD_DAYS,
    maxActiveVariantsPerCard: typeof settings.maxActiveVariantsPerCard === "number" && Number.isFinite(settings.maxActiveVariantsPerCard) ? settings.maxActiveVariantsPerCard : 2,
  };
}
