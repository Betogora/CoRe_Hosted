import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test as setup } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { hasSupabaseAuthStorage, readSyncDeviceId, resetTestAccount, sanitizeStorageState } from "./support/appState.ts";
import { authStatePathFor, ensureLocalE2EAccount, hostedE2EEntryPath, loadE2EEnvironment } from "./support/e2eEnvironment.ts";
import { stableId } from "#core/ids.ts";

async function readRegisteredDevices(environment: { supabaseUrl: any; publishableKey: any; email: any; password: any; }) {
  const client = createClient(environment.supabaseUrl, environment.publishableKey, {
    global: { headers: CORE_API_HEADERS },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  const { error: signInError } = await client.auth.signInWithPassword({ email: environment.email, password: environment.password });
  if (signInError) throw new Error(`Die Geräte-Registrierung konnte nicht geprüft werden: ${signInError.message}`);

  try {
    const { data, error } = await client
      .from("sync_devices")
      .select("id, label, user_agent, last_seen_at, created_at")
      .order("created_at", { ascending: true });
    if (error) throw new Error(`Registrierte E2E-Geräte konnten nicht gelesen werden: ${error.message}`);
    return data ?? [];
  } finally {
    await client.auth.signOut({ scope: "local" }).catch(() => undefined);
    client.auth.dispose?.();
  }
}

for (let worker = 0; worker < Number(process.env.CORE_E2E_WORKERS ?? 1); worker += 1) setup(`dedizierten Testaccount ${worker + 1} zurücksetzen und Auth-Session speichern`, async ({ page }: any) => {
  // Der erste Aufruf transformiert alle Module des frisch gestarteten Vite-Servers.
  setup.setTimeout(60_000);
  const environment = loadE2EEnvironment(worker);
  await ensureLocalE2EAccount(environment);
  await resetTestAccount(environment);

  await page.goto(hostedE2EEntryPath());
  await expect(page.getByRole("heading", { name: "Login" })).toBeVisible();
  await page.getByLabel("E-Mail").fill(environment.email);
  await page.getByLabel("Passwort", { exact: true }).fill(environment.password);
  await page.locator("form").getByRole("button", { name: "Anmelden", exact: true }).click();

  await expect(page.getByRole("navigation", { name: /Hauptmen/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("navigation", { name: /Hauptmen/ }).getByRole("button", { name: "Lernen" }).click();
  // Auch der Lernen-Chunk wird hier zum ersten Mal transformiert.
  await expect(page.getByTestId(`learn-deck-row-${stableId("deck_world_capitals")}`)).toContainText("Welt-Hauptstädte", { timeout: 30_000 });

  const syncDeviceId = await readSyncDeviceId(page);
  const devicesAfterLogin = await readRegisteredDevices(environment);
  expect(devicesAfterLogin).toHaveLength(1);
  expect(devicesAfterLogin[0]).toMatchObject({ id: syncDeviceId });
  expect(devicesAfterLogin[0].label).not.toBe("");
  expect(devicesAfterLogin[0].user_agent).not.toBe("");
  expect(Date.parse(devicesAfterLogin[0].last_seen_at)).not.toBeNaN();
  expect(Date.parse(devicesAfterLogin[0].created_at)).not.toBeNaN();

  await page.reload();
  await expect(page.getByRole("navigation", { name: /Hauptmen/ })).toBeVisible({ timeout: 30_000 });
  expect(await readSyncDeviceId(page)).toBe(syncDeviceId);
  const devicesAfterReload = await readRegisteredDevices(environment);
  expect(devicesAfterReload).toHaveLength(1);
  expect(devicesAfterReload[0].id).toBe(syncDeviceId);
  expect(devicesAfterReload[0].created_at).toBe(devicesAfterLogin[0].created_at);
  expect(Date.parse(devicesAfterReload[0].last_seen_at)).toBeGreaterThanOrEqual(Date.parse(devicesAfterLogin[0].last_seen_at));

  const storageState = sanitizeStorageState(await page.context().storageState());
  expect(hasSupabaseAuthStorage(storageState)).toBe(true);
  expect(storageState.origins.flatMap((origin: { localStorage: any; }) => origin.localStorage ?? []).some(({ name }: any) => name.startsWith("core."))).toBe(false);

  const statePath = authStatePathFor(worker);
  await mkdir(path.dirname(statePath), { recursive: true });
  await writeFile(statePath, `${JSON.stringify(storageState, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
});
