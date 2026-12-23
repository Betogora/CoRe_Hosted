import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { addCardVariant, createBasicNote, createCoreDeck, createNote, deriveNotePromptKeys, editVariantText, planCardBatchEdit, planNoteDeletion, planNoteGraphContentChange, planNoteRestore, setNoteReverse, type CardBatchEdit } from "#core/coreModel.ts";
import type { Card, Deck, NoteContent, ReviewEvent } from "#core/coreTypes.ts";
import { answerVariant } from "#core/reviewService.ts";
import type { NoteGraph } from "#core/workspaceReplica.ts";
import { patchAccountCloudProfile } from "#data/cloudRepository.ts";
import type { ProfilePatch } from "#data/profileIntegrity.ts";
import { ContentNotLoaded, openCloudAccount, withText, type CloudDevice } from "../support/cloudDevice.ts";

async function twoDevices() {
  const account = await openCloudAccount();
  const [a, b] = [await account.openDevice("a"), await account.openDevice("b")];
  const deck = createCoreDeck({ name: "Erdkunde", source: "manual" });
  a.repository.saveDeckMetadata([deck]);
  const { note, cards } = createBasicNote(deck.id, "Hauptstadt von Australien?", "Sydney");
  await a.repository.saveNoteGraphs([{ previous: null, next: { note, cards } }]);
  await a.sync();
  await b.sync();
  return { ...account, a, b, deck, note, cardId: cards[0].id };
}

const deckOf = (device: CloudDevice, id: string) => device.repository.getShellState().decks.find((deck: Deck) => deck.id === id);
const textOf = (graph: NoteGraph, fieldId: string) => graph.note.content.fields.find((field) => field.id === fieldId)?.html;

async function edit(device: CloudDevice, noteId: string, change: (content: NoteContent) => NoteContent) {
  const graph = await device.graph(noteId);
  const plan = planNoteGraphContentChange(graph, change(graph.note.content), "delete");
  assert.ok(plan.status === "changed");
  await device.repository.saveNoteGraphs([{ previous: graph, next: plan.next }]);
}
const editText = (device: CloudDevice, noteId: string, fieldId: string, html: string) => edit(device, noteId, (content) => withText(content, fieldId, html));

async function editCard(device: CloudDevice, cardId: string, change: CardBatchEdit) {
  const [body] = await device.hydration.openCards([cardId]);
  const graph = await device.graph(body!.note.id);
  await device.repository.saveNoteGraphs(planCardBatchEdit([graph], new Set([cardId]), change).changes);
}

async function deleteNote(device: CloudDevice, noteId: string) {
  const graph = await device.graph(noteId);
  const { note, cards, undo } = planNoteDeletion(graph.note, graph.cards);
  await device.repository.saveNoteGraphs([{ previous: graph, next: { note, cards } }]);
  return () => device.repository.saveNoteGraphs([{ previous: { note, cards }, next: planNoteRestore(undo, { note, cards }) }]);
}

async function answer(device: CloudDevice, cardId: string, rating: "good" | "again" = "good", at = new Date().toISOString()) {
  const [body] = await device.hydration.openCards([cardId]);
  const deck = deckOf(device, body!.card.deckId)!;
  const result = answerVariant({ ...deck, cards: [body!.card], reviewEvents: [] }, cardId, null, rating, { now: at, responseTimeMs: 1200 });
  device.repository.recordReview(result as never);
  await device.repository.flush();
  return { result, takeBack: async () => { device.repository.undoReview(result as never, body!.card); await device.repository.flush(); } };
}

/** The cloud's rows and local writes spell the same instant differently, only a loaded row names its owner and last device, and a card edited here also counts its variants' changes. */
const comparable = (value: unknown) => JSON.parse(JSON.stringify(value), (key, entry) => ["updatedByDeviceId", "userId", "ownerId"].includes(key) ? undefined
  : key === "card" ? { ...entry, updatedAt: null }
  : typeof entry === "string" && /^\d{4}-\d\d-\d\dT/.test(entry) ? Date.parse(entry) : entry);

/** Both devices hold what the cloud holds, and nothing waits or asks. */
async function assertSettled({ a, b }: { a: CloudDevice; b: CloudDevice }, conflicts = 0) {
  for (const device of [a, b, a, b]) await device.sync();
  assert.equal(a.engine.pendingCount() + b.engine.pendingCount(), 0, "nichts wartet");
  assert.deepEqual(comparable(await a.cards()), comparable(await b.cards()), "beide Geräte zeigen denselben Stand");
  assert.deepEqual(comparable(a.repository.getShellState().decks), comparable(b.repository.getShellState().decks));
  for (const device of [a, b]) assert.equal((await device.engine.listConflicts()).length, conflicts);
}

test("verschiedene Felder und Schlagwörter kommen zusammen, ohne zu fragen", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  await edit(a, note.id, (content) => ({ ...withText(content, "back", "Canberra"), tags: ["Ozeanien"] }));
  await edit(b, note.id, (content) => ({ ...withText(content, "front", "Wie heißt Australiens Hauptstadt?"), tags: ["Städte"] }));
  await assertSettled(account);
  const graph = await a.graph(note.id);
  assert.deepEqual([textOf(graph, "front"), textOf(graph, "back")], ["Wie heißt Australiens Hauptstadt?", "Canberra"]);
  assert.deepEqual([...graph.note.content.tags].sort(), ["Ozeanien", "Städte"]);
});

