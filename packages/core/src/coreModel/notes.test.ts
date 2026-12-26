import assert from "node:assert/strict";
import test from "node:test";
import type { Card, NoteContent, RevealPrompt } from "../coreTypes.ts";
import { addCardVariant, createCardVariant, getActiveVariants, replaceOutdatedVariants } from "./cards.ts";
import { createManualNoteContent } from "./creation.ts";
import { notePromptLabel } from "./noteContent.ts";
import { createBasicNote, createNote, duplicateNote, planImportedNoteUpdate, planNoteContentChange, planNoteDeletion, planNoteGraphContentChange, removeUnusedNoteMedia, shownMedia } from "./notes.ts";

const CREATED_AT = "2026-10-06T10:00:00.000Z";
const CHANGED_AT = "2026-10-06T11:00:00.000Z";

function content(interaction: NoteContent["interaction"], front = "Frage"): NoteContent {
  return {
    schemaVersion: 1,
    fields: [
      { id: "front", name: "Frage", role: "prompt", html: front },
      { id: "back", name: "Antwort", role: "answer", html: "Antwort" },
    ],
    interaction,
    speech: [],
    tags: [],
  };
}

function prompt(key: string, requires: RevealPrompt["requires"] = null): RevealPrompt {
  return { key, name: key, instruction: "", questionFieldIds: ["front"], answerFieldIds: ["back"], requires, typeInFieldId: null };
}

function reveal(reverse = false): NoteContent {
  return content({ kind: "reveal", prompts: [prompt("forward"), ...(reverse ? [{ ...prompt("reverse"), questionFieldIds: ["back"], answerFieldIds: ["front"] }] : [])] });
}

function cloze(text: string): NoteContent {
  return content({ kind: "cloze" }, text);
}

function create(value: unknown) {
  return createNote({ content: value, deckId: "deck-a", createdAt: CREATED_AT });
}

function keys(cards: Card[]) {
  return cards.map((card) => card.promptKey);
}

