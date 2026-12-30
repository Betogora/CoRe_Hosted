import React from "react";
import { Eye, EyeOff, Mail } from "lucide-react";
import type { AccountProvider } from "#data/accountProviders.ts";
import { IconButton } from "../ui/actionUi.tsx";
import { CoreWordmark } from "../ui/CoreWordmark.tsx";
import { LegalLinks } from "../ui/LegalLinks.tsx";
import { ProviderSignInButton } from "../ui/ProviderSignInButton.tsx";

type AuthField = "email" | "password" | "passwordRepeat";

interface AuthGateScreenProps {
  configured?: boolean;
  recoveryMode?: boolean;
  busy?: boolean;
  message?: string;
  messageType?: "status" | "alert";
  showMagicLink?: boolean;
  /** Accounts elsewhere offered next to the password; a first sign-in creates the account. */
  providers?: readonly AccountProvider[];
  onSignIn?: (input: { email: string; password: string }) => unknown;
  onSignUp?: (input: { displayName: string; email: string; password: string }) => unknown;
  onResetPassword?: (input: { email: string }) => unknown;
  onMagicLink?: (input: { email: string }) => unknown;
  onProvider?: (provider: AccountProvider) => unknown;
  onUpdatePassword?: (input: { password: string; passwordRepeat: string }) => unknown;
}

/** What keeps each shown field from being sent, in field order; empty when the form can go. */
export function authFieldErrors({ email, password, passwordRepeat, needsEmail, needsPassword, needsRepeat }: {
  email: string;
  password: string;
  passwordRepeat: string;
  needsEmail: boolean;
  needsPassword: boolean;
  needsRepeat: boolean;
}): Partial<Record<AuthField, string>> {
  const passwordError = (value: string, empty: string) => !value ? empty : value.length < 8 ? "Das Passwort braucht mindestens 8 Zeichen." : undefined;
  const errors: Partial<Record<AuthField, string | undefined>> = {
    email: !needsEmail ? undefined : !email.trim() ? "Gib deine E-Mail-Adresse ein." : /^[^\s@]+@[^\s@]+$/.test(email.trim()) ? undefined : "Gib eine gültige E-Mail-Adresse ein.",
    password: needsPassword ? passwordError(password, "Gib dein Passwort ein.") : undefined,
    passwordRepeat: needsRepeat ? passwordError(passwordRepeat, "Wiederhole das Passwort.") : undefined,
  };
  return Object.fromEntries(Object.entries(errors).filter(([, error]) => error));
}

