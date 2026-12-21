import React from "react";
import { createStudyRoute, createViewRoute, settingsSectionGroup, type AppRoute, type DeckSettingsOverlay, type DeckSettingsSection, type SettingsSection } from "./appNavigation.ts";
import type { SettingsDraftGuard, SettingsSaveScope } from "./appScreenProps.ts";
import { modalHistory } from "./modalHistory.ts";
import type { useNavigationGuard } from "./useNavigationGuard.ts";

type SettingsOverlay = { settingsSection?: SettingsSection; deckSettings?: DeckSettingsOverlay };
type SettingsNavigation = Pick<ReturnType<typeof useNavigationGuard>, "settingsSection" | "deckSettings" | "navigateToRoute" | "getCurrentRoute" | "leaveCardDraft">;

function settingsOverlayKey(route: SettingsOverlay): string | null {
  if (route.deckSettings) return `deck:${route.deckSettings.deckId}`;
  return route.settingsSection ? `settings:${settingsSectionGroup(route.settingsSection)}` : null;
}

function withSettingsOverlay(route: AppRoute, overlay: SettingsOverlay): AppRoute {
  if (route.mode === "study") return createStudyRoute(route.deckId, { returnContext: route.returnContext, deckSettings: overlay.deckSettings });
  const focusedDeckId = !route.deckContent && (route.viewId === "lernen" || route.viewId === "kartenstapel") ? overlay.deckSettings?.deckId : undefined;
  return createViewRoute(route.viewId, {
    ...route,
    ...(focusedDeckId ? { focusedDeckId } : {}),
    settingsSection: overlay.settingsSection,
    deckSettings: overlay.deckSettings,
  });
}

