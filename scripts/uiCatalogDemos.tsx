import { registerAppModuleLoadErrors } from "#web/pwa.ts";
import { CreationActionCard } from "#web/ui/CreationActionCard.tsx";
import { SectionHeader } from "#web/ui/SectionHeader.tsx";
import { MetricRow } from "#web/ui/MetricRow.tsx";
import { StatPosters } from "#web/ui/StatPosters.tsx";
import { Steps } from "#web/ui/Steps.tsx";
import { tagTree } from "#core/tagDirectory.ts";
import { treeIndent, TreeMoreHint, TreeSearchField, TreeToggle, useTreeRows } from "#web/ui/treeUi.tsx";
import { CoreTabPanel, CoreTabs } from "#web/ui/CoreTabs.tsx";
import { DialogFrame } from "#web/ui/DialogFrame.tsx";
import { CoreWordmark } from "#web/ui/CoreWordmark.tsx";
import { BrainMascot } from "#web/ui/BrainMascot.tsx";
import { DailyMotivationWidget } from "#web/screens/DailyMotivationWidget.tsx";
import React, { useRef, useState } from "react";
import { ArrowUpRight, Ban, BookOpen, ChevronDown, ChevronLeft, ChevronRight, Copy, Eraser, Eye, FileSpreadsheet, FileText, Flame, Grid2x2, Info, Layers, List, Maximize2, Menu, MoreHorizontal, Palette, Pencil, PenLine, Play, Plus, RefreshCw, Save, Settings, Sparkles, Star, Trash2, Type, X, type LucideIcon } from "lucide-react";
import { addCardVariant, addNoteField, applyCardStudyStatePatch, cardStudyFromReviewState, type OcclusionMode, createBasicNote, createCoreDeck, createManualNoteContent, createNote, createReviewState, noteBlocks, type ManualContentKind } from "#core/coreModel.ts";
import type { CardStudyStatePatch, Deck, ExamPlanningSettings, CoreMode, NewReviewOrder, NoteContent, NoteField, OcclusionMask, ReviewEvent, SavedCardSearch, SyncStatus } from "#core/coreTypes.ts";
import type { CardEditorTab } from "#web/appNavigation.ts";
import { NOTE_THEME_COLORS, renderCard, type NotePresentationResult, type NotePresentationTheme } from "#core/notePresentation.ts";
import type { NoteTypeSource } from "#web/apkgImport.ts";
import type { AiSourceCardsRequester } from "#web/aiSourceCards.ts";
import type { AiSourceCardsRequest, GeneratedSourceCard, GeneratedSourceCards, GeneratedSourceItems, GeneratedSourceSelection } from "#core/aiSourceCardsContract.ts";
import { NoteLayoutContext, type NoteLayoutSource } from "#web/ui/noteLayoutContext.ts";
import { catalogEntryFromCard } from "#core/workspaceReplica.ts";
import { matchesCardSearch, parseCardSearchQuery, searchesDuplicates } from "#core/cardSearchQuery.ts";
import { duplicateContents, groupDuplicates, surplusDuplicateCardIds } from "#core/duplicateContents.ts";
import { createDeckLibraryModel, DEFAULT_DECK_TREE_SORT, type DeckTreeSort } from "#core/libraryModel.ts";
import { createStudyHeatmapModelFromCounts } from "#core/studyHeatmapModel.ts";
import { shiftDayKey } from "#core/learningDay.ts";
import { createDeckLearningSettingsDraft } from "#core/settingsDraft.ts";
import { createPomodoroTimerFromSeconds, pausePomodoroTimer, resumePomodoroTimer, type PomodoroTimer } from "#web/pomodoroTimer.ts";
import { ActionButton, CloseButton, CrossLinkButton, Disclosure, IconButton, ShowMoreButton } from "#web/ui/actionUi.tsx";
import { ActionDialog, CardMarkButton, CoreIconSegmentedControl, CoreTag, CoreModeControl, CoreSegmentedControl, CoreSlidingTabs, CoreTriStateControl, CoreVerdictControl, EmptyState, PageHeader, SoftPanel, StatTile, type CoreTriState } from "#web/ui/coreUi.tsx";
import { StatusMessage, useToast } from "#web/ui/feedbackUi.tsx";
import { QuickCardWindow } from "#web/screens/QuickCardWindow.tsx";
import { SharedImageDialog } from "#web/screens/SharedImageDialog.tsx";
import { createAccountMediaStore, type AccountMediaStore } from "#web/mediaStore.ts";
import { CoreSelect, DeckMultiSelect, DeckSelect } from "#web/ui/selectUi.tsx";
import { CoreTooltip } from "#web/ui/tooltipUi.tsx";
import { CoreVariantHint, InfoHint } from "#web/ui/InfoHint.tsx";
import { CoreDatePicker } from "#web/ui/CoreDatePicker.tsx";
import { CoreCheckbox, CoreRadio, CoreSlider, CoreSwitch } from "#web/ui/formControls.tsx";
import { FlagDot, FlagIcon, FlagPicker } from "#web/ui/flagUi.tsx";
import { TagInput } from "#web/ui/TagInput.tsx";
import { ColorPicker, ColorSwatchButton, ColorSwatchRow, EDITOR_COLOR_PRESETS } from "#web/ui/ColorPicker.tsx";
import { FileDropField, FileReplaceArea } from "#web/ui/FileDropField.tsx";
import { AppFileDrop } from "#web/ui/AppFileDrop.tsx";
import { MOD_KEY, ShortcutsDialog } from "#web/ui/ShortcutsDialog.tsx";
import { FeedbackButton } from "#web/ui/FeedbackButton.tsx";
import { FeedbackEntryContext } from "#web/ui/feedbackEntry.ts";
import { DECK_CONTENT_TABS } from "#web/screens/screenConstants.ts";
import { SettingsSaveBar } from "#web/ui/SettingsSaveBar.tsx";
import { VariantGenerationBar } from "#web/ui/VariantGenerationBar.tsx";
import { AppNavigation } from "#web/ui/AppNavigation.tsx";
import { WorkspaceStoreContext } from "#web/useWorkspaceStore.ts";
import { createWorkspaceStore, type DecksCardPageRequest } from "#data/workspaceStore.ts";
import { bindFieldTimingsAccount } from "#web/fieldTimings.ts";
import { DeckAppearanceIcon } from "#web/ui/deckAppearance.tsx";
import { DeckDeleteDialog, DeckOptionsMenu } from "#web/ui/DeckOptionsMenu.tsx";
import { DECK_TREE_VIEW_OPTIONS, DeckTree } from "#web/ui/DeckTree.tsx";
import { buildDeckSheetNodes, DeckSheetAnchor, SubdeckToggle } from "#web/ui/DeckSheet.tsx";
import { DeckDone, DeckPlayButton, DeckStatus, DeckStatusBar } from "#web/ui/deckStatus.tsx";
import type { SelectionVariantActions } from "#web/screens/cardList/VariantSelectionDialog.tsx";
import type { DeckVariantActions } from "#web/ui/DeckOptionsMenu.tsx";
import type { DeckTreeView } from "#web/ui/deckTreeView.ts";
import { DeckSubstacksPanel } from "#web/screens/DeckSubstacksPanel.tsx";
import { DailyReviewProgress } from "#web/ui/DailyReviewProgress.tsx";
import { StudyHeatmap } from "#web/ui/StudyHeatmap.tsx";
import { PomodoroTimerControl, StudyTimerTile } from "#web/ui/pomodoroTimerUi.tsx";
import { PomodoroPill } from "#web/ui/PomodoroPill.tsx";
import { LearningSettingsPanel } from "#web/ui/LearningSettingsPanel.tsx";
import { CoreNumberField } from "#web/ui/CoreNumberField.tsx";
import { CardStudyStateControls } from "#web/ui/CardStudyStateControls.tsx";
import { StudySettingsOverlay } from "#web/ui/StudySettingsOverlay.tsx";
import { CardPreviewDialog } from "#web/ui/CardPreviewDialog.tsx";
import { CardPresentationSurface } from "#web/ui/CardPresentationSurface.tsx";
import { RichTextEditor } from "#web/ui/RichTextEditor.tsx";
import { EditorToolbar, EditorToolbarContext } from "#web/ui/EditorToolbar.tsx";
import { PdfDocumentViewer, SourceFileName } from "#web/ui/PdfDocumentViewer.tsx";
import { cardSettingsShellAction, LearningAreaHeader } from "#web/screens/LearningAreaHeader.tsx";
import { cardFilterShellAction } from "#web/screens/cardSearch/CardSearchBar.tsx";
import { useShellActions } from "#web/ui/useShellActions.ts";
import { IslandLead, IslandOthers } from "#web/ui/IslandActions.tsx";
import { ratingButtons } from "#web/screens/screenConstants.ts";
import { AuthGateScreen } from "#web/screens/AuthGateScreen.tsx";
import { SyncConflictPanel } from "#web/screens/SyncConflictPanel.tsx";
import { StatisticsScreenContent } from "#web/screens/StatisticsScreen.tsx";
import { SimulatorScreen } from "#web/screens/SimulatorScreen.tsx";
import { HelpScreen } from "#web/screens/HelpScreen.tsx";
import { projectStatistics, type StatisticsSelection } from "#core/statisticsModel.ts";
import { getMaturityBand, scheduleWithFsrs } from "#core/scheduler.ts";
import { navigationItems, viewLabels } from "#web/menuModel.ts";
import { createCoreRepository } from "#core/coreRepository.ts";
import { getGlobalSchedulerPreferences, withGlobalSchedulerPreferences } from "#core/learningProfiles.ts";
import { withExamDailyTasks } from "#core/examDailyTasks.ts";
import { createExamPlan, normalizeExamPlanningSettings, upsertExamPlan } from "#core/examPlanSettings.ts";
import { createViewRoute, type DeckContentTab, type HelpTopic } from "#web/appNavigation.ts";
import { DashboardScreen } from "#web/screens/DashboardScreen.tsx";
import { ExamPlanningScreen } from "#web/screens/ExamPlanningScreen.tsx";
import { ExamTopicOrder } from "#web/screens/ExamTopicOrder.tsx";
import { LearnScreen } from "#web/screens/LearnScreen.tsx";
import { HitStudyFlow } from "#web/screens/cardList/HitStudyFlow.tsx";
import { collectDeckTreeIds } from "#core/coreWorkspace.ts";
import { CreationScreen } from "#web/screens/CreationScreen.tsx";
import { DecksScreen } from "#web/screens/DecksScreen.tsx";
import { CardEditorStudyTab } from "#web/screens/cardEditor/CardEditorStudyTab.tsx";
import { NoteBlockControls } from "#web/ui/NoteBlockControls.tsx";
import { OcclusionEditor } from "#web/ui/OcclusionEditor.tsx";
import { SettingsScreen } from "#web/screens/SettingsScreen.tsx";
import { SettingsDialog } from "#web/screens/SettingsDialog.tsx";
import type { SettingsDraftGuard } from "#web/appScreenProps.ts";
import { settingsContentSection, settingsSectionGroup, type DeckSettingsSection, type GeneralSettingsSection, type LearningSettingsSection, type SettingsSection } from "#web/appNavigation.ts";
import { GlobalCardSettingsScreen } from "#web/screens/GlobalCardSettingsScreen.tsx";
import { DeckSettingsScreen } from "#web/screens/DeckSettingsScreen.tsx";
import { StudyMode } from "#web/screens/StudyMode.tsx";
import { NoteCardContent } from "#web/ui/NoteCardContent.tsx";

import { generatedSummaryHtml, prepareSummaryMaterial, type SummaryGenerationInput, type SummaryGenerationResult } from "#web/aiLearningSummary.ts";
import { AI_LEARNING_SUMMARY_PROMPT_VERSION, type AiLearningSummarySuccess } from "#core/aiLearningSummaryContract.ts";
import { DeckSummariesPanel } from "#web/screens/DeckSummariesPanel.tsx";
import type { QuizPanelServices } from "#web/screens/DeckQuizPanel.tsx";
import { saveDeckQuiz } from "#web/learningQuizzes.ts";
import { ChoiceOptionList } from "#web/ui/ChoiceOptionList.tsx";
import { CardSoundPlayer } from "#web/ui/CardSoundPlayer.tsx";
import { summarizeImport } from "#web/apkgImportReport.ts";
import { createEmptyApkgImportSession, type ApkgImportSession } from "#web/apkgImportSession.ts";
import { ImportNotetypes, ImportNotices, ImportStatus } from "#web/screens/importReportUi.tsx";
import type { ApkgNotetypeReport, ApkgTranslationReport } from "#core/apkgNoteTranslation.ts";
import type { AiQuotaStatus } from "#core/aiQuota.ts";
import { useLearningGenerationNotices } from "#web/useLearningGeneration.ts";
import { AiPlanContext, type AiPlanAccess } from "#web/ui/aiPlanContext.ts";
import { CreationMenu, CreationMenuAction, CreationMenuForm } from "#web/ui/CreationMenu.tsx";
import { QUIZ_CATALOG_STATES, askQuizHelpDemo, catalogQuizzes, generateQuizDemo, quizCatalogStart, type QuizCatalogState } from "./uiCatalogQuiz.ts";
import { DeckMindMapsPanel } from "#web/screens/DeckMindMapsPanel.tsx";
import { createLearningSummary, createSummarySettings, loadLearningSummaries, saveLearningSummary } from "#web/learningSummaries.ts";
import { focusOnMount } from "#web/ui/focusOnMount.ts";
import type { CardEditorServices } from "#data/cardCommands.ts";

