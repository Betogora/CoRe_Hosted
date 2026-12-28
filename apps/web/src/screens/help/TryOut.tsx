import React from "react";
import { ArrowRight, Undo2 } from "lucide-react";
import type { ReviewRating } from "#core/coreTypes.ts";
import { ANSWER, QuestionKind, QuestionText } from "./exampleQuestions.tsx";
import { RecallCurve } from "./RecallCurve.tsx";
import { daySpan, EXAMPLE_ANSWERS, besideTarget, spanWords, TARGET_PERCENT, type CardMoment } from "./exampleSchedule.ts";
import { ratingLabel, StudyBar } from "./ExampleStudyBar.tsx";
import { MAX_ANSWERS, type Example } from "./useExampleCard.ts";

function Step({ step, title, text, children }: { step: number; title: string; text: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="core-help-step" aria-labelledby={`core-help-step-${step}`}>
      <div className="core-help-step-text">
        <span className="core-help-step-number" aria-hidden="true">{step}</span>
        <h4 id={`core-help-step-${step}`} className="core-help-subtitle"><span className="sr-only">{step}. </span>{title}</h4>
        {text}
      </div>
      {children}
    </section>
  );
}

/** Where the example card stands before the rating. */
function situationOf({ answers, moment }: Example) {
  if (!answers.length) return "Diese Karte ist neu.";
  const initial = answers.length === EXAMPLE_ANSWERS.length && answers.every((entry, index) => entry === EXAMPLE_ANSWERS[index]);
  return initial ? `Stell dir vor, du lernst diese Karte seit ${spanWords(daySpan(moment.day), true)}.` : `Deine bisherigen Bewertungen: ${answers.map(ratingLabel).join(", ")}.`;
}

function RecallStep({ example }: { example: Example }) {
  const { answers, moment } = example;
  /** Every new day starts with the answer covered. */
  const [solved, setSolved] = React.useState<CardMoment | null>(null);
  const shown = solved === moment;
  return (
    <Step step={1} title="Aktiv abrufen" text={<p>{situationOf(example)} Überlege dir die Antwort, bevor du sie ansiehst.</p>}>
      <div className="core-help-card core-help-example">
        <div key={answers.length} className="core-help-turned">
          <p className="core-help-card-head"><b>Tag {Math.round(moment.day)}</b>{shown ? <QuestionKind index={moment.variant} explained /> : null}</p>
          <QuestionText index={moment.variant} plain={!shown} />
        </div>
        <div className="core-help-reveal" aria-live="polite">
          <button type="button" className={shown ? "core-action-ghost" : "core-action-primary"} onClick={() => setSolved(shown ? null : moment)}>{shown ? "Antwort verdecken" : "Antwort zeigen"}</button>
          {shown ? <b>{ANSWER}</b> : null}
        </div>
      </div>
    </Step>
  );
}

function RatingMeaning({ moment, rating }: { moment: CardMoment; rating: ReviewRating }) {
  const { dueDays, span } = moment.outcomes[rating];
  const good = moment.outcomes.good.dueDays;
  if (rating === "again") return <>Falsch oder keine Antwort. Du übst die Karte gleich noch einmal.</>;
  if (rating === "hard") return <>Richtig, aber mühsam. {dueDays < 1 ? "Du übst die Karte gleich noch einmal." : "Wusstest du die Antwort nicht, wähle „Nochmal“."}</>;
  if (rating === "good") return <>Nach kurzem Überlegen richtig. Das ist der Normalfall.</>;
  return <>Sofort gewusst. {moment.phase !== "review"
    ? `Die Lernphase endet, die Karte kommt in ${spanWords(span, true)} wieder.`
    : dueDays > good * 1.3 ? "Der Abstand wächst stark." : "Hier wächst der Abstand kaum mehr als bei „Gut“."}</>;
}

function reasonFor(current: CardMoment, next: CardMoment) {
  if (next.phase === "relearning") return "Du übst dann wieder mit dem Original.";
  if (next.phase !== "review") return "Der nächste Lernschritt kommt noch heute.";
  if (!next.variant) return current.variant ? "Du siehst dann die ursprüngliche Frage." : "Du übst dann dieselbe Frage noch einmal.";
  return next.variant === current.variant ? "Du übst dann dieselbe Variante noch einmal." : "CoRe stellt die Frage dann in neuen Worten.";
}

/** One card on its way through the days: every step works on the same card, and the curve answers to the bar right above it. */
export function TryOut({ example }: { example: Example }) {
  const { answers, moment, next, outcome, rating } = example;
  const today = Math.round(moment.day);
  const nextDay = Math.round(next.day);
  return (
    <div className="core-help-steps">
      <RecallStep example={example} />
      <Step step={2} title="Bewerten" text={<p>Wie gut hast du dich erinnert? Je sicherer, desto länger wartet CoRe bis zum nächsten Mal.</p>}>
        <div className="core-help-rating">
          <StudyBar outcomes={moment.outcomes} selected={rating} onRate={example.rate} />
          <p className="core-help-meaning" aria-live="polite"><b>{ratingLabel(rating)}:</b> <RatingMeaning moment={moment} rating={rating} /></p>
        </div>
      </Step>
      <Step step={3} title="Wiederholen" text={
        <div className="core-help-result" aria-live="polite">
          <p>Nach „{ratingLabel(rating)}“ kommt die Karte wieder in</p>
          <p className="core-help-giant">{spanWords(outcome.span, true)}</p>
        </div>
      }>
        <div className="dashboard-poster core-help-chart">
          <h5 className="core-help-subtitle">Deine Chance, die Antwort dann noch zu wissen</h5>
          <RecallCurve moment={moment} outcome={outcome} />
          <p className="core-help-chart-note">{
            outcome.dueDays < 1 ? "Das Diagramm zeigt hier Minuten statt Tage, weil du noch am selben Tag übst."
              : besideTarget(outcome) < 0 ? `Kurze Abstände plant CoRe in ganzen Tagen. Deine Chance liegt dann schon unter ${TARGET_PERCENT}\u00a0%.`
                : besideTarget(outcome) > 0 ? `Länger als ${spanWords(outcome.span)} wartet CoRe hier nicht, auch wenn deine Chance dann noch über ${TARGET_PERCENT}\u00a0% liegt.`
                : `CoRe plant die Karte für den Tag, an dem die Chance auf ${TARGET_PERCENT}\u00a0% sinkt. Zieh am Regler für andere Tage.`
          }</p>
        </div>
        <div className="core-help-next">
          <p aria-live="polite">{reasonFor(moment, next)}</p>
          <div className="core-help-tools">
          {answers.length < MAX_ANSWERS
            ? <button type="button" className="core-action-primary" onClick={example.advance}>{nextDay === today ? "Weiter am selben Tag" : `Weiter zu Tag ${nextDay}`}<ArrowRight size={16} aria-hidden="true" /></button>
            : <p className="core-help-end">Ende des Beispiels</p>}
          <button type="button" className="core-action-ghost" disabled={!answers.length} onClick={example.stepBack}><Undo2 size={16} aria-hidden="true" />Schritt zurück</button>
          </div>
        </div>
      </Step>
    </div>
  );
}
