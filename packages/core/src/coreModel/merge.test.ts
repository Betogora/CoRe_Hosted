import assert from "node:assert/strict";
import test from "node:test";
import type { Note, NoteContent } from "../coreTypes.ts";
import { changedFields, mergeEntity, mergeText, withMergeTexts } from "./merge.ts";
import { createCoreDeck } from "./decks.ts";
import { createBasicNote, createNote } from "./notes.ts";

const basic = () => createBasicNote("deck", "Frage", "Antwort");
const withText = (note: Note, role: "prompt" | "answer", html: string): Note => ({
  ...note, contentRevision: note.contentRevision + 1, revision: note.revision + 1,
  content: { ...note.content, fields: note.content.fields.map((field) => field.role === role ? { ...field, html } : field) },
});
const html = (note: Note, role: string) => note.content.fields.find((field) => field.role === role)?.html;
const merge = (before: Note, local: Note, remote: Note, localIsNewer = true) => mergeEntity("notes", { base: changedFields("notes", before, local), local, remote, localIsNewer });

test("Änderungen an verschiedenen Feldern, Schlagwörtern und Markierung kommen zusammen", () => {
  const { note } = basic();
  const before: Note = { ...note, content: { ...note.content, tags: ["alt", "bleibt"] } };
  const edited = withText(before, "prompt", "Neue Frage");
  const local: Note = { ...edited, marked: true, content: { ...edited.content, tags: ["bleibt", "hier"] } };
  const other = withText(before, "answer", "Neue Antwort");
  const remote: Note = { ...other, content: { ...other.content, tags: ["alt", "bleibt", "dort"] } };
  const { merged, shelved } = merge(before, local, remote, false);
  assert.equal(html(merged, "prompt"), "Neue Frage");
  assert.equal(html(merged, "answer"), "Neue Antwort");
  assert.deepEqual(merged.content.tags, ["bleibt", "dort", "hier"]);
  assert.equal(merged.marked, true);
  assert.equal(merged.contentRevision, 3);
  assert.deepEqual(shelved, []);
});

test("nur derselbe zweimal geänderte Text bleibt zur Entscheidung liegen", () => {
  const { note } = basic();
  const local = withText(note, "prompt", "Von hier");
  const remote = withText(note, "prompt", "Von dort");
  const { merged, shelved } = merge(note, local, remote);
  const field = `field:${note.content.fields.find((candidate) => candidate.role === "prompt")!.id}`;
  assert.equal(html(merged, "prompt"), "Von dort");
  assert.deepEqual(shelved, [{ field, text: "Von hier" }]);
  assert.deepEqual(merge(note, local, withText(note, "prompt", "Von hier")).shelved, []);
  assert.equal(mergeText({ table: "notes", content: merged.content }, field)?.text, "Von dort");
  assert.equal(withMergeTexts(merged.content, new Map([[field, "Von hier"]])).fields.find((candidate) => `field:${candidate.id}` === field)?.html, "Von hier");
});

test("ein bearbeitetes Feld bleibt, auch wenn das andere Gerät es entfernt hat", () => {
  const { note } = basic();
  const extra: Note = { ...note, content: { ...note.content, fields: [...note.content.fields, { id: "extra", name: "Zusatz", role: "extra", html: "alt" }] } };
  const editExtra: Note = { ...extra, contentRevision: 2, content: { ...extra.content, fields: extra.content.fields.map((field) => field.id === "extra" ? { ...field, html: "neu" } : field) } };
  const removed: Note = { ...note, contentRevision: 2 };
  for (const [local, remote] of [[editExtra, removed], [removed, editExtra]]) {
    const { merged, shelved } = merge(extra, local, remote);
    assert.equal(merged.content.fields.find((field) => field.id === "extra")?.html, "neu");
    assert.deepEqual(shelved, []);
  }
  assert.equal(merge(extra, removed, { ...extra, marked: true }).merged.content.fields.some((field) => field.id === "extra"), false);
});

