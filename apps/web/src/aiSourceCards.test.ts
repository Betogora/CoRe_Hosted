import assert from "node:assert/strict";
import test from "node:test";
import { adoptionDeckId, describeAiSourceCardsRun, partlySavedMessage, proposalNoteContent, readAiSource, requestAiSourceCards, runAiSourceCards, saveProposals, splitAiSource, type AiSourceCardsRequester, type SourceUnit } from "./aiSourceCards.ts";
import { createNote } from "#core/coreModel.ts";
import { AiSourceCardsError, MAX_SOURCE_CARDS_PER_PORTION, parseAiSourceCardsRequest, type AiSourceCardsRequest, type AiSourceStageRequest, type GeneratedSourceCard, type GeneratedSourceCards, type GeneratedSourceItems, type GeneratedSourceSelection } from "#core/aiSourceCardsContract.ts";
import { aiSourceCardTarget, createAiSourceCreationDraft } from "#core/aiSourceCreation.ts";

const { wishes: _wishes, ...defaults } = createAiSourceCreationDraft().settings;
const settings = { ...defaults, wishes: "" };
const text = (value: string, fileName = "notizen.md") => ({ fileName, text: value, textExtractionStatus: "success" as const, metadata: {} });
const labels = (value: ReturnType<typeof splitAiSource>) => value.units.map((unit) => unit.label);

test("PDF-Seiten werden einzeln belegt, Seiten ohne Textlayer werden genannt, lange Seiten geteilt", () => {
  const long = Array.from({ length: 700 }, (_, index) => `Wort${index}`).join(" ");
  const pdf = splitAiSource({ fileName: "skript.pdf", text: "…", textExtractionStatus: "success", metadata: { pages: [
    { pageNumber: 1, text: "Seite 1\nATP ist ein Energieträger.", textItemCount: 4 },
    { pageNumber: 2, text: "Seite 2\nKein Textlayer gefunden.", textItemCount: 0 },
    { pageNumber: 3, text: long, textItemCount: 700 },
  ] } });
  assert.deepEqual(labels(pdf), ["Seite 1", "Seite 3, Teil 1", "Seite 3, Teil 2"]);
  assert.ok(pdf.units.every((unit) => unit.text.length <= 4_000));
  assert.equal(pdf.units.slice(1).map((unit) => unit.text).join(" "), long);
  assert.deepEqual(pdf.notices, ["Auf Seite 2 fand CoRe keinen Text. Vielleicht ist sie eingescannt."]);
  assert.throws(() => splitAiSource({ fileName: "scan.pdf", text: "", textExtractionStatus: "empty", metadata: { pages: [{ pageNumber: 1, text: "Seite 1\nKein Textlayer gefunden.", textItemCount: 0 }] } }), { code: "unreadable_source", message: /findet keinen Text/ });
});

test("Text und Markdown werden nach Überschriften und Absätzen mit echten Zeilen belegt", () => {
  const markdown = splitAiSource(text("Einleitung ohne Überschrift.\n\n# Zellatmung\nGlykolyse im Cytosol.\n\nDanach Citratzyklus.\n\n\n## Atmungskette\nInnere Membran.\n"));
  assert.deepEqual(labels(markdown), ["Zeile 1", "Zellatmung · Zeilen 3–6", "Atmungskette · Zeilen 9–10"]);
  assert.equal(markdown.units[1].text, "# Zellatmung\nGlykolyse im Cytosol.\n\nDanach Citratzyklus.");
  const paragraphs = Array.from({ length: 12 }, (_, index) => `Absatz ${index + 1}: ${"x".repeat(390)}`).join("\n\n");
  const split = splitAiSource(text(paragraphs, "lang.txt"));
  assert.ok(split.units.length > 1 && split.units.every((unit) => unit.text.length <= 4_000));
  assert.deepEqual(labels(split).slice(0, 3), ["Zeile 1", "Zeile 3", "Zeile 5"]);
  assert.equal(split.units.length, 12);
  const short = splitAiSource(text(["Kurz eins.", "Kurz zwei.", "y".repeat(320), "Danach."].join("\n\n"), "kurz.txt"));
  assert.deepEqual(labels(short), ["Zeilen 1–5", "Zeile 7"]);
});

