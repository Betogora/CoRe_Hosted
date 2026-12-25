import { cloudAccountExists } from "#data/accountDeletion.ts";
import { deleteAccountMedia } from "./mediaStore.ts";
import { terminateReplicaWorkers } from "./replicaStart.ts";
import { platform } from "./platform.ts";
import { storedAccountId } from "./startSession.ts";
import { getSupabaseBrowserClient } from "./supabaseClient.ts";

/** Another tab of the account, or a worker just ended, holds the file a little longer. */
const REMOVAL_ATTEMPTS = 10;
const RETRY_MS = 1_000;
const REPLICA_FILE = /^core-v\d+-([0-9a-f-]{36})\.db$/;

/** Every store of an account carries its ID in the name; only the media share one database. */
async function removeAccountFromDevice(userId: string, files: FileSystemDirectoryHandle, fileNames: string[]) {
  await deleteAccountMedia(userId);
  for (const { name } of await indexedDB.databases()) {
    if (!name?.includes(userId)) continue;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      // Another tab still reads it; the browser deletes it as soon as that tab lets go.
      request.onblocked = () => resolve();
    });
  }
  for (const key of Object.keys(localStorage)) {
    if (key.includes(userId) || localStorage.getItem(key) === userId) localStorage.removeItem(key);
  }
  // Last and with the database after its journal: while the file exists, the next visit to the login tries again.
  for (const name of fileNames.filter((candidate) => candidate.includes(userId)).sort().reverse()) {
    await files.removeEntry(name).catch((error: unknown) => { if ((error as Error)?.name !== "NotFoundError") throw error; });
  }
}

/** The device on which an account was deleted and every other one that knows it: each asks the cloud before the login. */
export async function removeDeletedAccounts() {
  const client = getSupabaseBrowserClient();
  const files = await navigator.storage.getDirectory();
  const fileNames: string[] = [];
  // TypeScript's DOM library leaves out the listing.
  for await (const name of (files as unknown as { keys(): AsyncIterable<string> }).keys()) fileNames.push(name);
  for (const userId of fileNames.flatMap((name) => REPLICA_FILE.exec(name)?.[1] ?? [])) {
    if (await cloudAccountExists(client, userId)) continue;
    if (storedAccountId(window.location, platform.sessionStore) === userId) await client.auth.signOut({ scope: "local" });
    terminateReplicaWorkers(userId);
    for (let attempt = 1; ; attempt += 1) {
      try {
        await removeAccountFromDevice(userId, files, fileNames);
        break;
      } catch (error) {
        if (attempt === REMOVAL_ATTEMPTS) throw error;
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
  }
}
