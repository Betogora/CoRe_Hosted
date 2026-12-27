import assert from "node:assert/strict";
import test from "node:test";
import {
  createLocalE2ERuntimeEnvironment,
  createLocalPrivilegedTestEnvironment,
  isLocalSupabaseUrl,
  localSupabaseDatabaseContainer,
  parseSupabaseStatusEnvironment,
  provisionLocalE2EAccounts,
} from "../../../scripts/localE2EEnvironment.ts";
import { ensureLocalE2EAccount, loadE2EEnvironment } from "../../../tests/e2e/support/e2eEnvironment.ts";
import { clearAuthMailbox, extractAuthConfirmationUrl, waitForAuthEmail } from "../../../tests/e2e/support/authMailbox.ts";

test("parseSupabaseStatusEnvironment reads quoted Supabase CLI env output", () => {
  assert.deepEqual(
    parseSupabaseStatusEnvironment('API_URL="http://127.0.0.1:54321"\nPUBLISHABLE_KEY="sb_publishable_local"\n'),
    {
      API_URL: "http://127.0.0.1:54321",
      PUBLISHABLE_KEY: "sb_publishable_local",
    },
  );
});

test("parseSupabaseStatusEnvironment reads current Supabase CLI JSON output", () => {
  assert.deepEqual(
    parseSupabaseStatusEnvironment(
      JSON.stringify({
        API_URL: "http://127.0.0.1:54321",
        PUBLISHABLE_KEY: "sb_publishable_local",
        SERVICE_ROLE_KEY: "must-not-be-used-by-the-runner",
      }),
    ),
    {
      API_URL: "http://127.0.0.1:54321",
      PUBLISHABLE_KEY: "sb_publishable_local",
      SERVICE_ROLE_KEY: "must-not-be-used-by-the-runner",
    },
  );
});

test("localSupabaseDatabaseContainer folgt der project_id statt dem Checkout-Ordner", () => {
  assert.equal(localSupabaseDatabaseContainer('# Kommentar\nproject_id = "CoRe_Hosted"\n# project_id = "anderes"\n'), "supabase_db_CoRe_Hosted");
  assert.throws(() => localSupabaseDatabaseContainer("[api]\nport = 54321\n"), /project_id/);
});

test("isLocalSupabaseUrl only accepts loopback Supabase targets", () => {
  assert.equal(isLocalSupabaseUrl("http://127.0.0.1:54321"), true);
  assert.equal(isLocalSupabaseUrl("http://localhost:54321"), true);
  assert.equal(isLocalSupabaseUrl("http://[::1]:54321"), true);
  assert.equal(isLocalSupabaseUrl("https://project.supabase.co"), false);
});

test("createLocalE2ERuntimeEnvironment builds isolated non-secret local credentials", () => {
  const environment = createLocalE2ERuntimeEnvironment(
    {
      API_URL: "http://127.0.0.1:54321/",
      ANON_KEY: "local-anon-key",
      SERVICE_ROLE_KEY: "status-secret-must-not-be-forwarded",
      MAILPIT_URL: "http://127.0.0.1:54324/",
    },
    {
      PATH: "test-path",
      SUPABASE_ACCESS_TOKEN: "management-token-must-not-be-forwarded",
      SUPABASE_SERVICE_ROLE_KEY: "base-secret-must-not-be-forwarded",
    },
  );

  assert.equal(environment.VITE_SUPABASE_URL, "http://127.0.0.1:54321");
  assert.equal(environment.VITE_SUPABASE_PUBLISHABLE_KEY, "local-anon-key");
  assert.equal(environment.CORE_E2E_ALLOW_ACCOUNT_RESET, "true");
  assert.equal(environment.MAILPIT_URL, "http://127.0.0.1:54324");
// @ts-expect-error
  assert.match(environment.CORE_E2E_EMAIL, /@example\.com$/);
  assert.ok(environment);
// @ts-expect-error
  assert.ok(environment.CORE_E2E_PASSWORD.length >= 12);
// @ts-expect-error
  assert.match(environment.CORE_RLS_USER_B_EMAIL, /@example\.com$/);
  assert.ok(environment);
// @ts-expect-error
  assert.ok(environment.CORE_RLS_USER_B_PASSWORD.length >= 12);
  assert.equal(environment.PATH, "test-path");
  assert.equal("SERVICE_ROLE_KEY" in environment, false);
  assert.equal("SUPABASE_SERVICE_ROLE_KEY" in environment, false);
  assert.equal("SUPABASE_ACCESS_TOKEN" in environment, false);
});

