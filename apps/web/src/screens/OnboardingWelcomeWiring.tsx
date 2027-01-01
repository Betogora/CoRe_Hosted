import React from "react";
import { createCreationWorkflow } from "../creationWorkflow.ts";
import { reportImportUploads } from "../importUploads.ts";
import { importWithDefaults } from "../onboardingImport.ts";
import { clearOnboardingHandover, markOnboardingSeen, readOnboardingHandover, type OnboardingStart } from "../onboardingHandover.ts";
import { AiPlanContext } from "../ui/aiPlanContext.ts";
import { useToast } from "../ui/feedbackUi.tsx";
import { useStableCallback } from "../ui/useStableCallback.ts";
import { useAppServices } from "../useAppServices.ts";
import { useUnloadWarning } from "../useUnloadWarning.ts";
import { useWorkspaceValue } from "../useWorkspaceStore.ts";
import type { OnboardingWelcome } from "./OnboardingScreen.tsx";

// Loaded on its own: the onboarding before the sign-in shares this screen and must not wait for the app's code.
const OnboardingScreen = React.lazy(() => import("./OnboardingScreen.tsx").then((module) => ({ default: module.OnboardingScreen })));
const browserStorage = () => window.localStorage;

/** First sign-in after the onboarding: takes over the chosen plan and opens the chosen start. */
export function OnboardingWelcomeWiring({ account }: { account: { email?: string; created_at?: string } | null }) {
  const { navigation, importCommands, learningContent, mediaStore, studyStart } = useAppServices();
  const plan = React.useContext(AiPlanContext);
  const showToast = useToast();
  const hasDecks = useWorkspaceValue(({ state }) => Boolean(state?.decks.length));
  // Decks mean that the account is in use already, for example on another device.
  const [handover, setHandover] = React.useState(() => hasDecks ? null : readOnboardingHandover(browserStorage, account));
  const planChosen = React.useRef<Promise<unknown>>(Promise.resolve());
  const importedRef = React.useRef<Awaited<ReturnType<ReturnType<typeof createCreationWorkflow>["commitApkgPreview"]>> | null>(null);
  const [importing, setImporting] = React.useState(false);
  useUnloadWarning(importing);
  // An import still reading must not take over cards after the account closed.
  const closed = React.useRef(new AbortController());
  React.useEffect(() => {
    if (closed.current.signal.aborted) closed.current = new AbortController();
    return () => closed.current.abort();
  }, []);

  const begin = useStableCallback(() => {
    markOnboardingSeen(browserStorage);
    if (!handover) clearOnboardingHandover(browserStorage);
    else if (plan && handover.plan !== "free") planChosen.current = plan.choose(handover.plan);
    planChosen.current.catch(() => undefined);
  });
  React.useEffect(begin, [begin]);

  const covered = React.useRef(Boolean(handover));
  React.useEffect(() => {
    if (handover || !covered.current) return;
    covered.current = false;
    // The page set its focus while the welcome page covered it, so that focus was lost.
    if (document.activeElement === document.body) document.querySelector<HTMLElement>("[data-screen-heading]")?.focus();
  }, [handover]);

  const close = () => {
    clearOnboardingHandover(browserStorage);
    setHandover(null);
  };
  const leave = () => {
    close();
    // Only now, because the welcome page covers the toasts.
    if (importedRef.current) reportImportUploads(importedRef.current, showToast);
    planChosen.current.catch(() => showToast("Dein Tarif wurde nicht übernommen. Wähle ihn in den Einstellungen.", { tone: "error" }));
  };
  const importAnki = useStableCallback(async (...[file, options]: Parameters<OnboardingWelcome["importAnki"]>) => {
    const workflow = createCreationWorkflow({ mediaStore: mediaStore ?? undefined, commitImport: importCommands.commitImport });
    setImporting(true);
    try {
      const imported = await importWithDefaults(workflow, file, { ...options, signal: AbortSignal.any([options.signal, closed.current.signal]) });
      if (!imported?.result) return imported;
      importedRef.current = imported.result;
      return { cards: imported.cards, deckName: imported.deck.name, deckCount: imported.result.rootDeckIds.length, notices: imported.notices };
    } finally {
      setImporting(false);
    }
  });
  const learn = useStableCallback(() => {
    leave();
    if (importedRef.current?.rootDeck) studyStart.startDeck(importedRef.current.rootDeck);
  });
  const finish = useStableCallback((start: OnboardingStart) => {
    leave();
    if (start === "app") navigation.navigateToView("neue-karten", { creationMethod: "import" });
    if (start === "skript") navigation.navigateToView("neue-karten", { creationMethod: "ai-source" });
    if (start === "neu") {
      void learningContent.sampleDeckGraph().then((graph) => importCommands.commitImport(graph, { onMedia: async () => {} }))
        .catch(() => showToast("Der Stapel wurde nicht angelegt. Versuche es über „Demo ausprobieren“.", { tone: "error" }));
    }
  });

  if (!handover) return null;
  return <OnboardingScreen bridge={{ welcome: { name: handover.name, plan: handover.plan, was: handover.start }, finish, importAnki, learn }} onUnavailable={close} />;
}
