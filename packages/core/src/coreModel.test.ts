import assert from "node:assert/strict";
import test from "node:test";
import {
  activeVariantRefusal,
  addCardVariant,
  addNoteField,
  applyNoteEditorValue,
  canRemoveNoteField,
  moveNoteField,
  noteBlocks,
  removeNoteField,
  setNoteFieldRole,
  setNoteReverse,
  setNoteTypeIn,
  cardStudyFromReviewState,
  createBasicNote,
  createCoreDeck,
  createDefaultDeckSettings,
  createManualNoteContent,
  createNote,
  createReviewState,
  deactivateVariant,
  deleteVariant,
  duplicateNote,
  editVariantText,
  getActiveVariants,
  isEditedVariant,
  noteEditorValue,
  noteTextIndex,
  normalizeCoreDeck,
  planNoteContentChange,
  planNoteDeletion,
  planNoteRestore,
  reactivateVariant,
  recordVariantOutcome,
  rescheduleCard,
  setCardSuspended,
  setNoteMarked,
  validateManualNoteInput,
  validateNoteEditorValue,
  type ManualNoteInput,
} from "./coreModel.ts";
import type { NoteInteraction, ReviewSchedulerState } from "./coreTypes.ts";
import { cardVariantSource } from "./coreVariantService.ts";

test("deck settings normalize appearance defaults and fallbacks", () => {
  const defaults = createDefaultDeckSettings();
  const custom = createDefaultDeckSettings({ appearance: { iconKey: "brain", iconColor: "#ABCDEF" } });
  assert.deepEqual(defaults.appearance, { iconKey: "book-open", iconColor: "#6f7e9e" });
  assert.deepEqual(custom.appearance, { iconKey: "brain", iconColor: "#abcdef" });
});

test("only a stored true turns the automatic sounds of a deck on", () => {
  assert.equal(createDefaultDeckSettings().autoplaySounds, false);
  assert.equal(createDefaultDeckSettings({ autoplaySounds: true }).autoplaySounds, true);
  for (const stored of [undefined, null, "true", 1]) assert.equal(createDefaultDeckSettings({ autoplaySounds: stored }).autoplaySounds, false);
});

test("manuelles Basic mit Rückseite erzeugt zwei volle Karten", () => {
  const deck = createCoreDeck({ name: "Biologie" });
  const { note, cards } = createNote({ deckId: deck.id, content: createManualNoteContent({ kind: "basic-reversed", front: "ATP", back: "Energieträger" }) });
  assert.deepEqual(cards.map((card) => card.promptKey), ["forward", "reverse"]);
  assert.ok(cards.every((card) => card.variants.length === 0 && card.deckId === deck.id && card.noteId === note.id));
  assert.equal(note.content.interaction.kind, "reveal");
  if (note.content.interaction.kind !== "reveal") return;
  const reverse = note.content.interaction.prompts.find((prompt) => prompt.key === "reverse");
  assert.deepEqual(reverse?.questionFieldIds, ["back"]);
  assert.equal(note.content.fields.find((field) => field.id === "back")?.html, "Energieträger");
});

test("Multiple Choice bleibt strukturierter Karteninhalt", () => {
  const { note, cards } = createNote({
    deckId: "deck",
    content: createManualNoteContent({ kind: "multiple-choice", front: "Welche?", back: "A und B", answerOptions: ["A", "B", "C"], correctOptionIndices: [0, 1] }),
  });
  assert.deepEqual(cards.map((card) => card.promptKey), ["choice"]);
  assert.equal(note.content.interaction.kind, "choice");
  if (note.content.interaction.kind !== "choice") return;
  assert.equal(note.content.interaction.mode, "multiple");
  assert.deepEqual(note.content.interaction.options.map((option) => [option.html, option.correct]), [["A", true], ["B", true], ["C", false]]);
});

