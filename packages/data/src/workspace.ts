import type { SupabaseClient } from "@supabase/supabase-js";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { createSyncErrorStatus } from "./accountSession.ts";
import { createCardCommands } from "./cardCommands.ts";
import { formatCloudAuthError } from "./cloudAuth.ts";
import type { SyncConflictDecision } from "./cloudConflicts.ts";
import type { Database } from "./database.types.ts";
import { createDeckCommands, type DeckCommandsContext } from "./deckCommands.ts";
import { supplyDevice, type DeviceSupplyScope, type SupplyMediaStore } from "./deviceSupply.ts";
import { createImportCommands } from "./importCommands.ts";
import { createStudyPreparation } from "./studyPreparation.ts";
import type { AccountSyncEngine } from "./syncEngine.ts";
import { createWorkspaceHydrationService, type OfflineMediaStore } from "./workspaceHydrationService.ts";
import type { WorkspaceRepository } from "./workspaceRepository.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";

export type Workspace = ReturnType<typeof createWorkspace>;

/** What the app does with an opened account; lives as long as its repository and reads what arrives later when it runs. */
export function createWorkspace({ store, repository, cloud, mediaStore, syncEngine, now, bootRun, updateStudyDecks }: {
  store: WorkspaceStore;
  repository: WorkspaceRepository;
  cloud: SupabaseClient<Database>;
  mediaStore: () => (OfflineMediaStore & SupplyMediaStore) | null;
  syncEngine: () => AccountSyncEngine | null;
  /** The learning time, which follows the simulated clock. */
  now: () => string;
  /** Run id of the workspace start; a newer start drops the card pages still loading for an older one. */
  bootRun: { readonly current: number };
  updateStudyDecks: DeckCommandsContext["updateStudyDecks"];
}) {
  const hydration = createWorkspaceHydrationService({ client: cloud, repository, mediaStore });

  /** Brings the repository's shell state into the store; without `preserveCardPages` it empties the card pages. */
  function refresh({ preserveCardPages = false }: { preserveCardPages?: boolean } = {}): WorkspaceState {
    // Every local write and every sync ends here, so a prefetched card never shows an older version than the replica.
    hydration.forgetPreparedGraphs();
    // Lists read before the catalog was complete show only a part.
    const listsArePartial = repository.getReplicaStatus().catalogCompleteness === "complete" && Object.values(store.get().cardPages).some((page) => page?.limitedToLocalCatalog);
    const keepCardPages = preserveCardPages && !listsArePartial;
    // Card page requests started before a write would show the older state.
    if (!keepCardPages) cardCommands.abortCardPageRequests();
    const state = repository.getShellState();
    store.set({ state, syncConflictCardIds: repository.getSyncConflictCardIds(), ...(keepCardPages ? {} : { cardPages: {} }) });
    if (repository.takeOutdatedLists() && keepCardPages) void cardCommands.renewCardPages();
    return state;
  }

  function failSync(error: unknown, message: string): never {
    store.set({ syncStatus: createSyncErrorStatus(formatCloudAuthError(error, message)) });
    throw error;
  }

  async function syncNow() {
    const engine = syncEngine();
    if (!engine) return;
    const result = await engine.syncNow().catch((error) => failSync(error, "Synchronisierung fehlgeschlagen."));
    refresh();
    return result;
  }

  async function resolveSyncConflicts(conflictIds: string[], decision: SyncConflictDecision) {
    const engine = syncEngine();
    if (!engine) throw new Error("CoRe kann noch nicht synchronisieren.");
    return engine.resolveConflicts(conflictIds, decision)
      .finally(() => refresh())
      .catch((error) => failSync(error, "Deine Entscheidung konnte nicht gespeichert werden. Versuche es erneut."));
  }

  const requestSync = () => syncEngine()?.requestSync();
  const cardCommands = createCardCommands({ store, repository, hydration, cloud, syncEngine, refresh, now, bootRun });
  return {
    hydration,
    cardCommands,
    studyPreparation: createStudyPreparation({ store, repository, hydration, cloud, now }),
    deckCommands: createDeckCommands({ store, repository, hydration, refresh, requestSync, syncNow, updateStudyDecks }),
    importCommands: createImportCommands({ store, repository, hydration, cloud, syncEngine, refresh }),
    supplyDevice: (scope: () => DeviceSupplyScope) => supplyDevice({ client: cloud, repository, mediaStore: mediaStore(), now: now(), scope }),
    sync: { refresh, requestSync, syncNow, resolveSyncConflicts },
  };
}