test("Erstellung validiert und bereinigt den Inhalt einmal für alle Karten", () => {
  const input = reveal(true);
  input.fields[0].html = '<b>Frage</b><script>alert(1)</script>';
  input.tags = ["Tag", "Tag"];
  const before = structuredClone(input);
  const { note, cards } = createNote({
    id: "note-import", content: input, deckId: "deck-a", createdAt: CREATED_AT,
    userId: "account", source: "anki-apkg", ankiGuid: "guid",
    noteTypeSourceId: "source", translator: { id: "basic", version: 1 },
  });
  assert.equal(note.id, "note-import");
  assert.equal(note.content.fields[0].html, "<b>Frage</b>");
  assert.deepEqual(note.content.tags, ["Tag"]);
  assert.equal(note.userId, "account");
  assert.equal(note.source, "anki-apkg");
  assert.equal(note.ankiGuid, "guid");
  assert.equal(note.noteTypeSourceId, "source");
  assert.deepEqual(note.translator, { id: "basic", version: 1 });
  assert.equal(note.marked, false);
  assert.equal(note.contentRevision, 1);
  assert.equal(note.importedContentRevision, 1);
  assert.equal(create(reveal()).note.importedContentRevision, null);
  assert.equal(note.revision, 1);
  assert.equal(note.createdAt, CREATED_AT);
  assert.equal(note.updatedAt, CREATED_AT);
  assert.equal(note.deletedAt, null);
  assert.equal(note.updatedByDeviceId, null);
  assert.deepEqual(keys(cards), ["forward", "reverse"]);
  assert.equal(new Set(cards.map((card) => card.id)).size, 2);
  for (const card of cards) {
    assert.match(card.id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal(card.noteId, note.id);
    assert.equal(card.deckId, "deck-a");
    assert.equal(card.ankiCardId, null);
    assert.equal(card.updatedByDeviceId, null);
    assert.equal(card.status, "active");
    assert.equal(card.ankiFlag, 0);
    assert.deepEqual(card.variants, []);
    assert.equal(card.study.state, "new");
    assert.equal(card.study.dueAt, CREATED_AT);
    assert.equal(card.study.reps, 0);
    assert.equal(card.study.stability, 0);
    assert.equal(card.study.difficulty, 5);
    assert.equal(card.study.extra.maturityBand, "new");
  }
  cards[0].study.reps = 5;
  cards[0].study.extra.maturityBand = "mature";
  assert.equal(cards[1].study.reps, 0);
  assert.equal(cards[1].study.extra.maturityBand, "new");
  assert.deepEqual(input, before);
});

test("Manuelle Inhalte erhalten frische Identitäten und keine Anki-Metadaten", () => {
  const first = create(reveal());
  const second = create(reveal());
  assert.notEqual(first.note.id, second.note.id);
  assert.notEqual(first.cards[0].id, second.cards[0].id);
  assert.equal(first.note.source, "manual");
  assert.equal(first.note.ankiGuid, null);
  assert.equal(first.note.noteTypeSourceId, null);
  assert.equal(first.note.translator, null);
});

test("Erstellung leitet bedingte Abfragen einschließlich Eintippen und leerer Rückrichtung ab", () => {
  const value = reveal(true);
  value.fields.push({ id: "flag", name: "Rückrichtung", role: "note", html: "" });
  assert.equal(value.interaction.kind, "reveal");
  if (value.interaction.kind !== "reveal") return;
  value.interaction.prompts[0].typeInFieldId = "back";
  value.interaction.prompts[1].requires = { mode: "all", fieldIds: ["flag"] };
  assert.deepEqual(keys(create(value).cards), ["forward"]);
  value.fields[2].html = "ja";
  assert.deepEqual(keys(create(value).cards), ["forward", "reverse"]);
  value.fields[1].html = "<br>&nbsp;";
  assert.deepEqual(keys(create(value).cards), ["forward"]);
});

test("Lücken mit Hinweisen, Mehrfachnummern, Verschachtelung, mehreren Feldern und Formeln ergeben eindeutige Karten", () => {
  const value = cloze("{{c1,2::Insulin::Hormon}} {{c4::außen {{c3::innen}}}} {{c1::}} ");
  value.fields.push({ id: "formula", name: "Formel", role: "prompt", html: "\\({{c5::x^2}} + {{c2::y::Hinweis: Wert}}\\)" });
  assert.deepEqual(keys(create(value).cards), ["cloze:1", "cloze:2", "cloze:3", "cloze:4", "cloze:5"]);
});

for (const mode of ["single", "multiple", "kprim"] as const) {
  test(`Auswahl ${mode} erzeugt genau eine planbare Karte`, () => {
    const options = [true, false, mode !== "single", false].map((correct, index) => ({ id: `o${index}`, html: `Aussage ${index}`, correct }));
    assert.deepEqual(keys(create(content({ kind: "choice", mode, options })).cards), ["choice"]);
  });
}

test("Bildverdeckung erzeugt eine Karte je Maskengruppe in beiden Verdeckungsmodi", () => {
  for (const mode of ["hide-all-guess-one", "hide-one-guess-one"] as const) {
    const masks = [2, 1, 2].map((ordinal, index) => ({
      id: `m${index}`, ordinal, alwaysOccluded: index === 2,
      shape: { kind: "rect" as const, left: 0, top: 0, width: 0.2, height: 0.2, angle: 0 },
    }));
    assert.deepEqual(keys(create(content({ kind: "image-occlusion", image: "bild.png", mode, masks })).cards), ["io:1", "io:2"]);
  }
});

test("Erstellung und Änderung weisen ungültige oder kartenlose Inhalte zurück", () => {
  assert.throws(() => create({}), /Version/);
  assert.throws(() => create(cloze("{{c1::offen")), /nicht geschlossene Lücke/);
  const previous = create(cloze("{{c1::eins}}"));
  const before = structuredClone(previous);
  assert.throws(() => planNoteContentChange(previous, cloze("Ohne Lücke"), CHANGED_AT), /keine Karte/);
  assert.throws(() => planNoteContentChange({ note: previous.note, cards: [] }, cloze("{{c1::eins}}"), CHANGED_AT), /keine Karte zugeordnet/);
  assert.deepEqual(previous, before);
});

for (const scenario of [
  { name: "Lücke hinzufügen", next: "{{c1::eins}} {{c2::zwei}} {{c3::drei}}", kept: ["cloze:1", "cloze:2"], added: ["cloze:3"], removed: [] },
  { name: "Lücke entfernen", next: "{{c1::eins}} zwei", kept: ["cloze:1"], added: [], removed: ["cloze:2"] },
  { name: "Lücke umnummerieren", next: "{{c1::eins}} {{c3::drei}}", kept: ["cloze:1"], added: ["cloze:3"], removed: ["cloze:2"] },
]) {
  test(`Änderungsplanung: ${scenario.name} bewahrt Lernstand und meldet entfallende Karten`, () => {
    const previous = create(cloze("{{c1::eins}} {{c2::zwei}}"));
    previous.note.contentRevision = 4;
    previous.note.marked = true;
    previous.cards[0].study.state = "review";
    previous.cards[0].study.reps = 12;
    previous.cards[0].study.stability = 33;
    previous.cards[0].study.extra.maturityBand = "mature";
    previous.cards[0].status = "suspended";
    previous.cards[0].ankiFlag = 3;
    previous.cards[0].ankiCardId = "anki-1";
    previous.cards[0].variants = [createCardVariant({ cardId: previous.cards[0].id, front: "Variante", back: "Antwort" })];
    previous.cards[1].deckId = "deck-b";
    const before = structuredClone(previous);
    const plan = planNoteContentChange(previous, cloze(scenario.next), CHANGED_AT);
    assert.equal(plan.changed, true);
    assert.deepEqual(keys(plan.keptCards), scenario.kept);
    assert.deepEqual(keys(plan.newCards), scenario.added);
    assert.deepEqual(keys(plan.removedCards), scenario.removed);
    for (const card of [...plan.keptCards, ...plan.removedCards]) {
      const old = previous.cards.find((candidate) => candidate.id === card.id)!;
      assert.deepEqual({ ...card, variants: old.variants, updatedAt: old.updatedAt }, old);
      assert.equal(card.deletedAt, null);
    }
    assert.equal(plan.keptCards[0].variants[0].meta.outdated, true, "der geänderte Lückentext macht die Varianten veraltet");
    for (const card of plan.newCards) {
      assert.equal(card.noteId, previous.note.id);
      assert.equal(card.deckId, "deck-a");
      assert.equal(card.study.state, "new");
      assert.equal(card.study.dueAt, CHANGED_AT);
      assert.ok(!previous.cards.some((old) => old.id === card.id));
    }
    assert.equal(plan.note.contentRevision, 5);
    assert.equal(plan.note.marked, true);
    assert.equal(plan.note.revision, previous.note.revision + 1);
    assert.equal(plan.note.updatedAt, CHANGED_AT);
    assert.equal(plan.note.createdAt, CREATED_AT);
    assert.deepEqual(previous, before);
  });
}

test("Eine geänderte Antwortoption macht die KI-Umformulierungen der Auswahlkarte veraltet", () => {
  const graph = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "single-choice", front: "Größter Ozean?", back: "", answerOptions: ["Pazifik", "Atlantik"], correctOptionIndices: [0] }) });
  const card = addCardVariant(graph.cards[0], { front: "Welches Weltmeer ist am größten?", back: "✓ Pazifik · ✗ Atlantik" });
  const content = structuredClone(graph.note.content);
  if (content.interaction.kind === "choice") content.interaction.options[1].html = "Indischer Ozean";
  const plan = planNoteContentChange({ note: graph.note, cards: [card] }, content, CHANGED_AT);
  assert.equal(plan.keptCards[0].variants[0].meta.outdated, true);
});

