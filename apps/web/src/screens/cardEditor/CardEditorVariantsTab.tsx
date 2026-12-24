import * as Popover from "@radix-ui/react-popover";
import React from "react";
import { MoreHorizontal, Pencil, PowerOff, RefreshCw, RotateCcw, Sparkles, Trash2, type LucideIcon } from "lucide-react";
import { activeVariantRefusal, isEditedVariant } from "#core/coreModel.ts";
import { cardVariantSource, classifyCardEligibility, describeVariantReadiness, variantNumber } from "#core/coreVariantService.ts";
import type { Card, CardVariant, Deck, Note } from "#core/coreTypes.ts";
import { AiCardVariantContractError, aiVariantFieldText, type AiCardVariantSource } from "#core/aiCardVariantContract.ts";
import { ActionButton, CrossLinkButton, IconButton } from "../../ui/actionUi.tsx";
import { useAiQuotaNotice } from "../../ui/AiQuotaNotice.tsx";
import { ActionDialog } from "../../ui/coreUi.tsx";
import { useToast } from "../../ui/feedbackUi.tsx";
import { RichTextEditor } from "../../ui/RichTextEditor.tsx";
import { CoreTooltip } from "../../ui/tooltipUi.tsx";
import { VARIANT_STATE_TONE, variantStateMarks } from "./cardEditorModel.ts";
import { CardEditorSection as Section } from "./CardEditorSection.tsx";
import type { CardEditorServices } from "#data/cardCommands.ts";

function MenuRow({ icon: Icon, destructive = false, children, ...props }: { icon: LucideIcon; destructive?: boolean; disabled?: boolean; onClick: () => void; children: string }) {
  return (
    <Popover.Close asChild>
      <button type="button" {...props} data-tone={destructive ? "danger" : undefined} className="core-menu-row"><Icon size={16} aria-hidden="true" />{children}</button>
    </Popover.Close>
  );
}