const today = "2026-10-02";
const heatmapDemo = createStudyHeatmapModelFromCounts({
  todayKey: today,
  countsByDay: new Map(Array.from({ length: 220 }, (_, index) => [shiftDayKey(today, -index), index < 12 ? 6 + ((index * 7) % 13) : (index * 37) % 11 < 4 ? 0 : (index * 53) % 23])),
  forecastCountsByDay: new Map(Array.from({ length: 60 }, (_, index) => [shiftDayKey(today, index + 1), (index * 29 + 4) % 9 < 3 ? 0 : 4 + ((index * 31) % 26)])),
});
const imageReference = "a".repeat(40);
const sampleMedia = { [imageReference]: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="160" viewBox="0 0 400 160"><rect width="400" height="160" rx="12" fill="#dde3ed"/><path d="M40 130V60l60-35 60 35v70M230 130V45h90v85M210 130h130" fill="none" stroke="#667492" stroke-width="6"/><text x="40" y="150" font-size="14">Lissabon · Beispielbild</text></svg>')}` };
const sampleGraphs = [
  createBasicNote("catalog-world", "Was ist die Hauptstadt von Portugal?", "Lissabon", { createdAt: `${today}T08:00:00Z` }),
  createBasicNote("catalog-world", "Was ist die Hauptstadt von Spanien?", "Madrid", { createdAt: `${today}T08:00:00Z` }),
  createBasicNote("catalog-europe", "Land", "Portugal", { createdAt: `${today}T08:00:00Z` }),
  createBasicNote("catalog-europe", "Was ist die Hauptstadt  von Portugal?", "Lissabon", { createdAt: `${today}T09:00:00Z` }),
];
const sampleNotes = sampleGraphs.map(({ note }) => note);
const sampleNotesById = new Map(sampleNotes.map((note) => [note.id, note]));
const deck = createCoreDeck({ id: "catalog-world", name: "Welt-Hauptstädte", source: "manual", cards: sampleGraphs.slice(0, 2).flatMap(({ cards }) => cards) });
const childName = "Europa – ein sehr langer Name für schmale Ansichten";
const child = createCoreDeck({ id: "catalog-europe", name: childName, source: "manual", parentDeckId: deck.id, hierarchyPath: [deck.name, childName], cards: sampleGraphs.slice(2).flatMap(({ cards }) => cards) });
const sampleDecks = [deck, child, ...["Biologie", "Medizin", "Sprachen", "Geschichte"].map((name, index) => ({ ...deck, id: `catalog-${index}`, parentDeckId: null, name, hierarchyPath: [name], cards: [] }))];
function patchCatalogCard(decks: Deck[], cardId: string, patch: CardStudyStatePatch) {
  const owner = decks.find((candidate) => candidate.cards.some((card) => card.id === cardId));
  const card = owner?.cards.find((candidate) => candidate.id === cardId);
  const note = card && sampleNotesById.get(card.noteId);
  if (!owner || !card || !note) return null;
  const applied = applyCardStudyStatePatch(note, card, patch);
  sampleNotesById.set(note.id, applied.note);
  return { deck: { ...owner, cards: owner.cards.map((candidate) => candidate.id === cardId ? applied.card : candidate) }, note: applied.note };
}
const variantStudyGraph = createBasicNote("catalog-variant", "Was ist die Hauptstadt von Portugal?", "Lissabon", { createdAt: `${today}T08:00:00Z` });
const VARIANT_STUDY_REVIEWS = [["2026-03-02", "good"], ["2026-03-03", "good"], ["2026-03-12", "good"], ["2026-04-05", "again"], ["2026-04-06", "good"], ["2026-04-20", "good"], ["2026-06-10", "easy"], ["2026-07-28", "good"], ["2026-08-20", "good"]] as const;
// Mature, due and with an odd review count, so the session asks the variant instead of the card. Replayed from the reviews, so figures and curve agree.
const variantStudyState = VARIANT_STUDY_REVIEWS.reduce((state, [day, rating]) => scheduleWithFsrs(state, rating, { now: `${day}T08:00:00Z` }), createReviewState({ dueAt: `${VARIANT_STUDY_REVIEWS[0][0]}T08:00:00Z` }));
const variantStudyCard = addCardVariant(addCardVariant({ ...variantStudyGraph.cards[0], study: cardStudyFromReviewState(createReviewState({ ...variantStudyState, intervalDays: 43, dueAt: `${today}T06:00:00Z` })) }, { front: "Welche Stadt ist die Hauptstadt Portugals?", back: "Lissabon" }, `${today}T07:00:00Z`), { front: "In welcher Stadt hat Portugals Regierung ihren Sitz?", back: "Lissabon" }, `${today}T07:30:00Z`);
const DEMO_CARD_IDS = (count: number) => Array.from({ length: count }, (_, index) => `demo-${index}`);
/** A deck with ready variants; every other deck still needs them. */
const DEMO_DECK_VARIANTS: DeckVariantActions = {
  loadSupply: async (deckId) => deckId === deck.id ? { ready: DEMO_CARD_IDS(8), missing: DEMO_CARD_IDS(4), partial: false } : { ready: [], missing: DEMO_CARD_IDS(48), partial: false },
  onStudy: () => undefined,
  onPrepare: () => undefined,
  preparing: false,
};
const DEMO_SELECTION_VARIANTS: SelectionVariantActions = {
  count: async (cardIds) => ({ cardIds: cardIds.slice(0, -1), deckId: null, covered: Math.min(1, cardIds.length) }),
  start: () => true,
};
const variantStudyDeck = createCoreDeck({ id: "catalog-variant", name: "Welt-Hauptstädte · Varianten", source: "manual", cards: [variantStudyCard] });
sampleNotesById.set(variantStudyGraph.note.id, variantStudyGraph.note);
const substackDemoDecks = [...sampleDecks, variantStudyDeck];
// Generated variants are text only; an image reaches them through the card's extra field.
const imageVariantGraph = createNote({ deckId: "catalog-variant-image", createdAt: `${today}T08:00:00Z`, media: { [imageReference]: imageReference }, content: {
  schemaVersion: 1,
  fields: [
    { id: "front", name: "Vorderseite", role: "prompt", html: "Was ist die Hauptstadt von Portugal?" },
    { id: "back", name: "Rückseite", role: "answer", html: "Lissabon" },
    { id: "extra", name: "Zusatz", role: "extra", html: `<img src="${imageReference}" alt="Beispielansicht von Lissabon">` },
  ],
  interaction: { kind: "reveal", prompts: [{ key: "forward", name: "Vorwärts", instruction: "", questionFieldIds: ["front"], answerFieldIds: ["back"], requires: null, typeInFieldId: null }] },
  speech: [],
  tags: [],
} });
const imageVariantDeck = createCoreDeck({ id: "catalog-variant-image", name: "Bildvariante", source: "manual", cards: [addCardVariant({ ...imageVariantGraph.cards[0], study: variantStudyCard.study }, { front: "Welche Stadt ist die Hauptstadt Portugals?", back: "Lissabon" }, `${today}T07:00:00Z`)] });

/** A real account media store without cloud, so the session resolves the sample image like in the app. */
function useCatalogMediaStore(enabled: boolean) {
  const [store, setStore] = useState<AccountMediaStore | null>(null);
  React.useEffect(() => {
    if (!enabled || store) return;
    const candidate = createAccountMediaStore({ client: null, supabaseUrl: "", userId: "catalog-media", indexedDB: null });
    void fetch(sampleMedia[imageReference]).then((response) => response.blob()).then(async (blob) => {
      await candidate.cacheMedia([{ sha1: imageReference, name: "lissabon.svg", size: blob.size, mimeType: blob.type, blob }], { queueUpload: false });
      setStore(candidate);
    });
  }, [enabled, store]);
  return store;
}
for (const [index, name] of ["Südeuropa", "Portugal", "Lissabon"].entries()) {
  const parent = index === 0 ? child : substackDemoDecks.at(-1)!;
  substackDemoDecks.push(createCoreDeck({ id: `catalog-substack-${index}`, name, source: "manual", parentDeckId: parent.id, hierarchyPath: [...parent.hierarchyPath, name], cards: [] }));
}

/** Gives every dialog and session head of the catalog its feedback entry, as signed-in accounts see it. */
export function CatalogFeedbackEntry({ children }: { children: React.ReactNode }) {
  const toast = useToast();
  const open = React.useCallback(() => toast("Hier öffnet sich Feedback.", { tone: "info" }), [toast]);
  return <FeedbackEntryContext.Provider value={open}>{children}</FeedbackEntryContext.Provider>;
}

export function Demo({ title, children, wide = false }: { title: string; children: React.ReactNode; wide?: boolean }) {
  return <article className={`catalog-demo${wide ? " catalog-demo-wide" : ""}`}><h4>{title}</h4><div className="catalog-demo-content">{children}</div></article>;
}

function ActionsDemo({ section }: { section: string }) {
  const toast = useToast();
  return <>
    {section === "buttons" && <Demo title="ActionButton · Varianten und Zustände">
      <div className="catalog-row">{(["primary", "secondary", "destructive"] as const).map((variant) => <ActionButton key={variant} variant={variant} icon={variant === "destructive" ? Trash2 : variant === "primary" ? Save : undefined} onClick={() => toast("Beispielaktion ausgeführt.")}>{variant === "primary" ? "Speichern" : variant === "secondary" ? "Abbrechen" : "Löschen"}</ActionButton>)}</div>
      <div className="catalog-row"><ActionButton variant="destructive-secondary" icon={X} onClick={() => toast("Beispielaktion ausgeführt.")}>Abmelden</ActionButton></div>
      <div className="catalog-row"><ActionButton variant="primary" disabled>Deaktiviert</ActionButton><ActionButton variant="primary" loading>Wird gespeichert …</ActionButton></div>
    </Demo>}
    {section === "buttons" && <Demo title="CreationActionCard · im Raster"><div className="grid gap-4">
      <div className="catalog-two">{([["Karten selbst erstellen", PenLine], ["Import", FileSpreadsheet]] as const).map(([title, icon]) => <CreationActionCard key={title} title={title} icon={icon} onSelect={() => toast(`${title} gewählt.`)} />)}</div>
    </div></Demo>}
    {section === "buttons" && <Demo title="IconButton · normal, destruktiv, destruktiv-dezent und ghost"><div className="catalog-row">{(["secondary", "destructive", "destructive-quiet", "ghost"] as const).map((variant) => <CoreTooltip key={variant} label={variant}><IconButton variant={variant} label={`${variant}: Beispielaktion`} icon={variant.startsWith("destructive") ? Trash2 : Settings} onClick={() => toast("Icon-Aktion ausgeführt.")} /></CoreTooltip>)}</div></Demo>}
    {section === "buttons" && <Demo title="CloseButton · Kreuz von Dialogen, Leisten und Toasts"><div className="catalog-row"><CloseButton label="Beispiel schließen" onClick={() => toast("Geschlossen.")} /><CloseButton label="Gesperrtes Schließen" disabled /></div></Demo>}
    {section === "buttons" && <ShowMoreDemo />}
    {section === "buttons" && <Demo title="Disclosure · Abschnitt an Ort und Stelle aufklappen"><Disclosure summary="Erledigt (2)"><ul className="mt-2 grid gap-1 core-body text-core-muted line-through"><li>Zusammenfassung lesen: Atmung</li><li>Neue Karten: Niere</li></ul></Disclosure></Demo>}
    {section === "buttons" && <Demo title="CrossLinkButton · weiter und zurück"><div className="catalog-row"><CrossLinkButton onSelect={() => toast("Querlink gewählt.")}>Alle ansehen</CrossLinkButton><CrossLinkButton direction="back" onSelect={() => toast("Zurück gewählt.")}>Erstellen</CrossLinkButton></div></Demo>}
    {section === "tooltips" && <Demo title="CoreTooltip · Text, Wert und Stapel"><div className="catalog-row"><CoreTooltip label="Kurzer Hinweis"><IconButton label="Hinweis anzeigen" icon={Info} /></CoreTooltip><CoreTooltip label="Neu" value="12 Karten" swatchColor="var(--core-learning-status-new)"><span tabIndex={0}>Lernstatus</span></CoreTooltip><CoreTooltip label="Welt-Hauptstädte" deckAppearance={deck.deckSettings.appearance}><span tabIndex={0}>Stapelhinweis</span></CoreTooltip></div></Demo>}
    {section === "tooltips" && <Demo title="InfoHint · Erklärung hinter einem Zeilentitel, bei Hover und per Klick" wide><div className="core-settings-list w-full"><div className="core-settings-row"><div className="core-settings-row-heading"><label htmlFor="catalog-info-hint" className="core-settings-row-title">Lernkarten vorziehen</label><InfoHint label="Lernkarten vorziehen" id="catalog-info-hint-text">Ist keine Karte mehr dran, zeigt CoRe Lernschritte, die in dieser Zeit fällig würden, schon jetzt. So musst du nicht warten. Wiederholungen bleiben, wo sie sind. 0 schaltet das aus.</InfoHint></div><div className="core-settings-row-control"><CoreNumberField id="catalog-info-hint" value={20} min={0} max={720} unit="Min." ariaDescribedBy="catalog-info-hint-text" className="w-32" onChange={() => undefined} /></div></div><div className="core-settings-row" data-layout="inline"><div className="core-settings-row-heading"><span className="core-settings-row-title">Lokaler Gerätespeicher</span><CoreTag tone="warning">Nicht dauerhaft</CoreTag><InfoHint label="Nicht dauerhaft">Wird der Speicher knapp, darf dein Browser die Daten auf diesem Gerät löschen. Alles Synchronisierte bleibt in deinem Konto. Nur Änderungen, die noch nicht synchronisiert sind, wären weg.</InfoHint></div><div className="core-settings-row-control"><span className="core-settings-row-value">1,2 MB von 4,8 GB</span></div></div></div></Demo>}
  </>;
}

function BadgesDemo() {
  return <>
    <Demo title="CoreTag · fünf Töne"><div className="catalog-row"><CoreTag tone="neutral">Originalkarte</CoreTag><CoreTag tone="info">Variante</CoreTag><CoreTag tone="warning">1 offen</CoreTag><CoreTag tone="success">Fertig</CoreTag><CoreTag tone="outline">Prüfung</CoreTag></div></Demo>
    <Demo title="CoreTag · Fachfarbe als Punkt"><div className="catalog-row"><CoreTag tone="neutral" dot="var(--core-exam-color-1)">Geografie-Testat</CoreTag><CoreTag tone="neutral" dot="var(--core-exam-color-3)">Anatomie</CoreTag></div></Demo>
  </>;
}

function FoundationsDemo({ section }: { section: string }) {
  return <>
    {section === "surfaces" && <Demo title="SoftPanel"><SoftPanel className="p-6"><p className="core-body text-core-text">Weiße Inhaltsfläche mit feinem Rahmen.</p></SoftPanel></Demo>}
    {section === "headings" && <Demo title="PageHeader"><PageHeader title="Heute lernen" action={<IconButton label="Hinzufügen" icon={Plus} />} /></Demo>}
    {section === "headings" && <Demo title="PageHeader · Begrüßung von Heute und Seitenzustand"><div className="grid gap-6"><PageHeader title={<span className="core-dashboard-name">Willkommen zurück, Noemi!</span>} /><PageHeader title="Simulator" tag={<CoreTag tone="neutral">Nur lokal</CoreTag>} /></div></Demo>}
    {section === "headings" && <Demo title="PageHeader · Rücklink und Aktionen ohne App-Navigation"><div className="core-creation-way"><PageHeader title="Karte selbst erstellen" back={{ label: "Erstellen", onSelect: () => undefined }} action={<div className="flex flex-wrap gap-2"><ActionButton variant="secondary" icon={FileText}>PDF/Text anfügen</ActionButton><ActionButton variant="secondary" icon={Eye}>Vorschau</ActionButton></div>} /></div></Demo>}
    {section === "surfaces" && <Demo title="EmptyState"><EmptyState icon={BookOpen} title="Noch keine Karten" body="Erstelle deine erste Karte oder importiere einen Anki-Stapel." action={<ActionButton variant="primary" icon={Plus}>Erste Karte erstellen</ActionButton>} /></Demo>}
    {section === "symbols" && <Demo title="DeckAppearanceIcon"><div className="catalog-row"><DeckAppearanceIcon deck={deck} /></div></Demo>}
    {section === "charts" && <Demo title="StatTile · mit und ohne Hinweis"><div className="catalog-row items-start gap-8"><StatTile label="Karten" value="128" hint="In deiner Sammlung" /><StatTile label="Lernzeit" value="24 Min." /><StatTile label="Erfolgsrate" value="83,3 %" /></div></Demo>}
    {section === "charts" && <Demo title="StatPosters · Leitwert, Kennzahlen und Abschluss mit Icon" wide><StatPosters icon={Flame} iconActive items={[{ label: "Reviews", value: "1.284" }, { label: "Erfolgsrate", value: "83,3", unit: "%" }, { label: "Wahre Quote", value: "–" }, { label: "Zeit pro Antwort", value: "12", unit: "Sek." }, { label: "Aktuelle Serie", value: "14", unit: "Tage" }]} /></Demo>}
    {section === "charts" && <Demo title="MetricRow · mit Statuspunkt und ohne" wide><div className="grid gap-6">
      <MetricRow aria-label="Heute" items={[{ label: "Gelernt", value: 9, dot: "var(--core-learning-progress-completed)" }, { label: "Neu", value: 107, dot: "var(--core-learning-status-new)" }, { label: "Offen", value: 5, dot: "var(--core-learning-status-in-progress)" }, { label: "Fällig", value: 0, dot: "var(--core-learning-status-due)" }]} />
      <MetricRow aria-label="Überblick" items={[{ label: "Reviews", value: "12" }, { label: "Erfolgsrate", value: "83,3 %" }, { label: "Lernzeit", value: "12 Sek." }, { label: "Serie", value: "1 Tag" }]} />
    </div></Demo>}
  </>;
}

function TreeListDemo() {
  const items = React.useMemo(() => tagTree(DEMO_TAGS).map(({ tag, label, depth, noteCount }) => ({ id: tag, label, path: tag, depth, noteCount })), []);
  const tree = useTreeRows(items);
  return <Demo title="TreeSearchField, TreeToggle und TreeMoreHint · Treffer behalten ihre Eltern"><div className="grid gap-2">
    <TreeSearchField label="Tags durchsuchen" value={tree.search} onChange={tree.setSearch} />
    <ul className="grid" aria-label="Tags">{tree.rows.map(({ item, open }) => <li key={item.id} className="core-tree-row flex min-h-10 items-center gap-3 pr-2" style={treeIndent(item.depth)}>
      <TreeToggle open={open} label={`${item.label}, ${open ? "zuklappen" : "aufklappen"}`} onToggle={() => tree.toggle(item.id)} className="min-h-10 min-w-0 flex-1"><span className="truncate core-body text-core-text">{item.label}</span></TreeToggle>
      <span className="core-caption tabular-nums text-core-muted">{item.noteCount || ""}</span>
    </li>)}</ul>
    <TreeMoreHint hiddenCount={tree.hiddenCount || 1240} />
  </div></Demo>;
}

const STEP_DEMO_ITEMS = [{ label: "Quelle und Stapel" }, { label: "Vorgaben" }, { label: "Karten" }];

function StructureDemo({ section }: { section: string }) {
  const [planStep, setPlanStep] = useState(1);
  const [tab, setTab] = useState<(typeof DECK_CONTENT_TABS)[number]["value"]>("cards");
  const [headTab, setHeadTab] = useState<(typeof DECK_CONTENT_TABS)[number]["value"]>("cards");
  const [view, setView] = useState("list");
  const [dialog, setDialog] = useState<"s" | "m" | "l" | null>(null);
  const [dialogTab, setDialogTab] = useState<"content" | "study">("content");
  const [discardOpen, setDiscardOpen] = useState(false);
  const toast = useToast();
  return <>
    {section === "struktur" && <Demo title="SectionHeader · mit Zähler und Aktion, daneben ohne" wide><div className="catalog-two">
      <SoftPanel className="p-5"><SectionHeader level={3} title="Aktive Stapel" count={8} action={<CoreIconSegmentedControl ariaLabel="Stapelansicht" value={view} options={[{ value: "tiles", label: "Als Kacheln anzeigen", icon: Grid2x2 }, { value: "list", label: "Als Liste anzeigen", icon: List }]} onValueChange={setView} />} /></SoftPanel>
      <SoftPanel className="p-5"><SectionHeader level={3} title="Lernaktivität" action={<IconButton variant="ghost" label="Statistik öffnen" icon={ArrowUpRight} />} /><p className="core-body text-core-secondary">Gleiche Höhe und Grundlinie wie der Kopf daneben.</p></SoftPanel>
    </div></Demo>}
    {section === "struktur" && <Demo title="Steps · auswählbar, nur anzeigend und auf 18 rem Breite" wide><div className="grid gap-6">
      <Steps ariaLabel="Schritte der Prüfungsplanung" items={[{ label: "Prüfung" }, { label: "Lernstoff" }, { label: "Lernzeit", disabled: planStep < 1 }, { label: "Lernplan", disabled: planStep < 2 }]} current={planStep} onSelect={setPlanStep} />
      <Steps ariaLabel="Schritte der automatischen Erstellung" items={STEP_DEMO_ITEMS} current={1} />
      <div className="max-w-[18rem]"><Steps ariaLabel="Schritte der automatischen Erstellung, schmal" items={STEP_DEMO_ITEMS} current={1} /></div>
    </div></Demo>}
    {section === "struktur" && <Demo title="CoreTabs und CoreTabPanel · das Quiz wird gerade erstellt" wide><CoreTabs ariaLabel="Stapelinhalte" tabs={DECK_CONTENT_TABS.map((entry) => ({ ...entry, creating: entry.value === "quiz" }))} value={tab} onValueChange={setTab} panelId="catalog-deck-content" /><CoreTabPanel panelId="catalog-deck-content" value={tab} className="pt-4 core-body text-core-secondary">Inhalt des Reiters {DECK_CONTENT_TABS.find((item) => item.value === tab)?.label}.</CoreTabPanel></Demo>}
    {section === "struktur" && <Demo title="Kopf der Stapelinhalte · Pfad und Unterstreichungs-Reiter; Titel und Symbol stehen in der Navigation" wide>
      <div className="core-deck-content-head" data-title-in-shell="true">
        <nav className="core-deck-folder-breadcrumb" aria-label="Stapelpfad"><button type="button">Alle Stapel</button><ChevronRight size={16} aria-hidden="true" /><button type="button">Welt-Hauptstädte</button><ChevronRight size={16} aria-hidden="true" /><span aria-current="page">Europa</span></nav>
        <div className="sr-only"><h3 className="core-deck-content-title">Europa</h3></div>
        <div className="core-deck-content-tabs"><CoreTabs ariaLabel="Inhalte von Europa" tabs={DECK_CONTENT_TABS} value={headTab} onValueChange={setHeadTab} panelId="catalog-deck-head" /></div>
      </div>
      <CoreTabPanel panelId="catalog-deck-head" value={headTab} className="core-body text-core-secondary">Inhalt des Reiters {DECK_CONTENT_TABS.find((item) => item.value === headTab)?.label}.</CoreTabPanel>
    </Demo>}
    {section === "struktur" && <Demo title="Karteneditor · Abschnitte auf einer Fläche mit Kennzahlen" wide>
      <div className="core-card-editor-frame overflow-hidden rounded-panel border border-core-border"><CardEditorStudyTab graph={{ note: variantStudyGraph.note, cards: [variantStudyCard] }} card={variantStudyCard} now={`${today}T09:00:00Z`} services={catalogCardEditorServices} /></div>
    </Demo>}
    {section === "dialogs" && <Demo title="DialogFrame · s, m mit Reitern, l"><div className="catalog-row">{(["s", "m", "l"] as const).map((size) => <ActionButton key={size} variant="secondary" onClick={() => setDialog(size)}>{`Dialog ${size.toUpperCase()} öffnen`}</ActionButton>)}</div>
      <DialogFrame open={dialog !== null} size={dialog ?? "m"} title={dialog === "m" ? "Karte bearbeiten" : "Tags verwalten"} onClose={() => setDialog(null)}
        tabs={dialog === "m" ? <CoreTabs ariaLabel="Bereiche" tabs={[{ value: "content", label: "Inhalt" }, { value: "study", label: "Lernen" }]} value={dialogTab} onValueChange={setDialogTab} panelId="catalog-dialog-panel" /> : undefined}
        footer={<><ActionButton variant="secondary" onClick={() => setDiscardOpen(true)}>Abbrechen</ActionButton><ActionButton variant="primary" onClick={() => { setDialog(null); toast("Beispiel gespeichert."); }}>Speichern</ActionButton></>}>
        {dialog === "m" ? <CoreTabPanel panelId="catalog-dialog-panel" value={dialogTab} className="core-body text-core-text">{dialogTab === "content" ? "Felder der Karte." : "Lernstand der Karte."}</CoreTabPanel> : <ul className="core-settings-list">{["geo", "hauptstaedte", "europa", "afrika"].map((tag, index) => <li key={tag} className="flex min-h-12 items-center justify-between gap-3 core-body"><span className="font-medium text-core-text">{tag}</span><span className="text-core-muted">{`${(index + 1) * 13} Karten`}</span></li>)}</ul>}
      </DialogFrame>
      <ActionDialog open={discardOpen} title="Änderungen verwerfen?" description="Deine Eingaben in diesem Dialog gehen verloren." confirmLabel="Verwerfen" cancelLabel="Weiter bearbeiten" destructive onConfirm={() => { setDiscardOpen(false); setDialog(null); }} onCancel={() => setDiscardOpen(false)} />
    </Demo>}
    {section === "dialogs" && <Demo title="FeedbackButton · im Kopf von Lernmodus und Dialogen, nur für angemeldete Konten">
      <div className="catalog-row"><FeedbackButton /></div>
    </Demo>}
  </>;
}

function ControlsDemo({ section }: { section: string }) {
  const [tab, setTab] = useState("front");
  const [iconView, setIconView] = useState<DeckTreeView>("tiles");
  const [marked, setMarked] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const [due, setDue] = useState<CoreTriState>("in");
  const [again, setAgain] = useState<CoreTriState>("");
  const [leech, setLeech] = useState<CoreTriState>("out");
  const [verdicts, setVerdicts] = useState<Array<boolean | null>>([true, false, null]);
  const options = [{ value: "front", label: "Vorderseite", icon: BookOpen }, { value: "back", label: "Rückseite", icon: Layers }];
  return <>
    {section === "segments" && <Demo title="CoreSegmentedControl"><CoreSegmentedControl ariaLabel="Kartenseite" value={tab} options={options} onValueChange={setTab} /></Demo>}
    {section === "segments" && <Demo title="CoreIconSegmentedControl"><div className="catalog-row"><CoreIconSegmentedControl ariaLabel="Stapelansicht" value={iconView} options={[{ value: "tiles", label: "Als Kacheln anzeigen", icon: Grid2x2 }, { value: "list", label: "Als Liste anzeigen", icon: List }]} onValueChange={setIconView} /></div></Demo>}
    {section === "segments" && <Demo title="CoreSlidingTabs"><CoreSlidingTabs ariaLabel="Vorschautabs" value={tab} options={options} onValueChange={setTab} /></Demo>}
    {section === "segments" && <Demo title="CoreTriStateControl"><div className="grid justify-items-start gap-4"><CoreTriStateControl label="Fällig" description="heute fällige Karten" value={due} onValueChange={setDue} /><CoreTriStateControl label="Gelernt" description="heute gelernte Karten" value={again} onValueChange={setAgain} /><CoreTriStateControl label="Lernbremse" description="Karten mit Lernbremse" value={leech} onValueChange={setLeech} /></div></Demo>}
    {section === "segments" && <Demo title="CoreVerdictControl · beurteilt, offen und gesperrt"><div className="grid justify-items-start gap-4">{verdicts.map((value, index) => <div key={index} className="grid gap-2"><p id={`verdict-demo-${index}`} className="core-body text-core-text">{["Lissabon liegt am Tejo.", "Porto ist die Hauptstadt.", "Faro liegt im Süden."][index]}</p><CoreVerdictControl label={`Aussage ${"ABC"[index]}`} describedBy={`verdict-demo-${index}`} value={value} onValueChange={(next) => setVerdicts((current) => current.map((item, position) => position === index ? next : item))} /></div>)}<CoreVerdictControl label="Gesperrte Aussage" disabled value onValueChange={() => undefined} /></div></Demo>}
    {section === "buttons" && <Demo title="CardMarkButton und CardStudyStateControls"><CardMarkButton marked={marked} onMarkedChange={setMarked} /><CardStudyStateControls marked={marked} suspended={suspended} onMarkedChange={setMarked} onSuspendedChange={setSuspended} /></Demo>}
  </>;
}

function ChoiceControlsDemo() {
  const [mode, setMode] = useState<CoreMode>("on");
  const [states, setStates] = useState({ plain: false, checked: true, described: true, invalid: false });
  const [forms, setForms] = useState<Array<"basic" | "cloze" | "single" | "multiple">>(["basic", "cloze"]);
  const [day, setDay] = useState<"normal" | "reduced" | "minimum">("normal");
  const [switches, setSwitches] = useState({ small: false, medium: true, large: false, start: true, described: false });
  const [retention, setRetention] = useState(90);
  const [opacity, setOpacity] = useState(40);
  const someForms = forms.length > 0 && forms.length < 4;
  return <>
    <Demo title="CoreCheckbox · Zustände">
      <div className="grid">
        <CoreCheckbox label="Nicht ausgewählt" checked={states.plain} onCheckedChange={(plain) => setStates({ ...states, plain })} />
        <CoreCheckbox label="Ausgewählt" checked={states.checked} onCheckedChange={(checked) => setStates({ ...states, checked })} />
        <CoreCheckbox label="Alle Kartenformate" checked={forms.length === 4} indeterminate={someForms} onCheckedChange={(checked) => setForms(checked ? ["basic", "cloze", "single", "multiple"] : [])} />
        <CoreCheckbox label="Beispiele aufnehmen" description="Nur Beispiele aus dem eigenen Material." checked={states.described} onCheckedChange={(described) => setStates({ ...states, described })} />
        <CoreCheckbox label="Ungültig" invalid checked={states.invalid} onCheckedChange={(invalid) => setStates({ ...states, invalid })} />
        <CoreCheckbox label="Deaktiviert" disabled checked={false} />
        <CoreCheckbox label="Deaktiviert und ausgewählt" disabled checked />
        <div className="catalog-row"><CoreCheckbox aria-label="Ohne sichtbare Beschriftung" checked={states.plain} onCheckedChange={(plain) => setStates({ ...states, plain })} /><CoreCheckbox aria-label="In Prüfungsfarbe" accent={{ fill: "var(--core-exam-color-3)", on: "var(--core-exam-on-color)" }} checked /></div>
      </div>
    </Demo>
    <Demo title="CoreRadio · Zustände">
      <div className="grid gap-4">
        <div className="grid" role="radiogroup" aria-label="Montag">{(["normal", "reduced", "minimum"] as const).map((level) => <CoreRadio key={level} name="catalog-radio-monday" label={{ normal: "Normal", reduced: "Weniger", minimum: "Minimum" }[level]} description={level === "reduced" ? "Halbe Menge neuer Karten." : undefined} disabled={level === "minimum"} checked={day === level} onCheckedChange={() => setDay(level)} />)}</div>
        <CoreRadio name="catalog-radio-invalid" label="Ungültig" invalid checked={false} onCheckedChange={() => undefined} />
        <div className="catalog-row" role="radiogroup" aria-label="Dienstag">{(["normal", "reduced", "minimum"] as const).map((level) => <CoreRadio key={level} name="catalog-radio-tuesday" aria-label={`Dienstag: ${level}`} checked={day === level} onCheckedChange={() => setDay(level)} />)}</div>
      </div>
    </Demo>
    <Demo title="CoreSwitch · Größen, Beschriftung und Zustände">
      <div className="grid">
        <CoreSwitch size="sm" label="Klein" checked={switches.small} onCheckedChange={(small) => setSwitches({ ...switches, small })} />
        <CoreSwitch label="Mittel (Standard)" checked={switches.medium} onCheckedChange={(medium) => setSwitches({ ...switches, medium })} />
        <CoreSwitch size="lg" label="Groß" checked={switches.large} onCheckedChange={(large) => setSwitches({ ...switches, large })} />
        <CoreSwitch labelPlacement="start" label="Beschriftung vorne" checked={switches.start} onCheckedChange={(start) => setSwitches({ ...switches, start })} />
        <CoreSwitch label="Varianten einbeziehen" description="Umformulierte Karten zählen zum Plan." checked={switches.described} onCheckedChange={(described) => setSwitches({ ...switches, described })} />
        <CoreSwitch label="Deaktiviert" disabled checked={false} />
        <CoreSwitch label="Deaktiviert und an" disabled checked />
      </div>
    </Demo>
    <Demo title="CoreModeControl mit CoreVariantHint"><div className="core-settings-list w-full"><div className="core-settings-row"><div className="core-settings-row-heading"><span className="core-settings-row-title">CoRe</span><CoreVariantHint /></div><div className="core-settings-row-control"><CoreModeControl value={mode} onChange={setMode} /></div></div></div></Demo>
    <Demo title="CoreSlider · Label, Wert und Zustände">
      <div className="grid gap-6">
        <CoreSlider label="Gewünschte Erinnerungsrate" min={70} max={99} value={retention} formatValue={(value) => `${value} %`} onValueChange={setRetention} />
        <CoreSlider aria-label="Transparenz" min={0} max={100} step={5} value={opacity} formatValue={null} onValueChange={setOpacity} />
        <CoreSlider label="Deaktiviert" disabled min={0} max={100} value={30} onValueChange={() => undefined} />
        <CoreSlider size="sm" aria-label="Dünne Linie" min={0} max={100} value={opacity} formatValue={null} onValueChange={setOpacity} />
        <CoreSlider size="sm" aria-label="Dünne Linie, deaktiviert" disabled min={0} max={100} value={30} formatValue={null} onValueChange={() => undefined} />
      </div>
    </Demo>
  </>;
}

function FormsDemo({ section }: { section: string }) {
  const [value, setValue] = useState("reviews-first");
  const [deckId, setDeckId] = useState(deck.id);
  const [scopeDeckId, setScopeDeckId] = useState("");
  const [scope, setScope] = useState<"all" | string[]>([deck.id]);
  const [examDeckIds, setExamDeckIds] = useState<ReadonlySet<string>>(() => new Set([deck.id]));
  const [date, setDate] = useState(today);
  const [fileName, setFileName] = useState("");
  const [pageDrop, setPageDrop] = useState(false);
  const [learnAhead, setLearnAhead] = useState(20);
  const [fontSize, setFontSize] = useState(16);
  return <>
    {section === "forms" && <Demo title="CoreSelect"><CoreSelect ariaLabel="Kartenreihenfolge" value={value} onValueChange={setValue} options={[{ value: "reviews-first", label: "Fällige Karten zuerst" }, { value: "mixed", label: "Neue und fällige mischen" }, { value: "new-first", label: "Neue Karten zuerst" }]} /></Demo>}
    {section === "forms" && <Demo title="DeckSelect · Hierarchie und Suche"><DeckSelect ariaLabel="Zielstapel" value={deckId} onValueChange={setDeckId} decks={sampleDecks} /></Demo>}
    {section === "forms" && <Demo title="DeckSelect · Sonderoption vor den Stapeln"><DeckSelect ariaLabel="Suchbereich" value={scopeDeckId} specialOption={{ value: "", label: "Alle Stapel", icon: Layers }} onValueChange={setScopeDeckId} decks={sampleDecks} /></Demo>}
    {section === "forms" && <Demo title="DeckSelect · Icon-Auslöser"><DeckSelect triggerIcon={Plus} ariaLabel="Stapel anpinnen" value="" menuAlign="end" onValueChange={setDeckId} decks={sampleDecks} /></Demo>}
    {section === "forms" && <Demo title="DeckMultiSelect · eingeschlossene Unterstapel"><DeckMultiSelect value={scope} onValueChange={setScope} decks={sampleDecks} /></Demo>}
    {section === "forms" && <Demo title="DeckMultiSelect · Kontrollkästchen je Stapel für den Prüfungsplaner"><DeckMultiSelect decks={sampleDecks} selected={examDeckIds} triggerLabel={`${examDeckIds.size} Stapel`} onToggle={(id, on) => setExamDeckIds((current) => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; })} /></Demo>}
    {section === "forms" && <Demo title="CoreDatePicker"><CoreDatePicker today={today} value={date} min="2026-09-01" max="2027-12-31" ariaLabel="Lerndatum wählen" onValueChange={setDate} /></Demo>}
    {section === "forms" && <Demo title="Native Felder"><label className="catalog-field">Stapelname<input className="min-h-control rounded-control border border-core-border px-3 text-core-text" defaultValue="Biologie" /></label><label className="catalog-field">Neue Karten pro Tag<input type="number" defaultValue={20} min={0} className="min-h-control rounded-control border border-core-border px-3 text-core-text" /></label><label className="catalog-field">Ungültige Eingabe<input aria-invalid="true" aria-describedby="catalog-input-error" className="min-h-control rounded-control border border-core-danger px-3" defaultValue="" /><span id="catalog-input-error" className="text-core-danger">Bitte einen Namen eingeben.</span></label><label className="catalog-field">Mehrzeiliger Inhalt<textarea defaultValue="Zusätzlicher Kontext" className="rounded-control border border-core-border p-3" /></label><label className="catalog-field">Passwort<input type="password" defaultValue="beispiel" className="min-h-control rounded-control border border-core-border px-3" /></label><label className="catalog-field">Deaktiviertes Feld<input disabled defaultValue="Nicht verfügbar" className="min-h-control rounded-control border border-core-border px-3 disabled:opacity-50" /></label></Demo>}
    {section === "forms" && <Demo title="CoreNumberField · Einstellungszeile" wide><div className="core-settings-list w-full"><div className="core-settings-row"><label htmlFor="catalog-learn-ahead" className="core-settings-row-title">Lernkarten vorziehen</label><div className="core-settings-row-control"><CoreNumberField id="catalog-learn-ahead" value={learnAhead} min={0} max={720} unit="Min." className="w-32" onChange={setLearnAhead} /></div></div><div className="core-settings-row" data-layout="inline"><span className="core-settings-row-title">Profilzeitzone</span><div className="core-settings-row-control"><span className="core-settings-row-value">Europe/Berlin</span></div></div></div></Demo>}
    {section === "forms" && <Demo title="CoreNumberField · mit Minus und Plus"><CoreNumberField id="catalog-font-size" stepLabel="Schriftgröße" ariaLabel="Schriftgröße in Pixel" value={fontSize} min={10} max={32} onChange={setFontSize} /></Demo>}
    {section === "forms" && <><Demo title="FileDropField"><FileDropField accept="image/*" pasteImages ariaLabel="Bild einfügen oder ablegen" prompt="Bild hier ablegen oder mit Strg+V einfügen" detail="PNG, JPEG, GIF oder WebP" actionLabel={fileName ? "Bild ersetzen" : "Bild auswählen"} onFile={(file) => setFileName(file.name)}>{fileName && <p className="core-body">{fileName}</p>}</FileDropField></Demo><Demo title="FileReplaceArea · gewählte Datei, ersetzbar per Knopf oder Ablegen"><FileReplaceArea accept=".pdf" label="Andere Datei auswählen" onFile={() => undefined}>{(replaceButton) => <div className="core-pdf-head"><SourceFileName name="Zellatmung.pdf" />{replaceButton}</div>}</FileReplaceArea></Demo></>}
    {section === "forms" && <Demo title="AppFileDrop · Datei irgendwo auf die Seite ziehen"><ActionButton variant="secondary" aria-pressed={pageDrop} onClick={() => setPageDrop(!pageDrop)}>{pageDrop ? "Seitenablage ausschalten" : "Seitenablage einschalten"}</ActionButton>{pageDrop ? <AppFileDrop title="Zum Importieren ablegen" caption="Anki-Paket (.apkg, .colpkg)" onFile={(file) => setFileName(file.name)} /> : null}</Demo>}
  </>;
}