test("Lange Überschriften kürzen nur sich selbst, Code-Kommentare sind keine Überschriften, reine Überschriften tragen nichts", () => {
  const heading = `Kapitel ${"sehr ".repeat(30)}lang`;
  const long = splitAiSource(text(`# ${heading}\n${"a ".repeat(2_500)}`));
  assert.deepEqual(labels(long).map((label) => label.replace(/^.*… · /, "")), ["Zeile 2, Teil 1", "Zeile 2, Teil 2"]);
  assert.ok(labels(long).every((label) => label.length < 120));
  const code = splitAiSource(text("# Installation\nSo geht es:\n```bash\n# Pakete installieren\nnpm ci\n```\nFertig."));
  assert.deepEqual(labels(code), ["Installation · Zeilen 1–7"]);
  assert.throws(() => splitAiSource(text("# Titel\n\n## Untertitel\n")), { code: "unreadable_source", message: /findet keinen Text/ });
});

test("CSV und TSV wiederholen die Kopfzeile je Block und Teil und nennen die Zeilen", () => {
  const rows = Array.from({ length: 60 }, (_, index) => `Begriff ${index + 1}\t${"Erklärung ".repeat(10)}`);
  const table = splitAiSource(text(["Begriff\tErklärung", ...rows, ""].join("\n"), "glossar.TSV"));
  assert.equal(table.units.length, 6);
  assert.deepEqual(labels(table).slice(0, 2), ["Zeilen 2–11", "Zeilen 12–21"]);
  assert.ok(table.units.every((unit) => unit.text.startsWith("Begriff\tErklärung\n")));
  assert.equal(table.units[0].label.split("–")[0], "Zeilen 2");
  assert.equal(table.units.at(-1)!.label.split("–")[1], "61");
  const wide = splitAiSource(text(`Begriff,Erklärung\nATP,${"Energie ".repeat(700)}`, "liste.csv"));
  assert.deepEqual(labels(wide), ["Zeile 2, Teil 1", "Zeile 2, Teil 2"]);
  assert.ok(wide.units.every((unit) => unit.text.startsWith("Begriff,Erklärung\n") && unit.text.length <= 4_000));
  assert.throws(() => splitAiSource(text("Begriff,Erklärung\n", "leer.csv")), { code: "unreadable_source", message: /findet keinen Text/ });
  const longHeader = Array.from({ length: 40 }, (_, index) => `Wie bewerten Sie Aussage ${index + 1} zur Lehrveranstaltung?`).join(",");
  const survey = splitAiSource(text(`${longHeader}\n${Array.from({ length: 40 }, () => "gut").join(",")}`, "umfrage.csv"));
  assert.deepEqual(labels(survey), ["Zeile 1", "Zeile 2"]);
  assert.ok(survey.units.every((unit) => unit.text.length <= 4_000));
});

test("Leere, unlesbare oder zu große Quellen werden mit Meldung abgewiesen", async () => {
  assert.throws(() => splitAiSource(text(" \n\n ")), { code: "unreadable_source", message: /findet keinen Text/ });
  assert.throws(() => splitAiSource({ ...text(""), textExtractionStatus: "error" }), /beschädigt oder mit einem Passwort geschützt/);
  assert.throws(() => splitAiSource(text("x".repeat(1_000_001))), /höchstens 1\.000\.000 Zeichen/);
  const big = new File(["x"], "gross.pdf");
  Object.defineProperty(big, "size", { value: 50 * 1_024 * 1_024 + 1 });
  await assert.rejects(readAiSource({ sourceMode: "file", sourceText: "", file: big }), /bis 50 MB/);
  const read = await readAiSource({ sourceMode: "file", sourceText: "", file: new File(["Begriff,Erklärung\nATP,Energieträger"], "liste.csv") });
  assert.deepEqual(read.units, [{ label: "Zeile 2", text: "Begriff,Erklärung\nATP,Energieträger" }]);
  assert.deepEqual((await readAiSource({ sourceMode: "text", sourceText: "Eingefügt.", file: null })).units, [{ label: "Zeile 1", text: "Eingefügt." }]);
});

