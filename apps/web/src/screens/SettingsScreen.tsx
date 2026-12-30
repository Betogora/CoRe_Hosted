import React from "react";
import { Copy, Moon, RefreshCw, Sun, Trash2, X, type LucideIcon } from "lucide-react";
import { formatSyncStatusText } from "#data/accountSession.ts";
import { APP_RUNTIME_INFO } from "../appRuntime.ts";
import type { NavigateToView, SettingsDraftGuard, SettingsSaveOutcome } from "../appScreenProps.ts";
import type { Profile, SyncIntervalMinutes, SyncStatus } from "#core/coreTypes.ts";
import { readFieldTimings } from "../fieldTimings.ts";
import { formatFieldTimingsReport, readFieldTimingContext } from "../fieldTimingsReport.ts";
import { ActionButton, CrossLinkButton } from "../ui/actionUi.tsx";
import { CoreSegmentedControl, CoreTag } from "../ui/coreUi.tsx";
import { useStoredDeckTreeView, type DeckTreeView } from "../ui/deckTreeView.ts";
import { InfoHint } from "../ui/InfoHint.tsx";
import { LEGAL_LINK_PROPS, LEGAL_PAGES } from "../ui/LegalLinks.tsx";
import { readCoreTheme, setCoreTheme } from "../coreTheme.ts";
import type { CoreTheme } from "#core/presentationFrame.ts";
import { useToast } from "../ui/feedbackUi.tsx";
import { createGeneralSettingsDraft, type GeneralSettingsDraft } from "#core/settingsDraft.ts";
import { PlanSettings } from "./PlanSettings.tsx";
import { AccountDeletionDialog, AccountDownloadButton } from "./AccountDeletionDialog.tsx";
import { SyncConflictPanel, type SyncConflictActions } from "./SyncConflictPanel.tsx";
import type { useAccountData } from "../useAccountData.ts";
import { useSettingsDraft } from "./useSettingsDraft.ts";
import { formatStorageBytes } from "#data/workspaceStorage.ts";
import { useWorkspaceStore, useWorkspaceValue } from "../useWorkspaceStore.ts";
import type { GeneralSettingsSection } from "../appNavigation.ts";

export interface SettingsScreenProps extends SyncConflictActions {
  section: GeneralSettingsSection;
  focusConflicts?: boolean;
  profile: Profile;
  onSaveSettings: (draft: GeneralSettingsDraft) => Profile | null | Promise<Profile | null>;
  onDraftStateChange: (guard: SettingsDraftGuard | null) => void;
  onSyncNow: () => Promise<unknown>;
  onSignOut: () => Promise<void>;
  accountData: ReturnType<typeof useAccountData>;
  onNavigate: NavigateToView;
}

const sectionIds = {
  account: "settings-account",
  appearance: "settings-appearance",
  data: "settings-data-sync",
  conflicts: "settings-sync-conflicts",
  about: "settings-about",
} as const;

const headingIds = {
  konto: "settings-account-heading", tarif: "settings-plan-heading",
  darstellung: "settings-appearance-heading",
  daten: "settings-data-heading",
  ueber: "settings-about-heading",
} as const;

const syncIntervalOptions = [
  { value: "0", label: "Aus" },
  ...[1, 5, 15, 30].map((minutes) => ({ value: String(minutes), label: `${minutes} Min.` })),
];

const themeOptions: ReadonlyArray<{ value: CoreTheme; label: string; icon: LucideIcon }> = [
  { value: "light", label: "Hell", icon: Sun },
  { value: "dark", label: "Dunkel", icon: Moon },
];

const deckViewOptions: ReadonlyArray<{ value: DeckTreeView; label: string }> = [
  { value: "list", label: "Liste" },
  { value: "tiles", label: "Kacheln" },
];

function formatSyncMoment(timestamp: string) {
  const date = new Date(timestamp);
  const time: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
  return date.toLocaleString("de-DE", date.toDateString() === new Date().toDateString() ? time : { day: "2-digit", month: "2-digit", ...time });
}

