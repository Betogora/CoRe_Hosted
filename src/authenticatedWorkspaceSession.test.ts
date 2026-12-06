import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@supabase/supabase-js";
import { startAuthenticatedWorkspaceSessionLifecycle } from "./authenticatedWorkspaceSession.ts";
import type { createSupabaseBrowserClient } from "./supabaseClient.ts";

type SupabaseBrowserClient = NonNullable<ReturnType<typeof createSupabaseBrowserClient>>;

test("session lifecycle reports missing browser configuration without starting work", () => {
  let unavailable = false;
  const cleanup = startAuthenticatedWorkspaceSessionLifecycle({
    supabase: null,
    onUnavailable() { unavailable = true; },
    onSignedOut() {},
    onRedirectError() {},
    onPasswordRecovery() {},
    async onBoot() {},
    onSessionRejected() {},
    onFailure() {},
  });
  assert.equal(unavailable, true);
  cleanup();
});

test("session lifecycle ignores boot and recovery results after unmount", async () => {
  const user = { id: "account-a" } as User;
  let resolveUser: ((value: { data: { user: User }; error: null }) => void) | null = null;
  const pendingUser = new Promise<{ data: { user: User }; error: null }>((resolve) => { resolveUser = resolve; });
  let authListener: ((event: string, session: { user: User } | null) => void) | null = null;
  let unsubscribed = false;
  let boots = 0;
  let recoveries = 0;
  const supabase = {
    auth: {
      getUser: () => pendingUser,
      onAuthStateChange(listener: (event: string, session: { user: User } | null) => void) {
        authListener = listener;
        return { data: { subscription: { unsubscribe() { unsubscribed = true; } } } };
      },
    },
    from() { return {}; },
  } as unknown as SupabaseBrowserClient;

  const cleanup = startAuthenticatedWorkspaceSessionLifecycle({
    supabase,
    onUnavailable() {},
    onSignedOut() {},
    onRedirectError() {},
    onPasswordRecovery() { recoveries += 1; },
    async onBoot() { boots += 1; },
    onSessionRejected() {},
    onFailure() {},
  });
  cleanup();
  assert.equal(unsubscribed, true);

  const resolvePendingUser = resolveUser as ((value: { data: { user: User }; error: null }) => void) | null;
  resolvePendingUser?.({ data: { user }, error: null });
  await pendingUser;
  await Promise.resolve();
  const lateAuthListener = authListener as ((event: string, session: { user: User } | null) => void) | null;
  lateAuthListener?.("PASSWORD_RECOVERY", { user });

  assert.equal(boots, 0);
  assert.equal(recoveries, 0);
});

test("a session that auth-js later signs out discards the started workspace, before a start it does not", async () => {
  const user = { id: "account-a" } as User;
  let authListener: ((event: string, session: { user: User } | null) => void) | null = null;
  let rejections = 0;
  let booted = false;
  const supabase = {
    auth: {
      getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange(listener: (event: string, session: { user: User } | null) => void) {
        authListener = listener;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    from() { return {}; },
  } as unknown as SupabaseBrowserClient;
  const cleanup = startAuthenticatedWorkspaceSessionLifecycle({
    supabase,
    onUnavailable() {},
    onSignedOut() {},
    onRedirectError() {},
    onPasswordRecovery() {},
    async onBoot() { booted = true; },
    onSessionRejected() { rejections += 1; },
    onFailure() {},
  });
  const emit = (event: string) => (authListener as ((event: string, session: { user: User } | null) => void) | null)?.(event, null);
  emit("SIGNED_OUT");
  assert.equal(rejections, 0);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(booted, true);
  emit("SIGNED_OUT");
  assert.equal(rejections, 1);
  cleanup();
});

test("session lifecycle cold-starts offline from the persisted Supabase session", async () => {
  const user = { id: "trusted-device-account" } as User;
  let bootedUser: User | null = null;
  const supabase = {
    auth: {
      async getUser() { return { data: { user: null }, error: new Error("Failed to fetch") }; },
      async getSession() { return { data: { session: { user } }, error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    },
    from() { return {}; },
  } as unknown as SupabaseBrowserClient;

  const cleanup = startAuthenticatedWorkspaceSessionLifecycle({
    supabase,
    onUnavailable() {},
    onSignedOut() {},
    onRedirectError() {},
    onPasswordRecovery() {},
    async onBoot(nextUser) { bootedUser = nextUser; },
    onSessionRejected(error) { throw error; },
    onFailure(error) { throw error; },
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal((bootedUser as User | null)?.id, user.id);
  cleanup();
});

function sessionClient(user: User, confirm: () => Promise<{ data: { user: User | null }; error: unknown }>) {
  const calls: string[] = [];
  const supabase = {
    auth: {
      async getSession() { calls.push("getSession"); return { data: { session: { user } }, error: null }; },
      async getUser() { calls.push("getUser"); return confirm(); },
      async signOut(options: unknown) { calls.push(`signOut:${JSON.stringify(options)}`); return { error: null }; },
      onAuthStateChange() { return { data: { subscription: { unsubscribe() {} } } }; },
    },
    from() { return {}; },
  } as unknown as SupabaseBrowserClient;
  return { supabase, calls };
}

function lifecycle(supabase: SupabaseBrowserClient, events: string[]) {
  return startAuthenticatedWorkspaceSessionLifecycle({
    supabase,
    onUnavailable() { events.push("unavailable"); },
    onSignedOut() { events.push("signed-out"); },
    onRedirectError() { events.push("redirect-error"); },
    onPasswordRecovery() { events.push("recovery"); },
    async onBoot(user) { events.push(`boot:${user.id}`); },
    onSessionRejected(error) { events.push(`rejected:${error ? (error as Error).message : "null"}`); },
    onFailure(error) { events.push(`failure:${(error as Error).message}`); },
  });
}

test("session lifecycle starts the workspace from the persisted session while the server confirms it", async () => {
  const user = { id: "account-a" } as User;
  let confirmUser!: () => void;
  const { supabase, calls } = sessionClient(user, () => new Promise((resolve) => { confirmUser = () => resolve({ data: { user }, error: null }); }));
  const events: string[] = [];
  const cleanup = lifecycle(supabase, events);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(events, ["boot:account-a"], "Der Start wartet nicht auf die Serverbestätigung.");
  confirmUser();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(events, ["boot:account-a"]);
  assert.deepEqual(calls, ["getSession", "getUser"]);
  cleanup();
});

test("session lifecycle discards the start when the server rejects the persisted session", async () => {
  const user = { id: "account-a" } as User;
  const active =sessionClient(user, async () => ({ data: { user: null }, error: null }));
  const events: string[] = [];
  const cleanup = lifecycle(active.supabase, events);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(events, ["boot:account-a", "rejected:null"]);
  assert.ok(active.calls.includes('signOut:{"scope":"local"}'));
  cleanup();

  const failing = sessionClient(user, async () => ({ data: { user: null }, error: new Error("Serverfehler") }));
  const failingEvents: string[] = [];
  const stop = lifecycle(failing.supabase, failingEvents);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(failingEvents, ["boot:account-a", "rejected:Serverfehler"]);
  stop();
});
