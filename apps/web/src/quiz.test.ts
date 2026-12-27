import assert from "node:assert/strict";
import test from "node:test";
import type { AiSourceCardsRequester } from "./aiSourceCards.ts";
import { AiSourceCardsError, parseAiSourceCardsRequest, type AiSourceCardsRequest, type GeneratedSourceCard } from "#core/aiSourceCardsContract.ts";
import { MAX_AI_SOURCE_WISHES_CHARS } from "#core/aiSourceCreation.ts";
import { createManualNoteContent, createNote } from "#core/coreModel.ts";
import {
  MAX_QUIZ_WISHES_CHARS, addQuizAttempt, createRetryQuiz, formatQuizDuration, generateQuizQuestions, isQuizAnswerCorrect, quizHelpCard, quizQuestionsFromCards,
  readQuiz, scoreQuizAttempt, type Quiz, type QuizQuestion,
} from "./quiz.ts";

const question = (id: string, form: QuizQuestion["form"], correct: boolean[]): QuizQuestion =>
  ({ id, form, front: `Frage ${id}`, options: correct.map((value, index) => ({ text: `Option ${index}`, correct: value })), explanation: `Erklärung ${id}` });
const single = question("a", "single-choice", [false, true, false]);
const multiple = question("b", "multiple-choice", [true, false, true]);
const quiz: Quiz = {
  version: 1, id: "quiz", deckId: "deck", title: "Probe", source: { kind: "cards", withSubdecks: false },
  settings: { questionCount: 2, cardForms: ["single-choice", "multiple-choice"], wishes: "", trackTime: false },
  createdAt: "2026-11-20T09:00:00.000Z", updatedAt: "2026-11-20T09:00:00.000Z", questions: [single, multiple], attempts: [],
};
const attempt = (answers: Record<string, number[]>, finishedAt = "2026-11-20T09:10:00.000Z") => ({ startedAt: "2026-11-20T09:05:00.000Z", finishedAt, answers, helped: [] });
/** Deterministic stand-in for Math.random, so shuffles are repeatable. */
const seeded = (seed = 1) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

test("multiple choice counts only when exactly the right options are chosen; an open question is wrong", () => {
  assert.equal(isQuizAnswerCorrect(single, [1]), true);
  assert.equal(isQuizAnswerCorrect(single, [0]), false);
  assert.equal(isQuizAnswerCorrect(single, undefined), false);
  assert.equal(isQuizAnswerCorrect(multiple, [0, 2]), true);
  assert.equal(isQuizAnswerCorrect(multiple, [0]), false);
  assert.equal(isQuizAnswerCorrect(multiple, [0, 1, 2]), false);
  assert.equal(isQuizAnswerCorrect(multiple, []), false);
});

test("an attempt scores right answers as a rounded percentage", () => {
  assert.deepEqual(scoreQuizAttempt(quiz, attempt({ a: [1], b: [0] })), { correct: 1, total: 2, percent: 50 });
  assert.equal(formatQuizDuration(492_000), "8:12");
});

test("repeating the mistakes creates a quiz of its own from the wrong questions", () => {
  const retry = createRetryQuiz(quiz, attempt({ a: [1], b: [0] }), "retry", "2026-11-21T09:00:00.000Z");
  assert.deepEqual(retry.questions, [multiple]);
  assert.deepEqual(retry.source, { kind: "quiz", quizId: "quiz" });
  assert.equal(retry.title, "Probe · nur falsche");
  assert.equal(createRetryQuiz(retry, attempt({}), "again", "2026-11-22T09:00:00.000Z").title, "Probe · nur falsche");
  assert.deepEqual(retry.attempts, []);
  assert.equal(readQuiz(createRetryQuiz({ ...quiz, title: "x".repeat(200) }, attempt({}), "long", "2026-11-22T09:00:00.000Z")).title.length, 200);
});

test("attempts are kept in order up to their limit", () => {
  let current = quiz;
  for (let index = 0; index < 101; index += 1) current = addQuizAttempt(current, attempt({ a: [index % 3] }, new Date(Date.UTC(2026, 10, 21, 0, index)).toISOString()));
  assert.equal(current.attempts.length, 100);
  assert.deepEqual(current.attempts[0].answers, { a: [1] });
  assert.equal(current.updatedAt, current.attempts.at(-1)!.finishedAt);
});

test("the AI help gets the question and its options without the solution", () => {
  const card = quizHelpCard(single);
  assert.deepEqual(card, { prompt: "Frage a", answer: "Antwortmöglichkeiten:\nA) Option 0\nB) Option 1\nC) Option 2" });
  assert.deepEqual(quizHelpCard(question("a", "single-choice", [true, false, false])), card);
});

