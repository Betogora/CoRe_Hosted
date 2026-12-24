import { App } from "@capacitor/app";
import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle, type PluginListenerHandle } from "@capacitor/core";
import { setWebsiteOrigin } from "#core/host.ts";
import { createNativeSessionStore } from "./nativeSessionStore.ts";
import { platform } from "./platform.ts";
import { UnreadableSharedFileError } from "./sharedFile.ts";

/** The app's own pages lie on `https://localhost`; server functions and links in mails need the website. */
const WEBSITE_ORIGIN = import.meta.env.VITE_WEBSITE_ORIGIN || "https://core-hosted.vercel.app";
/** Base64 has no padding inside a file when each part but the last is a multiple of three bytes. */
const SAVE_PART_BYTES = 3 * 256 * 1024;

const SessionStore = registerPlugin<{
  read(): Promise<{ entries: Record<string, string> }>;
  write(entry: { key: string; value: string }): Promise<void>;
  remove(entry: { key: string }): Promise<void>;
}>("SessionStore");

const DeviceFiles = registerPlugin<{
  takeReceived(): Promise<{ path?: string; name?: string; type?: string; failed?: boolean }>;
  discardReceived(file: { path: string }): Promise<void>;
  addListener(event: "fileReceived", listener: () => void): Promise<PluginListenerHandle>;
  create(file: { name: string; type: string }): Promise<{ created: boolean }>;
  append(part: { data: string }): Promise<void>;
  finish(): Promise<void>;
}>("DeviceFiles");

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

async function takeReceivedFile() {
  const { path, name, type, failed } = await DeviceFiles.takeReceived();
  const unreadable = () => new UnreadableSharedFileError("Die Datei konnte nicht gelesen werden.");
  if (failed) throw unreadable();
  if (!path) return null;
  try {
    const response = await fetch(Capacitor.convertFileSrc(path));
    // Android may empty the cache while the file waits for the sign-in.
    if (!response.ok) throw unreadable();
    return new File([await response.blob()], name ?? "Geteilte Datei", { type: type ?? "" });
  } finally {
    await DeviceFiles.discardReceived({ path });
  }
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
  const sessionStore = createNativeSessionStore((await SessionStore.read()).entries, SessionStore);
  Object.assign(platform, {
    sessionStore: () => sessionStore,
    saveFile,
    takeSharedFile: takeReceivedFile,
    onSharedFile: (listener) => {
      const handle = DeviceFiles.addListener("fileReceived", listener);
      return () => void handle.then((active) => active.remove());
    },
  } satisfies typeof platform);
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
