import { ANALYSIS_PROGRESS_BY_STEP } from "./apkgImportSession.ts";
import { summarizeImport } from "./apkgImportReport.ts";
import type { CreationWorkflow } from "./creationWorkflow.ts";

/** The analysis fills the first part of the bar, the takeover the rest. */
const ANALYSIS_SHARE = 0.4;
const FAILED = "Der Import hat nicht geklappt. Versuche es erneut.";

interface ImportOptions {
  signal: AbortSignal;
  /** `committing` ends the time in which the learner can still cancel. */
  onProgress: (percent: number, committing: boolean) => void;
}

/** Reads and takes over an Anki package without the choices of the import screen; both stay changeable at the deck. */
export async function importWithDefaults(workflow: Pick<CreationWorkflow, "parseApkgFile" | "commitApkgPreview">, file: File, { signal, onProgress }: ImportOptions) {
  const { preview, job } = await workflow.parseApkgFile(file, { signal, onStep: (step) => onProgress(Math.round((ANALYSIS_PROGRESS_BY_STEP[step] ?? 0) * ANALYSIS_SHARE), false) });
  if (signal.aborted) {
    preview?.commitGraph.dispose();
    return null;
  }
  if (!preview) return { message: job.errors[0] ?? FAILED };
  try {
    onProgress(100 * ANALYSIS_SHARE, true);
    const result = await workflow.commitApkgPreview(preview, {
      coreMode: { value: "on", chosen: false },
      onProgress: (percent) => onProgress(Math.round(100 * ANALYSIS_SHARE + percent * (1 - ANALYSIS_SHARE)), true),
    });
    if (!result.rootDeck) return { message: FAILED };
    const { fieldLists, missingMedia, warnings } = summarizeImport(preview.report);
    return {
      result,
      deck: result.rootDeck,
      cards: result.createdCount,
      notices: [fieldLists?.message, missingMedia?.message, ...warnings.map(({ message }) => message)].filter((notice) => notice !== undefined),
    };
  } catch (error) {
    return { message: error instanceof Error ? error.message : FAILED };
  } finally {
    preview.commitGraph.dispose();
  }
}
