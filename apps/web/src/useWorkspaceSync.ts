import React from "react";
import type { AuthPhase } from "#data/accountSession.ts";
import { startAppSyncLifecycle } from "#data/appSyncLifecycle.ts";
import type { AccountSyncEngine } from "#data/syncEngine.ts";
import type { SyncConflict } from "#data/cloudConflicts.ts";
import type { Workspace } from "#data/workspace.ts";
import { useWorkspaceStore, useWorkspaceValue } from "./useWorkspaceStore.ts";

/** Runs the background sync of the opened account, warns before a tab with unsent changes closes and lists the conflicts. */
export function useWorkspaceSync({ authPhase, syncEngine, workspace }: { authPhase: AuthPhase; syncEngine: AccountSyncEngine | null; workspace: Workspace | null }) {
  const workspaceStore = useWorkspaceStore();
  const syncIntervalMinutes = useWorkspaceValue((snapshot) => snapshot.state?.profile.uiPreferences.syncIntervalMinutes ?? 5);

  React.useEffect(() => startAppSyncLifecycle({
    authPhase,
    syncEngine,
    syncIntervalMinutes,
    onStatus: (syncStatus) => workspaceStore.set({ syncStatus }),
    onSynced: () => { workspace?.sync.refresh({ preserveCardPages: true }); },
  }), [authPhase, syncIntervalMinutes, syncEngine, workspace, workspaceStore]);

  React.useEffect(() => {
    if (!syncEngine) return undefined;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (syncEngine.pendingCount() === 0) return;
      syncEngine.requestSync();
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [syncEngine]);

  /** A new function once the engine arrives, so an open conflict list loads again. */
  return React.useCallback(async (): Promise<SyncConflict[]> => syncEngine ? syncEngine.listConflicts() : [], [syncEngine]);
}