test("Eine geänderte Frage oder Antwort macht die KI-Umformulierungen genau dieser Karten veraltet", () => {
  const graph = createBasicNote("deck", "Was ist ATP?", "Energieträger", { reverse: true });
  const withVariants = {
    ...graph,
    cards: graph.cards.map((card) => addCardVariant(card, { front: `Umformulierung ${card.promptKey}`, back: "x", variantLevel: 2, qualityStatus: "active", isActive: true })),
  };
  const unchanged = planNoteContentChange(withVariants, withVariants.note.content);
  assert.deepEqual(unchanged.keptCards, withVariants.cards);

  const content = structuredClone(withVariants.note.content);
  content.fields.find((field) => field.id === "back")!.html = "Universeller Energieträger";
  content.tags = ["Bio"];
  const plan = planNoteContentChange(withVariants, content, "2026-10-09T10:00:00.000Z");
  for (const card of plan.keptCards) {
    const [variant] = card.variants;
    assert.equal(variant.isActive, false, card.promptKey);
    assert.equal(variant.meta.outdated, true);
    assert.equal(variant.revision, 2);
    assert.equal(getActiveVariants(card).length, 0);
  }

  const tagsOnly = structuredClone(withVariants.note.content);
  tagsOnly.tags = ["Bio"];
  assert.deepEqual(planNoteContentChange(withVariants, tagsOnly).keptCards, withVariants.cards);

  const regenerated = replaceOutdatedVariants(plan.keptCards[0], { front: "Neu", back: "x", variantLevel: 2, qualityStatus: "active", isActive: true }, "2026-10-09T11:00:00.000Z");
  assert.equal(regenerated.variants.filter((variant) => !variant.deletedAt).length, 1);
  assert.equal(getActiveVariants(regenerated)[0].front, "Neu");
});

