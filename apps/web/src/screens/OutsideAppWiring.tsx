import React from "react";
import { textToCardHtml } from "#core/richText.ts";
import { createCreationWorkflow } from "../creationWorkflow.ts";
import { newManualDraft } from "../manualCreationDraft.ts";
import { isQuietTimerOn, storeQuietTimer, takeTimerQuestion } from "../outsideApp.ts";
import { platform } from "../platform.ts";
import { clearQuickDraft, readQuickCards, readQuickDraft, removeQuickCard, type QuickCard } from "../quickCards.ts";
import { ActionDialog } from "../ui/coreUi.tsx";
import { useToast } from "../ui/feedbackUi.tsx";
import { useStableCallback } from "../ui/useStableCallback.ts";
import { useAppServices } from "../useAppServices.ts";
import { useWorkspaceStore, useWorkspaceValue } from "../useWorkspaceStore.ts";
import { useOutsideDraft } from "./useOutsideDraft.tsx";

/** Makes cards of the texts saved over other apps, whenever the app comes back. */
function useQuickCards() {
  const { cardCommands } = useAppServices();
  const accountId = useWorkspaceValue((snapshot) => snapshot.state?.profile.userId);
  const store = useWorkspaceStore();
  const { openDraft, question } = useOutsideDraft();
  const showToast = useToast();

  const taking = React.useRef(false);

  const take = useStableCallback(async () => {
    if (!accountId || document.hidden || taking.current) return;
    const draft = readQuickDraft(accountId);
    if (draft) {
      openDraft({
        snapshot: newManualDraft({ targetDeckId: draft.deckId, front: textToCardHtml(draft.front), back: textToCardHtml(draft.back) }),
        onSettled: () => clearQuickDraft(accountId),
      });
    }
    taking.current = true;
    let failed = false;
    for (const card of readQuickCards(accountId)) {
      try {
        await create(accountId, card);
      } catch {
        failed = true;
      }
    }
    taking.current = false;
    if (failed) showToast("Eine Karte aus einer anderen App konnte nicht gespeichert werden. CoRe versucht es beim nächsten Öffnen wieder.", { tone: "error" });
  });
  async function create(account: string, card: QuickCard) {
    const decks = store.get().state?.decks ?? [];
    const deck = decks.find((candidate) => candidate.id === card.deckId) ?? decks[0];
    const { content } = createCreationWorkflow().validateManualCard({ kind: "basic", front: textToCardHtml(card.front), back: textToCardHtml(card.back) });
    const saved = content && await cardCommands.saveManualNote({ deckId: deck?.id ?? null, deckName: "Manueller Kartenstapel", content, media: {} });
    if (!saved?.cardIds.length) throw new Error("Karte nicht gespeichert.");
    // Only now: an app that ends in between must not lose the card.
    removeQuickCard(account, card.id);
  }
  React.useEffect(() => {
    void take();
    const follow = () => void take();
    document.addEventListener("visibilitychange", follow);
    // Text marked in CoRe itself: the app stays visible behind the window.
    window.addEventListener("storage", follow);
    return () => {
      document.removeEventListener("visibilitychange", follow);
      window.removeEventListener("storage", follow);
    };
  }, [accountId, take]);
  return question;
}

export function OutsideAppWiring() {
  const question = useQuickCards();
  return <><TimerQuestions />{question}</>;
}

/** The first learning timer asks for notifications, the second one for „Nicht stören“; then never again. */
function TimerQuestions() {
  const { pomodoroTimer: timer } = useAppServices().pomodoro;
  const { outside } = platform;
  const showToast = useToast();
  const [asking, setAsking] = React.useState(false);
  const timerId = timer?.id;

  React.useEffect(() => {
    const question = outside && timerId ? takeTimerQuestion(timerId) : null;
    if (!outside || !question) return;
    if (question === "notifications") void outside.allow();
    else if (!isQuietTimerOn()) void outside.offers().then(({ quiet }) => setAsking(quiet));
  }, [outside, timerId]);

  async function switchOn() {
    setAsking(false);
    if (!outside || !await outside.allowQuiet()) {
      showToast("CoRe darf „Nicht stören“ nicht einschalten. Du kannst es später in den Lerneinstellungen einrichten.", { tone: "info" });
      return;
    }
    storeQuietTimer(true);
    if (timer && timer.pausedAt === undefined) await outside.setQuiet(timer.endsAt);
  }

  return (
    <ActionDialog
      open={asking && timer !== null}
      title="„Nicht stören“ einschalten?"
      description="Dein Gerät bleibt dann still, solange der Lerntimer läuft. Android fragt dich einmal um Erlaubnis."
      cancelLabel="Nein"
      confirmLabel="Einschalten"
      onCancel={() => setAsking(false)}
      onConfirm={() => void switchOn()}
    />
  );
}
