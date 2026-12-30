import React from "react";
import { clearOnboardingHandover, markOnboardingSeen, readOnboardingHandover, type OnboardingStart } from "../onboardingHandover.ts";
import { AiPlanContext } from "../ui/aiPlanContext.ts";
import { useToast } from "../ui/feedbackUi.tsx";
import { useStableCallback } from "../ui/useStableCallback.ts";
import { useAppServices } from "../useAppServices.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";

// Loaded on its own: the onboarding before the sign-in shares this screen and must not wait for the app's code.
const OnboardingScreen = React.lazy(() => import("./OnboardingScreen.tsx").then((module) => ({ default: module.OnboardingScreen })));
const browserStorage = () => window.localStorage;

/** First sign-in after the onboarding: takes over the chosen plan and opens the chosen start. */
export function OnboardingWelcomeWiring({ account }: { account: { email?: string; created_at?: string } | null }) {
  const { navigation, importCommands, learningContent } = useAppServices();
  const plan = React.useContext(AiPlanContext);
  const showToast = useToast();
  const hasDecks = useWorkspaceValue(({ state }) => Boolean(state?.decks.length));
  // Decks mean that the account is in use already, for example on another device.
  const [handover, setHandover] = React.useState(() => hasDecks ? null : readOnboardingHandover(browserStorage, account));
  const planChosen = React.useRef<Promise<unknown>>(Promise.resolve());

  const begin = useStableCallback(() => {
    markOnboardingSeen(browserStorage);
    if (!handover) clearOnboardingHandover(browserStorage);
    else if (plan && handover.plan !== "free") planChosen.current = plan.choose(handover.plan);
    planChosen.current.catch(() => undefined);
  });
  React.useEffect(begin, [begin]);

  const close = () => {
    clearOnboardingHandover(browserStorage);
    setHandover(null);
  };
  const finish = useStableCallback((start: OnboardingStart) => {
    close();
    // Only now, because the welcome page covers the toasts.
    planChosen.current.catch(() => showToast("Dein Tarif wurde nicht übernommen. Wähle ihn in den Einstellungen.", { tone: "error" }));
    if (start === "anki" || start === "app") navigation.navigateToView("neue-karten", { creationMethod: "import" });
    if (start === "skript") navigation.navigateToView("neue-karten", { creationMethod: "ai-source" });
    if (start === "neu") {
      void learningContent.sampleDeckGraph().then((graph) => importCommands.commitImport(graph, { onMedia: async () => {} }))
        .catch(() => showToast("Der Stapel wurde nicht angelegt. Versuche es über „Demo ausprobieren“.", { tone: "error" }));
    }
  });

  if (!handover) return null;
  return <OnboardingScreen bridge={{ welcome: { name: handover.name, plan: handover.plan, was: handover.start }, finish }} onUnavailable={close} />;
}