const unit = (index: number, size = 2_000): SourceUnit => ({ label: `Seite ${index}`, text: "x".repeat(size) });
const card = (front: string, sources = ["s1"]): GeneratedSourceCard => ({ form: "basic", front, back: "Antwort", options: [], explanation: "", sources });
type Respond = (body: AiSourceCardsRequest, signal: AbortSignal) => Promise<GeneratedSourceCards | GeneratedSourceItems | GeneratedSourceSelection>;
/** Every request the run builds must pass the route's own validation. */
const checked = (respond: Respond) => (async (body, signal) => respond(parseAiSourceCardsRequest(body), signal)) as AiSourceCardsRequester;
const custom = (count: number) => ({ ...settings, amount: "custom" as const, count });

test("Eine kurze Quelle braucht einen Aufruf, der die Zielanzahl der gewählten Menge erbittet", async () => {
  const requests: AiSourceCardsRequest[] = [];
  const progress: string[] = [];
  const result = await runAiSourceCards({ units: [unit(1), unit(2)], settings, signal: new AbortController().signal, onProgress: ({ stage, done, total }) => progress.push(`${stage} ${done}/${total}`), request: checked(async (body) => {
    requests.push(body);
    return { cards: [card("Erste?", ["s2"]), card("Zweite?")], warnings: ["Seite 2 ist knapp."], discarded: 1 };
  }) });
  assert.deepEqual(requests.map((body) => body.stage === "cards" && [body.count, body.items, body.units.map((entry) => entry.label)]), [[aiSourceCardTarget(4_000, settings), [], ["Seite 1", "Seite 2"]]]);
  assert.deepEqual(progress, ["write 0/1", "write 1/1"]);
  assert.deepEqual(result.proposals.map(({ id, sourceLabels }) => ({ id, sourceLabels })), [{ id: "p1", sourceLabels: ["Seite 2"] }, { id: "p2", sourceLabels: ["Seite 1"] }]);
  assert.deepEqual([result.warnings, result.discarded, result.stopped], [["Seite 2 ist knapp."], 1, null]);
  assert.deepEqual(describeAiSourceCardsRun(result), ["1 doppelten oder ungültigen Vorschlag entfernt.", `2 statt ${result.target} Karten: Doppelte oder ungültige Vorschläge entfernt.`]);
});

test("Erbittet eine kurze Quelle mehr Karten, als ein Auftrag aus ihr ergibt, nennt die Meldung diese Grenze", async () => {
  const result = await runAiSourceCards({ units: [unit(1)], settings: custom(100), signal: new AbortController().signal, request: checked(async (body) => ({ cards: Array.from({ length: body.count }, (_, index) => card(`Frage ${index + 1}?`)), warnings: [], discarded: 0 })) });
  assert.deepEqual(describeAiSourceCardsRun(result), [`${MAX_SOURCE_CARDS_PER_PORTION} statt 100 Karten: Für mehr ist der Text zu kurz.`]);
});

