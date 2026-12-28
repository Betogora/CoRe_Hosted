import React from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Lightbulb, LoaderCircle, Shapes } from "lucide-react";
import { MAX_AI_CARD_HELP_HISTORY, MAX_AI_CARD_HELP_QUESTION_CHARS, type AiCardHelpRequest } from "#core/aiCardHelpContract.ts";
import { ActionButton, CloseButton } from "../ui/actionUi.tsx";
import { useAiQuotaNotice } from "../ui/AiQuotaNotice.tsx";
import { BrainMascot } from "../ui/BrainMascot.tsx";
import { StatusMessage } from "../ui/feedbackUi.tsx";
import { useModalDialog } from "../ui/useModalDialog.ts";

const SUBJECTS = {
  card: { greeting: "Hi! Stell mir eine Frage zu dieser Karte.", explain: "Erklär mir die Karte.", field: "Frage zu dieser Karte" },
  question: { greeting: "Hi! Was möchtest du zu dieser Frage wissen?", explain: "Erklär mir die Frage.", field: "Rückfrage zu dieser Frage" },
} as const;

interface Exchange { question: string; answer?: string; error?: string }

export type AskCardHelp = (request: AiCardHelpRequest, signal: AbortSignal) => Promise<string>;

/**
 * The chat history survives closing and ends with the card; unmounting on card change aborts a running request.
 * Closing puts the focus on `returnFocusRef`, or where it was on opening while that is empty.
 */
export function StudyAiHelp({ card, onAsk, open, onOpenChange, returnFocusRef, subject = "card", entry = "floating" }: {
  card: AiCardHelpRequest["card"];
  onAsk: AskCardHelp;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  subject?: keyof typeof SUBJECTS;
  /** `inline` sits in the content, one per quiz question; `floating` hovers over the study session. */
  entry?: "floating" | "inline";
}) {
  const texts = SUBJECTS[subject];
  const quickQuestions = [
    { label: "Erklären", icon: Lightbulb, mode: "explain", question: texts.explain },
    { label: "Beispiel", icon: Shapes, mode: "example", question: "Hast du ein Beispiel?" },
  ] as const;
  const [exchanges, setExchanges] = React.useState<Exchange[]>([]);
  const [draft, setDraft] = React.useState("");
  const listRef = React.useRef<HTMLDivElement>(null);
  const controllerRef = React.useRef<AbortController | null>(null);
  const close = () => onOpenChange(false);
  const { dialogRef, initialFocusRef } = useModalDialog({ open, onClose: close, returnFocusRef, stopEscapePropagation: true });
  const pending = exchanges.some((exchange) => exchange.answer === undefined && exchange.error === undefined);
  const quotaNotice = useAiQuotaNotice("card_help", pending || !open, { onLeave: close });

  React.useEffect(() => () => controllerRef.current?.abort(), []);
  React.useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [exchanges, open]);

  const ask = (mode: AiCardHelpRequest["mode"], question: string) => {
    if (pending) return;
    const history = exchanges.flatMap(({ question, answer }) => answer === undefined ? [] : [{ question, answer }]).slice(-MAX_AI_CARD_HELP_HISTORY);
    const controller = new AbortController();
    controllerRef.current = controller;
    setExchanges((current) => [...current, { question }]);
    const settle = (result: Omit<Exchange, "question">) => {
      if (!controller.signal.aborted) setExchanges((current) => current.map((exchange, index) => index === current.length - 1 ? { ...exchange, ...result } : exchange));
    };
    onAsk({ card, mode, ...(mode === "question" ? { question } : {}), ...(history.length ? { history } : {}) }, controller.signal).then(
      (answer) => settle({ answer }),
      (error: unknown) => settle({ error: error instanceof Error ? error.message : "Das hat nicht geklappt. Frag noch einmal." }),
    );
  };

  const dialog = open ? (
    <div
      className="core-study-settings-backdrop fixed inset-0 z-[80] flex items-end justify-center core-backdrop md:items-stretch md:justify-end md:p-4"
      data-page-readable
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Erklär mal"
        data-testid="study-ai-help"
        className="core-study-settings-overlay core-study-ai-panel core-overlay flex h-[min(80dvh,40rem)] w-full flex-col overflow-hidden rounded-t-overlay border-b-0 md:h-auto md:max-w-md md:rounded-overlay md:border-b"
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-round bg-core-border md:hidden" aria-hidden="true" />
        <div className="flex items-start gap-3 p-4">
          <span className="w-11 shrink-0" aria-hidden="true"><BrainMascot id="pastell-nicht-sicher" /></span>
          <p className="mt-1 flex-1 rounded-panel bg-core-subtle px-3 py-2 core-body text-core-text">{texts.greeting}</p>
          <CloseButton ref={initialFocusRef} label="Erklär mal schließen" className="-mr-[calc(1rem-var(--core-dialog-corner-inset))] -mt-[calc(1rem-var(--core-dialog-corner-inset))]" onClick={close} />
        </div>
        <div ref={listRef} className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto overscroll-contain px-4" aria-live="polite" aria-busy={pending}>
          {exchanges.map((exchange, index) => (
            <React.Fragment key={index}>
              <p className="max-w-[85%] justify-self-end rounded-panel bg-core-info-soft px-3 py-2 core-body text-core-text">{exchange.question}</p>
              {exchange.answer !== undefined ? (
                <p className="max-w-[90%] justify-self-start whitespace-pre-line rounded-panel bg-core-subtle px-3 py-2 core-body text-core-text">{exchange.answer}</p>
              ) : exchange.error !== undefined ? (
                <StatusMessage tone="error" className="max-w-[90%] justify-self-start">{exchange.error}</StatusMessage>
              ) : (
                <p className="flex items-center gap-2 justify-self-start px-3 py-2 core-body text-core-secondary">
                  <LoaderCircle className="animate-spin motion-reduce:animate-none" size={16} aria-hidden="true" />
                  Ich denke nach …
                </p>
              )}
            </React.Fragment>
          ))}
        </div>
        {quotaNotice ? <div className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{quotaNotice}</div> : <form
          className="grid gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
          onSubmit={(event) => {
            event.preventDefault();
            if (!draft.trim() || pending) return;
            ask("question", draft.trim());
            setDraft("");
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            {quickQuestions.map(({ label, icon, mode, question }) => (
              <ActionButton key={label} type="button" variant="secondary" icon={icon} disabled={pending} onClick={() => ask(mode, question)}>{label}</ActionButton>
            ))}
          </div>
          <div className="flex gap-2">
            <input className="core-field min-w-0 flex-1" value={draft} maxLength={MAX_AI_CARD_HELP_QUESTION_CHARS} placeholder="Stelle eine Frage …" aria-label={texts.field} onChange={(event) => setDraft(event.target.value)} />
            <ActionButton type="submit" variant="primary" icon={ArrowUp} aria-label="Frage senden" disabled={!draft.trim() || pending} />
          </div>
        </form>}
      </div>
    </div>
  ) : null;

  return (
    <>
      {entry === "floating" ? (
        <button type="button" className="core-action-primary core-study-ai-entry" aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(true)}>
          <Lightbulb aria-hidden="true" />
          <span>Erklär mal</span>
        </button>
      ) : (
        <button type="button" className="core-action-secondary core-study-ai-inline shrink-0 rounded-round" aria-haspopup="dialog" aria-expanded={open} onClick={() => onOpenChange(true)}>
          <Lightbulb size={16} aria-hidden="true" />
          <span>Erklär mal</span>
        </button>
      )}
      {dialog && typeof document !== "undefined" ? createPortal(dialog, document.body) : dialog}
    </>
  );
}