test("Abfragen tragen kurze Namen für Editor und Bestätigungen", () => {
  const cloze = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "cloze", front: "{{c1::A}} {{c2::B}}", back: "" }) });
  assert.deepEqual(cloze.cards.map((card) => notePromptLabel(cloze.note.content, card.promptKey)), ["Lücke 1", "Lücke 2"]);
  const basic = createBasicNote("deck", "F", "A", { reverse: true });
  assert.deepEqual(basic.cards.map((card) => notePromptLabel(basic.note.content, card.promptKey)), ["Vorwärts", "Rückwärts"]);
  assert.equal(notePromptLabel(basic.note.content, "io:3"), "Maske 3");
});

test("Rückrichtung lässt sich zuschalten und wird beim Abschalten nur zur Entfernung vorgemerkt", () => {
  const previous = create(reveal());
  const enabled = planNoteContentChange(previous, reveal(true), CHANGED_AT);
  assert.deepEqual(keys(enabled.keptCards), ["forward"]);
  assert.deepEqual(keys(enabled.newCards), ["reverse"]);
  const disabled = planNoteContentChange({ note: enabled.note, cards: [...enabled.keptCards, ...enabled.newCards] }, reveal(), CHANGED_AT);
  assert.deepEqual(keys(disabled.removedCards), ["reverse"]);
  assert.equal(disabled.removedCards[0], enabled.newCards[0]);
});

test("Ein geleertes Bedingungsfeld entfernt nur die davon abhängige Abfrage", () => {
  const value = content({ kind: "reveal", prompts: [prompt("forward"), prompt("conditional", { mode: "any", fieldIds: ["back"] })] });
  const previous = create(value);
  const next = structuredClone(value);
  next.fields[1].html = "";
  const plan = planNoteContentChange(previous, next, CHANGED_AT);
  assert.deepEqual(keys(plan.keptCards), ["forward"]);
  assert.deepEqual(keys(plan.removedCards), ["conditional"]);
  assert.deepEqual(plan.newCards, []);
});

test("Formatierung und Abfragereihenfolge ändern keine Kartenidentität oder Lernstände", () => {
  const previous = create(reveal(true));
  const next = reveal(true);
  next.fields[0].html = "<b>Frage</b>";
  if (next.interaction.kind === "reveal") next.interaction.prompts.reverse();
  const plan = planNoteContentChange(previous, next, CHANGED_AT);
  assert.deepEqual(keys(plan.keptCards), ["reverse", "forward"]);
  assert.deepEqual(plan.keptCards, [...previous.cards].reverse());
  assert.deepEqual(plan.newCards, []);
  assert.deepEqual(plan.removedCards, []);
});

