import type { User } from "@supabase/supabase-js";
import { clearCloudAuthRedirectParams, getCloudWorkspaceUser, getPersistedCloudUser, loadCloudProfileChange, readCloudAuthRedirectOutcome, readStoredSessionUser } from "./cloudAuth.ts";
import { createCoreRepository } from "./coreRepository.ts";
import type { WorkspaceState } from "./coreWorkspace.ts";
import { markReplicaStartupGate, markSessionChecked, markStartupPhaseReady, markStartupPhaseStarted } from "./appPerformance.ts";
import { createIndexedDbCoreRepository, type IndexedDbCoreRepository } from "./indexedDbCoreRepository.ts";
import type { AccountSyncEngine } from "./syncEngine.ts";
import { createBrowserSyncDevice } from "./syncDevice.ts";
import type { getSupabaseBrowserClient } from "./supabaseClient.ts";
import { profileForBootstrap } from "./profileIntegrity.ts";

type SupabaseBrowserClient = ReturnType<typeof getSupabaseBrowserClient>;
interface AuthenticatedWorkspaceSessionLifecycleOptions {
  supabase: SupabaseBrowserClient;
  /** The server has just issued the stored session. */
  confirmed?: boolean;
  onSignedOut: () => void;
  onRedirectError: (message: string) => void;
  onPasswordRecovery: () => void;
  onBoot: (user: User) => Promise<void>;
  /** The server rejected the persisted session the workspace already started with; the start must be discarded. */
  onSessionRejected: (error: unknown) => void;
  onFailure: (error: unknown) => void;
}

export interface AuthenticatedWorkspaceBootResult {
  repository: IndexedDbCoreRepository;
  state: WorkspaceState;
  initialDeckSummaries: Awaited<ReturnType<IndexedDbCoreRepository["listDeckSummaries"]>>;
  pendingCount: number;
  baselineState: ReturnType<IndexedDbCoreRepository["getReplicaStatus"]>["accountBaselineState"];
  bootstrapFirstAttempt: Promise<AuthenticatedWorkspaceBootstrapResult>;
  cloudBootstrap: Promise<AuthenticatedWorkspaceBootstrapResult>;
  cloudSync: Promise<AuthenticatedWorkspaceCloudResult>;
  retryCloudBootstrap: () => void;
  stopCloudBootstrapRetry: () => void;
}

interface AuthenticatedWorkspaceBootstrapResult {
  conflictCount: number;
  /** `updated_at` of the profile the bootstrap applied; null without a stored row. */
  profileUpdatedAt: string | null;
}

interface AuthenticatedWorkspaceCloudResult {
  syncEngine: AccountSyncEngine;
  conflictCount: number;
  pendingCount: number;
  /** false when the first sync sent, pulled and found nothing, as `appSyncLifecycle` judges a later one. */
  changed: boolean;
}

export async function bootAuthenticatedWorkspace(
  supabase: SupabaseBrowserClient,
  user: User,
): Promise<AuthenticatedWorkspaceBootResult> {
  const seedRepository = createCoreRepository();
  const repository = await createIndexedDbCoreRepository({
    userId: user.id,
    initialState: seedRepository.getState(),
  });
  const state = repository.getShellState();
  const initialDeckSummaries = await repository.listDeckSummaries({
    dayStartHour: Number(state.profile.schedulerPreferences?.dayStartHour ?? 0),
    timeZone: state.profile.timezone,
  });
  const bootstrap = createBootstrapRetryCoordinator(supabase, user, repository);
  const cloudSync = bootstrap.ready.then((result) => finishAuthenticatedWorkspaceCloudSync(supabase, user.id, repository, result));
  return {
    repository,
    state,
    initialDeckSummaries,
    pendingCount: repository.outbox.count(),
    baselineState: repository.getReplicaStatus().accountBaselineState,
    bootstrapFirstAttempt: bootstrap.firstAttempt,
    cloudBootstrap: bootstrap.ready,
    cloudSync,
    retryCloudBootstrap: bootstrap.retry,
    stopCloudBootstrapRetry: bootstrap.stop,
  };
}

