import React from "react";
import type { CardCommands, CardEditorServices } from "#data/cardCommands.ts";
import type { CoreMode } from "#core/coreTypes.ts";
import type { DeckCommands } from "#data/deckCommands.ts";
import type { ImportCommands } from "#data/importCommands.ts";
import type { AccountMediaStore } from "./mediaStore.ts";
import type { StudyPreparationCommands } from "#data/studyPreparation.ts";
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
import type { WorkspaceHydrationService } from "#data/workspaceHydrationService.ts";

export interface AppServices {
  navigation: ReturnType<typeof useNavigationGuard>;
  settings: ReturnType<typeof useSettingsOverlay>;
  clock: ReturnType<typeof useLearningClock>;
  pomodoro: ReturnType<typeof usePomodoroTimer>;
  sync: ReturnType<typeof useWorkspaceSync>;
  study: ReturnType<typeof useStudySession>;
  studyStart: ReturnType<typeof useStudyStart>;
  studyPreparation: StudyPreparationCommands;
  cardCommands: CardCommands;
  cardEditorServices: CardEditorServices;
  deckCommands: DeckCommands;
  importCommands: ImportCommands;
  importSession: ReturnType<typeof useImportSession>;
  variantBatch: ReturnType<typeof useCardVariantBatch>;
  requestDeckCoreMode: (deckId: string, coreMode: CoreMode) => unknown;
  signOut: () => Promise<void>;
  hydration: WorkspaceHydrationService | null;
  mediaStore: AccountMediaStore | null;
  learningContent: NonNullable<ReturnType<typeof useLearningContent>>;
}

export const AppServicesContext = React.createContext<AppServices | null>(null);

export function useAppServices(): AppServices {
  const services = React.useContext(AppServicesContext);
  if (!services) throw new Error("Die App-Dienste fehlen; Bildschirm-Verdrahtungen laufen nur innerhalb von App.");
  return services;
}