test("neue Felder beider Geräte stehen nebeneinander", () => {
  const { note } = basic();
  const add = (id: string, name: string): Note => ({ ...note, contentRevision: 2, content: { ...note.content, fields: [...note.content.fields, { id, name, role: "extra", html: id }] } });
  for (const localIsNewer of [true, false]) {
    const { merged } = merge(note, add("hier", "Quelle"), add("dort", "Quelle"), localIsNewer);
    assert.deepEqual(new Set(merged.content.fields.slice(2).map((field) => field.html)), new Set(["hier", "dort"]));
    assert.equal(new Set(merged.content.fields.map((field) => field.name)).size, 4);
  }
});

test("eine zurückgenommene Löschung bringt den eigenen Text mit, außer der Inhalt lebt anderswo schon wieder", () => {
  const { note } = basic();
  const mine = withText(note, "prompt", "Vor der Löschung getippt");
  const deleted: Note = { ...mine, deletedAt: "2026-12-23T10:00:00.000Z" };
  const stillGone = merge(deleted, mine, { ...note, deletedAt: "2026-12-23T10:00:00.000Z" });
  assert.equal(html(stillGone.merged, "prompt"), "Vor der Löschung getippt");
  assert.deepEqual(stillGone.shelved, []);

  const back = merge(deleted, mine, withText(note, "prompt", "Von dort"));
  assert.equal(html(back.merged, "prompt"), "Von dort");
  assert.deepEqual(back.shelved.map((shelved) => shelved.text), ["Vor der Löschung getippt"]);
});

test("Antwortoptionen kommen zusammen, ohne eine zweite richtige Antwort zu erzeugen", () => {
  const content = (options: Array<[string, string, boolean]>): NoteContent => ({
    schemaVersion: 1, fields: [{ id: "frage", name: "Frage", role: "prompt", html: "Frage" }], speech: [], tags: [],
    interaction: { kind: "choice", mode: "single", options: options.map(([id, text, correct]) => ({ id, html: text, correct })) },
  });
  const { note } = createNote({ deckId: "deck", content: content([["a", "A", true], ["b", "B", false], ["c", "C", false]]) });
  const local: Note = { ...note, content: content([["a", "A neu", true], ["b", "B", false], ["c", "C", false]]) };
  const remote: Note = { ...note, content: content([["b", "B", true], ["c", "C neu", false]]) };
  const { merged } = merge(note, local, remote);
  assert.ok(merged.content.interaction.kind === "choice");
  assert.deepEqual(merged.content.interaction.options.map(({ id, html: text, correct }) => [id, text, correct]), [["b", "B", true], ["c", "C neu", false], ["a", "A neu", false]]);
});

test("ein bearbeiteter Text, dessen Platz die andere Fassung nicht mehr hat, bleibt in einem eigenen Feld", () => {
  const { note } = createNote({ deckId: "deck", content: {
    schemaVersion: 1, fields: [{ id: "frage", name: "Frage", role: "prompt", html: "Frage" }, { id: "antwort", name: "Antwort", role: "answer", html: "A" }], speech: [], tags: [],
    interaction: { kind: "choice", mode: "single", options: [{ id: "a", html: "A", correct: true }, { id: "b", html: "B", correct: false }] },
  } });
  const { interaction } = note.content;
  assert.ok(interaction.kind === "choice");
  const local: Note = { ...note, content: { ...note.content, interaction: { ...interaction, options: [{ id: "a", html: "A mit Begründung", correct: true }, interaction.options[1]] } } };
  const remote: Note = { ...note, content: { ...note.content, interaction: basic().note.content.interaction, fields: basic().note.content.fields } };
  const { merged, shelved } = merge(note, local, remote, false);
  assert.equal(merged.content.interaction.kind, "reveal");
  assert.deepEqual(merged.content.fields.slice(2).map(({ name, role, html: text }) => [name, role, text]), [["Weitere Fassung", "extra", "A mit Begründung"]]);
  assert.deepEqual(shelved, []);
});

