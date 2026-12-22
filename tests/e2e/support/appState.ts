import { test, type Page } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { stableId } from "../../../src/coreModel.ts";
import { createCoreRepository } from "../../../src/coreRepository.ts";
import { createWorldCapitalsSeed } from "../../../src/fixtures/worldCapitals.ts";
import type { Deck, Note } from "../../../src/coreTypes.ts";
import { loadE2EEnvironment } from "./e2eEnvironment.ts";
import { seedAccountState } from "../../support/seedAccountState.ts";

const CORE_STORAGE_PREFIX = "core.";
const ACCOUNT_DATABASE_PREFIX = "core.workspace.entities.v5.";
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

  await page.evaluate(async (databasePrefix: string) => {
    const databases = await indexedDB.databases();
    const names = databases.map(({ name }) => name).filter((name): name is string => Boolean(name?.startsWith(databasePrefix)));
    for (const name of names) {
      const database = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("E2E-Accountdatenbank konnte nicht geöffnet werden."));
      });
      const stores = [...database.objectStoreNames];
      if (stores.length) {
        const transaction = database.transaction(stores, "readwrite");
        for (const store of stores) transaction.objectStore(store).clear();
        await new Promise<void>((resolve, reject) => {
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error ?? new Error("E2E-Accountdatenbank konnte nicht geleert werden."));
          transaction.onabort = () => reject(transaction.error ?? new Error("E2E-Accountdatenbank-Reset wurde abgebrochen."));
        });
      }
      database.close();
    }
  }, ACCOUNT_DATABASE_PREFIX);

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

export async function readActiveAccountState(page: Page) {
  return page.evaluate(async (databasePrefix: string) => {
    const databases = await indexedDB.databases();
    const names = databases.map(({ name }) => name).filter((name): name is string => Boolean(name?.startsWith(databasePrefix)));
    if (names.length !== 1) throw new Error(`Erwartete genau eine accountgebundene CoRe-Datenbank, gefunden: ${names.length}.`);
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(names[0]);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("E2E-Accountdatenbank konnte nicht geöffnet werden."));
    });
    const readAll = <T,>(store: string) => new Promise<T[]>((resolve, reject) => {
      const request = database.transaction(store, "readonly").objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error(`E2E-Store ${store} konnte nicht gelesen werden.`));
    });
    try {
      const [metaRows, deckRows, noteRows, catalogRows, cardRows, variantRows, reviewEvents, noteTypeSources, noteSources, syncRows] = await Promise.all([
        readAll<any>("meta"),
        readAll<any>("decks"),
        readAll<any>("notes"),
        readAll<any>("cardCatalog"),
        readAll<any>("cards"),
        readAll<any>("variants"),
        readAll<any>("reviewEvents"),
        readAll<any>("noteTypeSources"),
        readAll<any>("noteSources"),
        readAll<any>("syncMetadata"),
      ]);
      const meta = new Map(metaRows.map((row) => [row.key, row.value]));
      const sync = new Map(syncRows.map((row) => [row.key, row.value]));
      const notesById = new Map(noteRows.map((note) => [note.id, note]));
      const variantsByCard = new Map<string, any[]>();
      for (const { deckId: _deckId, activeForSummary: _active, ...variant } of variantRows) {
        variantsByCard.set(variant.cardId, [...(variantsByCard.get(variant.cardId) ?? []), variant]);
      }
      const cardsByDeck = new Map<string, any[]>();
      for (const catalog of catalogRows) {
        const placeholder = {
          id: catalog.id,
          deckId: catalog.deckId,
          noteId: catalog.noteId,
          frontPreview: catalog.frontPreview,
          variants: [],
          status: catalog.reviewable === 1 ? "active" : "suspended",
          note: notesById.get(catalog.noteId) ?? null,
          catalogOnly: true,
        };
        cardsByDeck.set(catalog.deckId, [...(cardsByDeck.get(catalog.deckId) ?? []), placeholder]);
      }
      for (const card of cardRows) {
        const hydrated = { ...card, variants: variantsByCard.get(card.id) ?? [], note: notesById.get(card.noteId) ?? null };
        const existing = cardsByDeck.get(card.deckId) ?? [];
        cardsByDeck.set(card.deckId, [...existing.filter((candidate) => candidate.id !== card.id), hydrated]);
      }
      const reviewsByDeck = new Map<string, any[]>();
      for (const event of reviewEvents) reviewsByDeck.set(event.deckId, [...(reviewsByDeck.get(event.deckId) ?? []), event]);
      return {
        version: 6,
        profile: meta.get("profile"),
        updatedAt: meta.get("updatedAt"),
        notes: noteRows,
        decks: deckRows.map((deck) => ({ ...deck, cards: cardsByDeck.get(deck.id) ?? [], reviewEvents: reviewsByDeck.get(deck.id) ?? [] })),
        noteTypeSources,
        noteSources,
        cloudTombstones: sync.get("cloudTombstones") ?? [],
      };
    } finally {
      database.close();
    }
  }, ACCOUNT_DATABASE_PREFIX);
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
