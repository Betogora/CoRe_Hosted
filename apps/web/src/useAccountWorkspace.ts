import React from "react";
import type { User } from "@supabase/supabase-js";
import { createSyncConflictStatus, createSyncErrorStatus, createSyncSavingStatus } from "#data/accountSession.ts";
import type { AuthPhase } from "#data/accountSession.ts";
import { markCloudBootstrapReady, markCloudSyncReady, markWorkspaceLocalReady } from "#data/appPerformance.ts";
import { bootAuthenticatedWorkspace, startAuthenticatedWorkspaceSessionLifecycle, type AuthenticatedWorkspaceBootResult } from "#data/authenticatedWorkspaceBoot.ts";
import { deleteCloudAccount, type DeletionProof } from "#data/accountDeletion.ts";
import { accountSignInMethods, type AccountProvider } from "#data/accountProviders.ts";
import { formatCloudAuthError, signOutCloudAccount } from "#data/cloudAuth.ts";
import { OUTDATED_APP_CODE } from "#core/coreApi.ts";
import type { Profile, SyncStatus } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { prepareAppleRevocation } from "./appleAccess.ts";
import { bindFieldTimingsAccount } from "./fieldTimings.ts";
import { openReplicaRepository } from "./replicaConnection.ts";
import type { WorkspaceRepository } from "#data/workspaceRepository.ts";
import type { AuthNotice } from "./startSession.ts";
import { getSupabaseBrowserClient } from "./supabaseClient.ts";
import { getSupabaseBrowserConfig } from "./supabaseConfig.ts";
import type { AccountSyncEngine } from "#data/syncEngine.ts";
import type { AccountBaselineState } from "#core/workspaceReplica.ts";

interface AccountWorkspaceEvents {
  opened: (boot: AuthenticatedWorkspaceBootResult) => void;
  cloudState: (state: WorkspaceState, status: SyncStatus) => void;
  syncStatus: (status: SyncStatus) => void;
  signedOut: () => void;
  /** Ends the app: whoever mounted it shows the login with this notice, and unmounting discards the workspace. */
  authRequired: (notice: AuthNotice) => void;
}

