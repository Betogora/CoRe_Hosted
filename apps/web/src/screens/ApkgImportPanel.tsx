import React from "react";
import { AlertCircle, ChevronDown, ChevronLeft, ChevronRight, Database } from "lucide-react";
import type { CreationWorkflow } from "../creationWorkflow.ts";
import type { ApkgImportJob, ApkgImportSession, ApkgProgressPhase, ImportCompletion } from "../apkgImportSession.ts";
import { ANKI_PACKAGE_MAX_BYTES, type ImportSample } from "../apkgImport.ts";
import { ActionButton, IconButton } from "../ui/actionUi.tsx";
import { NoteCardContent } from "../ui/NoteCardContent.tsx";
import { NoteLayoutContext, type NoteLayoutSource } from "../ui/noteLayoutContext.ts";
import { CoreModeControl, CoreSegmentedControl, SoftPanel } from "../ui/coreUi.tsx";
import { CoreVariantHint } from "../ui/InfoHint.tsx";
import { FileDropField } from "../ui/FileDropField.tsx";
import { MetricRow } from "../ui/MetricRow.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { sharedFileTarget } from "../sharedFile.ts";
import { isTextImportFile } from "#core/textImport.ts";
import type { Deck } from "#core/coreTypes.ts";
import { shownMedia } from "#core/coreModel.ts";
import { VARIANT_STOCK_SIZE } from "#data/variantSupply.ts";
import { ImportFileCard } from "./ImportFileCard.tsx";
import type { InterruptedImport, ImportMediaFile } from "#data/workspaceRepository.ts";

type ApkgWorkflow = Pick<CreationWorkflow, "commitApkgPreview" | "parseApkgFile">;

export interface ApkgImportPanelProps {
  decks: Deck[];
  workflow: ApkgWorkflow;
  session: ApkgImportSession;
  onSessionChange: React.Dispatch<React.SetStateAction<ApkgImportSession>>;
  isSessionCurrent: (version: number) => boolean;
  onResetSession: (disposeWorker?: boolean) => void;
  onCompleted: (completion: ImportCompletion) => unknown;
  onTextFile: (file: File) => unknown;
  interruptedImport?: InterruptedImport | null;
  /** A package dropped on the app; the panel takes it once and reads it like a chosen file. */
  pendingFile?: File | null;
  onPendingFileTaken?: () => void;
}

type ImportUiStatus = "idle" | "analyzing" | "preview" | "committing" | "failed" | "cancelled";

const ANALYSIS_PROGRESS_BY_STEP: Record<string, number> = {
  validate: 5,
  collection: 25,
  cards: 50,
  translate: 70,
  preview: 85,
};

const APKG_SAMPLE_CARD_LIMIT = 3;
const VARIANT_SCOPES = [{ value: "next", label: `Die nächsten ${VARIANT_STOCK_SIZE}` }, { value: "due", label: "Alle fälligen" }] as const;
const IMPORT_FILE_ACCEPT = ".apkg,.colpkg,.txt,.csv,.tsv";

/** What is imported beside how its cards look. */
export const IMPORT_COLUMNS = "lg:grid-cols-[28rem_minmax(0,1fr)]";
const formatCount = (value: number) => value.toLocaleString("de-DE");

const EMPTY_MEDIA: ImportMediaFile[] = [];

function normalizeProgress(percent: number): number {
  return Math.max(0, Math.min(100, Math.round(percent)));
}

function useSampleMediaUrls(files: ImportMediaFile[]) {
  const [urlsBySha1, setUrlsBySha1] = React.useState<Record<string, string>>({});
  React.useEffect(() => {
    if (typeof URL.createObjectURL !== "function") return undefined;
    const urls = Object.fromEntries(files.map((file) => [file.sha1, URL.createObjectURL(new Blob([file.bytes as BlobPart], { type: file.mimeType }))]));
    setUrlsBySha1(urls);
    return () => Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
  }, [files]);
  return urlsBySha1;
}