function FeedbackDemo({ section }: { section: string }) {
  const [dialog, setDialog] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [bar, setBar] = useState(false);
  const [variantBar, setVariantBar] = useState<"running" | "outcome" | null>(null);
  const toast = useToast();
  const progress = { total: 40, completedTodayCount: 16, newCount: 12, inProgressCount: 4, dueCount: 8 };
  return <>
    {section === "feedback" && <Demo title="StatusMessage · alle Töne">{(["info", "success", "warning", "error"] as const).map((tone) => <StatusMessage key={tone} tone={tone}>{({ info: "Die Synchronisierung steht noch aus.", success: "Karte wurde erfolgreich gespeichert.", warning: "Einige Medien fehlen.", error: "Der Import konnte nicht abgeschlossen werden." })[tone]}</StatusMessage>)}</Demo>}
    {section === "feedback" && <Demo title="Toast · Erfolg, Hinweis, Fehler, Rückgängig, Aktion und langer Name"><div className="catalog-row"><ActionButton variant="primary" onClick={() => toast("Karte gespeichert.")}>Erfolg</ActionButton><ActionButton variant="secondary" onClick={() => toast("Lerntimer abgelaufen.", { tone: "info" })}>Hinweis</ActionButton><ActionButton variant="secondary" onClick={() => toast("Rückgängig fehlgeschlagen.", { tone: "error" })}>Fehler</ActionButton><ActionButton variant="secondary" onClick={() => toast("Karte nach „Europa“ verschoben.", { undo: () => toast("Rückgängig gemacht.") })}>Mit Rückgängig</ActionButton><ActionButton variant="secondary" onClick={() => toast("Lernbremse erreicht: 4-mal vergessen.", { tone: "info", action: { label: "Bearbeiten", onAction: () => toast("Editor geöffnet.") } })}>Mit Aktion</ActionButton><ActionButton variant="secondary" onClick={() => toast("„A. pancreatica magna • Ursprung: A. splenica • Verlauf: Zieht dorsal des Pankreasschwanzes nach kaudal“ mit 2 Karten gelöscht.", { undo: () => toast("Rückgängig gemacht.") })}>Mit langem Namen</ActionButton></div></Demo>}
    {section === "dialogs" && <Demo title="ActionDialog"><ActionButton variant="destructive" onClick={() => setDialog(true)}>Löschdialog öffnen</ActionButton><ActionDialog open={dialog} title="Stapel löschen?" description="Diese Demo verändert ausschließlich ihren eigenen Zustand." confirmLabel="Löschen" cancelLabel="Abbrechen" discardLabel="Entwurf verwerfen" destructive onConfirm={() => { setDialog(false); toast("Beispiel bestätigt."); }} onCancel={() => setDialog(false)} onDiscard={() => setDialog(false)} /></Demo>}
    {section === "dialogs" && <Demo title="ShortcutsDialog"><ActionButton variant="secondary" onClick={() => setShortcuts(true)}>Tastenkürzel öffnen</ActionButton><ShortcutsDialog open={shortcuts} onClose={() => setShortcuts(false)} groups={[{ title: "Liste", shortcuts: [["/", "Suche fokussieren"], [`${MOD_KEY}+A`, "Alle Treffer auswählen"]] }, { title: "Karte oder Auswahl", shortcuts: [["M", "Markieren oder Markierung entfernen"], ["Entf", "Löschen"]] }]} /></Demo>}
    {section === "dialogs" && <Demo title="SettingsSaveBar"><ActionButton variant="secondary" onClick={() => setBar(true)}>Speicherleiste öffnen</ActionButton>{bar ? <SettingsSaveBar failed={false} mode="global" onSave={() => { setBar(false); toast("Beispiel gespeichert."); }} onDiscard={() => setBar(false)} /> : null}</Demo>}
    {section === "progress" && <Demo title="DailyReviewProgress"><DailyReviewProgress progress={progress} /></Demo>}
    {section === "progress" && <Demo title="DailyReviewProgress · Tooltip unter dem Balken"><DailyReviewProgress progress={progress} tooltipSide="bottom" testId="study-daily-progress-below" /></Demo>}
    {section === "progress" && <Demo title="VariantGenerationBar"><div className="flex flex-wrap gap-2"><ActionButton variant="secondary" onClick={() => setVariantBar("running")}>Variantenleiste anzeigen</ActionButton><ActionButton variant="secondary" onClick={() => setVariantBar("outcome")}>Mit Abschlussmeldung</ActionButton></div>{variantBar ? <VariantGenerationBar deck={deck} done={variantBar === "outcome" ? 12 : 8} created={variantBar === "outcome" ? 8 : 6} total={12} outcome={variantBar === "outcome" ? { title: "8 Varianten erstellt", detail: "3 bleiben beim Original, 1 fehlgeschlagen", retryCount: 1, refusedCount: 3 } : null} onStop={() => setVariantBar(null)} onClose={() => setVariantBar(null)} onRetry={() => setVariantBar("running")} onReviewRefused={() => setVariantBar(null)} /> : null}</Demo>}
    {section === "progress" && <Demo title="Prozessindikator"><div className="core-statistics-load-track" role="progressbar" aria-label="Statistik wird aktualisiert"><span className="core-statistics-load-segment" /></div></Demo>}
  </>;
}

function IslandDemoActions({ kind }: { kind: string }) {
  const toast = useToast();
  const [deckView, setDeckView] = useState("list");
  const [filterOpen, setFilterOpen] = useState(false);
  const settings = cardSettingsShellAction(() => toast("Lerneinstellungen geöffnet."));
  useShellActions(kind === "exam" ? [{ id: "exam-add", label: "Prüfung hinzufügen", icon: Plus, lead: true, onSelect: () => toast("Prüfungseditor geöffnet.") }]
    : kind === "learn" ? [...DECK_TREE_VIEW_OPTIONS.map((option) => ({ id: `deck-view-${option.value}`, label: option.label, icon: option.icon, group: "Stapelansicht", lead: true, pressed: deckView === option.value, onSelect: () => setDeckView(option.value) })), settings]
      : kind === "cards" ? [cardFilterShellAction("tag:Europa is:due", filterOpen, setFilterOpen, "catalog-island-filter"), settings] : []);
  return null;
}

function IslandPartsDemo() {
  const toast = useToast();
  const [filterOpen, setFilterOpen] = useState(false);
  const actions = [cardFilterShellAction("tag:Europa is:due", filterOpen, setFilterOpen, "catalog-island-parts-filter"), cardSettingsShellAction(() => toast("Lerneinstellungen geöffnet."))];
  return <div className="flex items-center"><IslandLead actions={actions} instant={false} /><div className="core-island core-floating-pill"><IslandOthers actions={actions} instant={false} /><IconButton variant="ghost" icon={Menu} label="Menü" className="core-island-button" onClick={() => toast("Menü geöffnet.")} /></div></div>;
}

function NavigationDemo({ section }: { section: string }) {
  const [view, setView] = useState("uebersicht");
  const [showShell, setShowShell] = useState(false);
  const [subpage, setSubpage] = useState<"creation" | "deck" | null>(null);
  const [navTimer, setNavTimer] = useState<PomodoroTimer | null>(null);
  const [simulation, setSimulation] = useState(false);
  const [syncDemo, setSyncDemo] = useState("saved");
  const [islandDemo, setIslandDemo] = useState("exam");
  // A layout effect runs before the navigation's own title effect, so it keeps the catalog's title for the close.
  React.useLayoutEffect(() => {
    if (!showShell) return;
    const title = document.title;
    return () => { document.title = title; };
  }, [showShell]);
  const syncDemoStatus: SyncStatus = syncDemo === "offline" ? { status: "offline", message: "Offline", pendingCount: 2, nextRetryAt: null }
    : syncDemo === "error" ? { status: "error", message: "Synchronisierung fehlgeschlagen." }
      : syncDemo === "conflict" ? { status: "conflict", message: "2 Änderungen brauchen deine Entscheidung.", conflictCount: 2 }
        : syncDemo === "manual" ? { status: "pending", message: "Ausstehend", pendingCount: 1 }
          : { status: "saved", message: "Synchronisiert", savedAt: "2026-10-02T12:00:00Z" };
  const syncDemoStore = React.useMemo(() => {
    const store = createWorkspaceStore();
    store.set({ syncStatus: syncDemoStatus });
    return store;
  }, [syncDemo]);
  const toast = useToast();
  return <>
    {section === "navigation" && <Demo title="Inselaktionen"><IslandPartsDemo /></Demo>}
    {section === "navigation" && <Demo title="AppNavigation" wide><div className="catalog-row"><CoreSelect ariaLabel="Sync-Zustand" value={syncDemo} onValueChange={setSyncDemo} options={[{ value: "saved", label: "Synchronisiert (kein Icon)" }, { value: "manual", label: "Manuell, ausstehend" }, { value: "offline", label: "Offline" }, { value: "error", label: "Fehler" }, { value: "conflict", label: "2 Konflikte" }]} /><CoreSelect ariaLabel="Inselaktionen" value={islandDemo} onValueChange={setIslandDemo} options={[{ value: "none", label: "Ohne Seitenaktion" }, { value: "exam", label: "Prüfungen" }, { value: "learn", label: "Lernen" }, { value: "cards", label: "Karten" }]} /><CoreSwitch label="Lerntimer" checked={navTimer !== null} onCheckedChange={(on) => setNavTimer(on ? createPomodoroTimerFromSeconds(25 * 60, Date.now() - 7 * 60_000) : null)} /><CoreSwitch label="Simulation" checked={simulation} onCheckedChange={setSimulation} /><ActionButton variant="secondary" onClick={() => setShowShell(true)}>App-Navigation öffnen</ActionButton></div>{showShell && <div className="catalog-shell-preview" onKeyDown={(event) => { if (event.key === "Escape") setShowShell(false); }}><WorkspaceStoreContext.Provider value={syncDemoStore}><AppNavigation activeView={view} navigationItems={navigationItems} simulationOffsetMinutes={simulation ? 3 * 1440 : 0} simulationDateLabel="5. Oktober 2026" pomodoroTimer={navTimer} onPomodoroPauseChange={(paused) => setNavTimer((current) => current && (paused ? pausePomodoroTimer(current) : resumePomodoroTimer(current)))} onNavigate={setView} onCreate={(method) => toast(`Erstellungsweg ${method} geöffnet.`)} settingsOpen={false} onOpenSettings={() => toast("Einstellungsdialog geöffnet.")} onOpenErratum={() => toast("Feedback geöffnet.")} onResetSimulation={() => setSimulation(false)} manualSync={syncDemo === "manual"} onSyncNow={() => toast("Beispiel synchronisiert.")} onOpenSyncSettings={(target) => toast(target === "sync-conflicts" ? "Konflikte in den Einstellungen geöffnet." : "Synchronisierung in den Einstellungen geöffnet.")} back={subpage === "creation" ? { title: "Karte selbst erstellen", label: "Erstellen", onSelect: () => setSubpage(null) } : subpage === "deck" ? { title: child.name, label: "Lernen", icon: <DeckAppearanceIcon deck={child} className="size-6" iconSize={14} />, onSelect: () => setSubpage(null) } : null} /></WorkspaceStoreContext.Provider><div className="catalog-shell-content"><IslandDemoActions kind={subpage ? "none" : islandDemo} /><h2 className="core-heading-2">Navigation: {subpage === "creation" ? "Karte selbst erstellen" : subpage === "deck" ? child.name : viewLabels.get(view) ?? "Lernen"}</h2><div className="catalog-row">{subpage ? null : <><ActionButton variant="secondary" onClick={() => setSubpage("creation")}>Unterseite öffnen</ActionButton><ActionButton variant="secondary" onClick={() => setSubpage("deck")}>Stapelinhalt öffnen</ActionButton></>}<ActionButton variant="primary" ref={focusOnMount} onClick={() => setShowShell(false)}>Vorschau schließen</ActionButton></div></div></div>}</Demo>}
    {section === "navigation" && <Demo title="CoreWordmark"><span className="core-heading-1"><CoreWordmark /></span></Demo>}
    {section === "headings" && <Demo title="LearningAreaHeader" wide><div className="grid gap-6">{(["overview", "cards"] as const).map((area) => <LearningAreaHeader key={area} area={area} onOpenCardSettings={() => toast("Lerneinstellungen gewählt.")} viewControl={area === "overview" ? <CoreIconSegmentedControl ariaLabel="Stapelansicht" options={DECK_TREE_VIEW_OPTIONS} value="list" onValueChange={(next) => toast(next === "tiles" ? "Kacheln gewählt." : "Liste gewählt.")} /> : undefined} />)}</div></Demo>}
  </>;
}

function DecksDemo({ section }: { section: string }) {
  const [decks, setDecks] = useState(substackDemoDecks);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [treeView, setTreeView] = useState<DeckTreeView>("list");
  const [treeSort, setTreeSort] = useState<DeckTreeSort>(DEFAULT_DECK_TREE_SORT);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [subdecksOpen, setSubdecksOpen] = useState(false);
  const toast = useToast();
  const rows = createDeckLibraryModel(decks, { now: `${today}T12:00:00Z`, timeZone: "Europe/Berlin" }).rows;
  const row = rows.find((entry) => entry.id === deck.id)!;
  function mode(id: string, coreMode: CoreMode) { setDecks((current) => current.map((entry) => entry.id === id ? { ...entry, deckSettings: { ...entry.deckSettings, coreMode } } : entry)); }
  function move(id: string, parentDeckId: string | null) { setDecks((current) => current.map((entry) => entry.id === id ? { ...entry, parentDeckId } : entry)); return null; }
  async function remove() { return true; }
  return <>
    {section === "stapel" && <Demo title="DeckSubstacksPanel" wide><DeckSubstacksPanel rows={rows} current={row} onOpenDeck={(id) => toast(`Stapel: ${rows.find((entry) => entry.id === id)?.path}`)} onStudy={(entry) => toast(`Lernstart: ${entry.name}`)} onOpenSettings={() => toast("Stapeleinstellungen geöffnet.")} onSetCoreMode={mode} onMoveDeck={move} onDeleteDeck={remove} /></Demo>}
    {section === "stapel" && <Demo title="DeckOptionsMenu"><DeckOptionsMenu row={row} decks={decks} onStudy={() => toast("Lernen gestartet.")} onPractice={() => toast("Alle Karten frei üben geöffnet.")} onSetCoreMode={mode} onMoveDeck={move} onDeleteDeck={remove} onOpenSettings={() => toast("Stapeleinstellungen geöffnet.")} /></Demo>}
    {section === "stapel" && <Demo title="DeckDeleteDialog"><ActionButton variant="destructive" onClick={() => setDeleteOpen(true)}>Löschdialog öffnen</ActionButton><DeckDeleteDialog open={deleteOpen} deckName={row.deck.name} descendantCount={row.descendantCount} totalCards={row.summary.totalCards} deleting={false} onCancel={() => setDeleteOpen(false)} onConfirm={() => { setDeleteOpen(false); toast("Beispiel bestätigt."); }} /></Demo>}
    {section === "stapel" && <Demo title="DeckTree · Liste mit sortierbarem Spaltenkopf und Kacheln mit Blatt" wide><div className="catalog-row"><CoreIconSegmentedControl ariaLabel="Stapelansicht" options={DECK_TREE_VIEW_OPTIONS} value={treeView} onValueChange={setTreeView} /></div><DeckTree rows={rows} mode="learn" view={treeView} sort={treeSort} onSortChange={setTreeSort} onActivate={(entry) => toast(`Inhalt: ${entry.name}`)} onStudy={(entry) => toast(`Lernstart: ${entry.name}`)} onPractice={(entry) => toast(`Frei üben: ${entry.name}`)} onOpenSettings={() => toast("Stapeleinstellungen geöffnet.")} onSetDeckCoreMode={mode} onMoveDeck={move} onDeleteDeck={remove} collapsedDeckIds={collapsed} onDeckExpansionChange={(id, expanded) => setCollapsed((current) => {
      const ids: readonly string[] = typeof id === "string" ? [id] : id;
      return expanded ? current.filter((value) => !ids.includes(value)) : [...new Set([...current, ...ids])];
    })} /></Demo>}
    {section === "stapel" && <Demo title="DeckTree · schmale Liste mit Kennzahlen als Unterzeile"><div className="max-w-sm"><DeckTree rows={rows} mode="learn" onActivate={(entry) => toast(`Inhalt: ${entry.name}`)} onStudy={(entry) => toast(`Lernstart: ${entry.name}`)} onOpenSettings={() => toast("Stapeleinstellungen geöffnet.")} onSetDeckCoreMode={mode} onMoveDeck={move} onDeleteDeck={remove} collapsedDeckIds={collapsed} onDeckExpansionChange={(id, expanded) => setCollapsed((current) => {
      const ids: readonly string[] = typeof id === "string" ? [id] : id;
      return expanded ? current.filter((value) => !ids.includes(value)) : [...new Set([...current, ...ids])];
    })} /></div></Demo>}
    {section === "stapel" && <Demo title="DeckStatus · offen, erledigt und leer"><div className="grid max-w-sm gap-4">
      <div className="grid gap-2"><DeckStatus large path={row.path} summary={{ ...row.summary, newCards: 12, inProgressCards: 3, dueCards: 38 }} /><DeckStatusBar summary={{ ...row.summary, newCards: 12, inProgressCards: 3, dueCards: 38 }} /></div>
      <DeckStatus path={row.path} summary={{ ...row.summary, newCards: 0, inProgressCards: 0, dueCards: 0 }} />
      <DeckStatus path={row.path} summary={{ ...row.summary, totalCards: 0, newCards: 0, inProgressCards: 0, dueCards: 0 }} />
    </div></Demo>}
    {section === "stapel" && <Demo title="DeckDone"><DeckDone /></Demo>}
    {section === "stapel" && <Demo title="DeckPlayButton"><DeckPlayButton path={row.path} onStudy={() => toast(`Lernstart: ${row.name}`)} /></Demo>}
    {section === "stapel" && <Demo title="SubdeckToggle"><SubdeckToggle count={row.childrenCount} path={row.path} open={subdecksOpen} onClick={() => setSubdecksOpen((open) => !open)} /></Demo>}
    {section === "stapel" && <Demo title="DeckSheetAnchor"><DeckSheetAnchor className="core-deck-tile" node={buildDeckSheetNodes(rows).find((node) => node.children.length > 0)!} renderRow={({ node, depth, toggle }) => <li className="core-deck-row" data-deck-depth={depth} style={{ "--core-deck-depth": depth } as React.CSSProperties}><DeckAppearanceIcon deck={node.deck} className="size-6" iconSize={18} /><div className="core-deck-row-main"><span className="core-deck-row-name">{node.name}</span>{toggle}</div></li>}>{(toggle) => <><div className="core-deck-tile-header"><span className="core-deck-tile-name">Stapel</span></div><div className="core-deck-tile-foot">{toggle}</div></>}</DeckSheetAnchor></Demo>}
    {section === "charts" && <Demo title="StudyHeatmap" wide><StudyHeatmap heatmap={heatmapDemo} formatDayLabel={(day) => `${day.key}: ${day.count} gelernt, ${day.forecastCount} voraussichtlich fällig`} /></Demo>}
    {section === "charts" && <Demo title="StudyHeatmap · Serie daneben (Statistik)" wide><StudyHeatmap streakAside heatmap={heatmapDemo} formatDayLabel={(day) => `${day.key}: ${day.count} gelernt, ${day.forecastCount} voraussichtlich fällig`} /></Demo>}
  </>;
}

