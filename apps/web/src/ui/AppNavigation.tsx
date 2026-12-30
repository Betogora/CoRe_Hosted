import React from "react";
import type { LucideIcon } from "lucide-react";
import { AlertTriangle, BarChart3, BookOpen, CalendarCheck, CalendarClock, ChevronLeft, CircleHelp, CloudAlert, CloudOff, Home, Layers, Menu, MessageSquareText, PlusSquare, RefreshCw, Settings } from "lucide-react";
import { createPortal } from "react-dom";
import { creationMethods, type SelectableCreationMethod } from "../creationMethods.ts";
import { documentTitle, type MenuViewId } from "../menuModel.ts";
import type { PomodoroTimer } from "../pomodoroTimer.ts";
import type { SyncStatus } from "#core/coreTypes.ts";
import { ERRATUM_ARIA_KEYSHORTCUTS } from "../erratum/erratumShortcut.ts";
import { formatSimulationDuration } from "#core/simulationClock.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import { IconButton } from "./actionUi.tsx";
import { useSlidingSelection } from "./coreUi.tsx";
import { CoreWordmark } from "./CoreWordmark.tsx";
import { LEGAL_LINK_PROPS, LEGAL_PAGES } from "./LegalLinks.tsx";
import { PomodoroPill } from "./PomodoroPill.tsx";
import { ISLAND_QUERY, useShownShellActions } from "./shellActions.ts";
import { SHELL_REVEAL_EVENT, type ShellBack } from "./shellBack.ts";

type RadixPopover = typeof import("@radix-ui/react-popover");
// Radix and Floating UI stay out of the start graph; the shell's menus load them once they mount.
let radixPopover: RadixPopover | null = null;

const focusTargets = (scope: HTMLElement | null) => (scope ? [scope, ...scope.querySelectorAll("button")] : []);

/** `scope` is the element the popover parts replace once Radix has loaded; it or a button inside it may hold the focus. */
function useRadixPopover(scopeRef: React.RefObject<HTMLElement | null>) {
  const [popover, setPopover] = React.useState(radixPopover);
  const refocus = React.useRef(-1);
  React.useEffect(() => {
    if (popover) return undefined;
    let active = true;
    // A failed load keeps the menu unavailable until the next mount instead of reaching the error boundary.
    import("@radix-ui/react-popover").then((module) => {
      radixPopover = module;
      if (!active) return;
      refocus.current = focusTargets(scopeRef.current).indexOf(document.activeElement as HTMLElement);
      setPopover(module);
    }, () => undefined);
    return () => { active = false; };
  }, [scopeRef, popover]);
  React.useLayoutEffect(() => {
    // The popover parts remount the waiting elements; keyboard focus moves along.
    if (!popover || refocus.current < 0) return;
    focusTargets(scopeRef.current)[refocus.current]?.focus();
    refocus.current = -1;
  }, [scopeRef, popover]);
  return popover;
}

type IslandParts = typeof import("./IslandActions.tsx");
let islandParts: IslandParts | null = null;

// The island's action parts stay out of the start graph and load as soon as a phone shows the island.
function useIslandParts(needed: boolean) {
  const [parts, setParts] = React.useState(islandParts);
  React.useEffect(() => {
    if (parts || !needed) return undefined;
    let active = true;
    const query = window.matchMedia(ISLAND_QUERY);
    const load = () => {
      if (!query.matches) return;
      query.removeEventListener("change", load);
      import("./IslandActions.tsx").then((module) => {
        islandParts = module;
        if (active) setParts(module);
      }, () => undefined);
    };
    query.addEventListener("change", load);
    load();
    return () => {
      active = false;
      query.removeEventListener("change", load);
    };
  }, [needed, parts]);
  return parts;
}

interface AppNavigationItem {
  id: MenuViewId;
  label: string;
  iconKey: string;
}

