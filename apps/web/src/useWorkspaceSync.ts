import React from "react";
import { createSyncErrorStatus, type AuthPhase } from "#data/accountSession.ts";
import { startAppSyncLifecycle } from "#data/appSyncLifecycle.ts";
import { formatCloudAuthError } from "#data/cloudAuth.ts";
import type { SyncStatus } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import type { WorkspaceRepository } from "#data/workspaceRepository.ts";
import type { AccountSyncEngine } from "#data/syncEngine.ts";
import type { SyncConflict, SyncConflictDecision } from "#data/cloudConflicts.ts";
import { useWorkspaceStore, useWorkspaceValue } from "./useWorkspaceStore.ts";
import type { WorkspaceHydrationService } from "#data/workspaceHydrationService.ts";

interface StateRefreshOptions { preserveCardPages?: boolean }

interface WorkspaceSyncContext {
  authPhase: AuthPhase;
  repository: WorkspaceRepository | null;
  syncEngine: AccountSyncEngine | null;
  hydration: WorkspaceHydrationService | null;
  /** Card page requests started before a write would show the older state. */
  abortCardPageRequests: () => void;
}

export function useWorkspaceSync({ authPhase, repository, syncEngine, hydration, abortCardPageRequests }: WorkspaceSyncContext) {
  const workspaceStore = useWorkspaceStore();
  const syncIntervalMinutes = useWorkspaceValue((snapshot) => snapshot.state?.profile.uiPreferences.syncIntervalMinutes ?? 5);

  function setSyncStatus(status: SyncStatus) {
    workspaceStore.set({ syncStatus: status });
  }

  function setAppState(nextState: WorkspaceState | null, { preserveCardPages = false }: StateRefreshOptions = {}) {
    // Every local write and every sync ends here, so a prefetched card never shows an older version than the replica.
    hydration?.forgetPreparedGraphs();
    if (!preserveCardPages) abortCardPageRequests();
    workspaceStore.set({
      state: nextState,
      ...(repository ? { syncConflictCardIds: repository.getSyncConflictCardIds() } : {}),
      ...(preserveCardPages ? {} : { cardPages: {} }),
    });
  }

  function refresh(options?: StateRefreshOptions) {
    if (!repository) return null;
    const nextState = repository.getShellState();
    setAppState(nextState, options);
    return nextState;
  }

  async function syncNow() {
    if (!syncEngine) return;
    try {
      const result = await syncEngine.syncNow();
      if (repository) setAppState(repository.getShellState());
      return result;
    } catch (error) {
      setSyncStatus(createSyncErrorStatus(formatCloudAuthError(error, "Synchronisierung fehlgeschlagen.")));
      throw error;
    }
  }

  const listSyncConflicts = React.useCallback(async (options: { refreshRemote?: boolean } = {}): Promise<SyncConflict[]> => {
    return syncEngine ? syncEngine.listConflicts(options) : [];
  }, [syncEngine]);

  async function resolveSyncConflicts(conflictIds: string[], decision: SyncConflictDecision) {
    if (!syncEngine || !repository) throw new Error("Synchronisierung ist noch nicht bereit.");
    try {
      const result = await syncEngine.resolveConflicts(conflictIds, decision);
      setAppState(repository.getShellState());
      return result;
    } catch (error) {
      setAppState(repository.getShellState());
      setSyncStatus(createSyncErrorStatus(formatCloudAuthError(error, "Konfliktentscheidung konnte nicht gespeichert werden.")));
      throw error;
    }
  }

  React.useEffect(() => {
    return startAppSyncLifecycle({
      authPhase,
      syncEngine,
      syncIntervalMinutes,
      onStatus: setSyncStatus,
      onSynced(result) {
        if (!repository) return;
        // While the catalog is incomplete the cloud serves the card lists; they lack local changes until those are
        // uploaded, so a sync that sent changes loads them again.
        const listsFromCloud = repository.getReplicaStatus().catalogCompleteness !== "complete";
        setAppState(repository.getShellState(), { preserveCardPages: !(listsFromCloud && (result?.mutations ?? 0) > 0) });
      },
    });
  }, [authPhase, syncIntervalMinutes, syncEngine, repository]);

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

  return { setSyncStatus, setAppState, refresh, syncNow, listSyncConflicts, resolveSyncConflicts };
}
