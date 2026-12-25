import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteLearningDocument, listLearningDocuments, writeLearningDocument, type LearningDocumentTable } from "#data/cloudLearningDocuments.ts";

export interface LearningContentAccount { userId: string; cloud: SupabaseClient | null }
export type LearningCloudAccount = LearningContentAccount & { cloud: SupabaseClient };

export interface LearningDatabase {
  name: string;
  /** Plural in messages, such as `Quizze`. */
  label: string;
  createStores: (database: IDBDatabase) => void;
}

/** One transaction over all stores of the account's database; `run` returns what to read once it has completed. */
export async function withLearningDatabase<T>({ name, label, createStores }: LearningDatabase, userId: string, mode: IDBTransactionMode, run: (transaction: IDBTransaction) => (() => T) | void, failure: string): Promise<T> {
  if (!userId) throw new Error("Zum Speichern ist ein aktives Konto erforderlich.");
  if (typeof indexedDB === "undefined") throw new Error(`Der lokale Speicher für ${label} ist nicht verfügbar.`);
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(`${name}.${encodeURIComponent(userId)}`, 2);
    request.onupgradeneeded = () => {
      for (const store of request.result.objectStoreNames) request.result.deleteObjectStore(store);
      createStores(request.result);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error(`Der lokale Speicher für ${label} konnte nicht geöffnet werden.`));
    request.onblocked = () => reject(new Error("Der lokale Speicher ist blockiert. Schließe andere CoRe-Tabs und versuche es erneut."));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction([...database.objectStoreNames], mode), read = run(transaction);
      transaction.oncomplete = () => resolve(read?.() as T);
      transaction.onabort = transaction.onerror = () => reject(new Error(failure));
    });
  } finally { database.close(); }
}

/** `revision` is the cloud revision the local copy builds on, `pending` marks a change not yet in the cloud, a null document a pending deletion. */
interface StoredDocument<T> { id: string; deckId: string; document: T | null; revision: number | null; pending: boolean }

export interface SavedLearningDocument<T> {
  /** What this device now holds, also a newer change made meanwhile; null when the cloud has deleted the original for good. */
  document: T | null;
  unsynced: boolean;
  /** After a conflict the cloud state of the original, null when it was deleted. */
  conflict?: { cloud: T | null };
}

