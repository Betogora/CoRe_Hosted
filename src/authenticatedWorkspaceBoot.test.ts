import assert from "node:assert/strict";
import test from "node:test";
import "fake-indexeddb/auto";
import type { User } from "@supabase/supabase-js";
import { applyBootstrapProfile, bootAuthenticatedWorkspace, firstSyncChanged } from "./authenticatedWorkspaceBoot.ts";
import { createIndexedDbCoreRepository } from "./indexedDbCoreRepository.ts";
import type { createSupabaseBrowserClient } from "./supabaseClient.ts";

type SupabaseBrowserClient = NonNullable<ReturnType<typeof createSupabaseBrowserClient>>;

function completeProfile(userId: string) {
  return {
    userId,
    email: "cloud@example.test",
    displayName: "Cloud Profil",
    timezone: "Europe/Berlin",
    onboardingComplete: true,
    schedulerPreferences: { settingsVersion: 2, dayStartHour: 0 },
    uiPreferences: {
      learnCollapsedDeckIds: [],
      syncIntervalMinutes: 5 as const,
      flagNames: ["", "", "", "", "", "", ""],
      savedSearches: [],
      dashboardPinnedDeckIds: [],
      dashboardStudyDays: [],
    },
  };
}

test("ein während des Bootstrap bereits versendeter Profilpatch wird nicht von einer älteren Cloud-Antwort überschrieben", async () => {
  const userId = `profile-bootstrap-race-${Date.now()}`;
  const cloudProfile = completeProfile(userId);
  const repository = await createIndexedDbCoreRepository({
    userId,
    initialState: {
      version: 6,
      profile: cloudProfile,
      decks: [],
      notes: [],
      updatedAt: "2026-08-17T10:00:00.000Z",
    },
  });
  repository.patchProfile({ displayName: "Offline gespeichert" });
  await repository.flush();
  const pendingAtRequest = repository.outbox.listPending();
  repository.outbox.remove(pendingAtRequest.map((mutation) => mutation.id));
  await repository.outbox.flushPersistence();

  await applyBootstrapProfile(repository, cloudProfile, userId, pendingAtRequest);

  assert.equal(repository.getShellState().profile.displayName, "Offline gespeichert");
  repository.close();
});

test("liefert den lokalen Workspace, bevor der Cloud-Bootstrap beendet ist", async () => {
  const userId = `local-first-${Date.now()}`;
  const knownDeviceRepository = await createIndexedDbCoreRepository({
    userId,
    initialState: {
      version: 6,
      profile: completeProfile(userId),
      decks: [],
      notes: [],
      updatedAt: "2026-08-17T10:00:00.000Z",
    },
  });
  await knownDeviceRepository.setAccountBaselineState("nonempty", 12);
  knownDeviceRepository.close();
  let resolveBootstrap: ((value: unknown) => void) | null = null;
  const cloudBootstrap = new Promise((resolve) => { resolveBootstrap = resolve; });
  const calledRpcs: string[] = [];
  const supabase = {
    auth: {},
    from() { return {}; },
    rpc(name: string) {
      calledRpcs.push(name);
      if (name === "get_account_bootstrap") return cloudBootstrap;
      return Promise.resolve({ data: null, error: new Error(`${name} ist im Test nicht verfügbar.`) });
    },
  } as unknown as SupabaseBrowserClient;

  const boot = await bootAuthenticatedWorkspace(supabase, { id: userId } as User);
  assert.equal(boot.state.version, 6);
  assert.deepEqual(boot.state.notes, []);
  assert.equal(boot.baselineState, "nonempty");
  assert.equal(boot.state.decks.every((deck) => deck.cards.length === 0), true);
  assert.equal(boot.initialDeckSummaries.summaries.size, 0);

  let cloudSyncReady = false;
  void boot.cloudSync.then(() => { cloudSyncReady = true; });
  await Promise.resolve();
  assert.equal(cloudSyncReady, false, "normaler Sync darf die lokale Baseline nicht überholen");
  const releaseBootstrap = resolveBootstrap as ((value: unknown) => void) | null;
  releaseBootstrap?.({
    data: {
      profile: null,
      decks: [],
      nextCursor: "",
      hasMore: false,
      confirmedEmpty: false,
      conflictCount: 0,
      serverCatalogCursor: 12,
    },
    error: null,
  });
  await boot.bootstrapFirstAttempt;
  assert.equal((await boot.cloudSync).changed, true, "ein gescheiterter erster Sync veröffentlicht den Zustand trotzdem");
  assert.equal(calledRpcs[0], "get_account_bootstrap", "der Bootstrap läuft vor jedem Sync-RPC");
  assert.equal(boot.repository.getReplicaStatus().catalogServerCursor, 12);
  boot.stopCloudBootstrapRetry();
  boot.repository.close();
});


test("only a first sync that sent, pulled and found nothing and left the conflict markers keeps the published state", () => {
  const idle = { mutations: 0, pulledChanges: false, conflicts: [] };
  assert.equal(firstSyncChanged(idle, new Set(["card-a"]), new Set(["card-a"])), false);
  assert.equal(firstSyncChanged(idle, new Set(["card-a"]), new Set()), true, "a conflict resolved on another device clears its marker");
  assert.equal(firstSyncChanged({ ...idle, pulledChanges: true }, new Set(), new Set()), true);
  assert.equal(firstSyncChanged({ ...idle, mutations: 2 }, new Set(), new Set()), true);
  assert.equal(firstSyncChanged(null, new Set(), new Set()), true);
});