export interface AppNavigationProps {
  navigationItems: AppNavigationItem[];
  activeView: string;
  simulationOffsetMinutes: number;
  simulationDateLabel: string;
  pomodoroTimer: PomodoroTimer | null;
  onPomodoroPauseChange: (paused: boolean) => unknown;
  onNavigate: (viewId: MenuViewId) => unknown;
  onCreate: (method: SelectableCreationMethod) => unknown;
  onPreloadView?: (viewId: MenuViewId) => unknown;
  onResetSimulation: () => unknown;
  manualSync: boolean;
  onSyncNow: () => unknown;
  onOpenSyncSettings: (target: "sync" | "sync-conflicts") => unknown;
  settingsOpen: boolean;
  onOpenSettings: () => unknown;
  onPreloadSettings?: () => unknown;
  onOpenErratum: () => unknown;
  back: ShellBack | null;
  /** Scrolls the content from 768 px on; phones scroll the window. */
  scrollRegionRef?: React.RefObject<HTMLElement | null>;
}

const iconByKey: Record<string, LucideIcon> = {
  exam: CalendarCheck,
  home: Home,
  layers: Layers,
  learn: BookOpen,
  plus: PlusSquare,
};

function getIcon(iconKey: string) {
  return iconByKey[iconKey] ?? Home;
}

interface ResponsiveNavigationProps extends AppNavigationProps {
  hidden: boolean;
  scrolled: boolean;
  instant: boolean;
}

const SCROLL_STEP = 8;
const HIDE_BELOW = 96;
const COMPACT_BELOW = 24;

function clampScroll(value: number, max: number) {
  return Math.min(Math.max(value, 0), Math.max(max, 0));
}

/** `hidden` while scrolling down; `scrolled` once the head floats over content instead of the page's own top. */
function useShellScroll(page: string, headerRefs: React.RefObject<HTMLElement | null>[], scrollRegionRef?: React.RefObject<HTMLElement | null>) {
  const [hidden, setHidden] = React.useState(false);
  const [scrolled, setScrolled] = React.useState(false);
  React.useEffect(() => {
    const region = scrollRegionRef?.current ?? null;
    const root = document.documentElement;
    // Only one of both scrolls per layout. Clamped to the real range, so an overscroll bounce (iOS) is no scroll up.
    const scrollY = () => clampScroll(window.scrollY, root.scrollHeight - window.innerHeight) + (region ? clampScroll(region.scrollTop, region.scrollHeight - region.clientHeight) : 0);
    let lastY = scrollY();
    const onScroll = () => {
      const y = scrollY();
      setScrolled(y > COMPACT_BELOW);
      if (Math.abs(y - lastY) < SCROLL_STEP) return;
      // Keyboard focus in the bar, its open menu and a deck drag (drop zone) keep it in place.
      const keepShown = headerRefs.some((ref) => ref.current?.matches(":has(:focus-visible)")) || Boolean(document.querySelector("[data-navigation-menu], [data-deck-top-drop-zone]"));
      setHidden(y > lastY && y > HIDE_BELOW && !keepShown);
      lastY = y;
    };
    // Shift+Tab brings the bar back so backward tabbing reaches it without scrolling up; plain Tab leaves it hidden so it
    // never slides over the next target.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab" && event.shiftKey) setHidden(false);
    };
    const reveal = () => setHidden(false);
    window.addEventListener("scroll", onScroll, { passive: true });
    region?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(SHELL_REVEAL_EVENT, reveal);
    return () => {
      window.removeEventListener("scroll", onScroll);
      region?.removeEventListener("scroll", onScroll);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(SHELL_REVEAL_EVENT, reveal);
      // A new page starts at its top with the head shown.
      setHidden(false);
      setScrolled(false);
    };
  }, [page, headerRefs, scrollRegionRef]);
  return { hidden, scrolled };
}

const SHELL_PROPERTIES = ["--shell-height", "--shell-offset"];

