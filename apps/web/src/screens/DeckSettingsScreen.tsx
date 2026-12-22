import * as Popover from "@radix-ui/react-popover";
import React from "react";
import { CoreVariantHint } from "../ui/InfoHint.tsx";
import { CalendarRange, Download, FolderPlus, Layers, RefreshCw, Settings, Sparkles, Trash2 } from "lucide-react";
import type { DeckSettingsSection } from "../appNavigation.ts";
import type { SettingsDraftGuard, SettingsSaveOutcome } from "../appScreenProps.ts";
import { createDefaultDeckSettings, normalizeDeckAppearance } from "#core/coreModel.ts";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { ActionButton, CrossLinkButton } from "../ui/actionUi.tsx";
import { ColorPicker } from "../ui/ColorPicker.tsx";
import { DeckAppearanceIcon, deckIconOptions, getDeckAppearance, getDeckIcon } from "../ui/deckAppearance.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { LearningSettingsPanel } from "../ui/LearningSettingsPanel.tsx";
import { ActionDialog, CoreModeControl, CoreTag, EmptyState } from "../ui/coreUi.tsx";
import { DeckDeleteDialog } from "../ui/DeckOptionsMenu.tsx";
import { SettingsDialogFrame } from "./SettingsDialogFrame.tsx";
import { DeckSelect } from "../ui/selectUi.tsx";
import { createDeckLearningSettingsDraft, createDeckSettingsDraft, normalizeDeckSettingsDraft, settingsDraftsEqual, type DeckLearningSettingsDraft, type DeckSettingsDraft } from "#core/settingsDraft.ts";
import type { Deck, LearningProfileTemplate } from "#core/coreTypes.ts";
import type { OfflineDeckRecord } from "#core/workspaceReplica.ts";
import type { DeckMutationResult } from "#core/coreWorkspace.ts";
import type { VariantSupply } from "#data/variantSupply.ts";
import type { DeckSettingsSaveScope } from "#data/deckCommands.ts";

export interface DeckSettingsScreenProps {
  section: DeckSettingsSection;
  onSelectSection: (section: DeckSettingsSection) => unknown;
  deck: Deck | null;
  decks: Deck[];
  learningProfiles: LearningProfileTemplate[];
  onSaveSettings: (deckId: string, draft: DeckSettingsDraft, scope: DeckSettingsSaveScope, baseline: DeckSettingsDraft) => DeckMutationResult | null;
  onApplyLearningProfile: (deckId: string, settings: DeckLearningSettingsDraft) => Deck | null;
  onSaveLearningProfiles: (profiles: LearningProfileTemplate[]) => unknown;
  onDraftStateChange: (guard: SettingsDraftGuard | null) => void;
  onRequestContextAction: (action: () => void) => void;
  onCreateSubdeck: (parentDeckId: string) => unknown;
  onDeleteDeck: (deckId: string) => Promise<{ deletedDeckIds: string[]; nextSelectedDeckId: string | null } | null>;
  onSelectDeck: (deckId: string) => unknown;
  /** Absent where the general settings cannot open, as inside a study session. */
  onOpenGlobalSettings?: () => unknown;
  offlineDeck?: OfflineDeckRecord | null;
  bodyCache?: { total: number; cached: number; downloaded: number } | null;
  onDownloadDeck?: (deckId: string) => Promise<unknown>;
  onRemoveDeckDownload?: (deckId: string) => Promise<unknown>;
  /** Absent while generation is unavailable. */
  variantGeneration?: {
    start: (deck: Deck, run?: { mode?: "missing" | "refresh"; cardIds?: string[] }) => unknown;
    running: boolean;
    /** Null while unknown. */
    cardsWithoutVariant: number | null;
    /** Null while unknown. */
    dueSupply: VariantSupply | null;
    countOlder: (deck: Deck, signal: AbortSignal) => Promise<number>;
  };
  onClose: () => unknown;
  footer?: React.ReactNode;
}

type DeckSettingsArea = Exclude<DeckSettingsSection, "start" | "neue-karten">;

const deckSettingsGroups = [{
  items: [
    { section: "stapel", label: "Stapel", icon: Layers },
    { section: "tagesrunde", label: "Tagesrunde & Lernprofile", icon: CalendarRange },
    { section: "scheduler", label: "Scheduler & CoRe", icon: Sparkles },
  ],
}] as const;

