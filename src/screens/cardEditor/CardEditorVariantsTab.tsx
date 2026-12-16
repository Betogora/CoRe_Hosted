import React from "react";
import { Pencil, PowerOff, RefreshCw, RotateCcw, Settings, Sparkles, Trash2 } from "lucide-react";
import type { CardEditorServices, DecksScreenProps } from "../../appScreenProps.ts";
import { activeVariantRefusal, isEditedVariant, VARIANT_FAILURE_LIMIT } from "../../coreModel.ts";
import { cardVariantSource, classifyCardEligibility, describeVariantReadiness } from "../../coreVariantService.ts";
import type { Card, CardVariant, Deck, Note } from "../../coreTypes.ts";
import { aiVariantFieldText, type AiCardVariantSource } from "../../aiCardVariantContract.ts";
import { ActionButton, CrossLinkButton, IconButton } from "../../ui/actionUi.tsx";
import { ActionDialog } from "../../ui/coreUi.tsx";
import { useToast } from "../../ui/feedbackUi.tsx";
import { RichTextEditor } from "../../ui/RichTextEditor.tsx";
import { CoreTooltip } from "../../ui/tooltipUi.tsx";
import { VARIANT_STATE_TONE, variantStateMarks } from "./cardEditorModel.ts";
import { CardEditorSection as Section } from "./CardEditorSection.tsx";