test("Löschplanung betrifft Inhalt und alle Geschwister mit einem Zeitstempel; Undo enthält den vollständigen vorherigen Zustand", () => {
  const previous = create(cloze("{{c1::eins}} {{c2::zwei}}"));
  previous.cards[1].deckId = "deck-b";
  previous.cards[1].status = "suspended";
  previous.cards[1].study.state = "review";
  previous.cards[1].study.reps = 8;
  previous.cards[1].variants = [createCardVariant({ cardId: previous.cards[1].id, front: "Variante", back: "Antwort" })];
  const before = structuredClone(previous);
  const plan = planNoteDeletion(previous.note, previous.cards, CHANGED_AT);
  assert.equal(plan.note.deletedAt, CHANGED_AT);
  assert.equal(plan.note.updatedAt, CHANGED_AT);
  assert.equal(plan.note.contentRevision, previous.note.contentRevision);
  assert.equal(plan.note.revision, previous.note.revision + 1);
  for (const card of plan.cards) {
    const old = previous.cards.find((candidate) => candidate.id === card.id)!;
    assert.deepEqual(card, { ...old, deletedAt: CHANGED_AT, updatedAt: CHANGED_AT, revision: old.revision + 1 });
  }
  assert.deepEqual(plan.undo, before);
  assert.deepEqual(previous, before);
});

test("Änderung und Löschung lehnen Karten eines fremden Inhalts ab", () => {
  const previous = create(reveal());
  const foreign = create(reveal());
  assert.throws(() => planNoteContentChange({ note: previous.note, cards: foreign.cards }, reveal(), CHANGED_AT), /anderen Inhalt/);
  assert.throws(() => planNoteDeletion(previous.note, [...previous.cards, ...foreign.cards], CHANGED_AT), /anderen Inhalt/);
});

test("Speichern ohne inhaltliche Änderung erhöht keine Revision und behält alle Karten", () => {
  const previous = create(reveal(true));
  const next = reveal(true);
  next.fields[0].html = "Frage<script>alert(1)</script>";
  next.tags = ["", ""];
  const before = structuredClone(previous);
  const plan = planNoteContentChange(JSON.parse(JSON.stringify(previous)), next, CHANGED_AT);
  assert.equal(plan.changed, false);
  assert.deepEqual(plan.note, before.note);
  assert.deepEqual(plan.keptCards, before.cards);
  assert.deepEqual(plan.newCards, []);
  assert.deepEqual(plan.removedCards, []);
  const reordered = { note: { ...previous.note, content: { tags: [], speech: [], interaction: previous.note.content.interaction, fields: previous.note.content.fields, schemaVersion: 1 } as typeof previous.note.content }, cards: previous.cards };
  assert.equal(planNoteContentChange(reordered, reveal(true), CHANGED_AT).changed, false);
});

test("Neue Karten landen unabhängig von der übergebenen Reihenfolge im Stapel der ersten bisherigen Abfrage", () => {
  const previous = create(cloze("{{c1::eins}} {{c2::zwei}}"));
  previous.cards[0].deckId = "deck-first";
  previous.cards[1].deckId = "deck-second";
  for (const cards of [previous.cards, [...previous.cards].reverse()]) {
    const plan = planNoteContentChange({ note: previous.note, cards }, cloze("{{c1::eins}} {{c2::zwei}} {{c3::drei}}"), CHANGED_AT);
    assert.deepEqual(plan.newCards.map((card) => card.deckId), ["deck-first"]);
  }
});

