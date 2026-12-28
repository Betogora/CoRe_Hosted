import React from "react";
import { Sparkles } from "lucide-react";
import { aiQuotaBlock, type AiFeature } from "#core/aiQuota.ts";
import { ActionButton } from "./actionUi.tsx";
import { AiPlanContext, aiQuotaMessage } from "./aiPlanContext.ts";
import { SoftPanel } from "./coreUi.tsx";
import { StatusMessage } from "./feedbackUi.tsx";

interface AiQuotaNoticeProps { reason: string; detail: string; onOpenPlan: (() => void) | null; page: boolean }

function AiQuotaNotice({ reason, detail, onOpenPlan, page }: AiQuotaNoticeProps) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  // It may replace the field that had the focus.
  React.useEffect(() => { if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true }); }, []);
  const action = onOpenPlan ? <ActionButton type="button" variant={page ? "primary" : "secondary"} onClick={onOpenPlan}>Tarif ansehen</ActionButton> : null;
  if (page) {
    return (
      <SoftPanel ref={ref} tabIndex={-1} className="mx-auto flex min-h-[214px] w-full max-w-[60rem] flex-col items-center justify-center gap-4 p-6 text-center outline-none sm:p-10" data-testid="ai-quota-notice">
        <Sparkles size={22} className="text-core-secondary" aria-hidden="true" />
        <div className="grid gap-1" role="status" aria-live="polite">
          <p className="core-heading-3 text-core-text [text-wrap:balance]">{reason}</p>
          <p className="core-body text-core-secondary">{detail}</p>
        </div>
        {action}
      </SoftPanel>
    );
  }
  return (
    <div ref={ref} tabIndex={-1} className="grid justify-items-start gap-4 outline-none" data-testid="ai-quota-notice">
      <StatusMessage tone="warning" announce="polite">{reason} {detail}</StatusMessage>
      {action}
    </div>
  );
}

/**
 * Stands in place of the controls that would start an AI order the plan no longer covers; null while it does, while an
 * order runs, or while the plan is unknown, because the server decides anyway. Asks again whenever an order ends.
 * `page` fills an otherwise empty page instead of a place between other controls.
 */
export function useAiQuotaNotice(feature: AiFeature, running = false, { onLeave, page = false }: { onLeave?: () => void; page?: boolean } = {}): React.ReactElement | null {
  const access = React.useContext(AiPlanContext), refresh = access?.refresh, openPlan = access?.openPlan;
  React.useEffect(() => { if (!running) refresh?.(); }, [refresh, running]);
  const block = access?.status && !running ? aiQuotaBlock(access.status, feature) : null;
  if (!access?.status || !block) return null;
  return <AiQuotaNotice {...aiQuotaMessage(access.status, feature, block)} page={page} onOpenPlan={openPlan ? () => { onLeave?.(); openPlan(); } : null} />;
}