/** `detail` is the sentence of a state that needs one; it goes behind the hint. */
function describeSyncStatus(syncStatus: SyncStatus, lastSyncedAt: string | null): { tone: "neutral" | "info" | "warning" | "success"; label: string; detail?: string } {
  switch (syncStatus.status) {
    case "saved":
      return { tone: "success", label: `Synchronisiert: ${formatSyncMoment(syncStatus.savedAt)}` };
    case "saving":
      return { tone: "info", label: "Wird synchronisiert" };
    case "pending":
      return { tone: "neutral", label: `${syncStatus.pendingCount ? `${syncStatus.pendingCount} ausstehend` : "Ausstehend"}${lastSyncedAt ? `, zuletzt ${formatSyncMoment(lastSyncedAt)}` : ""}` };
    case "offline":
      return { tone: "warning", label: `Offline${syncStatus.pendingCount ? `, ${syncStatus.pendingCount} ausstehend` : ""}`, detail: formatSyncStatusText(syncStatus) };
    case "conflict":
      return { tone: "warning", label: syncStatus.conflictCount === 1 ? "1 Konflikt" : `${syncStatus.conflictCount} Konflikte`, detail: formatSyncStatusText(syncStatus) };
    case "error":
      return { tone: "warning", label: "Fehler", detail: formatSyncStatusText(syncStatus) };
    default:
      return { tone: "neutral", label: lastSyncedAt ? `Synchronisiert: ${formatSyncMoment(lastSyncedAt)}` : "Noch nicht synchronisiert" };
  }
}

