import type { CreationCompletionKind } from "../appNavigation.ts";
import type { AiSourceCardsRequester } from "../aiSourceCards.ts";
import React from "react";
import { CheckCircle2 } from "lucide-react";
import type { CreationScreenProps } from "../appScreenProps.ts";
import { summarizeImport } from "../apkgImportReport.ts";
import { createEmptyApkgImportSession } from "../apkgImportSession.ts";
import { createCreationWorkflow } from "../creationWorkflow.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { PageHeader, SoftPanel } from "../ui/coreUi.tsx";
import { awaitsFirstVariants, type ImportVariantProgress } from "#data/variantSupply.ts";
import type { ImportCompletion } from "../apkgImportSession.ts";
import { ApkgImportPanel } from "./ApkgImportPanel.tsx";
import { ImportNotices } from "./importReportUi.tsx";
import { creationMethods } from "../creationMethods.ts";
import { CreationHome } from "./CreationHome.tsx";
import { ManualCreationPanel } from "./ManualCreationPanel.tsx";
import { AiSourceCreationPanel } from "./AiSourceCreationPanel.tsx";
import { TextImportPanel } from "./TextImportPanel.tsx";
import type { InterruptedImport } from "#data/workspaceRepository.ts";

export type CreationScreenViewProps = Partial<CreationScreenProps> & {
  /** Sends one portion of a source to the AI; absent, automatic creation stays unavailable. */
  onRequestSourceCards?: AiSourceCardsRequester;
  accountId?: string;
  /** A file dropped on or shared to the app, for the import or the source creation to take. */
  pendingFile?: File | null;
  onPendingFileTaken?: () => void;
  /** Null when the completed import gets no variants now: CoRe off, offline or no card catalog. */
  importVariants?: ImportVariantProgress | null;
};

/** Releases learning after a slow provider's longest request, so it never waits for good. */
const FIRST_VARIANTS_WAIT_MS = 30_000;