test("Änderung und Löschung lehnen doppelte Karten oder Abfrageschlüssel ab", () => {
  const previous = create(cloze("{{c1::eins}} {{c2::zwei}}"));
  const duplicateKey = [previous.cards[0], { ...previous.cards[1], promptKey: "cloze:1" }];
  assert.throws(() => planNoteContentChange({ note: previous.note, cards: duplicateKey }, cloze("{{c1::eins}}"), CHANGED_AT), /Abfrageschlüssel ist mehrfach/);
  assert.throws(() => planNoteDeletion(previous.note, [...previous.cards, previous.cards[0]], CHANGED_AT), /mehrfach übergeben/);
});

test("Änderungsplanung lehnt gelöschte Inhalte und Karten ab", () => {
  const previous = create(cloze("{{c1::eins}} {{c2::zwei}}"));
  const deleted = planNoteDeletion(previous.note, previous.cards, CHANGED_AT);
  assert.throws(() => planNoteContentChange(deleted, cloze("{{c1::eins}}"), CHANGED_AT), /Gelöschte/);
  const oneDeleted = [previous.cards[0], { ...previous.cards[1], deletedAt: CHANGED_AT }];
  assert.throws(() => planNoteContentChange({ note: previous.note, cards: oneDeleted }, cloze("{{c1::eins}}"), CHANGED_AT), /Gelöschte/);
});

test("only unreferenced media can be removed, without a content change", () => {
  const graph = createBasicNote("deck", '<img src="herz.png">', "Antwort");
  const note = { ...graph.note, media: { "herz.png": "a".repeat(40), "alt.png": "b".repeat(40) } };
  const cleaned = removeUnusedNoteMedia(note, ["herz.png", "alt.png"], CHANGED_AT);
  assert.deepEqual(cleaned.media, { "herz.png": "a".repeat(40) });
  assert.equal(cleaned.revision, note.revision + 1);
  assert.equal(cleaned.contentRevision, note.contentRevision);
  assert.equal(removeUnusedNoteMedia(cleaned, ["herz.png"], CHANGED_AT), cleaned);
});

test("Vorlagenmedien mit `_` bleiben beim Bearbeiten, Duplizieren und Bereinigen, auch ohne Nennung im Feld", () => {
  const font = { "_schrift.woff2": "c".repeat(40) };
  const graph = createNote({ content: createBasicNote("deck", "Frage", "Antwort").note.content, deckId: "deck", layoutMedia: font, createdAt: CREATED_AT });
  assert.deepEqual(graph.note.media, font);
  const edited = planNoteContentChange(graph, { ...graph.note.content, fields: graph.note.content.fields.map((field) => ({ ...field, html: `${field.html}!` })) }, CHANGED_AT);
  assert.deepEqual(edited.note.media, font);
  assert.deepEqual(duplicateNote(graph.note, graph.cards, CHANGED_AT).note.media, font);
  assert.equal(removeUnusedNoteMedia(graph.note, ["_schrift.woff2"], CHANGED_AT), graph.note);
});

test("Dateien der Vorlage kommen vom Notiztyp, bei älteren Importen von der Notiz, und nur zu Inhalten, die ihre Vorlage zeigen", () => {
  const note = { media: { "herz.png": "a1", "_logo.png": "b1" }, noteTypeSourceId: "typ", translator: { id: "generic", version: 1 } };
  const source = { id: "typ", media: { "_logo.png": "b2", "_a.woff2": "c1" } };
  assert.deepEqual(shownMedia(note, source), { "herz.png": "a1", "_logo.png": "b2", "_a.woff2": "c1" });
  assert.equal(shownMedia(note, { id: "typ" }), note.media, "Import vor dem Verzeichnis");
  assert.equal(shownMedia(note, null), note.media);
  assert.equal(shownMedia({ ...note, translator: { id: "anki-basic", version: 1 } }, source), note.media);
  assert.equal(shownMedia({ ...note, noteTypeSourceId: "anderer" }, source), note.media);
});

