import React from "react";
import { LoadingScreen } from "../LoadingScreen.tsx";
import type { OnboardingHandover, OnboardingStart } from "../onboardingHandover.ts";
import type { AuthNotice } from "../startSession.ts";

type Credentials = { email: string; password: string };
type Answer = Promise<AuthNotice | null>;

/** What the pages call through `frameElement.coreActions`; the names are fixed in `entwuerfe/onboarding/bausteine.js`. */
export interface OnboardingActions {
  check: (input: Credentials) => Partial<Record<"email" | "password", string>>;
  signIn: (input: Credentials) => Answer;
  signUp: (input: Credentials & { displayName: string }, choices: Pick<OnboardingHandover, "plan" | "start">) => Answer;
  resetPassword: (input: { email: string }) => Answer;
  resend: (email: string) => Answer;
}

/** The welcome page needs only the choices, the import and the ways on; everything before it needs the account actions. */
export interface OnboardingWelcome {
  welcome: { name: string; plan: string; was: OnboardingStart };
  finish: (start: OnboardingStart) => void;
  /** Null after the learner cancelled. */
  importAnki: (file: File, options: { signal: AbortSignal; onProgress: (percent: number, committing: boolean) => void }) => Promise<{ cards: number; deckName: string; deckCount: number; notices: string[] } | { message: string } | null>;
  /** Opens the learning mode with the deck imported last. */
  learn: () => void;
}

export type OnboardingBridge = OnboardingActions | OnboardingWelcome;

/** From this width on the laptop pages fit; narrower or upright screens get the phone pages. */
const LAPTOP_PAGES = "(min-width: 900px) and (min-aspect-ratio: 1/1)";

/** The onboarding pages in a frame of their own, so that their styles and the app's never meet. */
export function OnboardingScreen({ bridge, onUnavailable }: { bridge: OnboardingBridge; onUnavailable: () => void }) {
  const hostRef = React.useRef<HTMLDialogElement | null>(null);
  const [ready, setReady] = React.useState(false);
  const initial = React.useRef({ bridge, onUnavailable });

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    let active = true;
    host.showModal();
    const frame = document.createElement("iframe");
    const pages = window.matchMedia(LAPTOP_PAGES).matches ? import("virtual:core-onboarding/laptop") : import("virtual:core-onboarding/handy");
    pages.then(({ default: html }) => {
      if (!active) return;
      // The pages read the bridge while they load, so it has to be in place before the frame enters the document.
      Object.assign(frame, { title: "Onboarding", srcdoc: html, coreActions: initial.current.bridge });
      frame.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0";
      frame.addEventListener("load", () => { setReady(true); frame.contentWindow?.focus(); }, { once: true });
      host.append(frame);
    }).catch(() => { if (active) initial.current.onUnavailable(); });
    return () => {
      active = false;
      frame.remove();
    };
  }, []);

  // Browsers close a dialog on repeated Escape even though the cancel event was prevented; `onClose` opens it again.
  // A modal dialog keeps the app behind it out of reach. Styled inline, because the stylesheet of the login package knows only the files the login imports statically.
  return (
    <dialog ref={hostRef} aria-label="Onboarding" onCancel={(event) => event.preventDefault()} onClose={() => hostRef.current?.showModal()} style={{ position: "fixed", inset: 0, width: "100%", height: "100%", maxWidth: "none", maxHeight: "none", margin: 0, padding: 0, border: 0, overflow: "hidden", background: "var(--core-canvas)" }}>
      {ready ? null : <LoadingScreen />}
    </dialog>
  );
}
