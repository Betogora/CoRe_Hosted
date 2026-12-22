import assert from "node:assert/strict";
import test from "node:test";
import { aiCardVariantAvoidTexts, createAiGeneratedVariantDraft, requestAiCardVariant } from "./aiCardVariant.ts";
import {
  AI_CARD_VARIANT_PROMPT_VERSIONS,
  AiCardVariantContractError,
  aiVariantFieldText,
  createAiCardVariantRequest,
  parseAiCardVariantRequest,
} from "#core/aiCardVariantContract.ts";
import { addCardVariant, createBasicNote, createManualNoteContent, createNote, planNoteContentChange } from "#core/coreModel.ts";
import { cardVariantSource } from "#core/coreVariantService.ts";

function basic(front: string, back: string, tags: string[] = []) {
  const { note, cards } = createBasicNote("deck-1", front, back, { tags });
  return { note, card: cards[0] };
}

test("AI card request projects only normalized question and answer", () => {
  const { note, card } = basic('<p>  Was ist <b>ATP</b>? </p><img src="private-image.png">', "<p>Ein Energie&shy;träger.</p>", ["biologie"]);
  const request = createAiCardVariantRequest(cardVariantSource(note, card));

  assert.deepEqual(Object.keys(request), ["kind", "source"]);
  assert.equal(request.kind, "basic");
  assert.deepEqual(Object.keys(request.source), ["front", "back"]);
  assert.equal(request.source.front, "Was ist ATP?");
  assert.equal(request.source.back.includes("Energie"), true);
  assert.equal(JSON.stringify(request).includes("biologie"), false);
  assert.equal(JSON.stringify(request).includes("private-image.png"), false);
});

test("AI card request rejects cards without question and answer and oversized cards", () => {
  const imageOnly = basic('<img src="image-hash.png">', "Hinten");
  assert.throws(() => createAiCardVariantRequest(cardVariantSource(imageOnly.note, imageOnly.card)), (error: unknown) => error instanceof AiCardVariantContractError && error.code === "unsupported_card_type");
  assert.throws(() => createAiCardVariantRequest({ kind: "basic", front: "x".repeat(1_201), back: "Antwort" }), (error: unknown) => error instanceof AiCardVariantContractError && error.code === "invalid_source");

  assert.equal(parseAiCardVariantRequest({ kind: "basic", source: { front: "x".repeat(1_201), back: "Antwort" } }).success, false);
  assert.equal(parseAiCardVariantRequest({ kind: "basic", source: { front: "x".repeat(1_200), back: "y".repeat(1_200) } }).success, true);
  assert.equal(parseAiCardVariantRequest({ kind: "basic", source: { front: "x".repeat(1_200), back: "y".repeat(1_201) } }).success, false);
});

test("browser request authenticates, sends only card text and validates the response", async () => {
  const { note, card } = basic('Frage<img src="secret-media.png">', "Antwort", ["secret-tag"]);
  let requestBody = "";
  const result = await requestAiCardVariant(cardVariantSource(note, card), {
    auth: { getSession: async () => ({ data: { session: { access_token: "session-secret" } }, error: null }) },
  } as any, { avoid: ["Alte  Variante", "Alte Variante", ""], fetchImpl: async (_url, init) => {
    assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer session-secret");
    requestBody = String(init?.body);
    return Response.json({
      variant: { front: "Neu gefragt", back: "Neu beantwortet" },
      model: "provider/model:free",
      privacyMode: "zdr",
      usage: null,
    });
  } });

  assert.deepEqual(JSON.parse(requestBody), { kind: "basic", source: { front: "Frage", back: "Antwort" }, avoid: ["Alte Variante"] });
  assert.equal(requestBody.includes("secret-tag"), false);
  assert.equal(requestBody.includes("secret-media"), false);
  assert.equal(result.variant.front, "Neu gefragt");
});

test("browser request reports missing auth and provider errors", async () => {
  const source = { kind: "basic" as const, front: "Frage", back: "Antwort" };
  await assert.rejects(requestAiCardVariant(source, null), (error: unknown) => error instanceof AiCardVariantContractError && error.code === "auth_unavailable");
  const supabase = { auth: { getSession: async () => ({ data: { session: { access_token: "token" } }, error: null }) } } as any;
  await assert.rejects(
    requestAiCardVariant(source, supabase, { fetchImpl: async () => Response.json({ error: { code: "rate_limited", message: "Zu viele Anfragen." } }, { status: 429 }) }),
    (error: unknown) => error instanceof AiCardVariantContractError && error.code === "rate_limited",
  );
  await assert.rejects(
    requestAiCardVariant(source, supabase, { fetchImpl: async () => Response.json({ variant: { front: "Nur vorne" } }) }),
    (error: unknown) => error instanceof AiCardVariantContractError && error.code === "invalid_response",
  );
  await assert.rejects(
    requestAiCardVariant(source, supabase, { fetchImpl: async () => new Response("An error occurred with your deployment", { status: 504 }) }),
    (error: unknown) => error instanceof AiCardVariantContractError && error.code === "request_failed",
  );
  await assert.rejects(
    requestAiCardVariant(source, supabase, { fetchImpl: async (_url, init) => {
      assert.ok(init?.signal);
      throw new DOMException("The operation timed out.", "TimeoutError");
    } }),
    (error: unknown) => error instanceof AiCardVariantContractError && error.code === "timeout",
  );
});