// Sticky page elements, scroll padding and the toast follow the bar through these properties (see styles.css).
function useShellOffsets(hidden: boolean, headerRefs: React.RefObject<HTMLElement | null>[]) {
  React.useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const height = Math.max(0, ...headerRefs.map((ref) => ref.current?.offsetHeight ?? 0));
      root.style.setProperty("--shell-height", `${height}px`);
      root.style.setProperty("--shell-offset", hidden ? "0px" : `${height}px`);
    };
    const observer = new ResizeObserver(update);
    for (const element of headerRefs.map((ref) => ref.current)) if (element) observer.observe(element);
    update();
    return () => observer.disconnect();
  }, [hidden, headerRefs]);
  React.useEffect(() => () => {
    for (const property of SHELL_PROPERTIES) document.documentElement.style.removeProperty(property);
  }, []);
}

// Until the first input the page is still loading: a lazy subpage registering then switches without the morph.
function useFirstInput() {
  const [hadInput, setHadInput] = React.useState(false);
  React.useEffect(() => {
    if (hadInput) return undefined;
    const done = () => setHadInput(true);
    window.addEventListener("pointerdown", done, true);
    window.addEventListener("keydown", done, true);
    return () => {
      window.removeEventListener("pointerdown", done, true);
      window.removeEventListener("keydown", done, true);
    };
  }, [hadInput]);
  return hadInput;
}

function NavigationBrand({ onNavigate, logo }: Pick<AppNavigationProps, "onNavigate"> & { logo: boolean }) {
  return (
    <button
      type="button"
      data-navigation-brand="true"
      onClick={() => onNavigate("uebersicht")}
      className="flex items-center gap-3 rounded-inset text-left outline-none"
    >
      {logo ? <img src="/core-brain.svg" alt="" className="size-8 shrink-0" draggable={false} /> : null}
      <CoreWordmark />
    </button>
  );
}

// Brand and back group stay mounted on top of each other so they can cross-fade.
function ShellLead({ back, onNavigate }: { back: ShellBack | null } & Pick<AppNavigationProps, "onNavigate">) {
  // On the way back the left subpage's title fades out with its group instead of vanishing at once.
  const [lastBack, setLastBack] = React.useState(back);
  if (back && back !== lastBack) setLastBack(back);
  const shownBack = back ?? lastBack;
  const backLabel = shownBack ? `Zurück zu ${shownBack.label}` : undefined;
  const brandRef = React.useRef<HTMLDivElement>(null);
  const backRef = React.useRef<HTMLDivElement>(null);
  const hasLeftSubpage = !back && Boolean(lastBack);
  React.useEffect(() => {
    // The back group turns inert under the focus (the browser drops it only at the next frame); the brand takes its place.
    const focused = document.activeElement;
    if (hasLeftSubpage && (focused === document.body || backRef.current?.contains(focused))) brandRef.current?.querySelector("button")?.focus();
  }, [hasLeftSubpage, lastBack]);
  return (
    <h1 className="core-shell-lead min-w-0">
      <div ref={brandRef} className="core-shell-brand core-brand justify-self-start text-core-text" inert={Boolean(back)}>
        <NavigationBrand onNavigate={onNavigate} logo />
      </div>
      <div ref={backRef} className="core-shell-back flex min-w-0" inert={!back}>
        <button
          type="button"
          data-navigation-back="true"
          aria-label={backLabel}
          title={backLabel}
          onClick={() => back?.onSelect()}
          className="core-command-back core-floating-pill"
        >
          <ChevronLeft className="shrink-0" size={20} aria-hidden="true" />
          {shownBack?.icon ? <span className="flex shrink-0" aria-hidden="true">{shownBack.icon}</span> : null}
          <span className="min-w-0 truncate core-heading-3">{shownBack?.title}</span>
        </button>
      </div>
    </h1>
  );
}

type SyncUtilityProps = { syncStatus: SyncStatus; buttonClass: string } & Pick<AppNavigationProps, "manualSync" | "onSyncNow" | "onOpenSyncSettings" | "onPreloadSettings">;