export type CatalogCardKind = ManualContentKind | "basic-with-images";

export function cardFixture(kind: CatalogCardKind = "basic", index = 0) {
  const front = kind === "cloze" ? "Die Hauptstadt von Portugal ist {{c1::Lissabon}}." : kind === "multiple-choice" ? "Welche Städte liegen in Portugal?" : kind === "basic-with-images" ? `<p>Welche Hauptstadt siehst du?</p><img src="${imageReference}" alt="Beispielansicht von Lissabon">` : "Was ist die Hauptstadt von Portugal?";
  const content = createManualNoteContent({
    kind: kind === "basic-with-images" ? "basic" : kind,
    front,
    back: kind === "multiple-choice" ? "Lissabon und Porto" : "Lissabon",
    answerOptions: ["Lissabon", "Madrid", "Porto"],
    correctOptionIndices: kind === "multiple-choice" ? [0, 2] : [0],
  });
  const { note, cards } = createNote({ content, deckId: "catalog-card-types", media: kind === "basic-with-images" ? { [imageReference]: imageReference } : {} });
  return { note, card: cards[index] ?? cards[0], cards, mediaUrls: sampleMedia };
}

export function StudyDemo({ kind = "basic", index = 0 }: { kind?: CatalogCardKind; index?: number }) {
  const [revealed, setRevealed] = useState(false);
  const [round, setRound] = useState(0);
  const fixture = React.useMemo(() => cardFixture(kind, index), [kind, index]);
  return <div><NoteCardContent key={round} {...fixture} revealed={revealed} onReveal={() => setRevealed(true)} /><div className="catalog-row mt-6"><ActionButton variant="secondary" onClick={() => setRevealed((current) => !current)}>{revealed ? "Vorderseite zeigen" : "Antwort aufdecken"}</ActionButton><ActionButton variant="secondary" onClick={() => { setRevealed(false); setRound((current) => current + 1); }}>Zurücksetzen</ActionButton></div></div>;
}

function catalogTheme(): NotePresentationTheme {
  const style = getComputedStyle(document.documentElement);
  return {
    mode: document.documentElement.dataset.coreTheme === "dark" ? "dark" : "light",
    colors: Object.fromEntries(NOTE_THEME_COLORS.map((name) => [name, style.getPropertyValue(`--core-${name}`).trim()])) as NotePresentationTheme["colors"],
  };
}

function SurfaceDemo() {
  const fixture = React.useMemo(() => cardFixture("basic-with-images"), []);
  const [sides, setSides] = useState<Record<"question" | "answer", NotePresentationResult> | null>(null);
  React.useEffect(() => {
    let active = true;
    void Promise.all((["question", "answer"] as const).map((side) => renderCard({ note: fixture.note, card: fixture.card, side, surface: "management", theme: catalogTheme() })))
      .then(([question, answer]) => { if (active) setSides({ question, answer }); });
    return () => { active = false; };
  }, [fixture]);
  return <><div className="catalog-two"><CardPresentationSurface presentation={sides?.question ?? null} title="Vorderseite" mediaUrls={fixture.mediaUrls} /><CardPresentationSurface presentation={sides?.answer ?? null} title="Rückseite" mediaUrls={fixture.mediaUrls} /></div><CardPresentationSurface presentation={null} title="Noch keine Karte" loadingLabel="Karte wird geladen …" /></>;
}

function ContentDemo({ section }: { section: string }) {
  const [text, setText] = useState("<p>Markiere <strong>einen wichtigen Begriff</strong> und öffne die Werkzeuge.</p>");
  const [preview, setPreview] = useState(false);
  const [color, setColor] = useState("#3b7dd8");
  const [pickerColor, setPickerColor] = useState("#003049");
  const imageUrls = useRef<string[]>([]);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  React.useEffect(() => () => imageUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);
  async function prepareImage(file: File) {
    const hash = await crypto.subtle.digest("SHA-1", await file.arrayBuffer());
    const reference = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const previewUrl = URL.createObjectURL(file);
    imageUrls.current.push(previewUrl);
    setMediaUrls((current) => ({ ...current, [reference]: previewUrl }));
    return { reference, previewUrl, alt: file.name };
  }
  const fixture = cardFixture("basic-reversed");
  return <>
    {section === "inhalt" && <Demo title="CardPresentationSurface" wide><SurfaceDemo /></Demo>}
    {section === "dialogs" && <Demo title="CardPreviewDialog"><ActionButton variant="secondary" onClick={() => setPreview(true)}>Kartenvorschau öffnen</ActionButton><CardPreviewDialog note={fixture.note} cards={fixture.cards} mediaUrls={fixture.mediaUrls} open={preview} onOpenChange={setPreview} /></Demo>}
    {section === "editor" && <Demo title="RichTextEditor" wide><RichTextEditor value={text} onChange={setText} ariaLabel="Beispiel-Karteninhalt" isActive clozeActions={{ groupId: 1 }} imageActions={{ mediaUrls, prepare: prepareImage }} /></Demo>}
    {section === "editor" && <Demo title="RichTextEditor · Dokumentwerkzeuge" wide><RichTextEditor value={text} onChange={setText} ariaLabel="Beispiel-Dokument mit Dokumentwerkzeugen" isActive documentTools /></Demo>}
    {section === "editor" && <Demo title="RichTextEditor · schmale Dokumentwerkzeuge für Seitenpanels"><RichTextEditor value={text} onChange={setText} ariaLabel="Beispiel-Dokument mit schmalen Werkzeugen" isActive documentTools="essential" /></Demo>}
    {section === "editor" && <Demo title="RichTextEditor · Dokumentwerkzeuge mit Kartenwerkzeugen" wide><RichTextEditor value={text} onChange={setText} ariaLabel="Beispiel-Karte mit Dokumentwerkzeugen" isActive documentTools clozeActions={{ groupId: 1 }} imageActions={{ mediaUrls, prepare: prepareImage }} /></Demo>}
    {section === "colors" && <Demo title="ColorPicker, ColorSwatchButton und ColorSwatchRow · Picker, Picker mit Symbol für Flächen in dieser Farbe, Farbfeld und Farbreihe mit freier Farbe"><div className="catalog-row"><ColorPicker ariaLabel="Farbe wählen" value={pickerColor} onValueCommit={setPickerColor} /><ColorPicker icon={Palette} ariaLabel="Farbe über Symbol wählen" value={pickerColor} onValueCommit={setPickerColor} /><ColorSwatchButton color={pickerColor} aria-label="Farbfeld" aria-pressed /><ColorSwatchRow className="flex flex-wrap items-center gap-1" label="Stiftfarbe" colors={EDITOR_COLOR_PRESETS.slice(0, 5).map((preset) => ({ value: preset, label: preset.toUpperCase() }))} value={color} onChange={setColor} /></div></Demo>}
    {section === "media" && <Demo title="PdfDocumentViewer · Strg+F sucht im ganzen PDF" wide><PdfDemo /></Demo>}
    {section === "media" && <Demo title="SourceFileName · langer Name in der Mitte gekürzt"><div className="max-w-60"><SourceFileName name="Physiologie_Skript_Kapitel_4_Zellatmung_WS26.pdf" /></div></Demo>}
  </>;
}

function TagsAndFlagsDemo() {
  const [tags, setTags] = useState(["Biologie::Zelle", "#AK_Step1::Herz", "AK::Kreislauf", "eigen"]);
  const [flag, setFlag] = useState(3);
  const directory = [
    { tag: "Biologie::Zelle", noteCount: 18, importedCount: 0 },
    { tag: "Biologie::Zelle::Mitochondrium", noteCount: 4, importedCount: 0 },
    { tag: "#AK_Step1::Herz", noteCount: 120, importedCount: 120 },
    { tag: "Prüfung::Physiologie", noteCount: 9, importedCount: 0 },
  ];
  return <>
    <Demo title="TagInput"><TagInput tags={tags} importedTags={["#AK_Step1::Herz", "AK::Kreislauf"]} loadDirectory={async () => directory} onChange={setTags} /></Demo>
    <Demo title="FlagPicker mit und ohne Keine, FlagDot und FlagIcon"><FlagPicker value={flag} onValueChange={setFlag} names={["", "", "Wiederholen", "", "", "", ""]} /><FlagPicker withNone={false} value={flag} onValueChange={setFlag} names={["", "", "Wiederholen", "", "", "", ""]} /><div className="catalog-row">{[1, 2, 3, 4, 5, 6, 7].map((value) => <FlagDot key={value} flag={value} />)}</div><div className="catalog-row">{[1, 2, 3, 4, 5, 6, 7].map((value) => <FlagIcon key={value} flag={value} size={22} />)}</div></Demo>
  </>;
}

function EditorToolbarDemo() {
  const toast = useToast();
  const [tool, setTool] = useState<"text" | "pen" | "eraser">("text");
  const [penColor, setPenColor] = useState("#3b7dd8");
  const [width, setWidth] = useState("4");
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [text, setText] = useState("<p>Die Leiste trägt oben Modus und Aktionen, darunter die Werkzeuge des Modus oder Felds.</p>");
  return (
    <Demo title="EditorToolbar · Arbeitsleiste mit Modus, Aktionen und Werkzeugzeile" wide>
      <div className="grid gap-3" style={{ containerType: "inline-size" }}>
        <EditorToolbar
          aria-label="Beispielwerkzeuge"
          modes={<CoreIconSegmentedControl ariaLabel="Werkzeug" className="core-editor-toolbar-modes" value={tool} onValueChange={setTool} options={[{ value: "text", label: "Schreiben", icon: Type }, { value: "pen", label: "Stift", icon: PenLine }, { value: "eraser", label: "Radierer", icon: Eraser }]} />}
          actions={<CoreTooltip label="Vollbild"><IconButton variant="ghost" icon={Maximize2} label="Vollbild" onClick={() => toast("Vollbild geöffnet.")} /></CoreTooltip>}>
          <EditorToolbarContext end={tool === "eraser" ? <CoreTooltip label="Alle Zeichnungen entfernen"><IconButton variant="destructive-quiet" icon={Trash2} label="Alle Zeichnungen entfernen" onClick={() => toast("Zeichnungen entfernt.")} /></CoreTooltip> : null} endLabel="Zeichnungen">
            <div ref={setHost} className="core-editor-toolbar-text" hidden={tool !== "text"} />
            {tool === "pen" ? <>
              <ColorSwatchRow className="core-editor-tool-group" label="Stiftfarbe" colors={[{ value: "#181d25", label: "Schwarz" }, { value: "#3b7dd8", label: "Blau" }, { value: "#e5484d", label: "Rot" }]} value={penColor} onChange={setPenColor} />
              <div className="core-editor-tool-group"><CoreSegmentedControl ariaLabel="Strichstärke" value={width} onValueChange={setWidth} options={[{ value: "2", label: "Fein" }, { value: "4", label: "Mittel" }, { value: "8", label: "Dick" }]} /></div>
            </> : null}
          </EditorToolbarContext>
        </EditorToolbar>
        <RichTextEditor value={text} onChange={setText} ariaLabel="Beispieltext unter der Arbeitsleiste" documentTools toolbarHost={host} isActive={tool === "text"} minHeightClass="min-h-24" />
      </div>
    </Demo>
  );
}

function NoteBlocksDemo() {
  const [content, setContent] = useState(() => createBasicNote("catalog", "Was speichert ATP?", "Chemische Energie").note.content);
  const blocks = noteBlocks(content);
  return (
    <Demo title="NoteBlockControls" wide>
      <NoteBlockControls
        fieldRoles={blocks.fieldRoles}
        onAddField={(role) => setContent((current) => addNoteField(current, role).content)}
      />
    </Demo>
  );
}

function PdfDemo() {
  const [src, setSrc] = useState<string | null>(null);
  React.useEffect(() => {
    // Eight pages, so the search also reaches pages the viewer has not rendered yet.
    const lines = [["CoRe - Lernen mit Kontext", "Diesen Text kannst du markieren."], ["Herz und Kreislauf", "Der linke Ventrikel pumpt Blut in die Aorta."], ["Atmung", "Die Lunge tauscht Gase aus."], ["Niere", "Die Niere filtert das Blut."], ["Leber", "Die Leber speichert Glykogen."], ["Nervensystem", "Neurone leiten Signale weiter."], ["Muskeln", "Muskeln ziehen sich zusammen."], ["Wiederholung", "Der Ventrikel und die Aorta kommen wieder vor."]];
    const pageIds = lines.map((_line, index) => 4 + index * 2);
    const bodies = ["<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${lines.length} >>`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
    lines.forEach(([title, text], index) => {
      const stream = `BT /F1 20 Tf 32 180 Td (${title}) Tj 0 -36 Td /F1 12 Tf (${text}) Tj ET`;
      bodies.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 240] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[index] + 1} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    });
    let pdf = "%PDF-1.4\n";
    const offsets = [0];
    bodies.forEach((body, index) => { offsets.push(pdf.length); pdf += `${index + 1} 0 obj\n${body}\nendobj\n`; });
    const xref = pdf.length;
    pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    const url = URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, []);
  return <>{src && <PdfDocumentViewer src={src} document={{ id: "catalog-pdf", fileName: "lernhinweis.pdf", mimeType: "application/pdf", text: "CoRe – Lernen mit Kontext", textExtractionStatus: "success", metadata: {} }} onSelection={() => undefined} />}</>;
}

function LearningDemo({ section }: { section: string }) {
  const [timer, setTimer] = useState<PomodoroTimer | null>(null);
  const [settings, setSettings] = useState(false);
  const [marked, setMarked] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const [flag, setFlag] = useState(0);
  const [order, setOrder] = useState<NewReviewOrder>("reviews-first");
  const [draft, setDraft] = useState(() => createDeckLearningSettingsDraft(deck.deckSettings));
  const [profiles, setProfiles] = useState<React.ComponentProps<typeof LearningSettingsPanel>["profiles"]>([]);
  const start = (minutes: number) => setTimer(createPomodoroTimerFromSeconds(Math.round(minutes * 60)));
  const [autoplaySounds, setAutoplaySounds] = useState(false);
  const [pillTimer, setPillTimer] = useState(() => createPomodoroTimerFromSeconds(25 * 60, Date.now() - 7 * 60_000));
  return <>
    {section === "forms" && <Demo title="PomodoroTimerControl"><PomodoroTimerControl timer={timer} variant="settings" onStart={start} /></Demo>}
    {section === "progress" && <Demo title="PomodoroPill · Lerntimer in Navigation und Lernsitzung"><PomodoroPill timer={pillTimer} onPauseChange={(paused) => setPillTimer((current) => paused ? pausePomodoroTimer(current) : resumePomodoroTimer(current))} /></Demo>}
    {section === "progress" && <Demo title="StudyTimerTile · Lerntimer auf Heute"><div className="h-[29rem] max-w-md"><StudyTimerTile timer={timer} onStart={start} onPause={() => setTimer(pausePomodoroTimer)} onResume={() => setTimer(resumePomodoroTimer)} onReset={() => setTimer(null)} /></div></Demo>}
    {section === "dialogs" && <Demo title="StudySettingsOverlay"><ActionButton variant="secondary" onClick={() => setSettings(true)}>Lerneinstellungen öffnen</ActionButton><StudySettingsOverlay open={settings} canEditCard marked={marked} suspended={suspended} reviewOrder={order} pomodoroTimer={timer} onOpenChange={setSettings} onEditCard={() => setSettings(false)} onEditDeck={() => setSettings(false)} onMarkedChange={setMarked} onSuspendedChange={setSuspended} flag={flag} flagNames={[]} onFlagChange={setFlag} onReviewOrderChange={setOrder} autoplaySounds={autoplaySounds} onAutoplaySoundsChange={setAutoplaySounds} onStartPomodoro={(minutes) => { start(minutes); setSettings(false); }} /></Demo>}
    {section === "forms" && <Demo title="LearningSettingsPanel · Tagesrunde und Scheduler" wide><LearningSettingsPanel section="daily" draft={draft} profiles={profiles} defaultProfileName="Standard" onProfilesChange={setProfiles} onDraftChange={setDraft} onApplyProfile={(next) => { setDraft(next); return true; }} /><LearningSettingsPanel section="scheduler" draft={draft} profiles={profiles} defaultProfileName="Standard" onProfilesChange={setProfiles} onDraftChange={setDraft} onApplyProfile={(next) => { setDraft(next); return true; }} /></Demo>}
    {section === "buttons" && <Demo title="Reviewratings"><div className="grid grid-cols-2 gap-2">{ratingButtons.map((rating, index) => <button type="button" key={rating.key} className={`core-rating-button ${rating.className}`}><span className="core-rating-dot" aria-hidden="true" /><span className="core-rating-text"><span className="core-control-label">{rating.label}</span><span className="core-caption font-medium tabular-nums">{["1 min", "5 min", "1 Tag", "4 Tage"][index]}</span></span></button>)}</div></Demo>}
  </>;
}

const requestSourceCardsDemo = (async (request: AiSourceCardsRequest, signal: AbortSignal): Promise<GeneratedSourceCards | GeneratedSourceItems | GeneratedSourceSelection> => {
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, 1_500);
    const abort = () => { window.clearTimeout(timer); reject(new Error("Erstellung abgebrochen.")); };
    if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  });
  const firstSentence = (text: string) => text.replace(/^#+\s.*$/gm, "").split(/(?<=[.!?])\s+/).map((part) => part.replace(/\s+/g, " ").trim()).find((part) => part.split(" ").length > 3) ?? text.slice(0, 160).trim();
  if (request.stage === "select") return { selected: request.items.slice(0, request.count).map((item) => item.id) };
  if (request.stage === "analyze") return { items: request.units.slice(0, request.count).map((unit, index) => ({ text: firstSentence(unit.text), weight: index === 0 ? 3 : 2, sources: [unit.id] })), warnings: [] };
  const unit = request.units[0];
  const sentence = request.items[0] ?? firstSentence(unit.text);
  const term = sentence.split(" ").map((word) => word.replace(/[^\p{L}\p{N}-]/gu, "")).reduce((longest, word) => word.length > longest.length ? word : longest, "");
  const sources = [unit.id];
  const cards: GeneratedSourceCard[] = [
    { form: "basic", front: `Was hält ${unit.label} fest?`, back: sentence, options: [], explanation: "", sources },
    { form: "cloze", front: sentence.replace(term, `{{c1::${term}}}`), back: "", options: [], explanation: `Aus ${unit.label}.`, sources },
    { form: "single-choice", front: `Welcher Begriff steht in ${unit.label}?`, back: "", options: [{ text: term, correct: true }, { text: "Photosynthese", correct: false }, { text: "Osmose", correct: false }], explanation: "", sources },
    { form: "multiple-choice", front: `Was trifft auf ${unit.label} zu?`, back: "", options: [{ text: `Enthält „${term}“`, correct: true }, { text: "Ist ein Abschnitt der Quelle", correct: true }, { text: "Stammt aus einer anderen Quelle", correct: false }], explanation: "", sources },
  ];
  return { cards: cards.filter((card) => request.settings.cardForms.includes(card.form)).slice(0, request.count), warnings: ["Vorschau ohne KI: Die Vorschläge sind Beispiele aus dem ersten Satz jedes Abschnitts."], discarded: 0 };
}) as AiSourceCardsRequester;

async function generateSummaryDemo(input: SummaryGenerationInput, signal: AbortSignal, mode = "success"): Promise<SummaryGenerationResult> {
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, mode === "slow" ? 15_000 : 300);
    const abort = () => { window.clearTimeout(timer); reject(new Error("Erstellung abgebrochen.")); };
    if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  });
  if (mode === "error") throw new Error("Der KI-Dienst ist momentan nicht erreichbar. Deine Auswahl bleibt erhalten.");
  if (mode === "module-error") {
    const events = new EventTarget(), error = new TypeError("Failed to fetch dynamically imported module");
    registerAppModuleLoadErrors(events);
    events.dispatchEvent(Object.assign(new Event("vite:preloadError"), { payload: error }));
    throw error;
  }
  const material = prepareSummaryMaterial([deck], sampleNotes, input.deckId, input.title, input.settings, input.source);
  const result: AiLearningSummarySuccess = {
    summary: { sections: material.request.units.slice(0, 3).map((unit, index) => ({
      heading: material.references[index].label.split(" · ").at(-1)!.slice(0, 160), paragraphs: input.settings.format === "bullets" ? [] : [unit.text],
      points: input.settings.format === "bullets" ? [{ keyword: "Kernaussage", text: unit.text }] : [], references: [unit.id], subsections: [],
    })), warnings: ["Diese Katalogfassung ist eine simulierte KI-Antwort und dient ausschließlich der UI-Prüfung."], relations: [] },
    model: "catalog/demo", privacyMode: "zdr", promptVersion: AI_LEARNING_SUMMARY_PROMPT_VERSION, usage: null,
  };
  return { html: generatedSummaryHtml(result, material), generation: { model: result.model, privacyMode: result.privacyMode, promptVersion: result.promptVersion, generatedAt: new Date().toISOString(), materialUnits: material.request.units.length } };
}

function SummaryContentDemo() {
  const [simulation, setSimulation] = useState("success");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function show() {
    setBusy(true); setError("");
    try {
      const account = { userId: "catalog-summaries", cloud: null };
      if (!(await loadLearningSummaries(account, [deck.id, child.id])).summaries.length) {
        for (const [deckId, title, text] of [
          [deck.id, "Europa im Überblick", "<h2>Portugal</h2><p>Lissabon ist die Hauptstadt von Portugal.</p><h2>Spanien</h2><p>Madrid ist die Hauptstadt von Spanien.</p><p>Diese Zusammenfassung ist ein lokales Beispiel für die Listenvorschau.</p>"],
          [deck.id, "Vor der nächsten Wiederholung", "<p>Rufe die Hauptstadt zu jedem Land zunächst selbst ab. Vergleiche deine Antwort anschließend mit der Karte.</p>"],
          [child.id, "Westeuropa", "<p>Paris ist die Hauptstadt von Frankreich.</p>"],
        ]) {
          await saveLearningSummary(account, { ...createLearningSummary(deckId, title, createSummarySettings()), html: text });
        }
      }
      setOpen(true);
    } catch { setError("Die lokale Zusammenfassungs-Demo konnte nicht geladen werden."); }
    finally { setBusy(false); }
  }
  return <Demo title="Zusammenfassungen" wide><ActionButton variant="secondary" loading={busy} onClick={() => void show()}>Zusammenfassungen öffnen</ActionButton>{error && <StatusMessage tone="error">{error}</StatusMessage>}{open && <div className="mt-6"><label className="core-field-group mb-4"><span className="core-field-label">KI-Demoantwort</span><CoreSelect ariaLabel="KI-Demoantwort" value={simulation} options={[{ value: "success", label: "Erfolgreich" }, { value: "error", label: "Fehler" }, { value: "module-error", label: "Ladefehler nach Update" }, { value: "slow", label: "Langsam mit Abbruch" }]} onValueChange={setSimulation}/></label><DeckSummariesPanel deck={deck} treeDecks={[deck, child]} userId="catalog-summaries" onGenerateSummary={(input, signal) => generateSummaryDemo(input, signal, simulation)} onDraftStateChange={() => undefined}/></div>}</Demo>;
}

