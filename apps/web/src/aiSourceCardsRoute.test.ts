import assert from "node:assert/strict";
import test from "node:test";
import { buildSourceCardsToolPayload, extractGeneratedSourceCards } from "../../../api/ai/source-cards.ts";
import { OPENROUTER_MODEL } from "../../../server/aiRoute.ts";
import { parseAiSourceCardsRequest, parseGeneratedSourceStage, type AiSourceStageRequest } from "#core/aiSourceCardsContract.ts";
import { createAiSourceCreationDraft, type AiSourceSettings } from "#core/aiSourceCreation.ts";

const { wishes: _wishes, ...defaults } = createAiSourceCreationDraft().settings;
const settings = { ...defaults, cardForms: ["basic", "cloze", "single-choice", "multiple-choice"] as AiSourceSettings["cardForms"], wishes: "Schwerpunkt Atmungskette" };
const request = {
  stage: "cards" as const,
  settings,
  units: [{ id: "s1", label: "Seite 1", text: "ATP ist der wichtigste Energieträger der Zelle." }, { id: "s2", label: "Seite 2", text: "Die Atmungskette liegt in der inneren Mitochondrienmembran." }],
  count: 45,
  items: [] as string[],
};
const input = parseAiSourceCardsRequest(request) as AiSourceStageRequest<"cards">;
type Schema = { maxItems?: number; enum?: unknown[]; items?: Schema; properties?: Record<string, Schema> };
/** The tool schema of one stage, read as plain JSON. */
const toolSchema = (payload: ReturnType<typeof buildSourceCardsToolPayload>) => (JSON.parse(JSON.stringify(payload.tools[0].function.parameters)) as Schema).properties!;
const parseCards = (value: unknown, body: AiSourceStageRequest<"cards"> = input) => parseGeneratedSourceStage(value, body);
const basic = { form: "basic", front: "Was ist der wichtigste Energieträger der Zelle?", back: "ATP", options: [], explanation: "", sources: ["s1"] };
const cloze = { form: "cloze", front: "Die Atmungskette liegt in der {{c1::inneren Mitochondrienmembran}}.", back: "", options: [], explanation: "", sources: ["s2"] };
const single = { form: "single-choice", front: "Wo liegt die Atmungskette?", back: "", options: [{ text: "Innere Mitochondrienmembran", correct: true }, { text: "Zellkern", correct: false }], explanation: "Laut Seite 2.", sources: ["s2"] };
const multiple = { ...single, form: "multiple-choice", front: "Was gilt für ATP und die Atmungskette?", options: [{ text: "ATP trägt Energie", correct: true }, { text: "Die Kette liegt innen", correct: true }, { text: "ATP ist ein Enzym", correct: false }], sources: ["s1", "s2"] };
const generated = { cards: [basic, cloze, single, multiple], warnings: [] };
const analyze = { stage: "analyze" as const, settings, units: request.units, count: 3 };
const selection = { stage: "select" as const, settings, count: 2, items: [
  { id: "i1", text: "ATP ist der wichtigste Energieträger der Zelle.", weight: 3, place: "Seite 1" },
  { id: "i2", text: "Die Atmungskette liegt in der inneren Mitochondrienmembran.", weight: 2, place: "Seite 2" },
  { id: "i3", text: "Die Seite 2 nennt die Membran.", weight: 1, place: "Seite 2" },
] };
const completion = (value: unknown = generated, name = "create_source_cards", finish_reason = "tool_calls") => ({ model: OPENROUTER_MODEL, choices: [{ finish_reason, message: { tool_calls: [{ function: { name, arguments: JSON.stringify(value) } }] } }], usage: { prompt_tokens: 2_000, completion_tokens: 800, total_tokens: 2_800, cost: 0.002 } });
test("Quellenkarten-Tool nutzt das feste Modell mit ZDR, trennt Auftrag und Material und bindet Formen, Belege und Menge", () => {
  const payload = buildSourceCardsToolPayload(parseAiSourceCardsRequest({ ...request, settings: { ...settings, cardForms: ["basic", "cloze"] }, count: 7 }));
  assert.equal(payload.model, OPENROUTER_MODEL);
  assert.deepEqual(payload.provider, { require_parameters: true, data_collection: "deny", zdr: true });
  assert.equal(payload.tool_choice.function.name, "create_source_cards");
  const system = payload.messages[0].content;
  assert.match(system, /Kartenmenge: Erstelle Karten für die Kernaussagen und wichtigen Zusammenhänge\./);
  assert.match(system, /Erstelle 7 Karten\. Trägt das Material weniger/);
  assert.ok(system.includes(JSON.stringify("Schwerpunkt Atmungskette")));
  assert.doesNotMatch(system, /ATP ist der wichtigste/);
  assert.deepEqual(JSON.parse(payload.messages[1].content), { material: request.units });
  const card = toolSchema(payload).cards;
  assert.equal(card.maxItems, 7);
  assert.deepEqual(card.items!.properties!.form.enum, ["basic", "cloze"]);
  assert.deepEqual(card.items!.properties!.sources.items!.enum, ["s1", "s2"]);
  assert.equal(toolSchema(buildSourceCardsToolPayload(input)).cards.maxItems, 45);
});

