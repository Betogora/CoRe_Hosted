import { makeId } from "./coreModel.ts";
import type { Card, Note } from "./coreTypes.ts";
import type { ApkgTranslationReport, ImportDeck, ImportReviewEvent, ImportSample, NoteSource, NoteTypeSource } from "./apkgNoteTranslation.ts";
import {
  APKG_WORKER_PROTOCOL_VERSION,
  APKG_WORKER_VERSION_MESSAGE,
  isCurrentApkgWorkerMessage,
  parseApkgWorkerResponse,
  type ApkgWorkerCallMethod,
  type ApkgWorkerRequest,
  type Unversioned,
} from "./apkgImportWorkerProtocol.ts";
import type { ImportCommitHost, ImportCommitResult, ImportCommitSettings, ImportWriteLease } from "./indexedDbImportCommit.ts";

export { ANKI_PACKAGE_MAX_BYTES } from "./apkgImportInternal.ts";
export type { ImportSample, NoteTypeSource } from "./apkgNoteTranslation.ts";

/** Its bytes are already checked against the SHA-1. */
export interface ImportMediaFile {
  name: string;
  sha1: string;
  size: number;
  mimeType: string;
  bytes: Uint8Array;
}

export type ImportGraphChunk =
  | { kind: "decks"; decks: ImportDeck[] }
  | { kind: "note-type-sources"; values: NoteTypeSource[] }
  | { kind: "notes"; notes: Note[]; noteSources: NoteSource[]; cards: Card[] }
  | { kind: "reviews"; values: ImportReviewEvent[] }
  | { kind: "media"; file: ImportMediaFile };

/** The replica the commit writes into, with the main thread's answers to the commit's calls. */
export interface ImportCommitTarget extends ImportCommitHost {
  database: IDBDatabase;
}

interface ImportGraphCounts {
  deckCount: number;
  noteCount: number;
  cardCount: number;
  reviewEventCount: number;
  mediaCount: number;
  ankiGuids: string[];
}

/** Translated package; a package read in the worker stays there and is written from there. */
export interface ImportCommitGraph extends ImportGraphCounts {
  commit(target: ImportCommitTarget, settings: ImportCommitSettings): Promise<ImportCommitResult>;
  dispose(): void;
}

export interface ApkgImportPreview {
  fileName: string;
  fileSize: number;
  rootDeckName: string;
  ankiDeckIds: string[];
  report: ApkgTranslationReport;
  samples: ImportSample[];
  /** Media of the samples for the preview only; the commit reads every file again. */
  sampleMedia: ImportMediaFile[];
  commitGraph: ImportCommitGraph;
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

/** Writes the chunks in this thread: Node tests and scripts, and graphs built in the app such as the demo. */
export function createInProcessImportGraph(counts: ImportGraphCounts, chunks: () => AsyncIterable<ImportGraphChunk> | Iterable<ImportGraphChunk>): ImportCommitGraph {
  return {
    ...counts,
    async commit(target, settings) {
      const { runImportCommit } = await import("./indexedDbImportCommit.ts");
      return runImportCommit(target.database, target, { cardCount: counts.cardCount, chunks: chunks() }, settings);
    },
    dispose() {},
  };
}

async function translateInProcess(file: Blob & { name: string }, onStep: (step: string) => void) {
  const [{ readAnkiPackage }, { translateAnkiPackage, createImportGraphChunks, describeImportGraph, readSampleMedia }] = await Promise.all([
    import("./apkgImportInternal.ts"),
    import("./apkgNoteTranslation.ts"),
  ]);
  const pkg = await readAnkiPackage(file, onStep);
  onStep("translate");
  const graph = await translateAnkiPackage(pkg);
  const description = describeImportGraph(graph);
  const descriptor: ApkgPreviewDescriptor = { ...description, sampleMedia: await readSampleMedia(graph, description.samples) };
  return { descriptor, commitGraph: createInProcessImportGraph(descriptor.counts, () => createImportGraphChunks(graph)) };
}

function translateInWorker(file: File, onStep: (step: string) => void, signal?: AbortSignal): Promise<{ descriptor: ApkgPreviewDescriptor; commitGraph: ImportCommitGraph }> {
  const requestId = makeId();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./apkgImportWorker.ts", import.meta.url), { type: "module" });
    const send = (request: Unversioned<ApkgWorkerRequest>) => worker.postMessage({ ...request, version: APKG_WORKER_PROTOCOL_VERSION });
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
    let stopCommit: ((error: Error) => void) | null = null;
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
        fail(new Error("APKG-Worker hat vorzeitig Commitdaten geliefert."));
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
            if (stopCommit) stopCommit(new DOMException("APKG-Import wurde abgebrochen.", "AbortError"));
            else cleanup();
          },
          commit(target, settings) {
            return new Promise<ImportCommitResult>((resolveCommit, rejectCommit) => {
              let lease: ImportWriteLease | null = null;
              let stopped = false;
              const stop = (error: Error) => {
                if (stopped) return;
                stopped = true;
                stopCommit = null;
                // The worker's open transaction ends with it; the replica's write queue must not wait for it.
                void lease?.release(null);
                lease = null;
                cleanup();
                rejectCommit(error);
              };
              stopCommit = stop;
              const answer = async (method: ApkgWorkerCallMethod, args: any): Promise<unknown> => {
                if (method === "lock") {
                  const granted = await target.lockWrites();
                  if (stopped) {
                    await granted.release(null);
                    return null;
                  }
                  lease = granted;
                  return { shellDecks: granted.shellDecks };
                }
                if (method === "stage") return lease!.stage(args.inputs, args.overviewChanges, args.referenceAt);
                if (method === "release") {
                  const held = lease!;
                  lease = null;
                  return held.release(args);
                }
                if (method === "matches") return target.reimportMatches(args.ankiGuids, args.noteIds);
                if (method === "media") return target.saveMedia(args);
                return target.committedCards(args);
              };
              worker.onerror = () => stop(new Error("APKG-Import-Worker ist unerwartet abgebrochen."));
              worker.onmessage = (commitEvent: MessageEvent<unknown>) => {
                const commitResponse = readResponse(commitEvent.data, stop, "APKG-Worker hat eine ungültige Commit-Nachricht geliefert.");
                if (!commitResponse || stopped) return;
                if (commitResponse.type === "commit-done") {
                  stopped = true;
                  stopCommit = null;
                  cleanup();
                  resolveCommit(commitResponse.result as unknown as ImportCommitResult);
                  return;
                }
                if (commitResponse.type !== "call") {
                  stop(new Error("APKG-Worker hat eine unerwartete Commit-Nachricht geliefert."));
                  return;
                }
                const { callId, method, args } = commitResponse;
                answer(method, args)
                  .then((result) => { if (!stopped) send({ type: "reply", requestId, callId, result }); })
                  .catch((error) => stop(error instanceof Error ? error : new Error("APKG-Commit ist fehlgeschlagen.")));
              };
              send({ type: "commit", requestId, settings: settings as unknown as Extract<ApkgWorkerRequest, { type: "commit" }>["settings"] });
            });
          },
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
