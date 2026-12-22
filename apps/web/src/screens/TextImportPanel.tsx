import React from "react";
import { AlertCircle, ChevronDown, Database, Plus } from "lucide-react";
import type { CreationScreenProps } from "../appScreenProps.ts";
import type { ImportSample } from "../apkgImport.ts";
import { createNote } from "#core/coreModel.ts";
import type { Deck } from "#core/coreTypes.ts";
import {
  defaultTextImportOptions,
  planTextImport,
  readTextImportFile,
  type ExistingTextImportNote,
  type ParsedTextImport,
  type TextImportColumnRole,
  type TextImportDuplicateMode,
  type TextImportKind,
  type TextImportOptions,
} from "#core/textImport.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { SoftPanel } from "../ui/coreUi.tsx";
import { MetricRow } from "../ui/MetricRow.tsx";
import { CoreSelect, DeckSelect } from "../ui/selectUi.tsx";
import { IMPORT_COLUMNS, ImportSamplePreview } from "./ApkgImportPanel.tsx";
import { ImportFileCard } from "./ImportFileCard.tsx";

export interface TextImportCompletion {
  deck: Deck;
  cardCount: number;
}

interface TextImportPreviewProps {
  parsed: ParsedTextImport;
  fileName: string;
  decks: Deck[];
  listDeckContents: CreationScreenProps["listDeckContents"];
  onImport: CreationScreenProps["onImportTextNotes"];
  onCompleted: (completion: TextImportCompletion) => unknown;
  onImportingChange: (importing: boolean) => void;
}

export interface TextImportPanelProps extends Omit<TextImportPreviewProps, "parsed" | "fileName" | "onImportingChange"> {
  file: File;
  onChooseOtherFile: () => unknown;
  onDraftStateChange: CreationScreenProps["onDraftStateChange"];
}

const SAMPLE_LIMIT = 3;
const ERROR_LIMIT = 100;
const NO_NOTES: ExistingTextImportNote[] = [];
const NO_SAMPLE_MEDIA: Record<string, string> = {};
const SEPARATOR_LABELS: Record<string, string> = { "\t": "Tab", ";": "Semikolon", ",": "Komma", " ": "Leerzeichen", "|": "Senkrechter Strich", ":": "Doppelpunkt" };
const KIND_OPTIONS: Array<{ value: TextImportKind; label: string }> = [
  { value: "basic", label: "Frage–Antwort" },
  { value: "basic-reversed", label: "Frage–Antwort mit Rückrichtung" },
  { value: "cloze", label: "Lückentext" },
];
const DUPLICATE_OPTIONS: Array<{ value: TextImportDuplicateMode; label: string }> = [
  { value: "update", label: "Aktualisieren" },
  { value: "skip", label: "Überspringen" },
  { value: "create", label: "Als neu anlegen" },
];

const deckPath = (deck: Deck) => deck.hierarchyPath.length ? deck.hierarchyPath : [deck.name];

function roleOptions(kind: TextImportKind): Array<{ value: TextImportColumnRole; label: string }> {
  return [
    { value: "front", label: kind === "cloze" ? "Text" : "Vorderseite" },
    { value: "back", label: kind === "cloze" ? "Zusatzinfo" : "Rückseite" },
    { value: "tags", label: "Tags" },
    { value: "ignore", label: "Ignorieren" },
  ];
}

