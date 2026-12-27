import { encodeTranslationPart, translatePackageFile, type EncodedTranslationPart, type RowTranslator, type TranslationThreads } from "#core/apkgImportGraph.ts";
import { decodeAnkiPackageRows, detachPackageHead, type AnkiPackageHead, type AnkiPackageHeadMessage } from "#core/apkgImportInternal.ts";
import { createPackageTranslator, importIds } from "#core/apkgNoteTranslation.ts";
import { makeId } from "#core/ids.ts";
import { noteText } from "#data/replica/replicaRows.ts";
import { importStopped } from "./apkgImportWorkerProtocol.ts";

/** What all threads of one import share. */
export interface TranslationSettings { seed: string; importedAt: string }

export type TranslationThreadRequest =
  | { kind: "open"; head: AnkiPackageHeadMessage; file: Blob; settings: TranslationSettings }
  | { kind: "translate"; id: number; batch: Uint8Array<ArrayBuffer> };
export type TranslationThreadResponse = { id: number; part: EncodedTranslationPart } | { id: number; error: string };

/** Each thread adds about 110 MB to the peak of a large import; a third and fourth hardly shorten it. */
const THREADS = 2;

export function createRowTranslator(head: AnkiPackageHead, { seed, importedAt }: TranslationSettings, deflated: boolean): RowTranslator {
  const translate = createPackageTranslator(head, { importedAt, idOf: importIds(seed) });
  return async (batch) => encodeTranslationPart(await translate(decodeAnkiPackageRows(batch, head)), noteText, deflated);
}

function openThread(message: TranslationThreadRequest) {
  const worker = new Worker(new URL("./apkgTranslationWorker.ts", import.meta.url), { type: "module" });
  const waiting = new Map<number, { resolve(part: EncodedTranslationPart): void; reject(error: Error): void }>();
  let nextId = 0;
  worker.onmessage = ({ data }: MessageEvent<TranslationThreadResponse>) => {
    const caller = waiting.get(data.id);
    waiting.delete(data.id);
    if ("part" in data) caller?.resolve(data.part);
    else caller?.reject(new Error(data.error));
  };
  worker.onerror = () => {
    for (const { reject } of waiting.values()) reject(importStopped("Übersetzungs-Worker abgebrochen"));
  };
  worker.postMessage(message);
  const translate: RowTranslator = (batch) => new Promise((resolve, reject) => {
    nextId += 1;
    waiting.set(nextId, { resolve, reject });
    worker.postMessage({ kind: "translate", id: nextId, batch } satisfies TranslationThreadRequest, [batch.buffer]);
  });
  return { translate, close: () => worker.terminate() };
}

/** Translates a package file in this thread and, where workers can start workers, in two more. */
export function translateFile(file: Blob & { name: string }, onStep: (step: string) => void) {
  const settings = { seed: makeId(), importedAt: new Date().toISOString() };
  return translatePackageFile(file, {
    onStep,
    translatorFor: (head, large) => createRowTranslator(head, settings, large),
    openThreads(head): TranslationThreads | null {
      // One core stays with this thread, which reads the collection, and one with the app.
      if (typeof Worker !== "function" || navigator.hardwareConcurrency < THREADS + 2) return null;
      const message = { kind: "open" as const, head: detachPackageHead(head), file, settings };
      const threads = Array.from({ length: THREADS }, () => openThread(message));
      return { translators: threads.map(({ translate }) => translate), close: () => threads.forEach(({ close }) => close()) };
    },
  });
}
