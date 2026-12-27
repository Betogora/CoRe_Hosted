import React from "react";
import { Check } from "lucide-react";
import { AI_FEATURES, AI_PLANS, aiQuotaBlock, AI_NOT_IN_PLAN, type AiFeature, type AiPlan, type AiQuotaStatus } from "#core/aiQuota.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { AI_PLAN_NAMES, AiPlanContext, aiQuotaMonth } from "../ui/aiPlanContext.ts";
import { CoreTag } from "../ui/coreUi.tsx";
import { StatusMessage } from "../ui/feedbackUi.tsx";

const FEATURE_LABELS: Record<AiFeature, string> = { variants: "Varianten", card_help: "Erklär mal", summaries: "Zusammenfassungen", quizzes: "Quizze", source_cards: "Karten aus einer Quelle" };
const amount = (count: number) => count.toLocaleString("de-DE");

/** At most three lines, so that the usage below stays in reach on a phone. */
function planPoints(limits: Record<AiFeature, number>) {
  return [
    `${amount(limits.variants)} Varianten und ${amount(limits.card_help)} Fragen an die KI`,
    `${amount(limits.summaries)} Zusammenfassungen mit Mindmap`,
    ...(limits.quizzes ? [`${amount(limits.quizzes)} Quizze, ${amount(limits.source_cards)}-mal Karten aus einer Quelle`] : []),
  ];
}

function Usage({ status }: { status: AiQuotaStatus }) {
  const { month, next } = aiQuotaMonth(status);
  return (
    <div className="core-settings-group">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="core-heading-3 text-core-text">Deine KI-Nutzung im {month}</h3>
        <span className="core-body text-core-muted">Neu ab {next}</span>
      </div>
      <div className="core-settings-list" data-testid="ai-usage">
        {AI_FEATURES.map((feature) => {
          const limit = status.limits[status.plan][feature], left = Math.max(0, limit - status.used[feature]), block = aiQuotaBlock(status, feature);
          return (
            <div key={feature} className="grid gap-2 py-3">
              <div className="flex items-baseline justify-between gap-4">
                <span className="core-settings-row-title">{FEATURE_LABELS[feature]}</span>
                {block?.reason === AI_NOT_IN_PLAN ? <CoreTag tone="neutral">Ab {AI_PLAN_NAMES[block.from]}</CoreTag>
                  : block ? <CoreTag tone="warning">Aufgebraucht</CoreTag>
                    : <span className="core-settings-row-value">Noch {amount(left)} von {amount(limit)}</span>}
              </div>
              {limit ? <div className="h-1.5 overflow-hidden rounded-round bg-core-subtle" aria-hidden="true"><div className="h-full rounded-round bg-core-action" style={{ width: `${left / limit * 100}%` }} /></div> : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function PlanSettings() {
  const access = React.useContext(AiPlanContext);
  const { status = null, failed = false, refresh, choose } = access ?? {};
  const [choosing, setChoosing] = React.useState<AiPlan | null>(null);
  const [error, setError] = React.useState("");
  React.useEffect(() => refresh?.(), [refresh]);

  async function select(plan: AiPlan) {
    if (!choose || choosing || plan === status?.plan) return;
    setChoosing(plan);
    setError("");
    try {
      await choose(plan);
    } catch {
      setError("Der Tarif konnte nicht gewechselt werden. Prüfe deine Verbindung.");
    } finally {
      setChoosing(null);
    }
  }

  return (
    <section className="core-settings-section" aria-labelledby="settings-plan-heading">
      <h2 id="settings-plan-heading" tabIndex={-1} className="core-heading-2 text-core-text outline-none">Tarif</h2>
      {status ? <>
        <StatusMessage tone="info">Im Moment sind alle Tarife kostenlos. Wähle frei.</StatusMessage>
        <div className="grid gap-2 sm:grid-cols-3 sm:gap-3" role="group" aria-label="Tarif wählen">
          {AI_PLANS.map((plan) => {
            const current = plan === status.plan;
            return (
              <button key={plan} type="button" className="core-plan-card" aria-pressed={current} aria-busy={choosing === plan} disabled={choosing !== null} onClick={() => void select(plan)}>
                <span className="flex min-h-7 items-center justify-between gap-2"><span className="core-heading-3">{AI_PLAN_NAMES[plan]}</span>{current ? <CoreTag tone="success">Dein Tarif</CoreTag> : null}</span>
                {planPoints(status.limits[plan]).map((point) => <span key={point} className="flex gap-2 core-body"><Check className="mt-1 shrink-0 text-core-muted" size={14} aria-hidden="true" /><span>{point}</span></span>)}
              </button>
            );
          })}
        </div>
        {error ? <StatusMessage tone="error" announce="assertive">{error}</StatusMessage> : null}
        <Usage status={status} />
      </> : failed ? <div className="grid justify-items-start gap-3">
        <StatusMessage tone="error" announce="assertive">Dein Tarif konnte nicht geladen werden.</StatusMessage>
        <ActionButton type="button" variant="secondary" onClick={refresh}>Erneut laden</ActionButton>
      </div> : <p role="status" className="core-body text-core-muted">Tarif wird geladen …</p>}
    </section>
  );
}