export function TextImportPreview({ parsed, fileName, decks, listDeckContents, onImport, onCompleted, onImportingChange }: TextImportPreviewProps) {
  const [options, setOptions] = React.useState<TextImportOptions>(() => defaultTextImportOptions(parsed));
  const [deckId, setDeckId] = React.useState(() => decks.find((deck) => deckPath(deck).join("::") === parsed.deckName)?.id ?? "");
  const [deckName, setDeckName] = React.useState(() => parsed.deckName ?? fileName.replace(/\.[^.]+$/, ""));
  const [loaded, setLoaded] = React.useState<{ deckId: string; notes: ExistingTextImportNote[] } | { deckId: string; error: string } | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [importError, setImportError] = React.useState("");

  React.useEffect(() => {
    if (!deckId) return undefined;
    let active = true;
    listDeckContents(deckId).then(
      (notes) => { if (active) setLoaded({ deckId, notes }); },
      (error) => { if (active) setLoaded({ deckId, error: error instanceof Error ? error.message : "Die Karten des Stapels konnten nicht geladen werden." }); },
    );
    return () => { active = false; };
  }, [deckId, listDeckContents]);

  const current = deckId ? loaded?.deckId === deckId ? loaded : null : { deckId, notes: NO_NOTES };
  const existing = current && "notes" in current ? current.notes : null;
  const plan = React.useMemo(() => existing ? planTextImport(parsed, options, existing) : null, [existing, options, parsed]);
  const samples = React.useMemo<ImportSample[]>(() => (plan ? [...plan.creates, ...plan.updates.map((update) => update.content)] : [])
    .slice(0, SAMPLE_LIMIT)
    .map((content) => {
      const { note, cards } = createNote({ content, deckId: "text-import-preview" });
      return { note, card: cards[0], noteTypeSource: null };
    }), [plan]);
  const canImport = Boolean(plan && plan.cardCount > 0 && (deckId || deckName.trim())) && !importing;

  function setColumnRole(index: number, role: TextImportColumnRole) {
    setOptions((currentOptions) => ({
      ...currentOptions,
      columns: currentOptions.columns.map((previous, column) => column === index ? role : (role === "front" || role === "back") && previous === role ? "ignore" : previous),
    }));
  }

  async function runImport() {
    if (!plan) return;
    setImporting(true);
    onImportingChange(true);
    setImportError("");
    try {
      const result = await onImport({ deckId: deckId || null, deckName: deckName.trim(), creates: plan.creates, updates: plan.updates });
      if (!result) throw new Error("Der Import ist fehlgeschlagen.");
      onCompleted({ deck: result.deck, cardCount: result.cardCount });
    } catch (error) {
      setImportError(error instanceof Error ? error.message : "Der Import ist fehlgeschlagen.");
      setImporting(false);
      onImportingChange(false);
    }
  }

  return (
    <div className={`grid items-start gap-4 ${samples.length ? IMPORT_COLUMNS : ""}`}>
      <SoftPanel className="grid gap-6 p-4 sm:p-6" aria-busy={importing || undefined}>
        <MetricRow aria-label="Inhalt der Datei" items={[
          { label: "Zeilen", value: parsed.rows.length.toLocaleString("de-DE") },
          { label: "Trennzeichen", value: SEPARATOR_LABELS[parsed.separator] ?? `„${parsed.separator}“` },
        ]} />

        <div className="grid gap-4 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          {decks.length > 0 ? (
            <label className="grid min-w-0 content-start gap-2 core-field-label sm:col-span-2">
              Kartenstapel
              <DeckSelect ariaLabel="Kartenstapel" className="w-full" value={deckId} decks={decks} specialOption={{ value: "", label: "Neuer Stapel", icon: Plus }} onValueChange={setDeckId} />
            </label>
          ) : null}
          {!deckId ? (
            <label className="grid min-w-0 content-start gap-2 core-field-label sm:col-span-2">
              Neuer Kartenstapel
              <input className="core-field min-w-0" value={deckName} onChange={(event) => setDeckName(event.target.value)} />
            </label>
          ) : null}
          <label className="grid min-w-0 content-start gap-2 core-field-label">
            Inhaltsform
            <CoreSelect ariaLabel="Inhaltsform" className="w-full" value={options.kind} options={KIND_OPTIONS} onValueChange={(kind) => setOptions((currentOptions) => ({ ...currentOptions, kind: kind as TextImportKind }))} />
          </label>
          <label className="grid min-w-0 content-start gap-2 core-field-label">
            Duplikate
            <CoreSelect ariaLabel="Duplikate" className="w-full" value={options.duplicates} options={DUPLICATE_OPTIONS} onValueChange={(duplicates) => setOptions((currentOptions) => ({ ...currentOptions, duplicates: duplicates as TextImportDuplicateMode }))} />
          </label>
        </div>

        <section aria-labelledby="text-import-columns-heading">
          <h4 id="text-import-columns-heading" className="border-b border-core-border pb-2 core-caption font-semibold text-core-muted">Spalten</h4>
          <ul className="grid">
            {options.columns.map((role, index) => (
              <li key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,11rem)] items-center gap-4 border-b border-core-border py-3 last:border-0 last:pb-0">
                <p className="min-w-0 core-body text-core-muted">
                  <span className="block font-semibold text-core-text">Spalte {index + 1}</span>
                  <span className="block truncate">{parsed.columnNames?.[index] || parsed.rows[0]?.values[index] || "leer"}</span>
                </p>
                <CoreSelect ariaLabel={`Spalte ${index + 1}`} className="w-full" value={role} options={roleOptions(options.kind)} onValueChange={(next) => setColumnRole(index, next as TextImportColumnRole)} />
              </li>
            ))}
          </ul>
        </section>

        {current && "error" in current ? <p className="core-status-error core-body" role="alert">{current.error}</p> : null}
        {importError ? <p className="core-status-error core-body" role="alert">{importError}</p> : null}
        {plan?.errors.length ? (
          <section className="core-status-error !py-1" aria-labelledby="text-import-errors-heading">
            <details>
              <summary id="text-import-errors-heading" className="flex min-h-control cursor-pointer items-center gap-2 font-semibold">
                <AlertCircle className="shrink-0 text-[color:var(--core-status-tone)]" size={16} aria-hidden="true" />
                {plan.errors.length.toLocaleString("de-DE")} {plan.errors.length === 1 ? "Zeile wird" : "Zeilen werden"} übersprungen
                <ChevronDown className="ml-auto shrink-0" size={16} aria-hidden="true" />
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-6">
                {plan.errors.slice(0, ERROR_LIMIT).map((error) => <li key={error.line}>Zeile {error.line}: {error.message}</li>)}
                {plan.errors.length > ERROR_LIMIT ? <li>… {(plan.errors.length - ERROR_LIMIT).toLocaleString("de-DE")} weitere</li> : null}
              </ul>
            </details>
          </section>
        ) : null}
        {parsed.warnings.length ? (
          <section className="core-status-warning !py-1" aria-labelledby="text-import-warnings-heading">
            <details>
              <summary id="text-import-warnings-heading" className="flex min-h-control cursor-pointer items-center gap-2 font-semibold">
                <AlertCircle className="shrink-0 text-[color:var(--core-status-tone)]" size={16} aria-hidden="true" />
                {parsed.warnings.length} {parsed.warnings.length === 1 ? "Warnung" : "Warnungen"}
                <ChevronDown className="ml-auto shrink-0" size={16} aria-hidden="true" />
              </summary>
              <ul className="mt-2 list-disc space-y-1 pl-6">
                {parsed.warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            </details>
          </section>
        ) : null}
        <ActionButton type="button" variant="primary" icon={Database} className="w-full sm:max-lg:w-auto sm:max-lg:justify-self-end" loading={importing} disabled={!canImport} onClick={() => void runImport()}>
          {plan ? `${plan.cardCount.toLocaleString("de-DE")} ${plan.cardCount === 1 ? "Karte" : "Karten"} importieren` : "Karten importieren"}
        </ActionButton>
      </SoftPanel>

      {samples.length > 0 ? <ImportSamplePreview className="lg:sticky lg:top-[var(--shell-sticky-top)]" samples={samples} urlsBySha1={NO_SAMPLE_MEDIA} /> : null}
    </div>
  );
}