test("Flagge, Stapelplatz und Einstellungen: die letzte Änderung gilt, Verschiedenes kommt zusammen", async () => {
  const account = await twoDevices();
  const { a, b, deck, cardId } = account;
  const [first, second] = ["Ozeanien", "Asien"].map((name) => createCoreDeck({ name, source: "manual" }));
  a.repository.saveDeckMetadata([first, second]);
  await a.sync();
  await b.sync();

  await editCard(a, cardId, { kind: "flag", flag: 1 });
  await editCard(a, cardId, { kind: "deck", deckId: first.id });
  a.repository.updateDeckSettings(deck.id, { variantThresholdDays: 60, maxActiveVariantsPerCard: 3 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await editCard(b, cardId, { kind: "deck", deckId: second.id });
  b.repository.updateDeckSettings(deck.id, { variantThresholdDays: 30 });
  b.repository.saveDeckMetadata([{ ...deckOf(b, deck.id)!, name: "Geographie", updatedAt: new Date().toISOString() }]);
  // The later change arrives first.
  await b.sync();
  await assertSettled(account);
  const [{ card }] = await a.cards();
  assert.deepEqual([card.ankiFlag, card.deckId], [1, second.id]);
  const merged = deckOf(a, deck.id)!;
  assert.deepEqual([merged.name, merged.deckSettings.variantThresholdDays, merged.deckSettings.maxActiveVariantsPerCard], ["Geographie", 30, 3]);
});

test("derselbe Text zweimal geändert: der erste gilt, der andere wartet auf eine Entscheidung und gewinnt auf Wunsch", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  await editText(a, note.id, "back", "Canberra");
  await editText(b, note.id, "back", "Melbourne");
  await assertSettled(account, 1);
  assert.equal(textOf(await b.graph(note.id), "back"), "Canberra");
  const [conflict] = await a.engine.listConflicts();
  assert.deepEqual(conflict.fields.map(({ label, localText, remoteText }: Record<string, string>) => [label, localText, remoteText]), [["Rückseite", "Melbourne", "Canberra"]]);
  assert.equal(a.repository.getSyncConflictCardIds().size, 1);

  assert.equal((await a.engine.resolveConflicts([conflict.id], { action: "ignore" })).conflicts[0].status, "ignored");
  assert.equal((await b.engine.listConflicts())[0].status, "ignored");
  await a.engine.resolveConflicts([conflict.id], { action: "reopen" });
  assert.deepEqual((await a.engine.resolveConflicts([conflict.id], { action: "keep-local" })).conflicts, []);
  await assertSettled(account);
  assert.equal(textOf(await b.graph(note.id), "back"), "Melbourne");
});

test("zwei gleiche Änderungen und eine verworfene Fassung hinterlassen keine Frage", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  for (const device of [a, b]) await editText(device, note.id, "back", "Canberra");
  await assertSettled(account);
  await editText(a, note.id, "front", "Eins");
  await editText(b, note.id, "front", "Zwei");
  await assertSettled(account, 1);
  const [conflict] = await b.engine.listConflicts();
  await b.engine.resolveConflicts([conflict.id], { action: "keep-remote" });
  await assertSettled(account);
  assert.equal(textOf(await a.graph(note.id), "front"), "Eins");
});

test("eine bearbeitete Karte bleibt, wenn ein anderes Gerät sie löscht, gleich wer zuerst synchronisiert", async () => {
  for (const deletionFirst of [true, false]) for (const wholeDeck of [true, false]) {
    const account = await twoDevices();
    const { a, b, deck, note, cardId } = account;
    await answer(b, cardId);
    await b.sync();
    await a.sync();
    if (wholeDeck) await a.repository.deleteDeckTree(deck.id);
    else await deleteNote(a, note.id);
    await editText(b, note.id, "back", "Canberra");
    await (deletionFirst ? a : b).sync();
    await assertSettled(account);
    const kept = await a.cards();
    assert.deepEqual(kept.map((body) => body.card.id), [cardId], `Löschung zuerst: ${deletionFirst}, ganzer Stapel: ${wholeDeck}`);
    assert.equal(kept[0].card.study.reps, 1, "mit ihrem Lernstand");
    assert.equal(textOf(await a.graph(note.id), "back"), "Canberra");
    assert.ok(deckOf(a, deck.id), "ihr Stapel bleibt mit");
  }
});

test("eine vor dem Abgleich entfernte und wieder angelegte Karte behält Anlagedatum und Lernstand", async () => {
  for (const answered of [true, false]) {
    const account = await twoDevices();
    const { a, b, note, cardId } = account;
    await edit(a, note.id, (content) => setNoteReverse(content, true));
    const reverse = (await a.graph(note.id)).cards.find((card) => card.id !== cardId)!;
    if (answered) await answer(a, reverse.id);
    await a.sync();
    await b.sync();
    for (const enabled of [false, true]) await edit(b, note.id, (content) => setNoteReverse(content, enabled));
    await assertSettled(account);
    const kept = (await b.graph(note.id)).cards.find((card) => card.id === reverse.id)!;
    assert.deepEqual([Date.parse(kept.createdAt), kept.study.reps], [Date.parse(reverse.createdAt), Number(answered)]);
  }
});

test("löschen zwei Geräte je eine Karte eines Inhalts, bleibt nur der bearbeitete", async () => {
  for (const deletionFirst of [true, false]) for (const edited of [true, false]) {
    const account = await twoDevices();
    const { a, b, deck, note, cardId } = account;
    const other = createCoreDeck({ name: "Ozeanien", source: "manual" });
    a.repository.saveDeckMetadata([other]);
    await edit(a, note.id, (content) => setNoteReverse(content, true));
    const reverse = (await a.graph(note.id)).cards.find((card) => card.id !== cardId)!;
    await editCard(a, reverse.id, { kind: "deck", deckId: other.id });
    await a.sync();
    await b.sync();
    await a.repository.deleteDeckTree(deck.id);
    if (edited) await editText(b, note.id, "back", "Canberra");
    await b.repository.deleteDeckTree(other.id);
    await (deletionFirst ? a : b).sync();
    await assertSettled(account);
    assert.deepEqual((await a.cards()).map(({ card, note: { content } }) => [card.id, content.fields[1].html]), edited ? [[cardId, "Canberra"]] : [], `Löschung zuerst: ${deletionFirst}`);
  }
});

