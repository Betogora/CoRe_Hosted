import { expect, test, type Page } from "@playwright/test";
import { loadEnv } from "vite";
import { openNavigationMenuItem } from "./support/navigationMenu.ts";

const UNCONFIGURED_APP_URL = "http://127.0.0.1:5191/";
const E2E_USER_ID = "00000000-0000-4000-8000-000000000099";

function getConfiguredSupabaseUrl() {
  const environment = { ...loadEnv("e2e", process.cwd(), ""), ...process.env };
  const value = String(environment.VITE_SUPABASE_URL ?? "").trim();
  if (!value) throw new Error("Auth-Resilience-Smokes benötigen für den konfigurierten App-Server eine Supabase-URL.");
  return value.replace(/\/$/, "");
}

function toBase64Url(value: { alg?: string; typ?: string; sub?: string; iat?: number; exp?: number; id?: string; aud?: string; role?: string; email?: string; }) {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function createCachedSession() {
  const now = Math.floor(Date.now() / 1000);
  const user = {
    id: E2E_USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email: "session-test@core.invalid",
  };
  const accessToken = [
    toBase64Url({ alg: "HS256", typ: "JWT" }),
    toBase64Url({ ...user, sub: user.id, iat: now, exp: now + 3_600 }),
    "e2e-signature",
  ].join(".");

  return {
    access_token: accessToken,
    token_type: "bearer",
    expires_in: 3_600,
    expires_at: now + 3_600,
    refresh_token: "e2e-refresh-token",
    user,
  };
}

async function installCachedSession(page: Page, supabaseUrl: string|URL) {
  const projectRef = new URL(supabaseUrl).hostname.split(".")[0];
  await page.addInitScript(
    ({ storageKey, session }: any) => localStorage.setItem(storageKey, JSON.stringify(session)),
    {
      storageKey: `sb-${projectRef}-auth-token`,
      session: createCachedSession(),
    },
  );
}

test("missing Supabase configuration stays behind a disabled login gate", async ({ page }: any) => {
  await page.goto(UNCONFIGURED_APP_URL);

  await expect(page.getByRole("heading", { name: "Login" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Die Anmeldung ist hier noch nicht eingerichtet.");
  await expect(page.locator("form").getByRole("button", { name: "Anmelden", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Magic Link", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: /Hauptmen/ })).toHaveCount(0);
});

test("offline Supabase start without a local baseline never shows an empty account", async ({ page }: any) => {
  const supabaseUrl = getConfiguredSupabaseUrl();
  await installCachedSession(page, supabaseUrl);
  await page.route(`${supabaseUrl}/**`, (route: any) => route.abort("internetdisconnected"));

  await page.goto("/");

  await expect(page.getByRole("status")).toHaveText("Deine Daten laden hier nicht. Versuche es erneut.");
  await expect(page.getByRole("button", { name: "Erneut versuchen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Login" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: /Hauptmen/ })).toHaveCount(0);
});

test("expired Supabase session returns to login with reauthentication guidance", async ({ page }: any) => {
  const supabaseUrl = getConfiguredSupabaseUrl();
  await installCachedSession(page, supabaseUrl);
  await page.route(`${supabaseUrl}/auth/v1/user`, async (route: any) => {
    await route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        code: "session_expired",
        message: "Session expired",
      }),
    });
  });

  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Login" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Deine Anmeldung ist abgelaufen. Melde dich neu an.");
  await expect(page.getByRole("navigation", { name: /Hauptmen/ })).toHaveCount(0);
});

/** A cloud with one empty account whose provider answers at once with `answer`, the fragment it sends back to the app. */
async function mockProviderAccount(page: Page, provider: "google" | "apple", answer: (signIns: number) => string) {
  const supabaseUrl = getConfiguredSupabaseUrl();
  const signedIn = createCachedSession(), calls: string[] = [];
  let signIns = 0;
  const account = () => ({
    ...signedIn.user, email: "x7k2p9@privaterelay.appleid.com", last_sign_in_at: new Date(Date.UTC(2026, 0, 1, 8, signIns)).toISOString(),
    app_metadata: { provider, providers: [provider] }, user_metadata: {}, identities: [], created_at: "2026-01-01T08:00:00Z",
  });
  await page.route(`${supabaseUrl}/**`, async (route) => {
    const request = route.request(), url = new URL(request.url());
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "Content-Range", "Content-Range": "*/3" };
    const json = (body: unknown) => route.fulfill({ status: 200, headers, contentType: "application/json", body: JSON.stringify(body) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.pathname === "/auth/v1/authorize") {
      calls.push(`authorize:${url.searchParams.get("provider")}`);
      return route.fulfill({ status: 302, headers: { Location: `${url.searchParams.get("redirect_to")}#${answer(++signIns)}` } });
    }
    if (url.pathname === "/auth/v1/user") return json(account());
    if (url.pathname === "/rest/v1/profiles" && request.method() === "POST") calls.push(`profile:${JSON.stringify(request.postDataJSON().display_name)}`);
    if (url.pathname === "/rest/v1/rpc/get_account_bootstrap") return json({ profile: null, decks: [], nextCursor: "", hasMore: false, confirmedEmpty: true, conflictCount: 0, serverCatalogCursor: 0 });
    if (url.pathname === "/rest/v1/rpc/delete_own_account") calls.push("delete");
    return json([]);
  });
  await page.route("**/api/auth/apple-revoke", (route) => {
    calls.push(`revoke:${route.request().postDataJSON().token}`);
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ revoked: true }) });
  });
  const session = `access_token=${signedIn.access_token}&refresh_token=r&expires_in=3600&token_type=bearer&provider_token=kurz&provider_refresh_token=apple-token`;
  return { calls, session };
}

