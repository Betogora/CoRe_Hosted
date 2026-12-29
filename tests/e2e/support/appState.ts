import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { CORE_API_HEADERS } from "#core/coreApi.ts";
import { stableId } from "#core/ids.ts";
import { createCoreRepository } from "#core/coreRepository.ts";
import { createWorldCapitalsSeed } from "#web/fixtures/worldCapitals.ts";
import type { Deck, Note } from "#core/coreTypes.ts";
import { loadE2EEnvironment } from "./e2eEnvironment.ts";
import { seedAccountState } from "../../support/seedAccountState.ts";

const CORE_STORAGE_PREFIX = "core.";
const ACCOUNT_FILE = /^core-v\d+-(.+)\.db$/;
const SYNC_DEVICE_STORAGE_KEY = "core.syncDevice.v2";

function isSupabaseAuthStorageKey(key: string) {
  return key.startsWith("sb-") && key.endsWith("-auth-token");
}

function createE2ESeedState(email: string) {
  const seedState = { ...createCoreRepository().getState(), ...createWorldCapitalsSeed() };
  return {
    ...seedState,
    decks: seedState.decks.map((deck: Deck) => ({ ...deck, reviewEvents: [] })),
    profile: { ...seedState.profile, email, displayName: "CoRe E2E", onboardingComplete: true },
    updatedAt: new Date().toISOString(),
  };
}

const signedInClients = new Map<string, Promise<{ client: SupabaseClient; userId: string; expiresAt: number }>>();

// One sign-in per worker and account: a password sign-in costs more than the reset queries behind it.
export async function signedInTestClient(account: { supabaseUrl: string; publishableKey: string; email: string; password: string } = loadE2EEnvironment()) {
  const key = `${account.supabaseUrl}|${account.email}`;
  const cached = await signedInClients.get(key)?.catch(() => null);
  if (cached && cached.expiresAt - 60 > Date.now() / 1000) return cached;
  const pending = (async () => {
    const client = createClient(account.supabaseUrl, account.publishableKey, {
      global: { headers: CORE_API_HEADERS },
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    });
    const { data, error } = await client.auth.signInWithPassword({ email: account.email, password: account.password });
    if (error || !data.user || !data.session) throw new Error(`Der dedizierte E2E-Testaccount konnte nicht angemeldet werden: ${error?.message ?? "kein Nutzer"}`);
    return { client, userId: data.user.id, expiresAt: data.session.expires_at ?? 0 };
  })();
  signedInClients.set(key, pending);
  return pending;
}

export async function resetTestAccount(environment = loadE2EEnvironment(), additional: { decks?: Deck[]; notes?: Note[] } = {}) {
  const { client, userId } = await signedInTestClient(environment);
  const { data: mediaRows, error: mediaReadError } = await client.from("media_files").select("storage_path").eq("user_id", userId);
  if (mediaReadError) throw new Error(`E2E-Medienreferenzen konnten nicht gelesen werden: ${mediaReadError.message}`);
  const { error: mediaDeleteError } = await client.from("media_files").delete().eq("user_id", userId);
  if (mediaDeleteError) throw new Error(`E2E-Medienreferenzen konnten nicht zurückgesetzt werden: ${mediaDeleteError.message}`);
  const mediaPaths = (mediaRows ?? []).map((row) => row.storage_path);
  if (mediaPaths.length) {
    const { error: mediaObjectError } = await client.storage.from("core-media").remove(mediaPaths);
    if (mediaObjectError) throw new Error(`E2E-Medienobjekte konnten nicht zurückgesetzt werden: ${mediaObjectError.message}`);
  }
  const { error: conflictCleanupError } = await client.from("sync_conflicts").delete().eq("user_id", userId);
  if (conflictCleanupError) throw new Error(`E2E-Synchronisierungskonflikte konnten nicht zurückgesetzt werden: ${conflictCleanupError.message}`);
  const { error: deviceCleanupError } = await client.from("sync_devices").delete().eq("user_id", userId);
  if (deviceCleanupError) throw new Error(`Registrierte E2E-Geräte konnten nicht zurückgesetzt werden: ${deviceCleanupError.message}`);
  // Every other test creates with AI; only the plan's own test starts below that.
  const { error: planError } = await client.rpc("choose_ai_plan", { p_plan: "pro" });
  if (planError) throw new Error(`Der E2E-Tarif konnte nicht gesetzt werden: ${planError.message}`);
  const seedState = createE2ESeedState(environment.email);
  await seedAccountState(client, {
    ...seedState,
    decks: [...seedState.decks, ...(additional.decks ?? [])],
    notes: [...seedState.notes, ...(additional.notes ?? [])],
  }, stableId("e2e-test-reset"));
}