function createBootstrapRetryCoordinator(
  supabase: SupabaseBrowserClient,
  user: User,
  repository: IndexedDbCoreRepository,
) {
  const retryDelays = [2_000, 10_000, 30_000, 120_000];
  let retryIndex = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  let baselineReady = false;
  let running: Promise<AuthenticatedWorkspaceBootstrapResult> | null = null;
  let settleFirstResolve!: (value: AuthenticatedWorkspaceBootstrapResult) => void;
  let settleFirstReject!: (error: unknown) => void;
  let settleReady!: (value: AuthenticatedWorkspaceBootstrapResult) => void;
  const firstAttempt = new Promise<AuthenticatedWorkspaceBootstrapResult>((resolve, reject) => {
    settleFirstResolve = resolve;
    settleFirstReject = reject;
  });
  const ready = new Promise<AuthenticatedWorkspaceBootstrapResult>((resolve) => { settleReady = resolve; });
  let firstSettled = false;

  const clearRetry = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const schedule = () => {
    if (stopped || timer !== null) return;
    const base = retryDelays[retryIndex] ?? 5 * 60_000;
    retryIndex += 1;
    const jittered = Math.round(base * (0.8 + Math.random() * 0.4));
    timer = setTimeout(() => {
      timer = null;
      void run();
    }, jittered);
    (timer as unknown as { unref?: () => void }).unref?.();
  };
  const run = () => {
    if (stopped) return Promise.reject(new Error("Cloud-Bootstrap wurde beendet."));
    if (running) return running;
    clearRetry();
    running = finishAuthenticatedWorkspaceBootstrap(supabase, user, repository)
      .then((result) => {
        baselineReady = true;
        clearRetry();
        detachListeners();
        retryIndex = 0;
        if (!firstSettled) {
          firstSettled = true;
          settleFirstResolve(result);
        }
        settleReady(result);
        return result;
      })
      .catch((error) => {
        if (!firstSettled) {
          firstSettled = true;
          settleFirstReject(error);
        }
        schedule();
        throw error;
      })
      .finally(() => { running = null; });
    running.catch(() => undefined);
    return running;
  };
  const retry = () => {
    if (baselineReady) return;
    retryIndex = 0;
    clearRetry();
    void run();
  };
  const online = () => retry();
  const focus = () => retry();
  const visibility = () => { if (globalThis.document?.visibilityState === "visible") retry(); };
  const detachListeners = () => {
    globalThis.removeEventListener?.("online", online);
    globalThis.removeEventListener?.("focus", focus);
    globalThis.document?.removeEventListener?.("visibilitychange", visibility);
  };
  globalThis.addEventListener?.("online", online);
  globalThis.addEventListener?.("focus", focus);
  globalThis.document?.addEventListener?.("visibilitychange", visibility);
  void run();
  return {
    firstAttempt,
    ready,
    retry,
    stop() {
      stopped = true;
      clearRetry();
      detachListeners();
    },
  };
}

async function finishAuthenticatedWorkspaceBootstrap(
  supabase: SupabaseBrowserClient,
  user: User,
  repository: IndexedDbCoreRepository,
): Promise<AuthenticatedWorkspaceBootstrapResult> {
  const pendingMutationsAtRequest = repository.outbox.listPending();
  markStartupPhaseStarted("bootstrapRpc");
  const { loadAccountCloudBootstrap, loadAccountDueForecast } = await import("./cloudRepository.ts");
  const bootstrap = await loadAccountCloudBootstrap(supabase, user);
  markStartupPhaseReady("bootstrapRpc", { deckCount: bootstrap.decks.length });
  markStartupPhaseStarted("bootstrapApply");
  const localCatalogCursor = repository.getReplicaStatus().catalogCursor;
  await repository.applyCloudCatalogPages([
    { table: "decks", entities: bootstrap.decks.map((entry) => entry.deck), reset: false, cursor: localCatalogCursor },
    { table: "deck_study_summaries", entities: bootstrap.decks.map((entry) => entry.summary), reset: false, cursor: localCatalogCursor },
  ], { keepComplete: true });
  if (bootstrap.studyOverview) await repository.applyAccountStudyOverview(bootstrap.studyOverview);
  await applyBootstrapProfile(repository, bootstrap.profile, user.id, pendingMutationsAtRequest);
  await repository.setAccountBaselineState(bootstrap.confirmedEmpty ? "confirmed-empty" : "nonempty", bootstrap.serverCatalogCursor);
  markStartupPhaseReady("bootstrapApply");
  markReplicaStartupGate("accountBaselineReady", { deckCount: bootstrap.decks.length });
  // The 365-day forecast is not part of the first render; it completes the overview afterwards.
  void loadAccountDueForecast(supabase).then(repository.applyDueForecast).catch(() => undefined);
  return { conflictCount: bootstrap.conflictCount, profileUpdatedAt: bootstrap.profileUpdatedAt };
}