test("Kartenänderungen erzeugen keinen wiederherstellbaren Verlauf", () => {
  const previous = createBasicNote("deck", "Alt", "Antwort");
  const value = noteEditorValue(previous.note);
  const validation = validateNoteEditorValue(previous.note, { ...value, fields: { ...value.fields, front: "Neu" } });
  assert.equal(validation.ok, true);
  const plan = planNoteContentChange(previous, validation.content, "2026-08-21T10:00:00.000Z");
  assert.equal(plan.changed, true);
  assert.equal(plan.note.content.fields.find((field) => field.id === "front")?.html, "Neu");
  assert.equal(plan.note.contentRevision, 2);
  assert.deepEqual(plan.keptCards, previous.cards);
  assert.deepEqual(applyNoteEditorValue(previous.note.content, value), previous.note.content);
});

test("Neuplanung ändert in allen Phasen nur dueAt, updatedAt und studyRevision", () => {
  for (const phase of ["new", "learning", "relearning", "review"] as ReviewSchedulerState[]) {
    const [created] = createBasicNote("deck", phase, "A").cards;
    const card = {
      ...created,
      study: cardStudyFromReviewState(createReviewState({ state: phase, dueAt: "2026-08-20T04:00:00.000Z", reps: 4, stability: 12, difficulty: 5 })),
    };
    const before = structuredClone(card.study);
    const updated = rescheduleCard(card, "2026-08-24T04:00:00.000Z", "2026-08-21T10:00:00.000Z");
    assert.deepEqual({ ...updated.study, dueAt: before.dueAt }, before);
    assert.equal(updated.study.dueAt, "2026-08-24T04:00:00.000Z");
    assert.equal(updated.updatedAt, "2026-08-21T10:00:00.000Z");
    assert.equal(updated.studyRevision, card.studyRevision + 1);
    assert.equal(updated.revision, card.revision);
    assert.equal(updated.status, card.status);
    assert.deepEqual(updated.variants, card.variants);
  }
});

test("identischer Termin ist ein No-op", () => {
  const [card] = createBasicNote("deck", "Q", "A", { createdAt: "2026-08-24T04:00:00.000Z" }).cards;
  assert.equal(rescheduleCard(card, card.study.dueAt, "2026-08-21T10:00:00.000Z"), card);
});

test("Neuplanung lehnt ungültige und vergangene Termine ab", () => {
  const [card] = createBasicNote("deck", "Q", "A", { createdAt: "2026-08-20T04:00:00.000Z" }).cards;
  assert.throws(() => rescheduleCard(card, "kein Datum", "2026-08-21T10:00:00.000Z"), /ungültig/);
  assert.throws(() => rescheduleCard(card, "2026-08-21T09:00:00.000Z", "2026-08-21T10:00:00.000Z"), /Zukunft/);
});

test("Normalisierung erhält Sync-Metadaten und KI-Varianten", () => {
  const [base] = createBasicNote("other-deck", "Q", "A").cards;
  const card = addCardVariant(base, { id: "variant", front: "Q2", back: "A2" });
  const deck = normalizeCoreDeck({ id: "deck", revision: 8, updatedByDeviceId: "device-a", cards: [{ ...card, revision: 5 }] });
  assert.equal(deck.revision, 8);
  assert.equal(deck.updatedByDeviceId, "device-a");
  assert.equal(deck.cards[0].revision, 5);
  assert.equal(deck.cards[0].deckId, "deck");
  assert.equal(deck.cards[0].variants[0].cardId, deck.cards[0].id);
  assert.equal(getActiveVariants(deck.cards[0]).length, 1);
});

test("manuelle Eingaben werden mit deutschen Feldmeldungen geprüft", () => {
  assert.deepEqual(validateManualNoteInput({ kind: "basic", front: "<p><br></p>", back: "" }), {
    front: "Gib eine Vorderseite ein.",
    back: "Gib eine Rückseite ein.",
  });
  assert.deepEqual(validateManualNoteInput({ kind: "cloze", front: "Ohne Lücke", back: "" }), { front: "Markiere mindestens eine Lücke, zum Beispiel {{c1::Begriff}}." });
  assert.deepEqual(validateManualNoteInput({ kind: "cloze", front: "{{c1::ATP}}", back: "" }), {});
  assert.deepEqual(validateManualNoteInput({ kind: "single-choice", front: "Frage", back: "", answerOptions: ["A", "a"], correctOptionIndices: [0] }), { options: "Zwei Antworten sind gleich." });
  assert.deepEqual(validateManualNoteInput({ kind: "multiple-choice", front: "Frage", back: "", answerOptions: ["A", "B"], correctOptionIndices: [0, 1] }), {}, "every option may be correct");
  assert.deepEqual(validateManualNoteInput({ kind: "multiple-choice", front: "Frage", back: "", answerOptions: ["A", "B"], correctOptionIndices: [] }), { correctOptions: "Markiere mindestens eine richtige Antwort." });
});

