import { AI_PLANS, type AiPlan } from "#core/aiQuota.ts";

/** What the welcome page offers first: the ready-made deck, Anki, another app, a PDF or just looking around. */
const ONBOARDING_STARTS = ["neu", "anki", "app", "skript", "umsehen"] as const;
export type OnboardingStart = typeof ONBOARDING_STARTS[number];

/** Choices from before the account existed; they wait in this browser for its first sign-in. */
export interface OnboardingHandover {
  email: string;
  name: string;
  plan: AiPlan;
  start: OnboardingStart;
}

type StorageAccess = () => Pick<Storage, "getItem" | "setItem" | "removeItem">;

const SEEN_KEY = "core.onboarding.seen";
const HANDOVER_KEY = "core.onboarding.handover";
const HOUR = 3_600_000;
/** A confirmation older than this no longer continues the onboarding. */
const MAX_AGE = 7 * 24 * HOUR;
const comparable = (email: string) => email.trim().toLowerCase();

/** Unreadable storage counts as seen: the visitor then gets the plain login instead of the onboarding on every visit. */
export function onboardingSeen(storage: StorageAccess): boolean {
  try {
    return storage().getItem(SEEN_KEY) === "1";
  } catch {
    return true;
  }
}

export function markOnboardingSeen(storage: StorageAccess) {
  try {
    storage().setItem(SEEN_KEY, "1");
  } catch { /* Only the hint is lost. */ }
}

export function storeOnboardingHandover(storage: StorageAccess, handover: OnboardingHandover, now = Date.now()) {
  try {
    storage().setItem(HANDOVER_KEY, JSON.stringify({ ...handover, email: comparable(handover.email), at: now }));
  } catch { /* The account then starts on Free, like any other. */ }
}

/**
 * Null for every account other than the one just created. The server answers a sign-up with a known address like a new
 * one, so only the account's age tells whether these choices are about to change an account already in use.
 */
export function readOnboardingHandover(storage: StorageAccess, account: { email?: string | null; created_at?: string } | null, now = Date.now()): OnboardingHandover | null {
  try {
    const stored: Partial<Record<keyof OnboardingHandover | "at", unknown>> | null = JSON.parse(storage().getItem(HANDOVER_KEY) ?? "null");
    const plan = AI_PLANS.find((candidate) => candidate === stored?.plan), start = ONBOARDING_STARTS.find((candidate) => candidate === stored?.start);
    const at = Number(stored?.at), email = comparable(account?.email ?? "");
    if (!email || !plan || !start || stored?.email !== email) return null;
    if (!(now - at < MAX_AGE) || !(Math.abs(Date.parse(account?.created_at ?? "") - at) < HOUR)) return null;
    return { email, name: typeof stored.name === "string" ? stored.name : "", plan, start };
  } catch {
    return null;
  }
}

export function clearOnboardingHandover(storage: StorageAccess) {
  try {
    storage().removeItem(HANDOVER_KEY);
  } catch { /* Nothing was stored either. */ }
}
