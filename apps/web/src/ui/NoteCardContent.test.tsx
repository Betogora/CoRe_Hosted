import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createBasicNote, createNote } from "#core/coreModel.ts";
import type { NoteContent, NoteField } from "#core/coreTypes.ts";
import type { NotePresentationResult } from "#core/notePresentation.ts";
import { NoteCardContent, preparedAnswerFrame, preparesAnswerAhead, revealLabel } from "./NoteCardContent.tsx";
import { NoteLayoutContext } from "./noteLayoutContext.ts";

const field = (id: string, role: NoteField["role"], html: string): NoteField => ({ id, name: id, role, html });
const graph = (fields: NoteField[], interaction: NoteContent["interaction"]) => createNote({ deckId: "deck", content: { schemaVersion: 1, fields, interaction, speech: [], tags: [] } });
const answer = (layout: NotePresentationResult["layout"], interactions: NotePresentationResult["interactions"] = []): NotePresentationResult => ({ srcdoc: "", accessibleText: "", mediaReferences: [], interactions, diagnostics: [], layout });
const reveal = (typeInFieldId: string | null): NoteContent["interaction"] => ({ kind: "reveal", prompts: [{ key: "forward", name: "Vorwärts", instruction: "", questionFieldIds: ["Frage"], answerFieldIds: ["Antwort"], requires: null, typeInFieldId }] });

test("the answer side is prepared ahead only where it does not follow input made before revealing", () => {
  const basic = createBasicNote("deck", "Hauptstadt von Portugal?", "Lissabon");
  const cloze = graph([field("Text", "prompt", "{{c1::Insulin}} senkt den Blutzucker.")], { kind: "cloze" });
  const occlusion = graph([field("Frage", "prompt", "Welcher Bereich?")], { kind: "image-occlusion", image: "herz.png", mode: "hide-one-guess-one", masks: [
    { id: "a", ordinal: 1, shape: { kind: "rect", left: 0.1, top: 0.1, width: 0.2, height: 0.2, angle: 0 }, alwaysOccluded: false },
  ] });
  const typed = graph([field("Frage", "prompt", "Welches Organ pumpt Blut?"), field("Antwort", "answer", "Herz")], reveal("Antwort"));
  const prepared = (item: { note: Parameters<typeof preparesAnswerAhead>[0]; cards: Array<Parameters<typeof preparesAnswerAhead>[1]> }, surface: "review" | "preview" | "management" = "review", side = answer("core"), question = answer("core")) => preparesAnswerAhead(item.note, item.cards[0], surface, { question, answer: side });

  assert.equal(prepared(basic), true);
  assert.equal(prepared(cloze), true);
  assert.equal(prepared(cloze, "review", answer("core"), answer("core", ["typed-answer"])), false);
  assert.equal(prepared(cloze, "review", answer("original"), answer("original", ["hint", "typed-answer"])), false);
  assert.equal(prepared(occlusion), true);
  assert.equal(prepared(typed), false);
  for (const mode of ["single", "multiple", "kprim"] as const) {
    const choice = graph([field("Frage", "prompt", "Welche Aussagen treffen zu?"), field("Antwort", "answer", "A")], { kind: "choice", mode, options: ["A", "B", "C", "D"].map((html, index) => ({ id: `o${index}`, html, correct: index === 0 })) });
    assert.equal(prepared(choice), false, mode);
  }
  assert.equal(prepared(basic, "review", answer("core", ["audio", "video"])), true);
  assert.equal(prepared(basic, "review", answer("original")), true);
  assert.equal(prepared(basic, "review", answer("original", ["audio"])), false);
  assert.equal(prepared(basic, "review", answer("original", ["video"])), false);
  assert.equal(prepared(basic, "review", { ...answer("core"), srcdoc: "<!doctype html><html><head></head><body></body></html>" }), false);
  assert.equal(prepared(basic, "preview"), false);
  assert.equal(prepared(basic, "management"), false);
});

test("a prepared answer frame stays hidden until revealed and never replaces a single frame before it has loaded", () => {
  assert.equal(preparedAnswerFrame("none", false, false), null);
  assert.equal(preparedAnswerFrame("none", true, true), null);
  assert.equal(preparedAnswerFrame("loading", false, false), "hidden");
  assert.equal(preparedAnswerFrame("ready", false, true), "hidden");
  assert.equal(preparedAnswerFrame("ready", true, false), "shown");
  assert.equal(preparedAnswerFrame("ready", true, true), "shown");
  assert.equal(preparedAnswerFrame("loading", true, false), "shown");
  assert.equal(preparedAnswerFrame("loading", true, true), null);
});