export async function resetToFreshLocalState(page: Page, options: { path?: string; resetCloud?: boolean; waitForCloud?: boolean; additionalDecks?: Deck[]; additionalNotes?: Note[] } = {}) {
  await page.goto("/favicon.svg");
  if (options.resetCloud !== false) await resetTestAccount(loadE2EEnvironment(), { decks: options.additionalDecks, notes: options.additionalNotes });

  const authKeyBefore = await page.evaluate(() =>
    Object.keys(localStorage).find((key) => key.startsWith("sb-") && key.endsWith("-auth-token")) ?? null,
  );
  if (!authKeyBefore) throw new Error("Die authentifizierte Playwright-Session fehlt vor dem App-State-Reset.");

  const syncDeviceIdBefore = await page.evaluate((key: string) => localStorage.getItem(key), SYNC_DEVICE_STORAGE_KEY);

  await page.evaluate(({ prefix, syncDeviceKey }: any) => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix) && key !== syncDeviceKey) localStorage.removeItem(key);
    }
  }, { prefix: CORE_STORAGE_PREFIX, syncDeviceKey: SYNC_DEVICE_STORAGE_KEY });

  const preservedCoreStorage = await page.evaluate(({ prefix, syncDeviceKey }: any) => ({
    keys: Object.keys(localStorage).filter((key) => key.startsWith(prefix)).sort(),
    syncDeviceId: localStorage.getItem(syncDeviceKey),
  }), { prefix: CORE_STORAGE_PREFIX, syncDeviceKey: SYNC_DEVICE_STORAGE_KEY });
  if (preservedCoreStorage.keys.some((key: string) => key !== SYNC_DEVICE_STORAGE_KEY)) {
    throw new Error(`Der App-State-Reset hat unerwartete CoRe-Schlüssel bewahrt: ${preservedCoreStorage.keys.join(", ")}.`);
  }
  if (preservedCoreStorage.syncDeviceId !== syncDeviceIdBefore) {
    throw new Error("Der App-State-Reset hat die stabile Geräte-ID verändert.");
  }

  // The worker of the page just left may still hold the files for a moment.
  await test.expect.poll(() => page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const files: string[] = [];
    for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) files.push(name);
    return (await Promise.allSettled(files.filter((name) => name.startsWith("core-")).map((name) => root.removeEntry(name)))).filter(({ status }) => status === "rejected").length;
  }), "alte Accountdatenbanken sind gelöscht").toBe(0);

  const authKeyAfter = await page.evaluate(() =>
    Object.keys(localStorage).find((key) => key.startsWith("sb-") && key.endsWith("-auth-token")) ?? null,
  );
  if (authKeyAfter !== authKeyBefore) throw new Error("Der App-State-Reset hat die Supabase-Session verändert.");

  await openSynchronizedApp(page, options.path ?? "/", options.waitForCloud !== false);
  const syncDeviceId = await page.evaluate((key: string) => localStorage.getItem(key), SYNC_DEVICE_STORAGE_KEY);
  if (syncDeviceIdBefore && syncDeviceId !== syncDeviceIdBefore) throw new Error("Der App-State-Reset hat die stabile Geräte-ID verändert.");

  return { authStorageKey: authKeyAfter, syncDeviceId };
}

async function openSynchronizedApp(page: Page, path: string, waitForCloud = true) {
  // The app prepares variants for the next cards by itself. This unusable answer changes no card and logs no browser
  // error; a test about variants answers with `page.route`, which goes first.
  await page.context().route("**/api/ai/card-variant", (route) => route.fulfill({ json: {} }));
  await page.goto(path);
  await page.locator('[data-app-navigation="true"]:visible').first().waitFor({ state: "visible" });
  if (waitForCloud) {
    await page.locator('[data-navigation-utilities="true"][data-sync-status="saved"]:visible')
      .waitFor({ state: "visible", timeout: 20_000 });
  }
}

/** After a failure Playwright starts a new worker, whose first `freshPage` resets again. */
export function shareFreshLocalState() {
  let page!: Page;
  let reset = false;
  // Keeps the block on one worker, whose other tests would reset the account in between.
  test.describe.configure({ mode: "default" });
  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });
  test.afterAll(async () => {
    await page.close();
  });
  return async function freshPage(path = "/") {
    const viewport = test.info().project.use.viewport;
    if (viewport) await page.setViewportSize(viewport);
    if (reset) await openSynchronizedApp(page, path);
    else await resetToFreshLocalState(page, { path });
    reset = true;
    return page;
  };
}

