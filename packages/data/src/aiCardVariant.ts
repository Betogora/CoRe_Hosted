import type { SupabaseClient } from "@supabase/supabase-js";
import { postAiRoute } from "./aiRouteRequest.ts";
import {
  AI_CARD_VARIANT_DEADLINE_MS,
  AI_CARD_VARIANT_ENDPOINT,
  AI_CARD_VARIANT_PROMPT_VERSIONS,
  AI_CARD_VARIANT_REJECTION_MESSAGES,
  AiCardVariantContractError,
  aiCardVariantSourceKey,
  aiVariantFieldText,
  createAiCardVariantRequest,
  normalizeAiCardText,
  parseAiCardVariantSuccess,
  type AiCardVariantSource,
  type AiCardVariantSuccess,
} from "#core/aiCardVariantContract.ts";
import { cardVariantSource } from "#core/coreVariantService.ts";
import type { Card, Note } from "#core/coreTypes.ts";
import type { Database } from "./database.types.ts";

export async function requestAiCardVariant(
  source: AiCardVariantSource | null,
  supabase: SupabaseClient<Database> | null,
  { avoid = [], fetchImpl = globalThis.fetch }: { avoid?: string[]; fetchImpl?: typeof fetch } = {},
): Promise<AiCardVariantSuccess> {
  const request = createAiCardVariantRequest(source, avoid);
  const body = await postAiRoute(AI_CARD_VARIANT_ENDPOINT, request, supabase, {
    fetchImpl,
    // The route ends itself after its deadline; the margin covers authentication and network.
    timeoutMs: AI_CARD_VARIANT_DEADLINE_MS + 5_000,
    fail: (code, message) => new AiCardVariantContractError(code, message),
    messages: {
      timeout: "Die Generierung hat zu lange gedauert. Bitte versuche es erneut.",
      network: "Die Variante konnte nicht angefordert werden. Prüfe deine Verbindung.",
      failed: "Die Variante konnte nicht generiert werden.",
    },
  });
  const parsed = parseAiCardVariantSuccess(body);
  if (!parsed.success) throw new AiCardVariantContractError("invalid_response", "Die generierte Antwort hatte ein ungültiges Format.");
  return parsed.output;
}

/**
 * Existing variants first, then deleted ones, each newest first, because the request keeps only the first few. Deleted
 * phrasings count as duplicates in `createAiGeneratedVariantDraft`, so the model has to know them too.
 */
export function aiCardVariantAvoidTexts(card: Pick<Card, "variants">): string[] {
  return [...card.variants]
    .sort((left, right) => Number(Boolean(left.deletedAt)) - Number(Boolean(right.deletedAt)) || right.createdAt.localeCompare(left.createdAt))
    .map((variant) => aiVariantFieldText(variant.front));
}

const asHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Whether a result for `source` still belongs to the card, which may have changed during the request. */
export function asksVariantSource(source: AiCardVariantSource, current: { note: Note; card: Card } | null | undefined): current is { note: Note; card: Card } {
  const currentSource = current ? cardVariantSource(current.note, current.card) : null;
  const requestKey = (candidate: AiCardVariantSource) => {
    const request = createAiCardVariantRequest(candidate);
    return `${aiCardVariantSourceKey(request.source)}\u0000${JSON.stringify(request.choice ?? null)}`;
  };
  return Boolean(currentSource) && requestKey(currentSource!) === requestKey(source);
}

export function createAiGeneratedVariantDraft(
  source: AiCardVariantSource,
  current: { note: Note; card: Card } | null | undefined,
  generated: AiCardVariantSuccess,
) {
  if (!asksVariantSource(source, current)) {
    throw new AiCardVariantContractError("source_changed", "Die Karte wurde während der Generierung geändert. Bitte starte sie erneut.");
  }
  const variant = {
    front: normalizeAiCardText(generated.variant.front),
    back: normalizeAiCardText(generated.variant.back),
  };
  const generatedKey = aiCardVariantSourceKey(variant);
  const duplicate = current.card.variants.some((candidate) => aiCardVariantSourceKey({
    front: aiVariantFieldText(candidate.front),
    back: aiVariantFieldText(candidate.back),
  }) === generatedKey);
  if (duplicate) throw new AiCardVariantContractError("duplicate_variant", AI_CARD_VARIANT_REJECTION_MESSAGES.duplicate_variant);

  return {
    // Variants are stored as HTML like note fields; the generated plain text keeps characters such as "K < 1".
    front: asHtml(variant.front),
    back: asHtml(variant.back),
    variantLevel: 2,
    qualityStatus: "active" as const,
    isActive: true,
    meta: {
      generationSource: "ai_generated" as const,
      source: "openrouter",
      model: generated.model,
      privacyMode: generated.privacyMode,
      promptVersion: AI_CARD_VARIANT_PROMPT_VERSIONS[source.kind],
      ...(generated.variant.options ? { options: generated.variant.options.map((option) => ({ id: option.id, html: asHtml(normalizeAiCardText(option.text)) })) } : {}),
    },
  };
}