test("eine Bewertung hält eine gelöschte Karte nicht zurück, zählt aber", async () => {
  const account = await twoDevices();
  const { a, b, note, cardId, userId } = account;
  await deleteNote(a, note.id);
  await answer(b, cardId);
  await a.sync();
  await assertSettled(account);
  assert.deepEqual(await b.cards(), []);
  const { count } = await a.client.from("review_events").select("id", { count: "exact", head: true }).eq("user_id", userId);
  assert.equal(count, 1);
});

test("eine unberührte gelöschte Karte bleibt weg, und Rückgängig bringt sie mit dem neueren Lernstand zurück", async () => {
  const account = await twoDevices();
  const { a, b, note, cardId } = account;
  const restore = await deleteNote(a, note.id);
  await answer(b, cardId);
  await b.sync();
  await a.sync();
  await b.sync();
  assert.deepEqual(await b.cards(), []);
  await restore();
  await assertSettled(account);
  const [{ card }] = await a.cards();
  assert.deepEqual([card.id, card.study.reps], [cardId, 1], "die Bewertung des anderen Geräts kam nach dem Löschen und vor dem Rückgängig");
});

test("Rückgängig einer Löschung überschreibt keine Bearbeitung, die den Inhalt inzwischen zurückgebracht hat", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  await editText(a, note.id, "back", "Perth");
  const restore = await deleteNote(a, note.id);
  await editText(b, note.id, "back", "Canberra");
  await a.sync();
  await b.sync();
  await restore();
  await assertSettled(account, 1);
  assert.equal(textOf(await a.graph(note.id), "back"), "Canberra");
  const [conflict] = await a.engine.listConflicts();
  assert.deepEqual(conflict.fields.map((field: { localText: string }) => field.localText), ["Perth"], "die eigene Fassung wartet auf eine Entscheidung");
});

test("Bewertungen und Bearbeitungen verschiedener Geräte stören sich nicht; die spätere Antwort bestimmt den Lernstand", async () => {
  const account = await twoDevices();
  const { a, b, note, cardId } = account;
  await answer(a, cardId, "good", "2026-12-20T08:00:00.000Z");
  await answer(b, cardId, "again", "2026-12-20T09:00:00.000Z");
  await editText(b, note.id, "back", "Canberra");
  await b.sync();
  await assertSettled(account);
  const [{ card }] = await a.cards();
  assert.equal(card.study.lastRating, "again");
  const { count } = await a.client.from("review_events").select("id", { count: "exact", head: true });
  assert.equal(count, 2);
});

test("Zurückstellen lässt eine Bewertung des anderen Geräts gelten, gleich wer zuerst synchronisiert", async () => {
  for (const answerFirst of [true, false]) {
    const account = await twoDevices();
    const { a, b, cardId } = account;
    await answer(a, cardId, "good", "2026-12-20T08:00:00.000Z");
    await b.hydration.openCards([cardId]);
    await b.repository.buryCards([cardId], true, "2026-12-20T09:00:00.000Z");
    await (answerFirst ? a : b).sync();
    await assertSettled(account);
    const [{ card }] = await b.cards();
    assert.deepEqual([card.study.reps, card.study.lastRating], [1, "good"], `Bewertung zuerst: ${answerFirst}`);
  }
});

test("eine Bewertung aus einem Stapel, der vor dem Abgleich wieder verschwand, zählt und hält nichts auf", async () => {
  const account = await twoDevices();
  const { a, deck, cardId } = account;
  const passing = createCoreDeck({ name: "Kurz", source: "manual" });
  a.repository.saveDeckMetadata([passing]);
  await editCard(a, cardId, { kind: "deck", deckId: passing.id });
  await answer(a, cardId);
  await editCard(a, cardId, { kind: "deck", deckId: deck.id });
  await a.repository.deleteDeckTree(passing.id);
  await assertSettled(account);
  assert.equal((await account.b.cards())[0].card.study.reps, 1);
});

test("eine KI-Variante vom Lernen hält eine gelöschte Karte nicht zurück, eine bearbeitete schon", async () => {
  for (const deletionFirst of [true, false]) for (const edited of [true, false]) {
    const account = await twoDevices();
    const { a, b, note, cardId } = account;
    await b.hydration.openCards([cardId]);
    await deleteNote(a, note.id);
    const generated = { cardId, front: "Vorne", back: "Hinten", rationale: "", sourceContentRevision: 1, meta: { generationSource: "ai_generated" } };
    await b.repository.updateCard(cardId, (card) => addCardVariant(card, generated as never));
    if (edited) {
      if (!deletionFirst) await b.sync();
      await b.repository.updateCard(cardId, (card) => editVariantText(card, card.variants[0].id, { front: "Meine", back: "Hinten" }));
    }
    await (deletionFirst ? a : b).sync();
    await assertSettled(account);
    assert.equal((await a.cards()).length, Number(edited), `Löschung zuerst: ${deletionFirst}, bearbeitet: ${edited}`);
  }
});

test("wechselt ein Inhalt seine Abfragen, kehrt keine früher gelöschte Karte zurück", async () => {
  const account = await twoDevices();
  const { a, b, deck } = account;
  const cloze = (text: string) => createNote({ content: { schemaVersion: 1, fields: [{ id: "front", name: "Text", role: "prompt", html: text }], interaction: { kind: "cloze" }, speech: [], tags: [] } as never, deckId: deck.id });
  const { note, cards } = cloze("{{c1::Rom}} liegt in {{c2::Italien}}");
  await a.repository.saveNoteGraphs([{ previous: null, next: { note, cards } }]);
  await a.sync();
  await b.sync();
  await editText(b, note.id, "front", "{{c1::Rom}} liegt in Italien");
  await b.sync();
  await a.sync();
  await editText(a, note.id, "front", "{{c3::Rom}} liegt in Italien");
  await assertSettled(account);
  assert.deepEqual((await b.graph(note.id)).cards.map((card) => card.promptKey), ["cloze:3"]);
});