test("das Bild einer beiseitegelegten Fassung bleibt beim Inhalt, bis entschieden ist", () => {
  const { note } = basic();
  const local: Note = { ...withText(note, "prompt", 'Mit Bild <img src="skizze.png">'), media: { "skizze.png": "a".repeat(40) } };
  const { merged, shelved } = merge(note, local, withText(note, "prompt", "Von dort"));
  assert.equal(shelved.length, 1);
  assert.deepEqual(merged.media, { "skizze.png": "a".repeat(40) });
});

test("ein auf einem Gerät bearbeiteter Import bleibt nach einem Reimport des anderen als bearbeitet erkennbar", () => {
  const { note } = basic();
  const imported: Note = { ...note, source: "anki-apkg", importedContentRevision: 1, importedTags: [] };
  const edited = withText(imported, "prompt", "Von Hand");
  const reimported: Note = { ...withText(imported, "answer", "Aus Anki"), importedContentRevision: 2 };
  for (const [local, remote] of [[edited, reimported], [reimported, edited]]) {
    const { merged } = merge(imported, local, remote);
    assert.equal(html(merged, "prompt"), "Von Hand");
    assert.equal(html(merged, "answer"), "Aus Anki");
    assert.ok(merged.contentRevision > merged.importedContentRevision!);
  }
});

test("Stapeleinstellungen kommen je Einstellung zusammen, bei derselben gilt die letzte Änderung", () => {
  const { cards: _cards, reviewEvents: _events, ...deck } = createCoreDeck({ ownerId: "user", name: "Stapel" });
  const change = (name: string, settings: object) => ({ ...deck, name, deckSettings: { ...deck.deckSettings, ...settings } });
  const local = change("Hier", { appearance: { icon: "book" } });
  const remote = change("Dort", { newCardsPerDay: 7 });
  const result = (localIsNewer: boolean) => mergeEntity("decks", { base: changedFields("decks", deck, local), local, remote, localIsNewer }).merged;
  assert.equal(result(true).name, "Hier");
  assert.equal(result(false).name, "Dort");
  assert.deepEqual(result(false).deckSettings, { ...deck.deckSettings, appearance: { icon: "book" }, newCardsPerDay: 7 });
});

test("eine noch nicht gespeicherte Ton-Einstellung zählt als aus und überschreibt kein Einschalten auf einem anderen Gerät", () => {
  const deck = createCoreDeck({ name: "Stapel" });
  const { autoplaySounds: _, ...storedSettings } = deck.deckSettings;
  const stored = { ...deck, deckSettings: storedSettings as typeof deck.deckSettings };
  const on = { ...deck, deckSettings: { ...deck.deckSettings, autoplaySounds: true } };
  const setting = "setting:autoplaySounds";
  assert.deepEqual(changedFields("decks", stored, deck), {});
  assert.deepEqual(changedFields("decks", deck, stored), {});

  const appearance = { ...deck.deckSettings.appearance, iconColor: "#123456" };
  const local = { ...deck, deckSettings: { ...deck.deckSettings, appearance, newCardsPerDay: 7 } };
  const base = changedFields("decks", stored, local);
  assert.deepEqual(Object.keys(base).sort(), ["setting:appearance", "setting:newCardsPerDay"]);
  const { merged } = mergeEntity("decks", { base, local, remote: on, localIsNewer: true });
  assert.deepEqual(merged.deckSettings, { ...local.deckSettings, autoplaySounds: true });

  const turnedOn = changedFields("decks", stored, on);
  assert.deepEqual(turnedOn, { [setting]: false });
  assert.equal(mergeEntity("decks", { base: turnedOn, local: on, remote: stored, localIsNewer: false }).merged.deckSettings.autoplaySounds, true);

  const turnedOff = changedFields("decks", on, deck);
  assert.deepEqual(turnedOff, { [setting]: true });
  assert.equal(mergeEntity("decks", { base: turnedOff, local: deck, remote: { ...on, name: "Dort" }, localIsNewer: false }).merged.deckSettings.autoplaySounds, false);
});
