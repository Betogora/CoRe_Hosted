import React from "react";
import { CheckCircle2, GitMerge, ListChecks, RefreshCw, RotateCcw } from "lucide-react";
import { ActionButton } from "../ui/actionUi.tsx";
import { CoreTag } from "../ui/coreUi.tsx";
import { DialogFrame } from "../ui/DialogFrame.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { CoreRadio } from "../ui/formControls.tsx";
import type { SyncConflict, SyncConflictDecision } from "#data/cloudConflicts.ts";

interface ConflictImpact extends Pick<SyncConflict, "id" | "entityTable" | "localPresent" | "remotePresent" | "remoteRevision"> {
  status: string;
}
type ConflictEntry = ConflictImpact & Pick<SyncConflict, "entityLabel" | "title" | "createdAt" | "fields" | "allowedActions">;
type FieldSource = "local" | "remote";

export interface SyncConflictActions {
  onListConflicts: (options?: { refreshRemote?: boolean }) => Promise<ConflictEntry[]>;
  onResolveConflicts: (conflictIds: string[], decision: SyncConflictDecision) => Promise<{ conflicts: ConflictEntry[] }>;
}

const FIELD_SOURCES = [["local", "Dieser Browser"], ["remote", "Cloud im Account"]] as const;
const PREVIEW_TABLE_LABELS: Record<string, [string, string]> = { decks: ["Stapel", "Stapel"], notes: ["Inhalt", "Inhalte"], note_type_sources: ["Anki-Vorlage", "Anki-Vorlagen"], note_sources: ["Anki-Felder", "Anki-Felder"], cards: ["Karte", "Karten"], card_variants: ["Variante", "Varianten"] };
const GROUP_KINDS = [["decks", "Stapel"], ["content", "Inhalte"], ["cards", "Karten"], ["card_variants", "Varianten"]] as const;
const SHOWN_PER_GROUP = 20;
const KEEPS_REST = "Konfliktfreie Inhalte, Reviews und Medien bleiben erhalten.";

export function createConflictImpactPreview(conflicts: ConflictImpact[], direction: "local" | "cloud") {
  const counts: Record<string, { add: number; update: number; delete: number }> = {};
  for (const conflict of conflicts.filter((item) => item.status === "open")) {
    const sourcePresent = direction === "local" ? conflict.localPresent : conflict.remotePresent;
    const targetPresent = direction === "local" ? conflict.remotePresent : conflict.localPresent;
    const bucket = counts[conflict.entityTable] ?? { add: 0, update: 0, delete: 0 };
    if (sourcePresent && !targetPresent) bucket.add += 1;
    else if (!sourcePresent && targetPresent) bucket.delete += 1;
    else bucket.update += 1;
    counts[conflict.entityTable] = bucket;
  }
  return {
    counts,
    conflictIds: conflicts.filter((item) => item.status === "open").map((item) => item.id),
    version: conflicts.filter((item) => item.status === "open").map((item) => `${item.id}:${item.remoteRevision ?? "missing"}`).sort().join("|"),
  };
}

/** Open conflicts by kind of entity and by whether one side deleted it; empty groups are left out. */
export function groupConflicts<Conflict extends ConflictImpact>(conflicts: Conflict[]) {
  const groups = new Map<string, { key: string; label: string; conflicts: Conflict[] }>();
  for (const [kind, label] of GROUP_KINDS) for (const deleted of [false, true]) {
    const key = `${kind}:${deleted ? "deleted" : "changed"}`;
    groups.set(key, { key, label: deleted ? `${label}: auf einer Seite gelöscht` : `${label}: auf beiden Seiten geändert`, conflicts: [] });
  }
  for (const conflict of conflicts.filter((item) => item.status === "open")) {
    const kind = ["decks", "cards", "card_variants"].includes(conflict.entityTable) ? conflict.entityTable : "content";
    groups.get(`${kind}:${conflict.localPresent && conflict.remotePresent ? "changed" : "deleted"}`)!.conflicts.push(conflict);
  }
  return [...groups.values()].filter((group) => group.conflicts.length > 0);
}

function previewText(preview: ReturnType<typeof createConflictImpactPreview>) {
  const parts = Object.entries(preview.counts).flatMap(([table, count]) => {
    const [one, many] = PREVIEW_TABLE_LABELS[table] ?? ["Inhalt", "Inhalte"];
    const amount = (value: number) => `${value} ${value === 1 ? one : many}`;
    return [count.add ? `${amount(count.add)} hinzufügen` : "", count.update ? `${amount(count.update)} aktualisieren` : "", count.delete ? `${amount(count.delete)} entfernen` : ""].filter(Boolean);
  });
  return parts.join(", ") || "Keine Inhaltsänderungen";
}

function formatConflictDate(value: string) {
  if (!value) return "Unbekannter Zeitpunkt";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unbekannter Zeitpunkt" : date.toLocaleString("de-DE");
}