test("Alle vier Kartenformen kommen mit Beleg, Modell und Kosten zurück", () => {
  const result = extractGeneratedSourceCards(completion(), input);
  assert.deepEqual(result.cards.map((card) => card.form), ["basic", "cloze", "single-choice", "multiple-choice"]);
  assert.equal(result.discarded, 0);
  assert.equal(result.privacyMode, "zdr");
  assert.equal(result.promptVersion, "source-cards-v7");
  assert.equal(result.usage?.totalTokens, 2_800);
});

test("Ungültige, nicht erlaubte, unbelegte oder wiederholte Vorschläge werden verworfen und gezählt", () => {
  const rejected = [
    { ...basic, front: "Wofür steht ATP?", back: "" },
    { ...basic, front: "Was ist ATP genau?", options: single.options },
    { ...cloze, front: "Die Atmungskette liegt in der Membran." },
    { ...cloze, front: "{{c1::ATP}} und {{c2::ADP}} sind Nukleotide." },
    { ...cloze, front: "{{c1::ATP}} und {{c1::ADP}} sind Nukleotide." },
    { ...cloze, front: "Die {{c1::Atmungskette}} liegt innen.", explanation: "Siehe {{c1::Membran}}." },
    { ...basic, front: "Die Atmungskette liegt in der {{c1::inneren Membran}}.", back: "innere Membran" },
    { ...cloze, front: "Die {{c1:: }} liegt innen." },
    { ...single, options: single.options.map((option) => ({ ...option, correct: true })) },
    { ...single, options: [single.options[0]] },
    { ...single, options: [single.options[0], { text: "innere  mitochondrienmembran", correct: false }] },
    { ...multiple, options: multiple.options.map((option) => ({ ...option, correct: true })) },
    { ...basic, front: "Wofür steht ATP?", sources: ["s9"] },
    { ...basic, front: "Wofür steht ATP?", sources: ["s1", "s1"] },
    { ...basic, front: "Ein ungültiges Feld", html: "<b>x</b>" },
    { ...basic, front: "Was ist der wichtigste Energieträger der Zelle?" },
  ];
  const result = parseCards({ cards: [basic, ...rejected], warnings: ["Seite 2 ist knapp.", " "] });
  assert.deepEqual(result.cards, [basic]);
  assert.equal(result.discarded, rejected.length);
  assert.deepEqual(result.warnings, ["Seite 2 ist knapp."]);
  assert.deepEqual(parseCards({ cards: [{ ...cloze, front: "Die {{c1::Atmungskette::Prozess}} liegt innen." }], warnings: [] }).discarded, 0);
});

