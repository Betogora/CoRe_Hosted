import React from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { checkAccountPassword, loadAccountSize } from "#data/accountDeletion.ts";
import { formatCloudAuthError } from "#data/cloudAuth.ts";
import type { Database } from "#data/database.types.ts";
import type { Workspace } from "#data/workspace.ts";
import type { AccountMediaStore } from "./mediaStore.ts";
import type { useLearningContent } from "./useLearningContent.ts";
import type { useToast } from "./ui/feedbackUi.tsx";

const UNSENT_CHANGES = "Nicht alle Änderungen dieses Geräts sind schon in der Cloud. Versuche es mit Verbindung noch einmal.";

function saveFile(file: Blob, name: string) {
  const link = document.createElement("a"), url = URL.createObjectURL(file);
  link.href = url;
  link.download = name;
  link.click();
  // The browser reads the file after the click; a minute covers the question where to save it.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Download and deletion of the signed-in account. The download goes on while the settings are closed. */
export function useAccountData({ cloud, user, workspace, mediaStore, learningContent, deleteAccount, showToast }: {
  cloud: SupabaseClient<Database>;
  user: User | null;
  workspace: Workspace | null;
  mediaStore: AccountMediaStore | null;
  learningContent: ReturnType<typeof useLearningContent>;
  deleteAccount: (password: string) => Promise<void>;
  showToast: ReturnType<typeof useToast>;
}) {
  /** Null while no download runs. */
  const [downloadPercent, setDownloadPercent] = React.useState<number | null>(null);
  const running = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => running.current?.abort(), [user?.id]);

  async function download() {
    if (running.current || !user || !workspace || !mediaStore || !learningContent) return;
    const controller = running.current = new AbortController(), { signal } = controller;
    setDownloadPercent(0);
    try {
      // The archive comes from the cloud, so what this device has not sent yet goes there first.
      const synced = await workspace.sync.syncNow();
      const media = await mediaStore.syncQueuedMedia().result;
      if (!synced || synced.deferred || media.status === "local-pending") throw new Error(UNSENT_CHANGES);
      await learningContent.uploadPending();
      const { exportAccount } = await import("#data/accountExport.ts");
      const { file, missingMedia } = await exportAccount(cloud, user.id, {
        localMedia: mediaStore.storedMedia,
        onProgress: ({ loadedBytes, totalBytes }) => { if (!signal.aborted) setDownloadPercent(totalBytes ? Math.floor(loadedBytes / totalBytes * 100) : 0); },
        signal,
      });
      saveFile(file, `CoRe-Daten-${new Date().toLocaleDateString("sv-SE")}.zip`);
      const missing = missingMedia + media.progress.total - media.progress.completed;
      showToast(missing ? `Heruntergeladen. ${missing.toLocaleString("de-DE")} ${missing === 1 ? "Mediendatei fehlt" : "Mediendateien fehlen"} in der Cloud.` : "Deine Daten sind heruntergeladen.");
    } catch (error) {
      if (signal.aborted) return;
      // Other files of the archive may still be loading.
      controller.abort();
      showToast(formatCloudAuthError(error, "Der Download ist fehlgeschlagen. Versuche es noch einmal."), { tone: "error" });
    } finally {
      running.current = null;
      setDownloadPercent(null);
    }
  }

  return {
    download,
    downloadPercent,
    loadSize: () => loadAccountSize(cloud),
    checkPassword: (password: string) => checkAccountPassword(cloud, user!.email!, password),
    deleteAccount,
  };
}