test("Editorprüfung meldet leere Pflichtfelder manueller Inhalte und doppelte Optionen", () => {
  const basic = createBasicNote("deck", "Frage", "Antwort");
  const value = noteEditorValue(basic.note);
  const empty = validateNoteEditorValue(basic.note, { ...value, fields: { ...value.fields, back: "" } });
  assert.equal(empty.ok, false);
  assert.deepEqual(empty.errors, { back: "Gib eine Rückseite ein." });

  const choice = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "single-choice", front: "Frage", back: "", answerOptions: ["A", "B"], correctOptionIndices: [0] }) });
  const choiceValue = noteEditorValue(choice.note);
  assert.deepEqual(choiceValue.options?.map((option) => [option.text, option.correct]), [["A", true], ["B", false]]);
  const duplicate = validateNoteEditorValue(choice.note, { ...choiceValue, options: choiceValue.options!.map((option) => ({ ...option, text: "B" })) });
  assert.deepEqual(duplicate.errors, { options: "Zwei Antworten sind gleich." });
  const unchanged = validateNoteEditorValue(choice.note, choiceValue);
  assert.equal(unchanged.ok, true);
  assert.deepEqual(unchanged.content, choice.note.content);
});

test("Markierung gehört zum Inhalt und ändert keine Inhaltsrevision", () => {
  const { note } = createBasicNote("deck", "Q", "A");
  const marked = setNoteMarked(note, true, "2026-08-21T10:00:00.000Z");
  assert.equal(marked.marked, true);
  assert.equal(marked.revision, note.revision + 1);
  assert.equal(marked.contentRevision, note.contentRevision);
  assert.equal(marked.updatedAt, "2026-08-21T10:00:00.000Z");
  assert.equal(setNoteMarked(marked, true), marked);
});

test("Aussetzen behält Lernstand und Fälligkeit und erhöht nur die Kartenrevision", () => {
  const [card] = createBasicNote("deck", "Q", "A").cards;
  const suspended = setCardSuspended(card, true, "2026-08-21T10:00:00.000Z");
  assert.equal(suspended.status, "suspended");
  assert.equal(suspended.revision, card.revision + 1);
  assert.equal(suspended.studyRevision, card.studyRevision);
  assert.equal(suspended.study, card.study);
  assert.equal(setCardSuspended(suspended, true), suspended);
  assert.equal(setCardSuspended(suspended, false, "2026-08-22T10:00:00.000Z").status, "active");
});

test("Duplizieren erzeugt frische Karten in den Stapeln der Originalabfragen", () => {
  const original = createBasicNote("deck-a", "Frage", "Antwort", { reverse: true });
  original.cards[1] = { ...original.cards[1], deckId: "deck-b", study: { ...original.cards[1].study, reps: 7 } };
  const copy = duplicateNote(original.note, original.cards, "2026-08-21T10:00:00.000Z");
  assert.notEqual(copy.note.id, original.note.id);
  assert.equal(copy.note.source, "manual");
  assert.equal(copy.note.content.fields[0].html, "Frage<p>(Kopie)</p>");
  assert.deepEqual(copy.cards.map((card) => [card.promptKey, card.deckId, card.study.reps, card.noteId]), [
    ["forward", "deck-a", 0, copy.note.id],
    ["reverse", "deck-b", 0, copy.note.id],
  ]);
  assert.equal(duplicateNote(copy.note, copy.cards).note.content.fields[0].html, "Frage<p>(Kopie)</p>");
});

