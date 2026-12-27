import React from "react";
import type { ManualImageAttachment } from "../creationWorkflow.ts";
import { restoreManualDraft, storeManualDraft, type ManualDraftSnapshot } from "../manualCreationDraft.ts";
import { ActionDialog } from "../ui/coreUi.tsx";
import { useAppServices } from "../useAppServices.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";

interface OutsideDraft {
  snapshot: ManualDraftSnapshot;
  images?: ManualImageAttachment[];
  /** The editor has the draft, or the person has given it up; until then it may have to be offered again. */
  onSettled?: () => void;
}

/** Opens the editor with what another app handed over; a card already begun there is only replaced after a question. */
export function useOutsideDraft() {
  const { navigation, importSession } = useAppServices();
  const accountId = useWorkspaceValue((snapshot) => snapshot.state?.profile.userId) ?? "";
  const [waiting, setWaiting] = React.useState<OutsideDraft | null>(null);

  function open({ snapshot, images = [], onSettled }: OutsideDraft) {
    setWaiting(null);
    navigation.leaveDraft(() => {
      storeManualDraft(accountId, snapshot, images);
      onSettled?.();
      importSession.renewDraft();
      navigation.navigateToViewNow("neue-karten", { creationMethod: "manual" });
    });
  }

  return {
    openDraft(draft: OutsideDraft) {
      if (restoreManualDraft(accountId)) setWaiting(draft);
      else open(draft);
    },
    question: (
      <ActionDialog
        open={waiting !== null}
        title="Angefangene Karte ersetzen?"
        description="Im Editor liegt noch eine Karte, die du nicht gespeichert hast."
        cancelLabel="Behalten"
        confirmLabel="Ersetzen"
        destructive
        onCancel={() => { waiting?.onSettled?.(); setWaiting(null); }}
        onConfirm={() => { if (waiting) open(waiting); }}
      />
    ),
  };
}
