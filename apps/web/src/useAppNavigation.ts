import React from "react";
import type { AuthPhase } from "#data/accountSession.ts";
import { shouldShowAppShell } from "#data/accountSession.ts";
import type { AppRoute, AppViewId, CardEditorTab, CreationCompletionKind, DeckContentTab, DeckSettingsOverlay, HelpTopic, ReviewResumeContext, SettingsSection, StudyRoute, ViewRoute } from "./appNavigation.ts";
import {
  appRouteToUrl,
  areAppRoutesEqual,
  createAppHistoryState,
  createViewRoute,
  normalizeAppRoute,
  parseAppRouteFromUrl,
} from "./appNavigation.ts";
import { browserScrollPage, restoreScroll, type ScrollOffsets } from "./historyScroll.ts";
import { modalHistory, withoutModalDepth } from "./modalHistory.ts";
import { revealShellHeader } from "./ui/shellBack.ts";

export type CreationMethod = "manual" | "import" | "ai-source" | "";

interface AppNavigationProjection {
  activeView: AppViewId;
  studyRequest: StudyRoute | null;
  focusedDeckId: string | null;
  selectedCardId: string | null;
  cardEditorTab: CardEditorTab;
  deckContent: boolean;
  deckContentTab: DeckContentTab;
  deckCreationParentId: string;
  creationMethod: CreationMethod;
  creationDeckId: string;
  completedDeckId: string;
  completedCount: number;
  completionKind: CreationCompletionKind | "";
  cardEditorReturnContext: ReviewResumeContext | null;
  settingsSection: SettingsSection | null;
  deckSettings: DeckSettingsOverlay | null;
  cardQuery: string;
  helpTopic: HelpTopic | null;
}

interface BrowserHistoryTarget {
  location: Location;
  history: History;
  addEventListener(type: "popstate", listener: (event: PopStateEvent) => void): void;
  removeEventListener(type: "popstate", listener: (event: PopStateEvent) => void): void;
}

const focusedDeckViewIds = new Set<AppViewId>(["lernen", "kartenstapel"]);
const appHistoryPositionKey = "coreAppHistoryPosition";

function readAppHistoryPosition(historyState: unknown): number | null {
  if (!historyState || typeof historyState !== "object") return null;
  const position = (historyState as Record<string, unknown>)[appHistoryPositionKey];
  return typeof position === "number" && Number.isInteger(position) ? position : null;
}

function asCreationMethod(value: string | undefined): CreationMethod {
  return value === "manual" || value === "import" || value === "ai-source" ? value : "";
}

export function projectAppRoute(route: AppRoute): AppNavigationProjection {
  const viewRoute = route.mode === "study"
    ? route.returnContext.view === "today"
      ? createViewRoute("uebersicht")
      : route.returnContext.view === "decks"
        ? createViewRoute("kartenstapel", {
            focusedDeckId: route.returnContext.deckId,
            selectedCardId: route.returnContext.cardId,
            deckContent: route.returnContext.deckContent,
            deckContentTab: route.returnContext.deckContentTab,
          })
        : createViewRoute("lernen", { focusedDeckId: route.returnContext.deckId })
    : route;
  return {
    activeView: viewRoute.viewId,
    studyRequest: route.mode === "study" ? route : null,
    focusedDeckId: focusedDeckViewIds.has(viewRoute.viewId) ? (viewRoute.focusedDeckId ?? null) : null,
    selectedCardId: viewRoute.viewId === "kartenstapel" ? (viewRoute.selectedCardId ?? null) : null,
    cardEditorTab: viewRoute.cardEditorTab ?? "general",
    deckContent: viewRoute.deckContent === true,
    deckContentTab: viewRoute.selectedCardId ? "cards" : viewRoute.deckContentTab ?? "children",
    deckCreationParentId: viewRoute.viewId === "lernen" ? (viewRoute.deckCreationParentId ?? "") : "",
    creationMethod: viewRoute.viewId === "neue-karten" ? asCreationMethod(viewRoute.creationMethod) : "",
    creationDeckId: viewRoute.viewId === "neue-karten" ? (viewRoute.creationDeckId ?? "") : "",
    completedDeckId: viewRoute.viewId === "neue-karten" ? (viewRoute.completedDeckId ?? "") : "",
    completedCount: viewRoute.viewId === "neue-karten" ? (viewRoute.completedCount ?? 0) : 0,
    completionKind: viewRoute.viewId === "neue-karten" ? (viewRoute.completionKind ?? "") : "",
    cardEditorReturnContext: viewRoute.viewId === "kartenstapel" ? (viewRoute.cardEditorReturnContext ?? null) : null,
    settingsSection: route.mode === "view" ? (route.settingsSection ?? null) : null,
    deckSettings: route.deckSettings ?? null,
    cardQuery: viewRoute.viewId === "kartenstapel" ? (viewRoute.cardQuery ?? "") : "",
    helpTopic: viewRoute.helpTopic ?? null,
  };
}

