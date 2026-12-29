import { App } from "@capacitor/app";
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle, type PluginListenerHandle } from "@capacitor/core";
import { setWebsiteOrigin } from "#core/host.ts";
import type { LearnReminder } from "./learnReminders.ts";
import { createNativeSessionStore } from "./nativeSessionStore.ts";
import type { dressWidgets } from "./homeWidgetLook.tsx";
import { isQuietTimerOn, type HomeWidgetId, type LaunchTarget, type LiveLearning, type OutsideContent, type TimerChange } from "./outsideApp.ts";
import { platform } from "./platform.ts";
import { storeQuickDecks, type QuickCardHost } from "./quickCards.ts";
import { sharedFileTarget, UnreadableSharedFileError } from "./sharedFile.ts";

/** The app's own pages lie on `https://localhost`; server functions and links in mails need the website. */
const WEBSITE_ORIGIN = import.meta.env.VITE_WEBSITE_ORIGIN || "https://core-hosted.vercel.app";
/** Base64 has no padding inside a file when each part but the last is a multiple of three bytes. */
const SAVE_PART_BYTES = 3 * 256 * 1024;
const RECEIVED_FILE = "received-";

const SessionStore = registerPlugin<{
  read(): Promise<{ entries: Record<string, string> }>;
  write(entry: { key: string; value: string }): Promise<void>;
  remove(entry: { key: string }): Promise<void>;
}>("SessionStore");

const DeviceFiles = registerPlugin<{
  takeReceived(): Promise<{ uri?: string; name?: string; type?: string; size?: number } | undefined>;
  addListener(event: "fileReceived", listener: () => void): Promise<PluginListenerHandle>;
  create(file: { name: string; type: string }): Promise<{ created: boolean }>;
  append(part: { data: string }): Promise<void>;
  finish(): Promise<void>;
}>("DeviceFiles");

const LearnStatus = registerPlugin<{
  setWidgets(options: { widgets: Awaited<ReturnType<typeof dressWidgets>> | null }): Promise<void>;
  setReminders(options: { reminders: LearnReminder[] }): Promise<void>;
  setIconCount(options: { count: number }): Promise<void>;
  /** `quiet` tells the buttons of the notification to follow the timer with „Nicht stören“. */
  showLive(live: LiveLearning & { quiet: boolean }): Promise<void>;
  setLearning(options: { learning: boolean }): Promise<void>;
  offers(): Promise<{ widgets: boolean; iconCount: boolean; quiet: boolean; quietAllowed: boolean }>;
  addWidget(options: { widget: HomeWidgetId }): Promise<void>;
  checkPermissions(): Promise<{ notifications: PermissionState }>;
  requestPermissions(): Promise<{ notifications: PermissionState }>;
  allowQuiet(): Promise<{ allowed: boolean }>;
  setQuiet(options: { until: number | null }): Promise<void>;
  takeTimerChange(): Promise<{ change: TimerChange | null }>;
  addListener(event: "timerChanged", listener: (change: TimerChange) => void): Promise<PluginListenerHandle>;
  addListener(event: "opened", listener: (target: LaunchTarget) => void): Promise<PluginListenerHandle>;
}>("LearnStatus");

const QuickCard = registerPlugin<{
  text(): Promise<{ text: string }>;
  /** Height in CSS pixels. */
  shrink(options: { height: number }): Promise<void>;
  openEditor(): Promise<void>;
  close(): Promise<void>;
}>("QuickCard");
/** Room for the message with its button on a line of its own. */
const QUICK_MESSAGE_HEIGHT = 128;

const WindowColor = registerPlugin<{ set(options: { color: string }): Promise<void> }>("WindowColor");

async function toBase64(part: Blob) {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(part);
  });
  return url.slice(url.indexOf(",") + 1);
}

