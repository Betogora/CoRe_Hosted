import { createRoot } from "react-dom/client";
import { createBasicNote, createCoreDeck, createNote } from "#core/coreModel.ts";
import { HitPractice } from "#web/screens/cardList/HitPractice.tsx";
import { StudyMode } from "#web/screens/StudyMode.tsx";
import { CardPreviewDialog } from "#web/ui/CardPreviewDialog.tsx";
import { ToastProvider } from "#web/ui/feedbackUi.tsx";
import { CoreTooltipProvider } from "#web/ui/tooltipUi.tsx";

export function mountSoundPractice(src: string) {
  const { note, cards: [card] } = createBasicNote("deck", `Frage<audio controls src="${src}"></audio>`, "Antwort");
  document.body.replaceChildren(document.createElement("main"));
  const root = createRoot(document.body.firstElementChild!);
  root.render(<CoreTooltipProvider><HitPractice bodies={[{ note, card }]} mediaStore={null} onClose={() => root.unmount()} /></CoreTooltipProvider>);
}

/** Shows a card with a sound in the review itself. */
export function mountSoundReview(src: string) {
  const { note, cards } = createBasicNote("deck", `Frage<audio controls src="${src}"></audio>`, "Antwort");
  const deck = createCoreDeck({ id: "deck", name: "Stapel", source: "manual", cards });
  const none = () => undefined;
  document.body.replaceChildren(document.createElement("main"));
  createRoot(document.body.firstElementChild!).render(<CoreTooltipProvider><ToastProvider>
    <StudyMode deck={deck} decks={[deck]} notes={[note]} deckId={deck.id} mediaStore={null} getNow={() => new Date().toISOString()} simulationOffsetMinutes={0} pomodoroTimer={null} flagNames={[]}
      onStartPomodoro={none} onPomodoroPauseChange={none} onExit={none} onReturnToLearn={none} onEditCard={none} onEditDeck={none} onSetCardStudyState={() => null} onSetDeckReviewOrder={() => null}
      onReview={none} onUndoReview={() => null} onAskCardHelp={async () => ""} />
  </ToastProvider></CoreTooltipProvider>);
}

/** Shows two Kprim cards in the app's own preview dialog. */
export function mountKprimPreview(options = ["Natrium ist ein Kation.", "Chlorid ist ein Kation."]) {
  const { note, cards: [card] } = createNote({
    deckId: "deck",
    content: {
      schemaVersion: 1, fields: [{ id: "f0", name: "Frage", html: "Welche Aussagen stimmen?", role: "prompt" }], speech: [], tags: [],
      interaction: { kind: "choice", mode: "kprim", options: options.map((html, index) => ({ id: `o${index}`, html, correct: index === 0 })) },
    },
  });
  document.body.replaceChildren(document.createElement("main"));
  createRoot(document.body.firstElementChild!).render(<CoreTooltipProvider><CardPreviewDialog open note={note} cards={[card, { ...card, id: `${card.id}-2` }]} onOpenChange={() => undefined} /></CoreTooltipProvider>);
}