test("mehrere Fassungen derselben Textstelle: die letzte gilt auf Wunsch, die übrigen bleiben zur Entscheidung", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  await editText(a, note.id, "back", "Canberra");
  await editText(b, note.id, "back", "Melbourne");
  await a.sync();
  await b.sync();
  await a.sync();
  await editText(a, note.id, "back", "Canberra (ACT)");
  await a.sync();
  await editText(b, note.id, "back", "Perth");
  await assertSettled(account, 1);
  const [conflict] = await a.engine.listConflicts();
  assert.deepEqual(conflict.fields.map((field: Record<string, string>) => field.localText), ["Melbourne", "Perth"]);
  const { conflicts: [left] } = await a.engine.resolveConflicts([conflict.id], { action: "keep-local" });
  assert.deepEqual(left.fields.map((field: Record<string, string>) => [field.localText, field.remoteText]), [["Melbourne", "Perth"]]);
});

test("stellt ein Gerät eine Abfrage wieder her, die ein anderes inzwischen ersetzt hat, kehrt ihre Karte zurück", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  const ask = (device: CloudDevice, both: boolean) => edit(device, note.id, (content) => setNoteReverse(content, both));
  await edit(b, note.id, (content) => {
    const { interaction } = setNoteReverse(content, true);
    assert.ok(interaction.kind === "reveal");
    return { ...content, interaction: { ...interaction, prompts: interaction.prompts.slice(1) } };
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await edit(a, note.id, (content) => ({ ...content, tags: ["Ozeanien"] }));
  await ask(a, true);
  await b.sync();
  await assertSettled(account);
  await ask(a, false);
  await assertSettled(account);
  assert.deepEqual((await b.graph(note.id)).cards.map((card) => card.promptKey), ["forward"]);
});

test("eine während des Abgleichs entfernte und gleich wieder eingeschaltete Abfrage behält ihre Karte", async () => {
  const account = await twoDevices();
  const { a, note } = account;
  const ask = (both: boolean) => edit(a, note.id, (content) => setNoteReverse(content, both));
  await ask(true);
  await a.sync();
  await ask(false);
  a.loseNextAnswer("apply_entity_mutations");
  await a.sync();
  await ask(true);
  await assertSettled(account);
  assert.deepEqual((await account.b.graph(note.id)).cards.map((card) => card.promptKey).sort(), ["forward", "reverse"]);
});

test("ein bearbeiteter Inhalt kehrt mit einer Karte zurück, auch wenn das andere Gerät vor dem Löschen seine Abfrage ersetzt hat", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  await editText(a, note.id, "back", "Canberra");
  await edit(b, note.id, (content) => {
    const { interaction } = setNoteReverse(content, true);
    assert.ok(interaction.kind === "reveal");
    return { ...content, interaction: { ...interaction, prompts: interaction.prompts.slice(1) } };
  });
  await deleteNote(b, note.id);
  await b.sync();
  await assertSettled(account);
  assert.equal(textOf(await b.graph(note.id), "back"), "Canberra");
});

test("eine Karte, die beide Geräte angelegt haben, bleibt mit dem Inhalt des einen, auch wenn das andere sie mit ihrem Stapel gelöscht hat", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  const deck = createCoreDeck({ name: "Umgekehrt", source: "manual" });
  a.repository.saveDeckMetadata([deck]);
  await edit(a, note.id, (content) => setNoteReverse(content, true));
  await editCard(a, (await a.graph(note.id)).cards.find((card) => card.promptKey === "reverse")!.id, { kind: "deck", deckId: deck.id });
  await a.sync();
  await editText(b, note.id, "back", "Canberra");
  await edit(b, note.id, (content) => {
    const { interaction } = setNoteReverse(content, true);
    assert.ok(interaction.kind === "reveal");
    return { ...content, interaction: { ...interaction, prompts: interaction.prompts.slice(1) } };
  });
  await a.repository.deleteDeckTree(deck.id);
  await a.sync();
  await b.sync();
  await assertSettled(account);
  const graph = await a.graph(note.id);
  assert.equal(textOf(graph, "back"), "Canberra");
  assert.deepEqual(graph.cards.map((card) => card.promptKey), ["reverse"]);
});

test("ein Stapel nimmt beim Löschen auch die Karte mit, deren Abfrage zuvor entfernt wurde, und bringt sie mit einem bearbeiteten Inhalt zurück", async () => {
  for (const edited of [false, true]) {
    const account = await twoDevices();
    const { a, b, note } = account;
    const [deck, other] = [createCoreDeck({ name: "Umgekehrt", source: "manual" }), createCoreDeck({ name: "Übrig", source: "manual" })];
    b.repository.saveDeckMetadata([deck, other]);
    await edit(b, note.id, (content) => setNoteReverse(content, true));
    await editCard(b, (await b.graph(note.id)).cards.find((card) => card.promptKey === "reverse")!.id, { kind: "deck", deckId: deck.id });
    await b.sync();
    await a.sync();
    if (edited) {
      await editCard(a, account.cardId, { kind: "tags", add: ["Wichtig"], remove: [] });
      await a.sync();
    }
    await edit(b, note.id, (content) => setNoteReverse(content, false));
    await b.repository.deleteDeckTree((await b.graph(note.id)).cards[0].deckId);
    await b.sync();
    await assertSettled(account);
    assert.equal((await a.cards()).length, edited ? 2 : 0);
  }
});

test("eine Bewertung, deren Antwort verloren ging, zählt für die Karte, die ein anderes Gerät inzwischen neu angelegt hat", async () => {
  for (const takenBack of [false, true]) {
    const account = await twoDevices();
    const { a, b, note, cardId } = account;
    const { takeBack } = await answer(b, cardId);
    b.loseNextAnswer("record_reviews_atomic");
    await b.sync().catch(() => undefined);
    if (takenBack) await takeBack();
    await editCard(b, cardId, { kind: "suspended", suspended: true });
    const both = setNoteReverse(note.content, true).interaction;
    assert.ok(both.kind === "reveal");
    for (const prompts of [both.prompts.slice(1), both.prompts]) {
      await edit(a, note.id, (content) => ({ ...content, interaction: { kind: "reveal", prompts } }));
      await a.sync();
    }
    await b.sync();
    await assertSettled(account);
    const forward = (await a.graph(note.id)).cards.find((card) => card.promptKey === "forward")!;
    assert.notEqual(forward.id, cardId);
    assert.equal(forward.study.reps, takenBack ? 0 : 1);
  }
});