test("Wiederherstellen setzt Inhalt und Karten fort statt Revisionen zurückzudrehen", () => {
  const original = createBasicNote("deck", "Frage", "Antwort", { reverse: true });
  const deletion = planNoteDeletion(original.note, original.cards, "2026-08-21T10:00:00.000Z");
  const restored = planNoteRestore(deletion.undo, deletion, "2026-08-21T11:00:00.000Z");
  assert.equal(restored.note.deletedAt, null);
  assert.equal(restored.note.revision, deletion.note.revision + 1);
  assert.equal(restored.note.updatedAt, "2026-08-21T11:00:00.000Z");
  assert.deepEqual(restored.cards.map((card) => [card.id, card.deletedAt, card.revision]), deletion.cards.map((card) => [card.id, null, card.revision + 1]));
});

test("Textindex durchsucht Felder, Lücken, Optionen und Tags und sortiert nach der ersten Frage", () => {
  const cloze = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "cloze", front: "<b>{{c1::ATP}}</b> speichert&nbsp;Energie", back: "Zusatz", tags: ["Bio"] }) });
  const clozeIndex = noteTextIndex(cloze.note.content);
  assert.deepEqual({ searchText: clozeIndex.searchText, sortText: clozeIndex.sortText }, { searchText: "atp speichert energie zusatz bio", sortText: "ATP speichert Energie" });
  assert.deepEqual(clozeIndex.searchFields.map((field) => field.text), ["atp speichert energie", "zusatz"], "Feldtexte je Feld, ohne Markup");
  assert.ok(clozeIndex.searchFields.every((field) => field.name === field.name.toLocaleLowerCase("de") && !/\s/.test(field.name)));
  const choice = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "single-choice", front: "Frage", back: "", answerOptions: ["Mitochondrium", "Kern"], correctOptionIndices: [0] }) });
  assert.match(noteTextIndex(choice.note.content).searchText, /mitochondrium kern/);
});

test("Bausteine: Rückrichtung, Eintippen und Felder ändern den Inhalt so, dass die Karten folgen", () => {
  const basic = createBasicNote("deck", "Was ist ATP?", "Energieträger");
  assert.deepEqual(noteBlocks(basic.note.content), { reverse: false, typeIn: false, fieldRoles: ["prompt", "hint", "extra", "source"] });

  const reversed = setNoteReverse(basic.note.content, true);
  const plan = planNoteContentChange(basic, reversed);
  assert.deepEqual(plan.newCards.map((card) => card.promptKey), ["reverse"]);
  assert.deepEqual(planNoteContentChange({ note: plan.note, cards: [...plan.keptCards, ...plan.newCards] }, setNoteReverse(reversed, false)).removedCards.map((card) => card.promptKey), ["reverse"]);

  const typed = setNoteTypeIn(reversed, true);
  assert.ok(typed.interaction.kind === "reveal");
  assert.equal(typed.interaction.prompts.find((prompt) => prompt.key === "forward")?.typeInFieldId, "back");

  const { content: withQuestion, fieldId } = addNoteField(reversed, "prompt");
  assert.ok(withQuestion.interaction.kind === "reveal");
  assert.deepEqual(withQuestion.interaction.prompts.map((prompt) => [prompt.key, prompt.questionFieldIds, prompt.answerFieldIds]), [
    ["forward", ["front", fieldId], ["back"]],
    ["reverse", ["back"], ["front", fieldId]],
  ]);
  assert.equal(withQuestion.fields.at(-1)?.name, "Zusatzfrage");
  assert.equal(canRemoveNoteField(withQuestion, "front"), true, "die Zusatzfrage trägt die Frage weiter");
  assert.equal(canRemoveNoteField(withQuestion, "back"), false);
  const removed = removeNoteField(withQuestion, fieldId);
  assert.deepEqual(removed.interaction, reversed.interaction);

  const { content: withHint } = addNoteField(basic.note.content, "hint");
  assert.equal(withHint.fields.at(-1)?.role, "hint");
  assert.equal(planNoteContentChange(basic, withHint).newCards.length, 0);

  const cloze = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "cloze", front: "{{c1::ATP}} speichert Energie.", back: "" }) });
  assert.deepEqual(noteBlocks(cloze.note.content), { reverse: null, typeIn: null, fieldRoles: ["prompt", "hint", "extra", "source"] });
  assert.equal(canRemoveNoteField(cloze.note.content, "front"), false);
  assert.equal(setNoteReverse(cloze.note.content, true), cloze.note.content);
});

