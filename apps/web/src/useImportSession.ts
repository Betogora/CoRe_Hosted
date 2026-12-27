import React from "react";
import { createEmptyApkgImportSession, disposeApkgImportPreview, hasVisibleApkgImportSession, type ApkgImportSession } from "./apkgImportSession.ts";
import type { ImportCommands } from "#data/importCommands.ts";
import { platform } from "./platform.ts";
import { UnreadableSharedFileError } from "./sharedFile.ts";
import { useToast } from "./ui/feedbackUi.tsx";
import { useUnloadWarning } from "./useUnloadWarning.ts";

export function useImportSession(commands: ImportCommands | null, accountId: string | null, retranslationReady: boolean, openImport: () => void) {
  const showToast = useToast();
  const [session, setSessionState] = React.useState<ApkgImportSession>(() => createEmptyApkgImportSession());
  const sessionRef = React.useRef(session);
  /** A file dropped on or shared to the app that the import or the source creation has not taken yet. */
  const [pendingFile, setPendingFile] = React.useState<File | null>(null);
  /** A file another app handed over, until a screen that can open it is shown. */
  const [sharedFile, setSharedFile] = React.useState<File | null>(null);
  /** Changes when a draft from outside replaces the one in the open editor. */
  const [draftKey, setDraftKey] = React.useState(0);
  const accountIdRef = React.useRef<string | null>(null);

  const setSession = React.useCallback((update: React.SetStateAction<ApkgImportSession>) => {
    setSessionState((current) => {
      const next = typeof update === "function" ? update(current) : update;
      sessionRef.current = next;
      return next;
    });
  }, []);

  const reset = React.useCallback((disposeWorker = true) => {
    const current = sessionRef.current;
    if (disposeWorker && !current.isParsing) disposeApkgImportPreview(current);
    setSession(createEmptyApkgImportSession(current.version + 1));
  }, [setSession]);

  const isCurrent = React.useCallback(
    (version: number) => sessionRef.current.version === version,
    [],
  );

  React.useEffect(() => {
    if (accountIdRef.current === accountId) return;
    disposeApkgImportPreview(sessionRef.current);
    accountIdRef.current = accountId;
    reset(false);
  }, [accountId, reset]);

  React.useEffect(() => () => disposeApkgImportPreview(sessionRef.current), []);

  React.useEffect(() => commands?.followSyncStatus(), [commands]);

  React.useEffect(() => {
    if (!commands) return undefined;
    let active = true;
    void commands.getInterruptedImport().then((interrupted) => {
      if (!active || !interrupted) return;
      showToast(`Import von „${interrupted.fileName}“ unterbrochen.`, { tone: "info", action: { label: "Fortsetzen", onAction: openImport } });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [commands, openImport, showToast]);

  // Here and not in a screen: taking over a large file goes on while the person moves through the app.
  React.useEffect(() => {
    if (!commands) return undefined;
    let active = true;
    const take = () => void platform.takeSharedFile(() => { if (active) showToast("Die Datei wird geladen …", { tone: "info" }); }).then((file) => {
      if (active && file) setSharedFile(file);
    }).catch((error: unknown) => {
      if (active && error instanceof UnreadableSharedFileError) showToast(error.message, { tone: "error" });
    });
    take();
    const unsubscribe = platform.onSharedFile(take);
    return () => { active = false; unsubscribe(); };
  }, [commands, showToast]);

  const packageInUse = Boolean(sharedFile || pendingFile) || hasVisibleApkgImportSession(session);
  React.useEffect(() => { if (!packageInUse) platform.releaseSharedPackages(); }, [packageInUse]);

  useUnloadWarning(session.isParsing);

  React.useEffect(() => {
    if (!retranslationReady || !commands) return undefined;
    let active = true;
    void commands.retranslate()
      .then((count) => {
        if (!active || count === 0) return;
        showToast(`${count.toLocaleString("de-DE")} ${count === 1 ? "Inhalt" : "Inhalte"} mit verbesserter Darstellung aktualisiert.`, { tone: "info" });
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [commands, retranslationReady, showToast]);

  return {
    session,
    setSession,
    sharedFile,
    setSharedFile,
    pendingFile,
    setPendingFile,
    draftKey,
    renewDraft: () => setDraftKey((key) => key + 1),
    reset,
    isCurrent,
    hasVisibleSession: () => hasVisibleApkgImportSession(sessionRef.current),
  };
}