async function saveFile(file: Blob, name: string) {
  const { created } = await DeviceFiles.create({ name, type: file.type || "application/octet-stream" });
  if (!created) return false;
  try {
    for (let start = 0; start < file.size; start += SAVE_PART_BYTES) {
      await DeviceFiles.append({ data: await toBase64(file.slice(start, start + SAVE_PART_BYTES)) });
    }
    await DeviceFiles.finish();
  } catch (error) {
    throw new Error("Die Datei konnte nicht gespeichert werden. Prüfe den freien Speicherplatz.", { cause: error });
  }
  return true;
}

const removeFile = async (name: string) => (await navigator.storage.getDirectory()).removeEntry(name);
/** Packages taken over completely; the import reads them until it ends. */
let receivedPackages: string[] = [];

/** What an app that was ended during an import left behind. */
async function removeReceivedFiles() {
  const directory = await navigator.storage.getDirectory();
  // TypeScript's DOM library leaves out the listing.
  for await (const name of (directory as unknown as { keys(): AsyncIterable<string> }).keys()) {
    if (name.startsWith(RECEIVED_FILE)) await directory.removeEntry(name);
  }
}

/** A package is streamed to the app's own files: Android lets a Blob take only a small share of the storage. */
async function takeReceivedFile(onSlow: () => void) {
  const { uri, name = "Geteilte Datei", type = "", size } = await DeviceFiles.takeReceived() ?? {};
  if (!uri) return null;
  const target = sharedFileTarget(name);
  // Its name alone tells the person that no path takes it.
  if (!target && !type.startsWith("image/")) return new File([], name, { type });
  const copy = RECEIVED_FILE + crypto.randomUUID();
  const slow = window.setTimeout(onSlow, 1_000);
  try {
    const response = await fetch(Capacitor.convertFileSrc(uri));
    if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
    if (target !== "import") return new File([await response.blob()], name, { type });
    const stored = await (await navigator.storage.getDirectory()).getFileHandle(copy, { create: true });
    await response.body.pipeTo(await stored.createWritable());
    const file = await stored.getFile();
    if (size && file.size < size) throw new Error(`${file.size} von ${size} Bytes gelesen.`);
    receivedPackages.push(copy);
    return new File([file], name, { type });
  } catch (error) {
    await removeFile(copy).catch(() => undefined);
    throw new UnreadableSharedFileError((error as Error)?.name === "QuotaExceededError"
      ? "Auf deinem Gerät ist nicht genug Platz für diese Datei."
      : "Die Datei konnte nicht gelesen werden.", { cause: error });
  } finally {
    window.clearTimeout(slow);
  }
}

let shown = Promise.resolve();

const notificationsAllowed = async () => (await LearnStatus.checkPermissions()).notifications === "granted";

async function showOutside({ reminders, widgets, live, iconCount }: OutsideContent) {
  if (iconCount !== undefined) await LearnStatus.setIconCount({ count: iconCount });
  // Also takes back what is shown, so it runs without the permission too.
  await LearnStatus.setReminders({ reminders });
  if (live && await notificationsAllowed()) await LearnStatus.showLive({ ...live, quiet: isQuietTimerOn() });
  // Last, because drawing them is the only step that can fail.
  if (widgets !== undefined) {
    const { dressWidgets } = await import("./homeWidgetLook.tsx");
    await LearnStatus.setWidgets({ widgets: widgets && await dressWidgets(widgets) });
  }
}

/** One after the other: the app can come back while the notifications of leaving it are still being set. */
function queueOutside(content: OutsideContent) {
  const done = shown.then(() => showOutside(content));
  shown = done.catch(() => undefined);
  return done;
}

let launchTarget: LaunchTarget | null = null;
let followTarget: ((target: LaunchTarget) => void) | null = null;

/** The tap that started the app waits until the account is open. */
function openTarget(target: LaunchTarget) {
  if (followTarget) followTarget(target);
  else launchTarget = target;
}

