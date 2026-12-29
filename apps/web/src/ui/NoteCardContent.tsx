import React from "react";
import { Eye, EyeOff, Volume2 } from "lucide-react";
import type { Card, Note } from "#core/coreTypes.ts";
import { hasRestMasks } from "#core/occlusionMarkup.ts";
import { hasVeiledOption, resolvePresentationMedia, unveilOptionPictures } from "#core/presentationFrame.ts";
import { DRAWN_FORMULA_CSS, formulasUnavailable, NOTE_THEME_COLORS, noteHasMath, noteMayBlur, notePlainText, renderCard, renderNoteChoiceOptions, renderNoteSpeech, type NotePresentationResult, type NotePresentationTheme, type SpokenText } from "#core/notePresentation.ts";
import { ActionButton } from "./actionUi.tsx";
import { ChoiceOptionList } from "./ChoiceOptionList.tsx";
import { StatusMessage } from "./feedbackUi.tsx";
import { CardPresentationSurface } from "./CardPresentationSurface.tsx";
import { NoteLayoutContext, type NoteLayoutSource } from "./noteLayoutContext.ts";
import type { NoteTypeSource } from "#core/apkgNoteTranslation.ts";
import type { CardScriptEvent } from "#core/cardScriptProtocol.ts";
import { shownMedia } from "#core/coreModel.ts";
import { readsTemplate } from "#core/originalLayout.ts";
import { createCardScripts } from "../cardScripts.ts";

export interface NoteCardContentProps {
  note: Note;
  card: Card;
  revealed: boolean;
  onReveal: () => void;
  surface?: "review" | "preview" | "management";
  mediaUrls?: Record<string, string>;
  /** Mounted ahead as the review's next card: only its question frame loads, absent for people and assistive technology until shown. */
  concealed?: boolean;
  /** In a study session only: each side plays its sounds when it appears, the answer none that the question had. */
  autoplaySounds?: boolean;
}

/** The voice the author named, if the device has it: `Apple_Samantha` is its "Samantha". */
function preferredVoice(names: string[]) {
  const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const voices = window.speechSynthesis.getVoices();
  return names.map((name) => plain(name.replace(/^[a-z]+_/i, ""))).flatMap((name) => voices.find((voice) => name && ` ${plain(voice.name)} `.includes(` ${name} `)) ?? [])[0] ?? null;
}

/** The field that is read, or the words themselves where two of the same field stand side by side. */
function speechName(item: SpokenText, all: SpokenText[]) {
  if (all.filter(({ label }) => label === item.label).length === 1) return item.label || "Text";
  return `„${item.text.length > 24 ? `${item.text.slice(0, 24).trimEnd()} …` : item.text}“`;
}

function readTheme(): NotePresentationTheme | null {
  if (typeof document === "undefined") return null;
  const style = getComputedStyle(document.documentElement);
  const colors = Object.fromEntries(NOTE_THEME_COLORS.map((name) => [name, style.getPropertyValue(`--core-${name}`).trim()]));
  return { mode: document.documentElement.dataset.coreTheme === "dark" ? "dark" : "light", colors: colors as NotePresentationTheme["colors"] };
}

const loadMathCss = (note: Note, source: NoteTypeSource | null) => noteHasMath(note, source) ? import("../noteMathAssets.ts").then((assets) => assets.loadNoteMathCss()) : Promise.resolve("");

interface CardBundle {
  question: NotePresentationResult;
  /** The answer side without typed input; a typed answer renders its comparison separately. */
  answer: NotePresentationResult;
  options: Array<{ id: string; html: string }>;
  speech: Record<"question" | "answer", SpokenText[]>;
  mathCss: string;
  scripts: ReturnType<typeof createCardScripts>;
}
type BundleEntry = { layout: NoteLayoutSource; promise: Promise<CardBundle>; value?: CardBundle };
const NO_EVENTS: CardScriptEvent[] = [];

const noteTypeSourceFor = (note: Note, layout: NoteLayoutSource) =>
  (readsTemplate(note.translator?.id) || noteMayBlur(note)) && note.noteTypeSourceId ? layout.loadNoteTypeSource(note.noteTypeSourceId).catch(() => null) : null;