test("ein Reimport nach dem Umzug der Vorlagendateien nimmt sie einem unbearbeiteten Inhalt ab und lässt sie einem bearbeiteten", () => {
  const existing = { ...createNote({ content: createBasicNote("deck", "Frage", "Antwort").note.content, deckId: "deck", source: "anki-apkg", noteTypeSourceId: "typ", layoutMedia: { "_logo.png": "b1" }, createdAt: CREATED_AT }).note };
  const incoming = createNote({ content: createBasicNote("deck", "Neue Frage", "Antwort").note.content, deckId: "deck", source: "anki-apkg", noteTypeSourceId: "typ", createdAt: CHANGED_AT }).note;
  const media = (note: typeof existing) => {
    const plan = planImportedNoteUpdate(note, incoming, "typ", CHANGED_AT);
    return plan.status === "update" ? plan.note.media : null;
  };
  assert.deepEqual(media(existing), {});
  assert.deepEqual(media({ ...existing, contentRevision: 2 }), { "_logo.png": "b1" });
});

test("eine Inhaltsänderung löscht entfallene Karten nur nach ihrer Regel", () => {
  const graph = create(cloze("{{c1::A}} {{c2::B}}"));
  const studied = { ...graph, cards: graph.cards.map((card) => card.promptKey === "cloze:2" ? { ...card, study: { ...card.study, reps: 1, state: "review" as const } } : card) };
  const fewer = cloze("{{c1::A}} B");

  const deleted = planNoteGraphContentChange(studied, fewer, "delete", CHANGED_AT);
  assert.equal(deleted.status, "changed");
  assert.equal(deleted.status === "changed" && deleted.next.cards.find((card) => card.promptKey === "cloze:2")?.deletedAt, CHANGED_AT);
  assert.deepEqual(planNoteGraphContentChange(studied, fewer, "keepStudied", CHANGED_AT), { status: "kept" }, "eine gelernte Karte geht nicht unbestätigt verloren");
  assert.equal(planNoteGraphContentChange(graph, fewer, "keepStudied", CHANGED_AT).status, "changed", "eine neue Karte darf gehen");
  assert.deepEqual(planNoteGraphContentChange(graph, fewer, "skip", CHANGED_AT), { status: "kept" });
  assert.deepEqual(planNoteGraphContentChange(graph, graph.note.content, "skip", CHANGED_AT), { status: "unchanged" });
});

test("ein Reimport ersetzt nur unbearbeitete Inhalte und übergeht ältere Notizen", () => {
  const imported = { ...create(reveal()).note, importedContentRevision: 1, importedTags: [], importedAnkiModifiedAt: CREATED_AT };
  const incoming = { ...create(content({ kind: "reveal", prompts: [prompt("forward")] }, "Neue Frage")).note, importedAnkiModifiedAt: CHANGED_AT };

  const replaced = planImportedNoteUpdate(imported, incoming, imported.noteTypeSourceId, CHANGED_AT);
  assert.equal(replaced.status === "update" && replaced.note.contentRevision, imported.contentRevision + 1);
  assert.equal(replaced.status === "update" && replaced.note.importedContentRevision, imported.contentRevision + 1);
  const edited = { ...imported, contentRevision: 2 };
  const kept = planImportedNoteUpdate(edited, incoming, imported.noteTypeSourceId, CHANGED_AT);
  assert.equal(kept.status === "update" && kept.locallyEdited, true);
  assert.equal(kept.status === "update" && kept.note.contentRevision, 2, "eine lokale Bearbeitung bleibt");
  const template = { "_logo.png": "a".repeat(40) };
  for (const note of [imported, edited]) {
    const completed = planImportedNoteUpdate(note, { ...imported, media: { ...imported.media, ...template } }, imported.noteTypeSourceId, CHANGED_AT);
    assert.deepEqual(completed.status === "update" && [completed.note.media["_logo.png"], completed.note.contentRevision], [template["_logo.png"], note.contentRevision], "fehlende Vorlagenbilder kommen nach");
  }
  assert.deepEqual(planImportedNoteUpdate({ ...imported, importedAnkiModifiedAt: CHANGED_AT }, { ...incoming, importedAnkiModifiedAt: CREATED_AT }, imported.noteTypeSourceId, CHANGED_AT), { status: "older" });
});
