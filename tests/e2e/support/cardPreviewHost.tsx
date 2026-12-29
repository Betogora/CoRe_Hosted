import { createRoot } from "react-dom/client";
import { createBasicNote, createCoreDeck, createNote } from "#core/coreModel.ts";
import { HitPractice } from "#web/screens/cardList/HitPractice.tsx";
import { StudyMode } from "#web/screens/StudyMode.tsx";
import { CardPreviewDialog } from "#web/ui/CardPreviewDialog.tsx";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import type { AccountMediaStore } from "#web/mediaStore.ts";
import { ToastProvider } from "#web/ui/feedbackUi.tsx";
import { NoteLayoutContext } from "#web/ui/noteLayoutContext.ts";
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
      onStartPomodoro={none} onPomodoroPauseChange={none} onExit={none} onReturnToLearn={none} onEditCard={none} onEditDeck={none} onSetCardStudyState={() => null} onSetDeckReviewOrder={() => null} onSetDeckAutoplaySounds={() => null}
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

/** Shows up to three masked pictures in the review itself: two with masks of other cards beside a permanent one, the last with the permanent one alone. */
export function mountOcclusionReview(theme: "light" | "dark" = "light", count = 3) {
  document.documentElement.dataset.coreTheme = theme;
  const parts = [["Vorhof", 30, 30], ["Kammer", 170, 30], ["Klappe", 30, 150], ["Gesperrt", 170, 150]] as const;
  const picture = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="240"><rect width="300" height="240" fill="#f3e9dc"/>${parts.map(([name, x, y]) => `<rect x="${x}" y="${y}" width="100" height="60" fill="#d98c7a"/><text x="${x + 50}" y="${y + 36}" text-anchor="middle" font-family="Arial" font-size="18">${name}</text>`).join("")}</svg>`)}`;
  const [asked, other, imported, permanent] = parts.map(([, x, y]) => ({ kind: "rect" as const, left: x / 300, top: y / 240, width: 100 / 300, height: 60 / 240, angle: 0 }));
  const masks = [
    { id: "a", ordinal: 1, shape: asked, alwaysOccluded: false },
    { id: "b", ordinal: 2, shape: other, alwaysOccluded: false },
    { id: "c", ordinal: 3, shape: { kind: "polygon" as const, points: [[.1, .625], [.4334, .625], [.4334, .875], [.1, .875]] as Array<[number, number]> }, alwaysOccluded: true },
    { id: "d", ordinal: 0, shape: permanent, alwaysOccluded: true },
    { id: "e", ordinal: 0, shape: { kind: "text" as const, left: .1, top: .02, text: "Herz", scale: 1, fontSize: .07, angle: 0 }, alwaysOccluded: true },
  ];
  const graphs = ["Erstes Bild", "Zweites Bild", "Drittes Bild"].slice(0, count).map((title, index) => createNote({
    id: `bild-${index}`, deckId: "deck", createdAt: `2026-10-0${index + 1}T12:00:00.000Z`, media: { "herz.svg": "herz" },
    content: {
      schemaVersion: 1, fields: [{ id: "f0", name: "Überschrift", html: title, role: "prompt" }], speech: [], tags: [],
      interaction: { kind: "image-occlusion", image: "herz.svg", mode: "hide-all-guess-one", masks: index < 2 ? masks : masks.filter(({ ordinal }) => ordinal < 2) },
    },
  }));
  const deck = createCoreDeck({ id: "deck", name: "Stapel", source: "manual", cards: graphs.map(({ cards }) => cards[0]) });
  const mediaStore = { resolveMedia: async (wanted: Record<string, string>) => ({ urls: Object.fromEntries(Object.keys(wanted).map((name) => [name, picture])), missing: [], revoke: () => undefined }) } as unknown as AccountMediaStore;
  const none = () => undefined;
  document.body.replaceChildren(document.createElement("main"));
  createRoot(document.body.firstElementChild!).render(<CoreTooltipProvider><ToastProvider>
    <StudyMode deck={deck} decks={[deck]} notes={graphs.map(({ note }) => note)} deckId={deck.id} mediaStore={mediaStore} getNow={() => new Date().toISOString()} simulationOffsetMinutes={0} pomodoroTimer={null} flagNames={[]}
      onStartPomodoro={none} onPomodoroPauseChange={none} onExit={none} onReturnToLearn={none} onEditCard={none} onEditDeck={none} onSetCardStudyState={() => null} onSetDeckReviewOrder={() => null} onSetDeckAutoplaySounds={() => null}
      onReview={none} onUndoReview={() => null} onAskCardHelp={async () => ""} />
  </ToastProvider></CoreTooltipProvider>);
}

/** A short tone as a file of its own. */
function tone(frequency: number, seconds: number) {
  const samples = Array.from({ length: Math.round(8000 * seconds) }, (_, index) => 128 + Math.round(20 * Math.sin(index * frequency * 2 * Math.PI / 8000)));
  const number = (value: number, bytes: number) => Array.from({ length: bytes }, (_, index) => (value >> (8 * index)) & 255);
  const text = (value: string) => [...value].map((letter) => letter.charCodeAt(0));
  return `data:audio/wav;base64,${btoa(String.fromCharCode(...text("RIFF"), ...number(36 + samples.length, 4), ...text("WAVEfmt "), ...number(16, 4), ...number(1, 2), ...number(1, 2), ...number(8000, 4), ...number(8000, 4), ...number(1, 2), ...number(8, 2), ...text("data"), ...number(samples.length, 4), ...samples))}`;
}

