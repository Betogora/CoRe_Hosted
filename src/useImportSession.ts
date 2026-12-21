import React from "react";
import { createEmptyApkgImportSession, disposeApkgImportPreview, hasVisibleApkgImportSession, type ApkgImportSession } from "./apkgImportSession.ts";
import type { ImportCommands } from "./importCommands.ts";
import { useToast } from "./ui/feedbackUi.tsx";

export function useImportSession(commands: ImportCommands | null, accountId: string | null, retranslationReady: boolean, openImport: () => void) {
  const showToast = useToast();
  const [session, setSessionState] = React.useState<ApkgImportSession>(() => createEmptyApkgImportSession());
  const sessionRef = React.useRef(session);
  /** A file dropped on or shared to the app that the import or the source creation has not taken yet. */
  const [pendingFile, setPendingFile] = React.useState<File | null>(null);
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

  // A new workspace of the same account carries on the cloud confirmations its predecessor still waited for.
  const previousCommands = React.useRef<ImportCommands | null>(null);
  React.useEffect(() => {
    if (!commands) return undefined;
    if (previousCommands.current && previousCommands.current !== commands) commands.continuePendingFrom(previousCommands.current);
    previousCommands.current = commands;
    return commands.followSyncStatus();
  }, [commands]);

  React.useEffect(() => {
    if (!commands) return undefined;
    let active = true;
    void commands.getInterruptedImport().then((interrupted) => {
      if (!active || !interrupted) return;
      showToast(`Import von „${interrupted.fileName}“ unterbrochen.`, { tone: "info", action: { label: "Fortsetzen", onAction: openImport } });
    }).catch(() => undefined);
    return () => { active = false; };
  }, [commands, openImport, showToast]);

  React.useEffect(() => {
    if (!session.isParsing) return undefined;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [session.isParsing]);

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
    pendingFile,
    setPendingFile,
    reset,
    isCurrent,
    hasVisibleSession: () => hasVisibleApkgImportSession(sessionRef.current),
    discard() {
      disposeApkgImportPreview(sessionRef.current);
      reset(false);
    },
  };
}
