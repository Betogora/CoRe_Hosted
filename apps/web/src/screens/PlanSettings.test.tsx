import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { AiQuotaStatus } from "#core/aiQuota.ts";
import { AiPlanContext, type AiPlanAccess } from "../ui/aiPlanContext.ts";
import { useAiQuotaNotice } from "../ui/AiQuotaNotice.tsx";
import { PlanSettings } from "./PlanSettings.tsx";

const status: AiQuotaStatus = {
  plan: "free", resetsAt: "2099-01-01T00:00:00+00:00",
  used: { variants: 14, card_help: 0, summaries: 3, quizzes: 0, source_cards: 0 },
  limits: {
    free: { variants: 300, card_help: 50, summaries: 3, quizzes: 0, source_cards: 0 },
    plus: { variants: 10_000, card_help: 1_000, summaries: 50, quizzes: 30, source_cards: 30 },
    pro: { variants: 100_000, card_help: 5_000, summaries: 200, quizzes: 150, source_cards: 150 },
  },
};
const text = (element: React.ReactElement, access: Partial<AiPlanAccess> = {}) => renderToStaticMarkup(
  <AiPlanContext.Provider value={{ status, failed: false, refresh: () => undefined, choose: async () => undefined, openPlan: () => undefined, ...access }}>{element}</AiPlanContext.Provider>,
).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

test("the plan area shows what is left in the UTC month the cloud counts", () => {
  const shown = text(<PlanSettings />);
  assert.match(shown, /Deine KI-Nutzung im Dezember Neu ab 1\. Januar/);
  assert.match(shown, /Varianten Noch 286 von 300/);
  assert.match(shown, /Zusammenfassungen Aufgebraucht Quizze Ab Plus/);
  assert.match(text(<PlanSettings />, { status: null, failed: true }), /Dein Tarif konnte nicht geladen werden\./);
});

test("the notice says what is missing and stays away while the plan is unknown", () => {
  const Notice = ({ feature }: { feature: "summaries" | "source_cards" | "variants" }) => useAiQuotaNotice(feature);
  assert.equal(text(<Notice feature="summaries" />).trim(), "Deine 3 Zusammenfassungen für Dezember sind aufgebraucht. Ab 1. Januar gibt es neue. Tarif ansehen");
  assert.equal(text(<Notice feature="source_cards" />, { openPlan: null }).trim(), "Karten aus einer Quelle gibt es ab Plus. Du hast Free.");
  const PageNotice = () => useAiQuotaNotice("source_cards", false, { page: true });
  assert.equal(text(<PageNotice />).trim(), "Karten aus einer Quelle gibt es ab Plus. Du hast Free. Tarif ansehen");
  assert.equal(text(<Notice feature="variants" />), "");
  assert.equal(text(<Notice feature="summaries" />, { status: null }), "");
});
