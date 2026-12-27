import { encodedPartBuffers, type RowTranslator } from "#core/apkgImportGraph.ts";
import { attachPackageHead } from "#core/apkgImportInternal.ts";
import { createRowTranslator, type TranslationThreadRequest, type TranslationThreadResponse } from "./apkgTranslation.ts";
import { importStopped } from "./apkgImportWorkerProtocol.ts";

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<TranslationThreadRequest>) => void) | null;
  postMessage(message: TranslationThreadResponse, transfer?: Transferable[]): void;
};
let translate: RowTranslator;

scope.onmessage = async ({ data }) => {
  if (data.kind === "open") {
    translate = createRowTranslator(attachPackageHead(data.head, data.file), data.settings, true);
    return;
  }
  try {
    const part = await translate(data.batch);
    scope.postMessage({ id: data.id, part }, encodedPartBuffers(part));
  } catch (error) {
    scope.postMessage({ id: data.id, error: error instanceof Error ? error.message : importStopped().message });
  }
};