test("a stored quiz is validated before it opens", () => {
  assert.deepEqual(readQuiz(structuredClone(quiz)), quiz);
  assert.throws(() => readQuiz({ ...quiz, questions: [question("a", "single-choice", [true, true])] }), /beschädigt/);
  assert.throws(() => readQuiz({ ...quiz, questions: [question("a", "multiple-choice", [true, true])] }), /beschädigt/);
  assert.throws(() => readQuiz({ ...quiz, questions: [single, single] }), /beschädigt/);
  assert.throws(() => readQuiz({ ...quiz, questions: [] }), /beschädigt/);
  assert.throws(() => readQuiz({ ...quiz, source: { kind: "cards", withSubdecks: false, sourceLabels: ["Seite 1"] } }), /beschädigt/);
});

test("generated cards become questions with shuffled options; other forms fall out", () => {
  const card = (form: GeneratedSourceCard["form"], front: string): GeneratedSourceCard => ({
    form, front, back: "", explanation: "Weil.", sources: ["s1"],
    options: form === "cloze" ? [] : ["Richtig", "Falsch 1", "Falsch 2", "Falsch 3"].map((text, index) => ({ text, correct: index === 0 })),
  });
  const questions = quizQuestionsFromCards([card("single-choice", "Eins"), card("cloze", "{{c1::Zwei}}"), card("multiple-choice", "Drei")], seeded(7));
  assert.deepEqual(questions.map((item) => [item.id, item.form, item.front, item.explanation]), [["q1", "single-choice", "Eins", "Weil."], ["q3", "multiple-choice", "Drei", "Weil."]]);
  assert.deepEqual(questions[0].options.map((option) => option.text).sort(), ["Falsch 1", "Falsch 2", "Falsch 3", "Richtig"]);
  assert.ok(questions.some((item) => !item.options[0].correct));
});

const choice = (front: string, sources = ["s1"]): GeneratedSourceCard => ({ form: "single-choice", front, back: "", explanation: "", sources, options: ["A", "B", "C", "D"].map((text, index) => ({ text, correct: index === 0 })) });

test("a card quiz asks the source-card route once about a sample of the deck's cards", async () => {
  const notes = Array.from({ length: 80 }, (_, index) => createNote({ deckId: "deck", content: createManualNoteContent({ kind: "basic", front: `Frage ${index}`, back: `Antwort ${index}`, additionalFields: [] }) }).note);
  const requests: AiSourceCardsRequest[] = [];
  let opened: string[] = [];
  const { questions, shortfall } = await generateQuizQuestions({ deckIds: ["deck", "child"], file: null, settings: { ...quiz.settings, questionCount: 8, wishes: "Nur Jahreszahlen" } }, {
    listCardIds: async (deckIds) => { assert.deepEqual(deckIds, ["deck", "child"]); return notes.map((note) => `card-${note.id}`); },
    openNotes: async (cardIds) => { opened = cardIds; return notes.filter((note) => cardIds.includes(`card-${note.id}`)); },
    readFile: async () => assert.fail("Keine Datei"),
    request: (async (request: AiSourceCardsRequest) => {
      requests.push(request);
      return { cards: [choice("Welche?")], warnings: [], discarded: 0 };
    }) as AiSourceCardsRequester,
  }, new AbortController().signal, seeded(3));
  assert.equal(opened.length, 60);
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.ok(request.stage === "cards");
  assert.deepEqual([request.count, request.items, request.units.length, request.settings.cardForms, request.settings.amount, request.settings.count], [8, [], 60, ["single-choice", "multiple-choice"], "custom", 8]);
  assert.equal(request.settings.wishes, "Die Karten sind Fragen eines Quiz zur Selbstprüfung. Jede Frage hat genau vier Antwortmöglichkeiten.\nNur Jahreszahlen");
  assert.match(request.units[0].text, /^F: Frage \d+\nA: Antwort \d+$/);
  assert.equal(questions.length, 1);
  assert.equal(shortfall, "1 statt 8 Fragen erstellt.");
  assert.ok(MAX_QUIZ_WISHES_CHARS > 1_000 && MAX_QUIZ_WISHES_CHARS < MAX_AI_SOURCE_WISHES_CHARS);
});

test("a long PDF quiz analyses every part before it selects, so a late chapter can win", async () => {
  const pages = Array.from({ length: 6 }, (_, index) => ({ label: `Seite ${index + 1}`, text: `Kapitel ${index + 1}. `.repeat(400) }));
  const stages: string[] = [];
  const { questions, shortfall } = await generateQuizQuestions({ deckIds: [], file: new File(["%PDF"], "skript.pdf"), settings: { ...quiz.settings, questionCount: 1 } }, {
    listCardIds: async () => assert.fail("Keine Karten"), openNotes: async () => [], readFile: async () => ({ units: pages, notices: [] }),
    request: (async (request: AiSourceCardsRequest) => {
      stages.push(request.stage);
      if (request.stage === "analyze") return { items: [{ text: request.units[0].label, weight: 2, sources: [request.units[0].id] }], warnings: [] };
      if (request.stage === "select") return { selected: [request.items.find((item) => item.text === "Seite 6")!.id] };
      return { cards: [choice(`Was steht auf ${request.units[0].label}?`)], warnings: [], discarded: 0 };
    }) as AiSourceCardsRequester,
  }, new AbortController().signal);
  assert.ok(stages.filter((stage) => stage === "analyze").length > 1);
  assert.deepEqual(stages.slice(-2), ["select", "cards"]);
  assert.deepEqual(questions.map((item) => item.front), ["Was steht auf Seite 6?"]);
  assert.equal(shortfall, "");
});

