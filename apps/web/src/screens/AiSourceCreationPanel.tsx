import React from "react";
import { ChevronLeft, ChevronRight, CircleDot, FileText, ListChecks, MessageSquare, Sparkles, TextCursorInput, X } from "lucide-react";
import type { CreationScreenProps } from "../appScreenProps.ts";
import { adoptionDeckId, describeAiSourceCardsRun, proposalNoteContent, readAiSource, runAiSourceCards, saveProposals, type AiSourceCardsProgress, type AiSourceCardsRequester, type AiSourceCardsRunResult, type ProposalDraft, type ReadSource } from "../aiSourceCards.ts";
import {
  AI_SOURCE_ACCEPT, AI_SOURCE_ANSWER_LENGTHS, AI_SOURCE_CARD_FORMS, AI_SOURCE_FORMAT_LABEL, AI_SOURCE_AMOUNTS, AI_SOURCE_LANGUAGES, AI_SOURCE_LIMIT_HINT, AI_SOURCE_PRIOR_KNOWLEDGE, AI_SOURCE_REGISTERS, MAX_AI_SOURCE_CARDS, MAX_AI_SOURCE_WISHES_CHARS,
  aiSourceFileError, createAiSourceCreationDraft, describeAiSourceSettings, estimateAiSourceCards, isValidAiSourceCount, suggestSourceDeckName, validateAiSourceCreation,
  type AiSourceSettings,
} from "#core/aiSourceCreation.ts";
import { ActionButton, Disclosure, IconButton } from "../ui/actionUi.tsx";
import { useAiQuotaNotice } from "../ui/AiQuotaNotice.tsx";
import { ActionDialog, CoreSegmentedControl, SoftPanel } from "../ui/coreUi.tsx";
import { StatusMessage } from "../ui/feedbackUi.tsx";
import { CoreCheckbox, CoreRadio, CoreSwitch } from "../ui/formControls.tsx";
import { FileDropField } from "../ui/FileDropField.tsx";
import { CoreSelect, DeckSelect } from "../ui/selectUi.tsx";
import { Steps } from "../ui/Steps.tsx";
import { AiSourceProposalEditor } from "./AiSourceProposalEditor.tsx";
import { AiSourceProposalList } from "./AiSourceProposalList.tsx";
import { sharedFileTarget } from "../sharedFile.ts";
import { useOnline } from "./cardEditor/useOnline.ts";
import { formatBytes } from "./screenConstants.ts";

type AiSourceCreationPanelProps = Pick<CreationScreenProps, "decks" | "initialTargetDeckId" | "onDraftStateChange" | "onSaveManualNote"> & {
  /** A PDF shared to the app, for this panel to take as its source. */
  pendingFile?: File | null;
  onPendingFileTaken?: () => void;
  onRequestSourceCards?: AiSourceCardsRequester;
  onFinish: (completion: { deckId: string; createdCount: number }) => void;
};
/** `progress` is `null` while the source is read; `analyzed` once the source took the analysis and selection steps. */
type SourceCardsRun = { phase: "running"; progress: AiSourceCardsProgress | null; analyzed: boolean; cancelling: boolean } | { phase: "done"; result: AiSourceCardsRunResult; notices: string[]; proposals: ProposalDraft[] };

const STAGE_SHARE = { analyze: [0, 0.7], select: [0.7, 0.8], write: [0.8, 1] } as const;
function progressShare({ progress, analyzed }: { progress: AiSourceCardsProgress | null; analyzed: boolean }) {
  if (!progress) return 0;
  const [from, to] = analyzed ? STAGE_SHARE[progress.stage] : [0, 1];
  return from + (to - from) * (progress.total ? progress.done / progress.total : 0);
}
function progressText(progress: AiSourceCardsProgress | null) {
  if (!progress) return "Quelle wird gelesen …";
  const part = `${Math.min(progress.done + 1, progress.total).toLocaleString("de-DE")} von ${progress.total.toLocaleString("de-DE")}`;
  if (progress.stage === "analyze") return `Quelle wird analysiert: Abschnitt ${part}`;
  if (progress.stage === "select") return "Lerninhalte werden ausgewählt …";
  return progress.total > 1 ? `Karten werden formuliert: Teil ${part}` : "Karten werden formuliert …";
}

