import React from "react";
import type { CardEditorServices } from "#data/cardCommands.ts";
import type { Workspace } from "#data/workspace.ts";
import type { AccountMediaStore } from "./mediaStore.ts";
import type { useAccountData } from "./useAccountData.ts";
import type { useCardVariantBatch } from "./useCardVariantBatch.ts";
import type { useImportSession } from "./useImportSession.ts";
import type { useLearningContent } from "./useLearningContent.ts";
import type { useLearningClock } from "./useLearningClock.ts";
import type { useNavigationGuard } from "./useNavigationGuard.ts";
import type { usePomodoroTimer } from "./usePomodoroTimer.ts";
import type { useSettingsOverlay } from "./useSettingsOverlay.ts";
import type { useStudySession } from "./useStudySession.ts";
import type { useStudyStart } from "./useStudyStart.ts";
import type { useWorkspaceSync } from "./useWorkspaceSync.ts";

export interface AppServices extends Workspace {
  listSyncConflicts: ReturnType<typeof useWorkspaceSync>;
  navigation: ReturnType<typeof useNavigationGuard>;
  settings: ReturnType<typeof useSettingsOverlay>;
  clock: ReturnType<typeof useLearningClock>;
  pomodoro: ReturnType<typeof usePomodoroTimer>;
  study: ReturnType<typeof useStudySession>;
  studyStart: ReturnType<typeof useStudyStart>;
  cardEditorServices: CardEditorServices;
  importSession: ReturnType<typeof useImportSession>;
  variantBatch: ReturnType<typeof useCardVariantBatch>;
  accountData: ReturnType<typeof useAccountData>;
  signOut: () => Promise<void>;
  mediaStore: AccountMediaStore | null;
  learningContent: NonNullable<ReturnType<typeof useLearningContent>>;
}

export const AppServicesContext = React.createContext<AppServices | null>(null);

export function useAppServices(): AppServices {
  const services = React.useContext(AppServicesContext);
  if (!services) throw new Error("Die App-Dienste fehlen; Bildschirm-Verdrahtungen laufen nur innerhalb von App.");
  return services;
}
