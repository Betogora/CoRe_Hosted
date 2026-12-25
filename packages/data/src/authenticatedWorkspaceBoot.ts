import type { SupabaseClient, User } from "@supabase/supabase-js";
import { clearCloudAuthRedirectParams, getCloudWorkspaceUser, getPersistedCloudUser, loadCloudProfileChange, readCloudAuthRedirectOutcome, readStoredSessionUser } from "./cloudAuth.ts";
import { createCoreRepository } from "#core/coreRepository.ts";
import type { Profile, SyncStatus } from "#core/coreTypes.ts";
import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { markReplicaStartupGate, markSessionChecked, markStartupPhaseReady, markStartupPhaseStarted } from "./appPerformance.ts";
import { createSyncPendingStatus } from "./accountSession.ts";
import type { SyncConflictDecision } from "./cloudConflicts.ts";
import type { WorkspaceRepository } from "./workspaceRepository.ts";
import type { AccountSyncEngine } from "./syncEngine.ts";
import { createBrowserSyncDevice } from "./syncDevice.ts";
import type { Database } from "./database.types.ts";
import { profileForBootstrap } from "./profileIntegrity.ts";
import { host, isOnline } from "#core/host.ts";

interface AuthenticatedWorkspaceSessionLifecycleOptions {
  supabase: SupabaseClient<Database>;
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
  repository: WorkspaceRepository;
  state: WorkspaceState;
  /** `null` without decks. */
  initialDeckSummaries: Awaited<ReturnType<WorkspaceRepository["listDeckSummaries"]>> | null;
  pendingCount: number;
  baselineState: ReturnType<WorkspaceRepository["getReplicaStatus"]>["accountBaselineState"];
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
  syncStatus: SyncStatus;
  /** false when the first sync sent, pulled and found nothing, as `appSyncLifecycle` judges a later one. */
  changed: boolean;
}

export async function bootAuthenticatedWorkspace(
  supabase: SupabaseClient<Database>,
  user: User,
  openRepository: (options: { userId: string; initialState: WorkspaceState }) => Promise<WorkspaceRepository>,
): Promise<AuthenticatedWorkspaceBootResult> {
  const seedRepository = createCoreRepository();
  const repository = await openRepository({
    userId: user.id,
    initialState: seedRepository.getState(),
  });
  const state = repository.getShellState();
  // On a new device the database is still loading; without decks the start does not wait for it.
  const initialDeckSummaries = state.decks.length ? await repository.listDeckSummaries({
    dayStartHour: Number(state.profile.schedulerPreferences?.dayStartHour ?? 0),
    timeZone: state.profile.timezone,
  }) : null;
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
  supabase: SupabaseClient<Database>,
  user: User,
  repository: WorkspaceRepository,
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
  // Nobody listens to a start that was given up meanwhile.
  firstAttempt.catch(() => undefined);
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
  const visibility = () => { if (host.document?.visibilityState === "visible") retry(); };
  const detachListeners = () => {
    host.removeEventListener?.("online", online);
    host.removeEventListener?.("focus", focus);
    host.document?.removeEventListener?.("visibilitychange", visibility);
  };
  host.addEventListener?.("online", online);
  host.addEventListener?.("focus", focus);
  host.document?.addEventListener?.("visibilitychange", visibility);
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
  supabase: SupabaseClient<Database>,
  user: User,
  repository: WorkspaceRepository,
): Promise<AuthenticatedWorkspaceBootstrapResult> {
  const pendingMutationsAtRequest = repository.outbox.listPending();
  markStartupPhaseStarted("bootstrapRpc");
  const { loadAccountCloudBootstrap, loadAccountDueForecast } = await import("./cloudRepository.ts");
  const bootstrap = await loadAccountCloudBootstrap(supabase, user);
  markStartupPhaseReady("bootstrapRpc", { deckCount: bootstrap.decks.length });
  markStartupPhaseStarted("bootstrapApply");
  await repository.applyAccountBootstrap({
    decks: bootstrap.decks.map((entry) => entry.deck),
    summaries: bootstrap.decks.map((entry) => entry.summary),
    studyOverview: bootstrap.studyOverview ?? null,
    profile: withPendingProfileChanges(repository, bootstrap.profile, user.id, pendingMutationsAtRequest),
    status: { accountBaselineState: bootstrap.confirmedEmpty ? "confirmed-empty" : "nonempty", catalogServerCursor: bootstrap.serverCatalogCursor },
  });
  markStartupPhaseReady("bootstrapApply");
  markReplicaStartupGate("accountBaselineReady", { deckCount: bootstrap.decks.length });
  // The 365-day forecast is not part of the first render; it completes the overview afterwards.
  void loadAccountDueForecast(supabase).then(repository.applyDueForecast).catch(() => undefined);
  return { conflictCount: bootstrap.conflictCount, profileUpdatedAt: bootstrap.profileUpdatedAt };
}