function MindMapContentDemo() {
  const [open, setOpen] = useState(false), [error, setError] = useState(""), [withoutSummary, setWithoutSummary] = useState(false);
  async function show(empty = false) {
    try {
      const account = { userId: "catalog-mindmaps", cloud: null };
      if (!empty && !(await loadLearningSummaries(account, [deck.id])).summaries.length) {
        await saveLearningSummary(account, { ...createLearningSummary(deck.id, "Europa und ihre Hauptstädte", createSummarySettings()), html: "<h2>Portugal</h2><p>Portugal liegt auf der Iberischen Halbinsel im Südwesten Europas und grenzt an Spanien sowie den Atlantik.</p><p>Lissabon ist die Hauptstadt von Portugal.</p><h2>Spanien</h2><p>Madrid ist die Hauptstadt von Spanien.</p><h3>Merksatz</h3><p>Vergleiche Länder und Hauptstädte miteinander.</p>" });
      }
      setWithoutSummary(empty); setOpen(true);
    } catch { setError("Die lokale Mindmap-Demo konnte nicht geladen werden."); }
  }
  return <Demo title="Mindmaps" wide><div className="flex flex-wrap gap-2"><ActionButton variant="secondary" onClick={() => void show()}>Mindmaps öffnen</ActionButton><ActionButton variant="secondary" onClick={() => void show(true)}>Ohne Zusammenfassung öffnen</ActionButton></div>{error && <StatusMessage tone="error">{error}</StatusMessage>}{open && <div className="mt-6"><DeckMindMapsPanel key={String(withoutSummary)} deck={deck} userId={withoutSummary ? "catalog-mindmaps-empty" : "catalog-mindmaps"} onGenerateSummary={generateSummaryDemo} onDraftStateChange={() => undefined}/></div>}</Demo>;
}

function ExamTopicOrderDemo() {
  const [topics, setTopics] = useState(() => Array.from({ length: 20 }, (_, i) => ({ id: `catalog-topic-${i + 1}`, name: `${String(i + 1).padStart(2, "0")} · Vorlesung${i === 1 ? " mit einem sehr langen Namen: Herz, Kreislauf und Medikamente" : ""}` })));
  return <Demo title="Prüfungen · Themenreihenfolge" wide><ExamTopicOrder topics={topics} onChange={(ids) => setTopics((current) => ids.map((id) => current.find((topic) => topic.id === id)!))} /></Demo>;
}

const DEMO_IMPORT_ACTIONS = {
  commitImport: async (graph: { cardCount: number }) => ({
    decks: [deck], rootDeck: deck, rootDeckIds: [deck.id], createdCount: graph.cardCount, keptLocalEdits: 0, olderInPackage: 0, missingInPackage: 0,
    cloudTask: { status: "cloud-ready" as const, ready: Promise.resolve(), retry: async () => ({ status: "cloud-ready" as const, message: "" }), subscribe: () => () => undefined },
  }),
  getInterruptedImport: async () => ({ fileName: "Anatomie.apkg", fileSize: 48_000_000, deckIds: [deck.id], cardCount: 2_480, committedCards: 1_000 }),
};

const DEMO_TEXT_IMPORT = {
  listDeckContents: async (deckId: string) => sampleGraphs.filter(({ cards }) => cards.some((card) => card.deckId === deckId)).map(({ note }) => note),
  onImportTextNotes: async ({ deckId, creates, updates }: { deckId: string | null; creates: NoteContent[]; updates: Array<{ content: NoteContent }> }) => ({
    deck: sampleDecks.find((candidate) => candidate.id === deckId) ?? deck,
    cardCount: [...creates, ...updates.map((update) => update.content)].reduce((total, content) => total + createNote({ content, deckId: deck.id }).cards.length, 0),
  }),
};

const PRODUCT_VIEWS = ["auth", "conflict", "statistics", "simulator", "help", "dashboard", "dashboard-empty", "learn", "exams", "exams-empty", "creation", "ai-source", "manual", "import", "import-report", "import-done", "decks", "deck-content", "quiz", "settings", "deck-settings", "study", "study-variant", "study-variant-image"];

/**
 * Browser-test harness outside the catalog: `?preview=cards` shows every renderer case; any other value lists the real
 * screens with local sample data and opens the named one.
 */
export function CatalogPreview({ kind }: { kind: string }) {
  if (kind === "cards") return <div id="note-content" className="catalog-preview catalog-demo-grid">{noteDemoGraphs.map((item) => <NoteDemo key={item.id} item={item} />)}</div>;
  return <div id="screens" className="catalog-preview catalog-demo-grid">{PRODUCT_VIEWS.map((id) => <ProductViewsDemo key={id} kind={id} />)}<ExamTopicOrderDemo /><SummaryContentDemo /><MindMapContentDemo /></div>;
}

/** `?preview=quiz&state=<state>` opens the quiz tab in that state, so each one can be captured without clicks. */
const CATALOG_QUIZ_ACCOUNT = "catalog-quiz";

function quizCatalogState(): QuizCatalogState {
  const state = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("state");
  return QUIZ_CATALOG_STATES.find((item) => item === state) ?? "liste";
}

/**
 * States that live inside a component reach it like a learner would: by one click. A state opened from the address
 * shows no keyboard focus frame, as after a click with the mouse.
 */
function useCatalogQuizState(active: boolean, clickSelector: string | null, onClicked?: () => void) {
  React.useEffect(() => {
    if (!active) return;
    const blur = () => window.setTimeout(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); }, 150);
    let settled = blur();
    const timer = clickSelector ? window.setInterval(() => {
      const target = document.querySelector<HTMLButtonElement>(clickSelector);
      if (!target || target.disabled) return;
      window.clearInterval(timer);
      target.click();
      onClicked?.();
      settled = blur();
    }, 100) : undefined;
    return () => { window.clearInterval(timer); window.clearTimeout(settled); };
  }, [active, clickSelector]);
}

