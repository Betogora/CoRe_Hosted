import React from "react";
import { AI_NOT_IN_PLAN, aiQuotaBlock, type AiFeature, type AiPlan, type AiQuotaBlock, type AiQuotaStatus } from "#core/aiQuota.ts";
import type { ToastOptions } from "./feedbackUi.tsx";

export interface AiPlanAccess {
  /** Null until the cloud has answered. */
  status: AiQuotaStatus | null;
  failed: boolean;
  refresh: () => void;
  choose: (plan: AiPlan) => Promise<void>;
  /** Null where the settings cannot open, as in a study session. */
  openPlan: (() => void) | null;
}

export const AiPlanContext = React.createContext<AiPlanAccess | null>(null);

export const AI_PLAN_NAMES: Record<AiPlan, string> = { free: "Free", plus: "Plus", pro: "Pro" };
const FEATURE_NOUNS: Record<AiFeature, string> = {
  variants: "Varianten", card_help: "Fragen an die KI", summaries: "Zusammenfassungen", quizzes: "Quizze", source_cards: "Aufträge für Karten aus einer Quelle",
};
const NOT_IN_PLAN: Record<AiFeature, string> = {
  variants: "Varianten erstellst du", card_help: "Fragen an die KI stellst du", summaries: "Zusammenfassungen mit KI erstellst du",
  quizzes: "Quizze erstellst du", source_cards: "Karten aus einer Quelle erstellst du",
};

/** The quota's month and the first day of the next one, both in UTC like the count itself. */
export function aiQuotaMonth({ resetsAt }: Pick<AiQuotaStatus, "resetsAt">) {
  const next = new Date(resetsAt);
  return {
    month: new Date(next.getTime() - 1).toLocaleDateString("de-DE", { month: "long", timeZone: "UTC" }),
    next: next.toLocaleDateString("de-DE", { day: "numeric", month: "long", timeZone: "UTC" }),
  };
}

export function aiQuotaText(status: AiQuotaStatus, feature: AiFeature, block: AiQuotaBlock) {
  if (block.reason === AI_NOT_IN_PLAN) return `${NOT_IN_PLAN[feature]} ab ${AI_PLAN_NAMES[block.from]}. Dein Tarif ist ${AI_PLAN_NAMES[status.plan]}.`;
  const { month, next } = aiQuotaMonth(status);
  return `Deine ${block.limit.toLocaleString("de-DE")} ${FEATURE_NOUNS[feature]} für ${month} sind aufgebraucht. Ab ${next} gibt es neue.`;
}

/** For actions without a place for the notice: says why the plan does not cover the order. */
export function allowsAiOrder({ status, openPlan }: AiPlanAccess, feature: AiFeature, showToast: (message: string, options: ToastOptions) => void) {
  const block = status && aiQuotaBlock(status, feature);
  if (!status || !block) return true;
  showToast(aiQuotaText(status, feature, block), { tone: "info", ...openPlan ? { action: { label: "Tarif ansehen", onAction: openPlan } } : {} });
  return false;
}