function BulkDecisions({ conflicts, busy, scope, onResolve }: { conflicts: ConflictImpact[]; busy: boolean; scope: string; onResolve: (direction: "local" | "cloud") => void }) {
  return (
    <div className="core-settings-list">
      <div className="core-settings-row">
        <div className="core-settings-row-text">
          <span className="core-settings-row-title">Cloud im Account übernehmen</span>
          <p className="core-settings-row-hint">{previewText(createConflictImpactPreview(conflicts, "cloud"))}. {KEEPS_REST}</p>
        </div>
        <div className="core-settings-row-control">
          <ActionButton type="button" variant="secondary" disabled={busy} onClick={() => onResolve("cloud")}>Cloud-Stand für {scope} übernehmen</ActionButton>
        </div>
      </div>
      <div className="core-settings-row">
        <div className="core-settings-row-text">
          <span className="core-settings-row-title">Diesen Browser übernehmen</span>
          <p className="core-settings-row-hint">{previewText(createConflictImpactPreview(conflicts, "local"))}. {KEEPS_REST}</p>
        </div>
        <div className="core-settings-row-control">
          <ActionButton type="button" variant="primary" disabled={busy} onClick={() => onResolve("local")}>Lokalen Stand für {scope} übernehmen</ActionButton>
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
  const [conflicts, setConflicts] = React.useState<ConflictEntry[]>([]);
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

  async function decide(conflict: ConflictEntry, decision: SyncConflictDecision, place: { groupKey: string; index: number }) {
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

  /** `groupKey` limits the decision to one group; the cloud state is checked against the preview of that same set. */
  async function resolveSet(subset: ConflictEntry[], direction: "local" | "cloud", groupKey?: string) {
    const preview = createConflictImpactPreview(subset, direction);
    setBusyId(`${groupKey ?? "all"}-${direction}`);
    setError("");
    try {
      const fresh = await onListConflicts({ refreshRemote: true });
      const freshSubset = groupKey ? groupConflicts(fresh).find((group) => group.key === groupKey)?.conflicts ?? [] : fresh;
      if (createConflictImpactPreview(freshSubset, direction).version !== preview.version) {
        setConflicts(fresh);
        throw new Error("Der Cloud-Stand hat sich geändert. Die Vorschau wurde neu berechnet; es wurde nichts angewendet.");
      }
      setConflicts((await onResolveConflicts(preview.conflictIds, { action: direction === "local" ? "keep-local" : "keep-remote" })).conflicts);
      showToast(direction === "local" ? "Stand dieses Browsers übernommen." : "Cloud-Stand übernommen.");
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
      {openConflicts.length > 0 ? <p className="core-settings-row-hint" data-testid="sync-conflict-count">{openConflicts.length === 1 ? "1 offener Konflikt" : `${openConflicts.length} offene Konflikte`}: Derselbe Inhalt wurde an zwei Stellen unterschiedlich geändert. Wähle, welche Fassung gilt.</p> : null}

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
            const headingId = `sync-conflict-group-${group.key.replace(":", "-")}`;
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

                        {conflict.fields.length > 0 ? (
                          <dl className="grid gap-3">
                            {conflict.fields.map((field) => (
                              <div key={field.key} className="grid gap-1">
                                <dt className="core-field-label">{field.label}</dt>
                                <dd className="grid gap-x-6 gap-y-2 md:grid-cols-2">
                                  <div className="min-w-0">
                                    <p className="core-settings-row-hint">Dieser Browser</p>
                                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans core-body text-core-text">{field.localText}</pre>
                                  </div>
                                  <div className="min-w-0">
                                    <p className="core-settings-row-hint">Cloud im Account</p>
                                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words font-sans core-body text-core-text">{field.remoteText}</pre>
                                  </div>
                                </dd>
                              </div>
                            ))}
                          </dl>
                        ) : <p className="core-body text-core-muted">Eine Seite wurde gelöscht oder ist nicht mehr vorhanden.</p>}

                        <div className="flex flex-wrap gap-2">
                          <ActionButton type="button" variant="primary" disabled={busy} onClick={() => decide(conflict, { action: "keep-local" }, place)} aria-label={`${conflict.title}: Diesen Browser übernehmen`}>Diesen Browser übernehmen</ActionButton>
                          <ActionButton type="button" variant="secondary" disabled={busy} onClick={() => decide(conflict, { action: "keep-remote" }, place)} aria-label={`${conflict.title}: Cloud übernehmen`}>Cloud übernehmen</ActionButton>
                          {conflict.allowedActions.includes("merge-fields") ? (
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
              <p className="core-settings-row-hint">Stapel- und Kartenänderungen warten auf diese Entscheidung. Neue Reviews werden weiterhin gespeichert.</p>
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