test("Formeln mit geschweiften Klammern bleiben erhalten, eine Lösung außerhalb von Frage–Antwort fällt weg", () => {
  const formula = { ...basic, front: "Wie lautet die Ableitung von e^{x^{2}}?", back: "2x·e^{x^{2}}" };
  const choiceWithBack = { ...single, back: "Innere Mitochondrienmembran" };
  const result = parseCards({ cards: [formula, choiceWithBack], warnings: [] });
  assert.deepEqual(result.cards, [formula, { ...choiceWithBack, back: "" }]);
  const basicOnly = parseAiSourceCardsRequest({ ...request, settings: { ...settings, cardForms: ["basic"] } }) as AiSourceStageRequest<"cards">;
  assert.deepEqual(parseCards(generated, basicOnly), { cards: [basic], warnings: [], discarded: 3 });
});

test("Vorschläge über der erbetenen Anzahl und unbrauchbare Hinweise fallen einzeln heraus", () => {
  const result = parseCards({ cards: [{ ...basic, back: "" }, ...generated.cards], warnings: [] }, parseAiSourceCardsRequest({ ...request, count: 2 }) as AiSourceStageRequest<"cards">);
  assert.deepEqual(result.cards, [basic, cloze]);
  assert.equal(result.discarded, 3);
  const many = Array.from({ length: 46 }, (_, index) => ({ ...basic, front: `Frage ${index + 1}?` }));
  const warnings = [...Array.from({ length: 9 }, (_, index) => `Hinweis ${index + 1}`), "x".repeat(601), 7];
  const capped = parseCards({ cards: many, warnings });
  assert.equal(capped.cards.length, 45);
  assert.equal(capped.discarded, 1);
  assert.deepEqual(capped.warnings, Array.from({ length: 8 }, (_, index) => `Hinweis ${index + 1}`));
});

test("Abgeschnittene oder falsch aufgebaute Antworten werden ganz verworfen", () => {
  assert.throws(() => extractGeneratedSourceCards(completion(generated, "create_source_cards", "length"), input), { code: "invalid_provider_response", message: /keine brauchbaren Karten/ });
  assert.throws(() => extractGeneratedSourceCards(completion(generated, "other"), input), { code: "invalid_tool_call", message: /keine brauchbaren Karten/ });
  assert.throws(() => extractGeneratedSourceCards(completion({ cards: [basic] }), input), /keine brauchbaren Karten/);
  assert.throws(() => extractGeneratedSourceCards(completion({ ...generated, extra: "Ergänzung" }), input), /keine brauchbaren Karten/);
});

test("Auftrag ohne Kartenform, mit doppelten Abschnitten, Ergänzungsschalter, falscher Anzahl oder zu großem Abschnitt wird abgewiesen", () => {
  for (const value of [
    { ...request, settings: { ...settings, cardForms: [] } },
    { ...request, settings: { ...settings, cardForms: ["basic", "basic"] } },
    { ...request, settings: { ...settings, allowExtraInformation: true } },
    { ...request, units: [request.units[0], request.units[0]] },
    { ...request, units: [] },
    { ...request, count: 0 },
    { ...request, count: 46 },
    { ...request, settings: { ...settings, count: 101 } },
    { ...request, count: 2, items: ["Nur ein Lerninhalt"] },
    { ...request, avoid: [] },
    { ...analyze, count: 46 },
    { ...selection, count: 101 },
    { ...selection, items: [selection.items[0], selection.items[0]] },
    { ...selection, items: [{ ...selection.items[0], weight: 4 }] },
  ]) assert.throws(() => parseAiSourceCardsRequest(value), (error: Error & { code?: string }) => error.code === "invalid_request");
  assert.throws(() => parseAiSourceCardsRequest({ ...request, units: [{ id: "s1", label: "Seite 1", text: "x".repeat(6_001) }] }), (error: Error & { code?: string }) => error.code === "portion_too_large");
  const longItems = Array.from({ length: 300 }, (_, index) => ({ id: `i${index + 1}`, text: "x".repeat(300), weight: 2, place: "Seite 1" }));
  assert.throws(() => parseAiSourceCardsRequest({ ...selection, items: longItems }), (error: Error & { code?: string }) => error.code === "portion_too_large");
});

