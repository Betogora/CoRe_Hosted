import { readAnkiPackage } from "#core/apkgImportInternal.ts";
import { createImportGraphChunks, describeImportGraph, readSampleMedia, translateAnkiPackage } from "#core/apkgNoteTranslation.ts";
import {
  APKG_WORKER_PROTOCOL_VERSION,
  APKG_WORKER_VERSION_MESSAGE,
  isCurrentApkgWorkerMessage,
  parseApkgWorkerRequest,
  type ApkgWorkerCallMethod,
  type ApkgWorkerResponse,
  type Unversioned,
} from "./apkgImportWorkerProtocol.ts";
import { runImportCommit, type ImportCommitHost, type ImportCommitSettings } from "./indexedDbImportCommit.ts";
import { openDatabase } from "./indexedDbStore.ts";
import type { WorkspaceDeckSummary } from "#data/workspaceRepository.ts";

interface WorkerScope {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: ApkgWorkerResponse, transfer?: Transferable[]): void;
  close(): void;
  indexedDB: IDBFactory;
}

const workerScope = globalThis as unknown as WorkerScope;
const post = (message: Unversioned<ApkgWorkerResponse>, transfer: Transferable[] = []) => {
  workerScope.postMessage({ ...message, version: APKG_WORKER_PROTOCOL_VERSION } as ApkgWorkerResponse, transfer);
};
let activeRequestId = "";
let translatedGraph: Awaited<ReturnType<typeof translateAnkiPackage>> | null = null;
let nextCallId = 0;
const pendingCalls = new Map<number, (result: unknown) => void>();

function call<T>(method: ApkgWorkerCallMethod, args: unknown = null, transfer: Transferable[] = []): Promise<T> {
  const callId = nextCallId += 1;
  return new Promise((resolve) => {
    pendingCalls.set(callId, resolve as (result: unknown) => void);
    post({ type: "call", requestId: activeRequestId, callId, method, args }, transfer);
  });
}

/** The main thread keeps the replica's write queue, in-memory outbox and shell; the worker asks it for each write. */
const host: ImportCommitHost = {
  async lockWrites() {
    const { shellDecks } = await call<{ shellDecks: WorkspaceDeckSummary[] }>("lock");
    return {
      shellDecks,
      stage: (inputs, overviewChanges, referenceAt) => call("stage", { inputs, overviewChanges, referenceAt }),
      release: (written) => call("release", written),
    };
  },
  reimportMatches: (ankiGuids, noteIds) => call("matches", { ankiGuids, noteIds }),
  saveMedia: (file) => call("media", file, [file.bytes.buffer]),
  committedCards: (count) => call("cards", count),
};

async function commit(settings: ImportCommitSettings) {
  const graph = translatedGraph!;
  translatedGraph = null;
  try {
    const database = await openDatabase(workerScope.indexedDB, settings.userId);
    try {
      const result = await runImportCommit(database, host, { cardCount: graph.cards.length, chunks: createImportGraphChunks(graph) }, settings);
      post({ type: "commit-done", requestId: activeRequestId, result: { ...result, scope: { ...result.scope } } });
    } finally {
      database.close();
    }
  } catch (error) {
    post({ type: "error", requestId: activeRequestId, message: error instanceof Error ? error.message : "Der Import konnte nicht gespeichert werden." });
  }
  workerScope.close();
}

workerScope.onmessage = async (event) => {
  if (!isCurrentApkgWorkerMessage(event.data)) {
    const requestId = (event.data as { requestId?: unknown } | null)?.requestId;
    post({ type: "error", requestId: typeof requestId === "string" ? requestId : "invalid", message: APKG_WORKER_VERSION_MESSAGE });
    workerScope.close();
    return;
  }
  const request = parseApkgWorkerRequest(event.data);
  if (!request.success) {
    post({ type: "error", requestId: "invalid", message: "Ungültige APKG-Worker-Nachricht." });
    workerScope.close();
    return;
  }

  if (request.output.type === "reply") {
    const resolve = pendingCalls.get(request.output.callId);
    pendingCalls.delete(request.output.callId);
    resolve?.(request.output.result);
    return;
  }

  if (request.output.type === "commit") {
    if (!translatedGraph || request.output.requestId !== activeRequestId) {
      post({ type: "error", requestId: request.output.requestId, message: "APKG-Vorschau ist nicht mehr verfügbar." });
      workerScope.close();
      return;
    }
    void commit(request.output.settings as unknown as ImportCommitSettings);
    return;
  }

  const { requestId, file } = request.output;
  try {
    const pkg = await readAnkiPackage(file as File, (step) => post({ type: "progress", requestId, step }));
    post({ type: "progress", requestId, step: "translate" });
    translatedGraph = await translateAnkiPackage(pkg);
    activeRequestId = requestId;
    post({ type: "progress", requestId, step: "preview" });
    const descriptor = describeImportGraph(translatedGraph);
    const sampleMedia = await readSampleMedia(translatedGraph, descriptor.samples);
    post({ type: "result", requestId, result: { ...descriptor, sampleMedia } as any }, sampleMedia.map((file) => file.bytes.buffer as ArrayBuffer));
  } catch (error) {
    post({ type: "error", requestId, message: error instanceof Error ? error.message : "APKG konnte im Import-Worker nicht gelesen werden." });
    workerScope.close();
  }
};