export function useSettingsOverlay({ settingsSection, deckSettings, navigateToRoute, getCurrentRoute, leaveCardDraft }: SettingsNavigation) {
  const settingsDraftGuardRef = React.useRef<SettingsDraftGuard | null>(null);
  const settingsOverlayKeyRef = React.useRef<string | null>(null);
  const settingsHistoryPushedRef = React.useRef(false);
  /** The open deck dialog has its own history entry directly above the settings it was opened from. */
  const deckEntryAboveSettingsRef = React.useRef(false);
  const [settingsDraftOpen, setSettingsDraftOpen] = React.useState(false);
  const [settingsNavigationBlocked, setSettingsNavigationBlocked] = React.useState(false);
  const [savingSettingsDraft, setSavingSettingsDraft] = React.useState<SettingsSaveScope | "global" | null>(null);
  const [settingsSaveFailed, setSettingsSaveFailed] = React.useState(false);

  const settingsOverlay = settingsOverlayKey({ settingsSection: settingsSection ?? undefined, deckSettings: deckSettings ?? undefined });
  settingsOverlayKeyRef.current = settingsOverlay;
  React.useEffect(() => {
    // The deck flag outlives the settings below it, so going forward again still finds the deck above them.
    if (settingsOverlay) return;
    settingsHistoryPushedRef.current = false;
    deckEntryAboveSettingsRef.current = false;
  }, [settingsOverlay]);

  /** With a settings draft open only a change within its dialog passes; undefined while no draft is open. */
  const blocksNavigation = React.useCallback((route: AppRoute) => {
    if (!settingsDraftGuardRef.current) return undefined;
    const openOverlay = settingsOverlayKeyRef.current;
    if (openOverlay && settingsOverlayKey(route) === openOverlay) {
      setSettingsNavigationBlocked(false);
      return false;
    }
    setSettingsNavigationBlocked(true);
    return true;
  }, []);

  const openSettingsOverlay = React.useCallback((overlay: SettingsOverlay) => {
    const current = getCurrentRoute();
    // A deck opened from settings this app pushed gets its own entry, so going back returns to the settings instead of leaving them.
    const aboveSettings = Boolean(overlay.deckSettings && current.mode === "view" && current.settingsSection && settingsHistoryPushedRef.current);
    const replace = Boolean(settingsOverlayKey(current)) && !aboveSettings;
    const base = current.mode === "view" ? createViewRoute(current.viewId, { ...current, selectedCardId: undefined, cardEditorReturnContext: undefined }) : current;
    const open = () => {
      const opened = navigateToRoute(withSettingsOverlay(base, overlay), { replace });
      if (aboveSettings) deckEntryAboveSettingsRef.current = Boolean(opened.deckSettings);
      else if (!replace && settingsOverlayKey(opened)) settingsHistoryPushedRef.current = true;
    };
    if (current.mode === "view" && current.selectedCardId) leaveCardDraft(open);
    else open();
  }, [getCurrentRoute, leaveCardDraft, navigateToRoute]);

  const openSettings = React.useCallback((section: SettingsSection) => openSettingsOverlay({ settingsSection: section }), [openSettingsOverlay]);
  const openDeckSettings = React.useCallback((deckId: string, section: DeckSettingsSection = "start") => openSettingsOverlay({ deckSettings: { deckId, section } }), [openSettingsOverlay]);

  const selectSettingsOverlay = React.useCallback((overlay: SettingsOverlay) => {
    navigateToRoute(withSettingsOverlay(getCurrentRoute(), overlay), { replace: true });
  }, [getCurrentRoute, navigateToRoute]);

  const closeSettings = React.useCallback(() => {
    if (settingsDraftGuardRef.current) {
      setSettingsNavigationBlocked(true);
      return;
    }
    const current = getCurrentRoute();
    // Closing a deck dialog keeps that deck as focus, so it replaces the entry instead of going back; above the
    // settings both entries go, or going back would reopen the settings.
    if (settingsHistoryPushedRef.current && (!current.deckSettings || deckEntryAboveSettingsRef.current)) {
      settingsHistoryPushedRef.current = false;
      modalHistory.go(current.deckSettings ? -2 : -1);
      return;
    }
    navigateToRoute(withSettingsOverlay(current, {}), { replace: true });
  }, [getCurrentRoute, navigateToRoute]);

  /** From a deck dialog to the single-deck area of the settings: back to the entry below, or in place of the deck dialog. */
  const returnToSettings = React.useCallback(() => {
    if (deckEntryAboveSettingsRef.current) modalHistory.go(-1);
    else navigateToRoute(withSettingsOverlay(getCurrentRoute(), { settingsSection: "stapel" }), { replace: true });
  }, [getCurrentRoute, navigateToRoute]);

  /** Leaves a deck dialog whose deck is gone; `then` adjusts the route that remains. Above the settings both entries go,
   * as when closing, so neither the settings nor the deck can come back. */
  const leaveDeckSettings = React.useCallback((then: () => void) => {
    if (!deckEntryAboveSettingsRef.current) {
      then();
      return;
    }
    window.addEventListener("popstate", then, { once: true });
    modalHistory.go(-2);
  }, []);

  const handleSettingsDraftStateChange = React.useCallback((guard: SettingsDraftGuard | null) => {
    settingsDraftGuardRef.current = guard;
    setSettingsDraftOpen(Boolean(guard));
    if (!guard) {
      setSettingsNavigationBlocked(false);
      setSettingsSaveFailed(false);
    }
  }, []);

  const requestSettingsContextAction = React.useCallback(<T>(action: () => T): T | undefined => {
    if (settingsDraftGuardRef.current) {
      setSettingsNavigationBlocked(true);
      return undefined;
    }
    return action();
  }, []);

  async function saveSettingsDraft(scope?: SettingsSaveScope) {
    const guard = settingsDraftGuardRef.current;
    if (!guard) return;
    setSavingSettingsDraft(scope ?? "global");
    setSettingsSaveFailed(false);
    try {
      const outcome = await guard.save(scope).catch(() => "failed" as const);
      if (outcome !== "saved") {
        setSettingsSaveFailed(outcome === "failed");
        return;
      }
      settingsDraftGuardRef.current = null;
      setSettingsDraftOpen(false);
      setSettingsNavigationBlocked(false);
    } finally {
      setSavingSettingsDraft(null);
    }
  }

  function discardSettingsDraft() {
    const guard = settingsDraftGuardRef.current;
    if (!guard || savingSettingsDraft !== null) return;
    guard.discard();
    settingsDraftGuardRef.current = null;
    setSettingsSaveFailed(false);
    setSettingsDraftOpen(false);
    setSettingsNavigationBlocked(false);
  }

  React.useEffect(() => {
    if (!settingsDraftOpen) return undefined;
    function warnBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [settingsDraftOpen]);

  return {
    blocksNavigation,
    openSettings,
    openDeckSettings,
    selectSettingsOverlay,
    returnToSettings,
    leaveDeckSettings,
    closeSettings,
    handleSettingsDraftStateChange,
    requestSettingsContextAction,
    settingsDraftOpen,
    saveBar: {
      savingScope: savingSettingsDraft,
      navigationBlocked: settingsNavigationBlocked,
      failed: settingsSaveFailed,
      onSave: (scope?: SettingsSaveScope) => { void saveSettingsDraft(scope); },
      onDiscard: discardSettingsDraft,
    },
  };
}