test("Die Analyse hält belegte Lerninhalte mit Lernwert fest, die Auswahl nennt nur bekannte Lerninhalte", () => {
  const analysis = buildSourceCardsToolPayload(parseAiSourceCardsRequest(analyze));
  assert.equal(analysis.tool_choice.function.name, "record_learning_items");
  assert.match(analysis.messages[0].content, /Erfasse höchstens 3 eigenständige Lerninhalte/);
  assert.match(analysis.messages[0].content, /nicht nach Position oder Länge/);
  assert.deepEqual(JSON.parse(analysis.messages[1].content), { material: request.units });
  const items = toolSchema(analysis).items;
  assert.deepEqual([items.maxItems, items.items!.properties!.weight.enum, items.items!.properties!.sources.items!.enum], [3, [1, 2, 3], ["s1", "s2"]]);
  const parsedAnalysis = parseAiSourceCardsRequest(analyze) as AiSourceStageRequest<"analyze">;
  const item = { text: "ATP trägt Energie.", weight: 3, sources: ["s1"] };
  const found = parseGeneratedSourceStage({ items: [item, { ...item, text: " atp trägt  Energie. " }, { ...item, text: "Unbelegt.", sources: ["s9"] }, { ...item, text: "Zu schwer.", weight: 5 }, { ...item, text: "B." }, { ...item, text: "C." }, { ...item, text: "D." }], warnings: [] }, parsedAnalysis);
  assert.deepEqual(found.items.map((entry) => entry.text), ["ATP trägt Energie.", "B.", "C."]);

  const choice = buildSourceCardsToolPayload(parseAiSourceCardsRequest(selection));
  assert.equal(choice.tool_choice.function.name, "select_learning_items");
  assert.match(choice.messages[0].content, /Wähle 2 verschiedene Lerninhalte/);
  assert.match(choice.messages[0].content, /Ein zentraler Inhalt am Ende zählt so viel wie einer am Anfang/);
  assert.deepEqual(JSON.parse(choice.messages[1].content), { items: selection.items });
  assert.deepEqual(toolSchema(choice).selected.items!.enum, ["i1", "i2", "i3"]);
  const parsedSelection = parseAiSourceCardsRequest(selection) as AiSourceStageRequest<"select">;
  assert.deepEqual(parseGeneratedSourceStage({ selected: ["i9", "i2", "i2", "i1", "i3"] }, parsedSelection), { selected: ["i2", "i1"] });
  assert.deepEqual(extractGeneratedSourceCards(completion({ selected: ["i1"] }, "select_learning_items"), parsedSelection).selected, ["i1"]);
  assert.throws(() => extractGeneratedSourceCards(completion({ items: [] }, "record_learning_items"), parsedAnalysis), /keine brauchbaren Karten/);
});

test("Ausgewählte Lerninhalte werden je genau eine Karte mit ihrem Material", () => {
  const writing = parseAiSourceCardsRequest({ ...request, count: 2, items: ["ATP trägt Energie.", "Die Atmungskette liegt innen."] });
  const payload = buildSourceCardsToolPayload(writing);
  assert.match(payload.messages[0].content, /Erstelle zu jedem Lerninhalt genau eine Karte in derselben Reihenfolge/);
  assert.deepEqual(JSON.parse(payload.messages[1].content), { material: request.units, items: ["ATP trägt Energie.", "Die Atmungskette liegt innen."] });
  assert.equal(toolSchema(payload).cards.maxItems, 2);
});
