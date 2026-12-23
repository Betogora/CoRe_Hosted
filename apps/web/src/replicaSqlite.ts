import * as SQLite from "@journeyapps/wa-sqlite";
import wasmUrl from "@journeyapps/wa-sqlite/dist/wa-sqlite.wasm?url";
import { SQLITE_IOERR_ACCESS } from "@journeyapps/wa-sqlite/src/sqlite-constants.js";
import { createSqlQueue, runTransaction, StorageFullError, type SqlDatabase, type SqlRow, type SqlSession } from "#data/replica/sqlDatabase.ts";

export interface ReplicaDatabase extends SqlDatabase {
  /** A hidden tab lets go of the file after each call: the system may freeze it, and no other tab could open the file then. */
  setHidden(hidden: boolean): void;
}

interface Engine {
  api: SQLiteAPI;
  vfs: SQLiteVFS & { lastError: Error | null };
  releaseFile(): void;
}

const loadSharedFileEngine = () => Promise.all([
  import("@journeyapps/wa-sqlite/dist/wa-sqlite.mjs"),
  import("@journeyapps/wa-sqlite/src/examples/OPFSCoopSyncVFS.js"),
  // Left to the library, this only begins once its script runs, and every start of the app waits for it.
  WebAssembly.compileStreaming(fetch(wasmUrl)),
]);

async function openSharedFile(fileName: string, [{ default: createModule }, { OPFSCoopSyncVFS }, compiled]: Awaited<ReturnType<typeof loadSharedFileEngine>>): Promise<Engine> {
  const path = `/${fileName}`;
  class SharedFileSystem extends OPFSCoopSyncVFS {
    /**
     * The original remembers which files had content when it opened them. A tab that dies inside a transaction leaves
     * its journal behind, and only the file itself tells the other tabs that they have to roll it back.
     */
    override jAccess(name: string, flags: number, result: DataView) {
      try {
        const file = new URL(name, "file://").pathname;
        const handle = this.persistentFiles.get(file)?.accessHandle;
        const exists = handle ? handle.getSize() > 0 : this.accessiblePaths.has(file);
        if (exists) this.accessiblePaths.add(file);
        result.setInt32(0, exists ? 1 : 0, true);
        return 0;
      } catch (error) {
        this.lastError = error as Error;
        return SQLITE_IOERR_ACCESS;
      }
    }
  }
  const module = await createModule({
    instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance) => void) {
      // The library waits for ever for an instance that fails later; at once, it reports the error.
      done(new WebAssembly.Instance(compiled, imports));
    },
  });
  // The library's own `create` also prepares files for temporary tables; those stay in memory here.
  const vfs = new SharedFileSystem("core", module);
  await vfs.isReady();
  return { api: SQLite.Factory(module), vfs, releaseFile: () => vfs.persistentFiles.get(path)?.handleRequestChannel.onmessage?.(null) };
}

/** Private Safari windows have no file system for sites. */
async function openInIndexedDb(): Promise<Engine> {
  const [{ default: createModule }, { default: wasmUrl }, fileSystem] = await Promise.all([
    import("@journeyapps/wa-sqlite/dist/wa-sqlite-async.mjs"),
    import("@journeyapps/wa-sqlite/dist/wa-sqlite-async.wasm?url"),
    import("@journeyapps/wa-sqlite/src/examples/IDBBatchAtomicVFS.js"),
  ]);
  const module = await createModule({ locateFile: () => wasmUrl });
  // The library's types leave out `create`.
  const { create } = fileSystem.IDBBatchAtomicVFS as unknown as { create(name: string, module: unknown): Promise<Engine["vfs"]> };
  return { api: SQLite.Factory(module), vfs: await create("core.sqlite", module), releaseFile() {} };
}

const hasSiteFiles = () => typeof FileSystemFileHandle === "function" && "createSyncAccessHandle" in FileSystemFileHandle.prototype
  ? navigator.storage.getDirectory().then(() => true, () => false)
  : Promise.resolve(false);

// Begins with the worker, which the login starts before it knows the account. A failed load is repeated on opening.
const engineAhead = hasSiteFiles().then((shared) => shared ? loadSharedFileEngine() : null);
engineAhead.catch(() => undefined);

/** `SQLITE_FULL` or a failed write whose cause is the browser's quota. */
function isStorageFull(error: unknown, cause: Error | null) {
  const code = Number((error as { code?: unknown } | null)?.code) & 0xff;
  return code === SQLite.SQLITE_FULL || code === SQLite.SQLITE_IOERR && (cause?.name === "QuotaExceededError" || cause?.message === "short write");
}

/** One connection to the file; every tab of the account has its own. */
export async function openReplicaDatabase(fileName: string): Promise<ReplicaDatabase> {
  const engine = await engineAhead.catch(loadSharedFileEngine);
  const { api, vfs, releaseFile } = engine ? await openSharedFile(fileName, engine) : await openInIndexedDb();
  api.vfs_register(vfs, true);
  const connection = await api.open_v2(fileName);
  const session: SqlSession = {
    async all(sql, params = []) {
      const rows: SqlRow[] = [];
      for await (const statement of api.statements(connection, sql)) {
        if (params.length) api.bind_collection(statement, params as SQLiteCompatibleType[]);
        while (await api.step(statement) === SQLite.SQLITE_ROW) rows.push(api.row(statement) as SqlRow);
      }
      return rows;
    },
    async run(sql, rows) {
      if (!rows.length) return;
      for await (const statement of api.statements(connection, sql)) {
        for (const row of rows) {
          api.bind_collection(statement, row as SQLiteCompatibleType[]);
          await api.step(statement);
          await api.reset(statement);
        }
      }
    },
  };
  // The IndexedDB file system refuses this for an existing database.
  if (engine) await session.all("PRAGMA page_size = 16384");
  await session.all("PRAGMA cache_size = -64000; PRAGMA temp_store = memory; PRAGMA synchronous = full;");

  const queue = createSqlQueue();
  let hidden = false;
  const transact = <T>(kind: "read" | "write", work: (session: SqlSession) => Promise<T>) => queue(async () => {
    vfs.lastError = null;
    try {
      return await runTransaction(session, kind, work);
    } catch (error) {
      throw isStorageFull(error, vfs.lastError) ? new StorageFullError() : error;
    } finally {
      if (hidden) releaseFile();
    }
  });
  return {
    read: (work) => transact("read", work),
    write: (work) => transact("write", work),
    isAwaited: queue.isAwaited,
    close: () => queue(async () => { await api.close(connection); }),
    setHidden(next) {
      hidden = next;
      if (hidden) void queue(async () => releaseFile());
    },
  };
}
