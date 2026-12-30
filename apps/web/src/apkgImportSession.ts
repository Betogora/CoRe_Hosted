import type { ApkgCreationPreview } from "./creationWorkflow.ts";
import type { ApkgTranslationReport } from "#core/apkgNoteTranslation.ts";
import type { CoreMode, Deck } from "#core/coreTypes.ts";

export interface ApkgImportJob {
  fileName?: string;
  fileSize?: number;
  status: string;
  warnings: string[];
  errors: string[];
}

export type ApkgProgressPhase = "analyzing" | "committing";

/** Percent of the analysis that is done when a step begins. */
export const ANALYSIS_PROGRESS_BY_STEP: Record<string, number> = {
  validate: 5,
  collection: 25,
  cards: 50,
  translate: 70,
  preview: 85,
};

/** The cards are stored on the device; cloud and media sync may still be running. */
export interface ImportCompletion {
  deck: Deck;
  createdCount: number;
  reimport: { keptLocalEdits: number; olderInPackage: number; missingInPackage: number } | null;
  rootDeckIds: string[];
  allDueVariants: boolean;
  /** What the package lacked; only this session knows it. */
  report: ApkgTranslationReport;
}

export interface ApkgImportSession {
  version: number;
  selectedFile: File | null;
  job: ApkgImportJob | null;
  preview: ApkgCreationPreview | null;
  /** Null until chosen; the panel then shows the setting of a deck that already exists. */
  coreMode: CoreMode | null;
  allDueVariants: boolean;
  isParsing: boolean;
  /** Null outside the package analysis. */
  analysisAbort: AbortController | null;
  /** Delivered to the creation screen once it is shown, so a takeover finishing elsewhere does not navigate. */
  completion: ImportCompletion | null;
  phaseProgress: { phase: ApkgProgressPhase; percent: number } | null;
}

export function createEmptyApkgImportSession(version = 0): ApkgImportSession {
  return {
    version,
    selectedFile: null,
    job: null,
    preview: null,
    coreMode: null,
    allDueVariants: false,
    isParsing: false,
    analysisAbort: null,
    completion: null,
    phaseProgress: null,
  };
}

export function hasVisibleApkgImportSession(session: ApkgImportSession): boolean {
  return Boolean(session.selectedFile || session.job || session.preview || session.completion || session.isParsing);
}

export function resolveApkgCreationMethod<T extends string>(requestedMethod: T, session: ApkgImportSession): T | "import" {
  if (requestedMethod) return requestedMethod;
  return hasVisibleApkgImportSession(session) ? "import" : requestedMethod;
}

export function disposeApkgImportPreview(session: ApkgImportSession): void {
  session.analysisAbort?.abort();
  session.preview?.commitGraph.dispose();
}
