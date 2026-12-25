import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { createReplicaRepository, type ReplicaConnection } from "#data/replica/replicaRepository.ts";
import { initialSnapshot, type ReplicaSnapshot } from "#data/replica/replicaSnapshot.ts";
import { LocalStorageError, StorageFullError } from "#data/replica/sqlDatabase.ts";
import type { ImportCommitResult } from "#data/replica/replicaImport.ts";
import type { ImportGraphPort } from "#data/workspaceRepository.ts";
import { createReplicaWorker, rememberReplica, replicaFileName, takeReplicaWorker } from "./replicaStart.ts";
import type { ReplicaRequest, ReplicaResponse } from "./replicaWorker.ts";

/** Another tab keeps the sync turn this long at most: a frozen one would otherwise hold it for good. */
const SYNC_TURN_MS = 30_000;

/**
 * Builds before SQLite kept the account in IndexedDB. The copy goes unless it holds changes that never reached the cloud.
 */
async function deleteFormerDatabase(userId: string) {
  const name = `core.workspace.entities.v5.${userId}`;
  if (!(await indexedDB.databases()).some((database) => database.name === name)) return;
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const unsent = await new Promise<number>((resolve, reject) => {
    const request = database.transaction("outbox").objectStore("outbox").count();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  database.close();
  if (!unsent) indexedDB.deleteDatabase(name);
}

type RequestBody = ReplicaRequest extends infer Request ? Request extends { id: number } ? Omit<Request, "id"> : never : never;

const closedError = () => new LocalStorageError("Der Speicher dieses Kontos ist geschlossen.");

function connectReplicaWorker(userId: string, initialState: WorkspaceState): ReplicaConnection {
  const fileName = replicaFileName(userId);
  const waiting = new Map<number, { resolve(value: any): void; reject(error: Error): void; onCommittedCards?: (count: number) => void }>();
  let nextId = 0;
  let worker: Worker | null = null;
  let closed = false;
  let listener: Parameters<ReplicaConnection["onDelta"]>[0] = () => {};

  const send = (request: ReplicaRequest, transfer: Transferable[] = []) => worker?.postMessage(request, transfer);
  const request = <T>(id: number, body: RequestBody, transfer?: Transferable[], onCommittedCards?: (count: number) => void) => new Promise<T>((resolve, reject) => {
    if (closed) {
      reject(closedError());
      return;
    }
    // After a worker that could not start or has died, the next call tries again with a new one.
    if (!worker) start().catch(() => undefined);
    waiting.set(id, { resolve, reject, onCommittedCards });
    send({ ...body, id } as ReplicaRequest, transfer);
  });
  const stop = (error: Error) => {
    worker?.terminate();
    worker = null;
    const callers = [...waiting.values()];
    waiting.clear();
    for (const { reject } of callers) reject(error);
  };
  const receive = ({ data }: MessageEvent<ReplicaResponse>) => {
    if (data.kind === "delta") {
      listener(data.delta, data.elsewhere);
      return;
    }
    const caller = waiting.get(data.id);
    if (data.kind === "committed-cards") {
      caller?.onCommittedCards?.(data.count);
      return;
    }
    waiting.delete(data.id);
    if (data.kind === "result") caller?.resolve(data.value);
    else caller?.reject(data.name === "StorageFullError" ? new StorageFullError() : Object.assign(new Error(data.message), { name: data.name }));
  };
  const sendVisibility = () => send({ kind: "visibility", hidden: document.visibilityState === "hidden" });
  function start(started = createReplicaWorker(userId)) {
    worker = started;
    started.onmessage = receive;
    // Failures of single calls arrive as messages, so this worker could not start or has died.
    started.onerror = () => stop(new LocalStorageError("Der Kartenspeicher dieses Geräts ist nicht erreichbar. Falls das so bleibt, lade CoRe neu."));
    sendVisibility();
    const opening = request<ReplicaSnapshot>(nextId += 1, { kind: "open", userId, fileName, initialState });
    opening.then(() => {
      rememberReplica(userId);
      return deleteFormerDatabase(userId);
    }).catch(() => undefined);
    opening.catch((error) => { if (worker === started) stop(error); });
    return opening;
  }
  // Left to the browser, the worker of a closed tab keeps the file for seconds; one that still stores a change may finish.
  const leavePage = () => { if (!waiting.size) stop(closedError()); };
  document.addEventListener("visibilitychange", sendVisibility);
  window.addEventListener("pagehide", leavePage);

  const isNewDevice = async () => {
    try {
      await (await navigator.storage.getDirectory()).getFileHandle(fileName);
      return false;
    } catch (error) {
      return (error as Error)?.name === "NotFoundError";
    }
  };

  return {
    async open() {
      const opening = takeReplicaWorker(userId);
      if (opening) return start(opening);
      // A new device shows the account first; its first call loads SQLite.
      return await isNewDevice() ? initialSnapshot(initialState) : start();
    },
    call: (operation, ...args) => request(nextId += 1, { kind: "call", operation, args }),
    async importGraph(graph, settings, { onMedia = async () => {}, onCommittedCards }) {
      const { port1, port2 } = new MessageChannel();
      const id = nextId += 1;
      let cause: unknown = null;
      const committing = request<ImportCommitResult>(id, { kind: "import", settings, port: port1 }, [port1], onCommittedCards);
      graph.serve(port2 as unknown as ImportGraphPort, onMedia).catch((error) => {
        cause = error;
        send({ kind: "cancel-import", id });
      });
      return committing.catch((error) => { throw cause ?? error; });
    },
    onDelta(next) { listener = next; },
    async exclusive(work) {
      if (!navigator.locks) return work();
      let release = () => {};
      const waitingTurn = new AbortController();
      const timer = setTimeout(() => waitingTurn.abort(), SYNC_TURN_MS);
      await new Promise<void>((granted) => {
        navigator.locks.request(`core-sync-${userId}`, { signal: waitingTurn.signal }, () => new Promise<void>((done) => {
          release = done;
          granted();
        })).catch(() => granted());
      });
      clearTimeout(timer);
      try {
        return await work();
      } finally {
        release();
      }
    },
    close() {
      document.removeEventListener("visibilitychange", sendVisibility);
      window.removeEventListener("pagehide", leavePage);
      const end = () => stop(closedError());
      if (worker) request(nextId += 1, { kind: "close" }).then(end, end);
      closed = true;
    },
  };
}

export const openReplicaRepository = ({ userId, initialState }: { userId: string; initialState: WorkspaceState }) => (
  createReplicaRepository({ userId, connection: connectReplicaWorker(userId, initialState) })
);