export function TextImportPanel({ file, onChooseOtherFile, onDraftStateChange, ...previewProps }: TextImportPanelProps) {
  const [read, setRead] = React.useState<{ parsed: ParsedTextImport } | { error: string } | null>(null);
  const [importing, setImporting] = React.useState(false);

  React.useEffect(() => {
    onDraftStateChange(true, null, importing);
    return () => onDraftStateChange(false, null, false);
  }, [importing, onDraftStateChange]);

  React.useEffect(() => {
    if (!importing) return undefined;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [importing]);

  React.useEffect(() => {
    let active = true;
    setRead(null);
    readTextImportFile(file).then(
      (parsed) => { if (active) setRead({ parsed }); },
      (error) => { if (active) setRead({ error: error instanceof Error ? error.message : "Die Datei konnte nicht gelesen werden." }); },
    );
    return () => { active = false; };
  }, [file]);

  return (
    <div className="grid gap-4">
      <ImportFileCard file={file} data-testid="text-import-file" action={<ActionButton type="button" variant="secondary" aria-label="Andere Datei auswählen" disabled={importing} onClick={onChooseOtherFile}>Andere Datei</ActionButton>}>
        {read && "error" in read ? <p className="core-status-error mt-4 core-body" role="alert">{read.error}</p> : null}
      </ImportFileCard>
      {read && "parsed" in read ? <TextImportPreview parsed={read.parsed} fileName={file.name} onImportingChange={setImporting} {...previewProps} /> : null}
    </div>
  );
}
