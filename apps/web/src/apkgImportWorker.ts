import { readAnkiPackage } from "#core/apkgImportInternal.ts";
import { createImportGraphChunks, describeImportGraph, readSampleMedia, translateAnkiPackage } from "#core/apkgNoteTranslation.ts";
import {
  APKG_WORKER_PROTOCOL_VERSION,
  APKG_WORKER_VERSION_MESSAGE,
  isCurrentApkgWorkerMessage,
  parseApkgWorkerRequest,
  type ApkgWorkerResponse,
  type Unversioned,
} from "./apkgImportWorkerProtocol.ts";
import { serveImportGraph } from "#data/replica/importGraphPort.ts";
import type { ImportGraphPort, ImportMediaFile } from "#data/workspaceRepository.ts";

interface WorkerScope {
  onmessage: ((event: MessageEvent<unknown>) => void) | null;
  postMessage(message: ApkgWorkerResponse, transfer?: Transferable[]): void;
  close(): void;
}

const workerScope = globalThis as unknown as WorkerScope;
const post = (message: Unversioned<ApkgWorkerResponse>, transfer: Transferable[] = []) => {
  workerScope.postMessage({ ...message, version: APKG_WORKER_PROTOCOL_VERSION } as ApkgWorkerResponse, transfer);
};
let activeRequestId = "";
let translatedGraph: Awaited<ReturnType<typeof translateAnkiPackage>> | null = null;
let mediaSaved: (() => void) | null = null;

const saveMedia = (files: ImportMediaFile[]) => new Promise<void>((resolve) => {
  mediaSaved = resolve;
  post({ type: "media", requestId: activeRequestId, files: files.map((file) => ({ ...file, bytes: file.bytes as Uint8Array<ArrayBuffer> })) }, files.map(({ bytes }) => bytes.buffer as ArrayBuffer));
});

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

  if (request.output.type === "media-saved") {
    mediaSaved?.();
    return;
  }

  if (request.output.type === "serve") {
    if (!translatedGraph || request.output.requestId !== activeRequestId) {
      post({ type: "error", requestId: request.output.requestId, message: "APKG-Vorschau ist nicht mehr verfügbar." });
      workerScope.close();
      return;
    }
    const graph = translatedGraph;
    translatedGraph = null;
    await serveImportGraph(request.output.port as unknown as ImportGraphPort, createImportGraphChunks(graph), saveMedia);
    post({ type: "served", requestId: activeRequestId });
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