export async function applyBootstrapProfile(
  repository: IndexedDbCoreRepository,
  cloudProfile: unknown,
  userId: string,
  pendingMutationsAtRequest: ReturnType<IndexedDbCoreRepository["outbox"]["listPending"]> = [],
): Promise<void> {
  const pendingById = new Map(pendingMutationsAtRequest.map((mutation) => [mutation.id, mutation]));
  for (const mutation of repository.outbox.listPending()) pendingById.set(mutation.id, mutation);
  await repository.applyCloudProfile(profileForBootstrap(cloudProfile, [...pendingById.values()], userId));
  await repository.flush();
}

async function finishAuthenticatedWorkspaceCloudSync(
  supabase: SupabaseBrowserClient,
  userId: string,
  repository: IndexedDbCoreRepository,
  bootstrap: AuthenticatedWorkspaceBootstrapResult,
): Promise<AuthenticatedWorkspaceCloudResult> {
  const [{ streamAccountCatalogChanges }, { createAccountSyncEngine }] = await Promise.all([
    import("./cloudRepository.ts"),
    import("./syncEngine.ts"),
  ]);
  // A running app reads the profile again only after another device or tab changed it, starting with the bootstrap's.
  let profileSeenAt = bootstrap.profileUpdatedAt;
  const applyProfileChange = async (change: Awaited<ReturnType<typeof loadCloudProfileChange>>) => {
    if (!change) return false;
    profileSeenAt = change.updatedAt;
    const before = JSON.stringify(repository.getShellState().profile);
    await applyBootstrapProfile(repository, change.profile, userId);
    return JSON.stringify(repository.getShellState().profile) !== before;
  };
  const pullChanges = async () => {
    // Requested with the catalog delta to save a round trip; applied after it, so local writes keep their order.
    const profileChange = loadCloudProfileChange(supabase, userId, profileSeenAt);
    profileChange.catch(() => undefined);
    const previousCursor = repository.getReplicaStatus().catalogCursor;
    const nextCursor = await streamAccountCatalogChanges(supabase, previousCursor, (pages) => repository.applyCloudCatalogPages(pages, { keepComplete: true }));
    if (nextCursor !== previousCursor || repository.getReplicaStatus().catalogCompleteness !== "complete") await repository.completeCatalogReconciliation(nextCursor);
    markReplicaStartupGate("catalogReconciled", { cursor: nextCursor });
    const profileChanged = await applyProfileChange(await profileChange);
    return nextCursor !== previousCursor || profileChanged;
  };
  const syncEngine = createAccountSyncEngine(supabase, {
    userId,
    device: createBrowserSyncDevice(),
    outbox: repository.outbox,
    beforeFlush: repository.flush,
    pullChanges,
    persistConflictState: repository.setSyncConflicts,
    persistConflictResolution: async (result: any, decision: any) => {
      await repository.prepareConflictResolution(result, decision);
      if (result?.resolvedPage) await repository.applyCloudPage(result.resolvedPage);
    },
    persistMutationAcknowledgements: repository.persistMutationAcknowledgements,
  });
  try {
    await syncEngine.initialize();
  } catch {
    // Die Lifecycle-Retries dürfen auch dann installiert werden, wenn die erste Geräte-Registrierung offline scheitert.
  }
  const conflictCardIdsBefore = repository.getSyncConflictCardIds();
  let syncResult: Awaited<ReturnType<typeof syncEngine.syncNow>> | null = null;
  try {
    syncResult = await syncEngine.syncNow({ conflictsKnownEmpty: bootstrap.conflictCount === 0 });
  } catch {
    // Der Coordinator wird trotzdem an React übergeben; Fokus-, Online- und Intervall-Retries bleiben damit aktiv.
  }
  await repository.flush();
  return {
    syncEngine,
    conflictCount: syncResult?.conflicts?.length ?? 0,
    pendingCount: syncEngine.pendingCount(),
    changed: firstSyncChanged(syncResult, conflictCardIdsBefore, repository.getSyncConflictCardIds()),
  };
}

