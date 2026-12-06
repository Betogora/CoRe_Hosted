import type { User } from "@supabase/supabase-js";
import { markSessionChecked } from "./appPerformance.ts";
import { clearCloudAuthRedirectParams, getCloudWorkspaceUser, getPersistedCloudUser, readCloudAuthRedirectOutcome } from "./cloudAuth.ts";
import type { createSupabaseBrowserClient } from "./supabaseClient.ts";

type SupabaseBrowserClient = NonNullable<ReturnType<typeof createSupabaseBrowserClient>>;
interface AuthenticatedWorkspaceSessionLifecycleOptions {
  supabase: SupabaseBrowserClient | null;
  onUnavailable: () => void;
  onSignedOut: () => void;
  onRedirectError: (message: string) => void;
  onPasswordRecovery: (user: User) => void;
  onBoot: (user: User) => Promise<void>;
  /** The server rejected the persisted session the workspace already started with; the start must be discarded. */
  onSessionRejected: (error: unknown) => void;
  onFailure: (error: unknown) => void;
}

export function startAuthenticatedWorkspaceSessionLifecycle({
  supabase,
  onUnavailable,
  onSignedOut,
  onRedirectError,
  onPasswordRecovery,
  onBoot,
  onSessionRejected,
  onFailure,
}: AuthenticatedWorkspaceSessionLifecycleOptions): () => void {
  if (!supabase) {
    markSessionChecked();
    onUnavailable();
    return () => {};
  }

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
      // Online, the persisted session starts the workspace and its bootstrap while the server confirms it;
      // a rejection discards the start. Offline and recovery keep the sequential check.
      const online = typeof navigator === "undefined" || navigator.onLine !== false;
      const persisted = online && redirectOutcome.kind !== "recovery" ? await getPersistedCloudUser(supabase) : null;
      if (!active) return;
      if (persisted) {
        markSessionChecked();
        booted = true;
        const boot = onBoot(persisted);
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
        onPasswordRecovery(user);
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
    if (event === "PASSWORD_RECOVERY" && session?.user) onPasswordRecovery(session.user);
  });

  return () => {
    active = false;
    data?.subscription?.unsubscribe?.();
  };
}
