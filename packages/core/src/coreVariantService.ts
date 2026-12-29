import { activeVariantRefusal, createDefaultDeckSettings, getActiveVariants } from "./coreModel.ts";
import { mathText, stripSanitizedHtml, withoutHidden } from "./htmlSafety.ts";
import { chainVariants, isCardReadyForVariants, reachedVariantStage, selectReviewVariant, variantGapElapsed } from "./coreVariantService/variantSelection.ts";
import { getDurabilityDays } from "./scheduler.ts";
import { AI_CARD_VARIANT_PROMPT_VERSIONS, answerListText, choiceAnswerText, clozeVariantGaps, createAiCardVariantRequest, type AiCardVariantSource } from "./aiCardVariantContract.ts";
import { mapClozes } from "./clozeSyntax.ts";
import type { Card, CardVariant, Note, NoteContent, NoteField } from "./coreTypes.ts";

type DeckSettingsInput = Parameters<typeof createDefaultDeckSettings>[0];

export { nextVariantStage, selectReviewVariant, variantGapElapsed } from "./coreVariantService/variantSelection.ts";

function plainText(html: string): string {
  return stripSanitizedHtml(mathText(withoutHidden(html))).replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
}

/**
 * The cloze text of one gap group: its gaps stay in Anki syntax, every other gap becomes its plain text.
 * A group with a gap nested in its own gap has no source.
 */
function clozeVariantSource(content: NoteContent, ordinal: number): AiCardVariantSource | null {
  const answers: string[] = [];
  const front = mapClozes(promptText(content), (token, inner) => {
    if (!token.ordinals.includes(ordinal)) return inner;
    answers.push(inner);
    return `{{c${ordinal}::${inner}${token.hint ? `::${token.hint}` : ""}}}`;
  });
  return front && answers.length && clozeVariantGaps(front) ? { kind: "cloze", front, back: answerListText(answers) } : null;
}

const promptText = (content: NoteContent) => content.fields.filter((field) => field.role === "prompt").map((field) => plainText(field.html)).filter(Boolean).join(" ");

export function cardVariantSource(note: Pick<Note, "content">, card: Pick<Card, "promptKey">): AiCardVariantSource | null {
  const { content } = note;
  if (content.interaction.kind === "cloze") return clozeVariantSource(content, Number(card.promptKey.replace(/^cloze:/, "")));
  if (content.interaction.kind === "choice") {
    const front = promptText(content);
    const options = content.interaction.options.map((option) => ({ id: option.id, text: plainText(option.html), correct: option.correct }));
    if (!front || options.some((option) => !option.text)) return null;
    return { kind: "choice", front, back: choiceAnswerText(options), choice: { mode: content.interaction.mode, options } };
  }
  if (content.interaction.kind !== "reveal") return null;
  const prompt = content.interaction.prompts.find((candidate) => candidate.key === card.promptKey);
  if (!prompt) return null;
  const fieldText = (ids: string[]) => ids
    .map((id) => content.fields.find((field) => field.id === id))
    .map((field) => field ? plainText(field.html) : "")
    .filter(Boolean)
    .join(" ");
  const front = fieldText(prompt.questionFieldIds);
  const back = fieldText(prompt.answerFieldIds);
  return front && back ? { kind: prompt.typeInFieldId ? "type-in" : "basic", front, back } : null;
}

function variantOptionHtml(variant: CardVariant): Map<string, string> {
  const options = Array.isArray(variant.meta.options) ? variant.meta.options : [];
  return new Map(options.flatMap((option: unknown) => {
    const { id, html } = (option ?? {}) as { id?: unknown; html?: unknown };
    return typeof id === "string" && typeof html === "string" ? [[id, html] as const] : [];
  }));
}