function useAwaitsFirstVariants(progress: ImportVariantProgress | null) {
  const awaits = Boolean(progress && awaitsFirstVariants(progress));
  const [expired, setExpired] = React.useState(false);
  React.useEffect(() => {
    setExpired(false);
    if (!awaits) return undefined;
    const timer = window.setTimeout(() => setExpired(true), FIRST_VARIANTS_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [awaits]);
  return awaits && !expired;
}

function ImportVariantStatus({ total, ready, finished }: ImportVariantProgress) {
  // Without a single variant the originals are asked, which needs no notice.
  if (!total || (finished && !ready)) return null;
  const number = (value: number) => value.toLocaleString("de-DE");
  return (
    <div className="mx-auto mt-6 grid max-w-sm gap-3" data-testid="import-variant-status">
      <p className="core-body font-semibold tabular-nums text-core-text" role="status">{finished ? `${number(ready)} ${ready === 1 ? "Variante" : "Varianten"} bereit` : `Varianten werden vorbereitet: ${number(ready)}\u00a0von\u00a0${number(total)}`}</p>
      <div className="h-1.5 overflow-hidden rounded-round bg-core-subtle" {...finished ? { "aria-hidden": true } : { role: "progressbar", "aria-label": "Vorbereitung der Varianten", "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": ready }}>
        <div className={`h-full rounded-round transition-[width] duration-300 ease-out motion-reduce:transition-none ${finished ? "bg-core-success" : "bg-core-action"}`} style={{ width: `${finished ? 100 : ready / total * 100}%` }} />
      </div>
    </div>
  );
}

export function CreationScreen({
  decks = [],
  mediaStore = null,
  importActions,
  apkgImportSession: controlledApkgImportSession,
  onApkgImportSessionChange: controlledApkgImportSessionChange,
  isApkgImportSessionCurrent: controlledIsApkgImportSessionCurrent,
  onResetApkgImportSession: controlledResetApkgImportSession,
  initialMethod = "",
  initialTargetDeckId = "",
  completedDeckId = "",
  completedCount = 0,
  completionKind = "",
  onMethodChange = () => undefined,
  onTargetDeckChange = () => undefined,
  onSaveManualNote = async () => null,
  listDeckContents = async () => [],
  onImportTextNotes = async () => null,
  listTagDirectory,
  onDraftStateChange = () => undefined,
  onSessionCompleted = () => undefined,
  onStartDeck = () => undefined,
  onReviewDeck = () => undefined,
  onOpenDeck = () => undefined,
  onRequestSourceCards,
  accountId,
  pendingFile = null,
  onPendingFileTaken,
  importVariants = null,
}: CreationScreenViewProps) {
  const awaitsVariants = useAwaitsFirstVariants(importVariants);
  const completionHeadingRef = React.useRef<HTMLHeadingElement | null>(null);
  const [sessionCompletion, setSessionCompletion] = React.useState<{ deckId: string; createdCount: number; kind: CreationCompletionKind; importResult?: Pick<ImportCompletion, "reimport" | "report"> } | null>(null);
  const [textImportFile, setTextImportFile] = React.useState<File | null>(null);
  React.useEffect(() => {
    if (!pendingFile) return;
    setSessionCompletion(null);
    setTextImportFile(null);
  }, [pendingFile]);
  // Leaving the completion by navigation (the top-bar menu) drops `completedDeckId` without remounting this screen.
  const [shownCompletedDeckId, setShownCompletedDeckId] = React.useState(completedDeckId);
  if (shownCompletedDeckId !== completedDeckId) {
    setShownCompletedDeckId(completedDeckId);
    if (!completedDeckId) setSessionCompletion(null);
  }
  const [localApkgImportSession, setLocalApkgImportSession] = React.useState(() => createEmptyApkgImportSession());
  const apkgImportSession = controlledApkgImportSession ?? localApkgImportSession;
  const apkgImportSessionRef = React.useRef(apkgImportSession);
  apkgImportSessionRef.current = apkgImportSession;
  const onApkgImportSessionChange = controlledApkgImportSessionChange ?? setLocalApkgImportSession;
  const isApkgImportSessionCurrent = controlledIsApkgImportSessionCurrent ?? ((version: number) => apkgImportSessionRef.current.version === version);
  const onResetApkgImportSession = controlledResetApkgImportSession ?? (() => setLocalApkgImportSession((current) => createEmptyApkgImportSession(current.version + 1)));
  const selectedMethod = initialMethod;
  const selectedMethodMeta = creationMethods.find((method) => method.id === selectedMethod);
  const backToCreation = { label: "Erstellen", onSelect: () => {
    setSessionCompletion(null);
    setTextImportFile(null);
    onMethodChange("");
  } };
  const methodHeader = (action?: React.ReactNode) => <PageHeader title={selectedMethodMeta?.pageTitle ?? "Neue Karte"} back={backToCreation} action={action} />;
  const completedDeck = decks.find((deck) => deck.id === (sessionCompletion?.deckId || completedDeckId)) ?? null;
  // The deck changes while its variants arrive; the heading must not take the focus from an open menu again.
  const shownDeckId = completedDeck?.id;
  const resolvedCompletionKind = sessionCompletion?.kind ?? completionKind;
  const resolvedCompletedCount = sessionCompletion?.createdCount ?? completedCount;
  const importResult = sessionCompletion?.importResult;
  const importSummary = React.useMemo(() => importResult && summarizeImport(importResult.report), [importResult]);
  // Read again with every new import session, since a finished takeover clears it.
  const [interruptedImport, setInterruptedImport] = React.useState<InterruptedImport | null>(null);
  React.useEffect(() => {
    let active = true;
    void importActions?.getInterruptedImport().then((interrupted) => { if (active) setInterruptedImport(interrupted); }).catch(() => undefined);
    return () => { active = false; };
  }, [importActions, apkgImportSession.version]);
  const accountWorkflow = React.useMemo(
    () => createCreationWorkflow({
      mediaStore: mediaStore ?? undefined,
      ...(importActions ? { commitImport: importActions.commitImport } : {}),
    }),
    [importActions, mediaStore],
  );

  function completeSession(deckId: string, createdCount: number, kind: CreationCompletionKind, importResult?: Pick<ImportCompletion, "reimport" | "rootDeckIds" | "allDueVariants" | "report">) {
    setSessionCompletion({ deckId, createdCount, kind, importResult });
    onSessionCompleted({ deckId, createdCount, kind, imported: importResult });
  }

  React.useEffect(() => {
    if (!shownDeckId) return;
    const frame = window.requestAnimationFrame(() => completionHeadingRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [shownDeckId]);

  function renderSelectedMethod() {
    if (selectedMethod === "ai-source") {
      return <>{methodHeader()}<AiSourceCreationPanel key={initialTargetDeckId} decks={decks} initialTargetDeckId={initialTargetDeckId} onDraftStateChange={onDraftStateChange} onSaveManualNote={onSaveManualNote} onRequestSourceCards={onRequestSourceCards} pendingFile={pendingFile} onPendingFileTaken={onPendingFileTaken} onFinish={({ deckId, createdCount }) => completeSession(deckId, createdCount, "ai-source")} /></>;
    }
    if (selectedMethod === "import") {
      return (
        <>
        {methodHeader()}
        {textImportFile ? (
          <TextImportPanel
            file={textImportFile}
            decks={decks}
            listDeckContents={listDeckContents}
            onImport={onImportTextNotes}
            onChooseOtherFile={() => setTextImportFile(null)}
            onDraftStateChange={onDraftStateChange}
            onCompleted={({ deck, cardCount }) => {
              setTextImportFile(null);
              completeSession(deck.id, cardCount, "import");
            }}
          />
        ) : (
          <ApkgImportPanel
            decks={decks}
            workflow={accountWorkflow}
            session={apkgImportSession}
            onSessionChange={onApkgImportSessionChange}
            isSessionCurrent={isApkgImportSessionCurrent}
            onResetSession={onResetApkgImportSession}
            interruptedImport={interruptedImport}
            pendingFile={pendingFile}
            onPendingFileTaken={onPendingFileTaken}
            onTextFile={setTextImportFile}
            onCompleted={(completion) => {
              completeSession(completion.deck.id, completion.createdCount, "import", completion);
            }}
          />
        )}
        </>
      );
    }
    if (selectedMethod === "manual") {
      return (
        <ManualCreationPanel
          accountId={accountId}
          decks={decks}
          workflow={accountWorkflow}
          initialTargetDeckId={initialTargetDeckId}
          onTargetDeckChange={onTargetDeckChange}
          onSaveManualNote={onSaveManualNote}
          listTagDirectory={listTagDirectory}
          onFinish={({ createdCount, targetDeckId }) => completeSession(targetDeckId, createdCount, "manual")}
          onDraftStateChange={onDraftStateChange}
          renderHeader={methodHeader}
        />
      );
    }
    return null;
  }

  return (
    <div className="grid min-w-0 min-h-[calc(100vh-10rem)] content-start gap-6">
      {completedDeck ? (
        <>
        <PageHeader title={creationMethods.find((method) => method.id === (resolvedCompletionKind || "manual"))!.pageTitle} back={backToCreation} />
        <SoftPanel className="mx-auto w-full max-w-2xl p-6 text-center sm:p-10">
          <CheckCircle2 size={32} className="mx-auto text-core-success" aria-hidden="true" />
          <h2 ref={completionHeadingRef} tabIndex={-1} className="mt-4 core-heading-2 text-core-text outline-none">
            {resolvedCompletionKind !== "import" ? "Deine Karten sind bereit" : "Import erfolgreich"}
          </h2>
          <p className="mx-auto mt-3 max-w-xl core-body text-core-secondary">
            {resolvedCompletedCount.toLocaleString("de-DE")} {resolvedCompletedCount === 1 ? "Karte" : "Karten"} {resolvedCompletionKind === "import" ? "aus" : "in"} „{(completedDeck.hierarchyPath.length ? completedDeck.hierarchyPath : [completedDeck.name]).join(" / ")}“ {resolvedCompletionKind === "import" ? "übernommen" : "gespeichert"}.
          </p>
          {importResult?.reimport?.keptLocalEdits ? <p className="mx-auto mt-2 max-w-xl core-body text-core-muted">Deine Änderungen an {importResult.reimport.keptLocalEdits} {importResult.reimport.keptLocalEdits === 1 ? "Inhalt" : "Inhalten"} bleiben erhalten.</p> : null}
          {importResult?.reimport?.olderInPackage ? <p className="mx-auto mt-2 max-w-xl core-body text-core-muted">Bei {importResult.reimport.olderInPackage} {importResult.reimport.olderInPackage === 1 ? "Inhalt" : "Inhalten"} behält CoRe die neuere Fassung aus der App.</p> : null}
          {importResult?.reimport?.missingInPackage ? <p className="mx-auto mt-2 max-w-xl core-body text-core-muted">{importResult.reimport.missingInPackage} {importResult.reimport.missingInPackage === 1 ? "Karte bleibt, obwohl sie" : "Karten bleiben, obwohl sie"} im Paket {importResult.reimport.missingInPackage === 1 ? "fehlt" : "fehlen"}.</p> : null}
          {importSummary ? <ImportNotices summary={importSummary} className="mx-auto mt-6 max-w-xl" /> : null}
          {importVariants ? <ImportVariantStatus {...importVariants} /> : null}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <ActionButton type="button" variant="primary" disabled={awaitsVariants} onClick={() => onStartDeck(completedDeck)}>Jetzt lernen</ActionButton>
            {resolvedCompletionKind === "import" ? (
              <ActionButton type="button" variant="secondary" onClick={() => onOpenDeck(completedDeck.id)}>Zum Stapel</ActionButton>
            ) : (
              <>
                <ActionButton type="button" variant="secondary" onClick={() => onReviewDeck(completedDeck.id)}>Karten prüfen</ActionButton>
                <ActionButton type="button" variant="secondary" onClick={() => {
                  setSessionCompletion(null);
                  onMethodChange(resolvedCompletionKind === "ai-source" ? "ai-source" : "manual");
                }}>Weitere Karten erstellen</ActionButton>
              </>
            )}
          </div>
        </SoftPanel>
        </>
      ) : selectedMethod ? (
        <section className="core-creation-way grid min-w-0 min-h-[calc(100vh-10rem)] content-start gap-6" aria-label={selectedMethodMeta?.title ?? "Kartenerstellung"}>
          {renderSelectedMethod()}
        </section>
      ) : (
        <>
          <PageHeader title="Neue Karte" />
          <CreationHome onSelect={onMethodChange} />
        </>
      )}
    </div>
  );
}