/** Documents of which a deck has any number: a local copy per account that doubles as the queue for the cloud. */
export function createLearningDocumentStore<T extends { id: string; deckId: string }, Field extends string>({ table, name, label, store, field, read, saveFailure, resolveConflict }: {
  table: LearningDocumentTable;
  name: string;
  label: string;
  store: string;
  /** Property of the stored record that holds the document. */
  field: Field;
  read: (value: unknown) => T;
  saveFailure: string;
  /** What to upload after another device saved first: the original merged, a copy under its own ID beside it, or nothing. */
  resolveConflict: (draft: T, cloud: T | null) => T | null;
}) {
  type Row = Omit<StoredDocument<T>, "document"> & Record<Field, T | null>;
  const database: LearningDatabase = { name, label, createStores: (created) => created.createObjectStore(store, { keyPath: "id" }).createIndex("deckId", "deckId") };
  const fromRow = (row: Row): StoredDocument<T> => ({ id: row.id, deckId: row.deckId, document: row[field], revision: row.revision, pending: row.pending });
  const loadFailure = `Die ${label} konnten nicht geladen werden.`;
  const readStored = (userId: string, deckIds: readonly string[]) => withLearningDatabase(database, userId, "readonly", (transaction) => {
    const requests = deckIds.map((deckId) => transaction.objectStore(store).index("deckId").getAll(deckId));
    return () => requests.flatMap((request) => (request.result as Row[]).map(fromRow));
  }, loadFailure);
  const getStored = (userId: string, id: string) => withLearningDatabase(database, userId, "readonly", (transaction) => {
    const request = transaction.objectStore(store).get(id) as IDBRequest<Row | undefined>;
    return () => request.result && fromRow(request.result);
  }, loadFailure);
  const writeStored = (userId: string, records: StoredDocument<T>[], removed: string[] = []) => withLearningDatabase<void>(database, userId, "readwrite", (transaction) => {
    for (const { document, ...record } of records) transaction.objectStore(store).put({ ...record, [field]: document });
    for (const id of removed) transaction.objectStore(store).delete(id);
  }, saveFailure);

  async function push(account: LearningCloudAccount, record: StoredDocument<T>, retry = true): Promise<SavedLearningDocument<T>> {
    const { userId, cloud } = account;
    if (!record.document) {
      if (record.revision !== null) await deleteLearningDocument(cloud, table, record.id);
      await writeStored(userId, [], [record.id]);
      return { document: null, unsynced: false };
    }
    const result = await writeLearningDocument(cloud, table, { userId, id: record.id, deckId: record.deckId, document: record.document, baseRevision: record.revision });
    if ("revision" in result) {
      // The local copy may have changed while the write was on its way; a deletion then follows it online.
      const current = await getStored(userId, record.id);
      if (!current) await deleteLearningDocument(cloud, table, record.id);
      else await writeStored(userId, [{ ...current, revision: result.revision, pending: current.pending && JSON.stringify(current.document) !== JSON.stringify(record.document) }]);
      return { document: current?.document ?? record.document, unsynced: false };
    }
    const remote = result.conflict && !result.conflict.deleted ? { document: read(result.conflict.document), revision: result.conflict.revision } : null;
    const conflict = { cloud: remote?.document ?? null };
    const draft = resolveConflict(record.document, conflict.cloud), merged = draft?.id === record.id;
    const next = draft && { id: draft.id, deckId: draft.deckId, document: draft, revision: merged && remote ? remote.revision : null, pending: true };
    await writeStored(userId, [...next ? [next] : [], ...remote && !merged ? [{ ...record, ...remote, pending: false }] : []], remote || merged ? [] : [record.id]);
    if (!next) return { document: null, unsynced: false, conflict };
    const pushed = retry ? await push(account, next, false).catch(() => null) : null;
    return { document: pushed?.document ?? draft, unsynced: pushed?.unsynced ?? true, conflict };
  }

  return {
    /** Retries changes this browser has not uploaded yet as a side effect; offline it returns the last local copy. */
    async load(account: LearningContentAccount, deckIds: readonly string[]): Promise<{ documents: T[]; unsynced: Set<string> }> {
      const { userId, cloud } = account;
      const remote = cloud ? await listLearningDocuments(cloud, table, deckIds).catch(() => null) : null;
      if (cloud && remote) {
        const local = await readStored(userId, deckIds), pending = local.filter((record) => record.pending);
        const pendingIds = new Set(pending.map((record) => record.id)), known = new Set(remote.map((row) => row.id));
        const settled = remote.filter((row) => !pendingIds.has(row.id));
        await writeStored(userId,
          settled.filter((row) => !row.deleted).map((row) => ({ id: row.id, deckId: row.deckId, document: read(row.document), revision: row.revision, pending: false })),
          [...settled.filter((row) => row.deleted), ...local.filter((record) => !record.pending && !known.has(record.id))].map((record) => record.id));
        for (const record of pending) await push({ ...account, cloud }, record).catch(() => null);
      }
      const records = await readStored(userId, deckIds);
      return {
        documents: records.flatMap((record) => record.document ? [read(record.document)] : []),
        unsynced: new Set(records.filter((record) => record.pending).map((record) => record.id)),
      };
    },

    /** Saves locally first and then to the account; offline the change waits for the next load. */
    async save(account: LearningContentAccount, document: T): Promise<SavedLearningDocument<T>> {
      const { userId, cloud } = account, existing = await getStored(userId, document.id);
      const record = { id: document.id, deckId: document.deckId, document, revision: existing?.revision ?? null, pending: Boolean(cloud) };
      await writeStored(userId, [record]);
      if (!cloud) return { document, unsynced: false };
      return push({ ...account, cloud }, record).catch(async () => ({ document: (await getStored(userId, document.id))?.document ?? document, unsynced: true }));
    },

    /** Sends what still waits in any deck; fails when the cloud does not take all of it. */
    async uploadPending(account: LearningCloudAccount): Promise<void> {
      const records = await withLearningDatabase(database, account.userId, "readonly", (transaction) => {
        const request = transaction.objectStore(store).getAll() as IDBRequest<Row[]>;
        return () => request.result.map(fromRow);
      }, loadFailure);
      for (const record of records) {
        if (record.pending && (await push(account, record)).unsynced) throw new Error(`Die ${label} sind noch nicht vollständig in der Cloud.`);
      }
    },

    /** Deletes on every device; offline the deletion waits as a local mark. */
    async remove(account: LearningContentAccount, id: string): Promise<void> {
      const { userId, cloud } = account, existing = await getStored(userId, id);
      if (!existing) return;
      if (!cloud || existing.revision === null) return writeStored(userId, [], [id]);
      const record = { ...existing, document: null, pending: true };
      await writeStored(userId, [record]);
      await push({ ...account, cloud }, record).catch(() => null);
    },
  };
}
