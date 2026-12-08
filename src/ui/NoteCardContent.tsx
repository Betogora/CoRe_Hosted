import React from "react";
import { ExternalLink, Volume2 } from "lucide-react";
import type { Card, Note } from "../coreTypes.ts";
import { resolvePresentationMedia } from "../presentationFrame.ts";
import { NOTE_THEME_COLORS, noteHasMath, notePlainText, renderCard, renderNoteChoiceOptions, renderNoteSpeech, type NotePresentationResult, type NotePresentationTheme } from "../notePresentation.ts";
import { ActionButton } from "./actionUi.tsx";
import { ChoiceOptionList } from "./ChoiceOptionList.tsx";
import { StatusMessage } from "./feedbackUi.tsx";
import { CardPresentationSurface } from "./CardPresentationSurface.tsx";
import { NoteLayoutContext, type NoteLayoutSource } from "./noteLayoutContext.ts";

export interface NoteCardContentProps {
  note: Note;
  card: Card;
  revealed: boolean;
  onReveal: () => void;
  surface?: "review" | "preview" | "management";
  mediaUrls?: Record<string, string>;
  /** Mounted ahead as the review's next card: only its question frame loads, absent for people and assistive technology until shown. */
  concealed?: boolean;
}

type Speech = Awaited<ReturnType<typeof renderNoteSpeech>>;

function readTheme(): NotePresentationTheme | null {
  if (typeof document === "undefined") return null;
  const style = getComputedStyle(document.documentElement);
  const colors = Object.fromEntries(NOTE_THEME_COLORS.map((name) => [name, style.getPropertyValue(`--core-${name}`).trim()]));
  return { mode: document.documentElement.dataset.coreTheme === "dark" ? "dark" : "light", colors: colors as NotePresentationTheme["colors"] };
}

const loadMathCss = (note: Note) => noteHasMath(note) ? import("../noteMathAssets.ts").then((assets) => assets.loadNoteMathCss()) : Promise.resolve("");

interface CardBundle {
  question: NotePresentationResult;
  /** The answer side without typed input; a typed answer renders its comparison separately. */
  answer: NotePresentationResult;
  options: Array<{ id: string; html: string }>;
  speech: Record<"question" | "answer", Speech>;
  mathCss: string;
}
type BundleEntry = { promise: Promise<CardBundle>; value?: CardBundle };

// Only the generic translator's contents can show their template's own layout; others never read a template.
const noteTypeSourceFor = (note: Note, layout: NoteLayoutSource) =>
  note.translator?.id === "generic" && note.noteTypeSourceId ? layout.loadNoteTypeSource(note.noteTypeSourceId).catch(() => null) : null;
// Rendered sides per content object: a prefetched card shows at once, and a variant (its own object) never mixes up.
const bundleCache = new WeakMap<Note, Map<string, BundleEntry>>();

function cardBundle(note: Note, card: Card, surface: NonNullable<NoteCardContentProps["surface"]>, theme: NotePresentationTheme, layout: NoteLayoutSource): BundleEntry {
  const deckName = layout.deckName(card.deckId);
  const key = JSON.stringify([card.id, card.promptKey, card.ankiFlag, deckName, surface, theme]);
  let entries = bundleCache.get(note);
  if (!entries) bundleCache.set(note, entries = new Map());
  const known = entries.get(key);
  if (known) return known;
  const promise = (async (): Promise<CardBundle> => {
    const [mathCss, noteTypeSource] = await Promise.all([loadMathCss(note), noteTypeSourceFor(note, layout)]);
    const side = (side: "question" | "answer") => renderCard({ note, card, side, surface, theme, mathCss, noteTypeSource, deckName });
    const [question, answer, options, questionSpeech, answerSpeech] = await Promise.all([
      side("question"), side("answer"), renderNoteChoiceOptions(note, theme), renderNoteSpeech(note, card, "question", theme), renderNoteSpeech(note, card, "answer", theme),
    ]);
    return { question, answer, options, speech: { question: questionSpeech, answer: answerSpeech }, mathCss };
  })();
  const entry: BundleEntry = { promise };
  promise.then((value) => { entry.value = value; }, () => entries.delete(key));
  entries.set(key, entry);
  return entry;
}