test("Eine lange Quelle wird ganz analysiert, über alle Stellen ausgewählt und je Lerninhalt mit ihren Belegen formuliert", async () => {
  const requests: AiSourceCardsRequest[] = [];
  const progress: string[] = [];
  const request = checked(async (body) => {
    requests.push(body);
    if (body.stage === "analyze") return { items: body.units.map((entry, index) => ({ text: `Inhalt ${entry.label}`, weight: entry.label === "Seite 10" ? 3 : 1, sources: [body.units[index].id] })), warnings: [] };
    if (body.stage === "select") return { selected: body.items.filter((item) => item.weight === 3 || item.text === "Inhalt Seite 2").map((item) => item.id) };
    return { cards: body.items.map((item, index) => card(`${item}?`, [body.units[Math.min(index, body.units.length - 1)].id])), warnings: [], discarded: 0 };
  });
  const result = await runAiSourceCards({ units: Array.from({ length: 11 }, (_, index) => unit(index + 1)), settings: custom(2), request, signal: new AbortController().signal, onProgress: ({ stage, done, total }) => progress.push(`${stage} ${done}/${total}`) });
  const analyses = requests.filter((body) => body.stage === "analyze");
  assert.deepEqual(analyses.map((body) => body.units.map((entry) => entry.label).join(", ")), ["Seite 1, Seite 2, Seite 3", "Seite 4, Seite 5, Seite 6", "Seite 7, Seite 8, Seite 9", "Seite 10, Seite 11"]);
  const [selection] = requests.filter((body) => body.stage === "select");
  assert.ok(selection.stage === "select");
  assert.equal(selection.count, 2);
  assert.deepEqual(selection.items.slice(0, 2).map((item) => [item.text, item.weight, item.place]), [["Inhalt Seite 10", 3, "Seite 10"], ["Inhalt Seite 1", 1, "Seite 1"]]);
  const writes = requests.filter((body) => body.stage === "cards");
  assert.deepEqual(writes.map((body) => body.stage === "cards" && [body.items, body.units.map((entry) => entry.label)]), [[["Inhalt Seite 2", "Inhalt Seite 10"], ["Seite 2", "Seite 10"]]]);
  assert.deepEqual(result.proposals.map(({ front, sourceLabels }) => [front, sourceLabels]), [["Inhalt Seite 2?", ["Seite 2"]], ["Inhalt Seite 10?", ["Seite 10"]]]);
  assert.deepEqual(progress, ["analyze 0/4", "analyze 1/4", "analyze 2/4", "analyze 3/4", "analyze 4/4", "select 0/1", "select 1/1", "write 0/1", "write 1/1"]);
  assert.deepEqual(describeAiSourceCardsRun(result), []);
});

test("Zu viele Lerninhalte für eine Auswahl werden in Runden vorausgewählt", async () => {
  const selections: number[] = [];
  const request = checked(async (body) => {
    if (body.stage === "analyze") return { items: body.units.map((entry) => ({ text: `${entry.label} ${"w".repeat(250)}`, weight: 2, sources: [entry.id] })), warnings: [] };
    if (body.stage === "select") { selections.push(body.items.length); return { selected: body.items.slice(0, body.count).map((item) => item.id) }; }
    return { cards: body.items.map((item, index) => card(`${item.slice(0, 12)} ${index}?`, [body.units[0].id])), warnings: [], discarded: 0 };
  });
  const result = await runAiSourceCards({ units: Array.from({ length: 900 }, (_, index) => unit(index + 1, 200)), settings: custom(100), request, signal: new AbortController().signal });
  assert.ok(selections.length > 2 && selections.every((size) => size <= 400));
  assert.equal(selections.at(-1), selections.slice(0, -1).reduce((sum) => sum + 100, 0));
  assert.equal(result.proposals.length, 100);
});

