import React from "react";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";

/** Without a provider every card shows the CoRe design. */
export interface NoteLayoutSource {
  loadNoteTypeSource(id: string): Promise<NoteTypeSource | null>;
  /** Text of a stored file by its SHA-1: scripts and stylesheets of a note type. */
  loadMediaText(sha1: string): Promise<string | null>;
  /** Full `::` path of a deck for the template fields `{{Deck}}` and `{{Subdeck}}`. */
  deckName(deckId: string): string;
}

export const NoteLayoutContext = React.createContext<NoteLayoutSource>({ loadNoteTypeSource: async () => null, loadMediaText: async () => null, deckName: () => "" });
