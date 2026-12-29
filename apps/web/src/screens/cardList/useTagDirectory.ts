import React from "react";
import { renameDirectoryTags, type TagDirectoryEntry } from "#core/tagDirectory.ts";
import type { CardEditorServices } from "#data/cardCommands.ts";

/** The account's tags, loaded whenever the search or the manager opens; changes show before the cloud directory follows their synchronization. */
export function useTagDirectory(cardEditor: Pick<CardEditorServices, "listTagDirectory">, searchOpen: boolean, managerOpen: boolean) {
  const [tags, setTags] = React.useState<readonly TagDirectoryEntry[]>([]);
  React.useEffect(() => {
    if (!searchOpen && !managerOpen) return;
    let current = true;
    void cardEditor.listTagDirectory().then((entries) => { if (current) setTags(entries); }).catch(() => undefined);
    return () => { current = false; };
  }, [cardEditor, managerOpen, searchOpen]);
  const exists = (tag: string) => tags.some((entry) => `${entry.tag}::`.toLowerCase().startsWith(`${tag}::`.toLowerCase()));
  return {
    tags,
    changeLabel(from: readonly string[], to: string | null, cards: string) {
      if (to !== null && (from.length > 1 || (exists(to) && to.toLowerCase() !== from[0].toLowerCase()))) return `Tags bei ${cards} zusammengeführt`;
      return `${from.length === 1 ? "Tag" : `${from.length} Tags`} bei ${cards} ${to === null ? "gelöscht" : "umbenannt"}`;
    },
    /** Shows the change and returns its undo. */
    rename(from: readonly string[], to: string | null) {
      setTags((entries) => renameDirectoryTags(entries, from, to));
      return () => setTags(tags);
    },
  };
}