const areaHeadingIds: Record<DeckSettingsArea, string> = {
  stapel: "deck-identity-heading",
  tagesrunde: "deck-daily-heading",
  scheduler: "deck-scheduler-heading",
};

function DeckIconPicker({ value, color, onChange }: { value: string; color: string; onChange: (iconKey: string) => void }) {
  const SelectedIcon = getDeckIcon(value);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" aria-label="Icon auswählen" className="grid size-control shrink-0 place-items-center rounded-control border border-core-border bg-core-surface transition-colors hover:border-core-action" style={{ color }}>
          <SelectedIcon size={20} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={12} aria-label="Icon auswählen" data-testid="deck-icon-popover" className="core-overlay z-[90] w-[min(17rem,calc(100vw-1.5rem))] rounded-panel p-1.5 outline-none" style={{ color }}>
          <div className="grid grid-cols-5 gap-1" role="group" aria-label="Icon-Auswahl" data-testid="deck-icon-grid">
            {deckIconOptions.map((option) => {
              const Icon = option.icon;
              const selected = option.key === value;
              return (
                <Popover.Close asChild key={option.key}>
                  <button type="button" aria-label={option.label} aria-pressed={selected} className={`grid size-11 place-items-center rounded-inset border transition-colors ${selected ? "border-core-action bg-core-subtle" : "border-transparent hover:bg-core-subtle"}`} onClick={() => { if (!selected) onChange(option.key); }}>
                    <Icon size={20} aria-hidden="true" />
                  </button>
                </Popover.Close>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}


export function DeckSettingsScreen({ section, onSelectSection, deck, decks, learningProfiles, onSaveSettings, onApplyLearningProfile, onSaveLearningProfiles, onDraftStateChange, onRequestContextAction, onCreateSubdeck, onDeleteDeck, onSelectDeck, onOpenGlobalSettings, offlineDeck = null, bodyCache = null, onDownloadDeck, onRemoveDeckDownload, variantGeneration, onClose, footer }: DeckSettingsScreenProps) {
  const { running: variantGenerationRunning = false, cardsWithoutVariant = null, dueSupply = null, countOlder } = variantGeneration ?? {};
  const dueWithoutVariantCount = dueSupply?.missing.length ?? 0;
  const dueWithoutVariantText = `${dueSupply?.partial ? "mind. " : ""}${dueWithoutVariantCount.toLocaleString("de-DE")}`;
  const initialDraft = deck ? createDeckSettingsDraft(deck) : null;
  const [baseline, setBaseline] = React.useState<DeckSettingsDraft | null>(initialDraft);
  const [draft, setDraft] = React.useState<DeckSettingsDraft | null>(initialDraft);
  const draftDeckIdRef = React.useRef(deck?.id ?? null);
  const [deleteDialogOpen, setDeleteDialogOpen] = React.useState(false);
  const [refreshDialogOpen, setRefreshDialogOpen] = React.useState(false);
  /** Null while counting. */
  const [olderVariants, setOlderVariants] = React.useState<number | "failed" | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [feedback, setFeedback] = React.useState("");
  const [offlineBusy, setOfflineBusy] = React.useState(false);
  const targetsNewCards = section === "neue-karten";
  const area: DeckSettingsArea = section === "start" ? "stapel" : targetsNewCards ? "tagesrunde" : section;
  const showAreaList = section === "start";
  const showToast = useToast();
  const deckSummaries = useWorkspaceValue((snapshot) => snapshot.deckSummaries);
  const deckRow = React.useMemo(() => deleteDialogOpen && deck ? createDeckLibraryModel(decks, { deckSummaries }).rows.find((row) => row.id === deck.id) ?? null : null, [deck, decks, deckSummaries, deleteDialogOpen]);

  const persistedDraft = deck ? createDeckSettingsDraft(deck) : null;
  const persistedDraftKey = JSON.stringify(persistedDraft);

  React.useEffect(() => {
    if (!persistedDraft || !deck) {
      draftDeckIdRef.current = null;
      setBaseline(null);
      setDraft(null);
      return;
    }
    const changedDeck = draftDeckIdRef.current !== deck.id;
    setDraft((current) => changedDeck || (current && baseline && settingsDraftsEqual(current, baseline)) ? persistedDraft : current);
    setBaseline(persistedDraft);
    draftDeckIdRef.current = deck.id;
    setFeedback("");
  }, [deck?.id, persistedDraftKey]);

  React.useEffect(() => {
    if (!refreshDialogOpen || !deck || !countOlder) return undefined;
    const controller = new AbortController();
    setOlderVariants(null);
    countOlder(deck, controller.signal).then(
      (count) => { if (!controller.signal.aborted) setOlderVariants(count); },
      () => { if (!controller.signal.aborted) setOlderVariants("failed"); },
    );
    return () => controller.abort();
  }, [countOlder, deck?.id, refreshDialogOpen]);

  React.useEffect(() => {
    if (deck) document.getElementById(areaHeadingIds[area])?.focus();
  }, [area, deck?.id]);

  React.useEffect(() => {
    if (!deck || !targetsNewCards) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const field = document.getElementById("learning-settings-new-cards");
      field?.scrollIntoView({ behavior: "smooth", block: "center" });
      field?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [deck?.id, targetsNewCards]);

  const activeDraft = deck && draftDeckIdRef.current === deck.id && draft ? draft : persistedDraft;
  const draftBelongsToDeck = draftDeckIdRef.current === deck?.id;
  const dirty = Boolean(draftBelongsToDeck && activeDraft && baseline && !settingsDraftsEqual(activeDraft, baseline));

  const saveDraft = React.useCallback(async (scope: DeckSettingsSaveScope = "deck"): Promise<SettingsSaveOutcome> => {
    if (!deck || !activeDraft || !baseline) return "failed";
    const normalized = normalizeDeckSettingsDraft(activeDraft);
    if (!normalized.name) {
      setFeedback("Bitte gib einen Stapelnamen ein.");
      return "invalid";
    }
    const result = onSaveSettings(deck.id, normalized, scope, baseline);
    if (!result?.ok || !result.deck) {
      setFeedback(result?.error ?? "Die Stapeleinstellungen konnten nicht gespeichert werden.");
      return "failed";
    }
    const savedDraft = createDeckSettingsDraft(result.deck);
    setBaseline(savedDraft);
    setDraft(savedDraft);
    setFeedback("");
    showToast(scope === "deck-tree" ? `Für „${result.deck.name}“ und Unterstapel gespeichert.` : `Für „${result.deck.name}“ gespeichert.`);
    return "saved";
  }, [activeDraft, baseline, deck, onSaveSettings, showToast]);

  const saveDraftRef = React.useRef(saveDraft);
  saveDraftRef.current = saveDraft;
  const discardDraft = React.useCallback(() => {
    setDraft(baseline);
    setFeedback("");
  }, [baseline]);
  const discardDraftRef = React.useRef(discardDraft);
  discardDraftRef.current = discardDraft;
  const draftGuard = React.useMemo(() => ({
    save: (scope = "deck") => saveDraftRef.current(scope === "deck-tree" ? "deck-tree" : "deck"),
    discard: () => discardDraftRef.current(),
  }), []);

  React.useEffect(() => {
    onDraftStateChange(dirty ? draftGuard : null);
    return () => onDraftStateChange(null);
  }, [dirty, draftGuard, onDraftStateChange]);

  const deckSwitch = (
    <DeckSelect ariaLabel="Stapel für Einstellungen auswählen" value={deck?.id ?? ""} decks={decks} specialOption={deck ? undefined : { value: "", label: "Stapel auswählen", icon: Layers }} onValueChange={(deckId) => { if (deckId && deckId !== deck?.id) onSelectDeck(deckId); }} testId="deck-settings-select" className="w-full" />
  );

  const back = onOpenGlobalSettings ? { label: "Einstellungen", icon: Settings, onSelect: () => onRequestContextAction(onOpenGlobalSettings) } : undefined;

  if (!deck) {
    return (
      <SettingsDialogFrame<DeckSettingsArea>
        title="Stapeleinstellungen"
        closeLabel="Stapeleinstellungen schließen"
        navigationLabel="Bereiche der Stapeleinstellungen"
        testId="deck-settings-dialog"
        groups={[]}
        activeSection="stapel"
        showAreaList={false}
        onSelectSection={onSelectSection}
        onClose={onClose}
        back={back}
      >
        {decks.length > 0 ? (
          <section className="core-settings-section" aria-labelledby="deck-settings-select-heading">
            <h2 id="deck-settings-select-heading" tabIndex={-1} className="core-heading-2 text-core-text outline-none">Stapel auswählen</h2>
            <div className="core-settings-list">
              <div className="core-settings-row">
                <span className="core-settings-row-title">Stapel</span>
                <div className="core-settings-row-control md:w-72">{deckSwitch}</div>
              </div>
            </div>
          </section>
        ) : (
          <EmptyState icon={Layers} title="Noch kein Stapel vorhanden" body="Erstelle oder importiere zuerst einen Stapel." />
        )}
      </SettingsDialogFrame>
    );
  }
  if (!activeDraft) return null;
  const activeDeck = deck;
  const shownAppearance = getDeckAppearance(activeDraft.appearance, deck.id);

  function changeLearningDraft(learning: DeckLearningSettingsDraft) {
    setDraft((current) => current ? { ...current, learning } : current);
  }

  function applyLearningProfile(learning: DeckLearningSettingsDraft): boolean {
    const savedDeck = onApplyLearningProfile(activeDeck.id, learning);
    if (!savedDeck) {
      setFeedback("Das Lernprofil konnte nicht auf diesen Stapel angewandt werden.");
      return false;
    }
    const savedLearning = createDeckLearningSettingsDraft(savedDeck.deckSettings);
    setBaseline((current) => current ? { ...current, learning: savedLearning } : current);
    setDraft((current) => current ? { ...current, learning: savedLearning } : current);
    setFeedback("");
    return true;
  }

  async function confirmDelete() {
    setDeleting(true);
    const result = await onDeleteDeck(activeDeck.id);
    if (!result) {
      setDeleting(false);
      setFeedback("Der Stapel konnte nicht gelöscht werden.");
      return;
    }
    setDeleteDialogOpen(false);
    setDeleting(false);
  }

  const offlineState: { tone: "neutral" | "info" | "warning" | "success"; label: string } = offlineDeck?.state === "downloading"
    ? { tone: "info", label: offlineDeck.expectedCardCount > 0 ? `Lädt: ${offlineDeck.verifiedCardCount} von ${offlineDeck.expectedCardCount} Karten` : "Lädt" }
    : offlineDeck?.state === "available" ? { tone: "success", label: "Offline verfügbar" }
      : offlineDeck?.state === "outdated" ? { tone: "warning", label: "Aktualisierung ausstehend" }
        : offlineDeck?.state === "error" ? { tone: "warning", label: "Download unvollständig" }
          : { tone: "neutral", label: bodyCache && bodyCache.cached + bodyCache.downloaded > 0 ? "Teilweise gespeichert" : "Nur online" };

  async function updateOfflineDownload(remove = false) {
    if (!onDownloadDeck || !onRemoveDeckDownload) return;
    setOfflineBusy(true);
    setFeedback("");
    try {
      if (remove) await onRemoveDeckDownload(activeDeck.id);
      else await onDownloadDeck(activeDeck.id);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Offline-Daten konnten nicht aktualisiert werden.");
    } finally {
      setOfflineBusy(false);
    }
  }

  return (
    <SettingsDialogFrame<DeckSettingsArea>
      title={<><DeckAppearanceIcon deck={deck} appearance={activeDraft.appearance} className="size-8 shrink-0" iconSize={18} data-testid="deck-settings-title-icon" /><span className="min-w-0 truncate" data-testid="deck-settings-title-name">{deck.name}</span></>}
      closeLabel="Stapeleinstellungen schließen"
      navigationLabel="Bereiche der Stapeleinstellungen"
      testId="deck-settings-dialog"
      groups={deckSettingsGroups}
      activeSection={area}
      showAreaList={showAreaList}
      onSelectSection={onSelectSection}
      onShowAreaList={() => onSelectSection("start")}
      onClose={onClose}
      back={back}
      navigationHeader={deckSwitch}
      footer={footer}
    >
    <div className="min-w-0" data-testid={`deck-settings-${deck.id}`}>
      {area === "stapel" ? (
        <section id="deck-identity" className="core-settings-section" aria-labelledby="deck-identity-heading">
          <h2 id="deck-identity-heading" tabIndex={-1} className="core-heading-2 text-core-text outline-none">Stapel</h2>
          <div data-testid="deck-settings-primary-controls">
          <div className="core-settings-list">
            <div className="core-settings-row">
              <div className="core-settings-row-text">
                <label htmlFor="deck-settings-name" className="core-settings-row-title">Name</label>
                {feedback ? <p className="core-field-error" role="alert">{feedback}</p> : null}
              </div>
              <div className="core-settings-row-control">
                <input id="deck-settings-name" className="core-field min-w-0 md:w-72" value={activeDraft.name} aria-label="Stapelname" data-testid="deck-settings-name-input" onChange={(event) => { setDraft((current) => current ? { ...current, name: event.target.value } : current); setFeedback(""); }} />
              </div>
            </div>
            <div className="core-settings-row" data-layout="inline">
              <span className="core-settings-row-title">Icon und Farbe</span>
              <div className="core-settings-row-control">
                <DeckIconPicker value={shownAppearance.iconKey} color={shownAppearance.iconColor} onChange={(iconKey) => setDraft((current) => current ? { ...current, appearance: normalizeDeckAppearance({ ...getDeckAppearance(current.appearance, deck.id), iconKey }) } : current)} />
                <ColorPicker value={shownAppearance.iconColor} ariaLabel="Farbe auswählen" onValueCommit={(iconColor) => setDraft((current) => current ? { ...current, appearance: normalizeDeckAppearance({ ...getDeckAppearance(current.appearance, deck.id), iconColor }) } : current)} />
              </div>
            </div>
          </div>
          <div className="core-settings-group">
          <h3 className="core-heading-3 text-core-text">Varianten</h3>
          <div className="core-settings-list">
            <div className="core-settings-row" data-layout="inline">
              <div className="core-settings-row-heading">
                <span className="core-settings-row-title">CoRe</span>
                <CoreVariantHint />
              </div>
              <div className="core-settings-row-control">
                <CoreModeControl value={activeDraft.learning.coreMode} onChange={(coreMode) => changeLearningDraft({ ...activeDraft.learning, coreMode })} />
              </div>
            </div>
            {activeDraft.learning.coreMode === "on" ? (
              <div className="core-settings-row" data-layout="inline">
                <span className="core-settings-row-title">Haltbarkeit für Varianten</span>
                <div className="core-settings-row-control">
                  <CrossLinkButton onSelect={() => onSelectSection("scheduler")}>{`Ab ${activeDraft.learning.variantThresholdDays} Tagen`}</CrossLinkButton>
                </div>
              </div>
            ) : null}
            {variantGeneration && activeDraft.learning.coreMode === "on" && createDefaultDeckSettings(deck.deckSettings).coreMode === "on" ? (
              <>
                <div className="core-settings-row" data-testid="deck-settings-variant-generation">
                  <div className="core-settings-row-text">
                    <span className="core-settings-row-title">Fehlende Varianten</span>
                    {variantGenerationRunning || cardsWithoutVariant !== null || dueWithoutVariantCount ? <span className="core-settings-row-hint" data-testid="deck-settings-variant-count">{variantGenerationRunning ? "Werden gerade vorbereitet"
                      : cardsWithoutVariant === null ? `${dueWithoutVariantText} heute fällig`
                      : !cardsWithoutVariant ? "Keine" : `${cardsWithoutVariant.toLocaleString("de-DE")} ${cardsWithoutVariant === 1 ? "Karte" : "Karten"}${dueWithoutVariantCount ? `, ${dueWithoutVariantText} davon heute fällig` : ""}`}</span> : null}
                  </div>
                  <div className="core-settings-row-control">
                    {dueWithoutVariantCount ? <ActionButton type="button" variant="secondary" icon={Sparkles} disabled={variantGenerationRunning} onClick={() => variantGeneration.start(deck, { cardIds: dueSupply!.missing })}>Heutige vorbereiten</ActionButton> : null}
                    {cardsWithoutVariant === 0 ? null : <ActionButton type="button" variant="secondary" icon={dueWithoutVariantCount ? undefined : Sparkles} disabled={variantGenerationRunning} onClick={() => variantGeneration.start(deck)}>Alle vorbereiten</ActionButton>}
                  </div>
                </div>
                <div className="core-settings-row" data-layout="inline">
                  <span className="core-settings-row-title">Ältere Varianten</span>
                  <div className="core-settings-row-control">
                    <ActionButton type="button" variant="secondary" icon={RefreshCw} disabled={variantGenerationRunning} onClick={() => setRefreshDialogOpen(true)}>Ersetzen</ActionButton>
                  </div>
                </div>
              </>
            ) : null}
          </div>
          </div>
          <div className="core-settings-group">
          <h3 className="core-heading-3 text-core-text">Verwaltung</h3>
          <div className="core-settings-list">
            {onDownloadDeck && onRemoveDeckDownload ? (
              <div className="core-settings-row">
                <div className="core-settings-row-heading">
                  <span className="core-settings-row-title">Offline-Nutzung</span>
                  <CoreTag tone={offlineState.tone} data-testid="deck-settings-offline-state">{offlineState.label}</CoreTag>
                </div>
                <div className="core-settings-row-control">
                  {offlineDeck && offlineDeck.state !== "none" ? (
                    <>
                      {offlineDeck.state === "outdated" || offlineDeck.state === "error" ? <ActionButton type="button" variant="primary" icon={Download} disabled={offlineBusy} onClick={() => void updateOfflineDownload(false)}>{offlineDeck.state === "error" ? "Download fortsetzen" : "Aktualisieren"}</ActionButton> : null}
                      <ActionButton type="button" variant="secondary" icon={Trash2} disabled={offlineBusy || offlineDeck.state === "downloading"} onClick={() => void updateOfflineDownload(true)}>Offline-Daten entfernen</ActionButton>
                    </>
                  ) : <ActionButton type="button" variant="secondary" icon={Download} disabled={offlineBusy} onClick={() => void updateOfflineDownload(false)}>Offline verfügbar machen</ActionButton>}
                </div>
              </div>
            ) : null}
            <div className="core-settings-row" data-layout="inline">
              <span className="core-settings-row-title">Unterstapel</span>
              <div className="core-settings-row-control">
                <ActionButton type="button" variant="secondary" icon={FolderPlus} onClick={() => onRequestContextAction(() => onCreateSubdeck(deck.id))}>Unterstapel anlegen</ActionButton>
              </div>
            </div>
            <div className="core-settings-row" data-layout="inline">
              <span className="core-settings-row-title">Stapel löschen</span>
              <div className="core-settings-row-control">
                <ActionButton type="button" variant="destructive" icon={Trash2} onClick={() => onRequestContextAction(() => setDeleteDialogOpen(true))}>Löschen</ActionButton>
              </div>
            </div>
          </div>
          </div>
          </div>
        </section>
      ) : (
        <LearningSettingsPanel key={deck.id} section={area === "tagesrunde" ? "daily" : "scheduler"} draft={activeDraft.learning} profiles={learningProfiles} defaultProfileName={deck.name} onProfilesChange={onSaveLearningProfiles} onDraftChange={changeLearningDraft} onApplyProfile={applyLearningProfile} />
      )}
    </div>

      <DeckDeleteDialog open={deleteDialogOpen} deckName={deck.name} descendantCount={deckRow?.descendantCount ?? 0} totalCards={deckRow?.summary.totalCards ?? 0} deleting={deleting} onCancel={() => setDeleteDialogOpen(false)} onConfirm={() => void confirmDelete()} />
      <ActionDialog
        open={refreshDialogOpen}
        title="Ältere Varianten ersetzen?"
        description={olderVariants === null ? "Ältere Varianten werden gezählt …"
          : olderVariants === "failed" ? "Die Varianten konnten nicht gezählt werden. Bitte versuche es erneut."
            : olderVariants === 0 ? "Alle Varianten sind aktuell. Es gibt nichts zu ersetzen."
              : `${olderVariants === 1 ? "1 neue Variante wird" : `${olderVariants.toLocaleString("de-DE")} neue Varianten werden`} generiert. Die bisherige bleibt bei jeder Karte aktiv, bis ihre neue gespeichert ist. Selbst bearbeitete Varianten bleiben erhalten.`}
        confirmLabel="Ersetzen"
        cancelLabel={olderVariants === 0 || olderVariants === "failed" ? "Schließen" : "Abbrechen"}
        actionIcons={{ confirm: RefreshCw }}
        onCancel={() => setRefreshDialogOpen(false)}
        onConfirm={typeof olderVariants === "number" && olderVariants > 0 ? () => {
          setRefreshDialogOpen(false);
          variantGeneration?.start(deck, { mode: "refresh" });
        } : undefined}
      />
    </SettingsDialogFrame>
  );
}
