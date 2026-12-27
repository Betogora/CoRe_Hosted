import React from "react";
import { Download } from "lucide-react";
import type { AccountSize } from "#data/accountDeletion.ts";
import { formatCloudAuthError } from "#data/cloudAuth.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { DialogFrame } from "../ui/DialogFrame.tsx";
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

/** Three short steps: what goes, the password, the last confirmation. */
export function AccountDeletionDialog({ email, accountData, onClose }: { email: string; accountData: AccountData; onClose: () => void }) {
  const [step, setStep] = React.useState<"scope" | "password" | "confirm">("scope");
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
  React.useEffect(() => { (step === "password" ? passwordRef : step === "confirm" ? cancelRef : null)?.current?.focus(); }, [step]);

  async function run(action: () => Promise<void>, failed: string) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(formatCloudAuthError(failure, failed));
    } finally {
      setBusy(false);
    }
  }
  const checkPassword = () => run(async () => {
    if (await accountData.checkPassword(password)) setStep("confirm");
    else setError("Das Passwort stimmt nicht.");
  }, "Das Passwort konnte nicht geprüft werden. Versuche es erneut.");
  const deleteAccount = () => run(() => accountData.deleteAccount(password), "Dein Konto konnte nicht gelöscht werden. Versuche es erneut.");
  const close = () => { if (!busy) onClose(); };

  const cancel = <ActionButton ref={cancelRef} type="button" variant="secondary" disabled={busy} onClick={onClose}>Abbrechen</ActionButton>;
  const footer = {
    scope: <>{cancel}<ActionButton type="button" variant="destructive-secondary" disabled={!size || accountData.downloadPercent !== null} onClick={() => setStep("password")}>Weiter</ActionButton></>,
    password: <>{cancel}<ActionButton type="submit" form={formId} variant="destructive-secondary" loading={busy} disabled={!password}>Weiter</ActionButton></>,
    confirm: <>{cancel}<ActionButton type="button" variant="destructive" loading={busy} onClick={() => void deleteAccount()}>Endgültig löschen</ActionButton></>,
  }[step];

  return (
    <DialogFrame open size="s" title={{ scope: "Konto löschen", password: "Passwort eingeben", confirm: "Endgültig löschen?" }[step]} onClose={close} footer={footer} testId="account-deletion">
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
        {step === "password" ? (
          <form id={formId} className="grid gap-1.5" onSubmit={(event) => { event.preventDefault(); void checkPassword(); }}>
            <input type="email" autoComplete="username" value={email} readOnly hidden />
            <label className="core-field-label" htmlFor={`${formId}-password`}>Passwort für {email}</label>
            <input ref={passwordRef} id={`${formId}-password`} type="password" autoComplete="current-password" className="core-field w-full" value={password} onChange={(event) => setPassword(event.target.value)} />
          </form>
        ) : null}
        {step === "confirm" && size ? <p role="alert">{amount(size.cards, "Karte", "Karten")} und dein gesamter Lernverlauf werden jetzt gelöscht.</p> : null}
        {error ? <p className="core-field-error" role="alert">{error}</p> : null}
      </div>
    </DialogFrame>
  );
}
