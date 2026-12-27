import type { DeviceSupplyScope } from "#data/deviceSupply.ts";
import type { HomeWidgetId, LaunchTarget, OutsideContent, TimerChange } from "./outsideApp.ts";
import { takeSharedFile } from "./sharedFile.ts";

/** What the website and the installed app do differently; `nativeApp.ts` replaces the website's answers. */
export interface Platform {
  /** Where the sign-in is kept; its enumerable keys are the entries, as with `localStorage`. */
  sessionStore: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** False when the person cancelled the question where to save the file. */
  saveFile: (file: Blob, name: string) => Promise<boolean>;
  /** The file another app handed over, once; `onSlow` when taking it over needs patience. */
  takeSharedFile: (onSlow: () => void) => Promise<File | null>;
  /** Frees the space of the packages taken over so far. */
  releaseSharedPackages: () => void;
  /** Calls when a file arrives while the app is open; returns the unsubscribe. */
  onSharedFile: (listener: () => void) => () => void;
  /** What may load ahead over the present connection; null on the website, whose browser frees storage on its own. */
  supplyScope: (() => DeviceSupplyScope) | null;
  /** The app keeps the screen on during a study session; the website leaves it to the browser. */
  setLearning: (learning: boolean) => void;
  /** What the device shows of learning while the app is in the background; null on the website, which cannot. */
  outside: {
    /** Whether notifications are allowed. */
    allowed: () => Promise<boolean>;
    /** Asks for the permission when it is still open. */
    allow: () => Promise<boolean>;
    /** Replaces the planned reminders and takes back every shown notification. */
    show: (content: OutsideContent) => Promise<void>;
    /** Takes everything of an account away. */
    clear: () => Promise<void>;
    /** What the home screen of this device takes from an app. */
    offers: () => Promise<{ widgets: boolean; iconCount: boolean; quiet: boolean; quietAllowed: boolean }>;
    addWidget: (widget: HomeWidgetId) => Promise<void>;
    /** Calls for the tap that opened the app and every later one; returns the unsubscribe. */
    onOpened: (listener: (target: LaunchTarget) => void) => () => void;
    /** What a notification did to the learning timer while the app was away, once. */
    takeTimerChange: () => TimerChange | null;
    /** Calls when a change has come in; returns the unsubscribe. */
    onTimerChange: (listener: () => void) => () => void;
    /** Sends the person to the device's settings when it still has to grant switching on „Nicht stören“. */
    allowQuiet: () => Promise<boolean>;
    /** Keeps the device still until then in milliseconds since 1970, or ends that; without the permission nothing happens. */
    setQuiet: (until: number | null) => Promise<void>;
  } | null;
}

export const platform: Platform = {
  sessionStore: () => window.localStorage,
  saveFile: async (file, name) => {
    const link = document.createElement("a"), url = URL.createObjectURL(file);
    link.href = url;
    link.download = name;
    link.click();
    // The browser reads the file after the click; a minute covers the question where to save it.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  },
  takeSharedFile: () => takeSharedFile(),
  releaseSharedPackages() {},
  // The browser opens the page anew for a shared file.
  onSharedFile: () => () => undefined,
  supplyScope: null,
  setLearning() {},
  outside: null,
};
