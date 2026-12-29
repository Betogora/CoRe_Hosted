import { assertAnkiPackageSize } from "#core/apkgImportInternal.ts";
import { makeId } from "#core/ids.ts";
import type { ImportSample } from "#core/apkgImportGraph.ts";
import type { ApkgTranslationReport } from "#core/apkgNoteTranslation.ts";
import { serveImportGraph, type ImportGraphStreams } from "#data/replica/importGraphPort.ts";
import {
  APKG_WORKER_PROTOCOL_VERSION,
  APKG_WORKER_VERSION_MESSAGE,
  importStopped,
  isCurrentApkgWorkerMessage,
  parseApkgWorkerResponse,
  type ApkgWorkerRequest,
  type Unversioned,
} from "./apkgImportWorkerProtocol.ts";
import type { ImportGraph, ImportMediaFile } from "#data/workspaceRepository.ts";

export type { ImportSample } from "#core/apkgImportGraph.ts";
export type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";

type ImportGraphCounts = Omit<ImportGraph, "serve" | "dispose">;

export interface ApkgImportPreview {
  fileName: string;
  fileSize: number;
  rootDeckName: string;
  ankiDeckIds: string[];
  report: ApkgTranslationReport;
  samples: ImportSample[];
  /** Media of the samples for the preview only; the commit reads every file again. */
  sampleMedia: ImportMediaFile[];
  commitGraph: ImportGraph;
}

interface ApkgPreviewDescriptor {
  rootDeckName: string;
  ankiDeckIds: string[];
  report: ApkgTranslationReport;
  samples: ImportSample[];
  sampleMedia: ImportMediaFile[];
  counts: ImportGraphCounts;
}

function canUseWorker(): boolean {
  return typeof Worker === "function";
}

/** Serves the chunks from this thread: Node tests and scripts, and graphs built in the app such as the demo. */
export function createInProcessImportGraph(counts: ImportGraphCounts, streams: () => ImportGraphStreams): ImportGraph {
  return { ...counts, serve: (port, saveMedia) => serveImportGraph(port, streams(), saveMedia), dispose() {} };
}

async function translateInProcess(file: Blob & { name: string }, onStep: (step: string) => void) {
  const [{ translateFile }, { createImportGraphChunks, createImportMediaGroups, describeTranslatedPackage, readSampleMedia }] = await Promise.all([import("./apkgTranslation.ts"), import("#core/apkgImportGraph.ts")]);
  const translated = await translateFile(file, onStep);
  const description = await describeTranslatedPackage(translated);
  const descriptor: ApkgPreviewDescriptor = { ...description, sampleMedia: await readSampleMedia(translated.mediaFiles, description.samples) };
  return { descriptor, commitGraph: createInProcessImportGraph(descriptor.counts, () => ({ chunks: createImportGraphChunks(translated), media: createImportMediaGroups(translated.mediaFiles) })) };
}

function translateInWorker(file: File, onStep: (step: string) => void, signal?: AbortSignal): Promise<{ descriptor: ApkgPreviewDescriptor; commitGraph: ImportGraph }> {
  const requestId = makeId();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./apkgImportWorker.ts", import.meta.url), { type: "module" });
    const send = (request: Unversioned<ApkgWorkerRequest>, transfer: Transferable[] = []) => worker.postMessage({ ...request, version: APKG_WORKER_PROTOCOL_VERSION }, transfer);
    /** Reads a response of this request; null after a visible failure. */
    const readResponse = (data: unknown, fail: (error: Error) => void) => {
      if (!isCurrentApkgWorkerMessage(data)) {
        fail(new Error(APKG_WORKER_VERSION_MESSAGE));
        return null;
      }
      const response = parseApkgWorkerResponse(data);
      if (!response.success || (response.output.requestId !== requestId && response.output.requestId !== "invalid")) {
        fail(importStopped("ungültige Worker-Nachricht"));
        return null;
      }
      if (response.output.type === "error") {
        fail(new Error(response.output.message));
        return null;
      }
      return response.output;
    };
    let settled = false;
    let stopServing: ((error: Error) => void) | null = null;
    const cleanup = () => {
      signal?.removeEventListener("abort", abort);
      worker.terminate();
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const abort = () => fail(new DOMException("APKG-Import wurde abgebrochen.", "AbortError"));
    signal?.addEventListener("abort", abort, { once: true });
    worker.onerror = () => fail(importStopped("Worker abgebrochen"));
    worker.onmessage = (event: MessageEvent<unknown>) => {
      const response = readResponse(event.data, fail);
      if (!response) return;
      if (response.type === "progress") {
        onStep(response.step);
        return;
      }
      if (response.type !== "result") {
        fail(importStopped("Importdaten vor dem Ergebnis"));
        return;
      }
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      const descriptor = response.result as unknown as ApkgPreviewDescriptor;
      resolve({
        descriptor,
        commitGraph: {
          ...descriptor.counts,
          dispose() {
            if (stopServing) stopServing(new DOMException("APKG-Import wurde abgebrochen.", "AbortError"));
            else cleanup();
          },
          serve: (port, saveMedia) => new Promise<void>((served, rejected) => {
            const finish = (settle: () => void) => {
              if (!stopServing) return;
              stopServing = null;
              cleanup();
              settle();
            };
            const stop = (error: Error) => finish(() => rejected(error));
            stopServing = stop;
            worker.onerror = () => stop(importStopped("Worker abgebrochen"));
            worker.onmessage = (event: MessageEvent<unknown>) => {
              const message = readResponse(event.data, stop);
              if (message?.type === "served") finish(served);
              else if (message?.type === "media") {
                const answer = (error: string | null) => { if (stopServing) send({ type: "media-saved", requestId, error }); };
                saveMedia(message.files as unknown as ImportMediaFile[])
                  .then(() => answer(null), (error) => answer(error instanceof Error && error.message || "Eine Mediendatei konnte nicht gespeichert werden."));
              } else if (message) stop(importStopped("unerwartete Importnachricht"));
            };
            send({ type: "serve", requestId, port: port as unknown as MessagePort }, [port as unknown as MessagePort]);
          }),
        },
      });
    };
    send({ type: "parse", requestId, file });
  });
}

/** The graph stays in the worker until it is committed or disposed. */
export async function createApkgImportPreview(
  file: Blob & { name: string; size: number },
  { onStep = () => {}, signal }: { onStep?: (step: string) => void; signal?: AbortSignal } = {},
): Promise<ApkgImportPreview> {
  assertAnkiPackageSize(file);
  if (!canUseWorker() && typeof window !== "undefined") throw importStopped("kein Web Worker");
  const { descriptor, commitGraph } = canUseWorker()
    ? await translateInWorker(file as File, onStep, signal)
    : await translateInProcess(file, onStep);
  if (descriptor.report.errors.length > 0) {
    commitGraph.dispose();
    throw new Error(descriptor.report.errors[0]);
  }
  return {
    fileName: file.name,
    fileSize: file.size,
    rootDeckName: descriptor.rootDeckName,
    ankiDeckIds: descriptor.ankiDeckIds,
    report: descriptor.report,
    samples: descriptor.samples,
    sampleMedia: descriptor.sampleMedia ?? [],
    commitGraph,
  };
}
