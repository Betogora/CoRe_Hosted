import { takeSharedFile } from "./sharedFile.ts";

/** What the website and the installed app do differently; `nativeApp.ts` replaces the website's answers. */
export interface Platform {
  /** Where the sign-in is kept; its enumerable keys are the entries, as with `localStorage`. */
  sessionStore: () => Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** False when the person cancelled the question where to save the file. */
  saveFile: (file: Blob, name: string) => Promise<boolean>;
  /** The file another app handed over, once. */
  takeSharedFile: () => Promise<File | null>;
  /** Calls when a file arrives while the app is open; returns the unsubscribe. */
  onSharedFile: (listener: () => void) => () => void;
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
  takeSharedFile,
  // The browser opens the page anew for a shared file.
  onSharedFile: () => () => undefined,
};