test("Bausteine im Editor: Rollenwechsel führt Zusatzfragen mit, Umsortieren folgt in Frage und Antwort", () => {
  const basic = createBasicNote("deck", "Was ist ATP?", "Energieträger");
  const reversed = setNoteReverse(basic.note.content, true);
  const { content: withHint, fieldId: hintId } = addNoteField(reversed, "hint");
  const { content: withBoth, fieldId: extraId } = addNoteField(withHint, "extra");

  const asQuestion = setNoteFieldRole(withBoth, extraId, "prompt");
  assert.ok(asQuestion.interaction.kind === "reveal");
  assert.deepEqual(asQuestion.interaction.prompts.map((prompt) => [prompt.key, prompt.questionFieldIds, prompt.answerFieldIds]), [
    ["forward", ["front", extraId], ["back"]],
    ["reverse", ["back"], ["front", extraId]],
  ]);
  assert.equal(planNoteContentChange(basic, asQuestion).removedCards.length, 0, "der Rollenwechsel erhält die Karten");
  assert.deepEqual(setNoteFieldRole(asQuestion, extraId, "hint").interaction, reversed.interaction);

  const moved = moveNoteField(asQuestion, extraId, -1);
  assert.deepEqual(moved.fields.map((field) => field.id), ["front", "back", extraId, hintId]);
  assert.equal(moveNoteField(moved, extraId, -1), moved, "Vorder- und Rückseite bleiben fest vorne");
  assert.throws(() => setNoteFieldRole(withBoth, "front", "hint"));
});

const CREATED_AT = "2026-10-08T08:00:00.000Z";

function manual(input: Partial<ManualNoteInput> & Pick<ManualNoteInput, "kind">): ManualNoteInput {
  return { front: "", back: "", ...input };
}

function create(input: ManualNoteInput) {
  return createNote({ deckId: "deck", content: createManualNoteContent(input), createdAt: CREATED_AT });
}

function reveal(interaction: NoteInteraction): Extract<NoteInteraction, { kind: "reveal" }> {
  assert.equal(interaction.kind, "reveal");
  return interaction as Extract<NoteInteraction, { kind: "reveal" }>;
}

test("eine Basic-Karte besitzt ihren Lernstatus direkt und keine Variante", () => {
  const { note, cards } = create(manual({ kind: "basic", front: "Frage", back: "Antwort" }));

  assert.deepEqual(cards.map((card) => card.promptKey), ["forward"]);
  assert.equal(cards[0].noteId, note.id);
  assert.equal(cards[0].study.state, "new");
  assert.equal(cards[0].study.dueAt, CREATED_AT);
  assert.equal(cards[0].studyRevision, 0);
  assert.deepEqual(cards[0].variants, []);
  assert.deepEqual(note.content.fields.map((field) => [field.id, field.name, field.role]), [["front", "Vorderseite", "prompt"], ["back", "Rückseite", "answer"]]);
});

test("jede Cloze-Gruppe wird zu einer eigenen Karte; die Rückseite bleibt Zusatzinfo", () => {
  const input = manual({ kind: "cloze", front: "{{c1::Berlin}} und {{c2::Paris}}, noch einmal {{c1::Berlin}}", back: "Europa" });
  assert.deepEqual(validateManualNoteInput(input), {});
  const { note, cards } = create(input);

  assert.deepEqual(cards.map((card) => card.promptKey), ["cloze:1", "cloze:2"]);
  assert.equal(note.content.interaction.kind, "cloze");
  assert.deepEqual(note.content.fields.map((field) => [field.id, field.name, field.role]), [["front", "Text", "prompt"], ["back", "Zusatzinfo", "extra"]]);
});