function VariantRow({ variant, next, kind, cardAnswer, index, busy, reactivationBlocked, canGenerate, onEdit, onRegenerate, onUpdate, onDelete }: {
  variant: CardVariant;
  next: boolean;
  kind: AiCardVariantSource["kind"] | null;
  /** The card's own answer of a typed or cloze card, which the review asks instead of the variant's (`variantPresentation`). */
  cardAnswer: string | null;
  index: number;
  busy: boolean;
  reactivationBlocked: boolean;
  canGenerate: boolean;
  onEdit: (text: { front: string; back: string }) => Promise<boolean>;
  onRegenerate: () => void;
  onUpdate: (action: "reactivate" | "deactivate") => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = React.useState<{ front: string; back: string } | null>(null);
  const { marks, reactivatable } = variantStateMarks(variant, isEditedVariant(variant), next);
  const active = variant.isActive && variant.qualityStatus === "active" && variant.meta.outdated !== true;
  const number = index + 1;
  return (
    <li className="grid min-w-0 gap-2 py-3" data-testid="card-variant">
      <div className="flex min-w-0 items-start gap-3">
        <div className="min-w-0 flex-1">
          <span className="flex flex-wrap gap-1.5">
            {marks.map((mark) => <span key={mark.label} className={`inline-flex rounded-control px-3 py-1 core-status-label text-core-text ${VARIANT_STATE_TONE[mark.tone]}`}>{mark.label}</span>)}
          </span>
          {editing ? null : (
            <>
              <p className="mt-2 break-words core-body font-semibold text-core-text">{aiVariantFieldText(variant.front)}</p>
              <p className="break-words core-body text-core-muted">{cardAnswer ?? aiVariantFieldText(variant.back)}</p>
              {(variant.performance?.attempts ?? 0) > 0 ? <p className="mt-1 core-body text-core-muted">{variant.performance.attempts}× abgefragt · {variant.performance.correctCount} richtig</p> : null}
            </>
          )}
        </div>
        {editing ? null : (
          <div className="flex shrink-0 flex-wrap justify-end gap-1">
            <CoreTooltip label="Bearbeiten">
              <IconButton icon={Pencil} variant="ghost" label={`Variante ${number} bearbeiten`} disabled={busy} onClick={() => setEditing({ front: variant.front, back: variant.back })} />
            </CoreTooltip>
            <CoreTooltip label="Neu generieren">
              <IconButton icon={RefreshCw} variant="ghost" label={`Variante ${number} neu generieren`} disabled={busy || !canGenerate} onClick={onRegenerate} />
            </CoreTooltip>
            {active ? (
              <CoreTooltip label="Ausschließen">
                <IconButton icon={PowerOff} variant="ghost" label={`Variante ${number} ausschließen`} disabled={busy} onClick={() => onUpdate("deactivate")} />
              </CoreTooltip>
            ) : reactivatable ? (
              <CoreTooltip label={reactivationBlocked ? "Höchstzahl aktiver Varianten erreicht" : "Wieder aufnehmen"}>
                <IconButton icon={RotateCcw} variant="ghost" label={`Variante ${number} wieder aufnehmen`} disabled={busy || reactivationBlocked} onClick={() => onUpdate("reactivate")} />
              </CoreTooltip>
            ) : null}
            <CoreTooltip label="Löschen">
              <IconButton icon={Trash2} variant="destructive-quiet" label={`Variante ${number} löschen`} disabled={busy} onClick={onDelete} />
            </CoreTooltip>
          </div>
        )}
      </div>
      {editing ? (
        <div className="grid min-w-0 gap-2" data-testid="card-variant-edit">
          <RichTextEditor value={editing.front} ariaLabel={`Frage von Variante ${number}`} toolbarOnFocus minHeightClass="min-h-16" onChange={(front) => setEditing((current) => current && { ...current, front })} />
          {kind === "basic" || kind === null ? <RichTextEditor value={editing.back} ariaLabel={`Antwort von Variante ${number}`} toolbarOnFocus minHeightClass="min-h-16" onChange={(back) => setEditing((current) => current && { ...current, back })} /> : null}
          <div className="flex justify-end gap-2">
            <ActionButton variant="secondary" disabled={busy} onClick={() => setEditing(null)}>Abbrechen</ActionButton>
            <ActionButton variant="primary" loading={busy} onClick={() => void onEdit(editing).then((saved) => { if (saved) setEditing(null); })}>Speichern</ActionButton>
          </div>
        </div>
      ) : null}
    </li>
  );
}

export interface CardEditorVariantsTabProps {
  now: string;
  deck: Deck;
  note: Note;
  card: Card;
  services: CardEditorServices;
  onGenerateVariant: (cardId: string) => Promise<unknown>;
  onUpdateVariant: DecksScreenProps["onUpdateVariant"];
  onOpenDeckSettings: () => void;
}

export function CardEditorVariantsTab({ now, deck, note, card, services, onGenerateVariant, onUpdateVariant, onOpenDeckSettings }: CardEditorVariantsTabProps) {
  const showToast = useToast();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState("");
  const [pendingDeletion, setPendingDeletion] = React.useState<CardVariant | null>(null);
  const readiness = describeVariantReadiness(card, deck.deckSettings, Date.parse(now));
  const eligibility = classifyCardEligibility(note, card, deck.deckSettings);
  const refusal = eligibility.eligible ? activeVariantRefusal(note, card) : null;
  const original = cardVariantSource(note, card);
  const variants = card.variants.filter((variant) => !variant.deletedAt);
  const hasOutdated = variants.some((variant) => variant.meta.outdated === true);
  const reactivationBlocked = readiness.activeCount >= readiness.maxActive;
  const progress = React.useSyncExternalStore(
    services.variantGeneration?.subscribe ?? (() => () => undefined),
    () => services.variantGeneration?.status(card.id) ?? null,
    () => null,
  );
  const generating = busyId === "generate" || progress === "running";

  async function act(id: string, action: () => Promise<unknown>, success: string, failure: string): Promise<boolean> {
    setBusyId(id);
    setStatus("");
    try {
      await action();
      showToast(success);
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : failure);
      return false;
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="core-card-editor-sections" data-testid="card-variant-tools">
      <Section title="Original" testId="card-variant-original">
        {original ? (
          <div className="grid min-w-0 gap-0.5">
            <p className="break-words core-body font-semibold text-core-text">{original.front}</p>
            <p className="break-words core-body text-core-muted">{original.back}</p>
          </div>
        ) : <p className="core-body text-core-muted">{eligibility.reasons[0] ?? "Diese Karte hat keine Frage und Antwort."}</p>}
      </Section>
      <Section title="Varianten" testId="card-variants" aside={<p className="core-body font-semibold text-core-muted" data-testid="variant-active-count">{readiness.activeCount} von {readiness.maxActive} aktiv</p>}>
        <p className="-mt-2 core-body text-core-muted" data-testid="variant-readiness">Haltbarkeit {readiness.durabilityDays} von {readiness.thresholdDays} Tagen · {readiness.reason}</p>
        {variants.length ? (
          <ul className="grid divide-y divide-core-border border-y border-core-border">
            {variants.map((variant, index) => (
              <VariantRow
                key={variant.id}
                variant={variant}
                next={variant.id === readiness.nextVariantId && deck.deckSettings.coreMode === "on"}
                kind={original?.kind ?? null}
                cardAnswer={original?.kind === "type-in" || original?.kind === "cloze" ? original.back : null}
                index={index}
                busy={busyId !== null || generating}
                reactivationBlocked={reactivationBlocked}
                canGenerate={eligibility.eligible}
                onEdit={(text) => act(variant.id, () => services.editVariant(card.id, variant.id, text), "Variante gespeichert.", "Die Variante konnte nicht gespeichert werden.")}
                onRegenerate={() => void act(variant.id, async () => {
                  await onGenerateVariant(card.id);
                  await onUpdateVariant(card.id, variant.id, "delete");
                }, "Variante neu generiert.", "Die Variante konnte nicht neu generiert werden.")}
                onUpdate={(action) => void act(variant.id, () => onUpdateVariant(card.id, variant.id, action), action === "reactivate" ? "Variante wird wieder abgefragt." : "Variante wird nicht mehr abgefragt.", "Die Variante konnte nicht geändert werden.")}
                onDelete={() => setPendingDeletion(variant)}
              />
            ))}
          </ul>
        ) : null}
        {eligibility.eligible ? null : <p className="core-body text-core-muted">{eligibility.reasons[0] ?? "Varianten sind für diese Karte nicht verfügbar."}</p>}
        {generating ? <p role="status">Umformulierung wird erstellt …</p>
          : !status && !refusal && eligibility.eligible && (progress === "error" || (card.variantRefusal?.contentRevision === note.contentRevision && card.variantRefusal.failures > 0))
            ? <p role="status">Die letzte Erstellung ist fehlgeschlagen.</p> : null}
        {refusal ? (
          <p className="core-body text-core-muted" data-testid="variant-refusal">
            {refusal === "not_rephrasable" ? "Die KI hält diese Karte für nicht umformulierbar." : `Die Generierung ist ${VARIANT_FAILURE_LIMIT}-mal nacheinander gescheitert.`}
          </p>
        ) : null}
        {status ? <p className="core-body text-core-warning" role="status" aria-live="polite">{status}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ActionButton variant="secondary" icon={Sparkles} loading={generating} disabled={!eligibility.eligible || busyId !== null || generating}
            onClick={() => void act("generate", () => onGenerateVariant(card.id), hasOutdated ? "Veraltete Variante ersetzt." : "Variante generiert.", "Die Variante konnte nicht generiert werden.")}>
            {refusal ? "Erneut versuchen" : hasOutdated ? "Variante neu generieren" : variants.length ? "Weitere Variante generieren" : "Variante generieren"}
          </ActionButton>
          <CrossLinkButton onSelect={onOpenDeckSettings}><Settings size={15} aria-hidden="true" />Stapeleinstellungen</CrossLinkButton>
        </div>
      </Section>
      <ActionDialog
        open={Boolean(pendingDeletion)}
        title="Variante löschen?"
        description="Die Variante wird auf allen Geräten entfernt. Grundkarte und Lernstand bleiben unverändert."
        confirmLabel="Variante löschen"
        cancelLabel="Abbrechen"
        destructive
        onCancel={() => setPendingDeletion(null)}
        onConfirm={() => {
          const variant = pendingDeletion;
          setPendingDeletion(null);
          if (variant) void act(variant.id, () => onUpdateVariant(card.id, variant.id, "delete"), "Variante gelöscht.", "Die Variante konnte nicht geändert werden.");
        }}
      />
    </div>
  );
}