test("ein zurückgeholter Inhalt zeigt den Lernstand, den ein anderes Gerät inzwischen hinzugefügt hat", async () => {
  const account = await twoDevices();
  const { a, b, note, cardId } = account;
  const { takeBack } = await answer(b, cardId);
  const restore = await deleteNote(b, note.id);
  await takeBack();
  await answer(a, cardId, "again");
  await a.sync();
  await b.sync();
  await restore();
  await b.sync();
  await assertSettled(account);
  assert.equal((await b.cards())[0].card.study.lastRating, "again");
});

test("eine Karte behält Lernstand und Flagge, wenn ein Import oder besserer Übersetzer ihre Abfrage umbenennt", async () => {
  const account = await twoDevices();
  const { a, b, note, cardId } = account;
  await answer(b, cardId);
  await editCard(b, cardId, { kind: "flag", flag: 3 });
  await b.sync();
  await a.sync();
  const graph = await a.graph(note.id);
  const { interaction } = graph.note.content;
  assert.ok(interaction.kind === "reveal");
  const content: NoteContent = { ...graph.note.content, interaction: { ...interaction, prompts: interaction.prompts.map((prompt) => ({ ...prompt, key: "anki-0" })) } };
  await a.repository.saveNoteGraphs([{ previous: graph, next: {
    note: { ...graph.note, content, contentRevision: graph.note.contentRevision + 1, revision: graph.note.revision + 1 },
    cards: graph.cards.map((card) => ({ ...card, promptKey: "anki-0", revision: card.revision + 1 })),
  } }]);
  await assertSettled(account);
  const [{ card }] = await b.cards();
  assert.deepEqual([card.id, card.promptKey, card.study.reps, card.ankiFlag], [cardId, "anki-0", 1, 3]);
});

test("eine zurückgenommene Bewertung verschwindet auf beiden Geräten", async () => {
  const account = await twoDevices();
  const { a, cardId } = account;
  const { takeBack } = await answer(a, cardId);
  await a.sync();
  await account.b.sync();
  await takeBack();
  await assertSettled(account);
  assert.equal((await account.b.cards())[0].card.study.reps, 0);
});

test("beide Geräte schalten die Rückrichtung ein: es entsteht eine Karte, nicht zwei", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  for (const device of [a, b]) await edit(device, note.id, (content) => setNoteReverse(content, true));
  await a.sync();
  const reverse = (await b.cards()).find((body) => body.card.promptKey !== "forward")!;
  await answer(b, reverse.card.id);
  await assertSettled(account);
  const cards = await a.cards();
  assert.equal(cards.length, 2);
  assert.equal(cards.find((body) => body.card.id === reverse.card.id)?.card.study.reps, 1);
});

test("Rückrichtung aus auf einem Gerät, Text geändert auf dem anderen: beides gilt", async () => {
  const account = await twoDevices();
  const { a, b, note } = account;
  await edit(a, note.id, (content) => setNoteReverse(content, true));
  await a.sync();
  await b.sync();
  await edit(a, note.id, (content) => setNoteReverse(content, false));
  await editText(b, note.id, "back", "Canberra");
  await b.sync();
  await assertSettled(account);
  assert.equal((await b.cards()).length, 1);
  assert.equal(textOf(await a.graph(note.id), "back"), "Canberra");
});

test("Kartenvarianten: verschiedene Seiten kommen zusammen, dieselbe Seite fragt", async () => {
  const account = await twoDevices();
  const { a, b, cardId } = account;
  await a.repository.updateCard(cardId, (card, note) => addCardVariant(card, { cardId, front: "Vorne", back: "Hinten", rationale: "", sourceContentRevision: note.contentRevision } as never));
  await a.sync();
  await b.sync();
  const variantId = (await b.cards())[0].card.variants[0].id;
  const change = (device: CloudDevice, text: { front?: string; back?: string }) => device.repository.updateCard(cardId, (card: Card) => {
    const variant = card.variants.find((candidate) => candidate.id === variantId)!;
    return editVariantText(card, variantId, { front: variant.front, back: variant.back, ...text });
  });
  await change(a, { front: "Vorne neu" });
  await change(b, { back: "Hinten neu" });
  await assertSettled(account);
  assert.deepEqual((({ front, back }) => [front, back])((await a.cards())[0].card.variants[0]), ["Vorne neu", "Hinten neu"]);
  await change(a, { front: "A" });
  await change(b, { front: "B" });
  await assertSettled(account, 1);
  const [conflict] = await a.engine.listConflicts();
  await a.engine.resolveConflicts([conflict.id], { action: "keep-local" });
  await assertSettled(account);
  assert.equal((await b.cards())[0].card.variants[0].front, "B");
});

test("Meldung ae13c370: ein Stapel, der während des Hochladens gelöscht wird, hinterlässt keine Konflikte und kommt nicht wieder", async () => {
  for (const lost of [null, "apply_entity_mutations"]) {
    const account = await openCloudAccount();
    const [a, b] = [await account.openDevice("a"), await account.openDevice("b")];
    const deck = createCoreDeck({ name: "Import", source: "anki-apkg" });
    a.repository.saveDeckMetadata([deck]);
    const graphs = Array.from({ length: 40 }, (_, index) => createBasicNote(deck.id, `Frage ${index}`, "Antwort"));
    await a.repository.saveNoteGraphs(graphs.map((next) => ({ previous: null, next })));
    if (lost) a.loseNextAnswer(lost);
    const uploading = a.sync().catch(() => undefined);
    await a.repository.deleteDeckTree(deck.id);
    await uploading;
    await assertSettled({ a, b });
    assert.deepEqual(await a.cards(), []);
    assert.deepEqual([deckOf(a, deck.id), deckOf(b, deck.id)], [undefined, undefined]);
    const { count } = await a.client.from("cards").select("id", { count: "exact", head: true }).is("deleted_at", null);
    assert.equal(count, 0);
  }
});