/** The page ends below and above the system bars, so their background and icons follow its theme. */
function followTheme() {
  const root = document.documentElement;
  const apply = async () => {
    // First, because it also resets the background.
    await SystemBars.setStyle({ style: root.dataset.coreTheme === "dark" ? SystemBarsStyle.Dark : SystemBarsStyle.Light });
    await WindowColor.set({ color: getComputedStyle(root).getPropertyValue("--core-canvas").trim() });
  };
  void apply();
  new MutationObserver(() => void apply()).observe(root, { attributeFilter: ["data-core-theme"] });
}

/** The small window over another app shows a page of its own and starts nothing else of the app. */
export async function openQuickCardHost(): Promise<QuickCardHost> {
  const { text } = await QuickCard.text();
  return {
    text,
    shrink: () => QuickCard.shrink({ height: QUICK_MESSAGE_HEIGHT }),
    openEditor: () => void QuickCard.openEditor(),
    close: () => void QuickCard.close(),
  };
}

/** Has to finish before the first page: the start already asks for the stored sign-in. */
export async function startNativeApp() {
  setWebsiteOrigin(WEBSITE_ORIGIN);
  let timerChange = (await LearnStatus.takeTimerChange()).change;
  let followTimer: (() => void) | null = null;
  // An import reads its file until it ends, so the files of the last start go now.
  const cleared = removeReceivedFiles().catch(() => undefined);
  const sessionStore = createNativeSessionStore((await SessionStore.read()).entries, SessionStore);
  Object.assign(platform, {
    sessionStore: () => sessionStore,
    saveFile,
    takeSharedFile: (onSlow) => cleared.then(() => takeReceivedFile(onSlow)),
    releaseSharedPackages() {
      for (const copy of receivedPackages) void removeFile(copy).catch(() => undefined);
      receivedPackages = [];
    },
    onSharedFile: (listener) => {
      const handle = DeviceFiles.addListener("fileReceived", listener);
      return () => void handle.then((active) => active.remove());
    },
    supplyScope: () => {
      const { connection } = navigator as Navigator & { connection?: { type?: string; saveData?: boolean } };
      if (connection?.saveData) return "none";
      return connection?.type === "wifi" || connection?.type === "ethernet" ? "media" : "texts";
    },
    setLearning: (learning) => void LearnStatus.setLearning({ learning }),
    outside: {
      allowed: notificationsAllowed,
      allow: async () => (await LearnStatus.requestPermissions()).notifications === "granted",
      show: queueOutside,
      clear: async () => {
        storeQuickDecks(null);
        await LearnStatus.setQuiet({ until: null });
        await queueOutside({ reminders: [], widgets: null, live: null, iconCount: 0 });
      },
      offers: () => LearnStatus.offers(),
      addWidget: (widget) => LearnStatus.addWidget({ widget }),
      onOpened: (listener) => {
        followTarget = listener;
        const first = launchTarget;
        launchTarget = null;
        if (first) listener(first);
        return () => { if (followTarget === listener) followTarget = null; };
      },
      takeTimerChange: () => {
        const change = timerChange;
        timerChange = null;
        return change;
      },
      onTimerChange: (listener) => {
        followTimer = listener;
        return () => { if (followTimer === listener) followTimer = null; };
      },
      allowQuiet: async () => (await LearnStatus.allowQuiet()).allowed,
      setQuiet: (until) => LearnStatus.setQuiet({ until }),
    },
  } satisfies typeof platform);
  void LearnStatus.addListener("opened", openTarget);
  void LearnStatus.addListener("timerChanged", (change) => {
    timerChange = change;
    followTimer?.();
  });
  followTheme();
  // Android enlarges every font size by the system's factor, also those taken from the width of their tile.
  const root = document.documentElement;
  root.style.setProperty("--core-text-zoom", String(parseFloat(getComputedStyle(root).fontSize) / 16));
  // Dialogs and routes have history entries of their own; on the first one Back leaves the app open in the background.
  void App.addListener("backButton", ({ canGoBack }) => {
    if (canGoBack) window.history.back();
    else void App.minimizeApp();
  });
}