export async function readSyncDeviceId(page: Page) {
  const syncDeviceId = await page.evaluate((key: string) => localStorage.getItem(key), SYNC_DEVICE_STORAGE_KEY);
  if (!syncDeviceId) throw new Error("Die stabile Geräte-ID fehlt im Browser-Storage.");
  return syncDeviceId;
}

/**
 * Reads the database file as it stands on the device, without going through the app. It takes the file's lock like
 * another tab, so no transaction is under way, and reads until writes the app has just started have arrived.
 */
async function readAccountFile(page: Page) {
  const { names, bytes } = await page.evaluate(async (pattern) => {
    const root = await navigator.storage.getDirectory();
    const names: string[] = [];
    // A new device shows its start screen before the worker has created the file.
    for (const deadline = Date.now() + 10_000; !names.length && Date.now() < deadline; await new Promise((resolve) => setTimeout(resolve, 50))) {
      for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) if (new RegExp(pattern).test(name)) names.push(name);
    }
    if (names.length !== 1) return { names, bytes: "" };
    const file = await root.getFileHandle(names[0]);
    const lockName = `ahp:/${names[0]}`;
    const read = async () => {
      const channel = new BroadcastChannel(lockName);
      const asking = setInterval(() => channel.postMessage(null), 20);
      try {
        return await navigator.locks.request(lockName, async () => new Uint8Array(await (await file.getFile()).arrayBuffer()));
      } finally {
        clearInterval(asking);
        channel.close();
      }
    };
    let content = await read();
    for (let settled = false; !settled;) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const next = await read();
      settled = next.length > 0 && next.length === content.length && next.every((byte, index) => byte === content[index]);
      content = next;
    }
    let binary = "";
    for (let start = 0; start < content.length; start += 0x8000) binary += String.fromCharCode(...content.subarray(start, start + 0x8000));
    return { names, bytes: btoa(binary) };
  }, ACCOUNT_FILE.source);
  if (names.length !== 1) throw new Error(`Erwartete genau eine accountgebundene CoRe-Datenbank, gefunden: ${names.length}.`);
  return { userId: ACCOUNT_FILE.exec(names[0])![1], bytes: Buffer.from(bytes, "base64") };
}

export const readActiveUserId = async (page: Page) => (await readAccountFile(page)).userId;

export async function readActiveAccountState(page: Page) {
  const directory = mkdtempSync(join(tmpdir(), "core-e2e-"));
  const path = join(directory, "account.db");
  writeFileSync(path, (await readAccountFile(page)).bytes);
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    const rows = (sql: string) => database.prepare(sql).all() as Array<Record<string, any>>;
    const bodies = (table: string) => rows(`SELECT body FROM ${table} WHERE body IS NOT NULL`).map(({ body }) => JSON.parse(body));
    const meta = new Map(rows("SELECT key, value FROM meta").map(({ key, value }) => [key, JSON.parse(value)]));
    const notes = bodies("notes");
    const notesById = new Map(notes.map((note) => [note.id, note]));
    const variants = bodies("variants");
    const reviewEvents = bodies("review_events");
    const cards = rows("SELECT c.id, c.deck_id, c.note_id, c.reviewable, c.body, n.preview FROM cards c LEFT JOIN notes n ON n.id = c.note_id").map((row) => ({
      ...(row.body
        ? { ...JSON.parse(row.body), variants: variants.filter((variant) => variant.cardId === row.id) }
        : { id: row.id, deckId: row.deck_id, noteId: row.note_id, frontPreview: row.preview, variants: [], status: row.reviewable ? "active" : "suspended", catalogOnly: true }),
      note: notesById.get(row.note_id) ?? null,
    }));
    return {
      version: 6,
      profile: meta.get("profile"),
      updatedAt: meta.get("updatedAt"),
      notes,
      decks: bodies("decks").map((deck) => ({
        ...deck,
        cards: cards.filter((card) => card.deckId === deck.id),
        reviewEvents: reviewEvents.filter((event) => event.deckId === deck.id),
      })),
      noteTypeSources: bodies("note_type_sources"),
      noteSources: bodies("note_sources"),
    };
  } finally {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

export function sanitizeStorageState(storageState: { cookies?: { name: string; value: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean; sameSite: "Strict"|"Lax"|"None"; }[]; origins: any; }) {
  return {
    ...storageState,
    origins: (storageState.origins ?? []).map((origin: { localStorage: any; }) => ({
      ...origin,
      localStorage: (origin.localStorage ?? []).filter(({ name }: any) => !name.startsWith(CORE_STORAGE_PREFIX)),
    })),
  };
}

export function hasSupabaseAuthStorage(storageState: { origins: any; }) {
  return (storageState.origins ?? []).some((origin: { localStorage: any; }) => (origin.localStorage ?? []).some(({ name }: any) => isSupabaseAuthStorageKey(name)));
}
