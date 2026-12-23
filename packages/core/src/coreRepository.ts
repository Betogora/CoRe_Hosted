import type { WorkspaceState } from "./coreWorkspace.ts";
import { withGlobalSchedulerPreferences } from "./deckSettings.ts";
import { DEFAULT_UI_PREFERENCES } from "./uiPreferences.ts";

function createDefaultProfile() {
  return {
    userId: "local-user",
    email: "",
    displayName: "",
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Berlin",
    onboardingComplete: false,
    schedulerPreferences: { ...withGlobalSchedulerPreferences({}).schedulerPreferences },
    uiPreferences: DEFAULT_UI_PREFERENCES,
  };
}

function createDefaultState(): WorkspaceState {
  return {
    version: 6,
    profile: createDefaultProfile(),
    decks: [],
    notes: [],
    updatedAt: new Date().toISOString(),
  };
}

export function createCoreRepository(): { getState(): WorkspaceState } {
  return { getState: () => createDefaultState() };
}
