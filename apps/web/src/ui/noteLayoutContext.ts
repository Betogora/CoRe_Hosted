import React from "react";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";

/** Without a provider every card shows the CoRe design. */
export interface NoteLayoutSource {
  loadNoteTypeSource(id: string): Promise<NoteTypeSource | null>;
  /** Full `::` path of a deck for the template fields `{{Deck}}` and `{{Subdeck}}`. */
  deckName(deckId: string): string;
}

export const NoteLayoutContext = React.createContext<NoteLayoutSource>({ loadNoteTypeSource: async () => null, deckName: () => "" });