test("createLocalE2ERuntimeEnvironment rejects hosted Mailpit targets", () => {
  assert.throws(
    () => createLocalE2ERuntimeEnvironment({
      API_URL: "http://127.0.0.1:54321",
      PUBLISHABLE_KEY: "local-key",
      MAILPIT_URL: "https://mail.example.com",
    }),
    /Mailpit-URL.*localhost/,
  );
});

test("createLocalE2ERuntimeEnvironment rejects hosted projects", () => {
  assert.throws(
    () =>
      createLocalE2ERuntimeEnvironment({
        API_URL: "https://project.supabase.co",
        PUBLISHABLE_KEY: "sb_publishable_hosted",
      }),
    /ausschließlich/,
  );
});

test("auth mailbox extracts encoded Supabase confirmation links", () => {
  assert.equal(
    extractAuthConfirmationUrl({
      HTML: '<a href="http://127.0.0.1:54321/auth/v1/verify?token=abc&amp;type=magiclink">Anmelden</a>',
    }),
    "http://127.0.0.1:54321/auth/v1/verify?token=abc&type=magiclink",
  );
});

test("auth mailbox polls by recipient and never accepts a hosted endpoint", async () => {
  const requests: string[] = [];
  const fetchMock = (async (input: string | URL | Request) => {
    const url = String(input);
    requests.push(url);
    if (url.includes("/api/v1/message/message-1")) {
      return new Response(JSON.stringify({ ID: "message-1", HTML: "http://127.0.0.1:54321/auth/v1/verify?token=abc" }), { status: 200 });
    }
    return new Response(JSON.stringify({
      messages: [{ ID: "message-1", Subject: "CoRe: Anmelden per Magic Link", To: [{ Address: "target@example.com" }] }],
    }), { status: 200 });
  }) as typeof fetch;

  const message = await waitForAuthEmail(
    "http://127.0.0.1:54324",
    { recipient: "target@example.com", subject: /Magic Link/ },
    fetchMock,
  );
  assert.equal(message.ID, "message-1");
  assert.equal(requests.length, 2);
  await assert.rejects(() => clearAuthMailbox("https://mail.example.com", fetchMock), /Loopback/);
});

test("createLocalPrivilegedTestEnvironment exposes the secret only for a loopback subprocess", () => {
  const environment = createLocalPrivilegedTestEnvironment({
    API_URL: "http://127.0.0.1:54321",
    PUBLISHABLE_KEY: "local-publishable",
    SECRET_KEY: "local-secret",
  });
  assert.equal(environment.SUPABASE_URL, "http://127.0.0.1:54321");
  assert.equal(environment.SUPABASE_SECRET_KEY, "local-secret");
  assert.equal("VITE_SUPABASE_SECRET_KEY" in environment, false);
  assert.throws(() => createLocalPrivilegedTestEnvironment({
    API_URL: "https://project.supabase.co",
    PUBLISHABLE_KEY: "hosted-publishable",
    SECRET_KEY: "hosted-secret",
  }), /ausschließlich|ausschlieÃŸlich/);
});

