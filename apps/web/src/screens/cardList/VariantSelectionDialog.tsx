import React from "react";
import { Sparkles } from "lucide-react";
import type { VariantCandidates } from "#data/cardVariantBatch.ts";
import { ActionButton } from "../../ui/actionUi.tsx";
import { DialogFrame } from "../../ui/DialogFrame.tsx";

export interface SelectionVariantActions {
  /** The cards a run would generate for. */
  count: (cardIds: string[], signal: AbortSignal) => Promise<VariantCandidates>;
  /** False when no run started. */
  start: (candidates: VariantCandidates) => boolean;
}

export function VariantSelectionDialog({ selectedCount, count, onGenerate, onClose }: {
  selectedCount: number;
  count: (signal: AbortSignal) => Promise<VariantCandidates>;
  onGenerate: (candidates: VariantCandidates) => void;
  onClose: () => void;
}) {
  const [candidates, setCandidates] = React.useState<VariantCandidates | null>(null);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    const controller = new AbortController();
    count(controller.signal).then(
      (counted) => { if (!controller.signal.aborted) setCandidates(counted); },
      (reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Die Karten konnten nicht geprüft werden."); },
    );
    return () => controller.abort();
  }, [count]);
  const missing = candidates?.cardIds.length ?? 0;
  const impossible = candidates ? selectedCount - missing - candidates.covered : 0;
  const rows = [
    ["Ausgewählt", selectedCount],
    ["Ohne Variante", candidates && missing],
    ["Schon versorgt", candidates && candidates.covered],
    ...(impossible > 0 ? [["Nicht möglich", impossible]] : []),
  ] as Array<[string, number | null]>;
  return (
    <DialogFrame
      open
      size="s"
      title="Varianten generieren"
      testId="variant-selection-dialog"
      onClose={onClose}
      footer={(
        <>
          <ActionButton variant="secondary" onClick={onClose}>Abbrechen</ActionButton>
          <ActionButton variant="primary" icon={Sparkles} loading={!candidates && !error} disabled={!missing} onClick={() => { onClose(); onGenerate(candidates!); }}>{missing ? `${missing.toLocaleString("de-DE")} vorbereiten` : "Vorbereiten"}</ActionButton>
        </>
      )}
    >
      <dl className="grid gap-2 core-body">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4">
            <dt className="text-core-secondary">{label}</dt>
            <dd className="font-semibold tabular-nums text-core-text">{value === null ? "…" : value.toLocaleString("de-DE")}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 core-body text-core-secondary" role="status">
        {error || (!candidates ? "Die Karten werden geprüft …"
          : missing === 0 ? "Für diese Auswahl gibt es nichts zu generieren."
            : missing === 1 ? "1 neue Variante wird generiert." : `${missing.toLocaleString("de-DE")} neue Varianten werden generiert.`)}
      </p>
    </DialogFrame>
  );
}
