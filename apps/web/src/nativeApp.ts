import { App } from "@capacitor/app";
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle, type PluginListenerHandle } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import { setWebsiteOrigin } from "#core/host.ts";
import { REMINDER_DAYS } from "./learnReminders.ts";
import { createNativeSessionStore } from "./nativeSessionStore.ts";
import type { LaunchTarget, LiveLearning, OutsideContent, TodayStatus } from "./outsideApp.ts";
import { platform } from "./platform.ts";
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
  setToday(options: { today: TodayStatus | null }): Promise<void>;
  setIconCount(options: { count: number }): Promise<void>;
  showLive(live: LiveLearning): Promise<void>;
  setLearning(options: { learning: boolean }): Promise<void>;
  offers(): Promise<{ widget: boolean; iconCount: boolean }>;
  addWidget(): Promise<void>;
  addListener(event: "opened", listener: (target: LaunchTarget) => void): Promise<PluginListenerHandle>;
}>("LearnStatus");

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
  if (!target) return new File([], name, { type });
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
      ? "Für diese Datei ist auf dem Gerät nicht genug Speicher frei."
      : "Die Datei konnte nicht gelesen werden.", { cause: error });
  } finally {
    window.clearTimeout(slow);
  }
}

const REMINDER_CHANNEL = "lernerinnerungen";
let shown = Promise.resolve();

const notificationsAllowed = async () => (await LocalNotifications.checkPermissions()).display === "granted";

async function showOutside({ reminders, today, live, iconCount }: OutsideContent) {
  if (today !== undefined) await LearnStatus.setToday({ today });
  if (iconCount !== undefined) await LearnStatus.setIconCount({ count: iconCount });
  await LocalNotifications.cancel({ notifications: Array.from({ length: REMINDER_DAYS }, (_, index) => ({ id: index + 1 })) });
  await LocalNotifications.removeAllDeliveredNotifications();
  if ((!reminders.length && !live) || !await notificationsAllowed()) return;
  if (live) await LearnStatus.showLive(live);
  if (!reminders.length) return;
  await LocalNotifications.createChannel({ id: REMINDER_CHANNEL, name: "Lernerinnerungen" });
  await LocalNotifications.schedule({
    notifications: reminders.map(({ at, text, count }, index) => ({
      id: index + 1,
      title: "Zeit zum Lernen",
      body: text,
      badge: count,
      channelId: REMINDER_CHANNEL,
      schedule: { at, allowWhileIdle: true },
      // Android may show it up to an hour later; exact alarms need a permission of their own.
      isExactNotification: false,
    })),
  });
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

/** Has to finish before the first page: the start already asks for the stored sign-in. */
export async function startNativeApp() {
  setWebsiteOrigin(WEBSITE_ORIGIN);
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
      allow: async () => (await LocalNotifications.requestPermissions()).display === "granted",
      show: queueOutside,
      clear: () => queueOutside({ reminders: [], today: null, live: null, iconCount: 0 }),
      offers: () => LearnStatus.offers(),
      addWidget: () => LearnStatus.addWidget(),
      onOpened: (listener) => {
        followTarget = listener;
        const first = launchTarget;
        launchTarget = null;
        if (first) listener(first);
        return () => { if (followTarget === listener) followTarget = null; };
      },
    },
  } satisfies typeof platform);
  void LearnStatus.addListener("opened", openTarget);
  void LocalNotifications.addListener("localNotificationActionPerformed", () => openTarget({ view: "learn" }));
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