function withE2EProcessEnvironment(values: Record<string, string>, run: () => void) {
  const names = [
    "VITE_SUPABASE_URL",
    "VITE_SUPABASE_PUBLISHABLE_KEY",
    "CORE_E2E_EMAIL",
    "CORE_E2E_PASSWORD",
    "CORE_E2E_ALLOW_ACCOUNT_RESET",
    "CORE_HOSTED_BASE_URL",
    "CORE_E2E_HOSTED_RUN",
  ];
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, {
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    CORE_E2E_EMAIL: "e2e@example.com",
    CORE_E2E_PASSWORD: "e2e-password",
    CORE_E2E_ALLOW_ACCOUNT_RESET: "true",
    ...values,
  });
  for (const name of ["CORE_HOSTED_BASE_URL", "CORE_E2E_HOSTED_RUN"]) if (!(name in values)) delete process.env[name];
  try {
    run();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

test("loadE2EEnvironment accepts a loopback Supabase project", () => {
  withE2EProcessEnvironment({ VITE_SUPABASE_URL: "http://127.0.0.1:54321" }, () => {
    assert.equal(loadE2EEnvironment().supabaseUrl, "http://127.0.0.1:54321");
  });
});

test("loadE2EEnvironment rejects a remote Supabase project before any request", () => {
  withE2EProcessEnvironment({ VITE_SUPABASE_URL: "https://project.supabase.co" }, () => {
    assert.throws(() => loadE2EEnvironment(), /nur gegen lokales Supabase/);
  });
});

test("loadE2EEnvironment allows a remote project only for the hosted smoke", () => {
  withE2EProcessEnvironment(
    { VITE_SUPABASE_URL: "https://project.supabase.co", CORE_E2E_HOSTED_RUN: "https://core.example.com/" },
    () => {
      assert.equal(loadE2EEnvironment().supabaseUrl, "https://project.supabase.co");
    },
  );
});

test("a hosted base URL left in the shell does not unlock a remote project for the local suite", () => {
  withE2EProcessEnvironment(
    { VITE_SUPABASE_URL: "https://project.supabase.co", CORE_HOSTED_BASE_URL: "https://core.example.com" },
    () => {
      assert.throws(() => loadE2EEnvironment(), /nur gegen lokales Supabase/);
    },
  );
});

test("ensureLocalE2EAccount never creates accounts on hosted projects", async () => {
  let factoryCalls = 0;
  const created = await ensureLocalE2EAccount(
    {
      supabaseUrl: "https://project.supabase.co",
      publishableKey: "sb_publishable_hosted",
      email: "test@example.com",
      password: "password",
    },
// @ts-expect-error
    () => {
      factoryCalls += 1;
      return {};
    },
  );

  assert.equal(created, false);
  assert.equal(factoryCalls, 0);
});

test("ensureLocalE2EAccount creates and verifies a missing loopback account", async () => {
  let signInCalls = 0;
  let signUpCalls = 0;
  let signOutCalls = 0;
  let disposeCalls = 0;
  const client = {
    auth: {
      async signInWithPassword() {
        signInCalls += 1;
        return signInCalls === 1 ? { error: new Error("missing") } : { error: null };
      },
      async signUp() {
        signUpCalls += 1;
        return { error: null };
      },
      async signOut() {
        signOutCalls += 1;
      },
      dispose() {
        disposeCalls += 1;
      },
    },
  };

  const created = await ensureLocalE2EAccount(
    {
      supabaseUrl: "http://127.0.0.1:54321",
      publishableKey: "local-key",
      email: "core-e2e-local@example.com",
      password: "local-password",
    },
// @ts-expect-error
    () => client,
  );

  assert.equal(created, true);
  assert.equal(signInCalls, 2);
  assert.equal(signUpCalls, 1);
  assert.equal(signOutCalls, 2);
  assert.equal(disposeCalls, 1);
});

test("provisionLocalE2EAccounts keeps the local secret inside the admin client", async () => {
  const updates: any[] = [];
  const creates: any[] = [];
  const deletes: any[] = [];
  let factoryInput: any = null;
  const client = {
    auth: {
      admin: {
        async listUsers() {
          return {
            data: {
              users: [
                { id: "existing-main", email: "core-e2e-local@example.com" },
                { id: "stale-signup", email: "core-auth-signup-local@example.com" },
              ],
            },
            error: null,
          };
        },
        async updateUserById(id: string, input: any) {
          updates.push({ id, input });
          return { data: {}, error: null };
        },
        async createUser(input: any) {
          creates.push(input);
          return { data: {}, error: null };
        },
        async deleteUser(id: string) {
          deletes.push(id);
          return { data: {}, error: null };
        },
      },
      dispose() {},
    },
  };

  await provisionLocalE2EAccounts(
    { SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SECRET_KEY: "local-secret" },
    ((url: any, secret: any, options: any) => {
      factoryInput = { url, secret, options };
      return client;
    }) as any,
  );

  assert.equal(factoryInput.url, "http://127.0.0.1:54321");
  assert.equal(factoryInput.secret, "local-secret");
  assert.deepEqual(deletes, ["stale-signup"]);
  assert.equal(updates[0].id, "existing-main");
  assert.equal(updates[0].input.email_confirm, true);
  assert.equal(creates.length, 6);
  assert.ok(creates.some(({ email }) => email === "core-e2e-local-worker-2@example.com"), "der zweite Worker hat ein eigenes Konto");
  assert.equal(JSON.stringify([...updates, ...creates]).includes("local-secret"), false);
});
