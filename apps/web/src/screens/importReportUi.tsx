import React from "react";
import { AlertCircle } from "lucide-react";
import { affectedLine, type ImportedNotetype, type ImportSummary } from "../apkgImportReport.ts";
import { Disclosure, ShowMoreButton } from "../ui/actionUi.tsx";

const NOTETYPE_LIMIT = 5;

/** Names every affected note type: at once while that stays short, otherwise behind their number. */
function AffectedNotetypes({ names }: { names: string[] }) {
  if (!names.length) return null;
  const line = affectedLine(names);
  if (line) return <p className="core-body text-core-secondary [overflow-wrap:anywhere]">{line}</p>;
  return (
    <Disclosure summary={`${names.length.toLocaleString("de-DE")} betroffene Notiztypen`} className="mt-1 [&>summary:hover]:bg-transparent [&>summary]:-my-1">
      <ul className="mt-2 grid gap-1 core-body text-core-secondary [overflow-wrap:anywhere]">
        {names.map((name) => <li key={name}>{name}</li>)}
      </ul>
    </Disclosure>
  );
}

/** A status message of an import: an open text, a list that unfolds, or both below each other. */
export function ImportStatus({ tone, summary, items = [], children }: { tone: "warning" | "error"; summary?: string; items?: ReadonlyArray<{ key: React.Key; content: React.ReactNode }>; children?: React.ReactNode }) {
  return (
    <div className={`${tone === "warning" ? "core-status-warning" : "core-status-error"} flex gap-3 text-left`}>
      <AlertCircle className="mt-0.5 shrink-0" size={16} aria-hidden="true" />
      <div className="grid min-w-0 flex-1 gap-3">
        {children}
        {items.length ? (
          <Disclosure summary={summary} className="[&>summary:hover]:bg-transparent [&>summary]:-my-1">
            <ul className="mt-3 grid list-disc gap-2 pb-1 pl-4 core-body [overflow-wrap:anywhere]">
              {items.map(({ key, content }) => <li key={key}>{content}</li>)}
            </ul>
          </Disclosure>
        ) : null}
      </div>
    </div>
  );
}

/** The same notices in the preview and after the takeover; nothing for a package without any. */
export function ImportNotices({ summary: { fieldLists, missingMedia, warnings }, className }: { summary: ImportSummary; className: string }) {
  if (!fieldLists && !missingMedia && !warnings.length) return null;
  return (
    <div className={`grid gap-3 ${className}`} data-testid="apkg-notices">
      {fieldLists ? <div className="core-body text-core-secondary" data-testid="apkg-fallback-notes"><p>{fieldLists.message}</p><AffectedNotetypes names={fieldLists.notetypes} /></div> : null}
      {missingMedia || warnings.length ? (
        <ImportStatus
          tone="warning"
          summary={`${warnings.length} ${warnings.length === 1 ? "Warnung" : "Warnungen"}`}
          items={warnings.map(({ message, notetypes }) => ({ key: message, content: <>{message}<AffectedNotetypes names={notetypes} /></> }))}
        >
          {missingMedia ? <div className={warnings.length ? "[@media(pointer:coarse)]:has-[details]:mb-3" : ""}><p>{missingMedia.message}</p><AffectedNotetypes names={missingMedia.notetypes} /></div> : null}
        </ImportStatus>
      ) : null}
    </div>
  );
}

function Findings({ findings }: { findings: string[] }) {
  return <>{findings.map((finding) => <p key={finding} className="[overflow-wrap:anywhere]">{finding}</p>)}</>;
}

/** The note type of the shown sample, then all of the package behind a line of their own. */
export function ImportNotetypes({ notetypes, currentId }: { notetypes: ImportedNotetype[]; currentId?: string }) {
  const listId = React.useId();
  const [expanded, setExpanded] = React.useState(false);
  const current = notetypes.find(({ id }) => id === currentId);
  const shown = expanded ? notetypes : notetypes.slice(0, NOTETYPE_LIMIT);
  if (!notetypes.length) return null;
  return (
    <div className="grid gap-3 core-body text-core-secondary" data-testid="apkg-notetypes">
      {current ? (
        <div>
          <p className="[overflow-wrap:anywhere]">Notiztyp <span className="font-semibold text-core-text">{current.name}</span></p>
          <Findings findings={current.findings} />
        </div>
      ) : null}
      {notetypes.length > 1 || !current ? (
        <Disclosure summary={notetypes.length > 1 ? `Alle ${notetypes.length.toLocaleString("de-DE")} Notiztypen` : "1 Notiztyp"}>
          <div className="mt-2 grid gap-2">
            <ul id={listId} className="grid divide-y divide-core-border">
              {shown.map(({ id, name, cards, findings }) => (
                <li key={id} className="py-3 last:pb-0">
                  <div className="flex items-start justify-between gap-4">
                    <span className="min-w-0 font-semibold text-core-text [overflow-wrap:anywhere]">{name}</span>
                    <span className="shrink-0 tabular-nums">{cards}</span>
                  </div>
                  <Findings findings={findings} />
                </li>
              ))}
            </ul>
            {notetypes.length > NOTETYPE_LIMIT ? <ShowMoreButton expanded={expanded} hiddenCount={notetypes.length - NOTETYPE_LIMIT} controls={listId} context="Notiztypen" onToggle={() => setExpanded(!expanded)} /> : null}
          </div>
        </Disclosure>
      ) : null}
    </div>
  );
}
