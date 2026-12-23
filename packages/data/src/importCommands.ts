import type { CloudClient } from "./cloudQueries.ts";
import type { Deck, ImportVerificationScope } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { getGlobalSchedulerPreferences } from "#core/deckSettings.ts";
import { createGlobalDefaultDeckSettings } from "#core/globalLearningDefaults.ts";
import { createImportCloudSyncTask, type ImportCloudSyncTask } from "./importCloudSyncTask.ts";
import type { AccountSyncEngine } from "./syncEngine.ts";
import type { WorkspaceHydrationService } from "./workspaceHydrationService.ts";
import type { ImportCommitOptions, ImportCoreMode, ImportGraph, WorkspaceRepository } from "./workspaceRepository.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";

export interface ImportedDeckPersistence {
  decks: Deck[];
  rootDeck: Deck | null;
  rootDeckIds: string[];
  createdCount: number;
  keptLocalEdits: number;
  olderInPackage: number;
  missingInPackage: number;
  cloudTask: ImportCloudSyncTask;
}

interface ImportCommandsContext {
  store: WorkspaceStore;
  repository: WorkspaceRepository;
  /** The service follows the media store, which arrives after the workspace opened. */
  hydration: () => WorkspaceHydrationService | null;
  cloud: CloudClient | null;
  syncEngine: () => AccountSyncEngine | null;
  refresh: (options?: { preserveCardPages?: boolean }) => WorkspaceState | null;
}

export type ImportCommands = ReturnType<typeof createImportCommands>;

export function createImportCommands(context: ImportCommandsContext) {
  const { store, repository, hydration, cloud, syncEngine, refresh } = context;
  const pending = new Set<ImportCloudSyncTask>();

  function createTrackedImportCloudTask(verificationScope: ImportVerificationScope) {
    const task = createImportCloudSyncTask(async () => {
      await repository.flush();
      const activeSyncEngine = syncEngine();
      if (!activeSyncEngine) {
        return { status: "local-pending", message: "Die Karten sind lokal gespeichert; die Synchronisierung steht noch aus." };
      }
      const result = await activeSyncEngine.flush({ force: true });
      if (result?.paused) {
        return { status: "blocked", message: "Die Karten sind lokal gespeichert. Ein Cloud-Konflikt verhindert den Abschluss der Synchronisierung." };
      }
      if (result?.deferred || activeSyncEngine.pendingCount() > 0) {
        return { status: "local-pending", message: "Die Karten sind lokal gespeichert; die Synchronisierung steht noch aus." };
      }
      const { ImportGraphVerificationError, verifyAccountImportGraph } = await import("./cloudRepository.ts");
      try {
        await verifyAccountImportGraph(cloud, verificationScope);
      } catch (error) {
        const status = Number((error as { status?: unknown })?.status ?? 0);
        const retryable = error instanceof ImportGraphVerificationError
          || status >= 500
          || /network|fetch|offline|timeout/i.test(String((error as Error)?.message ?? error));
        if (!retryable) throw error;
        if (error instanceof ImportGraphVerificationError) {
          await repository.requeueImportVerificationScope(verificationScope, error.repairScope);
        }
        return { status: "local-pending", message: "Die Karten sind lokal gespeichert; die vollständige Cloud-Bestätigung steht noch aus." };
      }
      return { status: "cloud-ready", message: "Karten und Wiederholungen sind in der Cloud bestätigt." };
    });
    pending.add(task);
    void task.retry();
    return task;
  }

  /** The same package file after an interrupted takeover continues it. */
  async function commitImport(graph: ImportGraph, { onMedia, onCommittedCards, source, coreMode }: Pick<ImportCommitOptions, "onMedia" | "onCommittedCards" | "source"> & { coreMode?: ImportCoreMode }): Promise<ImportedDeckPersistence> {
    const workspaceHydrationService = hydration();
    const profile = store.get().state?.profile;
    const reimportTargets = workspaceHydrationService ? await workspaceHydrationService.prepareReimport(graph.ankiGuids) : undefined;
    const interrupted = source ? await repository.getInterruptedImport() : null;
    const result = await repository.commitImportGraph(graph, {
      deckSettings: createGlobalDefaultDeckSettings(getGlobalSchedulerPreferences(profile), coreMode && { coreMode: coreMode.value }),
      reimportTargets,
      onMedia,
      onCommittedCards,
      source,
      resume: Boolean(interrupted && source && interrupted.fileName === source.fileName && interrupted.fileSize === source.fileSize),
    });
    if (coreMode?.chosen) {
      for (const deck of result.decks) if (deck.deckSettings.coreMode !== coreMode.value) repository.updateDeckSettings(deck.id, { coreMode: coreMode.value });
    }
    const nextState = refresh();
    const importedIds = new Set(result.decks.map((deck) => deck.id));
    const decks = nextState?.decks.filter((deck) => importedIds.has(deck.id)) ?? [];
    const roots = decks.filter((deck) => !deck.parentDeckId || !importedIds.has(deck.parentDeckId));
    return {
      decks,
      rootDeck: roots[0] ?? null,
      rootDeckIds: roots.map((deck) => deck.id),
      createdCount: result.scope.cardIds.length,
      keptLocalEdits: result.keptLocalEdits,
      olderInPackage: result.olderInPackage,
      missingInPackage: result.missingInPackage,
      cloudTask: createTrackedImportCloudTask(result.scope),
    };
  }

  function followSyncStatus() {
    let syncStatus = store.get().syncStatus;
    return store.subscribe(() => {
      const next = store.get().syncStatus;
      if (next === syncStatus) return;
      syncStatus = next;
      if (next.status !== "saved") return;
      for (const task of pending) {
        if (task.status === "cloud-ready" || task.status === "blocked") pending.delete(task);
        else if (task.status === "local-pending") void task.retry();
      }
    });
  }

  async function retranslate() {
    if (!cloud) return 0;
    const { runAccountRetranslation } = await import("./importRetranslation.ts");
    const count = await runAccountRetranslation(cloud, repository);
    if (count > 0) {
      refresh({ preserveCardPages: true });
      syncEngine()?.requestSync();
    }
    return count;
  }

  return {
    commitImport, followSyncStatus, retranslate,
    getInterruptedImport: () => repository.getInterruptedImport(),
  };
}
