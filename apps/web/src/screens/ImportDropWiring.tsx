import React from "react";
import { sharedFileTarget } from "../sharedFile.ts";
import { AppFileDrop } from "../ui/AppFileDrop.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { useAppServices } from "../useAppServices.ts";

/** Hands a file dropped on the app, or shared to the installed app, to the creation path that takes it. */
export function ImportDropWiring() {
  const { navigation, importSession } = useAppServices();
  const showToast = useToast();
  const { session, sharedFile, setSharedFile, pendingFile, setPendingFile } = importSession;
  const onTarget = navigation.activeView === "neue-karten" && pendingFile !== null && navigation.creationMethod === sharedFileTarget(pendingFile.name);
  // A draft that held the way to the creation back keeps the app where it is, and the file is dropped with it.
  React.useEffect(() => {
    if (pendingFile && !onTarget && !navigation.pendingNavigation) setPendingFile(null);
  }, [navigation.pendingNavigation, onTarget, pendingFile, setPendingFile]);

  const open = (file: File, target: "import" | "ai-source") => {
    if (target === "import" && (session.isParsing || session.job?.status === "committing")) {
      showToast("Ein Import läuft gerade. Lege das Paket danach noch einmal ab.", { tone: "info" });
      return;
    }
    setPendingFile(file);
    navigation.navigateToView("neue-karten", { creationMethod: target });
  };
  React.useEffect(() => {
    if (!sharedFile) return;
    setSharedFile(null);
    const target = sharedFileTarget(sharedFile.name);
    if (target) open(sharedFile, target);
    else showToast("CoRe übernimmt nur Anki-Pakete (.apkg, .colpkg) und PDFs.", { tone: "info" });
  }, [sharedFile]);

  return (
    <AppFileDrop
      title="Zum Importieren ablegen"
      caption="Anki-Paket (.apkg, .colpkg)"
      onFile={(file) => {
        if (sharedFileTarget(file.name) === "import") open(file, "import");
        else showToast("Hier kannst du nur Anki-Pakete (.apkg, .colpkg) ablegen.", { tone: "info" });
      }}
    />
  );
}