test("ein anderes Gerät löscht den Stapel, dessen Karten dieses nach verlorener Antwort noch einmal anlegt", async () => {
  const account = await openCloudAccount();
  const [a, b] = [await account.openDevice("a"), await account.openDevice("b")];
  const deck = createCoreDeck({ name: "Import", source: "anki-apkg" });
  a.repository.saveDeckMetadata([deck]);
  const { note, cards } = createBasicNote(deck.id, "Frage", "Antwort");
  await a.sync();
  await a.repository.saveNoteGraphs([{ previous: null, next: { note, cards } }]);
  a.loseNextAnswer("apply_entity_mutations");
  await a.sync().catch(() => undefined);
  await b.sync();
  await b.repository.deleteDeckTree(deck.id);
  await b.sync();
  await assertSettled({ a, b });
  assert.deepEqual(await a.cards(), []);
});

test("ein bearbeiteter Inhalt behält eine Karte, auch wenn das löschende Gerät die der neuen Abfrage nie gesendet hat", async () => {
  for (const editArrivesFirst of [true, false]) {
    const account = await twoDevices();
    const { a, b, note } = account;
    const { interaction } = setNoteReverse(note.content, true);
    assert.ok(interaction.kind === "reveal");
    const turned = { ...interaction, prompts: interaction.prompts.slice(1) };
    await edit(a, note.id, (content) => ({ ...content, interaction: turned }));
    if (editArrivesFirst) {
      await editText(b, note.id, "back", "Canberra");
      a.duringNextWrite("apply_entity_mutations", async () => {
        await deleteNote(a, note.id);
        await b.sync();
      });
      await a.sync();
    } else {
      await b.cards();
      a.duringNextWrite("apply_entity_mutations", async () => { await deleteNote(a, note.id); });
      await a.sync();
      b.repository.saveDeckMetadata([createCoreDeck({ name: "Asien", source: "manual" })]);
      b.duringNextWrite("apply_entity_mutations", () => editText(b, note.id, "back", "Canberra"));
      await b.sync();
    }
    await assertSettled(account);
    const cards = await b.cards();
    assert.deepEqual(cards.map(({ card }) => card.promptKey), [turned.prompts[0].key]);
    assert.equal(textOf(await b.graph(note.id), "back"), "Canberra");
  }
});

test("ein Rückgängig nach gesendeter Löschung bringt auch zurück, was davor noch nicht gesendet war", async () => {
  const account = await twoDevices();
  const { a, note, cardId } = account;
  await editText(a, note.id, "back", "Canberra");
  await editCard(a, cardId, { kind: "flag", flag: 3 });
  const restore = await deleteNote(a, note.id);
  await a.sync();
  await restore();
  await assertSettled(account);
  const graph = await account.b.graph(note.id);
  assert.deepEqual([textOf(graph, "back"), graph.cards[0].ankiFlag], ["Canberra", 3]);
});

test("eine verlorene Antwort des Servers ändert nichts doppelt", async () => {
  const account = await twoDevices();
  const { a, note, cardId } = account;
  await editText(a, note.id, "back", "Canberra");
  await answer(a, cardId);
  for (const path of ["apply_entity_mutations", "record_reviews_atomic"]) {
    a.loseNextAnswer(path);
    await a.sync().catch(() => undefined);
  }
  await assertSettled(account);
  const [{ card }] = await account.b.cards();
  assert.equal(card.study.reps, 1);
  assert.equal(textOf(await account.b.graph(note.id), "back"), "Canberra");
});

