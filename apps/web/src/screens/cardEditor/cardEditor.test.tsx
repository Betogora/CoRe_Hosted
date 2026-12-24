import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { addCardVariant, createBasicNote, createCoreDeck, createManualNoteContent, createNote, editVariantText, noteEditorValue, planNoteContentChange, validateNoteEditorValue } from "#core/coreModel.ts";
import { AI_CARD_VARIANT_PROMPT_VERSIONS } from "#core/aiCardVariantContract.ts";
import { cardEditorTitle, draftChangeSummary, variantStateMarks } from "./cardEditorModel.ts";
import { draftBaseGraph } from "./CardEditorContentTab.tsx";
import { CardEditorStudyTab } from "./CardEditorStudyTab.tsx";
import { CardEditorVariantsTab } from "./CardEditorVariantsTab.tsx";
import { RetrievabilityChart } from "./RetrievabilityChart.tsx";
import type { CardEditorServices } from "#data/cardCommands.ts";

const NOW = "2026-08-06T10:00:00.000Z";
const services: CardEditorServices = {
  flagNames: [],
  runCardAction: async () => ({ changedCount: 1, undo: async () => ({ restoredCount: 1, skippedCount: 0 }) }),
  buryCards: async () => [],
  editVariant: async () => undefined,
  replaceVariant: async () => undefined,
  updateVariant: async () => undefined,
  removeNoteMedia: async () => null,
  listReviewEvents: async () => [],
  listTagDirectory: async () => [],
  listNoteTypes: async () => [],
  listExamsForDeck: async () => [],
  prefetchCard: () => undefined,
  cloud: null,
  openFlagNames: () => undefined,
  openSyncConflicts: () => undefined,
};

function renderVariants(card = createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.").cards[0]) {
  const graph = createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.");
  const deck = createCoreDeck({ id: "deck", name: "Biologie", source: "manual", cards: [card] });
  return renderToStaticMarkup(<CardEditorVariantsTab now={NOW} deck={deck} note={graph.note} card={card} services={services} onGenerateVariant={async () => undefined} onOpenDeckSettings={() => undefined} />);
}

