import React from "react";
import { AuthGateScreen, authFieldErrors } from "./screens/AuthGateScreen.tsx";
import { onboardingSeen, storeOnboardingHandover } from "./onboardingHandover.ts";
import type { OnboardingActions } from "./screens/OnboardingScreen.tsx";
import { loadReplicaEarly, startReplicaEarly } from "./replicaStart.ts";
import { startsInApp, storedAccountId, type AuthNotice } from "./startSession.ts";
import { getSupabaseBrowserConfig } from "./supabaseConfig.ts";
import { LoadingScreen } from "./LoadingScreen.tsx";

let app: Promise<{ default: typeof import("./App.tsx").App }> | undefined;
/** One import for preload and start: Vite counts a stylesheet as loaded from its first request, so a second import would show the app without it. */
const loadApp = () => app ??= import("./App.tsx").then((module) => ({ default: module.App }));
const loadLoginActions = () => import("./loginActions.ts");
const App = React.lazy(loadApp);
const { configured } = getSupabaseBrowserConfig();
const storedAccount = configured ? storedAccountId(window.location, () => window.localStorage) : null;
if (storedAccount) startReplicaEarly(storedAccount);
const magicLinkEnabled = import.meta.env.VITE_ENABLE_MAGIC_LINK === "true";
const OnboardingScreen = import.meta.env.VITE_ENABLE_ONBOARDING === "true"
  ? React.lazy(() => import("./screens/OnboardingScreen.tsx").then((module) => ({ default: module.OnboardingScreen })))
  : null;
const browserStorage = () => window.localStorage;
const loginUnavailable: AuthNotice = { message: "Die Anmeldung konnte nicht geladen werden. Lade die Seite neu.", messageType: "alert" };

/** Loads and evaluates the app behind the visible login, so that signing in only waits for the account. */
function preloadApp() {
  void Promise.all([loadLoginActions(), loadApp()]).then(loadReplicaEarly)
    .then(() => import("./deletedAccounts.ts")).then(({ removeDeletedAccounts }) => removeDeletedAccounts())
    .catch(() => undefined);
}

/** Everything before the account's workspace: the small login, or the app, which a sign-out replaces with the login. */
export function StartGate() {
  const [notice, setNotice] = React.useState<AuthNotice | null>(() => (
    configured && startsInApp(window.location, () => window.localStorage) ? null : { message: "", messageType: "status" }
  ));
  const [signedInHere, setSignedInHere] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [onboarding, setOnboarding] = React.useState(() => OnboardingScreen !== null && configured && notice !== null && !onboardingSeen(browserStorage));
  const loginShown = notice !== null;

  React.useEffect(() => {
    if (!configured || !loginShown) return undefined;
    if (document.readyState === "complete") {
      preloadApp();
      return undefined;
    }
    window.addEventListener("load", preloadApp, { once: true });
    return () => window.removeEventListener("load", preloadApp);
  }, [loginShown]);

  if (!notice) {
    return <React.Suspense fallback={<LoadingScreen message="Anmeldung wird geprüft …" />}><App signedInHere={signedInHere} onAuthRequired={setNotice} /></React.Suspense>;
  }

  async function run(action: (actions: Awaited<ReturnType<typeof loadLoginActions>>) => Promise<AuthNotice | null>) {
    setBusy(true);
    setNotice((current) => current && { ...current, message: "" });
    try {
      const next = await action(await loadLoginActions());
      if (!next) setSignedInHere(true);
      setNotice(next);
    } catch {
      setNotice((current) => current && { ...current, ...loginUnavailable });
    } finally {
      setBusy(false);
    }
  }

  if (OnboardingScreen && onboarding) {
    const answer = async (action: (actions: Awaited<ReturnType<typeof loadLoginActions>>) => Promise<AuthNotice | null>, entersApp: boolean) => {
      const next = await loadLoginActions().then(action, () => loginUnavailable);
      if (next || !entersApp) return next;
      setOnboarding(false);
      setSignedInHere(true);
      setNotice(null);
      return null;
    };
    const bridge: OnboardingActions = {
      check: ({ email, password }) => authFieldErrors({ email, password, passwordRepeat: "", needsEmail: true, needsPassword: true, needsRepeat: false }),
      signIn: (input) => answer((actions) => actions.signIn(input, setNotice), true),
      signUp: (input, choices) => answer(async (actions) => {
        const next = await actions.signUp(input);
        if (next?.messageType !== "alert") storeOnboardingHandover(browserStorage, { email: input.email, name: input.displayName, ...choices });
        return next;
      }, true),
      resetPassword: (input) => answer((actions) => actions.resetPassword(input), false),
      resend: (email) => answer((actions) => actions.resendConfirmation(email), false),
    };
    return <React.Suspense fallback={<LoadingScreen />}><OnboardingScreen bridge={bridge} onUnavailable={() => setOnboarding(false)} /></React.Suspense>;
  }

  return (
    <AuthGateScreen
      configured={configured}
      recoveryMode={notice.recovery}
      busy={busy}
      message={notice.message}
      messageType={notice.messageType}
      showMagicLink={magicLinkEnabled}
      onSignIn={(input) => run((actions) => actions.signIn(input, setNotice))}
      onSignUp={(input) => run((actions) => actions.signUp(input))}
      onResetPassword={(input) => run((actions) => actions.resetPassword(input))}
      onMagicLink={(input) => run((actions) => actions.sendMagicLink(input))}
      onUpdatePassword={(input) => run((actions) => actions.updatePassword(input))}
    />
  );
}