function ImportCardSample({ note, card, noteTypeSource, urlsBySha1 }: ImportSample & { urlsBySha1: Record<string, string> }) {
  const mediaUrls = React.useMemo(
    () => Object.fromEntries(Object.entries(shownMedia(note, noteTypeSource)).flatMap(([name, sha1]) => urlsBySha1[sha1] ? [[name, urlsBySha1[sha1]]] : [])),
    [note, noteTypeSource, urlsBySha1],
  );
  // The package is not saved yet, so the preview reads its template from the translation.
  const layout = React.useMemo<NoteLayoutSource>(() => ({
    loadNoteTypeSource: async () => noteTypeSource,
    loadMediaText: async (sha1) => urlsBySha1[sha1] ? (await fetch(urlsBySha1[sha1])).text() : null,
    deckName: () => "",
  }), [noteTypeSource, urlsBySha1]);
  return (
    <div className="grid content-center rounded-panel border border-core-border py-2">
      <NoteLayoutContext.Provider value={layout}>
        <NoteCardContent note={note} card={card} surface="preview" revealed onReveal={() => undefined} mediaUrls={mediaUrls} />
      </NoteLayoutContext.Provider>
    </div>
  );
}

/** Pages through the samples of an import; `samples` is never empty. */
export function ImportSamplePreview({ samples, urlsBySha1, className = "" }: { samples: ImportSample[]; urlsBySha1: Record<string, string>; className?: string }) {
  const headingId = React.useId();
  const [requested, setRequested] = React.useState(0);
  const shown = Math.min(requested, samples.length - 1);
  const previousRef = React.useRef<HTMLButtonElement>(null);
  const nextRef = React.useRef<HTMLButtonElement>(null);
  // The button that just reached an end turns disabled and would drop the keyboard focus to the page.
  const page = (index: number) => {
    setRequested(index);
    if (index === 0) nextRef.current?.focus();
    if (index === samples.length - 1) previousRef.current?.focus();
  };
  return (
    <section className={`core-surface-raised grid min-w-0 grid-rows-[auto_1fr] gap-4 rounded-panel p-4 sm:p-6 ${className}`} aria-labelledby={headingId} data-testid="import-sample-preview">
      <div className="flex min-h-control items-center justify-between gap-4">
        <h3 id={headingId} className="core-heading-2 text-core-text">Vorschau</h3>
        {samples.length > 1 ? (
          <div role="group" aria-label="Beispielkarte" className="flex items-center gap-1">
            <IconButton ref={previousRef} icon={ChevronLeft} label="Vorige Karte" disabled={shown === 0} onClick={() => page(shown - 1)} />
            <p className="w-16 text-center core-body font-semibold tabular-nums text-core-text" aria-live="polite">{shown + 1} von {samples.length}</p>
            <IconButton ref={nextRef} icon={ChevronRight} label="Nächste Karte" disabled={shown === samples.length - 1} onClick={() => page(shown + 1)} />
          </div>
        ) : null}
      </div>
      <ImportCardSample key={samples[shown].card.id} {...samples[shown]} urlsBySha1={urlsBySha1} />
    </section>
  );
}