export function subscribeToBrowserNavigation(
  target: BrowserHistoryTarget,
  onPopState: (historyState: unknown, url: string) => void,
): () => void {
  const handlePopState = (event: PopStateEvent) => onPopState(event.state, target.location.href);
  target.addEventListener("popstate", handlePopState);
  return () => target.removeEventListener("popstate", handlePopState);
}

interface UseAppNavigationOptions {
  authPhase: AuthPhase;
  defaultViewId: AppViewId;
  onBeforeNavigation?: (route: AppRoute, source: "app" | "browser") => boolean;
  /** Scrolls the views from xl on; below, the window scrolls. */
  scrollRegionRef?: React.RefObject<HTMLElement | null>;
}

export function useAppNavigation({ authPhase, defaultViewId, onBeforeNavigation, scrollRegionRef }: UseAppNavigationOptions) {
  const historyInitializedRef = React.useRef(false);
  const historyPositionRef = React.useRef(0);
  // The first render of the app shell already shows the view from the URL, so nothing starts on the default and moves.
  const [initialRoute] = React.useState<AppRoute>(() => typeof window === "undefined"
    ? createViewRoute(defaultViewId)
    : normalizeAppRoute(parseAppRouteFromUrl(window.location.href)));
  const currentRouteRef = React.useRef<AppRoute>(initialRoute);
  const onBeforeNavigationRef = React.useRef(onBeforeNavigation);
  const [projection, setProjection] = React.useState<AppNavigationProjection>(() => projectAppRoute(currentRouteRef.current));
  onBeforeNavigationRef.current = onBeforeNavigation;
  const [scrollPage] = React.useState(() => {
    const page = browserScrollPage(() => scrollRegionRef?.current ?? null);
    // Scrolling back is no scroll down: the view behind a history entry arrives with the navigation head shown.
    return { ...page, write: (offsets: ScrollOffsets) => { page.write(offsets); revealShellHeader(); } };
  });
  /** Where each history position was left; the app restores it on Back and Forward itself. */
  const scrollByPositionRef = React.useRef(new Map<number, ScrollOffsets>());
  const cancelScrollRestoreRef = React.useRef(() => {});

  const applyRoute = React.useCallback((route: unknown) => {
    const normalized = normalizeAppRoute(route);
    currentRouteRef.current = normalized;
    setProjection(projectAppRoute(normalized));
    return normalized;
  }, []);

  const writeBrowserRoute = React.useCallback((route: unknown, { replace = false, apply = true, preserveHash = false }: { replace?: boolean; apply?: boolean; preserveHash?: boolean } = {}) => {
    const normalized = normalizeAppRoute(route);
    const url = `${appRouteToUrl(normalized)}${preserveHash ? window.location.hash : ""}`;
    const position = replace ? historyPositionRef.current : historyPositionRef.current + 1;
    if (!replace) {
      cancelScrollRestoreRef.current();
      scrollByPositionRef.current.set(historyPositionRef.current, scrollPage.read());
    }
    modalHistory.write(() => {
      const historyState = {
        ...createAppHistoryState(normalized, { currentState: withoutModalDepth(window.history.state) }),
        [appHistoryPositionKey]: position,
      };
      if (replace) window.history.replaceState(historyState, "", url);
      else window.history.pushState(historyState, "", url);
    });
    historyPositionRef.current = position;
    currentRouteRef.current = normalized;
    if (apply) setProjection(projectAppRoute(normalized));
    return normalized;
  }, [scrollPage]);

  const navigateToRoute = React.useCallback((route: unknown, { replace = false }: { replace?: boolean } = {}) => {
    const normalized = normalizeAppRoute(route);
    const nextUrl = appRouteToUrl(normalized);
    const currentUrl = `${window.location.pathname}${window.location.search}`;
    if (!replace && currentUrl === nextUrl) {
      return areAppRoutesEqual(currentRouteRef.current, normalized)
        ? applyRoute(normalized)
        : writeBrowserRoute(normalized, { replace: true });
    }
    const currentRoute = currentRouteRef.current;
    if (!areAppRoutesEqual(currentRoute, normalized) && onBeforeNavigationRef.current?.(normalized, "app")) return currentRoute;
    return writeBrowserRoute(normalized, { replace });
  }, [applyRoute, writeBrowserRoute]);

  const navigateToView = React.useCallback((viewId: AppViewId | undefined, fields: Parameters<typeof createViewRoute>[1] = {}, options: { replace?: boolean } = {}) => (
    navigateToRoute(createViewRoute(viewId, fields), options)
  ), [navigateToRoute]);

  const getStudyReturnRoute = React.useCallback((): ViewRoute => {
    const currentRoute = currentRouteRef.current;
    if (currentRoute.mode === "view") return currentRoute;
    if (currentRoute.returnContext.view === "today") return createViewRoute("uebersicht");
    if (currentRoute.returnContext.view === "decks") {
      return createViewRoute("kartenstapel", {
        focusedDeckId: currentRoute.returnContext.deckId,
        selectedCardId: currentRoute.returnContext.cardId,
      });
    }
    return createViewRoute("lernen", { focusedDeckId: currentRoute.returnContext.deckId });
  }, []);

  const getCurrentRoute = React.useCallback((): AppRoute => currentRouteRef.current, []);

  const resetBrowserRouteToDefault = React.useCallback(() => {
    historyInitializedRef.current = false;
    writeBrowserRoute(createViewRoute(defaultViewId), { replace: true, apply: false });
    setProjection(projectAppRoute(createViewRoute(defaultViewId)));
  }, [defaultViewId, writeBrowserRoute]);

  React.useEffect(() => {
    if (!shouldShowAppShell(authPhase)) {
      historyInitializedRef.current = false;
      return;
    }
    if (historyInitializedRef.current) return;
    const normalized = normalizeAppRoute(parseAppRouteFromUrl(window.location.href));
    historyInitializedRef.current = true;
    historyPositionRef.current = readAppHistoryPosition(window.history.state) ?? 0;
    writeBrowserRoute(normalized, { replace: true, preserveHash: true });
  }, [authPhase, writeBrowserRoute]);

  React.useEffect(() => {
    if (!shouldShowAppShell(authPhase)) return undefined;
    const detachModalHistory = modalHistory.attach(window);
    const unsubscribe = subscribeToBrowserNavigation(window, (historyState, url) => {
      if (modalHistory.handlePopState(historyState)) return;
      const nextRoute = parseAppRouteFromUrl(url);
      const currentRoute = currentRouteRef.current;
      const nextPosition = readAppHistoryPosition(historyState);
      if (areAppRoutesEqual(currentRoute, nextRoute)) {
        if (nextPosition !== null) historyPositionRef.current = nextPosition;
        applyRoute(nextRoute);
        return;
      }
      if (onBeforeNavigationRef.current?.(nextRoute, "browser")) {
        if (nextPosition !== null && nextPosition !== historyPositionRef.current) {
          modalHistory.go(historyPositionRef.current - nextPosition);
          return;
        }
        writeBrowserRoute(currentRoute, { replace: true, preserveHash: true });
        return;
      }
      cancelScrollRestoreRef.current();
      if (nextPosition !== null) {
        scrollByPositionRef.current.set(historyPositionRef.current, scrollPage.read());
        historyPositionRef.current = nextPosition;
      }
      applyRoute(nextRoute);
      const scroll = nextPosition === null ? undefined : scrollByPositionRef.current.get(nextPosition);
      if (scroll) cancelScrollRestoreRef.current = restoreScroll(scroll, scrollPage);
    });
    return () => {
      unsubscribe();
      detachModalHistory();
      cancelScrollRestoreRef.current();
    };
  }, [applyRoute, authPhase, scrollPage, writeBrowserRoute]);

  return {
    ...projection,
    navigateToRoute,
    navigateToView,
    getStudyReturnRoute,
    getCurrentRoute,
    resetBrowserRouteToDefault,
  };
}
