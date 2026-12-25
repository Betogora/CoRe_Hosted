import React from "react";
import { createViewRoute } from "../appNavigation.ts";
import type { Deck } from "#core/coreTypes.ts";
import type { DeckLearningSettingsDraft } from "#core/settingsDraft.ts";
import { SettingsSaveBar } from "../ui/SettingsSaveBar.tsx";
import { prepareCardScripts } from "../cardScripts.ts";
import { useAppServices } from "../useAppServices.ts";
import { useWorkspaceStore, useWorkspaceValue } from "../useWorkspaceStore.ts";
import type { VariantSupply } from "#data/variantSupply.ts";
import { DeckSettingsScreen } from "./DeckSettingsScreen.tsx";

export function DeckSettingsScreenWiring() {
  const { navigation, settings, clock, deckCommands, variantBatch, hydration: workspaceHydrationService } = useAppServices();
  const workspaceStore = useWorkspaceStore();
  const decks = useWorkspaceValue((snapshot) => snapshot.state?.decks);
  const { deckSettings, focusedDeckId, getCurrentRoute, navigateToRoute, navigateToView } = navigation;
  const offlineDeck = useWorkspaceValue((snapshot) => deckSettings ? snapshot.offlineDecks[deckSettings.deckId] ?? null : null);
  const [focusedDeckBodyCache, setFocusedDeckBodyCache] = React.useState<{ total: number; cached: number; downloaded: number } | null>(null);
  const deckId = deckSettings?.deckId;
  React.useEffect(() => {
    if (!deckId) return undefined;
    let active = true;
    void deckCommands.getDeckBodyCache(deckId).then((summary) => {
      if (active) setFocusedDeckBodyCache(summary);
    });
    return () => { active = false; };
  }, [deckCommands, deckId, offlineDeck]);
  const [cardsWithoutVariant, setCardsWithoutVariant] = React.useState<number | null>(null);
  const [dueSupply, setDueSupply] = React.useState<VariantSupply | null>(null);
  const { count, countWithoutVariant, loadSupply, running: variantsRunning } = variantBatch;
  const countOlder = React.useCallback(async (deck: Deck, signal: AbortSignal) => (await count(deck, { mode: "refresh" }, signal)).cardIds.length, [count]);
  // The dialog stays open after saving, and subdecks count with their own settings.
  const variantSettings = decks?.map(({ deckSettings: { coreMode, variantThresholdDays, maxActiveVariantsPerCard } }) => [coreMode, variantThresholdDays, maxActiveVariantsPerCard].join()).join(";");
  React.useEffect(() => {
    setCardsWithoutVariant(null);
    setDueSupply(null);
    const deck = workspaceStore.get().state?.decks.find((candidate) => candidate.id === deckId);
    if (!deck || variantsRunning) return undefined;
    let active = true;
    void countWithoutVariant(deck).then((count) => { if (active) setCardsWithoutVariant(count); }, () => undefined);
    void loadSupply(deck.id).then((supply) => { if (active) setDueSupply(supply); }, () => undefined);
    return () => { active = false; };
  }, [countWithoutVariant, deckId, loadSupply, variantSettings, variantsRunning, workspaceStore]);
  if (!deckSettings || !decks) return null;
  return (
    <DeckSettingsScreen
      section={deckSettings.section}
      onSelectSection={(section) => settings.selectSettingsOverlay({ deckSettings: { deckId: deckSettings.deckId, section } })}
      deck={decks.find((deck) => deck.id === deckSettings.deckId) ?? null}
      decks={decks}
      learningProfiles={clock.globalSchedulerPreferences.learningProfiles}
      onSaveSettings={deckCommands.saveDeckSettings}
      onApplyLearningProfile={(deckId, learning: DeckLearningSettingsDraft) => deckCommands.saveDeckLearningSettings(deckId, learning)}
      onSaveLearningProfiles={deckCommands.saveLearningProfiles}
      onDraftStateChange={settings.handleSettingsDraftStateChange}
      onRequestContextAction={settings.requestSettingsContextAction}
      onCreateSubdeck={(parentDeckId = "") => navigateToView("lernen", {
        focusedDeckId: parentDeckId || focusedDeckId,
        deckCreationParentId: parentDeckId || "",
      })}
      onDeleteDeck={async (deckId) => {
        const result = await deckCommands.deleteDeck(deckId);
        if (result) settings.leaveDeckSettings(() => {
          const current = getCurrentRoute();
          const deleted = new Set(result.deletedDeckIds);
          navigateToRoute(current.mode === "study"
            ? createViewRoute("lernen")
            : createViewRoute(current.viewId, { ...current, deckSettings: undefined, ...(current.focusedDeckId && deleted.has(current.focusedDeckId) ? { focusedDeckId: undefined, selectedCardId: undefined } : {}) }), { replace: true });
        });
        return result;
      }}
      onSelectDeck={(deckId) => settings.selectSettingsOverlay({ deckSettings: { deckId, section: deckSettings.section } })}
      onOpenGlobalSettings={getCurrentRoute().mode === "study" ? undefined : settings.returnToSettings}
      variantGeneration={workspaceHydrationService ? { start: variantBatch.start, running: variantBatch.running, cardsWithoutVariant, dueSupply, countOlder } : undefined}
      offlineDeck={offlineDeck}
      bodyCache={focusedDeckBodyCache}
      onDownloadDeck={workspaceHydrationService ? (id) => {
        prepareCardScripts();
        return deckCommands.downloadDeck(id);
      } : undefined}
      onRemoveDeckDownload={workspaceHydrationService ? deckCommands.removeDeckDownload : undefined}
      onClose={settings.closeSettings}
      footer={settings.settingsDraftOpen ? (
        <SettingsSaveBar
          {...settings.saveBar}
          mode={decks.some((deck) => deck.parentDeckId === deckSettings.deckId) ? "deck-tree" : "deck"}
        />
      ) : null}
    />
  );
}