test("the host's reveal action checks choices with several answers and shows everything else", () => {
  const choice = (mode: "single" | "multiple" | "kprim") => graph([field("Frage", "prompt", "Welche Aussagen treffen zu?"), field("Antwort", "answer", "A")], { kind: "choice", mode, options: ["A", "B", "C", "D"].map((html, index) => ({ id: `o${index}`, html, correct: index === 0 })) }).note;
  assert.equal(revealLabel(choice("multiple")), "Antwort prüfen");
  assert.equal(revealLabel(choice("kprim")), "Antwort prüfen");
  assert.equal(revealLabel(choice("single")), "Antwort anzeigen");
  assert.equal(revealLabel(createBasicNote("deck", "Hauptstadt von Portugal?", "Lissabon").note), "Antwort anzeigen");
  assert.equal(revealLabel(undefined), "Antwort anzeigen");
});

test("the host names its card for the Feedback mode while the card is still being prepared", () => {
  const { note, cards: [card] } = createBasicNote("deck", "Hauptstadt von Portugal?", "Lissabon");
  const markup = renderToStaticMarkup(<NoteCardContent note={{ ...note, contentRevision: 4 }} card={{ ...card, id: "card-variant", studyRevision: 9 }} revealed={false} onReveal={() => undefined} />);
  assert.match(markup, new RegExp(`^<div class="relative grid min-w-0 gap-4" data-note-card="${card.promptKey}" data-note-id="${note.id}" data-card-id="card-variant" data-content-revision="4" data-study-revision="9">`));
  assert.match(markup, /Karte wird geladen …/);
});

test("a card mounted ahead stays nameless and absent for assistive technology until it is shown", () => {
  const { note, cards: [card] } = createBasicNote("deck", "Hauptstadt von Portugal?", "Lissabon");
  const markup = renderToStaticMarkup(<NoteCardContent note={note} card={card} revealed={false} onReveal={() => undefined} concealed />);
  assert.equal(markup, '<div class="invisible relative grid min-w-0 gap-4" inert="" aria-hidden="true"></div>');
});

test("a cloze to type that a host shows revealed from the start is solved without a comparison", async (context) => {
  const globals = { document: { documentElement: { dataset: {} } }, getComputedStyle: () => ({ getPropertyValue: () => "#123456" }) };
  for (const [name, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    context.after(() => { if (before) Object.defineProperty(globalThis, name, before); else Reflect.deleteProperty(globalThis, name); });
  }
  const side = "{{cloze:Text}}{{type:cloze:Text}}";
  const source = { id: "typed", ankiNotetypeId: "typed", name: "Lückentext", translator: { id: "generic", version: 11 }, kind: 1 as const, originalStockKind: 0, css: "", fields: [{ name: "Text", ordinal: 0 }], templates: [{ name: "Lückentext", ordinal: 0, targetDeckId: null, front: side, back: side }], config: {} };
  const layout = { loadNoteTypeSource: async () => source, loadMediaText: async () => null, deckName: () => "" };
  const { note: created, cards: [card] } = graph([{ ...field("f0", "prompt", "Die Hauptstadt von Portugal ist {{c1::Lissabon}}."), name: "Text" }], { kind: "cloze" });
  const note = { ...created, translator: source.translator, noteTypeSourceId: source.id };
  const render = (revealed: boolean) => renderToStaticMarkup(<NoteLayoutContext.Provider value={layout}><NoteCardContent note={note} card={card} surface="preview" revealed={revealed} onReveal={() => undefined} /></NoteLayoutContext.Provider>);
  // The first render starts loading the sides; a later one finds them in the cache.
  for (let tries = 0; tries < 200 && render(true).includes("Karte wird geladen"); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));

  assert.match(render(false), /Antwort eingeben/);
  const revealed = render(true);
  assert.match(revealed, /title="Aufgedeckte Karte"/);
  assert.doesNotMatch(revealed, /Antwort eingeben|title="Frage"|Keine Eingabe/);
});
