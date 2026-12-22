import { createDefaultDeckSettings } from "#core/coreModel.ts";
import type { CoreMode, Deck, ExamDailyTask, ExamPlanningSettings, LearningProfileTemplate, SavedCardSearch } from "#core/coreTypes.ts";
import { collectDeckTreeIds, createWorkspaceDeck, updateDeckTreePlacement } from "#core/coreWorkspace.ts";
import { getGlobalSchedulerPreferences, normalizeLearningProfileSource, normalizeLearningSettings, withGlobalSchedulerPreferences, type LearningSettingsInput } from "#core/deckSettings.ts";
import { validateExamPlanningSettings } from "#core/examPlanSettings.ts";
import { applyGlobalLearningDefaultsToDeck, createGlobalDefaultDeckSettings } from "#core/globalLearningDefaults.ts";
import type { WorkspaceRepository } from "./workspaceRepository.ts";
import { getLearningTimeZone } from "#core/learningDay.ts";
import { createDeckLibraryModel } from "#core/libraryModel.ts";
import { updateDeckNewCardLimitForDate } from "#core/reviewService.ts";
import { applyDeckSettingsDraftChanges, createDeckSettingsDraft, normalizeDeckSettingsDraft, type DeckSettingsDraft, type GeneralSettingsDraft, type GlobalCardSettingsDraft } from "#core/settingsDraft.ts";
import { setDeckExpanded } from "#core/uiPreferences.ts";
import type { WorkspaceHydrationService } from "./workspaceHydrationService.ts";
import type { WorkspaceStore } from "./workspaceStore.ts";

export type DeckSettingsSaveScope = "deck" | "deck-tree";
export type GlobalLearningSettingsSaveScope = "all-decks" | "new-decks";
type RefreshOptions = { preserveCardPages?: boolean };
type CreateDeckInput = Parameters<typeof createWorkspaceDeck>[1];

export interface DeckCommandsContext {
  store: WorkspaceStore;
  repository: WorkspaceRepository;
  /** The service follows the media store, which arrives after the workspace opened. */
  hydration: () => WorkspaceHydrationService | null;
  /** Without `preserveCardPages` it empties the card pages. */
  refresh: (options?: RefreshOptions) => unknown;
  requestSync: () => void;
  syncNow: () => Promise<unknown>;
  updateStudyDecks: (update: (decks: Deck[] | null) => Deck[] | null) => void;
}

export type DeckCommands = ReturnType<typeof createDeckCommands>;

function withDeckLearningSettings(deck: Deck, settings: LearningSettingsInput): Deck {
  const normalized = normalizeLearningSettings(settings);
  const variantThresholdDays = settings.variantThresholdDays == null ? undefined : Number(settings.variantThresholdDays);
  const maxActiveVariantsPerCard = settings.maxActiveVariantsPerCard == null ? undefined : Number(settings.maxActiveVariantsPerCard);
  const nextDeckSettings = createDefaultDeckSettings({
    ...deck.deckSettings,
    ...normalized,
    learningProfileSource: normalizeLearningProfileSource(settings.learningProfileSource),
    coreMode: settings.coreMode === "on" || settings.coreMode === "off" ? settings.coreMode : deck.deckSettings.coreMode,
    ...(Number.isFinite(variantThresholdDays) ? { variantThresholdDays } : {}),
    ...(Number.isFinite(maxActiveVariantsPerCard) ? { maxActiveVariantsPerCard } : {}),
    ...(settings.newCardsPerDay !== undefined && settings.newCardsPerDay !== deck.deckSettings.newCardsPerDay
      ? { newCardsTodayOverride: null }
      : {}),
  });

  return {
    ...deck,
    deckSettings: nextDeckSettings,
    updatedAt: new Date().toISOString(),
  };
}