/** Every start gets a run id; a newer start or the end of the app makes the results of older ones void. */
export function useAccountWorkspace(events: AccountWorkspaceEvents, signedInHere: boolean) {
  const supabase = getSupabaseBrowserClient();
  const eventsRef = React.useRef(events);
  eventsRef.current = events;
  const bootRunRef = React.useRef(0);
  const retryCloudBootstrapRef = React.useRef<(() => void) | null>(null);
  const stopCloudBootstrapRetryRef = React.useRef<(() => void) | null>(null);
  const repositoryRef = React.useRef<WorkspaceRepository | null>(null);
  const syncEngineRef = React.useRef<AccountSyncEngine | null>(null);
  const [authPhase, setAuthPhase] = React.useState<AuthPhase>("checking-session");
  const [cloudUser, setCloudUser] = React.useState<User | null>(null);
  const [workspaceRepository, setWorkspaceRepository] = React.useState<WorkspaceRepository | null>(null);
  const [syncEngine, setSyncEngine] = React.useState<AccountSyncEngine | null>(null);
  const [accountBaselineState, setAccountBaselineState] = React.useState<AccountBaselineState>("uninitialized");
  const [baselineLoadError, setBaselineLoadError] = React.useState<string | null>(null);

  const stopCloudBootstrapRetry = () => {
    stopCloudBootstrapRetryRef.current?.();
    stopCloudBootstrapRetryRef.current = null;
    retryCloudBootstrapRef.current = null;
  };

  async function boot(user: User) {
    const runId = bootRunRef.current + 1;
    bootRunRef.current = runId;
    setAuthPhase("loading-cloud");
    setBaselineLoadError(null);
    stopCloudBootstrapRetry();

    const started = await bootAuthenticatedWorkspace(supabase, user, openReplicaRepository);
    if (bootRunRef.current !== runId) {
      started.stopCloudBootstrapRetry();
      started.repository.close();
      return;
    }
    repositoryRef.current = started.repository;
    retryCloudBootstrapRef.current = started.retryCloudBootstrap;
    stopCloudBootstrapRetryRef.current = started.stopCloudBootstrapRetry;

    setWorkspaceRepository(started.repository);
    syncEngineRef.current = null;
    setSyncEngine(null);
    setCloudUser(user);
    bindFieldTimingsAccount(user.id);
    setAccountBaselineState(started.baselineState);
    eventsRef.current.opened(started);
    markWorkspaceLocalReady();
    setAuthPhase(started.baselineState !== "uninitialized" ? "ready" : "loading-cloud");

    void started.bootstrapFirstAttempt.catch((error) => {
      if (bootRunRef.current !== runId) return;
      const outdated = error?.code === OUTDATED_APP_CODE;
      setBaselineLoadError(outdated ? error.message : "Deine Daten laden hier nicht. Versuche es erneut.");
      if (outdated) eventsRef.current.syncStatus(createSyncErrorStatus(error.message));
    });

    void started.cloudBootstrap.then((bootstrap) => {
      if (bootRunRef.current !== runId) return;
      setAccountBaselineState(started.repository.getReplicaStatus().accountBaselineState);
      setBaselineLoadError(null);
      eventsRef.current.cloudState(
        started.repository.getShellState(),
        bootstrap.conflictCount > 0 ? createSyncConflictStatus(bootstrap.conflictCount) : createSyncSavingStatus(),
      );
      setAuthPhase("ready");
      markCloudBootstrapReady();
    }).catch(() => {});

    void started.cloudSync.then((cloud) => {
      if (bootRunRef.current !== runId) return;
      syncEngineRef.current = cloud.syncEngine;
      setSyncEngine(cloud.syncEngine);
      // An unchanged sync keeps the state the bootstrap published; a new one would recompute every view.
      if (cloud.changed) eventsRef.current.cloudState(started.repository.getShellState(), cloud.syncStatus);
      else eventsRef.current.syncStatus(cloud.syncStatus);
      markCloudSyncReady();
    }).catch((error) => {
      if (bootRunRef.current !== runId) return;
      eventsRef.current.syncStatus(createSyncErrorStatus(formatCloudAuthError(error, "CoRe versucht es später noch einmal.")));
    });
  }

  // A layout effect: a passive one would hold the session check back until the loading screen is painted.
  React.useLayoutEffect(() => {
    const requireAuth = (message: string, messageType: AuthNotice["messageType"], recovery = false) => eventsRef.current.authRequired({ message, messageType, recovery });
    const stop = startAuthenticatedWorkspaceSessionLifecycle({
      supabase,
      confirmed: signedInHere,
      onSignedOut() { requireAuth("", "status"); },
      onRedirectError(message) { requireAuth(message, "alert"); },
      onPasswordRecovery() { requireAuth("Lege ein neues Passwort fest.", "status", true); },
      onBoot: boot,
      onSessionRejected(error) {
        if (error) requireAuth(formatCloudAuthError(error, "Die Anmeldung konnte nicht geladen werden. Lade die Seite neu."), "alert");
        else requireAuth("Deine Anmeldung ist abgelaufen. Melde dich neu an.", "status");
      },
      onFailure(error) { requireAuth(formatCloudAuthError(error, "Die Anmeldung konnte nicht geladen werden. Lade die Seite neu."), "alert"); },
    });
    return () => {
      bootRunRef.current += 1;
      stopCloudBootstrapRetry();
      bindFieldTimingsAccount(null);
      stop();
      const repository = repositoryRef.current;
      repositoryRef.current = null;
      void repository?.flush().finally(() => repository.close());
    };
  }, [supabase]);

  async function signOut(profile: Profile | undefined) {
    if (profile) await signOutCloudAccount(supabase, profile);
    eventsRef.current.signedOut();
    eventsRef.current.authRequired({ message: "Du bist abgemeldet.", messageType: "status" });
  }

  /** With the password, or after a new sign-in at `confirmedBy`. */
  async function deleteAccount(proof: { password: string } | { confirmedBy: AccountProvider }) {
    const user = cloudUser!;
    const cloudProof: DeletionProof = "password" in proof ? proof : { userId: user.id };
    // Apple's token comes only with a sign-in at Apple.
    const revokeAppleAccess = "confirmedBy" in proof && proof.confirmedBy === "apple" ? await prepareAppleRevocation(supabase) : async () => false;
    await deleteCloudAccount(supabase, user.email!, cloudProof);
    const appleAccessLeft = accountSignInMethods(user).includes("apple") && !await revokeAppleAccess();
    eventsRef.current.signedOut();
    eventsRef.current.authRequired({ message: `Dein Konto ist gelöscht.${appleAccessLeft ? " Entferne CoRe noch in den Einstellungen deines Apple Accounts unter „Mit Apple anmelden“." : ""}`, messageType: "status" });
  }

  return {
    supabase,
    supabaseUrl: getSupabaseBrowserConfig().url,
    authPhase,
    signOut,
    deleteAccount,
    cloudUser,
    workspaceRepository,
    syncEngine,
    syncEngineRef,
    accountBaselineState,
    baselineLoadError,
    bootRunRef,
    retryCloudBootstrap() {
      setBaselineLoadError(null);
      retryCloudBootstrapRef.current?.();
    },
  };
}
