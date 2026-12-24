import { makeId } from "#core/ids.ts";
import type { ApkgTranslationReport, ImportSample } from "#core/apkgNoteTranslation.ts";
import { serveImportGraph } from "#data/replica/importGraphPort.ts";
import {
  APKG_WORKER_PROTOCOL_VERSION,
  APKG_WORKER_VERSION_MESSAGE,
  isCurrentApkgWorkerMessage,
  parseApkgWorkerResponse,
  type ApkgWorkerRequest,
  type Unversioned,
} from "./apkgImportWorkerProtocol.ts";
import type { ImportGraph, ImportMediaFile } from "#data/workspaceRepository.ts";

export { ANKI_PACKAGE_MAX_BYTES } from "#core/apkgImportInternal.ts";
export type { ImportSample, NoteTypeSource } from "#core/apkgNoteTranslation.ts";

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
export function createInProcessImportGraph(counts: ImportGraphCounts, chunks: () => Parameters<typeof serveImportGraph>[1]): ImportGraph {
  return { ...counts, serve: (port, saveMedia) => serveImportGraph(port, chunks(), saveMedia), dispose() {} };
}

async function translateInProcess(file: Blob & { name: string }, onStep: (step: string) => void) {
  const [{ readAnkiPackage }, { translateAnkiPackage, createImportGraphChunks, describeImportGraph, readSampleMedia }] = await Promise.all([
    import("#core/apkgImportInternal.ts"),
    import("#core/apkgNoteTranslation.ts"),
  ]);
  const pkg = await readAnkiPackage(file, onStep);
  onStep("translate");
  const graph = await translateAnkiPackage(pkg);
  const description = describeImportGraph(graph);
  const descriptor: ApkgPreviewDescriptor = { ...description, sampleMedia: await readSampleMedia(graph, description.samples) };
  return { descriptor, commitGraph: createInProcessImportGraph(descriptor.counts, () => createImportGraphChunks(graph)) };
}

function translateInWorker(file: File, onStep: (step: string) => void, signal?: AbortSignal): Promise<{ descriptor: ApkgPreviewDescriptor; commitGraph: ImportGraph }> {
  const requestId = makeId();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./apkgImportWorker.ts", import.meta.url), { type: "module" });
    const send = (request: Unversioned<ApkgWorkerRequest>, transfer: Transferable[] = []) => worker.postMessage({ ...request, version: APKG_WORKER_PROTOCOL_VERSION }, transfer);
    /** Reads a response of this request; null after a visible failure. */
    const readResponse = (data: unknown, fail: (error: Error) => void, invalid: string) => {
      if (!isCurrentApkgWorkerMessage(data)) {
        fail(new Error(APKG_WORKER_VERSION_MESSAGE));
        return null;
      }
      const response = parseApkgWorkerResponse(data);
      if (!response.success || (response.output.requestId !== requestId && response.output.requestId !== "invalid")) {
        fail(new Error(invalid));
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
    worker.onerror = () => fail(new Error("APKG-Import-Worker ist unerwartet abgebrochen."));
    worker.onmessage = (event: MessageEvent<unknown>) => {
      const response = readResponse(event.data, fail, "APKG-Worker hat eine ungültige Nachricht geliefert.");
      if (!response) return;
      if (response.type === "progress") {
        onStep(response.step);
        return;
      }
      if (response.type !== "result") {
        fail(new Error("APKG-Worker hat vorzeitig Importdaten geliefert."));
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
            worker.onerror = () => stop(new Error("APKG-Import-Worker ist unerwartet abgebrochen."));
            worker.onmessage = (event: MessageEvent<unknown>) => {
              const message = readResponse(event.data, stop, "APKG-Worker hat eine ungültige Importnachricht geliefert.");
              if (message?.type === "served") finish(served);
              else if (message?.type === "media") {
                saveMedia(message.files as unknown as ImportMediaFile[])
                  .then(() => { if (stopServing) send({ type: "media-saved", requestId }); })
                  .catch((error) => stop(error instanceof Error ? error : new Error("Eine Mediendatei konnte nicht gespeichert werden.")));
              } else if (message) stop(new Error("APKG-Worker hat eine unerwartete Importnachricht geliefert."));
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
  if (!canUseWorker() && typeof window !== "undefined") throw new Error("APKG-Import benötigt einen unterstützten Web Worker.");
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