export function AuthGateScreen({
  configured = true,
  recoveryMode = false,
  busy = false,
  message = "",
  messageType = "status",
  showMagicLink = false,
  providers = [],
  onSignIn,
  onSignUp,
  onResetPassword,
  onMagicLink,
  onProvider,
  onUpdatePassword,
}: AuthGateScreenProps) {
  const [mode, setMode] = React.useState(recoveryMode ? "recovery" : "sign-in");
  const [displayName, setDisplayName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [passwordRepeat, setPasswordRepeat] = React.useState("");
  const [passwordShown, setPasswordShown] = React.useState(false);
  const [showErrors, setShowErrors] = React.useState(false);
  const formRef = React.useRef<HTMLFormElement | null>(null);
  const errorId = React.useId();

  React.useEffect(() => {
    if (recoveryMode) setMode("recovery");
  }, [recoveryMode]);

  React.useEffect(() => {
    setShowErrors(false);
    formRef.current?.querySelector<HTMLElement>("input")?.focus();
  }, [mode]);

  const isSignUp = mode === "sign-up";
  const isReset = mode === "reset";
  const isMagicLink = mode === "magic-link";
  const isRecovery = mode === "recovery";
  const title = isRecovery ? "Neues Passwort setzen" : isMagicLink ? "Magic Link senden" : isReset ? "Passwort zurücksetzen" : isSignUp ? "Account erstellen" : "Login";
  const primaryLabel = isRecovery ? "Passwort speichern" : isMagicLink ? "Magic Link senden" : isReset ? "Reset-Link senden" : isSignUp ? "Account erstellen" : "Anmelden";
  const needsEmail = !isRecovery;
  const needsPassword = !isReset && !isMagicLink;
  const errors = authFieldErrors({ email, password, passwordRepeat, needsEmail, needsPassword, needsRepeat: isRecovery });
  const fieldError = (field: AuthField) => showErrors && errors[field] ? {
    invalid: { "aria-invalid": true, "aria-describedby": `${errorId}-${field}` },
    message: <p id={`${errorId}-${field}`} className="core-field-error" role="alert">{errors[field]}</p>,
  } : { invalid: {}, message: null };

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const invalid = Object.keys(errors)[0];
    setShowErrors(Boolean(invalid));
    if (invalid) {
      (event.currentTarget.elements.namedItem(invalid) as HTMLInputElement).focus();
      return;
    }
    if (isRecovery) {
      await onUpdatePassword?.({ password, passwordRepeat });
      return;
    }
    if (isMagicLink) {
      await onMagicLink?.({ email });
      return;
    }
    if (isReset) {
      await onResetPassword?.({ email });
      return;
    }
    if (isSignUp) {
      await onSignUp?.({ displayName, email, password });
      return;
    }
    await onSignIn?.({ email, password });
  }

  return (
    <main className="core-centered-viewport grid min-h-dvh min-w-0 grid-cols-[minmax(0,1fr)] place-items-center bg-core-canvas px-6 py-10 text-core-text">
      <div className="min-w-0 w-full max-w-md">
          <div className="mb-8 text-center">
            <img src="/core-brain.svg" alt="" className="core-auth-mascot mx-auto mb-6 w-auto" />
            <h1 className="core-auth-wordmark"><CoreWordmark /></h1>
            <p className="mt-2 core-body-large text-core-muted">Content Repetition</p>
          </div>

          <div className="core-auth-panel">
            <h2 className={mode === "sign-in" ? "sr-only" : "mb-5 core-heading-2 min-w-0 break-words text-core-text"}>{title}</h2>

            {!configured ? (
              <p className="mb-4 core-status-error core-body font-semibold" role="alert">
                Die Anmeldung ist hier noch nicht eingerichtet.
              </p>
            ) : null}

            <form ref={formRef} noValidate className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" onSubmit={submit} aria-busy={busy}>
              {isSignUp ? (
                <label className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 core-field-label">
                  Anzeigename
                  <input className="core-field min-w-0 max-w-full" value={displayName} onChange={(event) => setDisplayName(event.target.value)} autoComplete="name" />
                </label>
              ) : null}

              {needsEmail ? (
                <div className="grid min-w-0 gap-2">
                  <label className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 core-field-label">
                    E-Mail
                    <span className="relative flex min-w-0 items-center">
                      <Mail size={16} className="pointer-events-none absolute left-3 text-core-muted" aria-hidden="true" />
                      <input name="email" className="core-field min-w-0 pl-9" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required {...fieldError("email").invalid} />
                    </span>
                  </label>
                  {fieldError("email").message}
                </div>
              ) : null}

              {needsPassword ? (
                <div className="grid min-w-0 gap-2">
                  {/* The reveal button sits beside the label, so the field's name stays the label alone. */}
                  <label htmlFor={`${errorId}-password-field`} className="core-field-label">{isRecovery ? "Neues Passwort" : "Passwort"}</label>
                  <span className="relative flex min-w-0 items-center">
                    <input
                      id={`${errorId}-password-field`}
                      name="password"
                      className="core-field min-w-0 pr-12"
                      type={passwordShown ? "text" : "password"}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      autoComplete={isSignUp || isRecovery ? "new-password" : "current-password"}
                      minLength={8}
                      required
                      {...fieldError("password").invalid}
                    />
                    <IconButton type="button" variant="ghost" className="absolute right-1" label={passwordShown ? "Passwort verbergen" : "Passwort anzeigen"} icon={passwordShown ? EyeOff : Eye} onClick={() => setPasswordShown(!passwordShown)} />
                  </span>
                  {fieldError("password").message}
                </div>
              ) : null}

              {isRecovery ? (
                <div className="grid min-w-0 gap-2">
                  <label className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2 core-field-label">
                    Passwort wiederholen
                    <input
                      name="passwordRepeat"
                      className="core-field min-w-0 max-w-full"
                      type={passwordShown ? "text" : "password"}
                      value={passwordRepeat}
                      onChange={(event) => setPasswordRepeat(event.target.value)}
                      autoComplete="new-password"
                      minLength={8}
                      required
                      {...fieldError("passwordRepeat").invalid}
                    />
                  </label>
                  {fieldError("passwordRepeat").message}
                </div>
              ) : null}

              <button type="submit" disabled={!configured || busy} className="core-action-primary">
                {busy ? `${primaryLabel} läuft` : primaryLabel}
              </button>
            </form>

            {providers.length && (isSignUp || mode === "sign-in") ? (
              <div className="mt-4 grid gap-3">
                <p className="core-auth-alternative">oder</p>
                {providers.map((provider) => <ProviderSignInButton key={provider} provider={provider} disabled={!configured || busy} onClick={() => onProvider?.(provider)} />)}
              </div>
            ) : null}

            {!isRecovery ? (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {mode !== "sign-in" ? (
                  <button type="button" onClick={() => setMode("sign-in")} className="min-h-control rounded-control px-2 core-body font-semibold text-core-action transition-colors hover:bg-core-subtle" aria-pressed={false}>
                    Anmelden
                  </button>
                ) : null}
                {showMagicLink ? (
                  <button type="button" onClick={() => setMode("magic-link")} className="min-h-control rounded-control px-2 core-body font-semibold text-core-action transition-colors hover:bg-core-subtle" aria-pressed={isMagicLink}>
                    Magic Link
                  </button>
                ) : null}
                <button type="button" onClick={() => setMode("sign-up")} className="min-h-control rounded-control px-2 core-body font-semibold text-core-action transition-colors hover:bg-core-subtle" aria-pressed={isSignUp}>
                  Account erstellen
                </button>
                <button type="button" onClick={() => setMode("reset")} className="min-h-control rounded-control px-2 core-body font-semibold text-core-action transition-colors hover:bg-core-subtle" aria-pressed={isReset}>
                  Passwort vergessen
                </button>
              </div>
            ) : null}

            {message ? (
              <p className={`mt-4 core-body ${messageType === "alert" ? "core-status-error font-semibold" : "core-status-info"}`} role={messageType}>
                {message}
              </p>
            ) : null}
          </div>
          <LegalLinks className="mt-8" />
      </div>
    </main>
  );
}
