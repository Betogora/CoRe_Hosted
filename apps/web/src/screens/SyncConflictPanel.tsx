import React from "react";
import { CheckCircle2, GitMerge, ListChecks, RefreshCw, RotateCcw } from "lucide-react";
import { ActionButton } from "../ui/actionUi.tsx";
import { CoreTag } from "../ui/coreUi.tsx";
import { DialogFrame } from "../ui/DialogFrame.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { CoreRadio } from "../ui/formControls.tsx";
import type { SyncConflict, SyncConflictDecision } from "#data/cloudConflicts.ts";

type FieldSource = "local" | "remote";

export interface SyncConflictActions {
  onListConflicts: () => Promise<SyncConflict[]>;
  onResolveConflicts: (conflictIds: string[], decision: SyncConflictDecision) => Promise<{ conflicts: SyncConflict[] }>;
}

const FIELD_SOURCES = [["local", "Andere Fassung"], ["remote", "Geltende Fassung"]] as const;
const GROUPS = [["notes", "Inhalte", "Inhalt"], ["card_variants", "Varianten", "Variante"]] as const;
const SHOWN_PER_GROUP = 20;

/** Identifies what a decision about these conflicts was made on. */
export function conflictVersion(conflicts: SyncConflict[]) {
  return conflicts.map((conflict) => `${conflict.id}:${conflict.remoteRevision}:${conflict.fields.map((field) => field.key).sort().join(",")}`).sort().join("|");
}

/** Open conflicts by kind of entity; empty groups are left out. */
export function groupConflicts(conflicts: SyncConflict[]) {
  return GROUPS.map(([key, label]) => ({ key, label, conflicts: conflicts.filter((conflict) => conflict.status === "open" && conflict.entityTable === key) }))
    .filter((group) => group.conflicts.length > 0);
}

function amountText(conflicts: SyncConflict[]) {
  return GROUPS.flatMap(([table, many, one]) => {
    const count = conflicts.filter((conflict) => conflict.entityTable === table).length;
    return count ? [`${count} ${count === 1 ? one : many}`] : [];
  }).join(", ");
}

function formatConflictDate(value: string) {
  if (!value) return "Unbekannter Zeitpunkt";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unbekannter Zeitpunkt" : date.toLocaleString("de-DE");
}

function BulkDecisions({ conflicts, busy, scope, onResolve }: { conflicts: SyncConflict[]; busy: boolean; scope: string; onResolve: (direction: "local" | "cloud") => void }) {
  return (
    <div className="core-settings-list">
      <div className="core-settings-row">
        <div className="core-settings-row-text">
          <span className="core-settings-row-title">Geltende Fassung behalten</span>
          <p className="core-settings-row-hint">{amountText(conflicts)}: Der Text bleibt, die andere Fassung wird verworfen.</p>
        </div>
        <div className="core-settings-row-control">
          <ActionButton type="button" variant="secondary" disabled={busy} onClick={() => onResolve("cloud")}>Geltende Fassung für {scope} behalten</ActionButton>
        </div>
      </div>
      <div className="core-settings-row">
        <div className="core-settings-row-text">
          <span className="core-settings-row-title">Andere Fassung übernehmen</span>
          <p className="core-settings-row-hint">{amountText(conflicts)}: Die andere Fassung ersetzt den Text auf allen Geräten.</p>
        </div>
        <div className="core-settings-row-control">
          <ActionButton type="button" variant="primary" disabled={busy} onClick={() => onResolve("local")}>Andere Fassung für {scope} übernehmen</ActionButton>
        </div>
      </div>
    </div>
  );
}

