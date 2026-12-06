import React from "react";
import type { WorkspaceState } from "./coreWorkspace.ts";
import { authPhases, createSyncPendingStatus, createSyncSavingStatus, shouldShowAuthGate } from "./accountSession.ts";
import { AppLoadingScreen } from "./AppLoadingScreen.tsx";
import { WorkspaceShell } from "./appFeatureLoading.tsx";
import type { IndexedDbCoreRepository } from "./indexedDbCoreRepository.ts";
import { useAccountWorkspace } from "./useAccountWorkspace.ts";
import { useWorkspaceStore, WorkspaceStoreContext } from "./useWorkspaceStore.ts";
import { createWorkspaceStore } from "./workspaceStore.ts";
import { AuthGateScreen } from "./screens/AuthGateScreen.tsx";
import type { WorkspaceShellHandle } from "./WorkspaceShell.tsx";
const magicLinkEnabled = import.meta.env.VITE_ENABLE_MAGIC_LINK === "true";

export function App() {
  const [workspaceStore] = React.useState(createWorkspaceStore);
  return <WorkspaceStoreContext.Provider value={workspaceStore}><AppContent /></WorkspaceStoreContext.Provider>;
}

function AppContent() {
  const workspaceStore = useWorkspaceStore();
  const shell = React.useRef<WorkspaceShellHandle | null>(null);
  // The workspace opens before its shell has loaded; until then the state goes to the store directly.
  const setAppState = (nextState: WorkspaceState | null, repository: IndexedDbCoreRepository | null, options?: { preserveCardPages?: boolean }) => {
    if (shell.current) shell.current.setAppState(nextState, options);
    else workspaceStore.set({ state: nextState, ...(repository ? { syncConflictCardIds: repository.getSyncConflictCardIds() } : {}) });
  };
  const account = useAccountWorkspace({
    opened(boot) {
      workspaceStore.clear();
      setAppState(boot.state, boot.repository);
      workspaceStore.set({
        deckSummaries: boot.initialDeckSummaries.summaries,
        studyHeatmap: boot.initialDeckSummaries.studyHeatmap,
        syncStatus: boot.pendingCount > 0 ? createSyncPendingStatus(boot.pendingCount) : createSyncSavingStatus(),
      });
    },
    cloudState(nextState, status) {
      setAppState(nextState, account.workspaceRepository, { preserveCardPages: true });
      workspaceStore.set({ syncStatus: status });
    },
    syncStatus(status) { workspaceStore.set({ syncStatus: status }); },
    discarded() {
      setAppState(null, null);
      workspaceStore.clear();
    },
    signedOut() { shell.current?.signedOut(); },
  });
  const { authPhase } = account;

  if (authPhase === "checking-session") return <AppLoadingScreen message="Sitzung wird geprüft." />;

  if (shouldShowAuthGate(authPhase)) {
    return (
      <AuthGateScreen
        configured={Boolean(account.supabase)}
        recoveryMode={authPhase === authPhases.passwordRecovery}
        busy={account.authBusy}
        message={account.authMessage}
        messageType={account.authMessageType}
        onSignIn={account.signIn}
        onSignUp={account.signUp}
        onResetPassword={account.resetPassword}
        onMagicLink={account.sendMagicLink}
        showMagicLink={magicLinkEnabled}
        onUpdatePassword={account.updatePassword}
      />
    );
  }

  const loading = authPhase === "loading-cloud" ? (
    <AppLoadingScreen
      message={account.baselineLoadFailed && account.accountBaselineState === "uninitialized"
        ? "Daten konnten auf diesem Gerät noch nicht geladen werden."
        : "Deine Cloud-Daten werden geladen."}
      onRetry={account.baselineLoadFailed ? account.retryCloudBootstrap : undefined}
    />
  ) : <AppLoadingScreen />;
  if (!account.workspaceRepository) return loading;
  return <React.Suspense fallback={loading}><WorkspaceShell account={account} handle={shell} loading={loading} /></React.Suspense>;
}