/** A card keeps its body, and so its loaded frame, while its key stays the same. */
export const noteCardKey = (note: Note, card: Card) => `${card.id}:${note.contentRevision}`;

/**
 * The next card to mount concealed. Never in the commit that changes cards, only once the shown card is drawn: the next
 * change then only reveals a frame that has already loaded.
 */
export function useNextNoteCard(next: { note: Note; card: Card } | null) {
  const key = next ? noteCardKey(next.note, next.card) : null;
  const [ready, setReady] = React.useState<string | null>(null);
  // A key that was ready before must not count again: the card it named may have been shown since and kept its state.
  React.useEffect(() => {
    setReady(null);
    return key ? afterDraw(() => setReady(key), false) : undefined;
  }, [key]);
  return next && key === ready ? next : null;
}

export function useNoteCardPrefetch(items: ReadonlyArray<{ note: Note; card: Card }>) {
  const layout = React.useContext(NoteLayoutContext);
  React.useEffect(() => {
    const theme = readTheme();
    if (!theme) return undefined;
    // Sanitizing and typesetting the next cards waits until the shown card is drawn, so it never delays that card.
    return afterDraw(() => {
      for (const { note, card } of items) void cardBundle(note, card, "review", theme, layout).promise.catch(() => undefined);
    }, true);
  }, [items, layout]);
}

/** An original layout's template may carry `autoplay`, which the CoRe design never renders: a hidden frame could play it. */
const mayPlayMedia = (result: NotePresentationResult) => result.layout === "original" && result.interactions.some((item) => item === "audio" || item === "video");

/** An answer side without answer fields or supplements renders an empty body: the review shows no frame for it. */
const isEmptyAnswer = (answer: NotePresentationResult) => answer.srcdoc.endsWith("<body></body></html>");

/**
 * Whether the review loads the answer side unseen while the question is read. Not where the answer side follows input
 * made before revealing: typed comparison, or the host's choice selection. Nor where a hidden frame could play sound or
 * video.
 */
export function preparesAnswerAhead(note: Note, card: Card, surface: NonNullable<NoteCardContentProps["surface"]>, answer: NotePresentationResult): boolean {
  const interaction = note.content.interaction;
  if (surface !== "review" || interaction.kind === "choice" || isEmptyAnswer(answer)) return false;
  if (mayPlayMedia(answer)) return false;
  if (interaction.kind !== "reveal") return true;
  const prompt = interaction.prompts.find((item) => item.key === card.promptKey);
  return Boolean(prompt && !prompt.typeInFieldId);
}

export type AnswerAhead = "none" | "loading" | "ready";

/**
 * The answer frame loaded ahead: hidden until revealed, then shown. A single frame that turns to its back (cloze,
 * image occlusion, original layout) takes the prepared one only once it has loaded, otherwise it turns as without one.
 */
export function preparedAnswerFrame(ahead: AnswerAhead, revealed: boolean, oneFrame: boolean): "hidden" | "shown" | null {
  if (ahead === "none") return null;
  if (!revealed) return "hidden";
  return ahead === "ready" || !oneFrame ? "shown" : null;
}

/**
 * Runs `run` in a task after the next frame is drawn, with `idle` only once the browser is idle as well. Work that
 * follows a shown card waits for no idle period: Chromium often grants none for seconds after a hidden frame is shown.
 */
function afterDraw(run: () => void, idle: boolean) {
  let task: number | undefined;
  const frame = requestAnimationFrame(() => {
    task = idle && typeof requestIdleCallback === "function" ? requestIdleCallback(run) : window.setTimeout(run, 0);
  });
  return () => {
    cancelAnimationFrame(frame);
    if (task !== undefined) (idle && typeof cancelIdleCallback === "function" ? cancelIdleCallback : window.clearTimeout)(task);
  };
}

export function revealLabel(note: Note | undefined) {
  const interaction = note?.content.interaction;
  return interaction?.kind === "choice" && interaction.mode !== "single" ? "Antwort prüfen" : "Antwort anzeigen";
}

export function NoteCardContent(props: NoteCardContentProps) {
  return <NoteCardContentBody key={noteCardKey(props.note, props.card)} {...props} />;
}

