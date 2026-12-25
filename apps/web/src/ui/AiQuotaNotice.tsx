import React from "react";
import { aiQuotaBlock, type AiFeature } from "#core/aiQuota.ts";
import { ActionButton } from "./actionUi.tsx";
import { AiPlanContext, aiQuotaText } from "./aiPlanContext.ts";
import { StatusMessage } from "./feedbackUi.tsx";

function AiQuotaNotice({ text, onOpenPlan }: { text: string; onOpenPlan: (() => void) | null }) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  // It may replace the field that had the focus.
  React.useEffect(() => { if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true }); }, []);
  return (
    <div ref={ref} tabIndex={-1} className="grid justify-items-start gap-4 outline-none" data-testid="ai-quota-notice">
      <StatusMessage tone="warning" announce="polite">{text}</StatusMessage>
      {onOpenPlan ? <ActionButton type="button" variant="secondary" onClick={onOpenPlan}>Tarif ansehen</ActionButton> : null}
    </div>
  );
}

/**
 * Stands in place of the controls that would start an AI order the plan no longer covers; null while it does, while an
 * order runs, or while the plan is unknown, because the server decides anyway. Asks again whenever an order ends.
 */
export function useAiQuotaNotice(feature: AiFeature, running = false, onLeave?: () => void): React.ReactElement | null {
  const access = React.useContext(AiPlanContext), refresh = access?.refresh, openPlan = access?.openPlan;
  React.useEffect(() => { if (!running) refresh?.(); }, [refresh, running]);
  const block = access?.status && !running ? aiQuotaBlock(access.status, feature) : null;
  if (!access?.status || !block) return null;
  return <AiQuotaNotice text={aiQuotaText(access.status, feature, block)} onOpenPlan={openPlan ? () => { onLeave?.(); openPlan(); } : null} />;
}