function VariantRow({ variant, next, kind, cardAnswer, index, busy, reactivationBlocked, canReplace, onEdit, onReplace, onUpdate, onDelete }: {
  variant: CardVariant;
  next: boolean;
  kind: AiCardVariantSource["kind"] | null;
  /** The card's own answer of a typed or cloze card, which the review asks instead of the variant's (`variantPresentation`). */
  cardAnswer: string | null;
  index: number;
  busy: boolean;
  reactivationBlocked: boolean;
  /** An active variant frees its own place; an inactive one needs a free one. */
  canReplace: boolean;
  onEdit: (text: { front: string; back: string }) => Promise<boolean>;
  onReplace: () => void;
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
          <span className="flex flex-wrap items-center gap-2">
            <span className="core-body font-semibold text-core-text">{`Variante ${number}`}</span>
            {marks.map((mark) => <span key={mark.label} className={`inline-flex rounded-control px-3 py-1 core-status-label text-core-text ${VARIANT_STATE_TONE[mark.tone]}`}>{mark.label}</span>)}
          </span>
          {editing ? null : (
            <>
              <p className="mt-2 break-words core-body font-semibold text-core-text">{aiVariantFieldText(variant.front)}</p>
              <p className="break-words core-body text-core-muted">{cardAnswer ?? aiVariantFieldText(variant.back)}</p>
              {(variant.performance?.attempts ?? 0) > 0 ? <p className="mt-1 core-body text-core-muted">{variant.performance.attempts}× abgefragt, {variant.performance.correctCount} richtig</p> : null}
            </>
          )}
        </div>
        {editing ? null : (
          <div className="flex shrink-0 gap-1">
            <CoreTooltip label="Bearbeiten">
              <IconButton icon={Pencil} variant="ghost" label={`Variante ${number} bearbeiten`} disabled={busy} onClick={() => setEditing({ front: variant.front, back: variant.back })} />
            </CoreTooltip>
            <Popover.Root>
              <Popover.Trigger asChild>
                <IconButton icon={MoreHorizontal} variant="ghost" label={`Weitere Aktionen für Variante ${number}`} disabled={busy} />
              </Popover.Trigger>
              <Popover.Portal>
                <Popover.Content align="end" sideOffset={6} collisionPadding={12} aria-label={`Aktionen für Variante ${number}`} className="core-overlay z-[90] grid w-max max-w-[min(18rem,calc(100vw-1.5rem))] gap-1 rounded-panel p-1.5 outline-none">
                  <MenuRow icon={RefreshCw} disabled={!canReplace} onClick={onReplace}>Ersetzen</MenuRow>
                  {active ? <MenuRow icon={PowerOff} onClick={() => onUpdate("deactivate")}>Ausschließen</MenuRow>
                    : reactivatable ? <MenuRow icon={RotateCcw} disabled={reactivationBlocked} onClick={() => onUpdate("reactivate")}>{reactivationBlocked ? "Höchstzahl aktiver Varianten erreicht" : "Wieder aufnehmen"}</MenuRow> : null}
                  <MenuRow icon={Trash2} destructive onClick={onDelete}>Löschen</MenuRow>
                </Popover.Content>
              </Popover.Portal>
            </Popover.Root>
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
  onOpenDeckSettings: () => void;
}

export function CardEditorVariantsTab({ now, deck, note, card, services, onGenerateVariant, onOpenDeckSettings }: CardEditorVariantsTabProps) {
  const showToast = useToast();
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<{ id: string; message: string; notRephrasable: boolean } | null>(null);
  const [pendingDeletion, setPendingDeletion] = React.useState<CardVariant | null>(null);
  const readiness = describeVariantReadiness(card, deck.deckSettings, Date.parse(now));
  const eligibility = classifyCardEligibility(note, card, deck.deckSettings);
  const variantsPossible = classifyCardEligibility(note, { ...card, variants: [] }, deck.deckSettings).eligible;
  const refusal = eligibility.eligible ? activeVariantRefusal(note, card) : null;
  const original = cardVariantSource(note, card);
  const variants = card.variants.filter((variant) => !variant.deletedAt);
  const nextNumber = readiness.nextVariantId ? variantNumber(card, readiness.nextVariantId) : 0;
  const hasOutdated = variants.some((variant) => variant.meta.outdated === true);
  const reactivationBlocked = readiness.activeCount >= readiness.maxActive;
  const progress = React.useSyncExternalStore(
    services.variantGeneration?.subscribe ?? (() => () => undefined),
    () => services.variantGeneration?.status(card.id) ?? null,
    () => null,
  );
  const generating = busyId === "generate" || progress === "running";
  const quotaNotice = useAiQuotaNotice("variants", generating);

  async function act(id: string, action: () => Promise<unknown>, success: string, failure: string): Promise<boolean> {
    setBusyId(id);
    setActionError(null);
    try {
      await action();
      showToast(success);
      return true;
    } catch (error) {
      setActionError({ id, message: error instanceof Error ? error.message : failure, notRephrasable: error instanceof AiCardVariantContractError && error.code === "not_rephrasable" });
      return false;
    } finally {
      setBusyId(null);
    }
  }

  const lastRunFailed = eligibility.eligible && (progress === "error" || (card.variantRefusal?.contentRevision === note.contentRevision && card.variantRefusal.failures > 0));
  const refused = refusal !== null && (!actionError || actionError.notRephrasable);
  const failure = refused ? readiness.activeCount ? "Bleibt bei den bisherigen Fragen" : "Bleibt beim Original"
    : actionError && actionError.id !== "generate" ? "Änderung fehlgeschlagen"
      : lastRunFailed || actionError ? "Erstellung fehlgeschlagen" : null;
  const canRetry = eligibility.eligible && failure !== null && (refused || !actionError || actionError.id === "generate");
  const generateButton = (label: string, icon: LucideIcon) => (
    <ActionButton variant="secondary" icon={icon} loading={generating} disabled={!eligibility.eligible || busyId !== null}
      onClick={() => void act("generate", () => onGenerateVariant(card.id), hasOutdated ? "Veraltete Variante ersetzt." : "Variante generiert.", "Die Variante konnte nicht generiert werden.")}>
      {label}
    </ActionButton>
  );

  return (
    <div className="core-card-editor-sections" data-testid="card-variant-tools">
      <div className="core-card-editor-column">
        <Section title="Als Nächstes" testId="card-variant-next" aside={<CrossLinkButton onSelect={onOpenDeckSettings}>Stapeleinstellungen</CrossLinkButton>}>
          <div className="grid gap-0.5" data-testid="variant-readiness">
            <p className="core-body font-semibold text-core-text">{nextNumber ? `Variante ${nextNumber}` : "Original"}</p>
            <p className="core-body text-core-muted">{`${readiness.durabilityDays.toLocaleString("de-DE")} ${readiness.durabilityDays === 1 ? "Tag" : "Tage"} Haltbarkeit, Varianten ab ${readiness.thresholdDays} Tagen.${readiness.reason ? ` ${readiness.reason}` : ""}`}</p>
          </div>
        </Section>
        <Section title="Original" testId="card-variant-original">
          <div className="min-w-0 rounded-panel bg-core-subtle p-4">
            {original ? (
              <div className="grid gap-0.5">
                <p className="break-words core-body font-semibold text-core-text">{original.front}</p>
                <p className="break-words core-body text-core-secondary">{original.back}</p>
              </div>
            ) : <p className="core-body text-core-secondary">{eligibility.reasons[0] ?? "Diese Karte hat keine Frage und Antwort."}</p>}
          </div>
        </Section>
      </div>
      <Section title="Varianten" testId="card-variants" aside={<p className="core-body font-semibold text-core-muted" data-testid="variant-active-count">{readiness.activeCount} von {readiness.maxActive} aktiv</p>}>
        {variants.length ? (
          <ul className="grid divide-y divide-core-border border-y border-core-border">
            {variants.map((variant, index) => (
              <VariantRow
                key={variant.id}
                variant={variant}
                next={variant.id === readiness.nextVariantId}
                kind={original?.kind ?? null}
                cardAnswer={original?.kind === "type-in" || original?.kind === "cloze" ? original.back : null}
                index={index}
                busy={busyId !== null || generating}
                reactivationBlocked={reactivationBlocked}
                canReplace={!quotaNotice && classifyCardEligibility(note, { ...card, variants: card.variants.filter((other) => other.id !== variant.id) }, deck.deckSettings).eligible}
                onEdit={(text) => act(variant.id, () => services.editVariant(card.id, variant.id, text), "Variante gespeichert.", "Die Variante konnte nicht gespeichert werden.")}
                onReplace={() => void act(variant.id, () => services.replaceVariant(card.id, variant.id), "Variante ersetzt.", "Die Variante konnte nicht ersetzt werden.")}
                onUpdate={(action) => void act(variant.id, () => services.updateVariant(card.id, variant.id, action), action === "reactivate" ? "Variante wird wieder abgefragt." : "Variante wird nicht mehr abgefragt.", "Die Variante konnte nicht geändert werden.")}
                onDelete={() => setPendingDeletion(variant)}
              />
            ))}
          </ul>
        ) : null}
        {variantsPossible ? null : <p className="core-body text-core-muted">{eligibility.reasons[0] ?? "Varianten sind für diese Karte nicht verfügbar."}</p>}
        {failure && !generating ? (
          <div className={`grid justify-items-start gap-3 rounded-panel ${refused ? "bg-core-subtle" : "bg-core-warning-soft"} p-4`} role="status" data-testid={refused ? "variant-refusal" : "variant-failure"}>
            <div className="grid gap-0.5">
              <p className="core-body font-semibold text-core-text">{failure}</p>
              <p className="core-body text-core-secondary">{refused ? `${readiness.activeCount ? "Mehr Formulierungen braucht diese Karte nicht." : "Diese Frage lässt sich kaum besser stellen."} Du lernst sie ganz normal weiter.` : actionError?.message ?? "Dein Lernstand bleibt erhalten."}</p>
            </div>
            {canRetry && !quotaNotice ? generateButton("Erneut versuchen", RefreshCw) : null}
          </div>
        ) : null}
        {!eligibility.eligible ? null : quotaNotice ? quotaNotice : canRetry && !generating ? null : (
          <div>{generateButton(hasOutdated ? "Veraltete Variante ersetzen" : variants.length ? "Weitere Variante generieren" : "Variante generieren", Sparkles)}</div>
        )}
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
          if (variant) void act(variant.id, () => services.updateVariant(card.id, variant.id, "delete"), "Variante gelöscht.", "Die Variante konnte nicht geändert werden.");
        }}
      />
    </div>
  );
}