export function SyncConflictPanel({ id, onListConflicts, onResolveConflicts }: SyncConflictActions & { id?: string }) {
  const mountedRef = React.useRef(true);
  const refreshButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const reviewButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const dialogBodyRef = React.useRef<HTMLDivElement | null>(null);
  const [conflicts, setConflicts] = React.useState<SyncConflict[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [error, setError] = React.useState("");
  const [reviewing, setReviewing] = React.useState(false);
  const showToast = useToast();
  const [mergeConflictId, setMergeConflictId] = React.useState<string | null>(null);
  const [fieldChoices, setFieldChoices] = React.useState<Record<string, Record<string, FieldSource>>>({});

  const loadConflicts = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const nextConflicts = await onListConflicts();
      if (mountedRef.current) setConflicts(nextConflicts);
    } catch (loadError) {
      if (mountedRef.current) setError(loadError instanceof Error ? loadError.message : "Konflikte konnten nicht geladen werden.");
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [onListConflicts]);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    loadConflicts();
  }, [loadConflicts]);

  const openConflicts = conflicts.filter((conflict) => conflict.status === "open");
  const ignoredConflicts = conflicts.filter((conflict) => conflict.status === "ignored");
  const busy = Boolean(busyId);
  const groups = groupConflicts(conflicts);

  function focusAfterDecision(groupKey: string, index: number) {
    window.requestAnimationFrame(() => {
      const body = dialogBodyRef.current;
      const group = body?.querySelector<HTMLElement>(`[data-conflict-group="${groupKey}"]`);
      const entries = group ? [...group.querySelectorAll<HTMLElement>("article")] : [];
      const entry = entries[Math.min(index, entries.length - 1)];
      (entry?.querySelector<HTMLElement>("button") ?? group?.querySelector<HTMLElement>("h3") ?? body?.querySelector<HTMLElement>("h3, [data-conflicts-empty]"))?.focus();
    });
  }

  async function decide(conflict: SyncConflict, decision: SyncConflictDecision, place: { groupKey: string; index: number }) {
    setBusyId(conflict.id);
    setError("");
    showToast("");
    try {
      setConflicts((await onResolveConflicts([conflict.id], decision)).conflicts);
      setMergeConflictId(null);
      setFieldChoices((current) => ({ ...current, [conflict.id]: {} }));
      showToast(decision.action === "ignore" ? "Konflikt zurückgestellt." : decision.action === "reopen" ? "Konflikt wieder aufgenommen." : "Konfliktentscheidung synchronisiert.");
      focusAfterDecision(place.groupKey, place.index);
    } catch (decisionError) {
      setError(decisionError instanceof Error ? decisionError.message : "Konfliktentscheidung konnte nicht gespeichert werden.");
    } finally {
      setBusyId(null);
    }
  }

  function chooseField(conflictId: string, field: string, source: FieldSource) {
    setFieldChoices((current) => ({
      ...current,
      [conflictId]: { ...(current[conflictId] ?? {}), [field]: source },
    }));
  }

  function toggleMerge(conflictId: string) {
    const opening = mergeConflictId !== conflictId;
    setMergeConflictId(opening ? conflictId : null);
    window.requestAnimationFrame(() => {
      const target = opening
        ? document.querySelector<HTMLElement>(`[data-testid="sync-conflict-${conflictId}"] input[type="radio"]`)
        : document.querySelector<HTMLElement>(`[data-testid="sync-conflict-merge-${conflictId}"]`);
      target?.focus();
    });
  }

  /** `groupKey` limits the decision to one group; it applies only to what the list showed. */
  async function resolveSet(subset: SyncConflict[], direction: "local" | "cloud", groupKey?: string) {
    setBusyId(`${groupKey ?? "all"}-${direction}`);
    setError("");
    try {
      const fresh = await onListConflicts();
      const freshSubset = groupKey ? groupConflicts(fresh).find((group) => group.key === groupKey)?.conflicts ?? [] : fresh.filter((conflict) => conflict.status === "open");
      if (conflictVersion(freshSubset) !== conflictVersion(subset)) {
        setConflicts(fresh);
        throw new Error("Die Texte haben sich inzwischen geändert. Die Liste ist jetzt aktuell; es wurde nichts angewendet.");
      }
      setConflicts((await onResolveConflicts(subset.map((conflict) => conflict.id), { action: direction === "local" ? "keep-local" : "keep-remote" })).conflicts);
      showToast(direction === "local" ? "Andere Fassung übernommen." : "Geltende Fassung behalten.");
      if (groupKey) focusAfterDecision(groupKey, 0);
      else window.requestAnimationFrame(() => refreshButtonRef.current?.focus());
    } catch (decisionError) {
      setError(decisionError instanceof Error ? decisionError.message : "Konfliktentscheidung konnte nicht gespeichert werden.");
      const current = await onListConflicts().catch(() => null);
      if (current && mountedRef.current) setConflicts(current);
    } finally {
      setBusyId(null);
    }
  }

  const errorMessage = error ? <p className="core-status-error core-body" role="alert">{error}</p> : null;

  return (
    <section id={id} aria-labelledby={id ? `${id}-heading` : undefined} className="core-settings-group" data-testid="sync-conflict-panel">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id={id ? `${id}-heading` : undefined} tabIndex={id ? -1 : undefined} className="core-heading-3 text-core-text outline-none">Änderungskonflikte lösen</h3>
        <ActionButton ref={refreshButtonRef} type="button" variant="secondary" icon={RefreshCw} onClick={loadConflicts} disabled={loading || busy}>Neu laden</ActionButton>
      </div>
      {openConflicts.length > 0 ? <p className="core-settings-row-hint" data-testid="sync-conflict-count">{openConflicts.length === 1 ? "1 offener Konflikt" : `${openConflicts.length} offene Konflikte`}: Derselbe Text wurde auf zwei Geräten unterschiedlich geändert. Wähle, welche Fassung gilt.</p> : null}

      {loading ? <p className="core-body text-core-muted" role="status">Konflikte werden geladen.</p> : null}
      {reviewing ? null : errorMessage}
      {!loading && conflicts.length === 0 ? (
        <p className="flex min-h-control items-center gap-2 core-body text-core-secondary">
          <CheckCircle2 className="shrink-0 text-core-success" size={16} aria-hidden="true" />
          Keine offenen Synchronisierungskonflikte.
        </p>
      ) : null}

      {openConflicts.length > 0 ? <BulkDecisions conflicts={openConflicts} busy={busy} scope="alle Konflikte" onResolve={(direction) => void resolveSet(openConflicts, direction)} /> : null}

      {openConflicts.length + ignoredConflicts.length > 0 ? (
        <div className="core-settings-row">
          <div className="core-settings-row-text">
            <span className="core-settings-row-title">Einzelne Konflikte</span>
            <p className="core-settings-row-hint">{[groups.length === 1 ? "1 Gruppe" : groups.length ? `${groups.length} Gruppen` : "", ignoredConflicts.length ? `${ignoredConflicts.length} für später zurückgestellt` : ""].filter(Boolean).join(", ")}</p>
          </div>
          <div className="core-settings-row-control">
            <ActionButton ref={reviewButtonRef} type="button" variant="secondary" icon={ListChecks} onClick={() => setReviewing(true)}>Einzeln prüfen</ActionButton>
          </div>
        </div>
      ) : null}

      <DialogFrame open={reviewing} size="l" title="Konflikte einzeln prüfen" closeLabel="Konfliktprüfung schließen" returnFocusRef={reviewButtonRef} testId="sync-conflict-review" onClose={() => setReviewing(false)}>
        <div ref={dialogBodyRef} className="grid gap-8">
          {errorMessage}
          {conflicts.length === 0 ? (
            <p tabIndex={-1} data-conflicts-empty className="flex min-h-control items-center gap-2 core-body text-core-secondary outline-none">
              <CheckCircle2 className="shrink-0 text-core-success" size={16} aria-hidden="true" />
              Keine offenen Synchronisierungskonflikte.
            </p>
          ) : null}
          {groups.map((group) => {
            const headingId = `sync-conflict-group-${group.key}`;
            return (
              <section key={group.key} className="core-settings-group" aria-labelledby={headingId} data-conflict-group={group.key}>
                <h3 id={headingId} tabIndex={-1} className="core-heading-3 text-core-text outline-none">{group.label} ({group.conflicts.length})</h3>
                {group.conflicts.length > 1 ? <BulkDecisions conflicts={group.conflicts} busy={busy} scope="diese Gruppe" onResolve={(direction) => void resolveSet(group.conflicts, direction, group.key)} /> : null}
                <div className="core-settings-list">
                  {group.conflicts.slice(0, SHOWN_PER_GROUP).map((conflict, index) => {
                    const choices = fieldChoices[conflict.id] ?? {};
                    const allFieldsChosen = conflict.fields.length > 0 && conflict.fields.every((field) => choices[field.key]);
                    const merging = mergeConflictId === conflict.id;
                    const place = { groupKey: group.key, index };
                    return (
                      <article key={conflict.id} className="grid min-w-0 gap-3 py-4" data-testid={`sync-conflict-${conflict.id}`}>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="core-settings-row-text">
                            <p className="core-settings-row-hint">{conflict.entityLabel}</p>
                            <h4 className="core-settings-row-title">{conflict.title}</h4>
                            <p className="core-settings-row-hint">Erkannt am {formatConflictDate(conflict.createdAt)}</p>
                          </div>
                          <CoreTag tone="warning">Entscheidung nötig</CoreTag>
                        </div>

                          <dl className="grid gap-3">
                            {conflict.fields.map((field) => (
                              <div key={field.key} className="grid gap-1">
                                <dt className="core-field-label">{field.label}</dt>
                                <dd className="grid gap-x-6 gap-y-2 md:grid-cols-2">
                                  <div className="min-w-0">
                                    <p className="core-settings-row-hint">Andere Fassung</p>
                                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans core-body text-core-text">{field.localText}</pre>
                                  </div>
                                  <div className="min-w-0">
                                    <p className="core-settings-row-hint">Geltende Fassung</p>
                                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans core-body text-core-text">{field.remoteText}</pre>
                                  </div>
                                </dd>
                              </div>
                            ))}
                          </dl>


                        <div className="flex flex-wrap gap-2">
                          <ActionButton type="button" variant="primary" disabled={busy} onClick={() => decide(conflict, { action: "keep-local" }, place)} aria-label={`${conflict.title}: Andere Fassung übernehmen`}>Andere Fassung übernehmen</ActionButton>
                          <ActionButton type="button" variant="secondary" disabled={busy} onClick={() => decide(conflict, { action: "keep-remote" }, place)} aria-label={`${conflict.title}: Geltende Fassung behalten`}>Geltende Fassung behalten</ActionButton>
                          {conflict.fields.length > 1 ? (
                            <ActionButton type="button" variant="secondary" icon={GitMerge} disabled={busy} aria-expanded={merging} aria-controls={`sync-conflict-merge-fields-${conflict.id}`} onClick={() => toggleMerge(conflict.id)} data-testid={`sync-conflict-merge-${conflict.id}`}>Manuell zusammenführen</ActionButton>
                          ) : null}
                          <ActionButton type="button" variant="secondary" disabled={busy} onClick={() => decide(conflict, { action: "ignore" }, place)} aria-label={`${conflict.title}: Später entscheiden`}>Später entscheiden</ActionButton>
                        </div>

                        {merging ? (
                          <fieldset id={`sync-conflict-merge-fields-${conflict.id}`} className="grid gap-1">
                            <legend className="float-left w-full core-field-label">Quelle für jedes Feld wählen</legend>
                            <div className="core-settings-list">
                              {conflict.fields.map((field) => (
                                <div key={field.key} className="core-settings-row" data-layout="inline">
                                  <span className="core-settings-row-title">{field.label}</span>
                                  <div className="core-settings-row-control gap-4">
                                    {FIELD_SOURCES.map(([source, label]) => (
                                      <CoreRadio key={source} name={`${conflict.id}-${field.key}`} label={label} checked={choices[field.key] === source} onCheckedChange={() => chooseField(conflict.id, field.key, source)} aria-label={`${field.label}: ${label}`} />
                                    ))}
                                  </div>
                                </div>
                              ))}
                            </div>
                            <ActionButton type="button" variant="primary" disabled={busy || !allFieldsChosen} onClick={() => decide(conflict, { action: "merge-fields", fieldChoices: choices }, place)} className="mt-2 w-fit">Zusammenführung speichern</ActionButton>
                          </fieldset>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
                {group.conflicts.length > SHOWN_PER_GROUP ? <p className="core-settings-row-hint">{SHOWN_PER_GROUP} von {group.conflicts.length} angezeigt. Nach jeder Entscheidung rücken weitere nach.</p> : null}
              </section>
            );
          })}

          {ignoredConflicts.length > 0 ? (
            <section className="core-settings-group" aria-labelledby="ignored-sync-conflicts-heading" data-conflict-group="ignored">
              <h3 id="ignored-sync-conflicts-heading" tabIndex={-1} className="core-heading-3 text-core-text outline-none">Für später zurückgestellt ({ignoredConflicts.length})</h3>
              <p className="core-settings-row-hint">Bis zu deiner Entscheidung bleibt der geltende Text.</p>
              <div className="core-settings-list">
                {ignoredConflicts.slice(0, SHOWN_PER_GROUP).map((conflict, index) => (
                  <article key={conflict.id} className="core-settings-row" data-layout="inline">
                    <span className="core-settings-row-title">{conflict.entityLabel}: {conflict.title}</span>
                    <div className="core-settings-row-control">
                      <ActionButton type="button" variant="secondary" icon={RotateCcw} disabled={busy} onClick={() => decide(conflict, { action: "reopen" }, { groupKey: "ignored", index })} aria-label={`${conflict.title}: Wieder aufnehmen`}>Wieder aufnehmen</ActionButton>
                    </div>
                  </article>
                ))}
              </div>
              {ignoredConflicts.length > SHOWN_PER_GROUP ? <p className="core-settings-row-hint">{SHOWN_PER_GROUP} von {ignoredConflicts.length} angezeigt.</p> : null}
            </section>
          ) : null}
        </div>
      </DialogFrame>
    </section>
  );
}
