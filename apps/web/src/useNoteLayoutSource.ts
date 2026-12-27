import React from "react";
import type { WorkspaceRepository } from "#data/workspaceRepository.ts";
import type { WorkspaceStore } from "#data/workspaceStore.ts";
import type { AccountMediaStore } from "./mediaStore.ts";
import type { NoteLayoutSource } from "./ui/noteLayoutContext.ts";

/** Stable across state changes, so cards do not render again; deck names come from the latest state. */
export function useNoteLayoutSource(repository: WorkspaceRepository | null, mediaStore: AccountMediaStore | null, store: WorkspaceStore) {
  return React.useMemo<NoteLayoutSource>(() => ({
    loadNoteTypeSource: async (id) => repository?.loadNoteTypeSource(id) ?? null,
    loadMediaText: async (sha1) => {
      const media = await mediaStore?.resolveMedia({ [sha1]: sha1 });
      try {
        return media?.urls[sha1] ? await (await fetch(media.urls[sha1])).text() : null;
      } finally {
        media?.revoke();
      }
    },
    deckName: (deckId) => store.get().state?.decks.find((deck) => deck.id === deckId)?.hierarchyPath.join("::") ?? "",
  }), [repository, mediaStore, store]);
}
