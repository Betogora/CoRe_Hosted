import React from "react";
import { ArrowUpDown, Check, Maximize2, MessageCircleQuestion, MessageSquareText, TextQuote } from "lucide-react";
import { makeId } from "#core/ids.ts";
import { addQuickCard, removeQuickCard, storeQuickDraft, type QuickCardHost, type QuickDecks } from "../quickCards.ts";
import { ActionButton, CloseButton, IconButton } from "../ui/actionUi.tsx";
import { Toast } from "../ui/feedbackUi.tsx";
import { DeckSelect } from "../ui/selectUi.tsx";
import { CoreTooltip } from "../ui/tooltipUi.tsx";

export interface QuickCardWindowProps {
  host: QuickCardHost;
  account: QuickDecks | null;
}

const MENU_GROUP = "-mx-1.5 grid gap-0.5 border-t border-core-border px-1.5 pt-1.5";

/** Text marked in another app becomes a card without leaving that app. */
export function QuickCardWindow({ host, account }: QuickCardWindowProps) {
  const [step, setStep] = React.useState<"menu" | "form" | "saving" | "saved" | "undone" | "kept">(host.text ? "menu" : "form");
  const [sides, setSides] = React.useState({ front: "", back: "" });
  const [deckId, setDeckId] = React.useState(account?.deckId ?? "");
  const [cardId] = React.useState(makeId);
  const frontRef = React.useRef<HTMLTextAreaElement>(null);
  const backRef = React.useRef<HTMLTextAreaElement>(null);
  const closing = React.useRef<number | undefined>(undefined);
  const deckName = account?.decks.find((deck) => deck.id === deckId)?.name ?? "";

  React.useEffect(() => {
    if (step === "form") (sides.front ? backRef : frontRef).current?.focus();
  }, [step]);
  React.useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") host.close(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [host]);

  if (!account || account.decks.length === 0) {
    return (
      <QuickPanel label="Karte erstellen" onClose={host.close}>
        <div className="grid gap-4 p-2.5">
          <p className="core-body text-core-text">{account ? "Lege zuerst in CoRe einen Stapel an." : "Melde dich zuerst in CoRe an."}</p>
          <div className="flex justify-end gap-2">
            <ActionButton type="button" variant="secondary" onClick={host.close}>Abbrechen</ActionButton>
            <ActionButton type="button" variant="primary" onClick={host.openEditor}>CoRe öffnen</ActionButton>
          </div>
        </div>
      </QuickPanel>
    );
  }
  const { accountId, decks } = account;

  function use(side: "front" | "back") {
    setSides({ front: "", back: "", [side]: host.text });
    setStep("form");
  }

  function openEditor(draft: typeof sides) {
    storeQuickDraft(accountId, { ...draft, deckId });
    host.openEditor();
  }

  async function save() {
    addQuickCard(accountId, { id: cardId, deckId, front: sides.front.trim(), back: sides.back.trim() });
    // The strip is small, so the message only appears in it once the window has shrunk.
    setStep("saving");
    await host.shrink();
    setStep("saved");
  }

  /** The message closes before the undo runs, but the window still has to say what came of it. */
  function undo() {
    window.clearTimeout(closing.current);
    setStep(removeQuickCard(accountId, cardId) ? "undone" : "kept");
  }

  if (step === "saving") return null;
  if (step === "saved") {
    return <Toast undo={undo} onDismiss={() => { closing.current = window.setTimeout(host.close); }}>{`In „${deckName}“ gespeichert.`}</Toast>;
  }
  if (step === "undone") return <Toast onDismiss={host.close}>Rückgängig gemacht.</Toast>;
  if (step === "kept") return <Toast tone="info" onDismiss={host.close}>Die Karte ist schon in CoRe. Lösche sie dort.</Toast>;

  if (step === "menu") {
    return (
      <QuickPanel label="Karte erstellen" onClose={host.close}>
        <div className="flex min-w-0 items-start gap-2.5 px-2.5 py-1.5">
          <TextQuote size={16} className="mt-0.5 shrink-0 text-core-muted" aria-hidden="true" />
          <p className="line-clamp-2 min-w-0 break-words core-body font-semibold text-core-text">{host.text}</p>
        </div>
        <div className={MENU_GROUP}>
          <button type="button" className="core-menu-row" onClick={() => use("back")}><MessageSquareText size={16} aria-hidden="true" />Als Antwort verwenden</button>
          <button type="button" className="core-menu-row" onClick={() => use("front")}><MessageCircleQuestion size={16} aria-hidden="true" />Als Frage verwenden</button>
        </div>
        <div className={MENU_GROUP}>
          <button type="button" className="core-menu-row" onClick={() => openEditor({ front: "", back: host.text })}><Maximize2 size={16} aria-hidden="true" />Im Editor öffnen</button>
        </div>
      </QuickPanel>
    );
  }

  return (
    <QuickPanel label="Neue Karte">
      <form className="grid grid-cols-[minmax(0,1fr)] gap-3 p-2.5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <header className="flex items-center gap-1">
          <h1 className="min-w-0 flex-1 core-heading-2 text-core-text">Neue Karte</h1>
          <CoreTooltip label="Im Editor öffnen"><IconButton type="button" variant="secondary" label="Im Editor öffnen" icon={Maximize2} onClick={() => openEditor(sides)} /></CoreTooltip>
          <CloseButton label="Schließen" onClick={host.close} />
        </header>
        <label className="core-field-group min-w-0">
          <span className="core-field-label">Vorderseite</span>
          <textarea ref={frontRef} className="core-field max-h-[24dvh] w-full resize-none [field-sizing:content]" rows={2} value={sides.front} onChange={(event) => setSides({ ...sides, front: event.target.value })} />
        </label>
        <div className="core-field-group min-w-0">
          <div className="flex items-center justify-between gap-2">
            <label className="core-field-label" htmlFor="quick-card-back">Rückseite</label>
            <ActionButton type="button" variant="secondary" icon={ArrowUpDown} onClick={() => setSides({ front: sides.back, back: sides.front })}>Seiten tauschen</ActionButton>
          </div>
          <textarea ref={backRef} id="quick-card-back" className="core-field max-h-[24dvh] w-full resize-none [field-sizing:content]" rows={2} value={sides.back} onChange={(event) => setSides({ ...sides, back: event.target.value })} />
        </div>
        <div className="flex items-center gap-2">
          <DeckSelect ariaLabel="Stapel" className="min-w-0 flex-1" value={deckId} decks={decks} onValueChange={setDeckId} />
          <ActionButton type="submit" variant="primary" icon={Check} disabled={!sides.front.trim() || !sides.back.trim()}>Speichern</ActionButton>
        </div>
      </form>
    </QuickPanel>
  );
}

/** `onClose` answers a tap beside the panel; without it what was typed stays. */
function QuickPanel({ label, onClose, children }: { label: string; onClose?: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 flex items-end justify-center p-3" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div role="dialog" aria-modal="true" aria-label={label} className="core-overlay grid max-h-full w-full max-w-lg grid-cols-[minmax(0,1fr)] gap-1.5 overflow-y-auto rounded-panel p-1.5">{children}</div>
    </div>
  );
}
