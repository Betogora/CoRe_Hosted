import { coveringTag } from "./coreModel.ts";
import type { Note } from "./coreTypes.ts";

export interface TagDirectoryEntry {
  tag: string;
  noteCount: number;
  /** Contents that carry the tag from their last import; the rest added it themselves. */
  importedCount: number;
}

const key = (tag: string) => tag.toLowerCase();

export function createTagDirectoryBuilder() {
  const entries = new Map<string, TagDirectoryEntry>();
  return {
    add(note: Pick<Note, "content" | "importedTags" | "deletedAt">) {
      if (note.deletedAt) return;
      const imported = new Set((note.importedTags ?? []).map(key));
      for (const tag of note.content.tags) {
        const entry = entries.get(key(tag)) ?? { tag, noteCount: 0, importedCount: 0 };
        entry.noteCount += 1;
        if (imported.has(key(tag))) entry.importedCount += 1;
        entries.set(key(tag), entry);
      }
    },
    entries: (): TagDirectoryEntry[] => [...entries.values()].sort((left, right) => left.tag.localeCompare(right.tag, "de")),
  };
}

/**
 * Optimistic directory until the reloaded one arrives: the tags and their subtags take the new name or go (`to` null);
 * merged counts add up and are only an upper bound.
 */
export function renameDirectoryTags(directory: readonly TagDirectoryEntry[], from: readonly string[], to: string | null): TagDirectoryEntry[] {
  const entries = new Map<string, TagDirectoryEntry>();
  const add = (entry: TagDirectoryEntry) => {
    const known = entries.get(key(entry.tag));
    entries.set(key(entry.tag), known ? { tag: known.tag, noteCount: known.noteCount + entry.noteCount, importedCount: known.importedCount + entry.importedCount } : entry);
  };
  const moved: TagDirectoryEntry[] = [];
  for (const entry of directory) {
    const covering = coveringTag(entry.tag, from);
    if (covering === null) add(entry);
    else if (to !== null) moved.push({ ...entry, tag: `${to}${entry.tag.slice(covering.length)}` });
  }
  moved.forEach(add);
  return [...entries.values()].sort((left, right) => left.tag.localeCompare(right.tag, "de"));
}

export interface TagTreeEntry extends TagDirectoryEntry {
  /** Last part of the tag. */
  label: string;
  depth: number;
  /** Tags below it, on every level. */
  subtagCount: number;
}

/** The directory as a tree in display order. A parent that no content carries itself is listed with a count of 0. */
export function tagTree(directory: readonly TagDirectoryEntry[]): TagTreeEntry[] {
  interface Branch { entry: TagTreeEntry; children: Map<string, Branch> }
  const roots = new Map<string, Branch>();
  for (const { tag, noteCount, importedCount } of directory) {
    const parts = tag.split("::");
    let level = roots;
    parts.forEach((label, depth) => {
      let branch = level.get(key(label));
      if (!branch) level.set(key(label), branch = { entry: { tag: parts.slice(0, depth + 1).join("::"), label, depth, noteCount: 0, importedCount: 0, subtagCount: 0 }, children: new Map() });
      if (depth === parts.length - 1) Object.assign(branch.entry, { tag, label, noteCount, importedCount });
      level = branch.children;
    });
  }
  const order = new Intl.Collator("de", { numeric: true });
  const rows: TagTreeEntry[] = [];
  const append = (level: Map<string, Branch>) => {
    for (const { entry, children } of [...level.values()].sort((left, right) => order.compare(left.entry.label, right.entry.label))) {
      const index = rows.push(entry);
      append(children);
      entry.subtagCount = rows.length - index;
    }
  };
  append(roots);
  return rows;
}

export function canonicalTagSpelling(directory: readonly TagDirectoryEntry[], tag: string): string {
  return directory.find((entry) => key(entry.tag) === key(tag))?.tag ?? tag;
}

export function suggestTags(directory: readonly TagDirectoryEntry[], input: string, chosen: readonly string[] = [], limit = 8): TagDirectoryEntry[] {
  const query = key(input.trim());
  if (!query) return [];
  const taken = new Set(chosen.map(key));
  const rank = (entry: TagDirectoryEntry) => {
    const candidate = key(entry.tag);
    if (candidate.startsWith(query)) return 0;
    if (candidate.split("::").some((part) => part.startsWith(query))) return 1;
    return candidate.includes(query) ? 2 : -1;
  };
  return directory
    .map((entry) => ({ entry, rank: rank(entry) }))
    .filter(({ entry, rank }) => rank >= 0 && !taken.has(key(entry.tag)))
    .sort((left, right) => left.rank - right.rank || right.entry.noteCount - left.entry.noteCount || left.entry.tag.localeCompare(right.entry.tag, "de"))
    .slice(0, limit)
    .map(({ entry }) => entry);
}