test("generated draft rejects changed sources and duplicate variants", () => {
  const original = basic("Frage", "Antwort");
  const source = cardVariantSource(original.note, original.card);
  assert.ok(source);
  const generated = {
    variant: { front: "Anders gefragt", back: "Gleiche Antwort" },
    model: "provider/model:free",
    privacyMode: "zdr" as const,
    usage: null,
  };
  const draft = createAiGeneratedVariantDraft(source, original, generated);
  assert.equal(draft.meta.generationSource, "ai_generated");
  assert.equal(draft.front, "Anders gefragt");
  assert.equal(draft.meta.promptVersion, AI_CARD_VARIANT_PROMPT_VERSIONS.basic);
  assert.equal(draft.meta.model, "provider/model:free");

  const changedContent = structuredClone(original.note.content);
  changedContent.fields[0].html = "Inzwischen geändert";
  const changed = planNoteContentChange({ note: original.note, cards: [original.card] }, changedContent);
  assert.throws(() => createAiGeneratedVariantDraft(source, { note: changed.note, card: original.card }, generated), (error: unknown) => error instanceof AiCardVariantContractError && error.code === "source_changed");
  assert.throws(() => createAiGeneratedVariantDraft(source, null, generated), (error: unknown) => error instanceof AiCardVariantContractError && error.code === "source_changed");

  const withDuplicate = addCardVariant(original.card, { front: "Anders gefragt", back: "Gleiche Antwort" });
  assert.throws(() => createAiGeneratedVariantDraft(source, { note: original.note, card: withDuplicate }, generated), (error: unknown) => error instanceof AiCardVariantContractError && error.code === "duplicate_variant");
});

test("a generated variant with comparison signs is stored as HTML and keeps its whole text", () => {
  const original = basic("Wann überwiegt die Rückreaktion?", "Bei K < 1");
  const source = cardVariantSource(original.note, original.card)!;
  const draft = createAiGeneratedVariantDraft(source, original, {
    variant: { front: "Unter welcher Bedingung für K überwiegt die Rückreaktion, wenn K > 0 gilt?", back: "Bei K < 1 & nur dann" },
    model: "provider/model:free",
    privacyMode: "zdr",
    usage: null,
  });
  const stored = addCardVariant(original.card, draft).variants[0];
  assert.equal(aiVariantFieldText(stored.front), "Unter welcher Bedingung für K überwiegt die Rückreaktion, wenn K > 0 gilt?");
  assert.equal(aiVariantFieldText(stored.back), "Bei K < 1 & nur dann");
});

test("a choice draft stores the rephrased option texts by id and rejects a card whose options changed meanwhile", () => {
  const original = createNote({ deckId: "deck-1", content: createManualNoteContent({ kind: "single-choice", front: "Welches Symbol hat Gold?", back: "", answerOptions: ["Au", "Ag"], correctOptionIndices: [0] }) });
  const current = { note: original.note, card: original.cards[0] };
  const source = cardVariantSource(current.note, current.card)!;
  const [gold, silver] = source.choice!.options;
  const generated = {
    variant: { front: "Mit welchem Kürzel steht Gold im Periodensystem?", back: "✓ Au < Ag · ✗ Ag", options: [{ id: gold.id, text: "Au < Ag" }, { id: silver.id, text: "Ag" }] },
    model: "provider/model:free",
    privacyMode: "zdr" as const,
    usage: null,
  };
  const draft = createAiGeneratedVariantDraft(source, current, generated);
  assert.equal(draft.meta.promptVersion, AI_CARD_VARIANT_PROMPT_VERSIONS.choice);
  assert.deepEqual(draft.meta.options, [{ id: gold.id, html: "Au &lt; Ag" }, { id: silver.id, html: "Ag" }]);

  const changedContent = structuredClone(current.note.content);
  if (changedContent.interaction.kind === "choice") changedContent.interaction.options[1].html = "Cu";
  const changed = planNoteContentChange({ note: current.note, cards: [current.card] }, changedContent);
  assert.throws(() => createAiGeneratedVariantDraft(source, { note: changed.note, card: current.card }, generated), (error: unknown) => error instanceof AiCardVariantContractError && error.code === "source_changed");
});

test("deleted variants are avoided after the existing ones, each newest first", () => {
  const { card } = basic("Frage", "Antwort");
  const withVariants = [
    { front: "Alt gelöscht", createdAt: "2026-10-01T00:00:00.000Z", deletedAt: "2026-10-05T00:00:00.000Z" },
    { front: "Alt aktiv", createdAt: "2026-10-02T00:00:00.000Z" },
    { front: "Neu gelöscht", createdAt: "2026-10-03T00:00:00.000Z", deletedAt: "2026-10-05T00:00:00.000Z" },
    { front: "Neu aktiv", createdAt: "2026-10-04T00:00:00.000Z" },
  ].reduce((next, variant) => addCardVariant(next, { back: "Antwort", ...variant }), card);
  assert.deepEqual(aiCardVariantAvoidTexts(withVariants), ["Neu aktiv", "Alt aktiv", "Neu gelöscht", "Alt gelöscht"]);
});

test("existing variants are sent within the request limits, newest first", () => {
  const request = createAiCardVariantRequest({ kind: "basic", front: "Frage", back: "Antwort" }, ["Eins", "Zwei", "Drei", "Vier", "Fünf", "Sechs", "x".repeat(1_201)]);
  assert.deepEqual(request.avoid, ["Eins", "Zwei", "Drei", "Vier", "Fünf"]);
  assert.equal("avoid" in createAiCardVariantRequest({ kind: "basic", front: "Frage", back: "Antwort" }), false);
  assert.equal(parseAiCardVariantRequest({ kind: "basic", source: { front: "Frage", back: "Antwort" }, avoid: Array.from({ length: 6 }, (_, index) => `V${index}`) }).success, false);
  assert.equal(parseAiCardVariantRequest({ kind: "basic", source: { front: "Frage", back: "Antwort" }, avoid: ["y".repeat(1_000), "y".repeat(1_000), "y".repeat(1_001)] }).success, false);
});