export function ApkgImportPanel({ decks, workflow, session, onSessionChange, isSessionCurrent, onResetSession, onCompleted, onTextFile, interruptedImport = null, pendingFile = null, onPendingFileTaken }: ApkgImportPanelProps) {
  const [prefersReducedMotion, setPrefersReducedMotion] = React.useState(false);
  const showToast = useToast();
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const { selectedFile, job, preview, isParsing, completion, phaseProgress } = session;
  const sessionVersion = session.version;
  const existingDecks = preview ? decks.filter((deck) => deck.source === "anki-apkg" && deck.ankiDeckId && preview.ankiDeckIds.includes(deck.ankiDeckId)) : [];
  const coreMode = session.coreMode ?? (existingDecks.length && existingDecks.every((deck) => deck.deckSettings.coreMode === "off") ? "off" : "on");
  const sampleUrlsBySha1 = useSampleMediaUrls(preview?.sampleMedia ?? EMPTY_MEDIA);

  function updateSession(update: (current: ApkgImportSession) => ApkgImportSession) {
    onSessionChange((current) => current.version === sessionVersion ? update(current) : current);
  }

  function setJob(update: React.SetStateAction<ApkgImportJob | null>) {
    updateSession((current) => ({ ...current, job: typeof update === "function" ? update(current.job) : update }));
  }

  function setIsParsing(value: boolean) { updateSession((current) => ({ ...current, isParsing: value })); }
  function setPhaseProgress(update: React.SetStateAction<{ phase: ApkgProgressPhase; percent: number } | null>) {
    updateSession((current) => ({ ...current, phaseProgress: typeof update === "function" ? update(current.phaseProgress) : update }));
  }

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setPrefersReducedMotion(mediaQuery.matches);
    updatePreference();
    mediaQuery.addEventListener?.("change", updatePreference);
    return () => mediaQuery.removeEventListener?.("change", updatePreference);
  }, []);

  React.useEffect(() => {
    if (!completion || !isSessionCurrent(sessionVersion)) return;
    onCompleted(completion);
    onResetSession();
  }, [completion, isSessionCurrent, onCompleted, onResetSession, sessionVersion]);

  React.useEffect(() => {
    if (!pendingFile || sharedFileTarget(pendingFile.name) !== "import") return;
    onPendingFileTaken?.();
    void parseFile(pendingFile);
  }, [pendingFile]);

  function reportProgress(phase: ApkgProgressPhase, percent: number) {
    const next = normalizeProgress(percent);
    setPhaseProgress((current) => {
      if (current?.phase !== phase) return { phase, percent: next };
      return next > current.percent ? { phase, percent: next } : current;
    });
  }

  async function parseFile(file: File) {
    preview?.commitGraph.dispose();
    updateSession((current) => ({ ...current, selectedFile: file, preview: null, coreMode: null, allDueVariants: false, completion: null, phaseProgress: { phase: "analyzing", percent: 0 } }));
    if (file.size > ANKI_PACKAGE_MAX_BYTES) {
      setPhaseProgress(null);
      setJob({
        fileName: file.name,
        fileSize: file.size,
        status: "error",
        warnings: [],
        errors: ["Die Anki-Datei ist größer als 2 GiB. Bitte wähle eine kleinere Datei aus."],
      });
      return;
    }
    setJob({ fileName: file.name, fileSize: file.size, status: "parsing", warnings: [], errors: [] });
    setIsParsing(true);
    const analysisAbort = new AbortController();
    updateSession((current) => ({ ...current, analysisAbort }));

    try {
      const result = await workflow.parseApkgFile(file, {
        onStep: (step) => reportProgress("analyzing", ANALYSIS_PROGRESS_BY_STEP[step] ?? 0),
        signal: analysisAbort.signal,
      });
      if (!isSessionCurrent(sessionVersion) || analysisAbort.signal.aborted) {
        result.preview?.commitGraph.dispose();
        if (analysisAbort.signal.aborted) {
          setPhaseProgress(null);
          setJob({ fileName: file.name, fileSize: file.size, status: "cancelled", warnings: [], errors: [] });
        }
        return;
      }
      setPhaseProgress(null);
      setJob(result.job);
      updateSession((current) => ({ ...current, preview: result.preview }));
    } catch (error) {
      setPhaseProgress(null);
      setJob({
        fileName: file.name,
        fileSize: file.size,
        status: "error",
        warnings: [],
        errors: [error instanceof Error ? error.message : "Der Import ist fehlgeschlagen."],
      });
    } finally {
      setIsParsing(false);
      updateSession((current) => current.analysisAbort === analysisAbort ? { ...current, analysisAbort: null } : current);
    }
  }

  async function handleCommit() {
    if (!preview) return;
    setPhaseProgress({ phase: "committing", percent: 0 });
    setJob((current) => ({ ...(current ?? { warnings: [], errors: [] }), status: "committing" }));
    setIsParsing(true);
    try {
      const result = await workflow.commitApkgPreview(preview, {
        onProgress: (percent) => reportProgress("committing", percent),
        coreMode: { value: coreMode, chosen: session.coreMode !== null },
      });
      if (!result.rootDeck) throw new Error("Der Import hat keinen Stapel angelegt.");
      const { rootDeck, rootDeckIds, createdCount, keptLocalEdits, olderInPackage, missingInPackage, cloudTask, mediaTask } = result;
      // The cards are learnable now; cloud confirmation and media upload continue in the background, and a failure
      // there still reaches the learner after the screen moved on.
      cloudTask.subscribe((cloudResult) => { if (cloudResult.status === "blocked") showToast(cloudResult.message, { tone: "error" }); });
      void mediaTask?.result.then(
        (mediaResult) => { if (mediaResult.status !== "cloud-ready") showToast(mediaResult.message, { tone: mediaResult.status === "local-pending" || mediaResult.status === "paused" ? "info" : "error" }); },
        () => { if (cloudTask.status !== "blocked") showToast("Die Medien sind auf diesem Gerät gespeichert; ihr Upload wird später wiederholt.", { tone: "info" }); },
      );
      updateSession((current) => ({
        ...current,
        phaseProgress: null,
        job: { ...(current.job ?? { warnings: [], errors: [] }), status: "done" },
        completion: {
          deck: rootDeck,
          createdCount,
          reimport: keptLocalEdits > 0 || olderInPackage > 0 || missingInPackage > 0 ? { keptLocalEdits, olderInPackage, missingInPackage } : null,
          rootDeckIds,
          allDueVariants: coreMode === "on" && session.allDueVariants,
        },
      }));
    } catch (error) {
      setPhaseProgress(null);
      setJob((current) => ({
        ...(current ?? { warnings: [], errors: [] }),
        status: "error",
        errors: [...(current?.errors ?? []), error instanceof Error ? error.message : "Der Import ist fehlgeschlagen."],
      }));
    } finally {
      setIsParsing(false);
      preview.commitGraph.dispose();
    }
  }

  const report = preview?.report ?? null;
  const previewWarnings = [...new Set(report?.warnings ?? [])];
  const fallbackNotes = report?.notetypes.reduce((sum, notetype) => sum + notetype.fallbackNotes, 0) ?? 0;
  const previewErrors = [...new Set([...(job?.errors ?? []), ...(report?.errors ?? [])])];
  const uiStatus: ImportUiStatus = job?.status === "error" ? "failed"
    : job?.status === "cancelled" ? "cancelled"
    : job?.status === "committing" ? "committing"
    : preview && !isParsing ? "preview"
    : isParsing || job?.status === "parsing" ? "analyzing"
    : "idle";
  const activeProgressPhase: ApkgProgressPhase | null = uiStatus === "analyzing" || uiStatus === "committing" ? uiStatus : null;
  const activeProgressPercent = activeProgressPhase && phaseProgress?.phase === activeProgressPhase ? phaseProgress.percent : 0;
  const previewVisible = Boolean(preview) && (uiStatus === "preview" || uiStatus === "committing");

  React.useEffect(() => {
    if (!activeProgressPhase || prefersReducedMotion) return undefined;
    const interval = window.setInterval(() => {
      setPhaseProgress((current) => {
        if (!current || current.phase !== activeProgressPhase || current.percent >= 95) return current;
        const increment = Math.max(1, Math.ceil((95 - current.percent) * 0.08));
        return { ...current, percent: Math.min(95, current.percent + increment) };
      });
    }, 500);
    return () => window.clearInterval(interval);
  }, [activeProgressPhase, prefersReducedMotion]);

  const chooseFile = (file: File) => {
    if (!isTextImportFile(file.name)) return parseFile(file);
    onResetSession();
    onTextFile(file);
  };

  return (
    <div className="grid gap-4">
      {selectedFile ? (
        <ImportFileCard
          file={selectedFile}
          data-testid="apkg-file-progress"
          progress={activeProgressPhase ? {
            label: `${activeProgressPhase === "analyzing" ? "Analyse" : "Übernahme"} von ${selectedFile.name}`,
            status: activeProgressPhase === "analyzing" ? "Wird gelesen" : "Wird übernommen",
            percent: activeProgressPercent,
          } : null}
          onFile={activeProgressPhase ? undefined : chooseFile}
          outcome={uiStatus === "failed" ? { label: "Fehlgeschlagen", failed: true } : uiStatus === "cancelled" ? { label: "Abgebrochen" } : null}
          action={uiStatus === "analyzing" && session.analysisAbort
            ? <ActionButton type="button" variant="secondary" aria-label="Analyse abbrechen" onClick={() => session.analysisAbort?.abort()}>Abbrechen</ActionButton>
            : activeProgressPhase ? null : (
              <>
                <input ref={fileInputRef} className="sr-only" type="file" accept={IMPORT_FILE_ACCEPT} tabIndex={-1} aria-hidden="true" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void chooseFile(file); }} />
                <ActionButton type="button" variant="secondary" aria-label="Andere Datei auswählen" onClick={() => fileInputRef.current?.click()}>Andere Datei</ActionButton>
              </>
            )}
        >
          {uiStatus === "failed" ? (
            <div className="core-status-error mt-4 core-body" role="alert">
              {(job?.errors.length ? job.errors : ["Die APKG-Datei konnte nicht verarbeitet werden."]).map((error, index) => (
                <p key={`${error}-${index}`}>{error}</p>
              ))}
            </div>
          ) : null}
          {uiStatus === "cancelled" ? (
            <div className="core-status-info mt-4 core-body" role="status">
              <p>Analyse abgebrochen. Es wurden keine Karten übernommen; wähle die Datei erneut, um neu zu beginnen.</p>
            </div>
          ) : null}
          {previewVisible && report && (fallbackNotes > 0 || report.missingMedia.length > 0 || previewWarnings.length > 0) ? (
            <div className="mt-4 grid gap-3">
              {fallbackNotes > 0 ? <p className="core-body text-core-secondary" data-testid="apkg-fallback-notes">{formatCount(fallbackNotes)} {fallbackNotes === 1 ? "Inhalt wird" : "Inhalte werden"} generisch als Feldliste übernommen.</p> : null}
              {report.missingMedia.length > 0 ? (
                <div className="core-status-warning flex gap-3">
                  <AlertCircle className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
                  <span>{report.missingMedia.length === 1 ? "1 referenziertes Medium fehlt" : `${formatCount(report.missingMedia.length)} referenzierte Medien fehlen`} im Paket. Betroffene Karten können ohne Bild oder Ton erscheinen.</span>
                </div>
              ) : null}
              {previewWarnings.length > 0 ? (
                <section className="core-status-warning !py-1" aria-labelledby="apkg-warnings-heading">
                  <details>
                    <summary id="apkg-warnings-heading" className="flex min-h-control cursor-pointer items-center gap-3 font-semibold">
                      <AlertCircle className="shrink-0 text-[color:var(--core-status-tone)]" size={16} aria-hidden="true" />
                      {previewWarnings.length} {previewWarnings.length === 1 ? "Warnung" : "Warnungen"}
                      <ChevronDown className="ml-auto shrink-0" size={16} aria-hidden="true" />
                    </summary>
                    <ul className="mt-2 list-disc space-y-1 pl-6">
                      {previewWarnings.map((warning) => <li key={warning}>{warning}</li>)}
                    </ul>
                  </details>
                </section>
              ) : null}
            </div>
          ) : null}
        </ImportFileCard>
      ) : (
        <SoftPanel className="grid gap-4 p-4 sm:p-6 lg:[&_.core-file-drop]:min-h-64">
          {interruptedImport ? (
            <div className="core-status-warning core-body" role="status" data-testid="apkg-interrupted-import">
              <p>Der Import von „{interruptedImport.fileName}“ wurde unterbrochen: {formatCount(interruptedImport.committedCards)} von {formatCount(interruptedImport.cardCount)} Karten sind übernommen. Wähle dieselbe Datei erneut, um ihn zu vervollständigen.</p>
            </div>
          ) : null}
          <FileDropField
            accept={IMPORT_FILE_ACCEPT}
            ariaLabel="Anki-Paket, Text- oder CSV-Datei auswählen oder ablegen"
            prompt="Anki-Paket oder Tabelle hier ablegen"
            detail="APKG, COLPKG, TXT, CSV oder TSV"
            actionLabel="Datei auswählen"
            onFile={chooseFile}
          />
          <p className="core-body text-core-muted">Tabellen aus Excel, Numbers oder Quizlet vorher als CSV oder Text speichern.</p>
        </SoftPanel>
      )}

      {previewVisible && preview && report ? (
        <div className={`grid gap-4 ${preview.samples.length ? IMPORT_COLUMNS : ""}`}>
          <SoftPanel className="grid content-start gap-6 p-4 sm:p-6">
            <div className="grid min-w-0 gap-4">
              <h3 className="core-heading-2 flex min-w-0 items-center text-core-text lg:min-h-control"><span className="min-w-0 break-words">{preview.rootDeckName}</span></h3>
              <MetricRow aria-label="Inhalt des Pakets" data-testid="apkg-metrics" items={[
                { label: "Karten", value: formatCount(report.imported.cards) },
                { label: "Stapel", value: formatCount(report.imported.decks) },
                { label: "Medien", value: formatCount(report.imported.mediaFiles) },
                { label: "Medien fehlen", value: formatCount(report.missingMedia.length), dot: report.missingMedia.length ? "var(--core-warning)" : undefined },
              ]} />
            </div>
            <fieldset className="grid min-w-0 gap-4 border-t border-core-border pt-4" disabled={uiStatus === "committing"} aria-label="Varianten" data-testid="apkg-variant-settings">
              <div className="flex items-center justify-between gap-4">
                <div className="core-settings-row-heading">
                  <span className="core-settings-row-title">CoRe</span>
                  <CoreVariantHint />
                </div>
                <CoreModeControl value={coreMode} onChange={(value) => updateSession((current) => ({ ...current, coreMode: value }))} />
              </div>
              <div className="grid gap-2 sm:max-lg:flex sm:max-lg:items-center sm:max-lg:justify-between">
                <span className="core-settings-row-title">Varianten vorbereiten</span>
                <CoreSegmentedControl ariaLabel="Varianten vorbereiten" className="w-full sm:max-lg:w-auto" options={VARIANT_SCOPES} value={session.allDueVariants ? "due" : "next"} disabled={coreMode === "off"} onValueChange={(scope) => updateSession((current) => ({ ...current, allDueVariants: scope === "due" }))} />
              </div>
            </fieldset>
            <ActionButton type="button" variant="primary" icon={Database} className="w-full sm:max-lg:w-auto sm:max-lg:justify-self-end" loading={uiStatus === "committing"} disabled={previewErrors.length > 0 || uiStatus === "committing"} onClick={() => void handleCommit()}>Import übernehmen</ActionButton>
          </SoftPanel>
          {preview.samples.length > 0 ? <ImportSamplePreview samples={preview.samples.slice(0, APKG_SAMPLE_CARD_LIMIT)} urlsBySha1={sampleUrlsBySha1} /> : null}
        </div>
      ) : null}
    </div>
  );
}