/** A failed first sync counts as changed; so does one that only cleared or set conflict markers. */
export function firstSyncChanged(
  result: { mutations?: number; pulledChanges?: boolean; conflicts?: unknown[] } | null,
  conflictCardIdsBefore: ReadonlySet<string>,
  conflictCardIdsAfter: ReadonlySet<string>,
) {
  const unchanged = result?.mutations === 0 && result.pulledChanges === false && !result.conflicts?.length;
  const sameConflicts = conflictCardIdsBefore.size === conflictCardIdsAfter.size && [...conflictCardIdsBefore].every((id) => conflictCardIdsAfter.has(id));
  return !unchanged || !sameConflicts;
}

export function startAuthenticatedWorkspaceSessionLifecycle({
  supabase,
  confirmed: confirmedSession = false,
  onSignedOut,
  onRedirectError,
  onPasswordRecovery,
  onBoot,
  onSessionRejected,
  onFailure,
}: AuthenticatedWorkspaceSessionLifecycleOptions): () => void {
  let active = true;
  let booted = false;
  const loadSession = async () => {
    try {
      const redirectOutcome = readCloudAuthRedirectOutcome();
      if (redirectOutcome.kind === "error") {
        clearCloudAuthRedirectParams();
        if (active) onRedirectError(redirectOutcome.message);
        return;
      }
      // Online, the stored session starts the workspace and its bootstrap while the server confirms it; a rejection
      // discards the start. Read from storage, because `getSession` first waits for auth-js to refresh a token that
      // expires within 90 s, so almost every start after an hour away. A sign-in link may bring another account, which
      // auth-js stores only once it has read the URL. Offline and recovery keep the sequential check.
      const online = typeof navigator === "undefined" || navigator.onLine !== false;
      const persisted = online && redirectOutcome.kind !== "recovery"
        ? (redirectOutcome.kind === "none" ? await readStoredSessionUser(supabase) : null) ?? await getPersistedCloudUser(supabase)
        : null;
      if (!active) return;
      if (persisted) {
        markSessionChecked();
        booted = true;
        const boot = onBoot(persisted);
        if (confirmedSession) {
          await boot;
          return;
        }
        boot.catch(() => undefined);
        let confirmed: User | null;
        try {
          confirmed = await getCloudWorkspaceUser(supabase);
        } catch (error) {
          if (active) onSessionRejected(error);
          return;
        }
        if (!active) return;
        if (confirmed?.id !== persisted.id) {
          await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
          if (active) onSessionRejected(null);
          return;
        }
        await boot;
        return;
      }
      const user = await getCloudWorkspaceUser(supabase);
      if (!active) return;
      markSessionChecked();
      if (!user) {
        onSignedOut();
        return;
      }
      if (redirectOutcome.kind === "recovery") {
        onPasswordRecovery();
        return;
      }
      booted = true;
      await onBoot(user);
    } catch (error) {
      if (active) onFailure(error);
    }
  };

  void loadSession();
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (!active) return;
    // A start from storage is confirmed only once the network returns; auth-js removes a rejected session then.
    if (event === "SIGNED_OUT" && booted) onSessionRejected(null);
    if (event === "PASSWORD_RECOVERY" && session?.user) onPasswordRecovery();
  });

  return () => {
    active = false;
    data?.subscription?.unsubscribe?.();
  };
}