function SyncUtilityButton({ syncStatus, buttonClass, manualSync, onSyncNow, onOpenSyncSettings, onPreloadSettings }: SyncUtilityProps) {
  const preloadSettings = () => onPreloadSettings?.();
  const problem = syncStatus.status === "conflict" ? {
    icon: AlertTriangle,
    label: syncStatus.conflictCount === 1 ? "1 Synchronisierungskonflikt klären" : `${syncStatus.conflictCount} Synchronisierungskonflikte klären`,
    target: "sync-conflicts" as const,
  } : syncStatus.status === "offline" ? {
    icon: CloudOff,
    label: "Offline – Synchronisierung ansehen",
    target: "sync" as const,
  } : syncStatus.status === "error" ? {
    icon: CloudAlert,
    label: "Synchronisierung fehlgeschlagen – Details ansehen",
    target: "sync" as const,
  } : null;

  if (problem) {
    return (
      <span className="relative inline-flex">
        <IconButton
          type="button"
          variant="ghost"
          data-navigation-utility="sync"
          label={problem.label}
          icon={problem.icon}
          onClick={() => onOpenSyncSettings(problem.target)}
          onPointerEnter={preloadSettings}
          onFocus={preloadSettings}
          onTouchStart={preloadSettings}
          className={buttonClass}
        />
        {syncStatus.status === "conflict" ? <span className="absolute -right-1 -top-1 grid min-h-5 min-w-5 place-items-center rounded-round bg-core-warning px-1 core-caption font-bold text-core-text" aria-hidden="true">{syncStatus.conflictCount}</span> : null}
        {syncStatus.status === "error" ? <span className="absolute right-1.5 top-1.5 size-2 rounded-round bg-core-danger" aria-hidden="true" /> : null}
      </span>
    );
  }
  if (!manualSync) return null;

  const pending = syncStatus.status === "pending";
  return (
    <span className="relative inline-flex">
      <IconButton
        type="button"
        variant="ghost"
        data-navigation-utility="sync"
        label={syncStatus.status === "saving" ? "Synchronisiert gerade" : pending ? "Ausstehende Änderungen synchronisieren" : "Jetzt synchronisieren"}
        icon={RefreshCw}
        onClick={onSyncNow}
        disabled={syncStatus.status === "saving"}
        className={`${buttonClass} ${syncStatus.status === "saving" ? "[&_svg]:animate-spin" : ""}`}
      />
      {pending ? <span className="absolute right-1.5 top-1.5 size-2 rounded-round bg-core-action" aria-hidden="true" /> : null}
    </span>
  );
}

/** `bar`: the desktop top bar, which hosts no page actions. */
type IslandProps = Pick<AppNavigationProps, "activeView" | "onNavigate" | "onPreloadView" | "manualSync" | "onSyncNow" | "onOpenSyncSettings" | "settingsOpen" | "onOpenSettings" | "onPreloadSettings" | "onOpenErratum"> & { instant: boolean; bar?: boolean };

type NavigationMenuProps = Pick<AppNavigationProps, "activeView" | "onNavigate" | "onPreloadView" | "onOpenSettings" | "onOpenErratum"> & {
  Popover: RadixPopover;
  trigger: React.ReactElement;
  menuButtonRef: React.RefObject<HTMLButtonElement | null>;
};