/** A fixed order of its own per variant, never the card's order, so an option's position is not what is remembered. */
function variantOptionOrder<Option extends { id: string }>(variantId: string, options: Option[]): Option[] {
  const rank = (id: string) => {
    let hash = 2166136261;
    for (const character of `${variantId}:${id}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
    return hash >>> 0;
  };
  const ordered = [...options].sort((left, right) => rank(left.id) - rank(right.id));
  return ordered.every((option, index) => option.id === options[index].id) ? [...options.slice(1), ...options.slice(0, 1)] : ordered;
}

/**
 * A transient content of its card in the CoRe design, since a rephrasing has none of the fields an imported layout
 * names; hint, extra and source fields stay. A typed answer keeps the card's own answer fields, so the learner types
 * exactly what the card itself expects. Speech stays only for fields taken over unchanged: a rephrasing may be in
 * another language than the voice.
 */
export function variantPresentation(note: Note, card: Card, variant: CardVariant): { note: Note; card: Card } {
  const { interaction } = note.content;
  const prompt = interaction.kind === "reveal" ? interaction.prompts.find((candidate) => candidate.key === card.promptKey) : undefined;
  const typedAnswer = prompt?.typeInFieldId ? prompt : null;
  const supplements = note.content.fields.filter((field) => field.role === "hint" || field.role === "extra" || field.role === "source");
  const answerFields = interaction.kind === "cloze" ? []
    : interaction.kind === "choice" ? note.content.fields.filter((field) => field.role === "answer")
      : typedAnswer ? note.content.fields.filter((field) => typedAnswer.answerFieldIds.includes(field.id) && !supplements.includes(field))
        : [{ id: "variant-back", name: "Rückseite", role: "answer" as const, html: variant.back }];
  const fields = [...answerFields, ...supplements];
  const content = (questionField: NoteField, presented: NoteContent["interaction"]): NoteContent => ({
    schemaVersion: 1,
    fields: [questionField, ...fields],
    interaction: presented,
    speech: note.content.speech.filter((entry) => fields.some((field) => field.id === entry.fieldId)),
    tags: note.content.tags,
  });
  if (interaction.kind === "cloze") {
    return { note: { ...note, noteTypeSourceId: null, content: content({ id: "variant-text", name: "Text", role: "prompt", html: variant.front }, { kind: "cloze" }) }, card: { ...card, id: variant.id } };
  }
  if (interaction.kind === "choice") {
    const texts = variantOptionHtml(variant);
    const options = variantOptionOrder(variant.id, interaction.options).map((option) => ({ ...option, html: texts.get(option.id) ?? option.html }));
    return { note: { ...note, noteTypeSourceId: null, content: content({ id: "variant-front", name: "Frage", role: "prompt", html: variant.front }, { kind: "choice", mode: interaction.mode, options }) }, card: { ...card, id: variant.id } };
  }
  return {
    note: {
      ...note,
      noteTypeSourceId: null,
      content: content(
        { id: "variant-front", name: "Vorderseite", role: "prompt", html: variant.front },
        { kind: "reveal", prompts: [{ key: "forward", name: "Variante", instruction: "", questionFieldIds: ["variant-front"], answerFieldIds: answerFields.map((field) => field.id), requires: null, typeInFieldId: typedAnswer?.typeInFieldId ?? null }] },
      ),
    },
    card: { ...card, id: variant.id, promptKey: "forward" },
  };
}

export function classifyCardEligibility(note: Pick<Note, "content">, card: Card, deckSettings: DeckSettingsInput = {}) {
  const settings = createDefaultDeckSettings(deckSettings);
  const reasons: string[] = [];
  if (settings.coreMode === "off") reasons.push("CoRe ist in diesem Stapel ausgeschaltet.");
  const { kind } = note.content.interaction;
  if (kind === "image-occlusion") reasons.push("Karten mit Bildverdeckung bekommen keine Varianten.");
  else {
    const source = cardVariantSource(note, card);
    if (!source) reasons.push(kind === "cloze" ? "Die Lücke ist leer oder enthält eine weitere Lücke." : kind === "choice" ? "Bei der Frage oder einer Antwort fehlt der Text." : "Frage oder Antwort leer.");
    // A card the request contract refuses (too long, too few or too many options) would fail on every generation.
    else {
      try { createAiCardVariantRequest(source); } catch (error) { reasons.push(error instanceof Error ? error.message : "Für diese Karte gibt es keine Varianten."); }
    }
  }
  if (getActiveVariants(card).length >= settings.maxActiveVariantsPerCard) {
    reasons.push(`${settings.maxActiveVariantsPerCard === 1 ? "1 aktive Variante ist" : `${settings.maxActiveVariantsPerCard} aktive Varianten sind`} in diesem Stapel das Maximum pro Karte.`);
  }
  return { eligible: reasons.length === 0, reasons };
}

/** `null` for a card without a variant source. */
export function currentVariantPromptVersion(note: Pick<Note, "content">, card: Pick<Card, "promptKey">): string | null {
  const source = cardVariantSource(note, card);
  return source && AI_CARD_VARIANT_PROMPT_VERSIONS[source.kind];
}

/** An active refusal of an older prompt version, which a regeneration with the current one tries again. */
export function hasOlderVariantRefusal(note: Pick<Note, "content" | "contentRevision">, card: Pick<Card, "promptKey" | "variantRefusal">): boolean {
  return Boolean(activeVariantRefusal(note, card)) && card.variantRefusal!.promptVersion !== currentVariantPromptVersion(note, card);
}

export function needsNextVariant(note: Pick<Note, "content" | "contentRevision">, card: Card, deckSettings: DeckSettingsInput = {}): boolean {
  const settings = createDefaultDeckSettings(deckSettings);
  return !activeVariantRefusal(note, card)
    && isCardReadyForVariants(card, settings)
    && chainVariants(card, settings).length <= reachedVariantStage(card)
    && classifyCardEligibility(note, card, settings).eligible;
}

/**
 * Why a card asked at `now` cannot have a variant for its stage; null when one is ready or still to be created. Codes
 * for feedback reports.
 */
export function missingVariantReason(note: Pick<Note, "content" | "contentRevision">, card: Card, deckSettings: DeckSettingsInput = {}, now: string | number | Date) {
  const settings = createDefaultDeckSettings(deckSettings);
  if (settings.coreMode === "off") return "core-off";
  if (!isCardReadyForVariants(card, settings)) return "not-ripe";
  if (!variantGapElapsed(card, now)) return "too-soon";
  if (activeVariantRefusal(note, card)) return "refused";
  if (chainVariants(card, settings).length > reachedVariantStage(card)) return "arrived-late";
  return classifyCardEligibility(note, card, settings).eligible ? null : "unsuitable";
}

/** The number a variant carries in the card editor and in the review. */
export function variantNumber(card: Pick<Card, "variants">, variantId: string): number {
  return card.variants.filter((variant) => !variant.deletedAt).findIndex((variant) => variant.id === variantId) + 1;
}

/** What the card asks at its next review: when it is due, or now if it already is. */
export function describeVariantReadiness(card: Card, deckSettings: DeckSettingsInput = {}, now = Date.now()) {
  const settings = createDefaultDeckSettings(deckSettings);
  const { study } = card;
  const nextReviewAt = Math.max(now, study.dueAt ? Date.parse(study.dueAt) : now);
  const next = selectReviewVariant(card, settings, nextReviewAt);
  const reason = next ? null
    : settings.coreMode === "off" ? "CoRe ist in diesem Stapel ausgeschaltet."
      : study.state !== "review" || study.lastRating === "again" ? "Varianten kommen nach der nächsten richtigen Antwort."
        : !isCardReadyForVariants(card, settings) ? "Die Karte sitzt noch nicht fest genug."
          : !variantGapElapsed(card, nextReviewAt) ? "Varianten kommen frühestens 3 Tage nach der letzten Antwort."
            : "Noch keine aktive Variante.";
  return {
    durabilityDays: Math.round(getDurabilityDays({ state: study.state, stability: study.stability, stabilityFast: study.extra.stabilityFast, difficulty: study.difficulty })),
    thresholdDays: settings.variantThresholdDays,
    /** Why the card itself is asked; null when a variant is next. */
    reason,
    activeCount: getActiveVariants(card).length,
    maxActive: settings.maxActiveVariantsPerCard,
    nextVariantId: next?.id ?? null,
  };
}
