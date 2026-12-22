import { RefreshCw, Search, Square } from "lucide-react";
import { ActionButton, CloseButton } from "./actionUi.tsx";
import { DeckAppearanceIcon } from "./deckAppearance.tsx";
import type { Deck } from "#core/coreTypes.ts";

interface VariantGenerationBarProps {
  deck: Deck;
  done: number;
  created: number;
  /** Null while the cards are still being checked. */
  total: number | null;
  outcome?: { title: string; detail: string; retryCount: number; refusedCount: number } | null;
  onStop: () => void;
  onClose: () => void;
  onRetry: () => void;
  onReviewRefused: () => void;
}

export function VariantGenerationBar({ deck, done, created, total, outcome = null, onStop, onClose, onRetry, onReviewRefused }: VariantGenerationBarProps) {
  const number = (value: number) => value.toLocaleString("de-DE");
  return (
    <aside
      aria-label={`Varianten für ${deck.name}`}
      data-testid="variant-generation-bar"
      className="core-overlay fixed bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] left-[50dvw] z-40 grid w-[min(32rem,calc(100dvw-2rem))] -translate-x-1/2 gap-3 rounded-panel p-4 md:bottom-4"
    >
      <div className="flex min-w-0 items-center gap-3">
        <DeckAppearanceIcon deck={deck} className="size-8" iconSize={16} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate core-body font-semibold text-core-text" role="status" aria-live="polite">{outcome ? outcome.title : "Vorbereitung läuft"}</p>
          <p className="truncate core-caption text-core-muted">{deck.name}</p>
        </div>
        {outcome
          ? <CloseButton label="Schließen" className="shrink-0" onClick={onClose} />
          : <ActionButton type="button" variant="secondary" icon={Square} className="shrink-0" onClick={onStop}>Stoppen</ActionButton>}
      </div>
      {outcome ? (
        outcome.detail || outcome.retryCount || outcome.refusedCount ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="core-body text-core-secondary">{outcome.detail}</p>
            <div className="flex flex-wrap gap-2">
              {outcome.refusedCount ? <ActionButton type="button" variant="secondary" icon={Search} onClick={onReviewRefused}>{`${number(outcome.refusedCount)} prüfen`}</ActionButton> : null}
              {outcome.retryCount ? <ActionButton type="button" variant="secondary" icon={RefreshCw} onClick={onRetry}>{`${number(outcome.retryCount)} erneut versuchen`}</ActionButton> : null}
            </div>
          </div>
        ) : null
      ) : (
        <>
          <div
            className="h-1.5 overflow-hidden rounded-round bg-core-subtle"
            role="progressbar"
            aria-label="Fortschritt der Variantengenerierung"
            aria-valuemin={0}
            aria-valuemax={total ?? 0}
            aria-valuenow={done}
          >
            <div className="h-full rounded-round bg-core-action transition-[width] duration-300 ease-out" style={{ width: `${total ? done / total * 100 : 0}%` }} aria-hidden="true" />
          </div>
          <div className="flex justify-between gap-3 core-caption tabular-nums text-core-secondary">
            <span>{total === null ? "Karten werden ausgewählt …" : `${number(done)} von ${number(total)} bearbeitet`}</span>
            {total === null ? null : <span>{created === 1 ? "1 Variante bereit" : `${number(created)} Varianten bereit`}</span>}
          </div>
        </>
      )}
    </aside>
  );
}