/** Numbers in [0, 1) that a seed repeats, so a failing sequence can run again. */
function seededRandom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Runs one sequence and checks what must hold after any: one state, every edit and every answer still there. */
async function runRandomSequence(seed: number, steps: number) {
  const random = seededRandom(seed);
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
  const account = await openCloudAccount();
  const devices = [await account.openDevice("a"), await account.openDevice("b")];
  const log: string[] = [];
  let made = 0;
  // Texts nobody replaced or deleted knowingly; each edit writes a text of its own.
  const live = new Set<string>();
  const replaced = new Set<string>();
  const events = new Map<string, ReviewEvent>();
  const takenBack = new Set<string>();
  /** Texts each device deleted; an undo before its own deletion was sent does not outweigh another device's. */
  const deleted = new Map<CloudDevice, Set<string>>();
  const deleteTexts = (device: CloudDevice, texts: Iterable<string>) => {
    const own = deleted.get(device) ?? new Set();
    deleted.set(device, own);
    for (const text of texts) { live.delete(text); own.add(text); }
  };
  const takeBacks: Array<() => Promise<void>> = [];
  const restores: Array<() => Promise<void>> = [];
  /** Deleting a content also answers the questions about it that the device has listed. */
  const knownShelved = async (device: CloudDevice, graphs: NoteGraph[]) => {
    const known = device.repository.getSyncConflictCardIds();
    const ids = graphs.filter((graph) => graph.cards.some((card) => known.has(card.id))).map((graph) => graph.note.id);
    const { data } = await account.client.from("sync_conflicts").select("text").in("entity_id", ids);
    return (data ?? []).map((row) => row.text);
  };
  /** Answers to a card that goes before the cloud ever had it end with it, also when an undo brings the card back. */
  const forgetAnswersOfUnsent = async (cards: readonly Card[]) => {
    const { data } = await account.client.from("cards").select("id").in("id", cards.map((card) => card.id));
    for (const event of events.values()) if (cards.some((card) => card.id === event.cardId) && !data!.some((row) => row.id === event.cardId)) events.delete(event.id);
  };
  const textsOf = (graph: NoteGraph) => graph.note.content.fields.map((field) => field.html);
  const newText = () => { const text = `Text ${seed}-${made += 1}`; live.add(text); return text; };
  const graphsOf = async (device: CloudDevice) => {
    const graphs = new Map<string, { note: NoteGraph["note"]; cards: Card[] }>();
    for (const { card, note } of await device.cards()) graphs.set(note.id, { note, cards: [...graphs.get(note.id)?.cards ?? [], card] });
    return [...graphs.values()];
  };
  const createNote = async (device: CloudDevice, deckId: string) => {
    const { note, cards } = createBasicNote(deckId, newText(), newText());
    await device.repository.saveNoteGraphs([{ previous: null, next: { note, cards } }]);
  };

  const { interaction } = setNoteReverse(createBasicNote("", "Vorne", "Hinten").note.content, true);
  assert.ok(interaction.kind === "reveal");
  const bothPrompts = interaction.prompts;
  const first = createCoreDeck({ name: "Anfang", source: "manual" });
  devices[0].repository.saveDeckMetadata([first]);
  for (let index = 0; index < 4; index += 1) await createNote(devices[0], first.id);
  for (const device of devices) await device.sync();

  const act = async (device: CloudDevice) => {
    const decks = device.repository.getShellState().decks as Deck[];
    const graphs = await graphsOf(device);
    const graph = graphs.length ? pick(graphs) : null;
    const action = pick(["text", "text", "text", "tags", "flag", "move", "suspend", "reverse", "turn", "answer", "answer", "answer", "take-back", "create", "deck", "nest", "rename", "delete-note", "restore", "delete-deck"]);
    log.push(`${devices.indexOf(device) ? "b" : "a"} ${action} ${graph?.note.id.slice(-4) ?? ""}`);
    if (action === "create" && decks.length) return createNote(device, pick(decks).id);
    if (action === "deck") return void device.repository.saveDeckMetadata([createCoreDeck({ name: `Stapel ${made += 1}`, source: "manual" })]);
    if (action === "rename" && decks.length) return void device.repository.saveDeckMetadata([{ ...pick(decks), name: `Stapel ${made += 1}`, updatedAt: new Date().toISOString() }]);
    if (action === "nest" && decks.length > 1) {
      const [deck, parent] = [pick(decks), pick(decks)];
      const above = (id: string | null): boolean => id !== null && (id === deck.id || above(decks.find((candidate) => candidate.id === id)?.parentDeckId ?? null));
      if (!above(parent.id)) device.repository.saveDeckMetadata([{ ...deck, parentDeckId: parent.id, updatedAt: new Date().toISOString() }]);
      return;
    }
    if (action === "delete-deck" && decks.length > 1 && random() < 0.5) {
      const root = pick(decks).id;
      const shelved = new Map<string, string[]>();
      for (const seen of graphs) shelved.set(seen.note.id, await knownShelved(device, [seen]));
      // A sync may be bringing in changes; what goes is what the device holds in the moment of the deletion.
      const last = await graphsOf(device);
      const { deletedDeckIds } = await device.repository.deleteDeckTree(root);
      const gone = last.filter((seen) => seen.cards.every((card) => deletedDeckIds.includes(card.deckId)));
      deleteTexts(device, gone.flatMap((seen) => [...textsOf(seen), ...shelved.get(seen.note.id) ?? []]));
      return;
    }
    if (action === "take-back") return takeBacks.pop()?.();
    if (action === "restore") return restores.pop()?.();
    if (!graph) return;
    const card = pick(graph.cards);
    /** A sync running alongside may take the content away before the edit reaches it. */
    const whileShown = async (change: Promise<unknown>) => {
      try {
        await change;
        return true;
      } catch (error) {
        if (!(error instanceof ContentNotLoaded) && (await graphsOf(device)).some(({ note }) => note.id === graph.note.id)) throw error;
        return false;
      }
    };
    if (action === "text") {
      const field = pick(graph.note.content.fields);
      const text = newText();
      live.delete(field.html);
      replaced.add(field.html);
      log.push(`  ${field.id}: „${field.html}“ wird „${text}“`);
      if (!await whileShown(editText(device, graph.note.id, field.id, text))) live.delete(text);
      return;
    }
    if (action === "reverse" || action === "turn") {
      await forgetAnswersOfUnsent(graph.cards);
      // A sync running alongside may have changed the content meanwhile.
      const current = (await graphsOf(device)).find(({ note }) => note.id === graph.note.id);
      if (!current) return;
      const asked = deriveNotePromptKeys(current.note.content);
      const wanted = action === "reverse" ? asked.length === 1 ? bothPrompts : bothPrompts.slice(0, 1)
        : bothPrompts.filter((prompt) => prompt.key !== asked.at(-1)).slice(0, 1);
      return edit(device, graph.note.id, (content) => ({ ...content, interaction: { kind: "reveal", prompts: wanted } }));
    }
    if (action === "tags") return void await whileShown(editCard(device, card.id, { kind: "tags", add: [`Tag ${made += 1}`], remove: graph.note.content.tags.slice(0, 1) }));
    if (action === "flag") return void await whileShown(editCard(device, card.id, { kind: "flag", flag: Math.floor(random() * 8) }));
    if (action === "suspend") return void await whileShown(editCard(device, card.id, { kind: "suspended", suspended: card.status === "active" }));
    if (action === "move") return void await whileShown(editCard(device, card.id, { kind: "deck", deckId: pick(decks).id }));
    if (action === "answer") {
      if (card.status !== "active") return;
      const { result, takeBack } = await answer(device, card.id, pick(["good", "again"]));
      events.set(result.event.id, result.event);
      takeBacks.push(async () => { takenBack.add(result.event.id); await takeBack(); });
      return;
    }
    if (action === "delete-note") {
      const shelved = await knownShelved(device, [graph]);
      await forgetAnswersOfUnsent(graph.cards);
      // A sync running alongside may have changed the content meanwhile.
      const current = (await graphsOf(device)).find(({ note }) => note.id === graph.note.id);
      if (!current) return;
      const seen = [...textsOf(current), ...shelved].filter((text) => live.has(text));
      const restore = await deleteNote(device, graph.note.id);
      deleteTexts(device, seen);
      restores.push(async () => {
        // Its deck may be gone by now; the app then offers no undo.
        if (!graph.cards.every((candidate) => deckOf(device, candidate.deckId))) return;
        // Also by the card list: a body deleted in the cloud since can no longer be loaded.
        const listed = await device.repository.listCardIds(device.repository.getShellState().decks.map((deck: Deck) => deck.id));
        const cameBack = graph.cards.some((candidate) => listed.includes(candidate.id)) || (await graphsOf(device)).some(({ note }) => note.id === graph.note.id);
        const unsent = device.repository.outbox.listPending().some((mutation) => mutation.table === "notes" && mutation.entityId === graph.note.id);
        const goneElsewhere = new Set(unsent ? devices.flatMap((other) => other === device ? [] : [...deleted.get(other) ?? []]) : []);
        await restore();
        // Another device's edit had already brought it back in the cloud's version.
        if (!cameBack) seen.filter((text) => !replaced.has(text) && !goneElsewhere.has(text)).forEach((text) => live.add(text));
      });
    }
  };

  try {
    for (let step = 0; step < steps; step += 1) {
      const device = pick(devices);
      const turn = random();
      if (turn < 0.72) await act(device);
      else {
        log.push(`${devices.indexOf(device) ? "b" : "a"} sync${turn > 0.94 ? " (Antwort verloren)" : turn > 0.86 ? " (Änderung währenddessen)" : ""}`);
        if (turn > 0.94) {
          device.loseNextAnswer(pick(["apply_entity_mutations", "record_reviews_atomic", "undo_review_atomic", "delete_account_entities", "sync_conflicts"]));
          await device.sync();
          device.loseNextAnswer("nichts mehr");
        } else if (turn > 0.86) {
          const syncing = device.sync();
          await act(device);
          await syncing;
        } else if (turn > 0.8) await Promise.all(devices.map((each) => each.sync()));
        else await device.sync();
      }
    }
    for (const device of [...devices, ...devices, ...devices]) await device.sync();
    const [a, b] = devices;
    assert.equal(a.engine.pendingCount() + b.engine.pendingCount(), 0, "nichts wartet");
    assert.deepEqual(comparable(await a.cards()), comparable(await b.cards()), "beide Geräte zeigen dieselben Karten");
    const unasked = (await a.cards()).filter(({ card, note }) => !deriveNotePromptKeys(note.content).includes(card.promptKey));
    assert.deepEqual(unasked.map(({ card }) => card.id), [], "jede Karte gehört zu einer Abfrage ihres Inhalts");
    const decksOf = (device: CloudDevice) => comparable([...device.repository.getShellState().decks].sort((left, right) => left.id.localeCompare(right.id)));
    assert.deepEqual(decksOf(a), decksOf(b), "und dieselben Stapel");

    const rows = async (table: "review_events" | "cards" | "sync_conflicts") => {
      const { data, error } = await account.client.from(table).select("*").limit(1_000);
      assert.ifError(error);
      return data as Array<Record<string, any>>;
    };
    const kept = new Set([...(await graphsOf(a)).flatMap(textsOf), ...(await rows("sync_conflicts")).map((row) => row.text)]);
    assert.deepEqual([...live].filter((text) => !kept.has(text)), [], "keine Bearbeitung geht verloren");
    const stored = new Set((await rows("review_events")).map((row) => row.id));
    const cloudCards = await rows("cards");
    assert.deepEqual((await a.cards()).map(({ card }) => card.id), cloudCards.filter((row) => !row.deleted_at).map((row) => row.id).sort(), "und genau die der Cloud");
    const forgotten = [...events.values()].filter((event) => stored.has(event.id) === takenBack.has(event.id) && cloudCards.some((row) => row.id === event.cardId));
    assert.deepEqual(forgotten.map((event) => event.id), [], "keine Bewertung geht verloren, keine zurückgenommene bleibt");
  } catch (error) {
    throw new Error(`Folge ${seed} schlägt fehl nach:\n${log.join("\n")}`, { cause: error });
  }
}

