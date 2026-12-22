import type { AuthPhase } from "./accountSession.ts";
import type { SyncStatus } from "#core/coreTypes.ts";
import type { SyncIntervalMinutes } from "#core/coreTypes.ts";
import type { AccountSyncEngine } from "./syncEngine.ts";

export function startAppSyncLifecycle({
  authPhase,
  syncEngine,
  onStatus,
  syncIntervalMinutes,
  onSynced,
}: {
  authPhase: AuthPhase;
  syncEngine: AccountSyncEngine | null;
  onStatus: (status: SyncStatus) => void;
  syncIntervalMinutes: SyncIntervalMinutes;
  /** Runs after a completed sync that pushed mutations, pulled catalog changes or reported conflicts. */
  onSynced?: (result: { mutations?: number } | undefined) => void;
}): () => void {
  if (authPhase !== "ready" || !syncEngine) return () => {};
  let active = true;
  const stop = syncEngine.startSyncLifecycle({
    intervalMinutes: syncIntervalMinutes,
    onStatus(status: SyncStatus) {
      if (active) onStatus(status);
    },
    onFlush(result: { mutations?: number; pulledChanges?: boolean; conflicts?: unknown[] } | undefined) {
      const unchanged = result?.mutations === 0 && result.pulledChanges === false && !result.conflicts?.length;
      if (active && !unchanged) onSynced?.(result);
    },
  });
  return () => {
    active = false;
    stop();
  };
}
