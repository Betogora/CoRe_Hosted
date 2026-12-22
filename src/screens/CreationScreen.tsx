import type { CreationCompletionKind } from "../appNavigation.ts";
import type { AiSourceCardsRequester } from "../aiSourceCards.ts";
import React from "react";
import { CheckCircle2, Sparkles } from "lucide-react";
import type { CreationScreenProps } from "../appScreenProps.ts";
import { createEmptyApkgImportSession } from "../apkgImportSession.ts";
import { createCreationWorkflow, type InterruptedImport } from "../creationWorkflow.ts";
import type { Deck } from "../coreTypes.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { PageHeader, SoftPanel } from "../ui/coreUi.tsx";
import type { DeckVariantActions } from "../ui/DeckOptionsMenu.tsx";
import { VARIANT_STOCK_SIZE, type VariantSupply } from "../variantSupply.ts";
import type { ImportCompletion } from "../apkgImportSession.ts";
import { ApkgImportPanel } from "./ApkgImportPanel.tsx";
import { creationMethods } from "../creationMethods.ts";
import { CreationHome } from "./CreationHome.tsx";
import { ManualCreationPanel } from "./ManualCreationPanel.tsx";
import { AiSourceCreationPanel } from "./AiSourceCreationPanel.tsx";
import { TextImportPanel } from "./TextImportPanel.tsx";

export type CreationScreenViewProps = Partial<CreationScreenProps> & {
  /** Sends one portion of a source to the AI; absent, automatic creation stays unavailable. */
  onRequestSourceCards?: AiSourceCardsRequester;
  accountId?: string;
  /** A file dropped on or shared to the app, for the import or the source creation to take. */
  pendingFile?: File | null;
  onPendingFileTaken?: () => void;
  /** Absent while the card catalog is unavailable. */
  deckVariants?: DeckVariantActions;
};

function DueVariantsOffer({ deck, variants, onDone }: { deck: Deck; variants: DeckVariantActions; onDone: () => void }) {
  const { loadSupply, onPrepare, preparing } = variants;
  const [supply, setSupply] = React.useState<VariantSupply | null>(null);
  React.useEffect(() => {
    let active = true;
    loadSupply(deck.id).then((loaded) => { if (active) setSupply(loaded); }, () => undefined);
    return () => { active = false; };
  }, [deck.id, loadSupply]);
  // The next cards get theirs without asking; the offer is for what lies beyond.
  if (!supply || supply.missing.length <= VARIANT_STOCK_SIZE) return null;
  const count = supply.missing.length;
  return (
    <div className="mx-auto mt-6 flex max-w-xl flex-wrap items-center justify-between gap-3 rounded-panel bg-core-subtle p-4 text-left" data-testid="import-variants-offer">
      <div className="grid gap-0.5">
        <p className="core-body font-semibold text-core-text">{`${supply.partial ? "Mind. " : ""}${count.toLocaleString("de-DE")} fällige Karten sind reif für eine Variante`}</p>
        <p className="core-body text-core-secondary">Vorbereitet kommen sie alle schon heute in neuer Formulierung.</p>
      </div>
      <ActionButton type="button" variant="secondary" icon={Sparkles} disabled={preparing} onClick={() => { onPrepare(deck, supply.missing); setSupply(null); onDone(); }}>Alle vorbereiten</ActionButton>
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
  deckVariants,
}: CreationScreenViewProps) {
  const completionHeadingRef = React.useRef<HTMLHeadingElement | null>(null);
  const [sessionCompletion, setSessionCompletion] = React.useState<{ deckId: string; createdCount: number; kind: CreationCompletionKind; importResult?: Pick<ImportCompletion, "reimport"> } | null>(null);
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
  const resolvedCompletionKind = sessionCompletion?.kind ?? completionKind;
  const resolvedCompletedCount = sessionCompletion?.createdCount ?? completedCount;
  const importResult = sessionCompletion?.importResult;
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

  function completeSession(deckId: string, createdCount: number, kind: CreationCompletionKind, importResult?: Pick<ImportCompletion, "reimport">) {
    setSessionCompletion({ deckId, createdCount, kind, importResult });
    onSessionCompleted({ deckId, createdCount, kind });
  }

  React.useEffect(() => {
    if (!completedDeck) return;
    const frame = window.requestAnimationFrame(() => completionHeadingRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [completedDeck]);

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
        <SoftPanel className="mx-auto w-full max-w-3xl p-6 text-center sm:p-10">
          <CheckCircle2 size={32} className="mx-auto text-core-success" aria-hidden="true" />
          <h2 ref={completionHeadingRef} tabIndex={-1} className="mt-4 core-heading-2 text-core-text outline-none">
            {resolvedCompletionKind !== "import" ? "Deine Karten sind bereit" : "Import erfolgreich"}
          </h2>
          <p className="mx-auto mt-3 max-w-xl core-body text-core-secondary">
            {resolvedCompletedCount} {resolvedCompletedCount === 1 ? "Karte wurde" : "Karten wurden"} {resolvedCompletionKind === "import" ? "aus" : "in"} „{(completedDeck.hierarchyPath.length ? completedDeck.hierarchyPath : [completedDeck.name]).join(" / ")}“ gespeichert.
          </p>
          {importResult?.reimport?.keptLocalEdits ? <p className="mx-auto mt-2 max-w-xl core-body text-core-muted">{importResult.reimport.keptLocalEdits} lokal {importResult.reimport.keptLocalEdits === 1 ? "bearbeiteter Inhalt blieb" : "bearbeitete Inhalte blieben"} unverändert.</p> : null}
          {importResult?.reimport?.olderInPackage ? <p className="mx-auto mt-2 max-w-xl core-body text-core-muted">{importResult.reimport.olderInPackage} {importResult.reimport.olderInPackage === 1 ? "Inhalt ist" : "Inhalte sind"} im Paket älter als in CoRe und {importResult.reimport.olderInPackage === 1 ? "blieb" : "blieben"} unverändert.</p> : null}
          {importResult?.reimport?.missingInPackage ? <p className="mx-auto mt-2 max-w-xl core-body text-core-muted">{importResult.reimport.missingInPackage} {importResult.reimport.missingInPackage === 1 ? "Karte fehlt" : "Karten fehlen"} im Paket und {importResult.reimport.missingInPackage === 1 ? "bleibt" : "bleiben"} erhalten.</p> : null}
          {resolvedCompletionKind === "import" && deckVariants ? <DueVariantsOffer key={completedDeck.id} deck={completedDeck} variants={deckVariants} onDone={() => completionHeadingRef.current?.focus()} /> : null}
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <ActionButton type="button" variant="primary" onClick={() => onStartDeck(completedDeck)}>Jetzt lernen</ActionButton>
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
