import React from "react";
import type { CardDraftGuard } from "../appScreenProps.ts";
import { ActionDialog } from "../ui/coreUi.tsx";
import { useStableCallback } from "../ui/useStableCallback.ts";

interface PendingLeave {
  run: () => void;
  leave: { title: string; description: string } | null;
}

/** Asks before leaving an open draft; without one `requestLeave` runs at once. */
export function useDeckLeaveGuard(onDraftStateChange: (guard: CardDraftGuard | null) => void) {
  const [pending, setPending] = React.useState<PendingLeave | null>(null);
  const [saving, setSaving] = React.useState(false);
  const guardRef = React.useRef<CardDraftGuard | null>(null);
  const handleDraftStateChange = React.useCallback((guard: CardDraftGuard | null) => {
    guardRef.current = guard;
    onDraftStateChange(guard);
  }, [onDraftStateChange]);
  const requestLeave = useStableCallback((run: () => void) => {
    const guard = guardRef.current;
    if (guard) setPending({ run, leave: "leave" in guard ? guard.leave : null });
    else run();
  });

  async function save() {
    const guard = guardRef.current;
    if (!pending || !guard || !("save" in guard)) return;
    setSaving(true);
    try {
      if (!await guard.save()) return;
      setPending(null);
      pending.run();
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    setPending(null);
    pending?.run();
  }

  const leaveDialog = (
    <ActionDialog
      open={Boolean(pending)}
      destructive={Boolean(pending?.leave)}
      title={pending?.leave?.title ?? "Änderungen übernehmen?"}
      description={pending?.leave?.description ?? "Du hast ungespeicherte Änderungen in diesem Entwurf. Speichere oder verwirf sie, bevor du den Editor verlässt."}
      confirmLabel={pending?.leave ? "Verlassen" : "Speichern"}
      cancelLabel={pending?.leave ? "Weitermachen" : "Weiter bearbeiten"}
      discardLabel={pending?.leave ? undefined : "Verwerfen"}
      confirmLoading={saving}
      restoreFocus={(reason) => { if (reason === "cancel") guardRef.current?.focus(); }}
      onCancel={() => setPending(null)}
      onDiscard={pending?.leave ? undefined : discard}
      onConfirm={() => pending?.leave ? discard() : void save()}
    />
  );
  return { requestLeave, handleDraftStateChange, leaveDialog };
}