test("Single Choice ergibt eine Auswahlkarte mit maskierten Optionen", () => {
  const single = create(manual({ kind: "single-choice", front: "Welche Stadt?", back: "Erklärung", answerOptions: [" Berlin ", "<b>Paris</b>"], correctOptionIndices: [1] }));

  assert.deepEqual(single.cards.map((card) => card.promptKey), ["choice"]);
  assert.equal(single.note.content.interaction.kind, "choice");
  if (single.note.content.interaction.kind !== "choice") return;
  assert.equal(single.note.content.interaction.mode, "single");
  assert.deepEqual(single.note.content.interaction.options.map((option) => [option.id, option.html, option.correct]), [
    ["option-1", "Berlin", false],
    ["option-2", "&lt;b&gt;Paris&lt;/b&gt;", true],
  ]);
  assert.deepEqual(single.note.content.fields.map((field) => [field.name, field.role]), [["Frage", "prompt"], ["Erklärung", "extra"]]);
});

test("Zusatzfelder ergänzen die Frage oder werden Zusatzinfo und erhalten eindeutige IDs", () => {
  const { note, cards } = create(manual({
    kind: "basic-reversed",
    front: "Hund",
    back: "dog",
    additionalFields: [
      { id: "front", name: "Hinweis", value: "Haustier", role: "prompt" },
      { name: "Beispiel", value: "The dog barks.", role: "extra" },
      { id: "both field", name: " Merkhilfe ", value: "bellt", role: "prompt" },
      { id: "leer", name: "  ", value: "verworfen" },
    ],
  }));
  const prompts = reveal(note.content.interaction).prompts;

  assert.deepEqual(note.content.fields.map((field) => [field.id, field.name, field.role]), [
    ["front", "Vorderseite", "prompt"],
    ["back", "Rückseite", "answer"],
    ["front-2", "Hinweis", "prompt"],
    ["field-2", "Beispiel", "extra"],
    ["both-field", "Merkhilfe", "prompt"],
  ]);
  assert.deepEqual(prompts[0].questionFieldIds, ["front", "front-2", "both-field"]);
  assert.deepEqual(prompts[1].answerFieldIds, ["front", "front-2", "both-field"]);
  assert.deepEqual(cards.map((card) => card.promptKey), ["forward", "reverse"]);
});

test("Hinweis, Quelle und Eintippen werden als Rollen und Abfrage-Eigenschaft gespeichert", () => {
  const { note } = create(manual({
    kind: "basic",
    front: "Hund",
    back: "dog",
    typeIn: true,
    additionalFields: [
      { id: "tipp", name: "Hinweis", value: "Haustier", role: "hint" },
      { id: "quelle", name: "Quelle", value: "Duden", role: "source" },
    ],
  }));
  const [forward] = reveal(note.content.interaction).prompts;
  assert.deepEqual(note.content.fields.map((field) => field.role), ["prompt", "answer", "hint", "source"]);
  assert.deepEqual(forward.questionFieldIds, ["front"]);
  assert.equal(forward.typeInFieldId, "back");
});

test("Tags werden wie in Anki normalisiert: ohne Leerraum, ohne Duplikate gleich welcher Schreibweise", () => {
  const fromList = createNote({ deckId: "deck", content: createManualNoteContent(manual({ kind: "basic", front: "F", back: "A", tags: ["Biologie", " Zelle ", "", "zelle"] })) });
  const fromText = createManualNoteContent(manual({ kind: "basic", front: "F", back: "A", tags: "Biologie, Zelle;#Zelle  #AK_Step1_v12::#B&B" }));

  assert.deepEqual(fromList.note.content.tags, ["Biologie", "Zelle"]);
  assert.deepEqual(fromText.tags, ["Biologie,", "Zelle;#Zelle", "#AK_Step1_v12::#B&B"]);
});