// Rendered sides per content object: a prefetched card shows at once, and a variant (its own object) never mixes up.
const bundleCache = new WeakMap<Note, Map<string, BundleEntry>>();

function cardBundle(note: Note, card: Card, surface: NonNullable<NoteCardContentProps["surface"]>, theme: NotePresentationTheme, layout: NoteLayoutSource): BundleEntry {
  const deckName = layout.deckName(card.deckId);
  const key = JSON.stringify([card.id, card.study.reps, card.promptKey, card.ankiFlag, deckName, surface, theme]);
  let entries = bundleCache.get(note);
  if (!entries) bundleCache.set(note, entries = new Map());
  const known = entries.get(key);
  if (known?.layout === layout) return known;
  const promise = (async (): Promise<CardBundle> => {
    const noteTypeSource = await noteTypeSourceFor(note, layout);
    const mathCss = await loadMathCss(note, noteTypeSource);
    const scripts = createCardScripts(shownMedia(note, noteTypeSource), card, layout.loadMediaText);
    const side = (side: "question" | "answer") => renderCard({ note, card, side, surface, theme, mathCss, noteTypeSource, deckName, scripts: scripts.after(NO_EVENTS) });
    const [question, answer, options, questionSpeech, answerSpeech] = await Promise.all([
      side("question"), side("answer"), renderNoteChoiceOptions(note, theme, noteTypeSource), renderNoteSpeech(note, card, "question", theme, noteTypeSource, deckName), renderNoteSpeech(note, card, "answer", theme, noteTypeSource, deckName),
    ]);
    return { question, answer, options, speech: { question: questionSpeech, answer: answerSpeech }, mathCss, scripts };
  })();
  const entry: BundleEntry = { layout, promise };
  const forget = () => { if (entries.get(key) === entry) entries.delete(key); };
  promise.then((value) => { entry.value = value; if (value.scripts.unavailable() || formulasUnavailable()) forget(); }, forget);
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

/** An imported cloze template that takes the deletion by keyboard; the renderer names it on the question. */
const typesCloze = (note: Note, question: NotePresentationResult) => note.content.interaction.kind === "cloze" && question.interactions.includes("typed-answer");

/**
 * Whether the review loads the answer side unseen while the question is read. Not where the answer side follows input
 * made before revealing: typed comparison, or the host's choice selection. Nor where a hidden frame could play sound or
 * video.
 */
export function preparesAnswerAhead(note: Note, card: Card, surface: NonNullable<NoteCardContentProps["surface"]>, { question, answer }: Pick<CardBundle, "question" | "answer">): boolean {
  const interaction = note.content.interaction;
  if (surface !== "review" || interaction.kind === "choice" || isEmptyAnswer(answer)) return false;
  if (mayPlayMedia(answer)) return false;
  if (interaction.kind !== "reveal") return !typesCloze(note, question);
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

function NoteCardContentBody({ note, card, revealed, onReveal, surface = "review", mediaUrls = {}, concealed = false, autoplaySounds }: NoteCardContentProps) {
  const [theme, setTheme] = React.useState(readTheme);
  const layout = React.useContext(NoteLayoutContext);
  const deckName = layout.deckName(card.deckId);
  // Kept per input: an entry that the cache forgets would otherwise start anew with every render.
  const bundle = React.useMemo(() => theme ? cardBundle(note, card, surface, theme, layout) : null, [card, deckName, layout, note, surface, theme]);
  const reps = card.study.reps;
  const [shown, setShown] = React.useState<{ reps: number; value: CardBundle } | null>(() => bundle?.value ? { reps, value: bundle.value } : null);
  // Scripts mix each showing anew: a page of the one before would show another order, and its targets would not match.
  const presentation = shown && (shown.reps === reps || !shown.value.question.scripted) ? shown.value : bundle?.value ?? null;
  const [typedResult, setTypedResult] = React.useState<{ result: NotePresentationResult; typed: string; reps: number } | null>(null);
  const [error, setError] = React.useState("");
  const [typed, setTyped] = React.useState("");
  const [selected, setSelected] = React.useState<Record<string, boolean>>({});
  const [speechError, setSpeechError] = React.useState("");
  // The clicks belong to one showing: the next one mixes the card anew.
  const [clicks, setClicks] = React.useState({ reps, events: NO_EVENTS });
  const events = clicks.reps === reps ? clicks.events : NO_EVENTS;
  const clicking = React.useRef(false);
  // As for the pictures of the frames, one showing only.
  const [unveiledOptions, setUnveiledOptions] = React.useState<number | null>(null);
  const [restShown, setRestShown] = React.useState(false);
  // At most one answer frame is prepared, per card: a new card starts a new body.
  const [answerAhead, setAnswerAhead] = React.useState<AnswerAhead>("none");
  const [questionLoaded, setQuestionLoaded] = React.useState(false);

  // The same card can come again at once and keeps its body then.
  const showingRef = React.useRef({ reps, revealed, asked: false, sounds: new Set<string>() });
  if (showingRef.current.reps !== reps || (showingRef.current.revealed && !revealed)) showingRef.current.sounds = new Set();
  Object.assign(showingRef.current, { reps, revealed, asked: showingRef.current.asked || !revealed });

  const interaction = note.content.interaction;
  const prompt = interaction.kind === "reveal" ? interaction.prompts.find((item) => item.key === card.promptKey) : null;
  const typedField = prompt?.typeInFieldId ? note.content.fields.find((field) => field.id === prompt.typeInFieldId) : null;
  const typeIn = Boolean((typedField && (typedField.role === "prompt" || typedField.role === "answer")) || (presentation && typesCloze(note, presentation.question)));
  // The answer side is rendered again once the typed input is final, so the comparison replaces the type-in field.
  // A host that shows the card revealed from the start never offered that field: nothing to compare.
  const typedAnswer = typeIn && revealed && showingRef.current.asked ? typed : undefined;

  React.useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-core-theme"] });
    return () => observer.disconnect();
  }, []);
  React.useEffect(() => {
    if (!bundle) return;
    let active = true;
    bundle.promise.then((value) => { if (active) { setShown({ reps, value }); setError(""); } })
      .catch(() => { if (active) setError("Die Karte konnte nicht angezeigt werden."); });
    return () => { active = false; };
  }, [bundle, reps]);
  /** The card after every click so far; null when they do not survive one. */
  const renderAfter = React.useCallback(async (events: CardScriptEvent[]) => {
    if (!bundle || !theme) return null;
    const value = await bundle.promise;
    const noteTypeSource = await noteTypeSourceFor(note, layout);
    const side = (side: "question" | "answer") => renderCard({ note, card, side, surface, theme, mathCss: value.mathCss, noteTypeSource, deckName, scripts: value.scripts.after(events) });
    const [question, answer] = await Promise.all([side("question"), side("answer")]);
    return question.scripted && answer.scripted ? { ...value, question, answer } : null;
  }, [bundle, card, deckName, layout, note, surface, theme]);
  React.useEffect(() => {
    if (!events.length) return;
    let active = true;
    renderAfter(events).then((next) => { if (active && next) setShown({ reps, value: next }); }, () => undefined);
    return () => { active = false; };
  }, [events, renderAfter, reps]);
  React.useEffect(() => {
    if (!bundle || !theme || typedAnswer === undefined) return;
    let active = true;
    void (async () => {
      const noteTypeSource = await noteTypeSourceFor(note, layout);
      const { mathCss, scripts } = await bundle.promise;
      const result = await renderCard({ note, card, side: "answer", surface, theme, mathCss, typedAnswer, noteTypeSource, deckName, scripts: scripts.after(events) });
      if (active) setTypedResult({ result, typed: typedAnswer, reps });
    })().catch(() => { if (active) setError("Die Karte konnte nicht angezeigt werden."); });
    return () => { active = false; };
  }, [bundle, card, deckName, events, layout, note, reps, surface, theme, typedAnswer]);
  // Practice repeats a card without a new `reps`; the input stays until the answer that compares it is gone.
  React.useEffect(() => { if (!revealed) setTyped(""); }, [reps, revealed]);
  // Every showing of the answer starts with all its masks.
  React.useEffect(() => setRestShown(false), [reps, revealed]);
  const preparesAnswer = Boolean(presentation && preparesAnswerAhead(note, card, surface, presentation));
  // Never in the same step as the card change: only once the shown question has loaded and is drawn.
  React.useEffect(() => preparesAnswer && questionLoaded && !concealed && !revealed && answerAhead === "none"
    ? afterDraw(() => setAnswerAhead("loading"), false) : undefined, [answerAhead, concealed, preparesAnswer, questionLoaded, revealed]);

  // Read by the Feedback mode to name the card on screen; the ID is the variant's while a variant is shown.
  const host = concealed ? { className: "invisible relative grid min-w-0 gap-4", inert: true, "aria-hidden": true } : {
    className: "relative grid min-w-0 gap-4", "data-note-card": card.promptKey, "data-note-id": note.id, "data-card-id": card.id,
    "data-content-revision": note.contentRevision, "data-study-revision": card.studyRevision,
  };
  if (error) return <div {...host}>{concealed ? null : <StatusMessage tone="error" announce="assertive">{error}</StatusMessage>}</div>;
  if (!presentation) return <div {...host}>{concealed ? null : <StatusMessage tone="info" announce="polite">Karte wird geladen …</StatusMessage>}</div>;
  // Until the answer side matches the final input, the question stays visible instead of a loading state.
  const answerResult = !revealed ? null : typedAnswer === undefined ? presentation.answer : typedResult?.typed === typedAnswer && typedResult.reps === reps ? typedResult.result : null;
  // An original layout turns to its back like in Anki; its back includes the front.
  const original = presentation.question.layout === "original";
  const oneFrame = interaction.kind === "cloze" || interaction.kind === "image-occlusion" || surface !== "review" || original;
  const diagnostics = [...presentation.question.diagnostics, ...(answerResult?.diagnostics ?? [])].filter((item, index, all) => all.findIndex((candidate) => candidate.code === item.code && candidate.detail === item.detail) === index);
  const speech = presentation.speech[revealed ? "answer" : "question"];
  const veilsOptions = !concealed && unveiledOptions !== reps && presentation.options.some(({ html }) => hasVeiledOption(html));
  const coversRest = !concealed && interaction.kind === "image-occlusion" && Boolean(answerResult && hasRestMasks(answerResult.srcdoc));
  const shownOption = (html: string) => unveiledOptions === reps ? unveilOptionPictures(html) : html;
  const frameProps = { surface: "review" as const, mediaUrls, autoplaySounds };
  const offeredSounds = autoplaySounds === undefined ? undefined : showingRef.current.sounds;
  const prepared = preparedAnswerFrame(answerAhead, revealed, oneFrame);
  const questionFrame = !(concealed && mayPlayMedia(presentation.question));
  // One at a time: the numbers of the targets hold for the page on screen, not for the one a click is about to make.
  const onAction = (side: CardScriptEvent["side"], presentation: NotePresentationResult) => presentation.scripted ? (target: number, value?: string) => {
    if (clicking.current) return;
    clicking.current = true;
    const next = [...events, { side, target, ...(value === undefined ? {} : { value }) }];
    void renderAfter(next).then((survived) => { if (!survived) return; setClicks({ reps, events: next }); setShown({ reps, value: survived }); }, () => undefined).finally(() => { clicking.current = false; });
  } : undefined;
  const speak = (item: SpokenText) => {
    const utterance = new SpeechSynthesisUtterance(item.text);
    utterance.lang = item.language;
    utterance.rate = item.speed;
    utterance.voice = preferredVoice(item.voices);
    utterance.onerror = (event) => { if (event.error !== "canceled" && event.error !== "interrupted") setSpeechError("Der Text konnte nicht vorgelesen werden."); };
    setSpeechError("");
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  // Text reads in one column with the action bar; original layouts and occlusion images keep the full width.
  const column = original || interaction.kind === "image-occlusion" ? "" : "mx-auto w-full max-w-[50rem]";

  return <div {...host} className={`${host.className} ${column}`.trim()}>
    {presentation.mathCss && interaction.kind === "choice" && !concealed ? <style>{presentation.mathCss + DRAWN_FORMULA_CSS}</style> : null}
    {(oneFrame && prepared === "shown") || !questionFrame ? null : <CardPresentationSurface {...frameProps} presentation={oneFrame && answerResult ? answerResult : presentation.question} title={concealed ? "Nächste Karte" : oneFrame && answerResult ? "Aufgedeckte Karte" : "Frage"} concealed={concealed} showing={`${reps}:${oneFrame && answerResult ? "answer" : "question"}`} restShown={coversRest && restShown} asked={!oneFrame && Boolean(answerResult) && (interaction.kind === "choice" || !isEmptyAnswer(answerResult!))} scrollTargetId={original && answerResult && surface === "review" ? "answer" : undefined} offeredSounds={revealed === Boolean(oneFrame && answerResult) ? offeredSounds : undefined} onAction={oneFrame && answerResult ? onAction("answer", answerResult) : onAction("question", presentation.question)} onLoad={() => setQuestionLoaded(true)} />}

    {typeIn && !revealed && !concealed ? <div className="grid gap-2">
      <label className="core-field-label" htmlFor={`typed-${card.id}`}>Antwort eingeben</label>
      <input id={`typed-${card.id}`} className="core-field" value={typed} autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done"
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); onReveal(); } }} />
    </div> : null}

    {veilsOptions ? <ActionButton variant="secondary" icon={Eye} className="justify-self-start" onClick={() => setUnveiledOptions(reps)}>Unscharfe Bilder zeigen</ActionButton> : null}
    {interaction.kind === "choice" && !concealed ? <ChoiceOptionList mode={interaction.mode} revealed={revealed} answers={selected}
      options={interaction.options.map((option) => ({
        id: option.id, correct: option.correct, label: notePlainText(option.html),
        html: resolvePresentationMedia(shownOption(presentation.options.find((item) => item.id === option.id)?.html ?? ""), mediaUrls).replace(/\s(?:src|poster)="(?!data:|blob:)[^"]*"/gi, ""),
      }))}
      onAnswersChange={(answers) => {
        setSelected(answers);
        if (interaction.mode === "single") onReveal();
      }} /> : null}

    {prepared || (answerResult && !oneFrame && !isEmptyAnswer(answerResult)) ? <CardPresentationSurface {...frameProps} presentation={answerResult ?? presentation.answer} title={oneFrame ? "Aufgedeckte Karte" : "Antwort"} concealed={prepared === "hidden"} restShown={coversRest && restShown} showing={`${reps}:answer`} scrollTargetId={original ? "answer" : undefined} offeredSounds={offeredSounds} onAction={onAction("answer", answerResult ?? presentation.answer)} onLoad={revealed ? undefined : () => setAnswerAhead("ready")} /> : null}
    {coversRest ? <ActionButton type="button" variant="secondary" icon={restShown ? Eye : EyeOff} className="justify-self-start" onClick={() => setRestShown(!restShown)}>{restShown ? "Übrige Masken einblenden" : "Übrige Masken ausblenden"}</ActionButton> : null}
    {diagnostics.length && !concealed ? <StatusMessage tone="warning">{diagnostics.map((item, index) => <p key={index}>{item.message}</p>)}</StatusMessage> : null}

    {speech.length && !concealed ? <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      {speech.map((item, index) => <ActionButton key={index} variant="secondary" icon={Volume2} disabled={typeof window === "undefined" || !("speechSynthesis" in window)} onClick={() => speak(item)}>{speechName(item, speech)} vorlesen</ActionButton>)}
    </div> : null}
    {speechError ? <StatusMessage tone="error" announce="assertive">{speechError}</StatusMessage> : null}
  </div>;
}