test("Fehler einzelner Stellen werden genannt, Fehler für alle und Abbruch stoppen; Formuliertes bleibt", async () => {
  const items = (body: AiSourceStageRequest<"analyze">) => ({ items: body.units.map((entry) => ({ text: `Inhalt ${entry.label}`, weight: 2 as const, sources: [entry.id] })), warnings: [] });
  const failing = await runAiSourceCards({ units: Array.from({ length: 9 }, (_, index) => unit(index + 1)), settings: custom(3), signal: new AbortController().signal, request: checked(async (body) => {
    if (body.stage === "analyze") { if (body.units[0].label === "Seite 1") throw new AiSourceCardsError("invalid_response", "Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut."); return items(body); }
    if (body.stage === "select") return { selected: body.items.slice(0, body.count).map((item) => item.id) };
    return { cards: body.items.map((item) => card(`${item}?`)), warnings: [], discarded: 0 };
  }) });
  assert.deepEqual(failing.proposals.map((proposal) => proposal.front), ["Inhalt Seite 4?", "Inhalt Seite 5?", "Inhalt Seite 6?"]);
  assert.deepEqual(describeAiSourceCardsRun(failing), ["Seite 1 bis Seite 3 konnte nicht ausgewertet werden: Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut."]);

  const limited = await runAiSourceCards({ units: Array.from({ length: 9 }, (_, index) => unit(index + 1)), settings: custom(3), signal: new AbortController().signal, request: checked(async (body) => {
    if (body.stage === "analyze" && body.units[0].label === "Seite 1") return items(body);
    throw new AiSourceCardsError("rate_limited", "Gerade wurden zu viele Karten angefordert.");
  }) });
  assert.deepEqual(describeAiSourceCardsRun(limited), ["Gestoppt: Gerade wurden zu viele Karten angefordert. Seite 4 bis Seite 6; Seite 7 bis Seite 9 wurden nicht ausgewertet."]);

  const stopped = await runAiSourceCards({ units: Array.from({ length: 9 }, (_, index) => unit(index + 1)), settings: custom(3), signal: new AbortController().signal, request: checked(async (body) => {
    if (body.stage === "analyze") return items(body);
    throw new AiSourceCardsError("invalid_response", "Die KI hat keine gültige Auswahl geliefert.");
  }) });
  assert.deepEqual([stopped.proposals, stopped.stopped], [[], { reason: "error", message: "Die KI hat keine gültige Auswahl geliefert." }]);

  const controller = new AbortController();
  let writes = 0;
  const cancelled = await runAiSourceCards({ units: Array.from({ length: 60 }, (_, index) => unit(index + 1, 1_000)), settings: custom(60), signal: controller.signal, request: checked(async (body, signal) => {
    if (signal.aborted) throw new DOMException("Abgebrochen", "AbortError");
    if (body.stage === "analyze") return items(body);
    if (body.stage === "select") return { selected: body.items.map((item) => item.id) };
    if (++writes === 1) { const answer = { cards: body.items.map((item) => card(`${item}?`)), warnings: [], discarded: 0 }; controller.abort(); return answer; }
    throw new DOMException("Abgebrochen", "AbortError");
  }) });
  assert.ok(cancelled.proposals.length > 0 && cancelled.unwritten > 0);
  assert.deepEqual(cancelled.stopped, { reason: "cancelled" });
  assert.deepEqual(describeAiSourceCardsRun(cancelled), [`Abgebrochen. Die KI hat zu ${cancelled.unwritten} Lerninhalten keine Karte erstellt.`]);
});

const okResponse = (cards: GeneratedSourceCard[]) => ({ cards, warnings: [], discarded: 0, model: "openai/gpt-6-luna", privacyMode: "zdr", promptVersion: "source-cards-v7", usage: null });

