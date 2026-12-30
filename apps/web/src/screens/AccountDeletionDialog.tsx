import React from "react";
import { Download } from "lucide-react";
import { CONFIRMATION_EXPIRED_CODE, type AccountSize } from "#data/accountDeletion.ts";
import { formatCloudAuthError } from "#data/cloudAuth.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { DialogFrame } from "../ui/DialogFrame.tsx";
import { ProviderSignInButton } from "../ui/ProviderSignInButton.tsx";
import type { useAccountData } from "../useAccountData.ts";

type AccountData = ReturnType<typeof useAccountData>;

const amount = (count: number, one: string, many: string) => `${count.toLocaleString("de-DE")} ${count === 1 ? one : many}`;

export function AccountDownloadButton({ accountData: { download, downloadPercent } }: { accountData: Pick<AccountData, "download" | "downloadPercent"> }) {
  return (
    <ActionButton type="button" variant="secondary" icon={Download} loading={downloadPercent !== null} onClick={() => void download()}>
      {downloadPercent === null ? "Herunterladen" : `${downloadPercent} %`}
    </ActionButton>
  );
}

/** Three short steps: what goes, the password or a new sign-in, the last confirmation. A provider brings the account back to the last one. */
export function AccountDeletionDialog({ email, accountData, onClose }: { email: string; accountData: AccountData; onClose: () => void }) {
  const [step, setStep] = React.useState<"scope" | "identity" | "confirm">(accountData.confirmedBy ? "confirm" : "scope");
  const [size, setSize] = React.useState<AccountSize | null>(null);
  const [password, setPassword] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const passwordRef = React.useRef<HTMLInputElement | null>(null);
  const cancelRef = React.useRef<HTMLButtonElement | null>(null);
  const formId = React.useId();
  const loadSize = React.useEffectEvent(accountData.loadSize);

  React.useEffect(() => {
    let active = true;
    loadSize().then((loaded) => { if (active) setSize(loaded); }, (failure: unknown) => { if (active) setError(formatCloudAuthError(failure, "Zum Löschen brauchst du Internet.")); });
    return () => { active = false; };
  }, []);
  React.useEffect(() => { if (step !== "scope") (passwordRef.current ?? cancelRef.current)?.focus(); }, [step]);

  async function run(action: () => Promise<void>, failed: string) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      if ((failure as { code?: unknown }).code === CONFIRMATION_EXPIRED_CODE) setStep("identity");
      setError(formatCloudAuthError(failure, failed));
    } finally {
      setBusy(false);
    }
  }
  const checkPassword = () => run(async () => {
    if (await accountData.checkPassword(password)) setStep("confirm");
    else setError("Das Passwort stimmt nicht.");
  }, "Das Passwort konnte nicht geprüft werden. Versuche es erneut.");
  const deleteAccount = () => run(() => accountData.deleteAccount(accountData.confirmedBy && !password ? { confirmedBy: accountData.confirmedBy } : { password }), "Dein Konto konnte nicht gelöscht werden. Versuche es erneut.");
  const close = () => { if (!busy) onClose(); };

  const cancel = <ActionButton ref={cancelRef} type="button" variant="secondary" disabled={busy} onClick={onClose}>Abbrechen</ActionButton>;
  const footer = {
    scope: <>{cancel}<ActionButton type="button" variant="destructive-secondary" disabled={!size || accountData.downloadPercent !== null} onClick={() => setStep("identity")}>Weiter</ActionButton></>,
    identity: <>{cancel}{accountData.hasPassword ? <ActionButton type="submit" form={formId} variant="destructive-secondary" loading={busy} disabled={!password}>Weiter</ActionButton> : null}</>,
    confirm: <>{cancel}<ActionButton type="button" variant="destructive" loading={busy} onClick={() => void deleteAccount()}>Endgültig löschen</ActionButton></>,
  }[step];

  return (
    <DialogFrame open size="s" title={{ scope: "Konto löschen", identity: accountData.hasPassword ? "Passwort eingeben" : "Noch einmal anmelden", confirm: "Endgültig löschen?" }[step]} onClose={close} footer={footer} testId="account-deletion">
      <div className="grid gap-4 core-body text-core-text">
        {step === "scope" ? (
          <>
            <p>Dein Konto und alle Inhalte werden sofort und endgültig gelöscht, auf allen Geräten.</p>
            {size ? (
              <ul className="list-disc pl-6">
                <li>{amount(size.decks, "Stapel", "Stapel")} mit {amount(size.cards, "Karte", "Karten")}</li>
                <li>{amount(size.reviews, "Bewertung", "Bewertungen")} und dein Lernstand</li>
                <li>{amount(size.media, "Mediendatei", "Mediendateien")}</li>
                <li>Zusammenfassungen, Mindmaps, Quizze und Prüfungspläne</li>
              </ul>
            ) : error ? null : <p role="status" className="text-core-muted">Deine Inhalte werden gezählt …</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>Vorher sichern?</span>
              <AccountDownloadButton accountData={accountData} />
            </div>
          </>
        ) : null}
        {step === "identity" && accountData.hasPassword ? (
          <form id={formId} className="grid gap-1.5" onSubmit={(event) => { event.preventDefault(); void checkPassword(); }}>
            <input type="email" autoComplete="username" value={email} readOnly hidden />
            <label className="core-field-label" htmlFor={`${formId}-password`}>Passwort für {email}</label>
            <input ref={passwordRef} id={`${formId}-password`} type="password" autoComplete="current-password" className="core-field w-full" value={password} onChange={(event) => setPassword(event.target.value)} />
          </form>
        ) : null}
        {step === "identity" && accountData.providers.length ? (
          <div className="grid gap-3">
            {accountData.hasPassword ? <p className="core-auth-alternative">oder</p> : <p>Danach kannst du dein Konto löschen.</p>}
            {accountData.providers.map((provider) => <ProviderSignInButton key={provider} provider={provider} disabled={busy} onClick={() => void run(() => accountData.confirmWith(provider), "Die Anmeldung hat nicht geklappt. Versuche es erneut.")} />)}
          </div>
        ) : null}
        {step === "confirm" ? <p role="alert">{size ? amount(size.cards, "Karte", "Karten") : "Deine Karten"} und dein gesamter Lernverlauf werden jetzt gelöscht.</p> : null}
        {error ? <p className="core-field-error" role="alert">{error}</p> : null}
      </div>
    </DialogFrame>
  );
}
