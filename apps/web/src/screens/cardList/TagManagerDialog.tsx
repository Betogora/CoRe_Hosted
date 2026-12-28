import React from "react";
import { Merge, Pencil, Trash2, X } from "lucide-react";
import { normalizeTags } from "#core/coreModel.ts";
import { tagTree, type TagDirectoryEntry, type TagTreeEntry } from "#core/tagDirectory.ts";
import { ActionButton, CrossLinkButton, IconButton } from "../../ui/actionUi.tsx";
import { DialogFrame } from "../../ui/DialogFrame.tsx";
import { focusOnMount } from "../../ui/focusOnMount.ts";
import { CoreCheckbox } from "../../ui/formControls.tsx";
import { CoreSelect } from "../../ui/selectUi.tsx";
import { CoreTooltip } from "../../ui/tooltipUi.tsx";
import { treeIndent, TreeMoreHint, TreeSearchField, TreeToggle, useTreeRows } from "../../ui/treeUi.tsx";

export interface TagManagerDialogProps {
  tags: readonly TagDirectoryEntry[];
  /** Renames, merges into an existing tag, or (without `to`) deletes tags with their subtags, as one mass action. True once it ran. */
  onRename: (from: string[], to: string | null) => Promise<boolean>;
  onShowCards: (tags: string[]) => void;
  onClose: () => void;
}

const SORTS = [
  { value: "tree", label: "Nach Ebene" },
  { value: "most", label: "Häufigste zuerst" },
  { value: "least", label: "Seltenste zuerst" },
] as const;
type Sort = (typeof SORTS)[number]["value"];

const NEW_NAME = "";
const key = (tag: string) => tag.toLowerCase();
const isBelow = (tag: string, parent: string) => key(tag).startsWith(`${key(parent)}::`);
const contents = (count: number) => count === 1 ? "1 Inhalt" : `${count.toLocaleString("de-DE")} Inhalte`;
const subtags = (count: number) => count === 1 ? "1 Untertag" : `${count.toLocaleString("de-DE")} Untertags`;

const names = (labels: readonly string[]) => labels.length > 3 ? `${labels.slice(0, 2).join(", ")} und ${labels.length - 2} weitere` : labels.join(", ");

