import {
  AI_SOURCE_CARDS_DEADLINE_MS, AI_SOURCE_CARDS_PROMPT_VERSION, AiSourceCardsError, MAX_SOURCE_CARDS_OUTPUT_TOKENS,
  MAX_SOURCE_CARDS_REQUEST_BYTES, SOURCE_CARD_LIMITS, buildSourceCardsPrompt, parseAiSourceCardsCall, parseGeneratedSourceStage,
  type AiSourceCardsRequest, type AiSourceRouteFields, type AiSourceStageResult,
} from "../../packages/core/src/aiSourceCardsContract.js";
import { AI_SOURCE_CARD_FORMS } from "../../packages/core/src/aiSourceCreation.js";
import { OPENROUTER_MODEL, createAiRoute, readToolCall, type AiRouteTexts } from "../../server/aiRoute.js";

export const config = { maxDuration: 240 };

const TEXTS: AiRouteTexts = {
  rateLimited: "Gerade sind es zu viele Anfragen. Versuche es in einer Minute erneut.",
  unavailable: "Die KI ist gerade nicht erreichbar. Versuche es später erneut.",
  timeout: "Das hat zu lange gedauert. Versuche es erneut.",
  rejected: "Die KI hat die Anfrage abgelehnt.",
  failed: "Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut.",
  invalid: "Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut.",
  filtered: "Einen Teil deiner Quelle hat der Filter der KI blockiert.",
  tool: "Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut.",
  fields: "Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut.",
  unconfigured: "Karten mit KI sind noch nicht verfügbar.",
  internal: "Die KI hat keine brauchbaren Karten geliefert. Versuche es erneut.",
};

const TOOLS = { cards: "create_source_cards", analyze: "record_learning_items", select: "select_learning_items" } as const;

function stageTool(input: AiSourceCardsRequest) {
  const string = (maxLength: number, minLength = 0) => ({ type: "string", minLength, maxLength });
  const warnings = { type: "array", maxItems: SOURCE_CARD_LIMITS.warnings, items: string(SOURCE_CARD_LIMITS.warning, 1) };
  const object = (properties: Record<string, unknown>) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
  if (input.stage === "select") return {
    description: "Wählt die Lerninhalte der gesamten Quelle aus, aus denen Lernkarten entstehen.",
    parameters: object({ selected: { type: "array", maxItems: input.count, items: { type: "string", enum: input.items.map((item) => item.id) } } }),
  };
  const sources = { type: "array", minItems: 1, maxItems: SOURCE_CARD_LIMITS.sources, items: { type: "string", enum: input.units.map((unit) => unit.id) } };
  if (input.stage === "analyze") return {
    description: "Hält die eigenständigen Lerninhalte eines Abschnitts der Quelle mit Lernwert und Belegstellen fest.",
    parameters: object({ items: { type: "array", maxItems: input.count, items: object({ text: string(SOURCE_CARD_LIMITS.item, 1), weight: { type: "integer", enum: [1, 2, 3] }, sources }) }, warnings }),
  };
  return {
    description: "Erstellt belegte Lernkarten in den erlaubten Kartenformen aus dem gelieferten Material einer Quelle.",
    parameters: object({
      cards: { type: "array", maxItems: input.count, items: object({
        form: { type: "string", enum: AI_SOURCE_CARD_FORMS.map(({ value }) => value).filter((form) => input.settings.cardForms.includes(form)) },
        front: string(SOURCE_CARD_LIMITS.text, 1),
        back: string(SOURCE_CARD_LIMITS.text),
        options: { type: "array", maxItems: SOURCE_CARD_LIMITS.options, items: object({ text: string(SOURCE_CARD_LIMITS.text, 1), correct: { type: "boolean" } }) },
        explanation: string(SOURCE_CARD_LIMITS.explanation),
        sources,
      }) },
      warnings,
    }),
  };
}

export function buildSourceCardsToolPayload(input: AiSourceCardsRequest) {
  const name = TOOLS[input.stage];
  return {
    model: OPENROUTER_MODEL,
    messages: [
      { role: "system", content: buildSourceCardsPrompt(input) },
      { role: "user", content: JSON.stringify(input.stage === "select" ? { items: input.items } : input.stage === "cards" && input.items.length ? { material: input.units, items: input.items } : { material: input.units }) },
    ],
    tools: [{ type: "function", function: { name, ...stageTool(input) } }],
    tool_choice: { type: "function", function: { name } },
    reasoning: { effort: "low" }, max_tokens: MAX_SOURCE_CARDS_OUTPUT_TOKENS, stream: false,
    provider: { require_parameters: true, data_collection: "deny", zdr: true },
  };
}

export function extractGeneratedSourceCards<R extends AiSourceCardsRequest>(payload: unknown, input: R): AiSourceStageResult<R> & AiSourceRouteFields {
  const { toolArguments, model, usage } = readToolCall(payload, TOOLS[input.stage], TEXTS);
  return { ...parseGeneratedSourceStage(toolArguments, input), model, privacyMode: "zdr", promptVersion: AI_SOURCE_CARDS_PROMPT_VERSION, usage };
}

export const createSourceCardsHandler = createAiRoute({
  event: "ai_source_cards",
  quota: ({ job }) => ({ feature: job.feature, jobId: job.id }),
  maxBytes: MAX_SOURCE_CARDS_REQUEST_BYTES,
  deadlineMs: AI_SOURCE_CARDS_DEADLINE_MS,
  promptVersion: AI_SOURCE_CARDS_PROMPT_VERSION,
  texts: TEXTS,
  parse: parseAiSourceCardsCall,
  buildPayload: ({ request }) => buildSourceCardsToolPayload(request),
  extract: (payload, { request }) => extractGeneratedSourceCards(payload, request),
  isResult: (result) => "cards" in result && result.cards.length > 0,
  domainError: { type: AiSourceCardsError, tooLarge: "portion_too_large" },
});

export default createSourceCardsHandler();