function NavigationMenu({ Popover, activeView, onNavigate, onPreloadView, onOpenSettings, onOpenErratum, trigger, menuButtonRef }: NavigationMenuProps) {
  const navigatedFromMenu = React.useRef(false);
  const pageRow = (viewId: "statistik" | "hilfe", utility: string, label: string, Icon: LucideIcon) => {
    const preload = () => onPreloadView?.(viewId);
    return (
      <Popover.Close asChild>
        <button type="button" className="core-menu-row" data-navigation-utility={utility} aria-current={activeView === viewId ? "page" : undefined} onClick={() => {
            // A blocked navigation (unsaved draft) opens a dialog that returns focus to the menu button; a real page change
            // gives the new heading the focus (App), so the popover must not pull it back to the button.
            menuButtonRef.current?.focus();
            navigatedFromMenu.current = activeView !== viewId;
            onNavigate(viewId);
          }} onPointerEnter={preload} onFocus={preload}>
          <Icon size={16} aria-hidden="true" />{label}
        </button>
      </Popover.Close>
    );
  };

  return (
    <Popover.Root>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          collisionPadding={16}
          className="core-overlay z-[60] grid w-max gap-0.5 rounded-panel p-1.5"
          data-navigation-menu="true"
          onCloseAutoFocus={(event) => { if (navigatedFromMenu.current) event.preventDefault(); navigatedFromMenu.current = false; }}
        >
          <Popover.Close asChild>
            <button type="button" className="core-menu-row" data-navigation-utility="settings" onClick={() => {
              // The dialog remembers the focused element as return target when it mounts, before the popover refocuses its trigger.
              menuButtonRef.current?.focus();
              onOpenSettings();
            }}>
              <Settings size={16} aria-hidden="true" />Einstellungen
            </button>
          </Popover.Close>
          {pageRow("statistik", "statistics", "Statistik", BarChart3)}
          {pageRow("hilfe", "help", "Hilfe", CircleHelp)}
          <div className="core-menu-separator" role="separator" />
          <Popover.Close asChild>
            <button type="button" className="core-menu-row" data-navigation-utility="erratum" aria-keyshortcuts={ERRATUM_ARIA_KEYSHORTCUTS} onClick={() => {
              // The mode returns the focus to the element that held it when it opened.
              menuButtonRef.current?.focus();
              onOpenErratum();
            }}>
              <MessageSquareText size={16} aria-hidden="true" />Feedback
            </button>
          </Popover.Close>
          <div className="core-menu-separator" role="separator" />
          <div className="flex">
            {LEGAL_PAGES.map(({ href, label }) => (
              <Popover.Close key={href} asChild>
                <a href={href} {...LEGAL_LINK_PROPS} className="core-menu-row !w-auto !text-core-muted">{label}<span className="sr-only"> in neuem Tab</span></a>
              </Popover.Close>
            ))}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function NavigationIsland({ instant, bar = false, activeView, onNavigate, onPreloadView, settingsOpen, onOpenSettings, onOpenErratum, ...syncProps }: IslandProps) {
  const parts = useIslandParts(!bar);
  // A failed load leaves the actions with their pages.
  const actions = useShownShellActions(Boolean(parts));
  const syncStatus = useWorkspaceValue((snapshot) => snapshot.syncStatus);
  const menuTargetActive = settingsOpen || activeView === "statistik" || activeView === "hilfe";
  const menuButtonRef = React.useRef<HTMLButtonElement>(null);
  const popover = useRadixPopover(menuButtonRef);
  const buttonClass = bar ? "size-button shrink-0 rounded-control" : "core-island-button";
  const menuButton = (
    <IconButton
      ref={menuButtonRef}
      type="button"
      variant="ghost"
      data-app-navigation="true"
      data-navigation-utility="menu"
      label="Menü"
      icon={Menu}
      onPointerEnter={syncProps.onPreloadSettings}
      onFocus={syncProps.onPreloadSettings}
      onTouchStart={syncProps.onPreloadSettings}
      className={`${buttonClass} ${menuTargetActive ? "!bg-core-subtle !text-core-action" : ""}`}
    />
  );
  const menu = popover
    ? <NavigationMenu Popover={popover} activeView={activeView} onNavigate={onNavigate} onPreloadView={onPreloadView} onOpenSettings={onOpenSettings} onOpenErratum={onOpenErratum} trigger={menuButton} menuButtonRef={menuButtonRef} />
    : React.cloneElement(menuButton, { "aria-disabled": true });

  if (bar) {
    return (
      <div className="flex shrink-0 items-center gap-1.5" data-navigation-utilities="true" data-sync-status={syncStatus.status}>
        <SyncUtilityButton syncStatus={syncStatus} buttonClass={buttonClass} {...syncProps} />
        {menu}
      </div>
    );
  }

  return (
    <div className="flex flex-none items-center" data-navigation-utilities="true" data-sync-status={syncStatus.status}>
      {parts ? <parts.IslandLead actions={actions} instant={instant} /> : null}
      <div className="core-island core-floating-pill">
        {parts ? <parts.IslandOthers actions={actions} instant={instant} /> : null}
        <SyncUtilityButton syncStatus={syncStatus} buttonClass={buttonClass} {...syncProps} />
        {menu}
      </div>
    </div>
  );
}

function SimulationStatus({ simulationDateLabel, simulationOffsetMinutes, onResetSimulation }: Pick<AppNavigationProps, "simulationDateLabel" | "simulationOffsetMinutes" | "onResetSimulation">) {
  return (
    <div className="flex min-h-control items-center gap-3 rounded-control border border-core-warning bg-core-warning-soft px-3 text-core-text" role="status">
      <CalendarClock className="shrink-0" size={17} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate core-caption font-semibold">Simulation: {simulationDateLabel}, +{formatSimulationDuration(simulationOffsetMinutes)}</span>
      <button type="button" data-reset-simulation="true" className="min-h-control shrink-0 px-2 core-body font-semibold text-core-action" onClick={onResetSimulation}>Jetzt</button>
    </div>
  );
}

type CommandBarProps = Pick<AppNavigationProps, "navigationItems" | "activeView" | "onNavigate" | "onCreate" | "onPreloadView">;

function CommandBar({ navigationItems, activeView, onNavigate, onCreate, onPreloadView }: CommandBarProps) {
  const navRef = React.useRef<HTMLElement>(null);
  const popover = useRadixPopover(navRef);
  // Radix remounts the bar once it has loaded; the marker then measures and observes the new one.
  const { containerRef: markerRef, indicator } = useSlidingSelection<HTMLElement>(activeView, React.useMemo(() => [navigationItems, popover], [navigationItems, popover]));
  const setNav = React.useCallback((element: HTMLElement | null) => {
    navRef.current = element;
    markerRef.current = element;
  }, [markerRef]);
  const navigated = React.useRef(false);
  const id = React.useId();
  const tabs = navigationItems.map((view) => {
    const NavIcon = getIcon(view.iconKey);
    const create = view.id === "neue-karten";
    const preload = () => onPreloadView?.(view.id);
    const tab = (
      <button
        key={view.id}
        type="button"
        className="core-command-tab core-body font-semibold"
        aria-current={view.id === activeView ? "page" : undefined}
        onPointerEnter={preload}
        onFocus={preload}
        onTouchStart={preload}
        onClick={create && popover ? undefined : () => onNavigate(view.id)}
      >
        <NavIcon className="shrink-0" size={16} aria-hidden="true" /><span>{view.label}</span>
      </button>
    );
    if (!create || !popover) return tab;
    return <popover.Trigger key={view.id} asChild>{tab}</popover.Trigger>;
  });
  const bar = (
    <nav ref={setNav} aria-label="Hauptmenü" data-app-navigation="true" data-sliding={indicator ? "true" : undefined} className="core-command-bar">
      {indicator ? <span aria-hidden="true" className="core-command-marker" style={{ transform: `translate(${indicator.x}px, ${indicator.y}px)`, width: indicator.width, height: indicator.height }} /> : null}
      {tabs}
    </nav>
  );
  if (!popover) return bar;
  const Popover = popover;
  return (
    <Popover.Root>
      <Popover.Anchor asChild>{bar}</Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          align="start"
          avoidCollisions={false}
          hideWhenDetached
          className="core-create-menu z-[60] grid gap-0.5"
          data-navigation-menu="create"
          aria-label="Erstellen"
          onCloseAutoFocus={(event) => { if (navigated.current) event.preventDefault(); navigated.current = false; }}
        >
          {creationMethods.map((method) => (
            <Popover.Close asChild key={method.id}>
              <button type="button" className="core-create-way" data-creation-method={method.id} aria-labelledby={`${id}-${method.id}`} aria-describedby={`${id}-${method.id}-detail`} onClick={() => {
                // A new view focuses its heading (App); only then must the popover not pull focus back to the tab.
                navigated.current = activeView !== "neue-karten";
                onCreate(method.id);
              }}>
                <span className="core-create-way-icon" aria-hidden="true"><method.icon size={18} /></span>
                <span className="grid min-w-0 gap-0.5"><span id={`${id}-${method.id}`} className="core-body font-semibold text-core-text">{method.title}</span><span id={`${id}-${method.id}-detail`} className="core-caption text-core-muted">{method.detail}</span></span>
              </button>
            </Popover.Close>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function TopBar({ back, hidden, instant, headerRef, navigationItems, activeView, simulationOffsetMinutes, simulationDateLabel, pomodoroTimer, onPomodoroPauseChange, onNavigate, onCreate, onPreloadView, onResetSimulation, manualSync, onSyncNow, onOpenSyncSettings, settingsOpen, onOpenSettings, onPreloadSettings, onOpenErratum }: ResponsiveNavigationProps & { headerRef: React.RefObject<HTMLElement | null> }) {
  return (
    // Placed over the scrolling content region (App), so hiding it frees the space instead of leaving an empty row.
    <header ref={headerRef} className="core-shell-header hidden min-w-0 md:relative md:z-30 md:col-start-1 md:row-start-1 md:block" data-navigation-layout="top-bar" data-shell-mode={back ? "app" : "hub"} data-shell-hidden={hidden || undefined} data-shell-instant={instant || undefined}>
      <div className="core-top-bar px-4 sm:px-6" data-shell-bar="true">
        <div className="core-top-bar-row">
          <ShellLead back={back} onNavigate={onNavigate} />
          <CommandBar navigationItems={navigationItems} activeView={activeView} onNavigate={onNavigate} onCreate={onCreate} onPreloadView={onPreloadView} />
          <div className="flex min-w-0 items-center justify-end gap-3">
            <PomodoroPill timer={pomodoroTimer} onPauseChange={onPomodoroPauseChange} />
            <NavigationIsland bar instant={instant} activeView={activeView} onNavigate={onNavigate} onPreloadView={onPreloadView} manualSync={manualSync} onSyncNow={onSyncNow} onOpenSyncSettings={onOpenSyncSettings} settingsOpen={settingsOpen} onOpenSettings={onOpenSettings} onPreloadSettings={onPreloadSettings} onOpenErratum={onOpenErratum} />
          </div>
        </div>
      </div>
      {simulationOffsetMinutes > 0 ? <div className="core-shell-status px-4 pt-2"><SimulationStatus simulationDateLabel={simulationDateLabel} simulationOffsetMinutes={simulationOffsetMinutes} onResetSimulation={onResetSimulation} /></div> : null}
    </header>
  );
}

function MobileHeader({ back, hidden, scrolled, instant, floatRef, activeView, simulationOffsetMinutes, simulationDateLabel, pomodoroTimer, onPomodoroPauseChange, onNavigate, onPreloadView, onResetSimulation, manualSync, onSyncNow, onOpenSyncSettings, settingsOpen, onOpenSettings, onPreloadSettings, onOpenErratum }: ResponsiveNavigationProps & { floatRef: React.RefObject<HTMLDivElement | null> }) {
  const backLabel = back ? `Zurück zu ${back.label}` : undefined;
  const brandRef = React.useRef<HTMLHeadingElement>(null);
  const hadBack = React.useRef(Boolean(back));
  React.useEffect(() => {
    // The back pill unmounts under the focus; within the same view nothing else takes it.
    if (hadBack.current && !back && document.activeElement === document.body) brandRef.current?.querySelector("button")?.focus();
    hadBack.current = Boolean(back);
  }, [back]);
  const toolsRef = React.useRef<HTMLDivElement>(null);
  // Timer and island may grow over the wordmark on narrow phones; it then gives way, as it does on subpages.
  const [crowded, setCrowded] = React.useState(false);
  React.useLayoutEffect(() => {
    const tools = toolsRef.current;
    if (!tools) return undefined;
    const measure = () => {
      const brand = brandRef.current?.querySelector("button");
      setCrowded(Boolean(brand) && tools.getBoundingClientRect().left < brand!.getBoundingClientRect().right + 8);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tools);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [back]);
  return (
    // Only the floating row covers content, so it alone is measured for the shell offsets.
    <header className="core-mobile-header min-w-0 md:hidden" data-navigation-layout="mobile-header" data-shell-mode={back ? "app" : "hub"} data-shell-hidden={hidden || undefined} data-shell-scrolled={scrolled || undefined}>
      <h1 ref={brandRef} className="core-mobile-header-row core-mobile-brand text-core-text" data-crowded={crowded || undefined} inert={crowded}>
        {back ? null : <NavigationBrand onNavigate={onNavigate} logo={false} />}
      </h1>
      <div ref={floatRef} className="core-mobile-float">
        {back ? (
          <button type="button" data-navigation-back="true" aria-label={backLabel} title={backLabel} onClick={() => back.onSelect()} className="core-mobile-back core-floating-pill">
            <ChevronLeft className="shrink-0" size={20} aria-hidden="true" />
            {back.icon ? <span className="flex shrink-0" aria-hidden="true">{back.icon}</span> : null}
            <span className="min-w-0 truncate core-heading-3">{back.title}</span>
          </button>
        ) : <span />}
        <div ref={toolsRef} className="flex shrink-0 items-center gap-2">
          <PomodoroPill timer={pomodoroTimer} onPauseChange={onPomodoroPauseChange} />
          <NavigationIsland instant={instant} activeView={activeView} onNavigate={onNavigate} onPreloadView={onPreloadView} manualSync={manualSync} onSyncNow={onSyncNow} onOpenSyncSettings={onOpenSyncSettings} settingsOpen={settingsOpen} onOpenSettings={onOpenSettings} onPreloadSettings={onPreloadSettings} onOpenErratum={onOpenErratum} />
        </div>
      </div>
      {simulationOffsetMinutes > 0 ? <div className="pt-2"><SimulationStatus simulationDateLabel={simulationDateLabel} simulationOffsetMinutes={simulationOffsetMinutes} onResetSimulation={onResetSimulation} /></div> : null}
    </header>
  );
}

function MobileBottomNavigation({ navigationItems, activeView, onNavigate, onPreloadView }: AppNavigationProps) {
  const { containerRef, indicator } = useSlidingSelection<HTMLDivElement>(activeView, navigationItems);
  return (
    <nav aria-label="Mobile Hauptnavigation" data-app-navigation="true" data-navigation-layout="bottom-bar" className="core-mobile-bottom-navigation fixed inset-x-0 bottom-0 z-40 md:hidden">
      <div ref={containerRef} className="core-mobile-bottom-row">
        {indicator ? <span aria-hidden="true" className="core-mobile-bottom-marker" style={{ transform: `translateX(${indicator.x + indicator.width / 2}px)` }} /> : null}
        {navigationItems.map((view) => {
          const NavIcon = getIcon(view.iconKey);
          const preload = () => onPreloadView?.(view.id);
          return (
            <button
              key={view.id}
              type="button"
              aria-label={view.label}
              aria-current={view.id === activeView ? "page" : undefined}
              onClick={() => onNavigate(view.id)}
              onPointerEnter={preload}
              onFocus={preload}
              onTouchStart={preload}
            >
              <NavIcon size={24} aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export function AppNavigation(props: AppNavigationProps) {
  const navigationActiveView = props.activeView === "simulator" ? "lernen" : props.activeView;
  const mobileBottomNavigation = <MobileBottomNavigation {...props} activeView={navigationActiveView} />;
  const desktopRef = React.useRef<HTMLElement>(null);
  const mobileRef = React.useRef<HTMLDivElement>(null);
  const headerRefs = React.useMemo(() => [desktopRef, mobileRef], []);
  const { hidden, scrolled } = useShellScroll(`${props.activeView}:${props.back?.title ?? ""}`, headerRefs, props.scrollRegionRef);
  useShellOffsets(hidden, headerRefs);
  const instant = !useFirstInput();
  const responsiveProps = { ...props, activeView: navigationActiveView, hidden, scrolled, instant };
  React.useEffect(() => { document.title = documentTitle(props.activeView); }, [props.activeView]);

  return (
    <>
      <TopBar {...responsiveProps} headerRef={desktopRef} />
      <MobileHeader {...responsiveProps} floatRef={mobileRef} />
      {typeof document === "undefined" ? mobileBottomNavigation : createPortal(mobileBottomNavigation, document.body)}
    </>
  );
}