test("Profiländerungen zweier Geräte ändern nur ihre Schlüssel und vereinigen Lerntage", async () => {
  const account = await openCloudAccount();
  const { error: resetError } = await account.client.from("profiles").update({ scheduler_preferences: { settingsVersion: 3, dayStartHour: 0 }, ui_preferences: {} }).eq("id", account.userId);
  assert.ifError(resetError);
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const patch = (value: ProfilePatch) => patchAccountCloudProfile(account.client, value, null, { mutationId: randomUUID(), userId: account.userId });
  await patch({ uiPreferences: { dashboardPinnedDeckIds: ["deck-a"], dashboardStudyDays: [{ deckId: "deck-a", day: day(-1) }, { deckId: "deck-old", day: day(-30) }] } });
  await patch({ schedulerPreferences: { dayStartHour: 4 }, uiPreferences: { dashboardStudyDays: [{ deckId: "deck-b", day: day(0) }, { deckId: "deck-a", day: day(-1) }, { deckId: "deck-future", day: "2099-01-01" }, { deckId: "deck-invalid", day: "2026-02-30" }] } });

  const { data, error } = await account.client.from("profiles").select("scheduler_preferences,ui_preferences").eq("id", account.userId).single();
  assert.ifError(error);
  const [scheduler, ui] = [data!.scheduler_preferences, data!.ui_preferences] as Array<Record<string, unknown>>;
  assert.equal(scheduler.dayStartHour, 4);
  assert.deepEqual(ui.dashboardPinnedDeckIds, ["deck-a"]);
  assert.deepEqual(ui.dashboardStudyDays, [{ deckId: "deck-a", day: day(-1) }, { deckId: "deck-b", day: day(0) }]);
});

test("zufällige Änderungsfolgen auf zwei Geräten enden im selben Stand, ohne eine Bewertung oder Bearbeitung zu verlieren", async () => {
  const seeds = process.env.CORE_SYNC_SEEDS?.split(",").map(Number) ?? Array.from({ length: 12 }, (_, index) => index + 1);
  for (const seed of seeds) await runRandomSequence(seed, 40);
});
