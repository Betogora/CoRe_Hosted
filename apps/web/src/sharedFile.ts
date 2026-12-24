/** Where `apps/web/public/sw.js` leaves a file shared to the installed app (Web Share Target) until the app takes it. */
const SHARED_FILE_CACHE = "core-shared-file";
const SHARED_FILE_URL = "/__core-shared-file";

/** The other app named a file it does not let CoRe read; the message is shown. */
export class UnreadableSharedFileError extends Error {}

/** The creation path a shared or dropped file opens; null for a file no path takes. */
export function sharedFileTarget(fileName: string): "import" | "ai-source" | null {
  if (/\.(apkg|colpkg)$/i.test(fileName)) return "import";
  if (/\.pdf$/i.test(fileName)) return "ai-source";
  return null;
}

/** The file shared to the app, once: taking it removes it. Null without one or without Cache Storage. */
export async function takeSharedFile(storage: Pick<CacheStorage, "has" | "open" | "delete"> | undefined = globalThis.caches): Promise<File | null> {
  if (!storage || !(await storage.has(SHARED_FILE_CACHE))) return null;
  const response = await (await storage.open(SHARED_FILE_CACHE)).match(SHARED_FILE_URL);
  await storage.delete(SHARED_FILE_CACHE);
  if (!response) return null;
  const name = decodeURIComponent(response.headers.get("X-Core-File-Name") ?? "") || "Geteilte Datei";
  return new File([await response.blob()], name, { type: response.headers.get("Content-Type") ?? "" });
}