function ProductViewsDemo({ kind }: { kind: string }) {
  const [dashboardTimer, setDashboardTimer] = useState<PomodoroTimer | null>(null);
  const [studyTimer, setStudyTimer] = useState(() => createPomodoroTimerFromSeconds(25 * 60, Date.now() - 7 * 60_000));
  const [focusedDemoDeckId, setFocusedDemoDeckId] = useState<string | null>(null);
  const [demoStudyDeck, setDemoStudyDeck] = useState(deck);
  const [demoPracticeDeck, setDemoPracticeDeck] = useState<typeof deck | null>(null);
  const [importSession, setImportSession] = useState<ApkgImportSession | null>(null);
  const loadDemoPracticeIds = React.useCallback(async () => {
    const treeIds = collectDeckTreeIds(sampleDecks, demoPracticeDeck?.id ?? "");
    return sampleDecks.filter((candidate) => treeIds.has(candidate.id)).flatMap((candidate) => candidate.cards.map((card) => card.id));
  }, [demoPracticeDeck]);
  const [demoContentTab, setDemoContentTab] = useState<DeckContentTab>("children");
  const [collapsedDemoDeckIds, setCollapsedDemoDeckIds] = useState<string[]>([]);
  const [view, setView] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("preview") === kind ? kind : "");
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("konto");
  const [settingsGuard, setSettingsGuard] = useState<SettingsDraftGuard | null>(null);
  const [deckSettingsSection, setDeckSettingsSection] = useState<DeckSettingsSection>("stapel");
  const [settingsDeckId, setSettingsDeckId] = useState(deck.id);
  const settingsDeck = sampleDecks.find((candidate) => candidate.id === settingsDeckId) ?? deck;
  const [settingsProfiles, setSettingsProfiles] = useState<React.ComponentProps<typeof LearningSettingsPanel>["profiles"]>([]);
  const settingsFooter = settingsGuard ? <SettingsSaveBar mode={settingsSectionGroup(settingsSection) === "learning" ? "learning-global" : "global"} onSave={(scope) => { void settingsGuard.save(scope); }} onDiscard={() => { settingsGuard.discard(); setSettingsGuard(null); }} /> : null;
  const catalogMediaStore = useCatalogMediaStore(view === "study-variant-image");
  const [offset, setOffset] = useState(0);
  const [message, setMessage] = useState("");
  const [selection, setSelection] = useState<StatisticsSelection>({ period: "30d", deckIds: "all", now: kind.startsWith("exams") ? "2026-10-14T12:00:00Z" : "2026-10-02T12:00:00Z", timeZone: "Europe/Berlin" });
  const conflict = { id: "notes:catalog-conflict", status: "open" as "open" | "ignored", entityTable: "notes", entityLabel: "Inhalt", title: "Hauptstadt von Portugal", noteId: "catalog-conflict", cardId: null, remoteRevision: 2, createdAt: selection.now, fields: [{ key: "front", label: "Frage", localText: "Hauptstadt von Portugal?", remoteText: "Wie heißt Portugals Hauptstadt?" }, { key: "back", label: "Antwort", localText: "Lissabon", remoteText: "Lissabon (Lisboa)" }] };
  const conflicts = React.useRef([conflict, ...Array.from({ length: 24 }, (_, index) => ({ ...conflict, id: `card_variants:catalog-${index}`, entityTable: "card_variants", entityLabel: "Variante", title: `Variante ${index + 1}`, fields: conflict.fields.slice(0, 1) }))]);
  const [catalogStore] = useState(() => {
    const store = createWorkspaceStore();
    store.set({ syncStatus: { status: "saved", message: "Synchronisiert", savedAt: selection.now }, storageStatus: { supported: true, persisted: false, usage: 1_258_291, quota: 5_153_960_755 } });
    // Answers in the preview session are timed, so `Über uns` can copy them like in the app.
    bindFieldTimingsAccount("ui-catalog");
    return store;
  });
  const listConflicts = React.useCallback(async () => conflicts.current, []);
  const resolveConflicts = React.useCallback(async (ids: string[], decision: { action: string }) => {
    conflicts.current = conflicts.current.flatMap((item) => {
      if (!ids.includes(item.id)) return [item];
      return decision.action === "ignore" || decision.action === "reopen" ? [{ ...item, status: decision.action === "ignore" ? "ignored" : "open" }] : [];
    });
    return { conflicts: conflicts.current };
  }, []);
  const statisticsDecks = React.useMemo(() => {
    const createDeck = (id: string, name: string, seed: number, parent: Deck | null, reviewDays: number) => {
      const cards = Array.from({ length: seed ? 8 : 0 }, (_, index) => ({ ...createBasicNote(id, `Frage ${index + 1}`, "Antwort").cards[0], study: cardStudyFromReviewState(createReviewState({ state: "review", dueAt: `2026-10-${String(3 + seed + index).padStart(2, "0")}T12:00:00Z`, intervalDays: 3 + index * (4 + seed), stability: 5 + index * 10, difficulty: 2 + index, reps: 6, maturityBand: getMaturityBand({ state: "review", stability: 5 + index * 10, difficulty: 2 + index }) })) }));
      const reviewEvents = Array.from({ length: reviewDays }, (_, day) => Array.from({ length: (day * 7 + seed) % 11 < 3 && day > 11 ? 0 : 1 + ((day * 5 + seed) % 9) }, (_, index): ReviewEvent => {
        const answeredAt = `${shiftDayKey("2026-10-02", -day)}T${String(8 + index).padStart(2, "0")}:00:00Z`;
        return { id: `${id}-review-${day}-${index}`, userId: "catalog", deckId: id, cardId: cards[(day + index) % cards.length].id, variantId: null, rating: (["good", "hard", "good", "easy", "good", "again", "good"] as const)[(day + index * seed) % 7], answeredAt, responseTimeMs: 1800 + index * 700, schedulerBefore: { card: { state: "review", intervalDays: 3 + ((day * 3 + index) % 40) } }, schedulerAfter: {}, flags: {}, createdAt: answeredAt };
      })).flat();
      return createCoreDeck({ id, name, source: "manual", parentDeckId: parent?.id, hierarchyPath: [...parent?.hierarchyPath ?? [], name], cards, reviewEvents });
    };
    const geography = createDeck("catalog-statistics", "Welt-Hauptstädte", 1, null, 60);
    const medicine = createDeck("catalog-statistics-medicine", "Medizin", 0, null, 0);
    const anatomy = createDeck("catalog-statistics-anatomy", "Anatomie", 3, medicine, 240);
    return [geography, createDeck("catalog-statistics-europe", childName, 2, geography, 25), medicine, anatomy, createDeck("catalog-statistics-hand", "Hand und Unterarm", 5, anatomy, 12), createDeck("catalog-statistics-pharma", "Pharmakologie", 4, medicine, 90), createDeck("catalog-statistics-new", "Physik", 0, null, 0)];
  }, []);
  const toast = useToast();
  const workspace = React.useMemo(() => ({ ...createCoreRepository().getState(), decks: sampleDecks }), []);
  const navigate = React.useCallback<React.ComponentProps<typeof DashboardScreen>["onNavigate"]>((id, fields) => createViewRoute(id ?? "uebersicht", fields), []);
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [catalogCardDecks, setCatalogCardDecks] = useState(substackDemoDecks);
  const [cardEditorTab, setCardEditorTab] = useState<CardEditorTab>("general");
  const [savedSearches, setSavedSearches] = useState<SavedCardSearch[]>([{ id: "demo-search", name: "Heute nicht gewusst", query: "rated:1:1" }]);
  const [quizState] = useState(quizCatalogState);
  const [contentTab, setContentTab] = useState<DeckContentTab>(kind !== "quiz" ? "children" : quizState === "menue-zusammenfassung" ? "summary" : "quiz");
  const [summaryMenuOpen, setSummaryMenuOpen] = useState(false);
  useCatalogQuizState(kind === "quiz" && typeof window !== "undefined" && new URLSearchParams(window.location.search).has("state"),
    quizState === "menue-zusammenfassung" ? ".core-summary-panel .core-creation-menu-action" : quizState === "lauf-hilfe" ? '[data-testid="study-ai-help"] form button' : null,
    () => { if (quizState === "menue-zusammenfassung") setSummaryMenuOpen(true); });
  const [helpTopic, setHelpTopic] = useState<HelpTopic | null>(null);
  // Pages read the sample cards through the ref, so a flag, mark or suspension survives a reload.
  const catalogCardDecksRef = React.useRef(catalogCardDecks);
  catalogCardDecksRef.current = catalogCardDecks;
  const requestCardPage = React.useCallback((request: DecksCardPageRequest) => {
    const search = parseCardSearchQuery(request.query);
    const decks = catalogCardDecksRef.current;
    const deckCards = request.deckIds
      ? decks.filter((candidate) => request.deckIds!.includes(candidate.id)).flatMap((candidate) => candidate.cards)
      : decks.find((candidate) => candidate.id === request.deckId)?.cards ?? [];
    const selectedCard = deckCards.find((card) => card.id === request.selectedCardId);
    const note = selectedCard ? sampleNotesById.get(selectedCard.noteId) : undefined;
    const entryOf = (card: Deck["cards"][number]) => catalogEntryFromCard(card, sampleNotesById.get(card.noteId) ?? null);
    const duplicates = searchesDuplicates(search) ? duplicateContents(decks.flatMap((candidate) => candidate.cards).map(entryOf)) : undefined;
    const matching = deckCards.map(entryOf).filter((entry) => !request.deckIds || matchesCardSearch(entry, search, duplicates));
    const items = duplicates ? groupDuplicates(matching, duplicates) : matching;
    catalogStore.set((current) => ({ cardPages: { ...current.cardPages, [request.deckId]: { deckId: request.deckId, deckIds: request.deckIds, pages: { 0: items }, pageSize: 50, totalCount: items.length, query: request.query, sort: request.sort, selected: selectedCard && note ? { note, cards: deckCards.filter((card) => card.noteId === note.id), cardId: selectedCard.id } : null, requestedCardId: request.selectedCardId } } }));
  }, [catalogStore]);
  const setCatalogCardStudyState = React.useCallback(async (_deckId: string, cardId: string, patch: CardStudyStatePatch) => {
    const patched = patchCatalogCard(catalogCardDecksRef.current, cardId, patch);
    if (!patched) return null;
    const graph = { note: patched.note, cards: patched.deck.cards.filter((card) => card.noteId === patched.note.id) };
    const entries = new Map(graph.cards.map((card) => [card.id, catalogEntryFromCard(card, graph.note)]));
    setCatalogCardDecks((current) => current.map((candidate) => candidate.id === patched.deck.id ? patched.deck : candidate));
    catalogStore.set((current) => ({ cardPages: Object.fromEntries(Object.entries(current.cardPages).map(([key, list]) => [key, list && {
      ...list,
      pages: Object.fromEntries(Object.entries(list.pages).map(([page, items]) => [page, items.map((item) => ({ ...item, ...entries.get(item.id) }))])),
      selected: list.selected?.note.id === graph.note.id ? { ...graph, cardId: list.selected.cardId } : list.selected,
    }])) }));
    return graph;
  }, [catalogStore]);
  const noop = React.useCallback(() => undefined, []);
  const quizServices = React.useMemo<QuizPanelServices>(() => ({
    account: { userId: CATALOG_QUIZ_ACCOUNT, cloud: null },
    start: quizCatalogStart(quizState),
    onGenerateQuiz: (input, signal) => generateQuizDemo(input, signal, quizState === "erstellung"),
    onAskHelp: askQuizHelpDemo,
    onSaveCard: async () => ({ deck: sampleDecks[0], cardIds: [crypto.randomUUID()] }),
  }), [quizState]);
  // Every opening starts from the sample quizzes again, without the ones made in an earlier visit.
  const [quizzesSeeded, setQuizzesSeeded] = useState(false);
  React.useEffect(() => {
    if (view !== "quiz") { setQuizzesSeeded(false); return; }
    let current = true;
    void new Promise<void>((resolve) => { const request = indexedDB.deleteDatabase(`core.learningQuizzes.v1.${CATALOG_QUIZ_ACCOUNT}`); request.onsuccess = request.onerror = request.onblocked = () => resolve(); })
      .then(async () => { for (const quiz of quizState === "leer" ? [] : catalogQuizzes) await saveDeckQuiz({ userId: CATALOG_QUIZ_ACCOUNT, cloud: null }, quiz); })
      .then(() => { if (current) setQuizzesSeeded(true); });
    return () => { current = false; };
  }, [view, quizState]);
  const askCatalogCardHelp = React.useCallback((_request: unknown, signal: AbortSignal) => new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => resolve("Die Karte fragt nach dem Kern des Begriffs.\n\n- Merke dir die Antwort als Ursache, nicht als Definition.\n- Verknüpfe sie mit einem Beispiel aus deinem Alltag."), 800);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("abgebrochen")); });
  }), []);
  const completedDemoExamCards = React.useRef(new Set<string>());
  const examDemoDecks = React.useMemo(() => [deck, child, ...["Herz und Kreislauf", "Atmung", "Niere und Elektrolyte"].map((name, index) => {
    const id = `catalog-exam-topic-${index}`;
    return createCoreDeck({ id, name, parentDeckId: deck.id, deckSettings: { coreMode: index === 1 ? "off" : "on" }, cards: createBasicNote(id, `${name}: Was ist wichtig?`, "Lokale Beispielantwort.", { createdAt: selection.now }).cards });
  })], [selection.now]);
  const [demoPlanning, setDemoPlanning] = React.useState<ExamPlanningSettings | null>(null);
  const [demoPins, setDemoPins] = React.useState<string[]>([]);
  const examWorkspace = React.useMemo(() => {
    const today = selection.now.slice(0, 10);
    const exam = { ...createExamPlan(today, examDemoDecks.map((candidate) => candidate.id)), id: "exam-demo", name: "Anatomie", readSummaryBeforeTopics: true, examDate: "2026-10-20", createdAt: "2026-09-29T08:00:00.000Z" };
    const initialPlanning = upsertExamPlan(upsertExamPlan(normalizeExamPlanningSettings(undefined), exam), { ...exam, id: "exam-demo-second", name: "Physiologie", examDate: "2026-10-27" });
    initialPlanning.capacity.timeBlocks = [{ id: "catalog-study-block", date: today, start: 540, end: 600, examId: exam.id }, { id: "catalog-open-block", date: today, start: 780, end: 810, examId: null }];
    initialPlanning.dailyTasks = examDemoDecks.slice(0, 4).map((candidate, index) => ({ id: `topic:${exam.id}:${candidate.id}`, date: today, examId: exam.id, kind: "study", deckIds: [candidate.id], cardIds: candidate.cards.map((card) => card.id), capturedAt: selection.now, completed: index === 0 ? "manual" : null }));
    const profile = withGlobalSchedulerPreferences(workspace.profile, { examPlanning: demoPlanning ?? (view === "exams-empty" ? normalizeExamPlanningSettings(undefined) : initialPlanning) });
    return { ...workspace, decks: examDemoDecks, profile: { ...profile, uiPreferences: { ...profile.uiPreferences, dashboardPinnedDeckIds: demoPins } } };
  }, [demoPins, demoPlanning, examDemoDecks, selection.now, view, workspace]);
  const loadDemoStatistics = React.useCallback(async () => {
    return projectStatistics(statisticsDecks, { ...selection, period: "30d", deckIds: "all" });
  }, [selection, statisticsDecks]);
  const loadExamPlanningData = React.useCallback(async (deckIds: string[]) => ({
    cards: examDemoDecks.flatMap((candidate) => candidate.cards).filter((card) => deckIds.includes(card.deckId)).map((card) => {
      const { extra, ...study } = card.study;
      // Sample cards carry their real creation time; new ones are due on the catalog's simulated day.
      return { cardId: card.id, deckId: card.deckId, noteId: card.noteId, status: card.status, study: completedDemoExamCards.current.has(card.id) ? { ...study, state: "review" as const, dueAt: "2026-11-01T08:00:00.000Z", lastReviewedAt: selection.now, reps: study.reps + 1 } : { ...study, dueAt: study.state === "new" ? selection.now : study.dueAt }, studyRevision: completedDemoExamCards.current.has(card.id) ? 1 : 0, activeVariantCount: card.variants.length, createdAt: card.createdAt, stabilityFast: extra.stabilityFast };
    }),
  }), [examDemoDecks, selection.now]);
  const views = [["auth", "AuthGateScreen · Anmeldung, Registrierung und Reset", "Anmeldung"], ["conflict", "SyncConflictPanel · Feldvergleich und Zusammenführung", "Konfliktauflösung"], ["statistics", "StatisticsScreenContent · alle Diagramme und Tabellen", "Statistik"], ["simulator", "SimulatorScreen · Lernuhr und Datumauswahl", "Simulator"], ["help", "HelpScreen · Beispielkarte, Methoden und Nachschlagen", "Hilfe"]];
  views.push(
    ["dashboard", "DashboardScreen · Tagesstand, To-dos und Impuls als Plakate, nachrückende Widgets, Widget-Leiste und direkt einstellbarer Timer", "Tagesübersicht"],
    ["dashboard-empty", "DashboardScreen · Erststart als Plakat ohne Daten", "Erststart"],
    ["learn", "LearnScreen · Stapel und Schnellformular", "Lernen"],
    ["exams", "ExamPlanningScreen · durchgehendes Plus-Feld Weitere Prüfung planen unter bestehenden Prüfungen · einzeln umschaltbare Prüfungsfarben im Kalenderkopf statt globalem Dropdown, ausgefüllt oder hell umrandet · gemeinsame Monatskachel je Fach für Karten und Lesen, auch ohne neue Karten · Kalender ab aktueller Woche mit Rücknavigation · vier Schritte mit Rücksprüngen und genau einem Schritt vorwärts über die Leiste, Lernstart mit Vorgabe heute und sichtbarem Prüfungsziel auf der ersten Seite · durchsuchbare Stapelzweige mit Plusauswahl ohne Teilmarkierung · alternative Zeitangaben mit Durchschnitt oder direkt editierbaren Wochentagszeiten, freie Tage mit 0 Minuten · Vorschau mit Lerntagen, auf Kalenderhöhe begrenzter ausklappbarer Themenfolge, dauerhaftem Prüfungstermin und erreichbarer Planbestätigung · nichtmodale Tagesdetails", "Prüfungen"],
    ["exams-empty", "ExamPlanningScreen · ohne geplante Prüfung", "Prüfungen ohne Termin"],
    ["creation", "CreationScreen · Drei Erstellungswege", "Erstellen"],
    ["ai-source", "AiSourceCreationPanel · Drei Schritte: Quelle und Stapel, Kartenformen, Vorgaben", "Automatische Erstellung"],
    ["manual", "ManualCreationPanel · Formular und Bausteine", "Manuelle Erstellung"],
    ["import", "ApkgImportPanel und TextImportPanel · ein Dateifeld für Anki-Pakete, Text und CSV", "Import"],
    ["import-report", "ApkgImportPanel · Importbericht in der Vorschau und nach „Import übernehmen“", "Importbericht"],
    ["import-done", "CreationScreen · Abgeschlossener Import, dessen erste Varianten entstehen", "Import abgeschlossen"],
    ["decks", "DecksScreen · Tabelle als ein Blatt, Karteneditor als Dialog", "Kartenverwaltung"],
    ["deck-content", "DecksScreen · Stapelinhalte mit Pfad, Titel und Unterstreichungs-Reitern", "Stapelinhalte"],
    ["quiz", "DeckQuizPanel · Erstellmenü, Liste, Ablauf, Auswertung und Speichern als Karten", "Quiz"],
    ["settings", "SettingsDialog · alle Bereiche der Einstellungen", "Einstellungen"],
    ["deck-settings", "DeckSettingsScreen · Darstellung und Lernwerte", "Stapeleinstellungen"],
    ["study", "StudyMode · Frage, Antwort und Bewertungen", "Lernsitzung"],
    ["study-variant", "StudyMode · Kartenvariante mit einklappbarer Originalkarte", "Lernsitzung mit Variante"],
    ["study-variant-image", "StudyMode · Kartenvariante mit Bild aus dem Zusatzfeld", "Lernsitzung mit Bildvariante"],
  );
  const [demoCardQuery, setDemoCardQuery] = useState("");
  const [aiQuota, setAiQuota] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("plan") === "free" ? { ...DEMO_AI_QUOTA, plan: "free" as const } : DEMO_AI_QUOTA);
  useLearningGenerationNotices(view || null, undefined, (deckId, tab) => { setFocusedDemoDeckId(deckId); setContentTab(tab); });
  const aiPlan = React.useMemo<AiPlanAccess>(() => ({
    status: aiQuota, failed: false, refresh: noop, choose: async (plan) => setAiQuota((current) => ({ ...current, plan })),
    openPlan: () => { setSettingsSection("tarif"); setView("settings"); },
  }), [aiQuota]);
  return <>{views.filter(([id]) => id === kind).map(([id, title, label]) => <Demo key={id} title={title}><ActionButton variant="secondary" onClick={() => { setMessage(""); if (id === "import-report") setImportSession(createDemoImportSession()); setView(id); }}>{label} öffnen</ActionButton></Demo>)}{view && <div className={`catalog-product-preview core-screen-region${view === "quiz" ? " catalog-product-flow" : ""}`} onKeyDown={(event) => { if (event.key === "Escape" && !event.defaultPrevented) setView(""); }}><div className="catalog-product-bar"><p className="core-caption">Echte Produktansicht · lokale Demodaten</p><ActionButton variant="secondary" ref={focusOnMount} onClick={() => setView("")}>Produktansicht schließen</ActionButton></div>
    <section className="min-w-0 overflow-x-clip px-2.5 pb-32 pt-8 sm:px-4 lg:px-6"><WorkspaceStoreContext.Provider value={catalogStore}><AiPlanContext.Provider value={aiPlan}>
    {view === "auth" && <AuthGateScreen message={message} onSignIn={() => setMessage("Demo-Anmeldung geprüft.")} onSignUp={() => setMessage("Demo-Registrierung geprüft.")} onResetPassword={() => setMessage("Demo-Reset angefordert.")} />}
    {view === "conflict" && <SyncConflictPanel onListConflicts={listConflicts} onResolveConflicts={resolveConflicts} />}
    {view === "statistics" && <StatisticsScreenContent dataset={{ decks: statisticsDecks, projection: projectStatistics(statisticsDecks, selection) }} timeZone={selection.timeZone} onSelectionChange={(next) => setSelection((current) => ({ ...current, ...next }))} onNavigate={() => toast("Demostapel ausgewählt.")} />}
    {view === "simulator" && <SimulatorScreen systemNow={selection.now} offsetMinutes={offset} onOffsetChange={setOffset} />}
    {view === "help" && <HelpScreen topic={helpTopic} onSelectTopic={setHelpTopic} />}
    {view === "dashboard" && <DashboardScreen pomodoroTimer={dashboardTimer} onStartPomodoro={(minutes) => setDashboardTimer(createPomodoroTimerFromSeconds(Math.round(minutes * 60)))} onPausePomodoro={() => setDashboardTimer(pausePomodoroTimer)} onResumePomodoro={() => setDashboardTimer(resumePomodoroTimer)} onResetPomodoro={() => setDashboardTimer(null)} onLoadExamPlanningData={loadExamPlanningData} onLoadExamSummaryAvailability={async () => false} onSaveExamTasks={async (dailyTasks) => setDemoPlanning(withExamDailyTasks(getGlobalSchedulerPreferences(examWorkspace.profile).examPlanning, dailyTasks))} onStartExamUnit={async () => { examDemoDecks.flatMap((candidate) => candidate.cards).forEach((card) => completedDemoExamCards.current.add(card.id)); toast("Lernaufgabe in dieser lokalen Demo abgeschlossen."); }} state={examWorkspace} now={selection.now} onNavigate={navigate} onStartDeck={noop} onStartAdditionalCards={() => ({ ok: true })} onCreateDemo={async () => sampleDecks} onLoadStatistics={loadDemoStatistics} onLoadHardCards={loadDemoHardCards} onStudyCards={async () => toast("In der Vorschau startet keine Sitzung.")} frequentDeckIds={["catalog-exam-topic-1", "catalog-exam-topic-0", child.id]} onSetPinnedDeckIds={setDemoPins} />}
    {view === "dashboard-empty" && <DashboardScreen state={{ ...examWorkspace, decks: [] }} now={selection.now} onNavigate={navigate} onStartDeck={noop} onStartAdditionalCards={() => ({ ok: true })} onCreateDemo={async () => sampleDecks} onLoadStatistics={loadDemoStatistics} onLoadHardCards={loadDemoHardCards} onStudyCards={async () => undefined} frequentDeckIds={[]} onSetPinnedDeckIds={noop} />}
    {(view === "exams" || view === "exams-empty") && <ExamPlanningScreen state={examWorkspace} now={selection.now} onLoadSummaryAvailability={async () => false} onLoadPlanningData={loadExamPlanningData} onSavePlanning={async (next) => { setDemoPlanning(next); const previous = getGlobalSchedulerPreferences(examWorkspace.profile).examPlanning; if (JSON.stringify([previous.exams, previous.capacity]) !== JSON.stringify([next.exams, next.capacity])) toast("Plan für diese lokale Vorschau übernommen."); }} onSaveTasks={async (dailyTasks) => setDemoPlanning(withExamDailyTasks(getGlobalSchedulerPreferences(examWorkspace.profile).examPlanning, dailyTasks))} onStartUnit={async () => toast("In der Vorschau startet keine Sitzung.")} onSetDeckCoreMode={noop} />}
    {view === "learn" && <LearnScreen decks={sampleDecks} now={selection.now} onStartDeck={(selectedDeck) => { setDemoStudyDeck(selectedDeck); setView("study"); }} onPracticeDeck={setDemoPracticeDeck} deckVariants={DEMO_DECK_VARIANTS} onCreateDeck={() => deck} focusedDeckId={focusedDemoDeckId} initialParentDeckId="" onDeckCreationHandled={noop} onFocusDeck={setFocusedDemoDeckId} onOpenCardCreation={noop} onOpenDecks={(id) => { setFocusedDemoDeckId(id ?? null); setView("decks"); }} onOpenDeckContent={(id) => { setFocusedDemoDeckId(id); setContentTab("children"); setSelectedCardId(null); setView("deck-content"); }} onOpenCardSettings={noop} onOpenDeckSettings={noop} onSetDeckCoreMode={noop} onMoveDeck={() => null} onDeleteDeck={async () => false} collapsedDeckIds={collapsedDemoDeckIds} onSetDeckExpanded={(id, expanded) => setCollapsedDemoDeckIds((current) => expanded ? current.filter((value) => !(typeof id === "string" ? [id] : id).includes(value)) : [...new Set([...current, ...(typeof id === "string" ? [id] : id)])])} />}
    {demoPracticeDeck ? <HitStudyFlow title="Alle Karten frei üben" practiceDeckName={demoPracticeDeck.name} loadCardIds={loadDemoPracticeIds} loadPracticeCards={async (ids) => sampleDecks.flatMap((candidate) => candidate.cards).filter((card) => ids.includes(card.id)).map((card) => ({ card, note: sampleNotesById.get(card.noteId)! }))} mediaStore={null} onClose={() => setDemoPracticeDeck(null)} /> : null}
    {["creation", "manual", "import", "import-report", "import-done", "ai-source"].includes(view) && <CreationScreen key={view === "import-report" ? view : undefined} {...view === "import-report" && importSession ? { apkgImportSession: importSession, onApkgImportSessionChange: (update: React.SetStateAction<ApkgImportSession>) => setImportSession((current) => current && (typeof update === "function" ? update(current) : update)), onResetApkgImportSession: () => setImportSession((current) => createEmptyApkgImportSession((current?.version ?? 0) + 1)) } : {}} {...view === "import-done" ? { completedDeckId: child.id, completedCount: 46, completionKind: "import" as const, importVariants: { deckId: child.id, total: 15, ready: 4, finished: false } } : {}} decks={sampleDecks} importActions={view === "import-report" ? DEMO_REPORT_ACTIONS : DEMO_IMPORT_ACTIONS} {...DEMO_TEXT_IMPORT} initialMethod={view === "manual" ? "manual" : view.startsWith("import") ? "import" : view === "ai-source" ? "ai-source" : ""} onMethodChange={(method) => setView(method || "creation")} onRequestSourceCards={requestSourceCardsDemo} onSaveManualNote={view === "ai-source" ? async () => ({ deck: sampleDecks[0], cardIds: ["catalog-ai-source-card"] }) : undefined} />}
    {["decks", "deck-content", "quiz"].includes(view) && (view !== "quiz" || quizzesSeeded) && <div data-quiz-state={view === "quiz" && summaryMenuOpen ? "menue-zusammenfassung" : undefined}><DecksScreen quiz={view === "quiz" ? quizServices : undefined} learningContentAccount={{ userId: view === "quiz" ? CATALOG_QUIZ_ACCOUNT : "catalog-summaries", cloud: null }} onGenerateSummary={generateSummaryDemo} contentDeckId={view !== "decks" ? focusedDemoDeckId ?? deck.id : null} contentTab={contentTab} cardQuery={demoCardQuery} onSearchAllCards={(query) => { setDemoCardQuery(query); setView("decks"); }} onOpenDeckContent={(id, tab) => { setFocusedDemoDeckId(id); setContentTab(tab ?? "children"); setSelectedCardId(null); }} decks={catalogCardDecks} now={selection.now} mediaStore={null} onStartDeck={(selectedDeck) => { setDemoStudyDeck(selectedDeck); setView("study"); }} onSetDeckCoreMode={noop} onRequestCardPage={requestCardPage} onSaveNote={async () => null} onSetCardStudyState={setCatalogCardStudyState} onDuplicateNote={async () => null} onRunCardBatch={async (cardIds) => ({ changedCount: cardIds.length, undo: async () => ({ restoredCount: cardIds.length, skippedCount: 0 }) })} onListHitCardIds={async () => substackDemoDecks.flatMap((item) => item.cards.map((card) => card.id))} onListSurplusDuplicateIds={async ({ deckIds }) => surplusDuplicateCardIds(catalogCardDecksRef.current.filter((candidate) => deckIds.includes(candidate.id)).flatMap((candidate) => candidate.cards).map((card) => catalogEntryFromCard(card, sampleNotesById.get(card.noteId) ?? null)))} onStudyHits={async () => undefined} onLoadPracticeCards={async () => []} selectionVariants={DEMO_SELECTION_VARIANTS} deckVariants={DEMO_DECK_VARIANTS} onPrepareTextReplace={async () => ({ fieldNames: ["Vorderseite", "Rückseite"], preview: (edit) => ({ changedCount: edit.find ? 2 : 0, skippedCount: 0, examples: edit.find ? [{ noteId: "catalog-replace", place: "Vorderseite", before: `Was ist die Hauptstadt von ${edit.find}?`, after: `Was ist die Hauptstadt von ${edit.replace}?` }] : [] }) })} onGenerateVariant={async () => { throw new Error("Keine KI-Anfrage in der Vorschau."); }} selectedDeckId={view !== "decks" ? focusedDemoDeckId ?? deck.id : selectedCardId ? deck.id : null} selectedCardId={selectedCardId} cardEditorTab={cardEditorTab} onCardEditorTabChange={setCardEditorTab} cardEditor={catalogCardEditorServices} onSelectDeck={(_id, cardId, tab) => { setSelectedCardId(cardId ?? null); setCardEditorTab(tab ?? "general"); }} onOpenLearn={noop} onOpenCardSettings={noop} onMoveDeck={() => null} onDeleteDeck={async () => false} onOpenDeckSettings={noop} onDraftStateChange={noop} savedSearches={savedSearches} onSavedSearchesChange={setSavedSearches} /></div>}
    {view === "settings" && <SettingsDialog section={settingsSection} onSelectSection={setSettingsSection} onClose={() => setView("")} footer={settingsFooter}>{settingsSectionGroup(settingsSection) === "general"
      ? <SettingsScreen section={settingsContentSection(settingsSection) as GeneralSettingsSection} focusConflicts={settingsSection === "konflikte"} profile={workspace.profile} onSaveSettings={() => workspace.profile} onDraftStateChange={setSettingsGuard} onSyncNow={async () => undefined} onListConflicts={async () => []} onResolveConflicts={async () => ({ conflicts: [] })} onSignOut={async () => undefined} accountData={DEMO_ACCOUNT_DATA} onNavigate={navigate} />
      : <GlobalCardSettingsScreen section={settingsContentSection(settingsSection) as LearningSettingsSection} decks={sampleDecks} onOpenDeckSettings={(deckId) => { setSettingsDeckId(deckId); setDeckSettingsSection("start"); setView("deck-settings"); }} onSelectSection={setSettingsSection} timeZone="Europe/Berlin" globalSchedulerPreferences={getGlobalSchedulerPreferences(workspace.profile)} flagNames={workspace.profile.uiPreferences.flagNames} learningProfiles={settingsProfiles} onSaveLearningProfiles={setSettingsProfiles} onSaveSettings={() => workspace.profile} onDraftStateChange={setSettingsGuard} onNavigate={navigate} simulationOffsetMinutes={3 * 24 * 60} pomodoroTimer={dashboardTimer} onStartPomodoro={(minutes) => setDashboardTimer(createPomodoroTimerFromSeconds(Math.round(minutes * 60)))} />}</SettingsDialog>}
    {view === "deck-settings" && <DeckSettingsScreen section={deckSettingsSection} onSelectSection={setDeckSettingsSection} deck={settingsDeck} decks={sampleDecks} learningProfiles={settingsProfiles} onSaveSettings={() => null} onApplyLearningProfile={() => settingsDeck} onSaveLearningProfiles={setSettingsProfiles} onDraftStateChange={noop} onRequestContextAction={(action) => action()} onCreateSubdeck={noop} onDeleteDeck={async () => null} onSelectDeck={setSettingsDeckId} onOpenGlobalSettings={() => { setSettingsSection("stapel"); setView("settings"); }} variantGeneration={{ start: () => toast("In der Vorschau startet keine Generierung."), running: false, cardsWithoutVariant: 29, dueSupply: { ready: [], missing: DEMO_CARD_IDS(8), partial: false }, countOlder: async () => 6 }} onDownloadDeck={async () => toast("In der Vorschau wird nichts heruntergeladen.")} onRemoveDeckDownload={async () => undefined} onClose={() => setView("")} />}
    {view === "study" && <StudyMode deck={demoStudyDeck} decks={sampleDecks} notes={sampleNotes} deckId={demoStudyDeck.id} mediaStore={null} getNow={() => selection.now} simulationOffsetMinutes={0} pomodoroTimer={studyTimer} onStartPomodoro={(minutes) => setStudyTimer(createPomodoroTimerFromSeconds(Math.round(minutes * 60)))} onPomodoroPauseChange={(paused) => setStudyTimer((current) => paused ? pausePomodoroTimer(current) : resumePomodoroTimer(current))} onExit={() => setView("")} onReturnToLearn={() => setView("learn")} onEditCard={noop} onEditDeck={noop} flagNames={[]} onSetCardStudyState={(_deckId, cardId, patch) => patchCatalogCard(sampleDecks, cardId, patch)} onSetDeckReviewOrder={() => deck} onSetDeckAutoplaySounds={() => null} onReview={noop} onUndoReview={() => null} onAskCardHelp={askCatalogCardHelp} renderSidePanel={(_reveal, headingSlot) => <DeckSummariesPanel key={demoStudyDeck.id} deck={demoStudyDeck} treeDecks={[demoStudyDeck]} userId="catalog-summaries" onDraftStateChange={noop} compact headingSlot={headingSlot} />} />}
    {view === "study-variant" && <StudyMode deck={variantStudyDeck} decks={[variantStudyDeck]} notes={[variantStudyGraph.note]} deckId={variantStudyDeck.id} mediaStore={null} getNow={() => selection.now} simulationOffsetMinutes={0} pomodoroTimer={null} onStartPomodoro={noop} onPomodoroPauseChange={noop} onExit={() => setView("")} onReturnToLearn={() => setView("")} onEditCard={(_deckId, _cardId, tab) => toast(`Karteneditor öffnet sich im Tab ${tab === "variants" ? "Varianten" : "Inhalt"}.`)} onEditDeck={noop} flagNames={[]} onSetCardStudyState={() => null} onSetDeckReviewOrder={() => variantStudyDeck} onSetDeckAutoplaySounds={() => null} onReview={noop} onUndoReview={() => null} onAskCardHelp={askCatalogCardHelp} />}
    {view === "study-variant-image" && catalogMediaStore && <StudyMode deck={imageVariantDeck} decks={[imageVariantDeck]} notes={[imageVariantGraph.note]} deckId={imageVariantDeck.id} mediaStore={catalogMediaStore} getNow={() => selection.now} simulationOffsetMinutes={0} pomodoroTimer={null} onStartPomodoro={noop} onPomodoroPauseChange={noop} onExit={() => setView("")} onReturnToLearn={() => setView("")} onEditCard={(_deckId, _cardId, tab) => toast(`Karteneditor öffnet sich im Tab ${tab === "variants" ? "Varianten" : "Inhalt"}.`)} onEditDeck={noop} flagNames={[]} onSetCardStudyState={() => null} onSetDeckReviewOrder={() => imageVariantDeck} onSetDeckAutoplaySounds={() => null} onReview={noop} onUndoReview={() => null} onAskCardHelp={askCatalogCardHelp} />}
    </AiPlanContext.Provider></WorkspaceStoreContext.Provider></section>
  </div>}</>;
}

const DEMO_AI_QUOTA: AiQuotaStatus = {
  plan: "plus", resetsAt: "2099-01-01T00:00:00Z",
  used: { variants: 214, card_help: 12, summaries: 3, quizzes: 2, source_cards: 1 },
  limits: {
    free: { variants: 300, card_help: 50, summaries: 3, quizzes: 0, source_cards: 0 },
    plus: { variants: 10_000, card_help: 1_000, summaries: 50, quizzes: 30, source_cards: 30 },
    pro: { variants: 100_000, card_help: 5_000, summaries: 200, quizzes: 150, source_cards: 150 },
  },
};

const DEMO_ACCOUNT_DATA: React.ComponentProps<typeof SettingsScreen>["accountData"] = {
  download: async () => undefined,
  downloadPercent: null,
  loadSize: async () => ({ decks: 12, cards: 3480, reviews: 21560, media: 412 }),
  checkPassword: async () => true,
  deleteAccount: async () => undefined,
};

const DEMO_TAGS = ([
  ["Geografie::Afrika", 9], ["Geografie::Asien", 8], ["Geografie::Asien::Zentralasien", 3], ["Geografie::Europa", 12], ["Geografie::Europa::Balkan", 5], ["Geografie::Europa::Nordeuropa", 6, 6], ["Geografie::Ozeanien", 2],
  ["Medizin::Anatomie", 41, 38], ["Medizin::Anatomie::Herz", 14, 14], ["Medizin::Anatomie::Herz::Klappen", 6, 6], ["Medizin::Anatomie::Lunge", 11, 11], ["Medizin::Pharmakologie", 27, 27], ["Medizin::Pharmakologie::Herzglykoside", 4, 4], ["Medizin::Pharmakologie::Antibiotika", 18, 18],
  ["Hauptstadt", 24], ["Hauptstädte", 3], ["Klausur-Januar", 36], ["klausur_januar", 2], ["Merksatz", 7], ["Unsicher", 15], ["Vokabel::Spanisch", 52], ["Vokabel::Spanisch::Verben", 19], ["Wiederholen", 1],
] as Array<[string, number, number?]>).map(([tag, noteCount, importedCount = 0]) => ({ tag, noteCount, importedCount }));

const loadDemoHardCards = async () => Array.from({ length: 34 }, (_, index) => `catalog-hard-${index}`);

const catalogCardEditorServices: CardEditorServices = {
  flagNames: ["", "", "Wiederholen", "", "", "", ""],
  runCardAction: async () => ({ changedCount: 1, undo: async () => ({ restoredCount: 1, skippedCount: 0 }) }),
  buryCards: async () => [],
  editVariant: async () => undefined,
  replaceVariant: async () => undefined,
  updateVariant: async () => undefined,
  removeNoteMedia: async () => null,
  listReviewEvents: async (cardId) => cardId !== variantStudyCard.id ? [] : VARIANT_STUDY_REVIEWS.map(([day, rating], index) => ({ id: `catalog-card-review-${index}`, userId: "catalog", deckId: variantStudyCard.deckId, cardId, variantId: null, rating, answeredAt: `${day}T08:00:00Z`, responseTimeMs: 2400, schedulerBefore: {}, schedulerAfter: {}, flags: {}, createdAt: `${day}T08:00:00Z` })),
  listTagDirectory: async () => DEMO_TAGS,
  listNoteTypes: async () => [{ id: "demo-basic", name: "Einfach" }],
  listExamsForDeck: async () => [],
  prefetchCard: () => undefined,
  cloud: null,
  openFlagNames: () => undefined,
  openSyncConflicts: () => undefined,
};

const ICON_ROLES: Array<[LucideIcon, string]> = [[Plus, "Hinzufügen"], [Save, "Speichern"], [Pencil, "Bearbeiten"], [Copy, "Kopieren"], [Trash2, "Löschen"], [X, "Schließen"], [Eye, "Vorschau"], [Star, "Markieren"], [Ban, "Aussetzen"], [RefreshCw, "Synchronisieren"], [Sparkles, "KI-Variante"], [Settings, "Einstellungen"]];

const DIRECTION_ROLES: Array<[LucideIcon, string, string]> = [
  [Play, "Starten", "Beginnt eine Lernsitzung oder den Timer. Immer gefüllt; ohne Text im runden Knopf."],
  [ChevronRight, "Weiter", "Führt auf eine andere Seite oder zum nächsten Schritt. Steht hinter dem Text."],
  [ChevronLeft, "Zurück", "Führt eine Ebene oder einen Schritt zurück. Steht vor dem Text."],
  [ChevronDown, "Aufklappen", "Zeigt mehr an Ort und Stelle. Offen zeigt das Zeichen nach oben."],
  [ArrowUpRight, "Bereich wechseln", "Springt in einen anderen großen Bereich, etwa von den To-dos in den Planer."],
];