async function openAccountDeletion(page: Page) {
  await openNavigationMenuItem(page, "Einstellungen");
  await page.getByRole("button", { name: "Löschen", exact: true }).click();
  const dialog = page.getByTestId("account-deletion");
  await dialog.getByRole("button", { name: "Weiter" }).click();
  return dialog;
}

test("an account from Apple signs in without a name and is deleted after a new sign-in instead of a password", async ({ page }) => {
  const cloud = await mockProviderAccount(page, "apple", () => cloud.session);
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Apple anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Willkommen bei CoRe" })).toBeVisible();
  await expect.poll(() => cloud.calls).toEqual(["authorize:apple", 'profile:""']);

  const dialog = await openAccountDeletion(page);
  await expect(dialog.getByLabel(/^Passwort/)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Mit Apple anmelden" }).click();
  await expect(dialog.getByRole("button", { name: "Abbrechen" })).toBeFocused();
  expect(cloud.calls).not.toContain("delete");
  await dialog.getByRole("button", { name: "Endgültig löschen" }).click();
  await expect(page.getByText("Dein Konto ist gelöscht.", { exact: true })).toBeVisible();
  expect(cloud.calls.slice(-2)).toEqual(["delete", "revoke:apple-token"]);
});

test("a cancelled provider sign-in returns to the login, a cancelled confirmation to the open account", async ({ page }) => {
  const cancelled = "error=access_denied&error_description=The+user+denied+the+request";
  const cloud = await mockProviderAccount(page, "google", (signIns) => signIns === 2 ? cloud.session : cancelled);
  await page.goto("/");
  await page.getByRole("button", { name: "Mit Google anmelden" }).click();
  await expect(page.getByRole("alert")).toHaveText("Die Anmeldung wurde abgebrochen.");
  await page.getByRole("button", { name: "Mit Google anmelden" }).click();
  await expect(page.getByRole("heading", { name: "Willkommen bei CoRe" })).toBeVisible();

  const dialog = await openAccountDeletion(page);
  await dialog.getByRole("button", { name: "Mit Google anmelden" }).click();
  await expect(page.getByText("Abgebrochen. Dein Konto bleibt bestehen.")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(cloud.calls).not.toContain("delete");
});
