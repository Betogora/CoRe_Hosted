import type { WorkspaceState } from "#core/coreWorkspace.ts";
import { readImportGraph } from "#data/replica/importGraphPort.ts";
import type { ImportCommitSettings } from "#data/replica/replicaImport.ts";
import type { ReplicaDelta } from "#data/replica/replicaSnapshot.ts";
import { createReplicaStore, type ReplicaMessage, type ReplicaOperations } from "#data/replica/replicaStore.ts";
import type { ImportGraphPort } from "#data/workspaceRepository.ts";
import { openReplicaDatabase, type ReplicaDatabase } from "./replicaSqlite.ts";

export type ReplicaRequest =
  /** Opens the file ahead of `open`, which names the account. */
  | { kind: "prepare"; fileName: string }
  | { kind: "open"; id: number; userId: string; fileName: string; initialState: WorkspaceState }
  | { kind: "call"; id: number; operation: keyof ReplicaOperations; args: unknown[] }
  | { kind: "import"; id: number; settings: ImportCommitSettings; port: MessagePort }
  | { kind: "cancel-import"; id: number }
  | { kind: "visibility"; hidden: boolean }
  | { kind: "close"; id: number };

export type ReplicaResponse =
  | { kind: "result"; id: number; value: unknown }
  | { kind: "error"; id: number; name: string; message: string }
  | { kind: "delta"; delta: ReplicaDelta; elsewhere: boolean }
  | { kind: "committed-cards"; id: number; count: number };

interface WorkerScope {
  onmessage: ((event: MessageEvent<ReplicaRequest>) => void) | null;
  postMessage(message: ReplicaResponse): void;
}

const scope = globalThis as unknown as WorkerScope;
const imports = new Map<number, ReturnType<typeof readImportGraph>>();
let hidden = false;
let prepared: { fileName: string; database: Promise<ReplicaDatabase> } | null = null;
let opened: Promise<{ database: ReplicaDatabase; store: ReturnType<typeof createReplicaStore> }>;

async function open({ userId, fileName, initialState }: Extract<ReplicaRequest, { kind: "open" }>) {
  const database = await (prepared?.fileName === fileName ? prepared.database : openReplicaDatabase(fileName));
  database.setHidden(hidden);
  // The account's other tabs, each with a worker like this one.
  const tabs = new BroadcastChannel(`core-replica-${userId}`);
  const store = createReplicaStore({
    database,
    userId,
    publish(message) {
      scope.postMessage({ kind: "delta", delta: message.delta, elsewhere: false });
      tabs.postMessage(message);
    },
  });
  tabs.onmessage = ({ data }: MessageEvent<ReplicaMessage>) => {
    store.changedElsewhere(data);
    scope.postMessage({ kind: "delta", delta: data.delta, elsewhere: true });
  };
  return { database, store, snapshot: await store.open(initialState) };
}

async function answer(request: Exclude<ReplicaRequest, { kind: "prepare" | "visibility" | "cancel-import" }>): Promise<unknown> {
  if (request.kind === "open") {
    const opening = open(request);
    opened = opening;
    return (await opening).snapshot;
  }
  const { store } = await opened;
  if (request.kind === "close") return store.close();
  if (request.kind === "call") return (store.operations[request.operation] as (...args: unknown[]) => Promise<unknown>)(...request.args);
  const graph = readImportGraph(request.port as unknown as ImportGraphPort);
  imports.set(request.id, graph);
  try {
    return await store.commitImport(graph.chunks, request.settings, (count) => scope.postMessage({ kind: "committed-cards", id: request.id, count }));
  } finally {
    imports.delete(request.id);
  }
}

scope.onmessage = async ({ data: request }) => {
  if (request.kind === "prepare") {
    prepared = { fileName: request.fileName, database: openReplicaDatabase(request.fileName) };
    prepared.database.catch(() => undefined);
  } else if (request.kind === "visibility") {
    hidden = request.hidden;
    void opened?.then(({ database }) => database.setHidden(hidden), () => undefined);
  } else if (request.kind === "cancel-import") {
    imports.get(request.id)?.cancel(new Error("Der Import wurde abgebrochen."));
  } else {
    try {
      scope.postMessage({ kind: "result", id: request.id, value: await answer(request) });
    } catch (error) {
      const { name, message } = error as Error;
      scope.postMessage({ kind: "error", id: request.id, name, message });
    }
  }
};