test("a quiz keeps only questions with four options and names what it lacks", async () => {
  const pages = Array.from({ length: 4 }, (_, index) => ({ label: `Seite ${index + 1}`, text: `Kapitel ${index + 1}. `.repeat(400) }));
  const generate = (failing: string | null) => generateQuizQuestions({ deckIds: [], file: new File(["%PDF"], "skript.pdf"), settings: { ...quiz.settings, questionCount: 5 } }, {
    listCardIds: async () => assert.fail("Keine Karten"), openNotes: async () => [], readFile: async () => ({ units: pages, notices: [] }),
    request: (async (request: AiSourceCardsRequest) => {
      if (request.stage === "analyze") {
        if (request.units.some((unit) => unit.label === failing)) throw new AiSourceCardsError("invalid_response", "Unbrauchbare Antwort.");
        return { items: request.units.map((unit) => ({ text: unit.label, weight: 2, sources: [unit.id] })), warnings: [] };
      }
      if (request.stage === "select") return { selected: request.items.map((item) => item.id) };
      return {
        cards: [
          choice(`Gut ${request.units[0].label}?`),
          { ...choice(`Fünf ${request.units[0].label}?`), options: ["A", "B", "C", "D", "E"].map((text, index) => ({ text, correct: index === 0 })) },
        ], warnings: [], discarded: 0,
      };
    }) as AiSourceCardsRequester,
  }, new AbortController().signal);

  const complete = await generate(null);
  assert.ok(complete.questions.length && complete.questions.every((item) => item.front.startsWith("Gut")));
  assert.equal(complete.shortfall, `${complete.questions.length} statt 5 Fragen erstellt.`);
  assert.match((await generate("Seite 1")).shortfall, /statt 5 Fragen erstellt\. Nicht ausgewertet: Seite 1/);
});

test("a card with a long question or answer stays within the route's limits", async () => {
  const note = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "basic", front: "Lange Frage ".repeat(30), back: "Antwort ".repeat(1_000), additionalFields: [] }) }).note;
  const { questions } = await generateQuizQuestions({ deckIds: ["deck"], file: null, settings: quiz.settings }, {
    listCardIds: async () => ["card"], openNotes: async () => [note], readFile: async () => assert.fail("Keine Datei"),
    request: (async (request: AiSourceCardsRequest) => { parseAiSourceCardsRequest(request); return { cards: [choice("Welche?")], warnings: [], discarded: 0 }; }) as AiSourceCardsRequester,
  }, new AbortController().signal);
  assert.equal(questions.length, 1);
});

test("a PDF quiz reads its pages, and a quiz without questions is not created", async () => {
  const sources = {
    listCardIds: async () => assert.fail("Keine Karten"), openNotes: async () => [],
    readFile: async (file: File) => ({ units: [{ label: "Seite 1", text: `Inhalt von ${file.name}` }], notices: ["Seite 2 ohne Textlayer wurde nicht ausgewertet."] }),
    request: (async (request: AiSourceCardsRequest) => {
      assert.ok(request.stage === "cards");
      assert.deepEqual(request.units, [{ id: "s1", label: "Seite 1", text: "Inhalt von skript.pdf" }]);
      return { cards: [], warnings: [], discarded: 2 };
    }) as AiSourceCardsRequester,
  };
  await assert.rejects(generateQuizQuestions({ deckIds: [], file: new File(["%PDF"], "skript.pdf"), settings: quiz.settings }, sources, new AbortController().signal), /keine brauchbaren Fragen/);
  await assert.rejects(generateQuizQuestions({ deckIds: ["deck"], file: null, settings: quiz.settings }, { ...sources, listCardIds: async () => [] }, new AbortController().signal), /keine Karten mit Text/);
  const answered = { ...sources, request: (async () => ({ cards: [choice("Eins?"), choice("Zwei?")], warnings: [], discarded: 0 })) as AiSourceCardsRequester };
  assert.equal((await generateQuizQuestions({ deckIds: [], file: new File(["%PDF"], "skript.pdf"), settings: quiz.settings }, answered, new AbortController().signal)).shortfall, "Seite 2 ohne Textlayer wurde nicht ausgewertet.");
  const timedOut = { ...sources, request: (async () => { throw new AiSourceCardsError("timeout", "Das hat zu lange gedauert. Versuche es erneut."); }) as AiSourceCardsRequester };
  await assert.rejects(generateQuizQuestions({ deckIds: [], file: new File(["%PDF"], "skript.pdf"), settings: quiz.settings }, timedOut, new AbortController().signal), /zu lange gedauert/);
});