function IconRolesDemo() {
  const tile = "grid size-control shrink-0 place-items-center rounded-control bg-core-surface-muted text-core-action";
  return <>
    <Demo title="Aktionen und ihre Icons"><ul className="catalog-icon-roles">{ICON_ROLES.map(([Icon, label]) => <li key={label}><span className={tile}><Icon size={18} aria-hidden="true" /></span>{label}</li>)}</ul></Demo>
    <Demo title="Richtung und Start" wide>
      <ul className="catalog-icon-roles catalog-direction-roles">{DIRECTION_ROLES.map(([Icon, label, text]) => <li key={label}><span className={tile}><Icon size={18} fill={Icon === Play ? "currentColor" : "none"} aria-hidden="true" /></span><span>{label}<small>{text}</small></span></li>)}</ul>
      <p className="core-caption text-core-muted">Pfeile mit Schaft sind keine Wegzeichen: → und ← entfallen. ↑ und ↓ bleiben für Reihenfolge und Sortierung, weil sie ein Objekt bewegen.</p>
    </Demo>
  </>;
}

const CHOICE_DEMOS: Array<{ title: string; mode: "single" | "multiple" | "kprim"; options: Array<[string, boolean]>; answers: Record<string, boolean>; wide?: boolean }> = [
  { title: "ChoiceOptionList · Auswahl und Auflösung für Karte und Quiz", mode: "multiple", options: [["Porto", false], ["Lissabon", true], ["Coimbra", false], ["Faro", true]], answers: { 1: true, 2: true } },
  { title: "ChoiceOptionList · Single Choice", mode: "single", options: [["Porto", false], ["Lissabon", true], ["Coimbra", false]], answers: { 0: true } },
  { title: "ChoiceOptionList · Kprim mit richtigem, falschem und offenem Urteil", mode: "kprim", wide: true, answers: { 0: true, 1: true, 2: false }, options: [["Lissabon liegt am Tejo.", true], ["Porto ist die Hauptstadt von Portugal.", false], ["Faro liegt im Norden des Landes, nahe der spanischen Grenze, und ist über eine Brücke unmittelbar mit Galicien verbunden.", false], ["Coimbra hat eine alte Universität.", true]] },
];

function ChoiceOptionListDemo({ title, mode, options, answers: initial, wide }: typeof CHOICE_DEMOS[number]) {
  const [answers, setAnswers] = useState(initial);
  const [revealed, setRevealed] = useState(false);
  return <Demo title={title} wide={wide}>
    <ChoiceOptionList mode={mode} options={options.map(([label, correct], index) => ({ id: String(index), label, correct }))} answers={answers} revealed={revealed} onAnswersChange={setAnswers} />
    <div className="catalog-row mt-4"><ActionButton variant="secondary" onClick={() => setRevealed((current) => !current)}>{revealed ? "Auswahl ändern" : "Auflösen"}</ActionButton></div>
  </Demo>;
}

function SoundPlayerDemo() {
  const [place, setPlace] = useState<Element | null>(null);
  const states: Array<{ title: string; source: string | null; loop?: boolean }> = [
    { title: "Spielbar, mit Lautstärke- und Optionsmenü", source: noteDemoLongTone },
    { title: "Wiederholen eingeschaltet", source: noteDemoTone, loop: true },
    { title: "Datei fehlt", source: null },
    { title: "Datei nicht abspielbar", source: "data:audio/wav;base64,AAAA" },
  ];
  return <Demo title="CardSoundPlayer · Zustände" wide><div ref={setPlace} className="flex flex-wrap gap-6">{states.map(({ title, source, loop = false }, index) => <div key={title} className="grid gap-2">
    <p className="core-caption text-core-secondary">{title}</p>
    <div className="relative" style={{ width: 280, height: 52 }}>{place ? <CardSoundPlayer sound={{ index, place, sources: source ? [{ src: source }] : [], loop, left: 0, top: 0, width: 280, height: 52, hidden: false }} label={title} mediaUrls={{ "Herzton.wav": noteDemoLongTone }} /> : null}</div>
  </div>)}</div></Demo>;
}

const demoNotetype = (ankiNotetypeId: string, name: string, cards: number, findings: Partial<ApkgNotetypeReport> = {}): ApkgNotetypeReport => ({
  ankiNotetypeId, name, translator: { id: "generic", version: 1 }, notes: cards, cards, fallbackNotes: 0, untranslatableNotes: 0, fieldRoles: {}, unmappedFields: [], editorOnlyFields: [],
  addedCards: 0, droppedCards: 0, missingMedia: [], study: { "fsrs-memory-state": 0, "revlog-replay": 0, "classic-state": 0, new: cards }, layout: "core", ...findings,
});

const DEMO_IMPORT_REPORT: ApkgTranslationReport = {
  packageFormat: "anki21b", mediaFormat: "protobuf", detected: { decks: 6, notes: 1_281, cards: 1_285, reviewEvents: 0 }, imported: { decks: 6, notes: 1_278, cards: 1_284, mediaFiles: 212, reviewEvents: 0 },
  notetypes: [
    demoNotetype("roles", "Einfach", 640),
    demoNotetype("readable", "Klinik · Merksatz mit Bild und Hinweis", 318, { layout: "original", missingMedia: ["ekg.png", "herzton.mp3"], editorOnlyFields: ["ID", "Kapitel", "Bearbeitet von"] }),
    demoNotetype("kprim", "Kprim Innere Medizin", 96, { editorOnlyFields: ["Fach", "Jahr", "Prüfer", "Fundstelle", "Schwierigkeit", "Stand", "Kommentar"] }),
    demoNotetype("table", "Tabelle mit Differenzialdiagnosen", 74, { fallbackNotes: 12, droppedCards: 2 }),
    demoNotetype("cloze", "Lückentext", 118, { addedCards: 1, untranslatableNotes: 3 }),
    demoNotetype("occlusion", "Bildverdeckung", 32),
    demoNotetype("typed", "Einfach (Antwort eintippen)", 6),
  ],
  addedCards: 1, droppedCards: 2, reviewHistory: { skipped: 0, unmapped: 0, duplicates: 0 }, missingMedia: ["ekg.png", "herzton.mp3"], errors: [],
  warnings: [
    { message: "2 Karten ohne Frage wurden nicht übernommen.", notetypes: ["Tabelle mit Differenzialdiagnosen"] },
    { message: "1 fehlende Karte wurde ergänzt.", notetypes: ["Lückentext"] },
    { message: "3 leere Notizen wurden übersprungen.", notetypes: ["Lückentext"] },
  ],
};

function createDemoImportSession(): ApkgImportSession {
  const fileName = "Medizin.apkg";
  const file = new File([new Uint8Array(4_200_000)], fileName);
  const samples = [["original-readable", "readable"], ["roles", "roles"], ["kprim", "kprim"]].map(([caseId, ankiNotetypeId]) => {
    const { graph } = noteDemoGraphs.find(({ id }) => id === caseId)!;
    return { note: { ...graph.note, media: { "herz.svg": "catalog-herz" } }, card: graph.cards[0], noteTypeSource: { ...noteDemoReadableLayout, ankiNotetypeId } };
  });
  const bytes = new TextEncoder().encode(decodeURIComponent(noteDemoImage.slice(noteDemoImage.indexOf(",") + 1)));
  return {
    ...createEmptyApkgImportSession(), selectedFile: file, job: { fileName, fileSize: file.size, status: "preview", warnings: [], errors: [] },
    preview: {
      fileName, fileSize: file.size, rootDeckName: "Medizin", ankiDeckIds: [], report: DEMO_IMPORT_REPORT, samples, sampleMedia: [{ name: "herz.svg", sha1: "catalog-herz", size: bytes.length, mimeType: "image/svg+xml", bytes }],
      commitGraph: { deckCount: 6, noteCount: 1_278, cardCount: 1_284, reviewEventCount: 0, mediaCount: 212, ankiGuids: [], serve: async () => undefined, dispose: () => undefined },
    },
  };
}

const DEMO_REPORT_ACTIONS = {
  ...DEMO_IMPORT_ACTIONS,
  commitImport: async (graph: { cardCount: number }) => ({ ...await DEMO_IMPORT_ACTIONS.commitImport(graph), rootDeck: sampleDecks.find(({ name }) => name === "Medizin")! }),
};

function ImportReportDemo() {
  const summary = summarizeImport(DEMO_IMPORT_REPORT);
  return <>
    <Demo title="ImportNotices · Feldlisten, fehlende Dateien und Warnungen"><ImportNotices summary={summary} className="" /></Demo>
    <Demo title="ImportNotices · nur fehlende Dateien"><ImportNotices summary={{ ...summary, fieldLists: null, warnings: [] }} className="" /></Demo>
    <Demo title="ImportNotetypes · Notiztyp der Beispielkarte und alle des Pakets"><ImportNotetypes notetypes={summary.notetypes} currentId="readable" /></Demo>
    <Demo title="ImportStatus · übersprungene Zeilen im Textimport"><ImportStatus tone="error" summary="2 Zeilen werden übersprungen" items={[{ key: 4, content: "Zeile 4: Gib eine Vorderseite ein." }, { key: 9, content: "Zeile 9: Gib eine Rückseite ein." }]} /></Demo>
    <ProductViewsDemo kind="import-report" />
  </>;
}

function CreationMenuDemo() {
  const [open, setOpen] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [length, setLength] = useState("medium");
  const [count, setCount] = useState(10);
  const [examples, setExamples] = useState(true);
  const [progress, setProgress] = useState<number | null>(null);
  React.useEffect(() => {
    if (progress === null) return;
    const timer = window.setTimeout(() => setProgress(progress < 8 ? progress + 1 : null), 500);
    return () => window.clearTimeout(timer);
  }, [progress]);
  return <Demo title="CreationMenu · Aktionsflächen, aufklappendes Formular, erweiterte Einstellungen und Wartezustand" wide>
    <CreationMenu>
      <CreationMenuForm icon={Sparkles} label="Mit KI erstellen" open={open} onOpenChange={setOpen} advancedOpen={advanced} onAdvancedOpenChange={setAdvanced} submitLabel="Erstellen" submitIcon={Sparkles} onSubmit={() => setProgress(0)}
        wait={progress === null ? null : { message: `Teil ${Math.min(progress + 1, 8)} von 8 wird erstellt …`, progress: { done: progress, total: 8 }, onCancel: () => setProgress(null) }}
        advanced={<CoreCheckbox className="core-creation-menu-wide" label="Beispiele aufnehmen" checked={examples} onCheckedChange={setExamples} />}>
        <div className="grid min-w-0 gap-2"><span className="core-field-label">Länge</span><CoreSegmentedControl ariaLabel="Länge" options={[{ value: "short", label: "Kurz" }, { value: "medium", label: "Mittel" }, { value: "long", label: "Lang" }]} value={length} onValueChange={setLength} /></div>
        <CoreSlider label="Anzahl" min={5} max={20} value={count} onValueChange={setCount} />
      </CreationMenuForm>
      <CreationMenuAction icon={PenLine} label="Selbst schreiben" onSelect={() => undefined} />
    </CreationMenu>
  </Demo>;
}

const quickAccount = { accountId: "catalog", decks: sampleDecks, deckId: deck.id };

function QuickCardDemo() {
  const [run, setRun] = useState(0);
  const [image, setImage] = useState<Blob | null>(null);
  const toast = useToast();
  const host = { text: "Lissabon ist die Hauptstadt von Portugal.", shrink: () => Promise.resolve(), openEditor: () => toast("Editor geöffnet."), close: () => setRun((current) => current + 1) };
  return <>
    <Demo title="QuickCardWindow · Text aus einer anderen App">
      {/* The transform makes the frame, not the page, the window. */}
      <div className="relative h-[30rem] overflow-hidden rounded-panel bg-core-subtle [transform:translateZ(0)]"><QuickCardWindow key={run} host={host} account={quickAccount} /></div>
    </Demo>
    <Demo title="SharedImageDialog · Bild aus einer anderen App"><ActionButton variant="secondary" onClick={() => void fetch(sampleMedia[imageReference]).then((response) => response.blob()).then(setImage)}>Bild teilen</ActionButton>{image ? <SharedImageDialog image={image} onUse={() => setImage(null)} onClose={() => setImage(null)} /> : null}</Demo>
  </>;
}

function OcclusionEditorDemo() {
  const [masks, setMasks] = useState<OcclusionMask[]>([
    { id: "mask-1", ordinal: 1, shape: { kind: "rect", left: 0.2, top: 0.22, width: 0.22, height: 0.28, angle: 0 }, alwaysOccluded: false },
    { id: "mask-2", ordinal: 2, shape: { kind: "ellipse", left: 0.63, top: 0.3, width: 0.2, height: 0.3, angle: 0 }, alwaysOccluded: false },
    { id: "mask-3", ordinal: 2, shape: { kind: "polygon", points: [[0.5, 0.62], [0.6, 0.62], [0.55, 0.75]] }, alwaysOccluded: false },
    { id: "mask-4", ordinal: 0, shape: { kind: "text", left: 0.7, top: 0.06, text: "Vorhof", scale: 1, fontSize: 0.07, angle: 0 }, alwaysOccluded: true },
  ]);
  const [mode, setMode] = useState<OcclusionMode>("hide-all-guess-one");
  return <Demo title="OcclusionEditor · zeichnen, gruppieren und Modus wählen" wide><OcclusionEditor imageUrl={noteDemoImage} imageAlt="Schematisches Herz" masks={masks} mode={mode} onMasksChange={setMasks} onModeChange={setMode} /></Demo>;
}

export type CatalogSectionId = "grundlagen" | "primitive" | "shared" | "fachmuster" | "icons" | "inventar" | "karten";

export const DEMO_GROUPS = [
  { id: "aktionen", section: "primitive", title: "Buttons und Aufklapper", description: "Text-, Icon-, Querlink-, Aufklapp-, Aktionskarten-, Markierungs- und Bewertungsbuttons.", components: ["ActionButton", "IconButton", "CloseButton", "CrossLinkButton", "ShowMoreButton", "Disclosure", "CreationActionCard", "CardMarkButton", "CardStudyStateControls"], render: () => <><ActionsDemo section="buttons" /><ControlsDemo section="buttons" /><LearningDemo section="buttons" /></> },
  { id: "auswahl", section: "primitive", title: "Segmentauswahl", description: "Segmente, gleitende Tabs, reine Icon-Auswahl, Dreifach-Schalter und Urteil über eine Aussage.", components: ["CoreSegmentedControl", "CoreSlidingTabs", "CoreIconSegmentedControl", "CoreTriStateControl", "CoreVerdictControl"], render: () => <ControlsDemo section="segments" /> },
  { id: "formulare", section: "primitive", title: "Eingabe- und Auswahlfelder", description: "Text, Zahl mit Einheit, Passwort, mehrzeilige Eingaben, Select, Datum, Datei, Seitenablage, Einstellungszeilen und Lerneinstellungen.", components: ["CoreSelect", "CoreNumberField", "DeckSelect", "DeckMultiSelect", "CoreDatePicker", "FileDropField", "FileReplaceArea", "AppFileDrop", "PomodoroTimerControl", "LearningSettingsPanel"], wide: true, render: () => <><FormsDemo section="forms" /><LearningDemo section="forms" /></> },
  { id: "auswahlfelder", section: "primitive", title: "Kontrollkästchen, Optionen und Regler", description: "Auswahl einzelner und mehrerer Werte, Ein/Aus-Zustände und Werte auf einer Skala.", components: ["CoreCheckbox", "CoreRadio", "CoreSwitch", "CoreModeControl", "CoreSlider"], render: ChoiceControlsDemo },
  { id: "badges", section: "primitive", title: "Etiketten", description: "Gemeinsames Tag in fünf Tönen und mit Farbpunkt.", components: ["CoreTag"], render: BadgesDemo },
  { id: "tooltips", section: "primitive", title: "Tooltips", description: "Hinweise mit Text, Wert oder Stapelidentität und der Info-Hinweis hinter einem Zeilentitel.", components: ["CoreTooltip", "CoreTooltipProvider", "InfoHint", "CoreVariantHint"], render: () => <ActionsDemo section="tooltips" /> },
  { id: "feedback", section: "primitive", title: "Statusmeldungen und Toasts", description: "Info, Erfolg, Warnung, Fehler und schließbare Toasts.", components: ["StatusMessage", "Toast", "ToastProvider"], render: () => <FeedbackDemo section="feedback" /> },
  { id: "progress", section: "primitive", title: "Fortschritt", description: "Tagesfortschritt, Lerntimer sowie bestimmte und unbestimmte Prozessanzeigen.", components: ["DailyReviewProgress", "PomodoroPill", "StudyTimerTile", "VariantGenerationBar"], render: () => <><FeedbackDemo section="progress" /><LearningDemo section="progress" /><ProductViewsDemo kind="import" /></> },
  { id: "dialogs", section: "primitive", title: "Dialoge", description: "Bestätigung, Dialograhmen mit Feedback-Einstieg, Tastenkürzel, Speicherleiste, Kartenvorschau und Lerneinstellungen.", components: ["ActionDialog", "DialogFrame", "FeedbackButton", "ShortcutsDialog", "SettingsSaveBar", "CardPreviewDialog", "StudySettingsOverlay"], render: () => <><FeedbackDemo section="dialogs" /><StructureDemo section="dialogs" /><ContentDemo section="dialogs" /><LearningDemo section="dialogs" /></> },
  { id: "tags-flags", section: "primitive", title: "Tags und Flaggen", description: "Tag-Eingabe, Flaggenwähler mit und ohne Keine, Flaggenmarke und Flaggen-Icon.", components: ["TagInput", "FlagPicker", "FlagDot", "FlagIcon"], render: TagsAndFlagsDemo },
  { id: "colors", section: "primitive", title: "Farbwahl", description: "Farbfeld oder Werkzeug, Farbkreis und Schnellwahl.", components: ["ColorPicker", "ColorSwatchButton", "ColorSwatchRow"], render: () => <ContentDemo section="colors" /> },
  { id: "erstellmenue", section: "shared", title: "Erstellmenü", description: "Aktionsflächen mit aufklappendem Formular, erweiterten Einstellungen und Wartezustand; Zusammenfassung und Quiz teilen es.", components: ["CreationMenu", "CreationMenuAction", "CreationMenuForm"], wide: true, render: CreationMenuDemo },
  { id: "flaechen", section: "shared", title: "Flächen und leere Zustände", description: "Inhaltsflächen und leere Zustände.", components: ["SoftPanel", "EmptyState"], render: () => <FoundationsDemo section="surfaces" /> },
  { id: "struktur", section: "shared", title: "Abschnittskopf, Schritte und Reiter", description: "Kopf jeder Fläche, nummerierte Schritte und Unterstreichungs-Reiter, im Stapelkopf und im Karteneditor.", components: ["SectionHeader", "Steps", "CoreTabs", "CoreTabPanel"], wide: true, render: () => <StructureDemo section="struktur" /> },
  { id: "baumliste", section: "shared", title: "Baumliste", description: "Durchsuchbare Ebenen zum Auf- und Zuklappen; Tags und Stapel der erweiterten Suche und die Tag-Verwaltung teilen sie.", components: ["TreeSearchField", "TreeToggle", "TreeMoreHint"], render: TreeListDemo },
  { id: "headings", section: "shared", title: "Seitenköpfe", description: "Seitentitel sowie Köpfe von Lernen und Kartenverwaltung.", components: ["PageHeader", "LearningAreaHeader"], render: () => <><FoundationsDemo section="headings" /><NavigationDemo section="headings" /></> },
  { id: "navigation", section: "shared", title: "Navigation und Einstellungsdialog", description: "Responsive Hauptnavigation, CoRe-Wortmarke und der gemeinsame Rahmen der Einstellungsdialoge.", components: ["AppNavigation", "IslandLead", "IslandOthers", "CoreWordmark", "SettingsDialog"], render: () => <><NavigationDemo section="navigation" /><ProductViewsDemo kind="settings" /></> },
  { id: "stapel", section: "shared", title: "Stapelbaum, Menü, Identität und Kartentabelle", description: "Sortierbarer Stapelbaum mit Zeilen, Kacheln und Unterstapel-Blatt, Tagesstand, Optionsmenü mit Löschdialog, Icon und Farbe eines Stapels sowie die Kartentabelle der Kartenverwaltung.", components: ["DeckOptionsMenu", "DeckDeleteDialog", "DeckTree", "DeckStatus", "DeckDone", "DeckStatusBar", "DeckPlayButton", "DeckSheetAnchor", "SubdeckToggle", "DeckAppearanceIcon"], wide: true, render: () => <><DecksDemo section="stapel" /><FoundationsDemo section="symbols" /><ProductViewsDemo kind="decks" /></> },
  { id: "charts", section: "fachmuster", title: "Kennzahlen und Heatmap", description: "Einzelne Kennzahl, Kennzahlkacheln, Kennzahlzeile und Lern-Heatmap.", components: ["StatTile", "StatPosters", "MetricRow", "StudyHeatmap"], wide: true, render: () => <><FoundationsDemo section="charts" /><DecksDemo section="charts" /></> },
  { id: "inhalt", section: "karten", title: "Kartendarstellung", description: "Kartenfläche der Verwaltungsvorschau mit Vorder- und Rückseite, die Auswahlliste von Karte und Quiz und der Tonspieler.", components: ["CardPresentationSurface", "NoteCardContent", "ChoiceOptionList", "CardSoundPlayer"], wide: true, render: () => <><ContentDemo section="inhalt" />{CHOICE_DEMOS.map((demo) => <ChoiceOptionListDemo key={demo.mode} {...demo} />)}<SoundPlayerDemo /></> },
  { id: "importbericht", section: "fachmuster", title: "Importbericht", description: "Hinweise zu einem Anki-Paket vor und nach der Übernahme, seine Notiztypen und übersprungene Zeilen im Textimport.", components: ["ImportNotices", "ImportNotetypes", "ImportStatus"], wide: true, render: ImportReportDemo },
  { id: "editor", section: "fachmuster", title: "Texteditor und Inhaltsbausteine", description: "Arbeitsleiste, Rich-Text-Toolbar in voller und schmaler Fassung und Inhaltsbausteine.", components: ["EditorToolbar", "EditorToolbarContext", "RichTextEditor", "NoteBlockControls"], wide: true, render: () => <><EditorToolbarDemo /><ContentDemo section="editor" /><NoteBlocksDemo /></> },
  { id: "bildverdeckung-editor", section: "fachmuster", title: "Bildverdeckungs-Editor", description: "Masken zeichnen, gruppieren und den Verdeckungsmodus wählen.", components: ["OcclusionEditor"], wide: true, render: OcclusionEditorDemo },
  { id: "andere-apps", section: "fachmuster", title: "Karten aus anderen Apps", description: "Schnellfenster für markierten Text und Auswahl für ein geteiltes Bild, nur in der installierten App.", components: ["QuickCardWindow", "SharedImageDialog"], render: QuickCardDemo },
  { id: "media", section: "fachmuster", title: "PDF-Vorschau", description: "PDF-Vorschau mit Textauswahl und Suche.", components: ["PdfDocumentViewer", "SourceFileName"], wide: true, render: () => <ContentDemo section="media" /> },
  { id: "icon-rollen", section: "icons", title: "Häufige Icon-Rollen", description: "Wiederkehrende Aktionen und ihre Lucide-Icons.", components: [], render: IconRolesDemo },
  { id: "brain-mascots", section: "icons", title: "Gehirn-Maskottchen und Motivation", description: "SVG-Maskottchen mit interaktiven Augen und täglicher Lernimpuls.", components: ["BrainMascot", "DailyMotivationWidget"], wide: true, render: () => <><Demo title="BrainMascot"><BrainMascot id="pastell-lernen" interactive /></Demo><Demo title="DailyMotivationWidget · „Dein Impuls“ als Plakat in Kachelhöhe"><div style={{ height: "29rem", maxWidth: "26rem" }}><DailyMotivationWidget now="2026-10-29T12:00:00Z" timeZone="Europe/Berlin" dayStartHour={3} /></div></Demo></> },
] satisfies Array<{ id: string; section: CatalogSectionId; title: string; description: string; components: string[]; wide?: boolean; render: () => React.ReactNode }>;