export function SettingsScreen({ section, focusConflicts = false, profile, onSaveSettings, onDraftStateChange, onSyncNow, onListConflicts, onResolveConflicts, onSignOut, accountData, onNavigate }: SettingsScreenProps) {
  const { syncStatus, lastSyncedAt, storageStatus } = useWorkspaceValue(({ syncStatus, lastSyncedAt, storageStatus }) => ({ syncStatus, lastSyncedAt, storageStatus }));
  const { draft, changeDraft, commitDraft } = useSettingsDraft({ persisted: createGeneralSettingsDraft(profile), save: saveDraft, onDiscard: () => setAccountMessage(""), onDraftStateChange });
  const [accountMessage, setAccountMessage] = React.useState("");
  const [accountBusy, setAccountBusy] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const showToast = useToast();
  const [theme, setTheme] = React.useState(readCoreTheme);
  const [deckView, setDeckView] = useStoredDeckTreeView();
  const syncState = describeSyncStatus(syncStatus, lastSyncedAt);
  const workspaceStore = useWorkspaceStore();
  const fieldTimingsAvailable = React.useMemo(() => section === "ueber" && Object.keys(readFieldTimings()).length > 0, [section]);

  React.useEffect(() => {
    const target = document.getElementById(focusConflicts ? `${sectionIds.conflicts}-heading` : headingIds[section]);
    target?.focus();
    if (focusConflicts) target?.scrollIntoView({ block: "start" });
  }, [focusConflicts, section]);
  // After the heading took the focus, so that the dialog keeps it.
  React.useEffect(() => { if (accountData.confirmedBy) setDeleting(true); }, [accountData.confirmedBy]);

  async function saveDraft(): Promise<SettingsSaveOutcome> {
    const normalized: GeneralSettingsDraft = {
      displayName: draft.displayName.trim(),
      syncIntervalMinutes: draft.syncIntervalMinutes,
    };
    try {
      const saved = await onSaveSettings(normalized);
      if (!saved) throw new Error("Die Einstellungen konnten nicht gespeichert werden. Versuche es erneut.");
      commitDraft({ ...normalized, displayName: saved.displayName });
      setAccountMessage("");
      showToast("Einstellungen gespeichert.");
      return "saved";
    } catch (error) {
      setAccountMessage(error instanceof Error ? error.message : "Die Einstellungen konnten nicht gespeichert werden. Versuche es erneut.");
      return "failed";
    }
  }

  async function syncNow() {
    setAccountBusy(true);
    showToast("");
    try {
      await onSyncNow();
      setAccountMessage("");
    } catch (error) {
      setAccountMessage(error instanceof Error ? error.message : "Synchronisierung fehlgeschlagen.");
    } finally {
      setAccountBusy(false);
    }
  }

  async function copyFieldTimings() {
    try {
      await navigator.clipboard.writeText(formatFieldTimingsReport(readFieldTimings(), readFieldTimingContext(workspaceStore.get().deckSummaries)));
      showToast("Leistungsdaten kopiert.");
    } catch {
      showToast("Kopieren fehlgeschlagen.", { tone: "error" });
    }
  }

  async function signOut() {
    setAccountBusy(true);
    try {
      await onSignOut();
    } catch (error) {
      setAccountMessage(error instanceof Error ? error.message : "Abmeldung fehlgeschlagen.");
    } finally {
      setAccountBusy(false);
    }
  }

  return (
    <>
      {section === "konto" ? (
        <section id={sectionIds.account} className="core-settings-section" aria-labelledby="settings-account-heading">
          <h2 id="settings-account-heading" tabIndex={-1} className="core-heading-2 text-core-text outline-none">Konto</h2>
          <div className="core-settings-list">
            <div className="core-settings-row">
              <label htmlFor="settings-display-name" className="core-settings-row-title">Anzeigename</label>
              <div className="core-settings-row-control">
                <input id="settings-display-name" className="core-field min-w-0 md:w-72" value={draft.displayName} onChange={(event) => changeDraft((current) => ({ ...current, displayName: event.target.value }))} />
              </div>
            </div>
            <div className="core-settings-row">
              <label htmlFor="settings-login-email" className="core-settings-row-title">Login-E-Mail</label>
              <div className="core-settings-row-control">
                <input id="settings-login-email" readOnly className="core-settings-row-value w-full min-w-0 bg-transparent outline-none md:w-72 md:text-right" value={profile.email} />
              </div>
            </div>
            <div className="core-settings-row" data-layout="inline">
              <span className="core-settings-row-title">Abmelden</span>
              <div className="core-settings-row-control">
                <ActionButton type="button" variant="destructive-secondary" icon={X} onClick={() => void signOut()} disabled={accountBusy}>Abmelden</ActionButton>
              </div>
            </div>
            <div className="core-settings-row" data-layout="inline">
              <div className="core-settings-row-heading">
                <span className="core-settings-row-title">Meine Daten</span>
                <InfoHint label="Meine Daten">Alles aus deinem Konto in einer ZIP-Datei: Karten, Lernverlauf, Bilder und Töne.</InfoHint>
              </div>
              <div className="core-settings-row-control">
                <AccountDownloadButton accountData={accountData} />
              </div>
            </div>
            <div className="core-settings-row" data-layout="inline">
              <span className="core-settings-row-title">Konto löschen</span>
              <div className="core-settings-row-control">
                <ActionButton type="button" variant="destructive-secondary" icon={Trash2} onClick={() => setDeleting(true)}>Löschen</ActionButton>
              </div>
            </div>
          </div>
          {accountMessage ? <p className="core-status-error core-body" role="alert">{accountMessage}</p> : null}
          {deleting ? <AccountDeletionDialog email={profile.email} accountData={accountData} onClose={() => { accountData.clearConfirmation(); setDeleting(false); }} /> : null}
        </section>
      ) : null}

      {section === "tarif" ? <PlanSettings /> : null}

      {section === "darstellung" ? (
        <section id={sectionIds.appearance} className="core-settings-section" aria-labelledby="settings-appearance-heading">
          <h2 id="settings-appearance-heading" tabIndex={-1} className="core-heading-2 text-core-text outline-none">Darstellung</h2>
          <div className="core-settings-list">
            <div className="core-settings-row" data-layout="inline">
              <span className="core-settings-row-title">Farbschema</span>
              <div className="core-settings-row-control">
                <CoreSegmentedControl ariaLabel="Farbschema" value={theme} options={themeOptions} onValueChange={(next) => setTheme(setCoreTheme(next))} />
              </div>
            </div>
            <div className="core-settings-row" data-layout="inline">
              <span className="core-settings-row-title">Stapelansicht in Lernen</span>
              <div className="core-settings-row-control">
                <CoreSegmentedControl ariaLabel="Stapelansicht" value={deckView} options={deckViewOptions} onValueChange={setDeckView} />
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {section === "daten" ? (
        <section id={sectionIds.data} className="core-settings-section" aria-labelledby="settings-data-heading">
          <h2 id="settings-data-heading" tabIndex={-1} className="core-heading-2 text-core-text outline-none">Daten & Synchronisierung</h2>
          <div className="core-settings-list">
            <div className="core-settings-row">
              <div className="core-settings-row-heading">
                <span className="core-settings-row-title">Synchronisierung</span>
                <CoreTag tone={syncState.tone} role="status" data-testid="settings-sync-state">{syncState.label}</CoreTag>
                {syncState.detail ? <InfoHint label={syncState.label}>{syncState.detail}</InfoHint> : null}
              </div>
              <div className="core-settings-row-control">
                <ActionButton type="button" variant="primary" icon={RefreshCw} onClick={() => void syncNow()} loading={syncStatus.status === "saving"} disabled={accountBusy}>Jetzt synchronisieren</ActionButton>
              </div>
            </div>
            <div className="core-settings-row">
              <span className="core-settings-row-title">Automatisch synchronisieren</span>
              <div className="core-settings-row-control" data-testid="settings-sync-interval">
                <CoreSegmentedControl
                  ariaLabel="Intervall der automatischen Synchronisierung"
                  value={String(draft.syncIntervalMinutes)}
                  options={syncIntervalOptions}
                  className="w-full md:w-auto"
                  onValueChange={(value) => changeDraft((current) => ({ ...current, syncIntervalMinutes: Number(value) as SyncIntervalMinutes }))}
                />
              </div>
            </div>
            {storageStatus ? (
              <div className="core-settings-row" data-layout="inline" data-testid="workspace-storage-status">
                <div className="core-settings-row-heading">
                  <span className="core-settings-row-title">Lokaler Gerätespeicher</span>
                  {storageStatus.persisted || !storageStatus.supported ? null : (
                    <>
                      <CoreTag tone="warning">Nicht dauerhaft</CoreTag>
                      <InfoHint label="Nicht dauerhaft">Wird der Speicher knapp, darf dein Browser die Daten auf diesem Gerät löschen. Alles Synchronisierte bleibt in deinem Konto. Nur Änderungen, die noch nicht synchronisiert sind, wären weg.</InfoHint>
                    </>
                  )}
                </div>
                <div className="core-settings-row-control">
                  <span className="core-settings-row-value">{storageStatus.usage == null || storageStatus.quota == null ? "Nicht unterstützt" : `${formatStorageBytes(storageStatus.usage)} von ${formatStorageBytes(storageStatus.quota)}`}</span>
                </div>
              </div>
            ) : null}
          </div>
          <SyncConflictPanel id={sectionIds.conflicts} onListConflicts={onListConflicts} onResolveConflicts={onResolveConflicts} />
        </section>
      ) : null}

      {section === "ueber" ? (
        <section id={sectionIds.about} className="core-settings-section" aria-labelledby="settings-about-heading">
          <h2 id="settings-about-heading" tabIndex={-1} className="core-heading-2 text-core-text outline-none">Über uns</h2>
          <dl className="core-settings-list">
            <div className="core-settings-row" data-layout="inline">
              <dt className="core-settings-row-title">Über CoRe</dt>
              <dd className="core-settings-row-control">
                <CrossLinkButton onSelect={() => onNavigate("hilfe")}>Info-Seite öffnen</CrossLinkButton>
              </dd>
            </div>
            {LEGAL_PAGES.map(({ href, label }) => (
              <div key={href} className="core-settings-row" data-layout="inline">
                <dt className="core-settings-row-title">{label}</dt>
                <dd className="core-settings-row-control">
                  <CrossLinkButton href={href} {...LEGAL_LINK_PROPS}><span className="sr-only">{label} </span>Öffnen<span className="sr-only"> in neuem Tab</span></CrossLinkButton>
                </dd>
              </div>
            ))}
            <div className="core-settings-row" data-layout="inline">
              <dt className="core-settings-row-title">Version</dt>
              <dd className="core-settings-row-control core-settings-row-value" aria-label="Aktuelle Version">{`v${APP_RUNTIME_INFO.version}`}</dd>
            </div>
            <div className="core-settings-row">
              <dt className="core-settings-row-title">Leistungsdaten</dt>
              <dd className="core-settings-row-control">
                <ActionButton type="button" variant="secondary" icon={Copy} disabled={!fieldTimingsAvailable} onClick={() => void copyFieldTimings()}>Leistungsdaten kopieren</ActionButton>
              </dd>
            </div>
          </dl>
        </section>
      ) : null}
    </>
  );
}