test("Der Abruf sendet die Sitzung mit und prüft die Antwort gegen Anfrage und Vertrag", async () => {
  const supabase = { auth: { getSession: async () => ({ data: { session: { access_token: "session-test" } }, error: null }) } } as unknown as NonNullable<Parameters<typeof requestAiSourceCards>[2]>;
  const job = { id: "0c9d3f2e-6a51-4b7a-9f0e-3d1c5b8a7e42", feature: "source_cards" as const };
  const request = { stage: "cards" as const, settings, units: [{ id: "s1", label: "Seite 1", text: "ATP ist ein Energieträger." }], count: 2, items: [] };
  const signal = new AbortController().signal;
  const result = await requestAiSourceCards(request, job, supabase, signal, async (url, init) => {
    assert.equal(url, "/api/ai/source-cards");
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer session-test");
    assert.deepEqual(JSON.parse(String(init?.body)), { ...request, job });
    return new Response(JSON.stringify(okResponse([card("Was ist ATP?")])));
  });
  assert.deepEqual(result, { cards: [card("Was ist ATP?")], warnings: [], discarded: 0 });
  await assert.rejects(requestAiSourceCards(request, job, null, signal), (error: Error & { code?: string }) => error.code === "auth_unavailable");
  const twoCorrect = { ...card("Welche?"), form: "single-choice" as const, back: "", options: [{ text: "A", correct: true }, { text: "B", correct: true }] };
  for (const cards of [[card("Unbekannt?", ["s9"])], [card("A?"), card("B?"), card("C?")], [{ ...card("Form?"), form: "cloze" as const, front: "{{c1::x}}", back: "" }], [twoCorrect]]) {
    const restricted = { ...request, settings: { ...settings, cardForms: cards[0] === twoCorrect ? ["single-choice" as const] : ["basic" as const] } };
    await assert.rejects(requestAiSourceCards(restricted, job, supabase, signal, async () => new Response(JSON.stringify(okResponse(cards)))), /keine brauchbaren Karten/);
  }
  const select = { stage: "select" as const, settings, count: 2, items: [{ id: "i1", text: "ATP", weight: 2 as const, place: "Seite 1" }, { id: "i2", text: "ADP", weight: 1 as const, place: "Seite 1" }] };
  const { cards: _cards, discarded: _discarded, warnings: _warnings, ...route } = okResponse([]);
  await assert.rejects(requestAiSourceCards(select, job, supabase, signal, async () => new Response(JSON.stringify({ ...route, selected: ["i1", "i1"] }))), /keine brauchbaren Karten/);
  await assert.rejects(requestAiSourceCards(request, job, supabase, signal, async () => new Response(JSON.stringify({ error: { code: "rate_limited", message: "Später erneut versuchen." } }), { status: 429 })), (error: Error & { code?: string }) => error.code === "rate_limited");
});

test("Vorschläge werden zu gültigen Inhalten: Antwort, Erklärung und Stelle in getrennten Feldern, Text bleibt Text", () => {
  const place = (proposal: GeneratedSourceCard) => ({ ...proposal, id: "p1", sourceLabels: ["Seite 2", "Seite 3"] });
  const basic = proposalNoteContent(place({ ...card("Was ist <ATP>?"), explanation: "Trägt Energie.\nIn jeder Zelle." }), "skript.pdf");
  assert.deepEqual(basic.fields.map(({ name, role, html }) => [name, role, html]), [
    ["Vorderseite", "prompt", "Was ist &lt;ATP&gt;?"],
    ["Rückseite", "answer", "Antwort"],
    ["Erklärung", "extra", "Trägt Energie.<br>In jeder Zelle."],
    ["Quelle", "source", "skript.pdf · Seite 2; Seite 3"],
  ]);
  const cloze = proposalNoteContent(place({ form: "cloze", front: "ATP liegt in der {{c1::Zelle}}.", back: "", options: [], explanation: "", sources: ["s1"] }), "Eingefügter Text");
  assert.equal(cloze.interaction.kind, "cloze");
  assert.deepEqual(cloze.fields.map(({ role, html }) => [role, html]), [["prompt", "ATP liegt in der {{c1::Zelle}}."], ["extra", ""], ["source", "Eingefügter Text · Seite 2; Seite 3"]]);
  const choice = proposalNoteContent(place({ form: "multiple-choice", front: "Was gilt?", back: "", options: [{ text: "A & B", correct: true }, { text: "C", correct: false }], explanation: "Weil.", sources: ["s1"] }), "x.md");
  assert.deepEqual(choice.interaction.kind === "choice" && choice.interaction.options.map(({ html, correct }) => [html, correct]), [["A &amp; B", true], ["C", false]]);
  for (const content of [basic, cloze, choice]) assert.equal(createNote({ content, deckId: "deck" }).cards.length, 1);
});