function NoteCardContentBody({ note, card, revealed, onReveal, surface = "review", mediaUrls = {}, concealed = false }: NoteCardContentProps) {
  const [theme, setTheme] = React.useState(readTheme);
  const layout = React.useContext(NoteLayoutContext);
  const bundle = theme ? cardBundle(note, card, surface, theme, layout) : null;
  const [presentation, setPresentation] = React.useState<CardBundle | null>(() => bundle?.value ?? null);
  const [typedResult, setTypedResult] = React.useState<{ result: NotePresentationResult; typed: string } | null>(null);
  const [error, setError] = React.useState("");
  const [typed, setTyped] = React.useState("");
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [selectedText, setSelectedText] = React.useState("");
  const [speechError, setSpeechError] = React.useState("");
  // At most one answer frame is prepared, per card: a new card starts a new body.
  const [answerAhead, setAnswerAhead] = React.useState<AnswerAhead>("none");
  const [questionLoaded, setQuestionLoaded] = React.useState(false);

  const interaction = note.content.interaction;
  const prompt = interaction.kind === "reveal" ? interaction.prompts.find((item) => item.key === card.promptKey) : null;
  const typedField = prompt?.typeInFieldId ? note.content.fields.find((field) => field.id === prompt.typeInFieldId) : null;
  const typeIn = Boolean(typedField && (typedField.role === "prompt" || typedField.role === "answer"));
  // The answer side is rendered again once the typed input is final, so the comparison replaces the type-in field.
  const typedAnswer = typeIn && revealed ? typed : undefined;

  React.useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-core-theme"] });
    return () => observer.disconnect();
  }, []);
  React.useEffect(() => {
    if (!bundle) return;
    let active = true;
    bundle.promise.then((value) => { if (active) { setPresentation(value); setError(""); } })
      .catch(() => { if (active) setError("Die Karte konnte nicht dargestellt werden."); });
    return () => { active = false; };
  }, [bundle]);
  React.useEffect(() => {
    if (!theme || typedAnswer === undefined) return;
    let active = true;
    void (async () => {
      const [mathCss, noteTypeSource] = await Promise.all([loadMathCss(note), noteTypeSourceFor(note, layout)]);
      const result = await renderCard({ note, card, side: "answer", surface, theme, mathCss, typedAnswer, noteTypeSource, deckName: layout.deckName(card.deckId) });
      if (active) setTypedResult({ result, typed: typedAnswer });
    })().catch(() => { if (active) setError("Die Karte konnte nicht dargestellt werden."); });
    return () => { active = false; };
  }, [card, layout, note, surface, theme, typedAnswer]);
  const preparesAnswer = Boolean(presentation && preparesAnswerAhead(note, card, surface, presentation.answer));
  // Never in the same step as the card change: only once the shown question has loaded and is drawn.
  React.useEffect(() => preparesAnswer && questionLoaded && !concealed && !revealed && answerAhead === "none"
    ? afterDraw(() => setAnswerAhead("loading"), false) : undefined, [answerAhead, concealed, preparesAnswer, questionLoaded, revealed]);

  // Read by the Feedback mode to name the card on screen; the ID is the variant's while a variant is shown.
  const host = concealed ? { className: "invisible relative grid min-w-0 gap-4", inert: true, "aria-hidden": true } : {
    className: "relative grid min-w-0 gap-4", "data-note-card": card.promptKey, "data-note-id": note.id, "data-card-id": card.id,
    "data-content-revision": note.contentRevision, "data-study-revision": card.studyRevision,
  };
  if (error) return <div {...host}>{concealed ? null : <StatusMessage tone="error" announce="assertive">{error}</StatusMessage>}</div>;
  if (!presentation) return <div {...host}>{concealed ? null : <StatusMessage tone="info" announce="polite">Kartendarstellung wird vorbereitet …</StatusMessage>}</div>;
  // Until the answer side matches the final input, the question stays visible instead of a loading state.
  const answerResult = !revealed ? null : typedAnswer === undefined ? presentation.answer : typedResult?.typed === typedAnswer ? typedResult.result : null;
  // An original layout turns to its back like in Anki; the back repeats the front through `{{FrontSide}}`.
  const original = presentation.question.layout === "original";
  const oneFrame = interaction.kind === "cloze" || interaction.kind === "image-occlusion" || surface !== "review" || original;
  const diagnostics = [...presentation.question.diagnostics, ...(answerResult?.diagnostics ?? [])].filter((item, index, all) => all.findIndex((candidate) => candidate.code === item.code && candidate.detail === item.detail) === index);
  const speech = presentation.speech[revealed ? "answer" : "question"];
  const frameProps = { surface: "review" as const, mediaUrls, onTextSelectionChange: setSelectedText };
  const prepared = preparedAnswerFrame(answerAhead, revealed, oneFrame);
  const questionFrame = !(concealed && mayPlayMedia(presentation.question));
  const speak = (item: Speech[number]) => {
    const utterance = new SpeechSynthesisUtterance(item.text);
    utterance.lang = item.language;
    utterance.onerror = (event) => { if (event.error !== "canceled" && event.error !== "interrupted") setSpeechError("Der Text konnte nicht vorgelesen werden."); };
    setSpeechError("");
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  return <div {...host}>
    {presentation.mathCss && interaction.kind === "choice" && !concealed ? <style>{presentation.mathCss}</style> : null}
    {(oneFrame && prepared === "shown") || !questionFrame ? null : <CardPresentationSurface {...frameProps} presentation={oneFrame && answerResult ? answerResult : presentation.question} title={concealed ? "Nächste Karte" : oneFrame && answerResult ? "Aufgedeckte Karte" : "Frage"} concealed={concealed} scrollTargetId={original && answerResult && surface === "review" ? "answer" : undefined} onLoad={() => setQuestionLoaded(true)} />}

    {typeIn && !revealed && !concealed ? <div className="grid gap-2">
      <label className="core-field-label" htmlFor={`typed-${card.id}`}>Antwort eingeben</label>
      <input id={`typed-${card.id}`} className="core-field" value={typed} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done"
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); onReveal(); } }} />
    </div> : null}

    {interaction.kind === "choice" && !concealed ? <ChoiceOptionList mode={interaction.mode} revealed={revealed} answers={selected}
      options={interaction.options.map((option) => ({
        id: option.id, correct: option.correct, label: notePlainText(option.html),
        html: resolvePresentationMedia(presentation.options.find((item) => item.id === option.id)?.html ?? "", mediaUrls).replace(/\s(?:src|poster)="(?!data:|blob:)[^"]*"/gi, ""),
      }))}
      onAnswersChange={(answers) => {
        setSelected(answers);
        if (interaction.mode === "single") onReveal();
      }} /> : null}

    {prepared || (answerResult && !oneFrame && !isEmptyAnswer(answerResult)) ? <CardPresentationSurface {...frameProps} presentation={answerResult ?? presentation.answer} title={oneFrame ? "Aufgedeckte Karte" : "Antwort"} concealed={prepared === "hidden"} scrollTargetId={original ? "answer" : undefined} onLoad={revealed ? undefined : () => setAnswerAhead("ready")} /> : null}
    {diagnostics.length && !concealed ? <StatusMessage tone="warning">{diagnostics.map((item, index) => <p key={index}>{item.message}</p>)}</StatusMessage> : null}

    {(speech.length || (surface === "review" && selectedText)) && !concealed ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {speech.map((item) => <ActionButton key={item.fieldId} variant="secondary" icon={Volume2} disabled={typeof window === "undefined" || !("speechSynthesis" in window)} onClick={() => speak(item)}>{item.label} vorlesen</ActionButton>)}
      {surface === "review" && selectedText ? <>
        <ActionButton variant="secondary" icon={ExternalLink} aria-describedby={`amboss-${card.id}`} onClick={() => window.open(`https://next.amboss.com/de/search?q=${encodeURIComponent(selectedText)}`, "_blank", "noopener,noreferrer")}>In AMBOSS nachschlagen</ActionButton>
        <span id={`amboss-${card.id}`} className="min-w-0 max-w-full truncate core-caption text-core-muted">„{selectedText}“</span>
      </> : null}
    </div> : null}
    {speechError ? <StatusMessage tone="error" announce="assertive">{speechError}</StatusMessage> : null}
  </div>;
}
