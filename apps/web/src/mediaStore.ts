import * as v from "valibot";
import { sha1DigestHex } from "#core/sha1.ts";
import { classifyMediaError, mapWithConcurrency, MEDIA_RELEASE_PAGE_SIZE, releaseUnreferencedMedia, signMediaUrls, uploadMediaFiles, type CloudMediaControl, type MediaFailureKind } from "#data/cloudMediaStore.ts";
import type { OfflineMediaManifestEntry } from "#core/workspaceReplica.ts";
import { isOnline } from "#core/host.ts";

// One cached file per account and SHA-1.
const DB_NAME = "core-media-store.v3";
const DB_VERSION = 1;
const ASSET_STORE = "assets";
const QUEUE_STORE = "upload_queue";
const CLOUD_MEDIA_DOWNLOAD_CONCURRENCY = 4;
const SIGNED_MEDIA_FETCH_OPTIONS: RequestInit = { credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" };
const SHA1_PATTERN = /^[a-f0-9]{40}$/;
// The server releases media only a day after upload or a week after deletion, so a daily look finds everything.
const MEDIA_RELEASE_INTERVAL_MS = 24 * 60 * 60_000;
const sha1Schema = v.pipe(v.string(), v.regex(SHA1_PATTERN));
const mediaFileSchema = v.looseObject({
  sha1: sha1Schema,
  name: v.pipe(v.string(), v.minLength(1)),
  size: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  mimeType: v.optional(v.string(), "application/octet-stream"),
  bytes: v.optional(v.instance(Uint8Array)),
  blob: v.optional(v.instance(Blob)),
});
const assetRecordSchema = v.looseObject({
  key: v.string(),
  userId: v.string(),
  sha1: sha1Schema,
  name: v.pipe(v.string(), v.minLength(1)),
  size: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  mimeType: v.string(),
  blob: v.instance(Blob),
  pinnedDeckIds: v.array(v.string()),
  updatedAt: v.string(),
});
const queueRecordSchema = v.looseObject({ key: v.string(), userId: v.string(), sha1: sha1Schema, queuedAt: v.string() });

/** `accessedAt` orders the eviction of unpinned files; a file without it counts as last used at `updatedAt`. */
interface AssetRecord { key: string; userId: string; sha1: string; name: string; size: number; mimeType: string; blob: Blob; pinnedDeckIds: string[]; updatedAt: string; accessedAt?: string; }
interface QueueRecord { key: string; userId: string; sha1: string; queuedAt: string; }
export type MediaSyncStatus = "cloud-ready" | "local-pending" | "partial" | "paused" | "cancelled" | "blocked";
export interface MediaSyncProgress { completed: number; total: number; uploaded: number; reused: number; currentName: string; processedBytes: number; totalBytes: number; }
export interface MediaSyncResult { status: MediaSyncStatus; progress: MediaSyncProgress; failureKind?: MediaFailureKind; message: string; }
export interface MediaSyncTask { queued: Promise<void>; result: Promise<MediaSyncResult>; readonly progress: MediaSyncProgress; pause(): Promise<void>; resume(): void; cancel(): Promise<void>; subscribe(listener: (progress: MediaSyncProgress, status: MediaSyncStatus) => void): () => void; }
interface ResolvedMedia { urls: Record<string, string>; missing: Array<{ name: string; status: string }>; expiresAt: string | null; revoke(): void; }

const sessionAssets = new Map<string, AssetRecord>();
const sessionQueue = new Map<string, QueueRecord>();
const sessionWarning = "IndexedDB ist nicht verfügbar; Medien bleiben nur für diese Browser-Sitzung erhalten und können nach einem Reload nicht sicher fortgesetzt werden.";
const keyFor = (userId: string, sha1: string) => `${userId}\u0000${sha1}`;

function openDatabase(api: IDBFactory | null): Promise<IDBDatabase | null> {
  if (!api) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const request = api.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore(ASSET_STORE, { keyPath: "key" }).createIndex("userId", "userId");
      db.createObjectStore(QUEUE_STORE, { keyPath: "key" }).createIndex("userId", "userId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Medienspeicher konnte nicht geöffnet werden."));
  });
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> { return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
function transactionDone(transaction: IDBTransaction): Promise<void> { return new Promise((resolve, reject) => { transaction.oncomplete = () => resolve(); transaction.onerror = () => reject(transaction.error); transaction.onabort = () => reject(transaction.error); }); }
async function getAllByIndex<T>(db: IDBDatabase, store: string, index: string, key: IDBValidKey) { const transaction = db.transaction(store, "readonly"); return requestResult(transaction.objectStore(store).index(index).getAll(key)) as Promise<T[]>; }

async function sha1Hex(blob: Blob) {
  if (!globalThis.crypto?.subtle) throw new Error("Der Browser kann Medienprüfsummen nicht verifizieren.");
  return sha1DigestHex(await blob.arrayBuffer());
}

function normalizeFile(file: unknown) {
  const parsed = v.safeParse(mediaFileSchema, file);
  if (!parsed.success) return null;
  const blob = parsed.output.blob ?? new Blob([parsed.output.bytes ?? new Uint8Array()], { type: parsed.output.mimeType });
  if (blob.size !== parsed.output.size) return null;
  return { sha1: parsed.output.sha1, name: parsed.output.name, size: parsed.output.size, mimeType: parsed.output.mimeType, blob };
}

function createControl(onStatus: (status: MediaSyncStatus) => void): CloudMediaControl & { pause(): Promise<void>; resume(): void; cancel(): Promise<void> } {
  let cancelled = false, paused = false, active: { abort(terminate: boolean): Promise<void>; start?(): void } | null = null, release: (() => void) | null = null, cancelHandler: (() => void) | null = null;
  return {
    isCancelled: () => cancelled,
    setActiveUpload(upload) { active = upload; },
    setCancelHandler(handler) { cancelHandler = handler; },
    waitUntilResumed() { return paused ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve(); },
    async pause() { if (cancelled || paused) return; paused = true; onStatus("paused"); await active?.abort(false); },
    resume() { if (cancelled || !paused) return; paused = false; onStatus("local-pending"); active?.start?.(); release?.(); release = null; },
    async cancel() {
      cancelled = true;
      paused = false;
      release?.();
      release = null;
      try { await active?.abort(true); }
      finally {
        cancelHandler?.();
        cancelHandler = null;
        active = null;
        onStatus("cancelled");
      }
    },
  };
}

function trustedSignedMediaUrl(value: unknown, supabaseUrl: string) {
  try {
    const base = new URL(supabaseUrl);
    const candidate = new URL(String(value), base);
    return candidate.origin === base.origin && candidate.pathname.startsWith("/storage/v1/object/sign/") ? candidate.href : null;
  } catch {
    return null;
  }
}

/** Files and waiting uploads of an account that no longer exists. */
export async function deleteAccountMedia(userId: string, indexedDb: IDBFactory = globalThis.indexedDB) {
  const db = await openDatabase(indexedDb);
  if (!db) return;
  const transaction = db.transaction([ASSET_STORE, QUEUE_STORE], "readwrite"), done = transactionDone(transaction);
  for (const name of [ASSET_STORE, QUEUE_STORE]) {
    const store = transaction.objectStore(name), keys = store.index("userId").getAllKeys(userId);
    keys.onsuccess = () => { for (const key of keys.result) store.delete(key); };
  }
  await done.finally(() => db.close());
}

export function createAccountMediaStore({ client, supabaseUrl, userId, indexedDB: indexedDb = globalThis.indexedDB, fetchImpl = globalThis.fetch, storage = globalThis.localStorage ?? null, now = Date.now }: { client: any; supabaseUrl: string; userId: string; indexedDB?: IDBFactory | null; fetchImpl?: typeof fetch; storage?: Pick<Storage, "getItem" | "setItem"> | null; now?: () => number }) {
  const databaseApi = indexedDb ?? null;

  /** Stored files by SHA-1, read in one transaction; a missing or invalid record is absent from the map. */
  async function readAssets(sha1s: readonly string[]): Promise<Map<string, AssetRecord>> {
    const found = new Map<string, AssetRecord>();
    const rest = sha1s.filter((sha1) => {
      const session = sessionAssets.get(keyFor(userId, sha1));
      if (session) found.set(sha1, session);
      return !session;
    });
    const db = rest.length ? await openDatabase(databaseApi).catch(() => null) : null;
    if (!db) return found;
    const store = db.transaction(ASSET_STORE, "readonly").objectStore(ASSET_STORE);
    const candidates = await Promise.all(rest.map((sha1) => requestResult(store.get(keyFor(userId, sha1))).catch(() => undefined)));
    db.close();
    rest.forEach((sha1, index) => { if (v.safeParse(assetRecordSchema, candidates[index]).success) found.set(sha1, candidates[index] as AssetRecord); });
    return found;
  }
  /** The files stored on this device, without marking them as used. */
  const storedMedia = async (sha1s: string[]) => new Map([...await readAssets(sha1s)].map(([sha1, { blob }]) => [sha1, blob]));
  const readAsset = async (sha1: string) => (await readAssets([sha1])).get(sha1) ?? null;

  async function cacheMedia(files: unknown[], { queueUpload = true, pinDeckId = null }: { queueUpload?: boolean; pinDeckId?: string | null } = {}) {
    const valid = files.map(normalizeFile).filter((file): file is NonNullable<ReturnType<typeof normalizeFile>> => Boolean(file));
    const errors = valid.length === files.length ? [] : ["Medien enthielten ungültige Metadaten oder Dateidaten."];
    const now = new Date().toISOString();
    const db = await openDatabase(databaseApi).catch(() => null);
    if (db) {
      const transaction = db.transaction([ASSET_STORE, QUEUE_STORE], "readwrite");
      const store = transaction.objectStore(ASSET_STORE);
      // All at once: waiting for each answer in turn takes longer than storing the files.
      const stored = await Promise.all(valid.map((file) => requestResult<AssetRecord | undefined>(store.get(keyFor(userId, file.sha1)))));
      for (const [index, file] of valid.entries()) {
        const key = keyFor(userId, file.sha1);
        const current = stored[index];
        const pinnedDeckIds = [...new Set([...(current?.pinnedDeckIds ?? []), ...(pinDeckId ? [pinDeckId] : [])])];
        store.put({ key, userId, sha1: file.sha1, name: current?.name ?? file.name, size: file.size, mimeType: file.mimeType, blob: file.blob, pinnedDeckIds, updatedAt: now });
        if (queueUpload) transaction.objectStore(QUEUE_STORE).put({ key, userId, sha1: file.sha1, queuedAt: now });
      }
      await transactionDone(transaction);
      db.close();
    } else {
      for (const file of valid) {
        const key = keyFor(userId, file.sha1);
        const current = sessionAssets.get(key);
        sessionAssets.set(key, { key, userId, sha1: file.sha1, name: current?.name ?? file.name, size: file.size, mimeType: file.mimeType, blob: file.blob, pinnedDeckIds: [...new Set([...(current?.pinnedDeckIds ?? []), ...(pinDeckId ? [pinDeckId] : [])])], updatedAt: now });
        if (queueUpload) sessionQueue.set(key, { key, userId, sha1: file.sha1, queuedAt: now });
      }
      errors.push(sessionWarning);
    }
    return { persisted: Boolean(db), count: valid.length, errors };
  }

  async function queuedRecords(sha1s?: readonly string[]) {
    const records = new Map<string, QueueRecord>();
    for (const record of sessionQueue.values()) if (record.userId === userId) records.set(record.key, record);
    const db = await openDatabase(databaseApi).catch(() => null);
    if (db) {
      for (const candidate of await getAllByIndex<unknown>(db, QUEUE_STORE, "userId", userId)) {
        const parsed = v.safeParse(queueRecordSchema, candidate);
        if (parsed.success) records.set(parsed.output.key, parsed.output as QueueRecord);
      }
      db.close();
    }
    const wanted = sha1s ? new Set(sha1s) : null;
    return [...records.values()].filter((record) => !wanted || wanted.has(record.sha1));
  }

  async function dequeue(sha1s: string[]) {
    for (const sha1 of sha1s) sessionQueue.delete(keyFor(userId, sha1));
    const db = await openDatabase(databaseApi).catch(() => null);
    if (!db) return;
    const transaction = db.transaction(QUEUE_STORE, "readwrite");
    for (const sha1 of sha1s) transaction.objectStore(QUEUE_STORE).delete(keyFor(userId, sha1));
    await transactionDone(transaction);
    db.close();
  }

  function syncQueuedMedia({ sha1s, waitUntilReady, onProgress }: { sha1s?: readonly string[]; waitUntilReady?: Promise<unknown>; onProgress?(progress: MediaSyncProgress): void } = {}): MediaSyncTask {
    let status: MediaSyncStatus = "local-pending";
    let progress: MediaSyncProgress = { completed: 0, total: 0, uploaded: 0, reused: 0, currentName: "", processedBytes: 0, totalBytes: 0 };
    const listeners = new Set<(progress: MediaSyncProgress, status: MediaSyncStatus) => void>();
    let resolveQueued!: () => void;
    let rejectQueued!: (error: unknown) => void;
    const queued = new Promise<void>((resolve, reject) => { resolveQueued = resolve; rejectQueued = reject; });
    const notify = () => { onProgress?.(progress); listeners.forEach((listener) => listener(progress, status)); };
    const control = createControl((next) => { status = next; notify(); });
    const result = (async (): Promise<MediaSyncResult> => {
      const files: Array<{ sha1: string; name: string; size: number; mimeType: string; blob: Blob }> = [];
      try {
        const orphaned: string[] = [];
        const waiting = (await queuedRecords(sha1s)).map((record) => record.sha1);
        const assets = await readAssets(waiting);
        for (const sha1 of waiting) {
          const asset = assets.get(sha1);
          if (asset) files.push({ sha1, name: asset.name, size: asset.size, mimeType: asset.mimeType, blob: asset.blob });
          else orphaned.push(sha1);
        }
        // Without a local file there is nothing left to upload; the entry would otherwise retry forever.
        if (orphaned.length) await dequeue(orphaned);
        progress = { ...progress, total: files.length, totalBytes: files.reduce((sum, file) => sum + file.size, 0) };
        notify();
        resolveQueued();
      } catch (error) {
        rejectQueued(error);
        throw error;
      }
      if (!files.length) {
        status = "cloud-ready";
        notify();
        return { status, progress, message: "Keine Medien ausstehend." };
      }
      if (!client) return { status: "local-pending", progress, failureKind: "network", message: "Medien sind lokal gespeichert; die Cloud-Synchronisierung steht noch aus." };
      try {
        await waitUntilReady;
        const synced = await uploadMediaFiles({ client, supabaseUrl, userId, files, control, onProgress(next) { progress = next; notify(); } });
        await dequeue(synced.syncedSha1s);
        status = "cloud-ready";
        notify();
        return { status, progress, message: `${synced.uploaded} Medien hochgeladen, ${synced.reused} wiederverwendet.` };
      } catch (error) {
        const kind = classifyMediaError(error);
        const retryable = kind === "auth" || kind === "network" || kind === "rate-limited";
        status = kind === "cancelled" ? "cancelled" : retryable ? "local-pending" : progress.completed > 0 ? "partial" : "blocked";
        notify();
        const message = kind === "integrity"
          ? "Ein Medium hat die Integritätsprüfung nicht bestanden."
          : status === "cancelled" ? "Der Medien-Upload wurde abgebrochen."
            : status === "local-pending" ? "Medien sind lokal gespeichert; die Cloud-Synchronisierung steht noch aus."
              : "Mindestens ein Medium konnte nicht vollständig in der Cloud gespeichert werden.";
        return { status, progress, failureKind: kind, message };
      }
    })();
    return {
      queued,
      result,
      get progress() { return progress; },
      pause: () => control.pause(),
      resume: () => control.resume(),
      cancel: () => control.cancel(),
      subscribe(listener) { listeners.add(listener); listener(progress, status); return () => listeners.delete(listener); },
    };
  }

  /** The files the cloud delivers now; the others are missing from the answer. */
  async function downloadMedia(sha1s: string[]) {
    const files: Array<{ sha1: string; blob: Blob }> = [];
    if (!sha1s.length || !client || !fetchImpl) return { files, expiresAt: null };
    const signed = await signMediaUrls(client, userId, sha1s).catch(() => ({ urls: {} as Record<string, string>, missing: sha1s, expiresAt: null }));
    await mapWithConcurrency(sha1s, CLOUD_MEDIA_DOWNLOAD_CONCURRENCY, async (sha1) => {
      const url = trustedSignedMediaUrl(signed.urls[sha1], supabaseUrl);
      if (!url) return;
      try {
        const response = await fetchImpl(url, SIGNED_MEDIA_FETCH_OPTIONS);
        if (response.ok) files.push({ sha1, blob: await response.blob() });
      } catch {
        // The caller goes on without this file.
      }
    });
    return { files, expiresAt: signed.expiresAt };
  }

  async function supplyMedia(sha1s: readonly string[]) {
    const stored = await readAssets(sha1s);
    await touchAssets([...stored.keys()]);
    const { files } = await downloadMedia(sha1s.filter((sha1) => !stored.has(sha1)));
    await keepDownloadedMedia(files);
  }

  async function resolveMedia(media: Record<string, string>): Promise<ResolvedMedia> {
    const objectUrls: string[] = [];
    const urls: Record<string, string> = {};
    const missing: Array<{ name: string; status: string }> = [];
    const namesBySha1 = new Map<string, string[]>();
    for (const [name, sha1] of Object.entries(media)) namesBySha1.set(sha1, [...(namesBySha1.get(sha1) ?? []), name]);
    const cloudSha1s: string[] = [];
    const localSha1s: string[] = [];
    const stored = await readAssets([...namesBySha1.keys()]);
    for (const [sha1, names] of namesBySha1) {
      const record = stored.get(sha1);
      if (!record || typeof URL?.createObjectURL !== "function") {
        cloudSha1s.push(sha1);
        continue;
      }
      localSha1s.push(sha1);
      const url = URL.createObjectURL(record.blob);
      objectUrls.push(url);
      for (const name of names) urls[name] = url;
    }
    // Recording the access must not delay showing the card.
    void touchAssets(localSha1s).catch(() => undefined);
    let expiresAt: string | null = null;
    if (typeof URL?.createObjectURL === "function") {
      const loaded = await downloadMedia(cloudSha1s);
      expiresAt = loaded.expiresAt;
      for (const { sha1, blob } of loaded.files) {
        const url = URL.createObjectURL(blob);
        objectUrls.push(url);
        for (const name of namesBySha1.get(sha1) ?? []) urls[name] = url;
      }
      // Kept unpinned, so the next showing loads nothing and eviction may remove it; storing must not delay the card.
      void keepDownloadedMedia(loaded.files, namesBySha1).catch(() => undefined);
    }
    for (const [name] of Object.entries(media)) if (!urls[name]) missing.push({ name, status: "Medium fehlt lokal und in der Cloud." });
    return { urls, missing, expiresAt, revoke() { objectUrls.forEach((url) => URL.revokeObjectURL(url)); } };
  }

  async function keepDownloadedMedia(downloaded: Array<{ sha1: string; blob: Blob }>, namesBySha1 = new Map<string, string[]>()) {
    if (!downloaded.length) return;
    const verified = await Promise.all(downloaded.map(async ({ sha1, blob }) => await sha1Hex(blob) === sha1 ? { sha1, blob } : null));
    await cacheMedia(verified.flatMap((entry) => entry ? [{ sha1: entry.sha1, name: namesBySha1.get(entry.sha1)?.[0] ?? entry.sha1, size: entry.blob.size, mimeType: entry.blob.type || "application/octet-stream", blob: entry.blob }] : []), { queueUpload: false });
  }

  async function cacheCloudManifestMedia(
    deckId: string,
    manifest: OfflineMediaManifestEntry[],
    onProgress?: (progress: { completed: number; total: number; downloadedBytes: number }) => void,
  ) {
    if (!client || !fetchImpl) throw new Error("Cloud-Medien können ohne Verbindung nicht geladen werden.");
    const unique = [...new Map(manifest.map((entry) => [entry.sha1, entry])).values()];
    let completed = 0;
    let downloadedBytes = 0;
    const missing: OfflineMediaManifestEntry[] = [];
    for (const entry of unique) {
      const local = await readAsset(entry.sha1);
      if (local && local.size === entry.size && await sha1Hex(local.blob) === entry.sha1) {
        await cacheMedia([{ sha1: local.sha1, name: local.name, size: local.size, mimeType: local.mimeType, blob: local.blob }], { queueUpload: false, pinDeckId: deckId });
        completed += 1;
        downloadedBytes += entry.size;
        onProgress?.({ completed, total: unique.length, downloadedBytes });
      } else {
        missing.push(entry);
      }
    }
    const signed = await signMediaUrls(client, userId, missing.map((entry) => entry.sha1));
    if (signed.missing.length > 0) throw new Error("Mindestens ein Cloud-Medium ist nicht mehr verfügbar.");
    await mapWithConcurrency(missing, CLOUD_MEDIA_DOWNLOAD_CONCURRENCY, async (entry) => {
      const url = trustedSignedMediaUrl(signed.urls[entry.sha1], supabaseUrl);
      if (!url) throw new Error("Eine Medien-URL konnte nicht sicher geprüft werden.");
      const response = await fetchImpl(url, SIGNED_MEDIA_FETCH_OPTIONS);
      if (!response.ok) throw new Error(`Medium „${entry.originalName}“ konnte nicht geladen werden.`);
      const blob = await response.blob();
      if (blob.size !== entry.size) throw new Error(`Medium „${entry.originalName}“ hat eine unerwartete Größe.`);
      if (await sha1Hex(blob) !== entry.sha1) throw new Error(`Medium „${entry.originalName}“ hat eine ungültige Prüfsumme.`);
      const cached = await cacheMedia([{ sha1: entry.sha1, name: entry.originalName, size: entry.size, mimeType: entry.mimeType, blob }], { queueUpload: false, pinDeckId: deckId });
      if (cached.count !== 1 || cached.errors.length > 0) throw new Error(cached.errors[0] ?? "Medium konnte nicht lokal gespeichert werden.");
      completed += 1;
      downloadedBytes += entry.size;
      onProgress?.({ completed, total: unique.length, downloadedBytes });
    });
    return { completed, total: unique.length, downloadedBytes };
  }

  async function touchAssets(sha1s: string[]) {
    if (!sha1s.length) return;
    const accessedAt = new Date().toISOString();
    for (const sha1 of sha1s) {
      const session = sessionAssets.get(keyFor(userId, sha1));
      if (session) sessionAssets.set(session.key, { ...session, accessedAt });
    }
    const db = await openDatabase(databaseApi).catch(() => null);
    if (!db) return;
    const transaction = db.transaction(ASSET_STORE, "readwrite");
    const store = transaction.objectStore(ASSET_STORE);
    for (const sha1 of sha1s) {
      const record = await requestResult<AssetRecord | undefined>(store.get(keyFor(userId, sha1)));
      // The day is enough for the order of eviction, and storing the record writes the whole file again.
      if (record && record.accessedAt?.slice(0, 10) !== accessedAt.slice(0, 10)) store.put({ ...record, accessedAt });
    }
    await transactionDone(transaction);
    db.close();
  }

  /**
   * Frees at least `targetBytes`, longest unused first. Files of offline decks (pinned) and files whose upload is still
   * pending are never deleted; the cloud copy reloads on demand.
   */
  async function evictUnpinnedMedia(targetBytes: number) {
    const pending = new Set((await queuedRecords()).map((record) => record.sha1));
    const db = await openDatabase(databaseApi).catch(() => null);
    const stored = db ? await getAllByIndex<AssetRecord>(db, ASSET_STORE, "userId", userId) : [...sessionAssets.values()].filter((record) => record.userId === userId);
    const candidates = stored
      .filter((record) => !record.pinnedDeckIds?.length && !pending.has(record.sha1))
      .sort((left, right) => (left.accessedAt ?? left.updatedAt).localeCompare(right.accessedAt ?? right.updatedAt));
    const evicted: AssetRecord[] = [];
    let freedBytes = 0;
    for (const record of candidates) {
      if (freedBytes >= targetBytes) break;
      evicted.push(record);
      freedBytes += record.size;
    }
    for (const record of evicted) sessionAssets.delete(record.key);
    if (db) {
      const transaction = db.transaction(ASSET_STORE, "readwrite");
      for (const record of evicted) transaction.objectStore(ASSET_STORE).delete(record.key);
      await transactionDone(transaction);
      db.close();
    }
    return { evictedCount: evicted.length, freedBytes };
  }

  /** A file stays while another deck pins it or its upload is pending. */
  async function removeCachedDeckMedia(deckId: string) {
    const pending = new Set((await queuedRecords()).map((record) => record.sha1));
    let removed = 0;
    for (const [key, record] of sessionAssets) {
      if (record.userId !== userId || !record.pinnedDeckIds.includes(deckId)) continue;
      const pinnedDeckIds = record.pinnedDeckIds.filter((id) => id !== deckId);
      if (pinnedDeckIds.length || pending.has(record.sha1)) sessionAssets.set(key, { ...record, pinnedDeckIds });
      else { sessionAssets.delete(key); removed += 1; }
    }
    const db = await openDatabase(databaseApi).catch(() => null);
    if (!db) return removed;
    const rows = (await getAllByIndex<AssetRecord>(db, ASSET_STORE, "userId", userId)).filter((row) => row.pinnedDeckIds?.includes(deckId));
    const transaction = db.transaction(ASSET_STORE, "readwrite");
    const store = transaction.objectStore(ASSET_STORE);
    for (const row of rows) {
      const pinnedDeckIds = row.pinnedDeckIds.filter((id) => id !== deckId);
      if (pinnedDeckIds.length || pending.has(row.sha1)) store.put({ ...row, pinnedDeckIds });
      else { store.delete(row.key); removed += 1; }
    }
    await transactionDone(transaction);
    db.close();
    return removed;
  }

  function startRetryLifecycle({ ensureCloudParents, onStatus }: { ensureCloudParents(): Promise<unknown>; onStatus?(result: MediaSyncResult): void }) {
    let stopped = false;
    const retry = async () => {
      if (stopped || !isOnline()) return;
      try {
        if (!(await queuedRecords()).length) return;
        await ensureCloudParents();
        onStatus?.(await syncQueuedMedia().result);
      } catch { /* Der nächste Online-Impuls versucht die persistente Queue erneut. */ }
    };
    const online = () => { void retry(); };
    globalThis.addEventListener?.("online", online);
    void retry();
    return { retry, stop() { stopped = true; globalThis.removeEventListener?.("online", online); } };
  }

  async function releaseDailyUnreferencedMedia() {
    if (!client) return 0;
    const key = `core.mediaRelease.v1.${userId}`;
    // A stamp in the future (the clock went back) counts as due.
    const elapsed = now() - Date.parse(storage?.getItem(key) ?? "");
    if (elapsed >= 0 && elapsed < MEDIA_RELEASE_INTERVAL_MS) return 0;
    const released = await releaseUnreferencedMedia(client, userId);
    // A full page may leave more behind for the next call.
    if (released < MEDIA_RELEASE_PAGE_SIZE) storage?.setItem(key, new Date(now()).toISOString());
    return released;
  }

  return {
    cacheMedia,
    syncQueuedMedia,
    resolveMedia,
    storedMedia,
    cacheCloudManifestMedia,
    supplyMedia,
    removeCachedDeckMedia,
    evictUnpinnedMedia,
    releaseUnreferencedMedia: releaseDailyUnreferencedMedia,
    startRetryLifecycle,
  };
}

export type AccountMediaStore = ReturnType<typeof createAccountMediaStore>;