function SelectedTags({ selected, existing, busy, onRename, onShowCards, onClear }: {
  selected: readonly TagTreeEntry[];
  existing: ReadonlyMap<string, string>;
  busy: boolean;
  onRename: (from: string[], to: string | null) => void;
  onShowCards: () => void;
  onClear: () => void;
}) {
  const [mode, setMode] = React.useState<"rename" | "delete" | null>(null);
  /** The step that was cancelled; its button takes the focus back. */
  const [cancelled, setCancelled] = React.useState<typeof mode>(null);
  const [target, setTarget] = React.useState(NEW_NAME);
  const [name, setName] = React.useState("");
  const several = selected.length > 1;
  const below = selected.reduce((sum, entry) => sum + entry.subtagCount, 0);
  const to = normalizeTags(target || name)[0] ?? "";
  const from = selected.map((entry) => entry.tag).filter((tag) => tag !== to);
  const known = target ? undefined : existing.get(key(to));
  const mergesInto = known && !selected.some(({ tag }) => key(tag) === key(known) || isBelow(known, tag)) ? known : null;

  function cancel() {
    if (busy) return;
    setCancelled(mode);
    setMode(null);
  }

  // Escape leaves the step, not the dialog.
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }

  if (mode === "delete") return (
    <div key="delete" className="core-tag-manager-actions" role="group" aria-label={several ? "Tags löschen" : "Tag löschen"} onKeyDown={onKeyDown}>
      <div className="grid min-w-0 flex-1 basis-60 [overflow-wrap:anywhere]">
        <p className="core-body font-semibold text-core-text">{several ? `${selected.length} Tags` : `„${selected[0].tag}“`}{below ? ` samt ${subtags(below)}` : ""} löschen?</p>
        <p className="core-body text-core-secondary">{several ? `${names(selected.map((entry) => entry.tag))}. ` : ""}Die Karten bleiben.</p>
      </div>
      <div className="flex gap-2">
        <ActionButton variant="secondary" disabled={busy} onClick={cancel}>Abbrechen</ActionButton>
        <ActionButton variant="destructive" loading={busy} disabled={busy} ref={focusOnMount} onClick={() => onRename(selected.map((entry) => entry.tag), null)}>Löschen</ActionButton>
      </div>
    </div>
  );

  if (mode === "rename") return (
    <form key="rename" className="core-tag-manager-actions !items-end" aria-label={several ? "Tags zusammenführen" : "Tag umbenennen"} onKeyDown={onKeyDown} onSubmit={(event) => {
      event.preventDefault();
      if (to && from.length && !busy) onRename(from, mergesInto ?? to);
    }}>
      <div className="grid min-w-0 flex-1 basis-60 gap-2">
        {several ? (
          <div className="grid min-w-0 gap-1">
            <span className="core-field-label">Zusammenführen zu</span>
            <CoreSelect ariaLabel="Zusammenführen zu" className="w-full" value={target} onValueChange={setTarget} options={[...selected.map((entry) => ({ value: entry.tag, label: entry.tag })), { value: NEW_NAME, label: "Neuer Name" }]} />
          </div>
        ) : null}
        {target ? null : (
          <label className="grid min-w-0 gap-1">
            <span className="core-field-label">Neuer Name</span>
            <input className="core-field w-full" value={name} ref={focusOnMount} autoComplete="off" spellCheck={false} onChange={(event) => setName(event.target.value.replace(/\s/g, "_"))} />
          </label>
        )}
        {mergesInto ? <p className="core-caption text-core-muted [overflow-wrap:anywhere]" role="status">„{mergesInto}“ gibt es schon. Beide werden zu einem.</p> : null}
      </div>
      <div className="flex gap-2">
        <ActionButton variant="secondary" disabled={busy} onClick={cancel}>Abbrechen</ActionButton>
        <ActionButton type="submit" variant="primary" loading={busy} disabled={busy || !to || !from.length}>{several || mergesInto ? "Zusammenführen" : "Umbenennen"}</ActionButton>
      </div>
    </form>
  );

  return (
    <div key="selection" className="core-tag-manager-actions" role="group" aria-label="Auswahl">
      <div className="flex min-w-0 flex-1 basis-60 items-center gap-1">
        <CoreTooltip label="Auswahl aufheben"><IconButton icon={X} variant="ghost" label="Auswahl aufheben" className="-ml-2" onClick={onClear} /></CoreTooltip>
        <div className="grid min-w-0 flex-1 justify-items-start">
          <p className="max-w-full truncate core-body font-semibold text-core-text" aria-live="polite">{several ? `${selected.length} Tags: ${names(selected.map((entry) => entry.label))}` : selected[0].tag}</p>
          <CrossLinkButton className="-ml-1" onSelect={onShowCards}>Karten anzeigen</CrossLinkButton>
        </div>
      </div>
      <div className="flex gap-2">
        <ActionButton variant="secondary" icon={several ? Merge : Pencil} ref={cancelled === "rename" ? focusOnMount : undefined} onClick={() => {
          setName(several ? "" : selected[0].tag);
          setTarget(several ? selected.reduce((most, entry) => entry.noteCount > most.noteCount ? entry : most).tag : NEW_NAME);
          setMode("rename");
        }}>{several ? "Zusammenführen" : "Umbenennen"}</ActionButton>
        <ActionButton variant="secondary" icon={Trash2} ref={cancelled === "delete" ? focusOnMount : undefined} onClick={() => setMode("delete")}>Löschen</ActionButton>
      </div>
    </div>
  );
}