/** Two imported clozes in the review itself: the first is only revealed, the template of the second takes the deletion by keyboard. */
export function mountTypedClozeReview() {
  const source = (id: string, side: string): NoteTypeSource => ({
    id, ankiNotetypeId: id, name: "Lückentext", translator: { id: "generic", version: 11 }, kind: 1, originalStockKind: 0, css: "", fields: [{ name: "Text", ordinal: 0 }],
    templates: [{ name: "Lückentext", ordinal: 0, targetDeckId: null, front: side, back: side }], config: {},
  });
  const sources = [source("aufdecken", "{{cloze:Text}}"), source("eintippen", "{{cloze:Text}}<br>{{type:cloze:Text}}")];
  const graphs = ["Die Hauptstadt von Spanien ist {{c1::Madrid}}.", "Die Hauptstadt von Portugal ist {{c1::Lissabon}}."].map((html, index) => {
    const graph = createNote({
      id: `luecke-${index}`, deckId: "deck", createdAt: `2026-10-0${index + 1}T12:00:00.000Z`,
      content: { schemaVersion: 1, fields: [{ id: "f0", name: "Text", html, role: "prompt" }], speech: [], tags: [], interaction: { kind: "cloze" } },
    });
    return { ...graph, note: { ...graph.note, translator: sources[index].translator, noteTypeSourceId: sources[index].id } };
  });
  const deck = createCoreDeck({ id: "deck", name: "Stapel", source: "manual", cards: graphs.map(({ cards }) => cards[0]) });
  const layout = { loadNoteTypeSource: async (id: string) => sources.find((item) => item.id === id) ?? null, loadMediaText: async () => null, deckName: () => "Stapel" };
  const none = () => undefined;
  document.body.replaceChildren(document.createElement("main"));
  createRoot(document.body.firstElementChild!).render(<CoreTooltipProvider><ToastProvider><NoteLayoutContext.Provider value={layout}>
    <StudyMode deck={deck} decks={[deck]} notes={graphs.map(({ note }) => note)} deckId={deck.id} mediaStore={null} getNow={() => new Date().toISOString()} simulationOffsetMinutes={0} pomodoroTimer={null} flagNames={[]}
      onStartPomodoro={none} onPomodoroPauseChange={none} onExit={none} onReturnToLearn={none} onEditCard={none} onEditDeck={none} onSetCardStudyState={() => null} onSetDeckReviewOrder={() => null} onSetDeckAutoplaySounds={() => null}
      onReview={none} onUndoReview={() => null} onAskCardHelp={async () => ""} />
  </NoteLayoutContext.Provider></ToastProvider></CoreTooltipProvider>);
}

/** Three cards with sounds in the review itself; `window.soundLog` names every sound that starts. */
export function mountSoundSession(autoplaySounds: boolean) {
  const urls = Object.fromEntries([["a", 5], ["b", 5], ["c", 5], ["tipp", 5], ["d", 2], ["e", .4]].map(([name, seconds], index) => [`${name}.wav`, tone(220 + index * 40, Number(seconds))]));
  const log: string[] = Object.assign(window, { soundLog: [] as string[] }).soundLog;
  document.addEventListener("play", ({ target }) => {
    const src = (target as HTMLElement).querySelector("source")!.src;
    log.push(Object.keys(urls).find((name) => urls[name] === src)!.replace(".wav", ""));
  }, true);
  const field = (id: string, html: string, role: "prompt" | "answer") => ({ id, name: id, html, role });
  const reveal = { kind: "reveal" as const, prompts: [{ key: "forward", name: "Karte 1", questionFieldIds: ["vorn"], answerFieldIds: ["hinten"] }] };
  const contents = [
    { fields: [field("vorn", "Erste Karte [sound:a.wav]", "prompt"), field("hinten", "Antwort [sound:a.wav] [sound:b.wav]", "answer")], interaction: reveal },
    { fields: [field("vorn", "Zweite {{c1::Karte}} [sound:c.wav]", "prompt")], interaction: { kind: "cloze" as const } },
    { fields: [field("vorn", "Dritte Karte<details><summary>Tipp</summary>[sound:tipp.wav]</details>", "prompt"), field("hinten", "Antwort [sound:d.wav] [sound:e.wav]", "answer")], interaction: reveal },
  ];
  const graphs = contents.map((content, index) => createNote({
    id: `ton-${index}`, deckId: "deck", createdAt: `2026-10-0${index + 1}T12:00:00.000Z`, media: Object.fromEntries(Object.keys(urls).map((name) => [name, name])),
    content: { schemaVersion: 1, speech: [], tags: [], ...content },
  }));
  const deck = createCoreDeck({ id: "deck", name: "Stapel", source: "manual", cards: graphs.map(({ cards }) => cards[0]), deckSettings: { autoplaySounds } });
  const mediaStore = { resolveMedia: async () => ({ urls, missing: [], revoke: () => undefined }) } as unknown as AccountMediaStore;
  const none = () => undefined;
  document.body.replaceChildren(document.createElement("main"));
  createRoot(document.body.firstElementChild!).render(<CoreTooltipProvider><ToastProvider>
    <StudyMode deck={deck} decks={[deck]} notes={graphs.map(({ note }) => note)} deckId={deck.id} mediaStore={mediaStore} getNow={() => new Date().toISOString()} simulationOffsetMinutes={0} pomodoroTimer={null} flagNames={[]}
      onStartPomodoro={none} onPomodoroPauseChange={none} onExit={none} onReturnToLearn={none} onEditCard={none} onEditDeck={none} onSetCardStudyState={() => null} onSetDeckReviewOrder={() => null}
      onSetDeckAutoplaySounds={(_deckId, next) => ({ ...deck, deckSettings: { ...deck.deckSettings, autoplaySounds: next } })} onReview={none} onUndoReview={() => null} onAskCardHelp={async () => ""} />
  </ToastProvider></CoreTooltipProvider>);
}
