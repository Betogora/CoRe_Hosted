import React from "react";
import { createCreationWorkflow } from "../creationWorkflow.ts";
import { newManualDraft } from "../manualCreationDraft.ts";
import { sharedFileTarget } from "../sharedFile.ts";
import { AppFileDrop } from "../ui/AppFileDrop.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { useAppServices } from "../useAppServices.ts";
import { SharedImageDialog, type SharedImageUse } from "./SharedImageDialog.tsx";
import { useOutsideDraft } from "./useOutsideDraft.tsx";

/** Hands a file dropped on the app, or shared to the installed app, to the creation path that takes it. */
export function ImportDropWiring() {
  const { navigation, importSession, mediaStore } = useAppServices();
  const { openDraft, question } = useOutsideDraft();
  const [sharedImage, setSharedImage] = React.useState<File | null>(null);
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
    else if (sharedFile.type.startsWith("image/")) setSharedImage(sharedFile);
    else showToast("CoRe übernimmt nur Anki-Pakete (.apkg, .colpkg), PDFs und Bilder.", { tone: "info" });
  }, [sharedFile]);

  async function useImage(image: File, use: SharedImageUse) {
    setSharedImage(null);
    try {
      const prepared = await createCreationWorkflow(mediaStore ? { mediaStore } : {}).prepareManualImage(image);
      const html = `<p><img src="${prepared.sha1}"></p>`;
      openDraft({ snapshot: newManualDraft(use === "occlusion" ? { occlusionImage: prepared.sha1 } : { [use]: html }), images: [prepared] });
    } catch {
      showToast("Das Bild konnte nicht geöffnet werden. Teile es noch einmal oder wähle es im Editor aus.", { tone: "error" });
    }
  }

  return (<>
    {sharedImage ? <SharedImageDialog image={sharedImage} onUse={(use) => void useImage(sharedImage, use)} onClose={() => setSharedImage(null)} /> : null}
    {question}
    <AppFileDrop
      title="Zum Importieren ablegen"
      caption="Anki-Paket (.apkg, .colpkg)"
      onFile={(file) => {
        if (sharedFileTarget(file.name) === "import") open(file, "import");
        else showToast("Hier kannst du nur Anki-Pakete (.apkg, .colpkg) ablegen.", { tone: "info" });
      }}
    />
  </>);
}
