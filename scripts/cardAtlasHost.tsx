import React from "react";
import { createRoot } from "react-dom/client";
import { NoteCardContent, type NoteCardContentProps } from "#web/ui/NoteCardContent.tsx";
import { NoteLayoutContext } from "#web/ui/noteLayoutContext.ts";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import "../apps/web/src/styles.css";

type Sample = Pick<NoteCardContentProps, "note" | "card" | "mediaUrls"> & { source: NoteTypeSource | null };

declare global {
  interface Window {
    showSample: (sample: Sample, theme: string) => void;
    revealSample: () => void;
  }
}

const root = createRoot(document.querySelector("main")!);
window.showSample = ({ note, card, mediaUrls, source }, theme) => {
  document.documentElement.dataset.coreTheme = theme;
  const layout = { loadNoteTypeSource: async () => source, loadMediaText: async () => null, deckName: () => "Kartenatlas" };
  function Host() {
    const [revealed, set] = React.useState(false);
    window.revealSample = () => set(true);
    return <NoteLayoutContext.Provider value={layout}>
      <NoteCardContent note={note} card={card} mediaUrls={mediaUrls} revealed={revealed} onReveal={window.revealSample} />
    </NoteLayoutContext.Provider>;
  }
  root.render(<Host />);
};