test("Übernahme speichert nacheinander, der erste Vorschlag legt den Stapel an, ein Fehler hält an und nennt den Stand", async () => {
  const content = proposalNoteContent({ ...card("Was ist ATP?"), id: "p1", sourceLabels: ["Seite 1"] }, "skript.pdf");
  const proposals = ["p1", "p2", "p3"].map((id) => ({ id, content }));
  const calls: Array<string | null> = [];
  const save = async ({ deckId }: { deckId: string | null }) => {
    calls.push(deckId);
    if (calls.length === 3) return null;
    return { deck: { id: "deck-neu" }, cardIds: ["card"] };
  };
  assert.deepEqual(await saveProposals(proposals, { deckId: null, deckName: "Skript" }, save), { deckId: "deck-neu", saved: 2, createdCards: 2, error: "Die Karte konnte nicht gespeichert werden." });
  assert.deepEqual(calls, [null, "deck-neu", "deck-neu"]);
  const thrown = await saveProposals(proposals, { deckId: "deck-alt", deckName: "Skript" }, async () => { throw new Error("Speicher voll."); });
  assert.deepEqual(thrown, { deckId: "deck-alt", saved: 0, createdCards: 0, error: "Speicher voll." });
  assert.deepEqual(await saveProposals(proposals, { deckId: "deck-alt", deckName: "Skript" }, async () => ({ deck: { id: "deck-alt" }, cardIds: ["a", "b"] })), { deckId: "deck-alt", saved: 3, createdCards: 6, error: null });
});

test("Teilweise gespeichert: die Aufforderung steht einmal da, auch wenn der Fehler sie schon enthält", () => {
  assert.equal(partlySavedMessage(2, 3, "Der Download ist unvollständig. Versuche es erneut."), "2 von 3 gespeichert. Der Download ist unvollständig. Die übrigen sind noch hier. Versuche es erneut.");
  assert.equal(partlySavedMessage(0, 3, "Speicher voll."), "0 von 3 gespeichert. Speicher voll. Die übrigen sind noch hier. Versuche es erneut.");
});

test("Eine Wiederholung der Übernahme bleibt im gewählten oder im zuvor angelegten Stapel", async () => {
  const decks = [
    { id: "alt", name: "Skript", parentDeckId: null, deletedAt: null },
    { id: "neu", name: "Skript 2", parentDeckId: null, deletedAt: null },
    { id: "unter", name: "Skript", parentDeckId: "alt", deletedAt: null },
    { id: "weg", name: "Gelöscht", parentDeckId: null, deletedAt: "2026-11-19T00:00:00.000Z" },
  ];
  const before = new Set(["alt", "unter", "weg"]);
  assert.equal(adoptionDeckId(decks, "alt", "Skript", before), "alt");
  assert.equal(adoptionDeckId(decks, null, "Skript", before), "neu");
  assert.equal(adoptionDeckId(decks, "weg", "Skript", before), "neu");
  assert.equal(adoptionDeckId(decks, null, "Skript", new Set(decks.map((deck) => deck.id))), null);
  assert.equal(adoptionDeckId(decks, "fehlt", "Anderes", before), null);
  const renamed = [{ id: "plus", name: "Zellbiologie Kapitel 3+", parentDeckId: null, deletedAt: null }];
  assert.equal(adoptionDeckId(renamed, null, "Zellbiologie   Kapitel 3", new Set()), "plus");
});

test("Stellen folgen auch Absätzen ohne Leerzeile, Code-Blöcke bleiben ganz, Tabellenzellen über mehrere Zeilen zählen als ein Datensatz", () => {
  const lines = Array.from({ length: 12 }, (_, index) => `Absatz ${index + 1}: ${"w ".repeat(170)}`).join("\n");
  const pasted = splitAiSource(text(lines, "kopiert.txt"));
  assert.equal(pasted.units.length, 3);
  assert.ok(pasted.units.every((unit) => unit.text.length <= 1_600));
  const code = splitAiSource(text(["# Beispiel", "So geht es:", "```python", "a = 1", "", "b = 2", "```", "Fertig."].join("\n")));
  assert.deepEqual(labels(code), ["Beispiel · Zeilen 1–8"]);
  const records = ["Begriff,Erklärung", ...Array.from({ length: 9 }, (_, index) => `B${index + 1},kurz`), "B10,\"zwei", "Zeilen\"", "B11,kurz"].join("\n");
  const table = splitAiSource(text(records, "liste.csv"));
  assert.deepEqual(labels(table), ["Zeilen 2–12", "Zeile 13"]);
  assert.match(table.units[0].text, /B10,"zwei\nZeilen"$/);
});
