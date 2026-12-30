import React from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { checkAccountPassword, loadAccountSize } from "#data/accountDeletion.ts";
import { ACCOUNT_PROVIDER_NAMES, accountSignInMethods, knownAccountProviders, type AccountProvider } from "#data/accountProviders.ts";
import { formatCloudAuthError, signInWithProvider } from "#data/cloudAuth.ts";
import type { Database } from "#data/database.types.ts";
import type { Workspace } from "#data/workspace.ts";
import { startDeletionConfirmation, takeDeletionConfirmation } from "./deletionConfirmation.ts";
import type { AccountMediaStore } from "./mediaStore.ts";
import type { useAccountWorkspace } from "./useAccountWorkspace.ts";
import type { useLearningContent } from "./useLearningContent.ts";
import type { useToast } from "./ui/feedbackUi.tsx";

const tabStorage = () => window.sessionStorage;
const UNSENT_CHANGES = "Einige Änderungen sind noch nicht synchronisiert. Geh online und versuche es erneut.";

function saveFile(file: Blob, name: string) {
  const link = document.createElement("a"), url = URL.createObjectURL(file);
  link.href = url;
  link.download = name;
  link.click();
  // The browser reads the file after the click; a minute covers the question where to save it.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Download and deletion of the signed-in account. The download goes on while the settings are closed. */
export function useAccountData({ cloud, user, workspace, mediaStore, learningContent, deleteAccount, ready, openAccountSettings, showToast }: {
  cloud: SupabaseClient<Database>;
  user: User | null;
  workspace: Workspace | null;
  mediaStore: AccountMediaStore | null;
  learningContent: ReturnType<typeof useLearningContent>;
  deleteAccount: ReturnType<typeof useAccountWorkspace>["deleteAccount"];
  /** The app is open and can show a deletion that was confirmed at a provider. */
  ready: boolean;
  openAccountSettings: () => void;
  showToast: ReturnType<typeof useToast>;
}) {
  /** Null while no download runs. */
  const [downloadPercent, setDownloadPercent] = React.useState<number | null>(null);
  const running = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => running.current?.abort(), [user?.id]);

  /** The provider at which the account has just confirmed its deletion. */
  const [confirmedBy, setConfirmedBy] = React.useState<AccountProvider | null>(null);
  const takeConfirmation = React.useEffectEvent(() => {
    const confirmation = user && takeDeletionConfirmation(tabStorage, user.id);
    if (!confirmation) return;
    const { provider, outcome } = confirmation;
    if (outcome === "cancelled") showToast("Abgebrochen. Dein Konto bleibt bestehen.");
    else if (outcome === "failed") showToast(`Die Anmeldung mit ${ACCOUNT_PROVIDER_NAMES[provider]} hat nicht geklappt. Dein Konto bleibt bestehen.`, { tone: "error" });
    else if (outcome === "other-account") showToast("Du hast dich mit einem anderen Konto angemeldet. Gelöscht wurde nichts.", { tone: "error" });
    else {
      setConfirmedBy(provider);
      openAccountSettings();
    }
  });
  React.useEffect(() => { if (ready) takeConfirmation(); }, [ready, user?.id]);
  const linked = accountSignInMethods(user);
  const providers = knownAccountProviders(linked);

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
      showToast(missing ? `Download fertig. Im Konto ${missing === 1 ? "fehlt 1 Bild oder Ton" : `fehlen ${missing.toLocaleString("de-DE")} Bilder oder Töne`}.` : "Deine Daten sind heruntergeladen.");
    } catch (error) {
      if (signal.aborted) return;
      // Other files of the archive may still be loading.
      controller.abort();
      showToast(formatCloudAuthError(error, "Der Download hat nicht geklappt. Versuche es erneut."), { tone: "error" });
    } finally {
      running.current = null;
      setDownloadPercent(null);
    }
  }

  return {
    download,
    downloadPercent,
    loadSize: () => loadAccountSize(cloud),
    /** How the account can confirm its deletion. */
    hasPassword: linked.includes("email") || !providers.length,
    providers,
    confirmedBy,
    clearConfirmation: () => setConfirmedBy(null),
    async confirmWith(provider: AccountProvider) {
      startDeletionConfirmation(tabStorage, { userId: user!.id, provider });
      await signInWithProvider(cloud, provider, { email: user!.email });
    },
    checkPassword: (password: string) => checkAccountPassword(cloud, user!.email!, password),
    deleteAccount,
  };
}
