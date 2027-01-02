import React from "react";
import { createRoot, type Root } from "react-dom/client";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import { createNote } from "#core/coreModel.ts";
import type { Note } from "#core/coreTypes.ts";
import type { AccountMediaStore } from "#web/mediaStore.ts";
import { useNoteMediaUrls } from "#web/ui/cardMedia.tsx";
import { NoteCardContent } from "#web/ui/NoteCardContent.tsx";
import { NoteLayoutContext } from "#web/ui/noteLayoutContext.ts";

let root: Root | undefined;

/** Shows a card of an imported note type in the app's own card host, with files of the note type by name. With `lateFiles` a sync brings them only when the next card is asked for. */
export function mountCard({ front, back, css = "", files = {}, olderImport = false, lateFiles = false, question = "Welches Organ pumpt Blut?", translator = "generic" }: { front: string; back: string; css?: string; files?: Record<string, string>; olderImport?: boolean; lateFiles?: boolean; question?: string; translator?: "generic" | "anki-basic" }) {
  const field = (id: string, name: string, html: string, role: "prompt" | "answer") => ({ id, name, html, role });
  const media = Object.fromEntries(Object.keys(files).map((name) => [name, name]));
  const { note, cards } = createNote({
    deckId: "deck", noteTypeSourceId: "vorlage", translator: { id: translator, version: 1 }, layoutMedia: olderImport ? media : {},
    content: {
      schemaVersion: 1, fields: [field("f0", "Frage", question, "prompt"), field("f1", "Antwort", "Das Herz", "answer")], speech: [], tags: [],
      interaction: { kind: "reveal", prompts: [{ key: "anki-0", name: "Karte 1", instruction: "", questionFieldIds: ["f0"], answerFieldIds: ["f1"], requires: null, typeInFieldId: null }] },
    },
  });
  const source: NoteTypeSource = {
    id: "vorlage", ankiNotetypeId: "1", name: "Vorlage", translator: { id: translator, version: 1 }, kind: 0, originalStockKind: 0, css,
    fields: ["Frage", "Antwort"].map((name, ordinal) => ({ name, ordinal })), templates: [{ name: "Karte 1", ordinal: 0, front, back, targetDeckId: null }], config: {}, ...(olderImport ? {} : { media }),
  };
  const { media: _late, ...earlier } = source;
  let stored = lateFiles ? earlier : source;
  const layout = { loadNoteTypeSource: async () => stored, loadMediaText: async (name: string) => files[name] ?? null, deckName: () => "Stapel" };
  const store = { resolveMedia: async (wanted: Record<string, string>) => ({ urls: Object.fromEntries(Object.entries(wanted).map(([name, sha1]) => [name, files[sha1]])), missing: [], revoke: () => undefined }) } as unknown as AccountMediaStore;
  const nextNote = { ...note, id: "nächste" };
  let reps = 0;
  function Card({ note, revealed, onReveal }: { note: Note; revealed: boolean; onReveal: () => void }) {
    const { urls } = useNoteMediaUrls(note, store);
    return <NoteCardContent note={note} card={{ ...cards[0], id: `karte-${note.id}`, noteId: note.id, study: { ...cards[0].study, reps } }} mediaUrls={urls} revealed={revealed} onReveal={onReveal} />;
  }
  function Host() {
    const [revealed, setRevealed] = React.useState(false);
    const [ticks, setTicks] = React.useState(0);
    const [shown, setShown] = React.useState(note);
    return <NoteLayoutContext.Provider value={layout}>
      <Card note={shown} revealed={revealed} onReveal={() => setRevealed(true)} />
      <button type="button" onClick={() => setRevealed(true)}>Aufdecken</button>
      <button type="button" onClick={() => { stored = source; setShown(nextNote); }}>Nächste Karte</button>
      <button type="button" onClick={() => { reps += 1; setRevealed(false); setTicks(ticks + 1); }}>Noch einmal</button>
      <button type="button" onClick={() => setTicks(ticks + 1)}>{`Bedienbar ${ticks}`}</button>
    </NoteLayoutContext.Provider>;
  }
  root?.unmount();
  document.body.replaceChildren(document.createElement("main"));
  root = createRoot(document.body.firstElementChild!);
  root.render(<Host />);
}