test("the variants tab shows the original, state marks and one row of actions per variant", () => {
  const card = addCardVariant(createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.").cards[0], { front: "Wofür steht ATP?", back: "Energie", qualityStatus: "active", isActive: true });
  const markup = renderVariants(card);
  const original = markup.match(/data-testid="card-variant-original"[\s\S]*?<\/li>/)?.[0] ?? "";
  assert.match(original, />Original<\/span><div[^>]*><p>Was ist ATP\?<\/p><p>Ein Energieträger\.<\/p>/);
  assert.match(original, /core-tag-info[^>]*>als Nächstes</, "das Original ist als Nächstes dran");
  assert.match(markup, />Variante 1<\/span>[\s\S]*?core-tag core-tag-success[^>]*>aktiv</);
  assert.match(markup, /aria-label="Variante 1 bearbeiten"/);
  assert.match(markup, /aria-label="Weitere Aktionen für Variante 1"/);
  assert.doesNotMatch(markup, /reaktivieren/);
  assert.match(markup, /data-testid="variant-readiness"[^>]*>0 Tage Haltbarkeit, Varianten ab \d+ Tagen\. Varianten kommen erst nach der nächsten richtigen Wiederholung\./);
  assert.match(markup, /Stapeleinstellungen/);
  assert.match(markup, />Weitere Variante generieren</);
});

test("a mature card names its next variant; at the maximum no further one is offered", () => {
  const base = createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.").cards[0];
  const mature = { ...base, study: { ...base.study, state: "review" as const, reps: 5, stability: 60, difficulty: 5, lastRating: "good" as const, lastReviewedAt: "2026-07-20T10:00:00.000Z", dueAt: NOW, extra: { ...base.study.extra, stabilityFast: 60, variantStage: 0 } } };
  const card = addCardVariant(addCardVariant(mature, { front: "Wofür steht ATP?", back: "Energie" }, "2026-07-01T10:00:00.000Z"), { front: "Wozu dient ATP?", back: "Energie" }, "2026-07-02T10:00:00.000Z");
  const markup = renderVariants(card);
  assert.match(markup, /data-testid="card-variant"><span[^>]*>Variante 1<(?:(?!<\/li>)[\s\S])*>als Nächstes</);
  assert.doesNotMatch(markup.match(/data-testid="card-variant-original"[\s\S]*?<\/li>/)?.[0] ?? "", /als Nächstes/);
  assert.equal(markup.match(/>als Nächstes</g)?.length, 1);
  assert.doesNotMatch(markup, /Weitere Variante generieren/);
});

test("a failed or refused generation keeps the learning state in view and offers another try", () => {
  const card = createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.").cards[0];
  const refused = (state: "not_rephrasable" | null, failures: number) => renderVariants({ ...card, variantRefusal: { state, failures, promptVersion: AI_CARD_VARIANT_PROMPT_VERSIONS.basic, contentRevision: 1, updatedAt: NOW } });
  assert.match(refused(null, 1), />Erstellung fehlgeschlagen<[\s\S]*Dein Lernstand bleibt erhalten\.[\s\S]*>Erneut versuchen</);
  const notRephrasable = refused("not_rephrasable", 0);
  assert.match(notRephrasable, />Bleibt beim Original</);
  assert.doesNotMatch(notRephrasable, /Die KI/);
});

test("variants stay manageable when the question lost its text and the card has no source any more", () => {
  const card = addCardVariant(createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.").cards[0], { front: "Wofür steht ATP?", back: "Energie" });
  const outdated = { ...card, variants: card.variants.map((variant) => ({ ...variant, isActive: false, meta: { ...variant.meta, outdated: true } })) };
  const graph = createBasicNote("deck", '<img src="atp.png" alt="">', "Ein Energieträger.");
  const deck = createCoreDeck({ id: "deck", name: "Biologie", source: "manual", cards: [outdated] });
  const markup = renderToStaticMarkup(<CardEditorVariantsTab now={NOW} deck={deck} note={graph.note} card={outdated} services={services} onGenerateVariant={async () => undefined} onOpenDeckSettings={() => undefined} />);
  assert.doesNotMatch(markup, /card-variant-original/);
  assert.match(markup, />Wofür steht ATP\?</);
  assert.match(markup, />veraltet</);
  assert.match(markup, /aria-label="Variante 1 bearbeiten"/);
  assert.match(markup, /aria-label="Weitere Aktionen für Variante 1"/);
  assert.match(markup, />Frage oder Antwort fehlt\.</);
});

test("a typed card's variant row shows the card's own answer, which the review asks for, not an older rephrased one", () => {
  const typed = createNote({ deckId: "deck", content: createManualNoteContent({ kind: "basic", front: "Symbol für Gold?", back: "Au", typeIn: true }) });
  const card = addCardVariant(typed.cards[0], { front: "Welches Elementsymbol hat Gold?", back: "Gold hat das Symbol Au" });
  const deck = createCoreDeck({ id: "deck", name: "Chemie", source: "manual", cards: [card] });
  const markup = renderToStaticMarkup(<CardEditorVariantsTab now={NOW} deck={deck} note={typed.note} card={card} services={services} onGenerateVariant={async () => undefined} onOpenDeckSettings={() => undefined} />);
  assert.match(markup, />Welches Elementsymbol hat Gold\?<\/p><p[^>]*>Au<\/p>/);
  assert.doesNotMatch(markup, /Gold hat das Symbol Au/);
});

test("reported, excluded and outdated variants carry their marks; edited ones and the next one say so", () => {
  const base = addCardVariant(createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.").cards[0], { front: "Wofür steht ATP?", back: "Energie", qualityStatus: "active", isActive: true });
  const reported = { ...base, variants: base.variants.map((variant) => ({ ...variant, isActive: false, qualityStatus: "flagged" as const, feedback: [{ id: "f", type: "unklar_formuliert" as const, note: "", createdAt: NOW }] })) };
  const reportedMarkup = renderVariants(reported);
  assert.match(reportedMarkup, />gemeldet: unklar formuliert</);
  assert.match(reportedMarkup, /data-testid="variant-active-count"[^>]*>0 von \d+ aktiv</);
  assert.equal(variantStateMarks(reported.variants[0], false).reactivatable, true);

  const outdated = { ...base, variants: base.variants.map((variant) => ({ ...variant, isActive: false, meta: { ...variant.meta, outdated: true } })) };
  const outdatedMarkup = renderVariants(outdated);
  assert.match(outdatedMarkup, />veraltet</);
  assert.match(outdatedMarkup, />Veraltete Variante ersetzen</);

  const edited = editVariantText(base, base.variants[0].id, { front: "Eigene Frage", back: "Eigene Antwort" }, NOW);
  assert.deepEqual(variantStateMarks(edited.variants[0], true).marks.map((mark) => mark.label), ["aktiv", "bearbeitet"]);
  assert.deepEqual(variantStateMarks(edited.variants[0], true, true).marks.map((mark) => mark.label), ["aktiv", "als Nächstes", "bearbeitet"]);
});

test("the study tab leads with the figures and names state, history count and the leech with its time", () => {
  const graph = createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.");
  const card = graph.cards[0];
  const reviewed = { ...card, study: { ...card.study, state: "review" as const, reps: 9, lapses: 8, stability: 30, difficulty: 6.4, intervalDays: 21, lastReviewedAt: "2026-07-20T10:00:00.000Z", leechedAt: "2026-07-20T10:00:00.000Z", extra: { ...card.study.extra, stabilityFast: 30 } } };
  const markup = renderToStaticMarkup(<CardEditorStudyTab graph={{ note: graph.note, cards: [reviewed] }} card={reviewed} now={NOW} services={services} />);
  const figures = markup.match(/data-testid="card-study-figures"[\s\S]*?<\/dl>/)?.[0] ?? "";
  assert.deepEqual([...figures.matchAll(/<dt[^>]*>([^<]+)</g)].map((match) => match[1]), ["Abrufwahrscheinlichkeit", "Lernstand", "Haltbarkeit", "Intervall", "Schwierigkeit", "Nächste Fälligkeit"]);
  assert.match(figures, /<b>6,4<\/b><small> von 10<\/small>/);
  assert.match(figures, /<b>21<\/b><small> Tage<\/small>/);
  assert.match(figures, /<b>(Jung|Reif)<\/b>/);
  assert.match(markup, />9 Wiederholungen, 8 Fehler</);
  assert.match(markup, /<dt>Zustand<\/dt><dd>Wiederholung</);
  assert.match(markup, /<dt>Letzte Wiederholung<\/dt><dd[^>]*>20\.07\.2026</);
  assert.match(markup, /Lernbremse seit 20\.07\.2026/);
  assert.match(markup, />Lernstand zurücksetzen …</);
  assert.doesNotMatch(markup, /XP/);
});

test("a new card names its state once, without figures; a planned day and a suspension stay visible", () => {
  const graph = createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.", { createdAt: NOW });
  const render = (card = graph.cards[0]) => renderToStaticMarkup(<CardEditorStudyTab graph={graph} card={card} now={NOW} services={services} />);
  const fresh = render();
  assert.doesNotMatch(fresh, /card-study-figures|card-review-curve|Nächste Fälligkeit|Wiederholungen|Lernstand zurücksetzen/);
  assert.match(fresh, /<dt>Zustand<\/dt><dd>Neu</);
  const planned = render({ ...graph.cards[0], status: "suspended", study: { ...graph.cards[0].study, dueAt: "2027-01-05T10:00:00.000Z" } });
  assert.match(planned, /<dt>Zustand<\/dt><dd>Neu, ausgesetzt</);
  assert.match(planned, /<dt>Nächste Fälligkeit<\/dt><dd[^>]*>05\.01\.2027</);
  const unanswered = render({ ...graph.cards[0], study: { ...graph.cards[0].study, state: "review", intervalDays: 21, stability: 21 } });
  assert.match(unanswered, /<b>21<\/b><small> Tage<\/small>/);
});

test("the retrievability chart draws axes, target line, curve and forgotten answers as its own SVG", () => {
  const start = Date.parse("2026-04-01T00:00:00.000Z");
  const now = start + 100 * 86_400_000;
  const markup = renderToStaticMarkup(<RetrievabilityChart now={now} targetPercent={91.6} points={[
    { at: start, percent: 100 },
    { at: start + 50 * 86_400_000, percent: 72, forgotten: true },
    { at: now, percent: 81 },
  ]} />);
  assert.match(markup, /role="img" aria-label="Abrufwahrscheinlichkeit heute 81 %, Ziel 92 %, 1-mal vergessen"/);
  assert.match(markup, /tabindex="0"/);
  assert.deepEqual([...markup.matchAll(/<text[^>]*>([^<]+)<\/text>/g)].map((match) => match[1]), ["70 %", "Ziel 92 %", "100 %", "April 2026", "heute"]);
  // y runs from 100 % at the top to the 70 % floor at the bottom; x from the first answer to today.
  assert.match(markup, /<path d="M0\.0,0\.0L500\.0,933\.3L1000\.0,633\.3L1000\.0,1000L0\.0,1000Z" fill="var\(--core-action-primary\)" fill-opacity="0.08"/);
  assert.match(markup, /<line x1="0" x2="100%" y1="26\.6+\d*%" y2="26\.6+\d*%" stroke="var\(--core-text-muted\)" stroke-dasharray="4 4"/);
  assert.equal([...markup.matchAll(/<circle cx="50%" cy="93\.3+\d*%" r="4" fill="var\(--core-rating-again-border\)"/g)].length, 1);
});

test("an edited draft keeps its base graph, so a synced version meets the conflict handling on save (W19)", () => {
  const graph = createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.");
  const synced = { ...graph, note: { ...graph.note, revision: graph.note.revision + 1, content: { ...graph.note.content, fields: graph.note.content.fields.map((field) => field.id === "back" ? { ...field, html: "Neu von einem anderen Gerät" } : field) } } };
  assert.equal(draftBaseGraph(synced, graph, true), graph);
  assert.equal(draftBaseGraph(synced, graph, false), synced);
  const value = noteEditorValue(graph.note);
  const validation = validateNoteEditorValue(graph.note, { ...value, fields: { ...value.fields, front: "Was speichert ATP?" } });
  assert.ok(validation.ok);
  const plan = planNoteContentChange(draftBaseGraph(synced, graph, true), validation.content);
  assert.equal(plan.note.revision, graph.note.revision + 1, "the save is based on the draft's revision, not the synced one");
});

test("the footer names the effect of saving and the title is the plain question", () => {
  const graph = createBasicNote("deck", "<b>Was</b> ist ATP?", "Ein Energieträger.");
  assert.equal(cardEditorTitle(graph.note), "Was ist ATP?");
  const reverse = { ...graph.note.content, interaction: graph.note.content.interaction.kind === "reveal" ? { ...graph.note.content.interaction, prompts: [...graph.note.content.interaction.prompts, { ...graph.note.content.interaction.prompts[0], key: "reverse", name: "Rückwärts", questionFieldIds: ["back"], answerFieldIds: ["front"] }] } : graph.note.content.interaction };
  assert.equal(draftChangeSummary(graph, planNoteContentChange(graph, reverse)), "Beim Speichern: 1 neue Karte (Rückwärts).");
});

test("a refused card names why and offers to try again; a refusal of older content does not show", () => {
  const card = createBasicNote("deck", "Was ist ATP?", "Ein Energieträger.").cards[0];
  const refusal = { state: "not_rephrasable" as const, failures: 0, promptVersion: AI_CARD_VARIANT_PROMPT_VERSIONS.basic, contentRevision: 1, updatedAt: NOW };
  const refused = renderVariants({ ...card, variantRefusal: refusal });
  assert.match(refused, /data-testid="variant-refusal"[\s\S]*>Bleibt beim Original</);
  assert.match(refused, />Erneut versuchen</);
  assert.match(renderVariants({ ...card, variantRefusal: { ...refusal, state: "failing", failures: 3 } }), />Bleibt beim Original</);
  assert.match(renderVariants({ ...addCardVariant(card, { front: "Wofür steht ATP?", back: "Energie", qualityStatus: "active", isActive: true }), variantRefusal: refusal }), />Bleibt bei den bisherigen Fragen</);
  const older = renderVariants({ ...card, variantRefusal: { ...refusal, contentRevision: 0 } });
  assert.doesNotMatch(older, /variant-refusal/);
  assert.match(older, />Variante generieren</);
});