export function createDeckCommands({ store, repository, hydration, refresh, requestSync, syncNow, updateStudyDecks }: DeckCommandsContext) {
  function runRepositoryMutation<T>(mutation: (current: WorkspaceRepository) => T, refreshOptions?: RefreshOptions): T {
    const result = mutation(repository);
    refresh(refreshOptions);
    requestSync();
    return result;
  }

  function synchronizeStudyDeckMetadata(savedDecks: Deck[]) {
    const metadataById = new Map(savedDecks.map(({ cards: _cards, reviewEvents: _reviewEvents, ...metadata }) => [metadata.id, metadata]));
    updateStudyDecks((current) => current?.map((deck) => {
      const metadata = metadataById.get(deck.id);
      return metadata ? { ...deck, ...metadata } : deck;
    }) ?? current);
  }

  function createDeck(input: CreateDeckInput = {}) {
    const state = store.get().state;
    const created = state ? createWorkspaceDeck(state.decks, {
      ...input,
      deckSettings: createGlobalDefaultDeckSettings(getGlobalSchedulerPreferences(state.profile), input.deckSettings),
    }) : null;
    return created ? runRepositoryMutation((current) => current.saveDeckMetadata([created])[0] ?? null) : null;
  }

  function updateDeck(deckId: string, updater: (deck: Deck) => Deck) {
    const deck = store.get().state?.decks.find((candidate) => candidate.id === deckId);
    const saved = deck ? runRepositoryMutation((current) => current.saveDeckMetadata([updater(deck)])[0] ?? null) : null;
    if (saved) synchronizeStudyDeckMetadata([saved]);
    return saved;
  }

  /** `now` is the learning time. */
  function addAdditionalNewCards(deckId: string, requestedCount: number, now: string): { ok: true; deck: Deck } | { ok: false; message: string } {
    const currentState = store.get().state!;
    const currentPreferences = getGlobalSchedulerPreferences(currentState.profile);
    const currentTimeZone = getLearningTimeZone(currentState.profile);
    const currentPlan = createDeckLibraryModel(currentState.decks, {
      now,
      dayStartHour: currentPreferences.dayStartHour,
      learnAheadMinutes: currentPreferences.learnAheadMinutes,
      timeZone: currentTimeZone,
      deckSummaries: store.get().deckSummaries,
    }).dailyLearningPlan;
    const session = currentPlan.sessions.find((candidate) => candidate.deckId === deckId) ?? null;
    const additionalCount = Math.min(
      Math.max(0, Math.floor(Number(requestedCount) || 0)),
      session?.additionalNewCount ?? 0,
    );

    if (currentPlan.status !== "achieved" || !session || additionalCount === 0) {
      return { ok: false, message: "Für diesen Stapel sind keine zusätzlichen neuen Karten verfügbar." };
    }

    const deck = store.get().state?.decks.find((candidate) => candidate.id === deckId);
    const updatedDeck = deck ? updateDeck(deckId, (current) => updateDeckNewCardLimitForDate(
      current,
      Math.max(session.effectiveNewLimit, session.introducedTodayCount) + additionalCount,
      { dateKey: currentPlan.dateKey, updatedAt: new Date().toISOString() },
    )) : null;
    if (!updatedDeck) return { ok: false, message: "Die zusätzlichen Karten konnten nicht gespeichert werden." };
    return { ok: true, deck: updatedDeck };
  }

  async function deleteDeck(deckId: string) {
    const result = await repository.deleteDeckTree(deckId);
    if (!result) return null;
    refresh();
    requestSync();
    return result;
  }

  function moveDeck(deckId: string, parentDeckId: string | null = null) {
    const state = store.get().state;
    if (!state) return null;
    const result = updateDeckTreePlacement(state, { deckId, parentDeckId, changeType: "deck_moved", reason: parentDeckId ? "Stapel als Unterstapel verschoben" : "Stapel auf Hauptebene verschoben" });
    if (!result) return null;
    if (result.ok && result.updatedDecks.length) runRepositoryMutation((current) => current.saveDeckMetadata(result.updatedDecks));
    return result;
  }

  function setDeckCoreMode(deckId: string, coreMode: CoreMode) {
    return runRepositoryMutation((current) => current.updateDeckSettings(deckId, { coreMode }));
  }

  function saveDeckLearningSettings(
    deckId: string,
    settings: LearningSettingsInput = {},
  ) {
    return updateDeck(deckId, (deck) => withDeckLearningSettings(deck, settings));
  }

  function saveDeckSettings(deckId: string, input: DeckSettingsDraft, scope: DeckSettingsSaveScope, baseline: DeckSettingsDraft) {
    const currentState = store.get().state;
    if (!currentState) return null;
    const draft = normalizeDeckSettingsDraft(input);
    const placement = updateDeckTreePlacement(currentState, {
      deckId,
      name: draft.name,
      changeType: "deck_settings_saved",
      reason: "Stapeleinstellungen gespeichert",
    });
    if (!placement.ok || !placement.deck) return placement;

    const placedDecks = placement.nextDecks ?? currentState.decks;
    const treeDeckIds = scope === "deck-tree"
      ? collectDeckTreeIds(placedDecks, deckId)
      : new Set([deckId, ...placement.changedDeckIds]);
    const updatedDecks = placedDecks
      .filter((candidate) => treeDeckIds.has(candidate.id))
      .map((candidate) => {
        if (candidate.id !== deckId && scope === "deck") return candidate;
        const candidateDraft = candidate.id === deckId
          ? draft
          : applyDeckSettingsDraftChanges(baseline, draft, createDeckSettingsDraft(candidate), { source: deckId, target: candidate.id });
        const learningDeck = withDeckLearningSettings(candidate, candidateDraft.learning);
        return { ...learningDeck, deckSettings: createDefaultDeckSettings({ ...learningDeck.deckSettings, appearance: candidateDraft.appearance }) };
      });
    const savedDecks = runRepositoryMutation((current) => current.saveDeckMetadata(updatedDecks), { preserveCardPages: true });
    synchronizeStudyDeckMetadata(savedDecks);
    const savedDeck = savedDecks.find((candidate) => candidate.id === deckId) ?? null;
    return {
      ...placement,
      ok: Boolean(savedDeck),
      error: savedDeck ? null : "Die Stapeleinstellungen konnten nicht gespeichert werden.",
      deck: savedDeck,
      updatedDecks: savedDecks,
      changedDeckIds: savedDecks.map((candidate) => candidate.id),
    };
  }

  function saveLearningProfiles(learningProfiles: LearningProfileTemplate[]) {
    const state = store.get().state;
    if (!state) return null;
    return runRepositoryMutation((current) => current.patchProfile({ schedulerPreferences: { learningProfiles } }));
  }

  function saveGeneralSettings(draft: GeneralSettingsDraft) {
    const currentState = store.get().state;
    if (!currentState) return null;
    const syncIntervalChanged = currentState.profile.uiPreferences.syncIntervalMinutes !== draft.syncIntervalMinutes;
    const saved = runRepositoryMutation((current) => current.patchProfile({ displayName: draft.displayName, uiPreferences: { syncIntervalMinutes: draft.syncIntervalMinutes } }));
    if (saved && syncIntervalChanged) void syncNow().catch(() => undefined);
    return saved;
  }

  function saveGlobalCardSettings(draft: GlobalCardSettingsDraft, scope: GlobalLearningSettingsSaveScope) {
    const currentState = store.get().state;
    if (!currentState) return null;
    let updatedDecks: Deck[] = [];
    const saved = runRepositoryMutation((current) => {
      const savedProfile = current.patchProfile({
        uiPreferences: { flagNames: draft.flagNames },
        schedulerPreferences: {
          dayStartHour: draft.dayStartHour,
          learnAheadMinutes: draft.learnAheadMinutes,
          leechThreshold: draft.leechThreshold,
          easyDays: draft.easyDays,
          defaultLearningSettings: draft.learning,
        },
      });
      if (scope === "all-decks") {
        updatedDecks = current.saveDeckMetadata(currentState.decks.map((deck) => applyGlobalLearningDefaultsToDeck(deck, getGlobalSchedulerPreferences(savedProfile))));
      }
      return savedProfile;
    }, { preserveCardPages: true });
    if (updatedDecks.length > 0) synchronizeStudyDeckMetadata(updatedDecks);
    return saved;
  }

  async function saveExamPlanning(settings: ExamPlanningSettings) {
    const currentState = store.get().state;
    const saved = currentState
      ? runRepositoryMutation((current) => current.patchProfile({ schedulerPreferences: { examPlanning: validateExamPlanningSettings(settings) } }), { preserveCardPages: true })
      : null;
    if (!saved) throw new Error("Die Prüfungsplanung konnte nicht gespeichert werden.");
  }

  async function saveExamTasks(dailyTasks: ExamDailyTask[]) {
    const latest = store.get().state;
    if (!latest) throw new Error("Die Prüfungsplanung ist noch nicht bereit.");
    const { withExamDailyTasks } = await import("#core/examDailyTasks.ts");
    await saveExamPlanning(withExamDailyTasks(getGlobalSchedulerPreferences(latest.profile).examPlanning, dailyTasks));
  }

  function saveDeckExpansion(deckId: string, expanded: boolean) {
    const currentState = store.get().state;
    if (!currentState) return null;
    return runRepositoryMutation((current) => current.patchProfile((profile) => ({
      uiPreferences: { learnCollapsedDeckIds: setDeckExpanded(profile.uiPreferences, deckId, expanded).learnCollapsedDeckIds },
    })), { preserveCardPages: true });
  }

  function saveSearches(searches: SavedCardSearch[]) {
    const currentState = store.get().state;
    if (!currentState) return null;
    // patchProfile normalizes the preferences (limit, lengths, duplicate ids).
    return runRepositoryMutation((current) => current.patchProfile({ uiPreferences: { savedSearches: searches } }), { preserveCardPages: true });
  }

  function saveDashboardPins(deckIds: string[]) {
    const currentState = store.get().state;
    if (!currentState) return null;
    return runRepositoryMutation((current) => current.patchProfile({ uiPreferences: { dashboardPinnedDeckIds: deckIds } }), { preserveCardPages: true });
  }

  /** A deck counts once per learning day; a repeated start changes nothing. */
  function recordDashboardStudyDay(deckId: string, day: string) {
    if (store.get().state?.profile.uiPreferences.dashboardStudyDays.some((entry) => entry.deckId === deckId && entry.day === day) !== false) return null;
    return runRepositoryMutation((current) => current.patchProfile(({ uiPreferences: { dashboardStudyDays } }) => (
      dashboardStudyDays.some((entry) => entry.deckId === deckId && entry.day === day) ? null : { uiPreferences: { dashboardStudyDays: [...dashboardStudyDays, { deckId, day }] } }
    )), { preserveCardPages: true });
  }

  async function downloadDeck(deckId: string) {
    const service = hydration();
    if (!service) throw new Error("Die Kartenablage ist noch nicht bereit.");
    const showDownload = async () => {
      const record = await repository.getOfflineDeck(deckId);
      if (record) store.set((current) => ({ offlineDecks: { ...current.offlineDecks, [deckId]: record } }));
    };
    await service.downloadDeck(deckId, () => { void showDownload(); });
    await showDownload();
  }

  async function removeDeckDownload(deckId: string) {
    const service = hydration();
    if (!service) throw new Error("Die Kartenablage ist noch nicht bereit.");
    await service.removeDeckDownload(deckId);
    store.set((current) => ({ offlineDecks: Object.fromEntries(Object.entries(current.offlineDecks).filter(([id]) => id !== deckId)) }));
  }

  return {
    getDeckBodyCache: (deckId: string) => repository.getDeckBodyResidencySummary(deckId),
    downloadDeck,
    removeDeckDownload,
    createDeck,
    updateDeck,
    addAdditionalNewCards,
    deleteDeck,
    moveDeck,
    setDeckCoreMode,
    saveDeckLearningSettings,
    saveDeckSettings,
    saveLearningProfiles,
    saveGeneralSettings,
    saveGlobalCardSettings,
    saveExamPlanning,
    saveExamTasks,
    saveDeckExpansion,
    saveSearches,
    saveDashboardPins,
    recordDashboardStudyDay,
  };
}