/** The cloud's profile with the changes that were pending when it was requested or are now. */
export function withPendingProfileChanges(
  repository: WorkspaceRepository,
  cloudProfile: unknown,
  userId: string,
  pendingMutationsAtRequest: ReturnType<WorkspaceRepository["outbox"]["listPending"]> = [],
): Profile {
  const pendingById = new Map(pendingMutationsAtRequest.map((mutation) => [mutation.id, mutation]));
  for (const mutation of repository.outbox.listPending()) pendingById.set(mutation.id, mutation);
  return profileForBootstrap(cloudProfile, [...pendingById.values()], userId);
}

/** The account's sync on this device; `profileUpdatedAt` is that of the profile it already has. */
export async function createWorkspaceSyncEngine(
  supabase: SupabaseClient<Database>,
  userId: string,
  repository: WorkspaceRepository,
  profileUpdatedAt: string | null,
  device: ReturnType<typeof createBrowserSyncDevice> = createBrowserSyncDevice(),
): Promise<AccountSyncEngine> {
  const [{ hydrateAccountCards, streamAccountCatalogChanges }, { createAccountSyncEngine }, { listAccountSyncConflicts, resolveAccountSyncConflict }] = await Promise.all([
    import("./cloudRepository.ts"),
    import("./syncEngine.ts"),
    import("./cloudConflicts.ts"),
  ]);
  // A running app reads the profile again only after another device or tab changed it, starting with the bootstrap's.
  let profileSeenAt = profileUpdatedAt;
  const applyProfileChange = async (change: Awaited<ReturnType<typeof loadCloudProfileChange>>) => {
    if (!change) return false;
    profileSeenAt = change.updatedAt;
    const before = JSON.stringify(repository.getShellState().profile);
    await repository.applyCloudProfile(withPendingProfileChanges(repository, change.profile, userId));
    return JSON.stringify(repository.getShellState().profile) !== before;
  };
  const pullChanges = async () => {
    // Requested with the catalog delta to save a round trip; applied after it, so local writes keep their order.
    const profileChange = loadCloudProfileChange(supabase, userId, profileSeenAt);
    profileChange.catch(() => undefined);
    const previousCursor = repository.getReplicaStatus().catalogCursor;
    const nextCursor = await streamAccountCatalogChanges(supabase, previousCursor, (pages) => repository.applyCloudCatalogPages(pages, { keepComplete: true }));
    const completed = repository.getReplicaStatus().catalogCompleteness !== "complete";
    if (nextCursor !== previousCursor || completed) await repository.completeCatalogReconciliation(nextCursor);
    markReplicaStartupGate("catalogReconciled", { cursor: nextCursor });
    const profileChanged = await applyProfileChange(await profileChange);
    return repository.takeChangesElsewhere() || nextCursor !== previousCursor || completed || profileChanged;
  };
  return createAccountSyncEngine(supabase, {
    userId,
    device,
    outbox: repository.outbox,
    beforeFlush: repository.flush,
    pullChanges,
    persistConflictState: repository.setSyncConflicts,
    listConflicts: () => listAccountSyncConflicts(supabase, userId),
    resolveConflict: (conflictId: string, decision: SyncConflictDecision) => resolveAccountSyncConflict(supabase, repository, conflictId, decision, userId),
    reloadNotes: async () => {
      const waiting = repository.getReplicaStatus().notesToReload ?? [];
      for (let start = 0; start < waiting.length; start += 50) {
        const noteIds = waiting.slice(start, start + 50);
        await repository.applyHydratedBodies(await hydrateAccountCards(supabase, [], noteIds), "cached", noteIds);
      }
    },
    persistMutationAcknowledgements: repository.persistMutationAcknowledgements,
  });
}

async function finishAuthenticatedWorkspaceCloudSync(
  supabase: SupabaseClient<Database>,
  userId: string,
  repository: WorkspaceRepository,
  bootstrap: AuthenticatedWorkspaceBootstrapResult,
): Promise<AuthenticatedWorkspaceCloudResult> {
  const syncEngine = await createWorkspaceSyncEngine(supabase, userId, repository, bootstrap.profileUpdatedAt);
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
    syncStatus: syncEngine.status().status === "saved" && syncEngine.pendingCount() > 0 ? createSyncPendingStatus(syncEngine.pendingCount()) : syncEngine.status(),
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
      const online = isOnline();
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