function ShowMoreDemo() {
  const [expanded, setExpanded] = useState(false);
  const items = ["Zusammenfassung lesen: Atmung", "Zusammenfassung lesen: Herz", "Neue Karten: Niere", "Neue Karten: Leber", "Neue Karten: Milz"];
  return <Demo title="ShowMoreButton · gekürzte Liste an Ort und Stelle aufklappen"><div className="grid gap-2"><ul id="show-more-demo" className="grid gap-1 core-body text-core-text">{(expanded ? items : items.slice(0, 3)).map((item) => <li key={item}>{item}</li>)}</ul><ShowMoreButton expanded={expanded} hiddenCount={items.length - 3} controls="show-more-demo" onToggle={() => setExpanded(!expanded)} /></div></Demo>;
}

const noteDemoField = (id: string, role: NoteField["role"], html: string): NoteField => ({ id, name: id, role, html });
const noteDemoContent = (fields: NoteField[], interaction: NoteContent["interaction"], speech: NoteContent["speech"] = []): NoteContent => ({ schemaVersion: 1, fields, interaction, speech, tags: [] });
const noteDemoReveal = (typed = false): NoteContent["interaction"] => ({ kind: "reveal", prompts: [{ key: "forward", name: "Vorwärts", instruction: "", questionFieldIds: ["Frage"], answerFieldIds: ["Antwort"], requires: null, typeInFieldId: typed ? "Antwort" : null }] });
function noteDemoAudio(seconds: number) {
  const samples = 8000 * seconds;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  for (const [offset, text] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) bytes.set(Array.from(text, (letter) => letter.charCodeAt(0)), offset);
  for (const [offset, value] of [[4, 36 + samples], [16, 16], [24, 8000], [28, 8000], [40, samples]]) view.setUint32(offset, value, true);
  for (const [offset, value] of [[20, 1], [22, 1], [32, 1], [34, 8]]) view.setUint16(offset, value, true);
  for (let index = 0; index < samples; index += 1) bytes[44 + index] = 128 + Math.round(20 * Math.sin(index * 2 * Math.PI * 440 / 8000));
  return `data:audio/wav;base64,${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""))}`;
}
const noteDemoTone = noteDemoAudio(1);
const noteDemoLongTone = noteDemoAudio(12);
const noteDemoImage = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="320" viewBox="0 0 600 320"><rect width="600" height="320" fill="#edf1f6"/><path d="M190 230C50 140 130 25 220 105C310 25 390 140 250 230Z" fill="#e28b68"/><rect x="390" y="110" width="100" height="80" rx="8" fill="#6f7e9e"/><text x="70" y="285" font-family="sans-serif" font-size="24" fill="#181d25">Herz · schematisches Beispiel</text></svg>')}`;
const noteDemoMasks: Extract<NoteContent["interaction"], { kind: "image-occlusion" }>["masks"] = [
  { id: "rect", ordinal: 1, shape: { kind: "rect", left: .18, top: .2, width: .24, height: .28, angle: 0 }, alwaysOccluded: false },
  { id: "ellipse", ordinal: 2, shape: { kind: "ellipse", left: .65, top: .34, width: .17, height: .25, angle: 0 }, alwaysOccluded: false },
  { id: "polygon", ordinal: 2, shape: { kind: "polygon", points: [[.1, .1], [.18, .1], [.14, .2]] }, alwaysOccluded: true },
  { id: "label", ordinal: 1, shape: { kind: "text", left: .18, top: .15, text: "Ziel", scale: 1, fontSize: null, angle: 0 }, alwaysOccluded: false },
];
const noteDemoLayout: NoteTypeSource = {
  id: "catalog-layout", ankiNotetypeId: "catalog", name: "Pokémon · Bilderkennung", translator: { id: "generic", version: 3 }, kind: 0, originalStockKind: 0,
  css: '.card{font-family:Georgia,serif;text-align:center;background:#f4f0e8;color:#252525}.nightMode .card{background:#202124;color:#f1f0ed}'
    + '.karte{max-width:26rem;margin:0 auto;padding:1rem;border:1px solid #e8e2d8;border-radius:1rem;background:#fffdf8}.nightMode .karte{background:#292a2c;border-color:#484640}'
    + '.meta{color:#77736d}.nr:not([data-generation="X"])::before{content:"#"}.name{font-size:1.5em;font-weight:650}'
    + '.typ{display:inline-block;padding:.1em .5em;border-radius:.5em;color:#fff;font-weight:700}.typ[data-typ="Wasser"]{background:#2c9be3}',
  fields: ["Name", "Nummer", "Generation", "Bild", "Typ"].map((name, ordinal) => ({ name, ordinal })),
  templates: [{
    name: "Bilderkennung", ordinal: 0, targetDeckId: null,
    front: '<div class="karte"><div class="meta"><span class="nr" data-generation="{{Generation}}">{{Nummer}}</span> · Generation {{Generation}}</div>{{Bild}}</div>',
    back: '{{FrontSide}}<hr id=answer><div class="name">{{Name}}</div>{{Typ}}',
  }],
  config: {},
};
/** Small everyday font, a light box without a dark counterpart and a pale red: what CoRe evens out by itself. */
const noteDemoReadableLayout: NoteTypeSource = {
  id: "catalog-layout-readable", ankiNotetypeId: "catalog-readable", name: "Klinik · Merksatz", translator: { id: "generic", version: 3 }, kind: 0, originalStockKind: 0,
  css: ".card{font-family:Arial;font-size:14px;color:#333;background:#fff}.merksatz{padding:6px;border-left:4px solid #e0b100;background:#fff8dc}.wichtig{color:#e57373;font-weight:700}",
  fields: ["Frage", "Antwort", "Bild", "Hinweis"].map((name, ordinal) => ({ name, ordinal })),
  templates: [{ name: "Karte 1", ordinal: 0, targetDeckId: null, front: '<div class="merksatz">{{Frage}}</div>{{Bild}}{{#Hinweis}}<br>{{hint:Hinweis}}{{/Hinweis}}', back: '{{FrontSide}}<hr id=answer><div class="wichtig">{{Antwort}}</div>' }],
  config: {},
};
const noteDemoVeiledLayout: NoteTypeSource = {
  id: "catalog-layout-veiled", ankiNotetypeId: "catalog-veiled", name: "Auswahl mit Warnbildern", translator: { id: "multiple-choice-for-anki", version: 3 }, kind: 0, originalStockKind: 0,
  css: ".card{font-size:20px}img.blur{filter:blur(15px)}", fields: [{ name: "Frage", ordinal: 0 }], templates: [{ name: "Karte 1", ordinal: 0, targetDeckId: null, front: "{{Frage}}", back: "{{Frage}}" }], config: {},
};
const noteDemoTypedCloze: NoteTypeSource = {
  id: "catalog-typed-cloze", ankiNotetypeId: "catalog-typed-cloze", name: "Lückentext mit Eingabe", translator: { id: "generic", version: 3 }, kind: 1, originalStockKind: 1,
  css: "", fields: [{ name: "Text", ordinal: 0 }],
  templates: [{ name: "Lückentext", ordinal: 0, targetDeckId: null, front: "{{cloze:Text}}{{type:cloze:Text}}", back: "{{cloze:Text}}{{type:cloze:Text}}" }], config: {},
};
const noteDemoLayouts = [noteDemoLayout, noteDemoReadableLayout, noteDemoVeiledLayout, noteDemoTypedCloze];
const noteDemoLayoutSource: NoteLayoutSource = { loadMediaText: async () => null, loadNoteTypeSource: async (id) => noteDemoLayouts.find((layout) => layout.id === id) ?? null, deckName: () => "Pokémon" };
const noteDemoCases = [
  { id: "roles", title: "Feldrollen · Frage und Antwort mit Trennlinie, Hinweise, Zusatz und Quellen", value: noteDemoContent([noteDemoField("Frage", "prompt", "Welches Hormon senkt den Blutzucker?"), noteDemoField("Antwort", "answer", "Insulin"), noteDemoField("Hinweis", "hint", "Es wird in den Betazellen gebildet."), noteDemoField("Zusatz", "extra", "Insulin fördert die Aufnahme von Glukose."), noteDemoField("Quelle", "source", '<a href="https://www.amboss.com/de">AMBOSS</a>'), noteDemoField("Intern", "note", "Dieses Feld erscheint nur im Editor.")], noteDemoReveal()) },
  { id: "cloze", title: "Lücken · Mehrfachnummern und Hinweise", value: noteDemoContent([noteDemoField("Text", "prompt", "{{c1,3::Insulin::Hinweis: Hormon}} senkt, {{c2::Glukagon}} hebt den Blutzucker.")], { kind: "cloze" }) },
  { id: "typed-cloze", title: "Lösung eintippen bei importierter Lücke", layout: noteDemoTypedCloze, value: noteDemoContent([{ id: "f0", name: "Text", role: "prompt", html: "Die Hauptstadt von Portugal ist {{c1::Lissabon}}." }], { kind: "cloze" }) },
  { id: "nested", title: "Lücken · Verschachtelung", value: noteDemoContent([noteDemoField("Text", "prompt", "{{c1::Das Herz hat {{c2::vier}} Hohlräume.}}")], { kind: "cloze" }) },
  { id: "cloze-math", title: "Lücke in Formel", value: noteDemoContent([noteDemoField("Text", "prompt", "\\(E = {{c1::m}}c^2\\)")], { kind: "cloze" }) },
  { id: "occlusion-all", title: "Bildverdeckung · Alle verdecken, eine erraten", value: noteDemoContent([noteDemoField("Frage", "prompt", "Welcher Bereich ist markiert?"), noteDemoField("Zusatz", "extra", "Die aktive Maske zeigt nach dem Aufdecken nur den Umriss.")], { kind: "image-occlusion", image: "herz.svg", mode: "hide-all-guess-one", masks: noteDemoMasks }) },
  { id: "occlusion-one", title: "Bildverdeckung · Eine verdecken", value: noteDemoContent([noteDemoField("Frage", "prompt", "Benenne den verdeckten Bereich.")], { kind: "image-occlusion", image: "herz.svg", mode: "hide-one-guess-one", masks: noteDemoMasks }) },
  { id: "typed", title: "Antwort eintippen", value: noteDemoContent([noteDemoField("Frage", "prompt", "Welches Organ pumpt das Blut?"), noteDemoField("Antwort", "answer", "Herz")], noteDemoReveal(true)) },
  ...(["single", "multiple", "kprim"] as const).map((mode) => ({ id: mode, title: mode === "single" ? "Single Choice" : mode === "multiple" ? "Multiple Choice" : "Kprim", value: noteDemoContent([noteDemoField("Frage", "prompt", "Welche Aussagen zum Herz-Kreislauf-System treffen zu?"), noteDemoField("Antwort", "answer", "Das Herz pumpt Blut. Blut transportiert Sauerstoff.")], { kind: "choice", mode, options: ["Das Herz pumpt Blut.", "Die Lunge produziert Blut.", "Blut transportiert Sauerstoff.", "Alle Gefäße des Körpers – Arterien, Venen und Kapillaren – haben identisch aufgebaute Wände mit gleicher Schichtdicke, gleichem Anteil an glatter Muskulatur und gleicher Elastizität, unabhängig von Druck und Lage im Kreislauf."].map((html, index) => ({ id: `o${index}`, html, correct: index === 0 || (mode !== "single" && index === 2) })) }) })),
  { id: "math", title: "Formeln · MathJax, Anki-LaTeX und sichtbarer Fehler", value: noteDemoContent([noteDemoField("Frage", "prompt", "Inline: \\(x^2 + y^2 = z^2\\). \\[\\frac{1}{2}\\] [latex]\\sqrt{2}[/latex] [$]\\alpha[/$]"), noteDemoField("Antwort", "answer", "Mit MathJax: \\(\\bbox[yellow]{\\frac{1}{4}}\\) Unvollständige Formel: \\(\\frac{1}{2\\)")], noteDemoReveal()) },
  { id: "choice-rich", title: "Auswahl mit Formel und Bild", value: noteDemoContent([noteDemoField("Frage", "prompt", "Wähle den Bruch mit dem schematischen Herz."), noteDemoField("Antwort", "answer", "Die erste Option zeigt den Bruch und das Bild.")], { kind: "choice", mode: "single", options: [{ id: "fraction", html: '\\(\\frac{1}{2}\\)<img src="herz.svg" alt="Schematisches Herz">', correct: true }, { id: "zero", html: "0", correct: false }] }) },
  { id: "rich-media", title: "Rich Text · Tabelle, Farbe, Audio und Video", value: noteDemoContent([noteDemoField("Frage", "prompt", '<p style="color:yellow">Kontrastangepasster gelber Text</p><table style="width:100%;border-collapse:collapse"><tr><td style="border:1px solid gray;padding:4px">Ein langer Begriff zur Prüfung schmaler Ansichten</td><td>Wert</td></tr></table><img src="herz.svg">[sound:ton.wav][sound:film.mp4]'), noteDemoField("Antwort", "answer", "Tabellen bleiben lokal scrollbar; Medien werden über aufgelöste URLs geladen.")], noteDemoReveal()) },
  { id: "tables", title: "Tabelle mit Zahlenspalte", value: noteDemoContent([noteDemoField("Frage", "prompt", "Welche Messwerte haben sich im zweiten Durchgang geändert?"), noteDemoField("Antwort", "answer", '<table><thead><tr><th>Messgröße</th><th>Vorher</th><th>Nachher</th><th>Einheit</th></tr></thead><tbody><tr><td>Temperatur</td><td>21,5</td><td>23,2</td><td>°C</td></tr><tr><td>Luftdruck</td><td>1013</td><td>1013</td><td>hPa</td></tr><tr><td>Relative Luftfeuchtigkeit</td><td>48</td><td>42</td><td>%</td></tr></tbody></table>')], noteDemoReveal()) },
  { id: "sounds", title: "Töne · mehrere, lange und fehlende Datei", value: noteDemoContent([noteDemoField("Frage", "prompt", "Ab wann hörst du einen dritten Herzton? [sound:lang.wav]"), noteDemoField("Antwort", "answer", "Kurz nach dem zweiten Ton. [sound:ton.wav] Diese Datei fehlt im Paket: [sound:fehlt.wav]")], noteDemoReveal()) },
  { id: "choice-veiled", title: "Auswahl mit unscharfen Warnbildern", layout: noteDemoVeiledLayout, value: noteDemoContent([noteDemoField("Frage", "prompt", "Welche Aufnahme zeigt das Herz?")], { kind: "choice", mode: "multiple", options: [{ id: "heart", html: 'Aufnahme 1<br><img class="blur" src="herz.svg" alt="Aufnahme 1">', correct: true }, { id: "none", html: "Keine der Aufnahmen", correct: false }] }) },
  { id: "original-readable", title: "Originallayout · kleine Schrift, heller Kasten und schwacher Kontrast angeglichen", layout: noteDemoReadableLayout, value: noteDemoContent(
    [["Frage", "prompt", "Welches Organ pumpt das Blut durch den Körper?"], ["Antwort", "answer", "Das Herz"], ["Bild", "prompt", '<img src="herz.svg" alt="Schematisches Herz">'], ["Hinweis", "hint", "Es liegt im Mediastinum."]]
      .map(([name, role, html], ordinal): NoteField => ({ id: `f${ordinal}`, name, role: role as NoteField["role"], html })),
    { kind: "reveal", prompts: [{ key: "anki-0", name: "Karte 1", instruction: "", questionFieldIds: ["f0", "f2"], answerFieldIds: ["f1"], requires: null, typeInFieldId: null }] },
  ) },
  { id: "original-layout", title: "Originallayout · Template und CSS eines importierten Stapels", layout: noteDemoLayout, value: noteDemoContent(
    [["Name", "answer", "Karpador"], ["Nummer", "prompt", "???"], ["Generation", "prompt", "X"], ["Bild", "prompt", '<img src="herz.svg">'], ["Typ", "answer", '<span class="typ" data-typ="Wasser">Wasser</span>']]
      .map(([name, role, html], ordinal): NoteField => ({ id: `f${ordinal}`, name, role: role as NoteField["role"], html })),
    { kind: "reveal", prompts: [{ key: "anki-0", name: "Bilderkennung", instruction: "", questionFieldIds: ["f1", "f2", "f3"], answerFieldIds: ["f0", "f4"], requires: null, typeInFieldId: null }] },
  ) },
  { id: "speech", title: "Vorlesen", value: noteDemoContent([noteDemoField("Frage", "prompt", "Herzinsuffizienz bezeichnet eine eingeschränkte Pumpfunktion des Herzens."), noteDemoField("Antwort", "answer", "Das Herz fördert zu wenig Blut für den Bedarf des Körpers.")], noteDemoReveal(), [{ fieldId: "Frage", language: "de-DE" }]) },
];
const notePromptLabel = (key: string) => ({ forward: "Vorwärts", reverse: "Rückwärts", choice: "Auswahl" } as Record<string, string>)[key] ?? key.replace(/^cloze:/, "Lücke ").replace(/^io:/, "Maske ");
const noteDemoGraphs = noteDemoCases.map((item) => {
  const graph = createNote({ id: `note-demo-${item.id}`, content: item.value, deckId: "catalog", createdAt: "2026-10-06T12:00:00.000Z" });
  return { ...item, graph: "layout" in item && item.layout ? { ...graph, note: { ...graph.note, translator: item.layout.translator, noteTypeSourceId: item.layout.id } } : graph };
});

function NoteDemo({ item, titled = true }: { item: typeof noteDemoGraphs[number]; titled?: boolean }) {
  const [revealed, setRevealed] = React.useState(false);
  const [generation, setGeneration] = React.useState(0);
  const [key, setKey] = React.useState(item.graph.cards[0].promptKey);
  const [surface, setSurface] = React.useState<"review" | "preview">("review");
  const card = item.graph.cards.find((candidate) => candidate.promptKey === key)!;
  return <article className="catalog-demo catalog-demo-wide" data-note-demo={item.id}>
    {titled ? <h4>{item.title}</h4> : null}
    <div className="catalog-demo-content grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <CoreSegmentedControl ariaLabel="Darstellung" value={surface} options={[{ value: "review", label: "Review" }, { value: "preview", label: "Vorschau" }]} onValueChange={(value) => { setSurface(value); setRevealed(false); }} />
        {item.graph.cards.length > 1 ? <CoreSelect ariaLabel="Abfrage" value={key} options={item.graph.cards.map((candidate) => ({ value: candidate.promptKey, label: notePromptLabel(candidate.promptKey) }))} onValueChange={(value) => { setKey(value); setRevealed(false); }} /> : null}
      </div>
      <NoteLayoutContext.Provider value={noteDemoLayoutSource}><NoteCardContent key={`${generation}:${key}`} note={item.graph.note} card={card} revealed={revealed} onReveal={() => setRevealed(true)} surface={surface} mediaUrls={{ "herz.svg": noteDemoImage, "ton.wav": noteDemoTone, "lang.wav": noteDemoLongTone, "film.mp4": "data:video/mp4;base64,AAAAJGZ0eXBpc29tAAACAGlzb21pc282aXNvMmF2YzFtcDQxAAACy21vb3YAAAB4bXZoZAEAAAAAAAAA5usLYwAAAADm6wtjAAAD6AAAAAAAAAAhAAEAAAEAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIAAAIjdHJhawAAAGh0a2hkAQAAAwAAAADm6wtjAAAAAObrC2MAAAABAAAAAAAAAAAAAAAhAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAQAAAAACgAAAAWgAAAAABs21kaWEAAAAsbWRoZAEAAAAAAAAA5usLYwAAAADm6wtjAAB1MAAAAAAAAAAhVcQAAAAAAC1oZGxyAAAAAAAAAAB2aWRlAAAAAAAAAAAAAAAAVmlkZW9IYW5kbGVyAAAAAVJtaW5mAAAAFHZtaGQAAAABAAAAAAAAAAAAAAAlZGluZgAAAB1kcmVmAAAAAAAAAAEAAAANdXJsIAAAAAEAAAABEXN0YmwAAAAQc3RzYwAAAAAAAAAAAAAAEHN0dHMAAAAAAAAAAAAAABRzdHN6AAAAAAAAAAAAAAAAAAAAEHN0Y28AAAAAAAAAAAAAAMVzdHNkAAAAAAAAAAEAAAC1YXZjMQAAAAAAAAABAAAAAQAAAAAAAAAAAAAAAACgAFoASAAAAEgAAAAAAAAAAQtBVkMxIENvZGluZwAAAAAAAAAAAAAAAAAAAAAAAAAAABj//wAAABBwYXNwAAAAAQAAAAEAAAAUYnRydAAAAAAAAAAAAAAAAAAAAChhdmNDAULADP/hABFnQsAMjGgo15JqDAwMDwiEagEABGjOPIAAAAATY29scm5jbHgABgAGAAYAAAAAKG12ZXgAAAAgdHJleAAAAAAAAAABAAAAAQAAAAAAAAAAAAAAAAAAAGhtb29mAAAAEG1maGQAAAAAAAAAAQAAAFB0cmFmAAAAFHRmaGQAAgAgAAAAAQEBAAAAAAAUdGZkdAEAAAAAAAAAAAAAAAAAACB0cnVuAQADBQAAAAEAAABwAgAAAAAAA+cAAAH+AAACBm1kYXQAAAH6ZbgABAQ///4IooABb3k5OTk5OTk5OTrrrrrrrrrrr/4yhxiOANraTfkFrf64Jvrz25kwBEjl99pNlbtyIPr0+dqgeM8AMxs2SY+AbshrpgNlt3gsLfDI0Th9v4xzwGh9YOLTSf/yDWnISdadTOPCqiaOwRf4DADCPKbh8BOLwABAGjVrRvE23+VDaNeF60jxESQx2vegj0UxKTYRTf6Z0epuBUBttNIQvf9YURMZwBXNMmbU3xmWB/+X71LFKtVPqhZPCb1DBGOZdb4YWdggzxfABjZW9LvwS3fOnbUVs3p/PnVzt2EI5+7cxLQ69GlLSDkRjBe2ai0f6zKCW5N82lIV8//FQEYvgCRk02PPL9ACZZuwWFvsbOmlmZme8KF7vCp51p/5RE4p9b/DmR0T9BCyQrz/gbp8EEojkbmj0TG9vPAHjbkPf6uuvpmI/+H4Bj6e6/e+Gkdksv9P+SbYf8JZUlMP9L11z62OSfzv+8O9ikX/bx4pn+YUP/4S7rjX0TWj66U2/y5vW7JF+9/XikP+EsIXJBUoZrv/AfXSGq/bBF/+Ep/dn8J9ZOMLEh7PSJP7f/oF0/+Ery1nD6tq2Ob+t7/wrz+UzC2pd2tNL3//1b//h7L2+yS/35jXf+7/XXXXXXXXXfff/8f4IIHBAgtl999999999+AAAABMbWZyYQAAADR0ZnJhAQAAAAAAAAEAAAA/AAAAAQAAAAAAAAAAAAAAAAAAAu8AAAABAAAAAQAAAAEAAAAQbWZybwAAAAAAAABM" }} /></NoteLayoutContext.Provider>
      <div className="flex flex-wrap gap-3"><ActionButton variant="primary" disabled={revealed} onClick={() => setRevealed(true)}>Aufdecken</ActionButton><ActionButton variant="secondary" onClick={() => { setRevealed(false); setGeneration((value) => value + 1); }}>Zurücksetzen</ActionButton></div>
    </div>
  </article>;
}

export function NoteCaseDemo({ id }: { id: string }) {
  return <NoteDemo item={noteDemoGraphs.find((item) => item.id === id)!} titled={false} />;
}

export const NOTE_CASE_TITLES: Record<string, string> = Object.fromEntries(noteDemoCases.map((item) => [item.id, item.title]));