test("Auswahlfragen prüfen Optionen und richtige Antworten mit deutschen Meldungen", () => {
  const base = { front: "Welche?", back: "" };

  assert.deepEqual(validateManualNoteInput({ kind: "single-choice", ...base, answerOptions: ["A", ""], correctOptionIndices: [0] }), {
    options: "Gib mindestens zwei Antworten ein.",
  });
  assert.deepEqual(validateManualNoteInput({ kind: "single-choice", ...base, answerOptions: ["Ja", "Nein", ""], correctOptionIndices: [0] }), {
    options: "Fülle leere Antworten aus oder entferne sie.",
  });
  assert.deepEqual(validateManualNoteInput({ kind: "single-choice", ...base, answerOptions: ["Ja", "ja"], correctOptionIndices: [0, 1] }), {
    options: "Zwei Antworten sind gleich.",
    correctOptions: "Markiere genau eine richtige Antwort.",
  });
  assert.deepEqual(validateManualNoteInput({ kind: "multiple-choice", ...base, answerOptions: ["A", "B"], correctOptionIndices: [] }), {
    correctOptions: "Markiere mindestens eine richtige Antwort.",
  });
  assert.deepEqual(validateManualNoteInput({ kind: "multiple-choice", front: "", back: "", answerOptions: ["A", "B"], correctOptionIndices: [5] }), {
    front: "Gib eine Frage ein.",
    correctOptions: "Markiere mindestens eine richtige Antwort.",
  });
  assert.deepEqual(validateManualNoteInput({ kind: "cloze", front: "", back: "" }), { front: "Der Lückentext ist noch leer." });
  assert.deepEqual(validateManualNoteInput({ kind: "cloze", front: "{{c1:: }}", back: "" }), { front: "Markiere mindestens eine Lücke, zum Beispiel {{c1::Begriff}}." });
});

test("die Variantenerzeugung sperrt eine Karte sofort bei „nicht umformulierbar“ und nach drei abgewiesenen Ergebnissen", () => {
  const card = createBasicNote("deck", "Frage", "Antwort").cards[0];
  const at = "2026-11-21T10:00:00.000Z";
  const v5 = { promptVersion: "v5", contentRevision: 1 };

  const refused = recordVariantOutcome(card, "not_rephrasable", v5, at);
  assert.deepEqual(refused.variantRefusal, { state: "not_rephrasable", failures: 0, ...v5, updatedAt: at });
  assert.equal(refused.revision, card.revision + 1);

  const twice = recordVariantOutcome(recordVariantOutcome(card, "rejected", v5, at), "rejected", v5, at);
  assert.deepEqual([twice.variantRefusal?.state, twice.variantRefusal?.failures], [null, 2]);
  assert.equal(recordVariantOutcome(twice, "rejected", v5, at).variantRefusal?.state, "failing");
  assert.equal(recordVariantOutcome(twice, "rejected", { ...v5, promptVersion: "v6" }, at).variantRefusal?.failures, 1, "eine neue Promptfassung zählt neu");
  assert.equal(recordVariantOutcome(twice, "rejected", { ...v5, contentRevision: 2 }, at).variantRefusal?.failures, 1, "ein geänderter Inhalt zählt neu");

  const created = recordVariantOutcome(twice, "created", v5, at);
  assert.equal(Object.hasOwn(created, "variantRefusal"), false);
  assert.equal(recordVariantOutcome(card, "created", v5, at), card, "ohne Vermerk bleibt die Karte unverändert");
});

test("die Sperre gilt nur, solange der Inhalt seine Revision behält; Tags ändern sie nicht", () => {
  const { note, cards } = createBasicNote("deck", "Frage", "Antwort");
  const refused = recordVariantOutcome(cards[0], "not_rephrasable", { promptVersion: "v5", contentRevision: note.contentRevision });
  assert.equal(activeVariantRefusal(note, refused), "not_rephrasable");
  const previous = { note, cards: [refused] };
  const edited = planNoteContentChange(previous, { ...note.content, fields: note.content.fields.map((field) => field.role === "prompt" ? { ...field, html: "Neue Frage" } : field) });
  assert.equal(activeVariantRefusal(edited.note, edited.keptCards[0]), null);
  const tagged = planNoteContentChange(previous, { ...note.content, tags: ["neu"] });
  assert.equal(activeVariantRefusal(tagged.note, tagged.keptCards[0]), "not_rephrasable");
});