const learningQuestions = [
  { key: "answerLength", label: "Antwortlänge", options: AI_SOURCE_ANSWER_LENGTHS },
  { key: "language", label: "Sprache", options: AI_SOURCE_LANGUAGES },
  { key: "register", label: "Formulierung", options: AI_SOURCE_REGISTERS },
  { key: "priorKnowledge", label: "Vorwissen", options: AI_SOURCE_PRIOR_KNOWLEDGE },
] as const;
const steps = ["Quelle und Stapel", "Kartenformen", "Vorgaben"];
const HINT = "core-body text-core-muted";
const cardFormIcons = { basic: MessageSquare, cloze: TextCursorInput, "single-choice": CircleDot, "multiple-choice": ListChecks };

export function AiSourceCreationPanel({ decks, initialTargetDeckId, onDraftStateChange, onSaveManualNote, onRequestSourceCards, onFinish, pendingFile = null, onPendingFileTaken }: AiSourceCreationPanelProps) {
  const [draft, setDraft] = React.useState(() => createAiSourceCreationDraft(initialTargetDeckId));
  const initialDraft = React.useRef(draft);
  const nameEdited = React.useRef(false);
  const focusRef = React.useRef<HTMLElement | null>(null);
  const sourceRef = React.useRef<HTMLDivElement | null>(null);
  const targetRef = React.useRef<HTMLDivElement | null>(null);
  const formatsRef = React.useRef<HTMLDivElement | null>(null);
  const countRef = React.useRef<HTMLDivElement | null>(null);
  const [review, setReview] = React.useState(false);
  const [step, setStep] = React.useState(0);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const [source, setSource] = React.useState<{ of: File | string | null; read: ReadSource; chars: number } | null>(null);
  const [sourceError, setSourceError] = React.useState<{ of: File | string | null; message: string } | null>(null);
  const [reading, setReading] = React.useState(false);
  const [showErrors, setShowErrors] = React.useState(false);
  const [run, setRun] = React.useState<SourceCardsRun | null>(null);
  const [runError, setRunError] = React.useState("");
  const [confirmDiscard, setConfirmDiscard] = React.useState(false);
  const runRef = React.useRef<AbortController | null>(null);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState("");
  const online = useOnline();
  const quotaNotice = useAiQuotaNotice("source_cards", run?.phase === "running");
  // Cards stored by earlier attempts of this order, and the decks that existed before its first attempt.
  const adoptedCardsRef = React.useRef(0);
  const decksBeforeRef = React.useRef<Set<string> | null>(null);
  const { settings } = draft;
  const errors = validateAiSourceCreation(draft, decks);
  const valid = !Object.values(errors).some(Boolean);
  const dirty = Boolean(draft.file) || JSON.stringify(draft) !== JSON.stringify(initialDraft.current);
  const sourceKey = draft.sourceMode === "text" ? draft.sourceText : draft.file;
  const latest = React.useRef({ sourceKey, targetError: errors.target });
  latest.current = { sourceKey, targetError: errors.target };
  const readSource = source?.of === sourceKey ? source : null;
  const readError = sourceError?.of === sourceKey ? sourceError.message : "";
  const targetDeck = decks.find(({ id }) => id === draft.deckId);
  const targetLabel = draft.targetMode === "new"
    ? draft.deckName.trim() ? `${draft.deckName.trim()} (neuer Stapel)` : "Noch kein Stapelname eingegeben"
    : targetDeck ? (targetDeck.hierarchyPath.length ? targetDeck.hierarchyPath : [targetDeck.name]).join(" / ") : "Zielstapel nicht verfügbar";
  const focusDraft = React.useCallback(() => {
    const target = focusRef.current;
    target?.focus({ preventScroll: true });
    (target?.querySelector("h3") ?? target)?.scrollIntoView({ block: "nearest" });
  }, []);

  React.useEffect(() => {
    onDraftStateChange(dirty, focusDraft, saving);
    return () => onDraftStateChange(false, null, false);
  }, [dirty, focusDraft, onDraftStateChange, saving]);

  React.useEffect(() => { focusDraft(); }, [review, step, run?.phase, focusDraft]);
  React.useEffect(() => () => runRef.current?.abort(), []);

  React.useEffect(() => {
    if (!dirty) return;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);

  function changeSetting<K extends keyof AiSourceSettings>(key: K, value: AiSourceSettings[K]) {
    setDraft((current) => ({ ...current, settings: { ...current.settings, [key]: value } }));
  }

  function selectFile(file: File) {
    const error = aiSourceFileError(file);
    setFileError(error);
    if (error) return;
    setDraft((current) => ({ ...current, file, deckName: nameEdited.current ? current.deckName : suggestSourceDeckName(file.name) }));
  }

  // A running generation keeps its source; the shared file then waits until the run has ended.
  React.useEffect(() => {
    if (!pendingFile || sharedFileTarget(pendingFile.name) !== "ai-source" || run?.phase === "running") return;
    onPendingFileTaken?.();
    setReview(false);
    setStep(0);
    selectFile(pendingFile);
  }, [pendingFile, run?.phase]);

  /** Focuses after a frame, once the step holding the missing field has rendered. */
  function showMissing(field = errors.source ? sourceRef : errors.target ? targetRef : errors.cardForms ? formatsRef : countRef) {
    setShowErrors(true);
    setStep(field === countRef ? 2 : field === formatsRef ? 1 : 0);
    requestAnimationFrame(() => field.current?.querySelector<HTMLElement>("textarea, input:not([type=file]):not([role=switch]), button")?.focus());
  }

  async function loadSource() {
    if (readSource) return readSource.read;
    const of = sourceKey;
    setReading(true);
    try {
      const read = await readAiSource(draft);
      setSource({ of, read, chars: read.units.reduce((sum, unit) => sum + unit.text.length, 0) });
      setSourceError(null);
      return read;
    } catch (error) {
      setSourceError({ of, message: error instanceof Error ? error.message : "Die Datei konnte nicht gelesen werden. Vielleicht ist sie beschädigt oder mit einem Passwort geschützt." });
      return null;
    } finally {
      setReading(false);
    }
  }

  async function advance(next = step + 1) {
    if (step === 0) {
      if (errors.source || errors.target) { showMissing(); return; }
      const of = sourceKey;
      if (!await loadSource()) { showMissing(sourceRef); return; }
      // Source and target stay editable while the source is being read.
      if (latest.current.sourceKey !== of) return;
      if (latest.current.targetError) { showMissing(targetRef); return; }
    }
    if (next > 1 && errors.cardForms) { showMissing(formatsRef); return; }
    setStep(Math.min(next, 2));
    setShowErrors(false);
  }

  async function createCards() {
    if (!onRequestSourceCards || runRef.current) return;
    const controller = new AbortController();
    runRef.current = controller;
    setRunError("");
    adoptedCardsRef.current = 0;
    setRun({ phase: "running", progress: null, analyzed: false, cancelling: false });
    try {
      const read = readSource?.read ?? await readAiSource(draft);
      if (controller.signal.aborted) { setRun(null); return; }
      const result = await runAiSourceCards({
        units: read.units, settings: draft.settings, request: onRequestSourceCards, signal: controller.signal,
        onProgress: (progress) => {
          if (!controller.signal.aborted) setRun((current) => ({ phase: "running", progress, analyzed: progress.stage !== "write" || (current?.phase === "running" && current.analyzed), cancelling: false }));
        },
      });
      const sourceName = draft.sourceMode === "text" ? "Eingefügter Text" : draft.file?.name ?? "";
      const proposals = result.proposals.map((proposal) => ({ id: proposal.id, content: proposalNoteContent(proposal, sourceName) }));
      if (proposals.length) { setSaveError(""); setRun({ phase: "done", result, notices: read.notices, proposals }); return; }
      setRun(null);
      if (result.stopped?.reason !== "cancelled") setRunError(describeAiSourceCardsRun(result).join(" "));
    } catch (error) {
      setRun(null);
      if (!controller.signal.aborted) setRunError(error instanceof Error ? error.message : "Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut.");
    } finally {
      runRef.current = null;
    }
  }

  function updateProposals(update: (proposals: ProposalDraft[]) => ProposalDraft[]) {
    setRun((current) => current?.phase === "done" ? { ...current, proposals: update(current.proposals) } : current);
  }

  async function adoptProposals() {
    if (run?.phase !== "done" || saving) return;
    setSaving(true);
    setSaveError("");
    const pending = run.proposals;
    decksBeforeRef.current ??= new Set(decks.map((deck) => deck.id));
    const deckName = (draft.targetMode === "new" ? draft.deckName : targetDeck?.name ?? draft.deckName).trim() || "Karten aus einer Quelle";
    const deckId = adoptionDeckId(decks, draft.targetMode === "existing" ? draft.deckId : null, deckName, decksBeforeRef.current);
    const outcome = await saveProposals(pending, { deckId, deckName }, onSaveManualNote);
    adoptedCardsRef.current += outcome.createdCards;
    setSaving(false);
    if (!outcome.error && outcome.deckId) { onFinish({ deckId: outcome.deckId, createdCount: adoptedCardsRef.current }); return; }
    const keptDeckId = outcome.deckId;
    if (keptDeckId) setDraft((current) => ({ ...current, targetMode: "existing", deckId: keptDeckId }));
    updateProposals((proposals) => proposals.slice(outcome.saved));
    setSaveError(`${outcome.saved.toLocaleString("de-DE")} von ${pending.length.toLocaleString("de-DE")} gespeichert. ${outcome.error ?? ""} Die übrigen sind noch hier. Versuche es erneut.`);
  }

  const editedProposal = run?.phase === "done" ? run.proposals.find((proposal) => proposal.id === editing) ?? null : null;

  const stepActions = <div className="core-step-actions">
    {step > 0 ? <ActionButton type="button" variant="secondary" icon={ChevronLeft} onClick={() => setStep((current) => current - 1)}>Vorheriger Schritt</ActionButton> : <span aria-hidden="true" />}
    {step < 2 ? <ActionButton type="submit" variant="primary" icon={ChevronRight} loading={reading}>{step === 0 ? "Weiter zu den Kartenformen" : "Weiter zu den Vorgaben"}</ActionButton> : <ActionButton type="submit" variant="primary" icon={ChevronRight}>Auftrag prüfen</ActionButton>}
  </div>;

  const amountLabel = AI_SOURCE_AMOUNTS.find(({ value }) => value === settings.amount)!.label;
  const settingsRows = [
    ["Kartenformen", AI_SOURCE_CARD_FORMS.filter(({ value }) => settings.cardForms.includes(value)).map(({ label }) => label).join(", ")],
    ["Kartenmenge", readSource || settings.amount === "custom" ? `${amountLabel} (${estimateAiSourceCards(readSource?.chars ?? 0, settings).replace(/^./, (letter) => letter.toLowerCase())})` : amountLabel],
    ...learningQuestions.map(({ key, label, options }) => [label, options.find(({ value }) => value === settings[key])!.label]),
    ["Weitere Hinweise", settings.wishes.trim() || "Keine besonderen Wünsche"],
  ];
  const editStep = (index: number) => { setReview(false); setRunError(""); setStep(index); };

  return (
    <section className="core-ai-source grid w-full min-w-0 gap-6" data-testid="ai-source-creation">
      {onRequestSourceCards ? null : <StatusMessage tone="info">Karten mit KI sind noch nicht verfügbar.</StatusMessage>}
      {run?.phase === "running" ? (
        <SoftPanel className="grid min-w-0 gap-4 p-4 sm:p-6" data-testid="ai-source-progress">
          <h3 ref={(element) => { focusRef.current = element; }} tabIndex={-1} className="min-w-0 scroll-mt-24 core-heading-3 text-core-text outline-none">Karten werden erstellt</h3>
          <p className="core-body text-core-text" role="status" aria-live="polite">{run.cancelling ? "Wird abgebrochen …" : progressText(run.progress)}</p>
          <div className="h-1.5 overflow-hidden rounded-round bg-core-subtle" role="progressbar" aria-label="Fortschritt der Kartenerstellung" {...run.progress ? { "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(progressShare(run) * 100) } : {}}>
            <div className="h-full rounded-round bg-core-action transition-[width] duration-300 ease-out" style={{ width: `${progressShare(run) * 100}%` }} aria-hidden="true" />
          </div>
          <div><ActionButton type="button" variant="secondary" icon={X} disabled={run.cancelling} onClick={() => { runRef.current?.abort(); setRun((current) => current?.phase === "running" ? { ...current, cancelling: true } : current); }}>Abbrechen</ActionButton></div>
        </SoftPanel>
      ) : run?.phase === "done" ? (
        <AiSourceProposalList
          result={run.result} notices={run.notices} proposals={run.proposals} saving={saving} saveError={saveError}
          headingRef={(element) => { focusRef.current = element; }}
          onEdit={setEditing}
          onRemove={(id) => { updateProposals((proposals) => proposals.filter((proposal) => proposal.id !== id)); requestAnimationFrame(() => focusRef.current?.focus({ preventScroll: true })); }}
          onAdopt={() => void adoptProposals()}
          onDiscard={() => setConfirmDiscard(true)}
        />
      ) : quotaNotice ? <>
        {runError ? <StatusMessage tone="error" announce="assertive">{runError}</StatusMessage> : null}
        {quotaNotice}
      </> : review ? (<>
        <Steps ariaLabel="Schritte der automatischen Erstellung" current={steps.length} onSelect={editStep} items={steps.map((label) => ({ label }))} />
        <SoftPanel className="grid min-w-0 gap-6 p-4 sm:p-6" data-testid="ai-source-summary">
          <h3 ref={(element) => { focusRef.current = element; }} tabIndex={-1} className="min-w-0 scroll-mt-24 core-heading-3 text-core-text outline-none">Auftrag prüfen</h3>
          <p className="core-body-large text-core-text">{describeAiSourceSettings(settings)}</p>
          <dl className="grid min-w-0 overflow-hidden rounded-panel border border-core-border">
            {[
              ["Quelle", draft.sourceMode === "text" ? `Eingefügter Text, ${draft.sourceText.trim().length} Zeichen` : draft.file ? `${draft.file.name} (${formatBytes(draft.file.size)})` : "Keine Quelle ausgewählt"],
              ["Zielstapel", targetLabel],
              ...settingsRows,
            ].map(([label, value]) => (
              <div key={label} className="grid min-w-0 gap-1 border-b border-core-border px-4 py-3 last:border-0 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-4">
                <dt className="core-body text-core-muted">{label}</dt>
                <dd className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] core-body font-medium text-core-text">{value}</dd>
              </div>
            ))}
          </dl>
          {draft.sourceMode === "text" ? <Disclosure summary="Quelltext ansehen"><p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere] core-body text-core-text">{draft.sourceText.trim()}</p></Disclosure> : null}
          {!valid ? <StatusMessage tone="warning">{Object.values(errors).filter(Boolean).join(" ")}</StatusMessage> : null}
          {runError ? <StatusMessage tone="error" announce="assertive">{runError}</StatusMessage> : null}
          {onRequestSourceCards && !online ? <StatusMessage tone="warning">Die KI braucht Internet, um Karten zu erstellen.</StatusMessage> : null}
          <div className="flex flex-wrap gap-3">
            <ActionButton type="button" variant="secondary" icon={ChevronLeft} onClick={() => editStep(step)}>Einstellungen bearbeiten</ActionButton>
            <ActionButton type="button" variant="primary" icon={Sparkles} disabled={!onRequestSourceCards || !valid || !online} onClick={() => void createCards()}>Karten erstellen</ActionButton>
          </div>
        </SoftPanel>
      </>) : (
        <form className="mx-auto grid w-full min-w-0 max-w-[60rem] gap-6" noValidate onSubmit={(event) => {
          event.preventDefault();
          if (step < 2) void advance();
          else if (valid) setReview(true);
          else showMissing();
        }}>
          <Steps ariaLabel="Schritte der automatischen Erstellung" current={step} onSelect={(index) => { if (index > step) void advance(index); else setStep(index); }} items={steps.map((label) => ({ label, disabled: reading }))} />
          <section ref={focusRef} tabIndex={-1} aria-labelledby="ai-source-step" className="grid min-w-0 scroll-mt-24 content-start gap-5 outline-none" data-testid="ai-source-step">
            <h3 id="ai-source-step" className="sr-only">{steps[step]}</h3>
            {step === 0 ? <>
              <fieldset className="grid min-w-0 gap-3">
                <legend className="mb-3 core-field-label">Quelle</legend>
                <CoreSegmentedControl ariaLabel="Art der Quelle" className="w-full" value={draft.sourceMode} options={[{ value: "file", label: "Datei" }, { value: "text", label: "Text einfügen" }]} onValueChange={(value) => { setFileError(null); setDraft((current) => ({ ...current, sourceMode: value as "file" | "text" })); }} />
                <div ref={sourceRef} className="grid min-w-0">{draft.sourceMode === "file" ? <>
                  <FileDropField accept={AI_SOURCE_ACCEPT} ariaLabel="Quelle für automatische Karten auswählen oder ablegen" prompt="Datei hier ablegen" detail={AI_SOURCE_FORMAT_LABEL} actionLabel={draft.file ? "Ersetzen" : "Datei auswählen"} onFile={selectFile}>
                    {draft.file ? (
                      <div className="flex min-w-0 items-center gap-3">
                        <FileText size={22} className="shrink-0 text-core-action" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className="[overflow-wrap:anywhere] core-body font-semibold text-core-text" data-testid="ai-source-file-name">{draft.file.name}</p>
                          <p className="core-caption text-core-muted">{formatBytes(draft.file.size)}</p>
                        </div>
                        <IconButton type="button" label="Datei entfernen" variant="ghost" icon={X} onClick={() => {
                          setDraft((current) => ({ ...current, file: null, deckName: nameEdited.current ? current.deckName : "" }));
                          setFileError(null);
                        }} />
                      </div>
                    ) : null}
                  </FileDropField>
                </> : <label className="core-field-group min-w-0"><span className="core-field-label">Dein Quelltext</span><textarea className="core-field min-h-40 w-full resize-y" rows={7} value={draft.sourceText} aria-invalid={(showErrors && Boolean(errors.source)) || Boolean(readError)} onChange={(event) => setDraft((current) => ({ ...current, sourceText: event.target.value }))} placeholder="Füge hier den Text ein, aus dem deine Karten entstehen sollen." /></label>}</div>
                <p className={HINT}>{AI_SOURCE_LIMIT_HINT} Die Quelle wird nur zum Erstellen genutzt und nicht gespeichert.</p>
                {fileError || readError || (showErrors && errors.source) ? <p className="core-field-error" role="alert">{fileError || readError || errors.source}</p> : null}
              </fieldset>
              <div ref={targetRef} className="grid min-w-0 scroll-mt-24 content-start gap-3">
                <CoreSwitch label="Neuen Stapel anlegen" checked={draft.targetMode === "new"} onCheckedChange={(createDeck) => setDraft((current) => ({ ...current, targetMode: createDeck ? "new" : "existing" }))} />
                {draft.targetMode === "new" ? (
                  <label className="core-field-group min-w-0">
                    <span className="core-field-label">Stapelname</span>
                    <input className="core-field w-full" placeholder="Zum Beispiel Zellbiologie" value={draft.deckName} aria-invalid={showErrors && Boolean(errors.target)} onChange={(event) => {
                      nameEdited.current = true;
                      setDraft((current) => ({ ...current, deckName: event.target.value }));
                    }} />
                  </label>
                ) : decks.length ? (
                  <div className="core-field-group min-w-0">
                    <label className="core-field-label" htmlFor="ai-source-deck">Stapel</label>
                    <DeckSelect id="ai-source-deck" ariaLabel="Stapel" value={draft.deckId} decks={decks} specialOption={{ value: "", label: "Stapel auswählen", icon: FileText }} onValueChange={(deckId) => setDraft((current) => ({ ...current, deckId }))} />
                  </div>
                ) : <p className={HINT}>Noch kein Stapel da. Erstelle einen.</p>}
                {(showErrors || draft.targetMode === "existing") && errors.target ? <p className="core-field-error" role="alert">{errors.target}</p> : null}
              </div>
            </> : step === 1 ? (
              <fieldset className="grid min-w-0 gap-2">
                <legend className="mb-3 core-field-label">Kartenformen</legend>
                <div ref={formatsRef} className="core-ai-source-formats">
                  {AI_SOURCE_CARD_FORMS.map(({ value, label }) => {
                    const Icon = cardFormIcons[value];
                    return <label key={value} className="core-ai-source-format">
                      <Icon size={16} aria-hidden="true" />
                      <span className="core-ai-source-format-label">{label}</span>
                      <CoreCheckbox checked={settings.cardForms.includes(value)} onCheckedChange={(checked) => {
                        const selected = checked ? [...settings.cardForms, value] : settings.cardForms.filter((form) => form !== value);
                        changeSetting("cardForms", AI_SOURCE_CARD_FORMS.filter((form) => selected.includes(form.value)).map((form) => form.value));
                      }} />
                    </label>;
                  })}
                </div>
                {errors.cardForms ? <p className="core-field-error" role="alert">{errors.cardForms}</p> : null}
              </fieldset>
            ) : <>
              <fieldset className="grid min-w-0 gap-2">
                <legend className="mb-3 core-field-label">Kartenmenge</legend>
                <div className="core-ai-source-formats">
                  {AI_SOURCE_AMOUNTS.map(({ value, label }) => <label key={value} className="core-ai-source-format">
                    <span className="core-ai-source-format-label grid">{label}{readSource && value !== "custom" ? <span className="core-caption font-normal text-core-muted" data-testid={`ai-source-estimate-${value}`}>{estimateAiSourceCards(readSource.chars, { amount: value, count: settings.count })}</span> : null}</span>
                    <CoreRadio name="ai-source-amount" value={value} checked={settings.amount === value} onCheckedChange={() => setDraft((current) => ({ ...current, settings: { ...current.settings, amount: value, count: isValidAiSourceCount(current.settings.count) ? current.settings.count : createAiSourceCreationDraft().settings.count } }))} />
                  </label>)}
                </div>
                {settings.amount === "custom" ? <div ref={countRef} className="core-field-group mt-3 min-w-0 scroll-mt-24">
                  <label className="core-field-label" htmlFor="ai-source-count">Anzahl der Karten</label>
                  <div className="w-32"><input id="ai-source-count" className="core-field" type="number" inputMode="numeric" min={1} max={MAX_AI_SOURCE_CARDS} step={1} value={settings.count || ""} aria-invalid={Boolean(errors.count)} aria-describedby={errors.count ? "ai-source-count-error" : undefined} onChange={(event) => changeSetting("count", event.target.valueAsNumber || 0)} /></div>
                  {errors.count ? <p id="ai-source-count-error" className="core-field-error" role="alert">{errors.count}</p> : null}
                </div> : null}
              </fieldset>
              <div className="grid min-w-0 gap-5 sm:grid-cols-2">{learningQuestions.map(({ key, label, options }) => <div key={key} className="core-field-group min-w-0">
                <label className="core-field-label" htmlFor={`ai-source-${key}`}>{label}</label>
                <CoreSelect id={`ai-source-${key}`} ariaLabel={label} value={settings[key]} options={options} onValueChange={(value) => changeSetting(key, value as AiSourceSettings[typeof key])} />
              </div>)}</div>
              <label className="core-field-group min-w-0">
                <span className="core-field-label">Weitere Hinweise <span className="font-normal text-core-muted">(optional)</span></span>
                <textarea className="core-field min-h-20 w-full resize-y" rows={2} maxLength={MAX_AI_SOURCE_WISHES_CHARS} value={settings.wishes} onChange={(event) => changeSetting("wishes", event.target.value)} placeholder="Zum Beispiel: Zellatmung vertiefen, Abkürzungen erklären …" />
              </label>
            </>}
            {stepActions}
          </section>
        </form>
      )}
      {editedProposal ? (
        <AiSourceProposalEditor
          key={editedProposal.id}
          content={editedProposal.content}
          onCancel={() => setEditing(null)}
          onApply={(content) => { updateProposals((proposals) => proposals.map((proposal) => proposal.id === editedProposal.id ? { ...proposal, content } : proposal)); setEditing(null); }}
        />
      ) : null}
      <ActionDialog
        open={confirmDiscard}
        destructive
        title="Vorschläge verwerfen?"
        description="Die Vorschläge wurden nicht gespeichert und gehen verloren. Der Auftrag bleibt erhalten."
        confirmLabel="Verwerfen"
        cancelLabel="Behalten"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => { setConfirmDiscard(false); setRun(null); }}
      />
    </section>
  );
}