export function TagManagerDialog({ tags, onRename, onShowCards, onClose }: TagManagerDialogProps) {
  const [sort, setSort] = React.useState<Sort>("tree");
  const [selectedKeys, setSelectedKeys] = React.useState<ReadonlySet<string>>(new Set());
  const entries = React.useMemo(() => tagTree(tags), [tags]);
  const items = React.useMemo(() => {
    const item = (entry: TagTreeEntry) => ({ id: key(entry.tag), label: sort === "tree" ? entry.label : entry.tag, path: entry.tag, depth: sort === "tree" ? entry.depth : 0, entry });
    if (sort === "tree") return entries.map(item);
    const direction = sort === "most" ? -1 : 1;
    return entries.filter((entry) => entry.noteCount).sort((left, right) => direction * (left.noteCount - right.noteCount)).map(item);
  }, [entries, sort]);
  const tree = useTreeRows(items);
  const [busy, setBusy] = React.useState(false);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const existing = React.useMemo(() => new Map(entries.map((entry) => [key(entry.tag), entry.tag])), [entries]);
  // A selected parent brings its subtags along, so they are not listed themselves.
  const chosen = entries.filter((entry) => selectedKeys.has(key(entry.tag)));
  const selected = chosen.filter((entry) => !chosen.some((parent) => isBelow(entry.tag, parent.tag)));

  // The footer that held the focus goes; the content takes it, without opening a touch keyboard.
  function clearSelection() {
    setSelectedKeys(new Set());
    contentRef.current?.focus();
  }

  async function run(from: string[], to: string | null) {
    setBusy(true);
    try {
      if (await onRename(from, to)) clearSelection();
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogFrame open title="Tags verwalten" onClose={onClose} className="core-tag-manager" footer={selected.length
      ? <SelectedTags key={selected.map((entry) => entry.tag).join(" ")} selected={selected} existing={existing} busy={busy} onRename={(from, to) => void run(from, to)} onShowCards={() => onShowCards(selected.map((entry) => entry.tag))} onClear={clearSelection} />
      : <p className="core-tag-manager-actions core-body text-core-muted">{tags.length === 1 ? "1 Tag" : `${tags.length.toLocaleString("de-DE")} Tags`}, keiner ausgewählt</p>}>
      <div ref={contentRef} tabIndex={-1} className="grid min-w-0 content-start gap-3 outline-none" data-testid="tag-manager">
        <div className="flex min-w-0 flex-wrap gap-2">
          <TreeSearchField label="Tags durchsuchen" value={tree.search} onChange={tree.setSearch} className="flex-1 basis-60" />
          <CoreSelect ariaLabel="Sortierung" className="max-sm:w-full" value={sort} onValueChange={(value) => setSort(value as Sort)} options={SORTS} menuAlign="end" />
        </div>
        {tree.rows.length ? (
          <ul className="grid min-w-0" aria-label="Tags">
            {tree.rows.map(({ item: { id, depth, entry }, open }) => {
              const parent = sort === "tree" ? "" : entry.tag.split("::").slice(0, -1).join("::");
              const included = selected.some((parent) => isBelow(entry.tag, parent.tag));
              return (
                <li key={id} className="core-tree-row flex min-h-control min-w-0 items-center" style={treeIndent(depth)} data-tag={entry.tag} data-selected={included || selectedKeys.has(id) || undefined}>
                  {tree.nested ? <TreeToggle open={open} label={`${entry.tag}, ${open ? "zuklappen" : "aufklappen"}`} onToggle={() => tree.toggle(id)} className="size-button shrink-0 justify-center" /> : null}
                  <CoreCheckbox
                    className="min-h-control min-w-0 flex-1"
                    aria-label={entry.tag}
                    label={<span className="flex min-w-0 flex-1 items-baseline gap-3">
                      <span className={`grid min-w-0 flex-1 ${parent ? "py-1" : ""}`}>
                        <span className="truncate font-semibold text-core-text">{entry.label}</span>
                        {parent ? <span className="truncate core-caption text-core-muted">{parent}</span> : null}
                      </span>
                      <span className="shrink-0 pr-2 core-caption tabular-nums text-core-muted sm:hidden">{entry.noteCount ? entry.noteCount.toLocaleString("de-DE") : open === false ? subtags(entry.subtagCount) : ""}</span>
                      <span className="shrink-0 pr-2 core-caption tabular-nums text-core-muted max-sm:hidden">
                        {[open === false ? subtags(entry.subtagCount) : "", entry.noteCount ? contents(entry.noteCount) : "", entry.importedCount ? entry.importedCount === entry.noteCount ? "importiert" : `${entry.importedCount.toLocaleString("de-DE")} importiert` : ""].filter(Boolean).join(", ")}
                      </span>
                    </span>}
                    checked={included || selectedKeys.has(id)}
                    disabled={included || busy}
                    onCheckedChange={(checked) => setSelectedKeys((current) => {
                      const next = new Set(current);
                      if (checked) next.add(id);
                      else next.delete(id);
                      return next;
                    })}
                  />
                </li>
              );
            })}
          </ul>
        ) : <p className="px-2 py-2 core-body text-core-muted">{tags.length ? "Keine Treffer" : "Keine Tags"}</p>}
        <TreeMoreHint hiddenCount={tree.hiddenCount} />
      </div>
    </DialogFrame>
  );
}