test("Eine bearbeitete Lückentext-Variante braucht die Lücke der Karte mit derselben Lösung; die Antwort bleibt die der Karte", () => {
  const { note, cards } = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "cloze", front: "Die {{c1::Titanic}} sank 1912.", back: "" }) });
  const card = addCardVariant(cards[0], { front: "Im Jahr 1912 ging die {{c1::Titanic}} unter.", back: "Titanic" });
  const source = cardVariantSource(note, card);
  const edit = (front: string) => editVariantText(card, card.variants[0].id, { front, back: "egal" }, "2026-10-30T12:00:00.000Z", source);

  const edited = edit("<p>1912 sank die {{c1::Titanic}} im Nordatlantik.</p>");
  assert.equal(edited.variants[0].back, "Titanic");
  assert.throws(() => edit("1912 sank die {{c1::Lusitania}}."), /derselben Lösung/);
  assert.throws(() => edit("1912 sank die {{c2::Titanic}}."), /derselben Lösung/);
  assert.throws(() => edit("1912 sank die Titanic."), /derselben Lösung/);
});

test("reactivating a reported variant returns it to rotation with its feedback; outdated ones stay out; deleting leaves a tombstone", () => {
  const base = createBasicNote("deck", "Was ist ATP?", "Energieträger").cards[0];
  const card = addCardVariant(base, { front: "Wofür steht ATP?", back: "Energie" });
  const [variant] = card.variants;
  const reported = { ...card, variants: [{ ...variant, isActive: false, qualityStatus: "flagged" as const, feedback: [{ id: "feedback-1", type: "fachlich_falsch" as const, note: "", createdAt: "2026-10-12T09:00:00.000Z" }], revision: variant.revision + 1 }] };
  const reactivated = reactivateVariant(reported, variant.id).variants[0];
  assert.equal(reactivated.isActive, true);
  assert.equal(reactivated.qualityStatus, "active");
  assert.equal(reactivated.feedback.length, 1, "der Meldeverlauf bleibt");
  assert.equal(reactivated.revision, variant.revision + 2);

  const outdated = { ...reported, variants: reported.variants.map((entry) => ({ ...entry, meta: { ...entry.meta, outdated: true } })) };
  assert.equal(reactivateVariant(outdated, variant.id).variants[0].isActive, false);

  const deleted = deleteVariant(card, variant.id, "2026-10-12T10:00:00.000Z").variants[0];
  assert.equal(deleted.deletedAt, "2026-10-12T10:00:00.000Z");
  assert.equal(deleted.isActive, false);
});

test("Variantentext bearbeiten: eigene Formulierung, nicht leer, nicht doppelt; Ausschließen nimmt sie aus der Kette", () => {
  const { cards } = createBasicNote("deck", "Frage", "Antwort");
  const withVariants = addCardVariant(addCardVariant(cards[0], { front: "Variante A", back: "Antwort" }), { front: "Variante B", back: "Antwort" });
  const [first, second] = withVariants.variants;

  const edited = editVariantText(withVariants, first.id, { front: "Eigene Frage", back: "Antwort" }, "2026-10-30T12:00:00.000Z");
  const editedVariant = edited.variants.find((variant) => variant.id === first.id)!;
  assert.deepEqual([editedVariant.front, editedVariant.revision, isEditedVariant(editedVariant), isEditedVariant(second)], ["Eigene Frage", first.revision + 1, true, false]);
  assert.notEqual(editedVariant.contentHash, first.contentHash);
  assert.equal(editVariantText(edited, first.id, { front: "Eigene Frage", back: "Antwort" }), edited, "unverändert bleibt dieselbe Karte");
  assert.throws(() => editVariantText(withVariants, first.id, { front: " ", back: "Antwort" }), /braucht eine Frage und eine Antwort/);
  assert.throws(() => editVariantText(withVariants, first.id, { front: "Variante B", back: "Antwort" }), /schon/);

  const disabled = deactivateVariant(edited, second.id).variants.find((variant) => variant.id === second.id)!;
  assert.deepEqual([disabled.isActive, disabled.qualityStatus], [false, "disabled"]);
});
