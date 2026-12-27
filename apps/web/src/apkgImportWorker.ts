import { createImportGraphChunks, createImportMediaGroups, describeTranslatedPackage, readSampleMedia, type TranslatedPackage } from "#core/apkgImportGraph.ts";
import { translateFile } from "./apkgTranslation.ts";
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
let translatedPackage: TranslatedPackage | null = null;
let mediaSaved: ((error: string | null) => void) | null = null;

const saveMedia = (files: ImportMediaFile[]) => new Promise<void>((resolve, reject) => {
  mediaSaved = (error) => error === null ? resolve() : reject(new Error(error));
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
    mediaSaved?.(request.output.error);
    return;
  }

  if (request.output.type === "serve") {
    if (!translatedPackage || request.output.requestId !== activeRequestId) {
      post({ type: "error", requestId: request.output.requestId, message: "APKG-Vorschau ist nicht mehr verfügbar." });
      workerScope.close();
      return;
    }
    const translated = translatedPackage;
    translatedPackage = null;
    const streams = { chunks: createImportGraphChunks(translated), media: createImportMediaGroups(translated.mediaFiles) };
    await serveImportGraph(request.output.port as unknown as ImportGraphPort, streams, saveMedia);
    post({ type: "served", requestId: activeRequestId });
    return;
  }

  const { requestId, file } = request.output;
  try {
    translatedPackage = await translateFile(file as File, (step) => post({ type: "progress", requestId, step }));
    activeRequestId = requestId;
    post({ type: "progress", requestId, step: "preview" });
    const descriptor = await describeTranslatedPackage(translatedPackage);
    const sampleMedia = await readSampleMedia(translatedPackage.mediaFiles, descriptor.samples);
    post({ type: "result", requestId, result: { ...descriptor, sampleMedia } as any }, sampleMedia.map((file) => file.bytes.buffer as ArrayBuffer));
  } catch (error) {
    post({ type: "error", requestId, message: error instanceof Error ? error.message : "APKG konnte im Import-Worker nicht gelesen werden." });
    workerScope.close();
  }
};
