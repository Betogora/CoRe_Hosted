import React from "react";
import { ChevronLeft, ChevronRight, ExternalLink } from "lucide-react";
import { CoreSegmentedControl } from "../../ui/coreUi.tsx";
import { Answer, reducedMotion } from "./disclosure.tsx";
import { HelpLink, PAGES, type PageId } from "./HelpNav.tsx";
import { MethodPoster } from "./Methods.tsx";
import { ANSWER, kindName, QuestionKind, QUESTIONS, QuestionText } from "./exampleQuestions.tsx";
import { cardAfter, daySpan, EXAMPLE_ANSWERS, GOOD_CONTACTS, spanText, spanWords, TARGET_PERCENT, THRESHOLDS, VARIANT_THRESHOLD_DAYS, YEAR_DAYS, YEARS_BY_TARGET } from "./exampleSchedule.ts";
import { PlanCurve } from "./PlanCurve.tsx";
import { useWidth } from "./useWidth.ts";

const NBSP = "\u00a0";
const LONGEST = GOOD_CONTACTS.at(-1)!.days;

/** One card, four questions: only the question moves, the answer stays. */
function QuestionCarousel() {
  const track = React.useRef<HTMLDivElement>(null);
  const [shown, setShown] = React.useState(0);
  /** Where the buttons are heading; quick clicks count on from here, not from the slide passing by. A swipe heads for the slide it shows. */
  const heading = React.useRef(0);
  const swiped = React.useRef(false);
  const swipe = () => { swiped.current = true; };
  function go(index: number) {
    const target = Math.min(QUESTIONS.length - 1, Math.max(0, index));
    heading.current = target;
    swiped.current = false;
    /** At either end the arrow just used goes off and would drop the focus. */
    if (target === 0 || target === QUESTIONS.length - 1) track.current?.focus({ preventScroll: true });
    track.current?.scrollTo({ left: target * track.current.clientWidth, behavior: reducedMotion() ? "instant" : "smooth" });
  }
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    go(heading.current + step);
  }
  return (
    <div role="group" aria-roledescription="Karussell" aria-label="Eine Karte, vier Fragen" onKeyDown={onKeyDown}>
      <div className="core-help-card core-help-carousel">
        <div ref={track} className="core-help-track" tabIndex={0} aria-label="Fragen" role="region" onTouchMove={swipe} onWheel={swipe} onScroll={(event) => {
          const slide = Math.round(event.currentTarget.scrollLeft / event.currentTarget.clientWidth);
          if (swiped.current) heading.current = slide;
          setShown(slide);
        }}>
          {QUESTIONS.map((question, index) => <div key={question.mark} aria-hidden={index !== shown}><QuestionKind index={index} /><QuestionText index={index} /></div>)}
        </div>
        <p className="core-help-fixed-answer"><span>Antwort</span> <b>{ANSWER}</b></p>
      </div>
      <div className="core-help-carousel-nav">
        <button type="button" className="core-action-secondary" aria-label="Vorherige Frage" disabled={shown === 0} onClick={() => go(heading.current - 1)}><ChevronLeft size={20} aria-hidden="true" /></button>
        <p aria-live="polite">{shown + 1} von {QUESTIONS.length}</p>
        <button type="button" className="core-action-secondary" aria-label="Nächste Frage" disabled={shown === QUESTIONS.length - 1} onClick={() => go(heading.current + 1)}><ChevronRight size={20} aria-hidden="true" /></button>
      </div>
    </div>
  );
}

/** The first year of a card, from the first day on. */
function YearLine({ days }: { days: readonly number[] }) {
  const { ref, width } = useWidth(480);
  const x = (day: number) => 1 + (day / YEAR_DAYS) * (width - 2);
  return (
    <div ref={ref} className="core-help-year" aria-hidden="true">
      <svg viewBox={`0 0 ${width} 24`} width={width} height={24}>
        <path d={`M${x(0)} 0V24M${x(0)} 12H${x(YEAR_DAYS)}`} />
        {days.map((day) => <circle key={day} cx={x(day)} cy={12} r={4.5} />)}
      </svg>
    </div>
  );
}

function Outcome({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="core-help-outcome"><p>{label}</p><p className="core-help-outcome-value">{value}</p>{note ? <p>{note}</p> : null}</div>;
}

/** Something to try: the choice, what comes of it, and the picture. On wide screens the outcome stands below the question. */
function Trial({ title, text, control, outcome, children }: { title: string; text: React.ReactNode; control: React.ReactNode; outcome: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="core-help-answer core-help-trial">
      <div className="core-help-answer-body"><h4 className="core-help-subtitle">{title}</h4>{text}</div>
      {control}
      <div aria-live="polite">{outcome}</div>
      {children}
    </div>
  );
}

const TARGET_OPTIONS = YEARS_BY_TARGET.map(({ percent }) => ({ value: String(percent), label: `${percent}${NBSP}%` }));

/** What a higher or lower target costs, tried on a new card. */
function TargetExample() {
  const [chosen, setChosen] = React.useState(String(TARGET_PERCENT));
  const { days } = YEARS_BY_TARGET.find(({ percent }) => String(percent) === chosen)!;
  return (
    <Trial
      title="Was ändert die gewünschte Erinnerungsrate?"
      text={<><p>Im Stapel stellst du unter „Gewünschte Erinnerungsrate“ ein, wie sicher du die Antwort noch wissen willst. Voreingestellt sind {TARGET_PERCENT}{NBSP}%. Je höher der Wert, desto häufiger übst du in der Regel.</p><p>Probier andere Werte aus. Im Beispiel bewertest du eine neue Karte jedes Mal mit „Gut“.</p></>}
      control={<CoreSegmentedControl ariaLabel="Gewünschte Erinnerungsrate im Beispiel" options={TARGET_OPTIONS} value={chosen} onValueChange={setChosen} className="core-help-segments" />}
      outcome={<Outcome label="Im ersten Jahr wiederholst du" value={`${days.length}-mal`} note={`an Tag${NBSP}${new Intl.ListFormat("de-DE").format(days.map((day) => String(Math.round(day))))}`} />}
    >
      <ul className="core-help-targets">
        <li aria-hidden="true"><span className="core-help-targets-head">Wiederholungen</span></li>
        {YEARS_BY_TARGET.map(({ percent, days: year }) => (
          <li key={percent} data-chosen={String(percent) === chosen ? "" : undefined}><span>{percent}{NBSP}%</span><YearLine days={year} /><b><span className="sr-only">Wiederholungen: </span>{year.length}</b></li>
        ))}
        <li aria-hidden="true"><span /><span className="core-help-year-ends"><span>Tag 0</span><span>1 Jahr</span></span></li>
      </ul>
    </Trial>
  );
}

function Durability({ label, days, longest }: { label: string; days: number; longest: number }) {
  return <li><span>{label} {spanWords(daySpan(days))}</span><i style={{ width: `${(days / longest) * 100}%` }} /></li>;
}

/** One card for the whole explanation, whatever was tried on the help itself. */
const PLANNED = cardAfter(EXAMPLE_ANSWERS);
const PLANNED_GOOD = PLANNED.outcomes.good;

function Planning() {
  return (
    <>
      <p className="core-help-section-lead">CoRe berechnet nach jeder Bewertung, wie gut du dich voraussichtlich noch an die Antwort erinnerst.</p>
      <Answer question={
        <div className="core-help-answer-body">
          <h4 className="core-help-subtitle">Wie lange bleibt die Antwort im Gedächtnis?</h4>
          <p>Das sagt die Haltbarkeit. Sie ist die Zeit, in der deine Chance auf eine richtige Antwort voraussichtlich über 90{NBSP}% bleibt.</p>
        </div>
      }>
        <p className="core-help-caption">Haltbarkeit einer Karte, die du an Tag {Math.round(PLANNED.day)} mit „Gut“ bewertest</p>
        <ul className="core-help-pauses">
          <Durability label="Vorher" days={PLANNED.durabilityDays} longest={PLANNED_GOOD.durabilityDays} />
          <Durability label="Danach" days={PLANNED_GOOD.durabilityDays} longest={PLANNED_GOOD.durabilityDays} />
        </ul>
        <p>Mit jeder Bewertung schätzt CoRe die Haltbarkeit neu. Dabei zählt auch, wie schwer dir die Karte bisher gefallen ist.</p>
      </Answer>
      <Answer question={
        <div className="core-help-answer-body">
          <h4 className="core-help-subtitle">Wann kommt die Karte wieder?</h4>
          <p>Bis zur nächsten Bewertung sinkt die Chance, dass dir die Antwort einfällt. CoRe plant die Karte für den Tag, an dem diese Chance voraussichtlich auf {TARGET_PERCENT}{NBSP}% gesunken ist. Das ist deine gewünschte Erinnerungsrate.</p>
          <Outcome label="Im Beispiel kommt sie wieder in" value={spanWords(PLANNED_GOOD.span, true)} />
        </div>
      }>
        <PlanCurve outcome={PLANNED_GOOD} />
        <p>Nach {spanWords(daySpan(PLANNED_GOOD.durabilityDays), true)}, am Ende der Haltbarkeit, läge deine Chance nur noch bei 90{NBSP}%.</p>
      </Answer>
      <TargetExample />
      <Answer question={
        <div className="core-help-answer-body">
          <h4 className="core-help-subtitle">Passt sich die Berechnung an mich an?</h4>
          <p>Deine Bewertungen bestimmen den nächsten Termin für jede Karte. Eine Anpassung an dein eigenes Lernverhalten gibt es noch nicht.</p>
        </div>
      }>
        <p>CoRe nutzt das Rechenmodell FSRS-7 mit den offiziellen Standardwerten und zählt alle deine Antworten, auch mehrere am selben Tag.</p>
        <p>Die offizielle Einführung erklärt, wie FSRS rechnet und welche Rolle deine Erinnerungsrate spielt.</p>
        <a className="core-action-secondary" href="https://github.com/open-spaced-repetition/awesome-fsrs/wiki/ABC-of-FSRS" target="_blank" rel="noreferrer noopener">ABC of FSRS (englisch)<span className="sr-only"> in neuem Tab</span><ExternalLink size={16} aria-hidden="true" /></a>
      </Answer>
    </>
  );
}

const THRESHOLD_OPTIONS = THRESHOLDS.map((days) => ({ value: String(days), label: `${days}${NBSP}Tage` }));
const RIPENING = GOOD_CONTACTS.slice(0, 4);
const RIPEST = Math.max(...RIPENING.map(({ durabilityDays }) => durabilityDays));

/** When a deck starts to ask variants, tried on the example card. */
function ThresholdExample() {
  const [chosen, setChosen] = React.useState(String(VARIANT_THRESHOLD_DAYS));
  const threshold = Number(chosen);
  const column = THRESHOLDS.indexOf(threshold);
  const first = RIPENING.find(({ variants }) => variants[column] > 0)!;
  return (
    <Trial
      title="Was ändert die Haltbarkeit für Varianten?"
      text={<><p>Im Stapel stellst du unter „Haltbarkeit für Varianten“ ein, wie gut eine Karte sitzen muss. Voreingestellt sind {spanWords(daySpan(VARIANT_THRESHOLD_DAYS))}.</p><p>Probier andere Werte aus. Im Beispiel bewertest du eine neue Karte jedes Mal mit „Gut“.</p></>}
      control={<CoreSegmentedControl ariaLabel="Haltbarkeit für Varianten im Beispiel" options={THRESHOLD_OPTIONS} value={chosen} onValueChange={setChosen} className="core-help-segments" />}
      outcome={<Outcome label="Die erste Variante kommt an" value={`Tag${NBSP}${Math.round(first.day)}`} note={`Die Haltbarkeit beträgt dann schon ${spanWords(daySpan(first.durabilityDays))}.`} />}
    >
      <div className="core-help-ripe" style={{ "--line": threshold / RIPEST } as React.CSSProperties}>
        <p className="core-help-ripe-head"><span>Zeitpunkt</span><span>Haltbarkeit</span><span className="core-help-ripe-line" data-right={threshold > RIPEST / 2 ? "" : undefined}>Grenze {spanWords(daySpan(threshold))}</span></p>
        <ul>
          {RIPENING.map(({ day, durabilityDays, variants }) => (
            <li key={day} data-variant={variants[column] ? "" : undefined}>
              <span>{day < 1 ? `Nach ${spanText(GOOD_CONTACTS[0].span)}` : `Tag ${Math.round(day)}`}</span>
              <b><span className="core-help-ripe-word">Haltbarkeit </span>{spanWords(daySpan(durabilityDays))}</b>
              <span className="core-help-ripe-track"><i style={{ width: `${(durabilityDays / RIPEST) * 100}%` }} /></span>
              <span>{kindName(variants[column])}</span>
            </li>
          ))}
        </ul>
      </div>
    </Trial>
  );
}

const NEEDS = [
  "Im Stapel ist der Schalter „CoRe“ an.",
  "Die Karte hat eine aktive Variante. Für die nächsten Karten bereitet CoRe sie selbst vor.",
  "Du hast die Karte fertig gelernt, nach einem Fehler auch wieder aufgefrischt.",
  `Ihre Haltbarkeit beträgt mindestens ${spanWords(daySpan(VARIANT_THRESHOLD_DAYS))}.`,
  `Deine letzte Antwort ist mindestens 3${NBSP}Tage her.`,
];

function Variants() {
  return (
    <>
      <Answer question={
        <div className="core-help-answer-body">
          <p className="core-help-statement">Sobald eine Karte gut sitzt.</p>
          <p>Das erkennt CoRe an der <b>Haltbarkeit</b>. Sie ist die Zeit, in der deine Chance auf eine richtige Antwort voraussichtlich über 90{NBSP}% bleibt.</p>
          <p>Bis dahin bleibt CoRe beim <b>Original</b>.</p>
        </div>
      }>
        <p className="core-help-caption">Das alles muss erfüllt sein</p>
        <ul className="core-help-needs">
          {NEEDS.map((need) => <li key={need}>{need}</li>)}
        </ul>
      </Answer>
      <ThresholdExample />
      <Answer question={
        <div className="core-help-answer-body">
          <h4 className="core-help-subtitle">Was kommt nach einer Variante?</h4>
          <p>Das hängt davon ab, wie du sie bewertest.</p>
        </div>
      }>
        <dl className="core-help-after">
          <div><dt>„Gut“ oder „Leicht“</dt><dd>Die nächste Variante. Hast du schon alle gesehen, kommt die, die du am längsten nicht gesehen hast.</dd></div>
          <div><dt>„Schwer“</dt><dd>Dieselbe Variante noch einmal, solange die Karte gut genug sitzt.</dd></div>
          <div><dt>„Nochmal“</dt><dd>Zuerst wieder das Original. Sobald die Karte wieder sitzt, geht es im ersten Durchlauf eine Variante früher weiter: nach einem Fehler bei Variante{NBSP}3 also mit Variante{NBSP}2.</dd></div>
        </dl>
      </Answer>
    </>
  );
}

function RecallPage() {
  return (
    <>
      <div className="core-help-pair">
        <div className="core-help-prose">
          <p>Manche Karte erkennst du irgendwann schon an einem Wort oder an ihrer Länge. Dann kommt die Antwort von selbst, ohne dass du die Frage richtig liest. Dein Gehirn nimmt eine Abkürzung.</p>
          <p>Sitzt eine Karte gut, stellt CoRe die Frage deshalb in neuen Worten. So eine neue Frage heißt Variante. Die KI schreibt sie aus deiner Karte, die Antwort bleibt gleich. Deine Originalkarte bleibt immer erhalten.</p>
        </div>
        <QuestionCarousel />
      </div>
      <PageSection id="core-help-varianten" title="Wann bekomme ich eine Variante?"><Variants /></PageSection>
    </>
  );
}

function RepetitionPage() {
  return (
    <>
      <div className="core-help-pair">
        <div className="core-help-prose">
          <p>Wenn du dich richtig erinnerst, bleibt die Antwort meist länger im Gedächtnis. Deshalb kann CoRe den nächsten Abstand vergrößern. Fällt sie dir nicht ein, wird er wieder kurz.</p>
          <p>Im Beispiel soll deine Chance, die Antwort zu wissen, am Ende jedes Abstands noch bei {TARGET_PERCENT}{NBSP}% liegen.</p>
        </div>
        <div>
          <h3 className="core-help-subtitle">Abstände bei einer neuen Karte, jedes Mal „Gut“</h3>
          <ol className="core-help-pauses">
            {GOOD_CONTACTS.map(({ day, days, span }) => <li key={day}><span>{spanWords(span)}</span><i style={{ width: `${(days / LONGEST) * 100}%` }} /></li>)}
          </ol>
        </div>
      </div>
      <PageSection id="core-help-planung" title="Wie plant CoRe meine Wiederholungen?"><Planning /></PageSection>
    </>
  );
}

function PageSection({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return <section className="core-help-page-section" aria-labelledby={id}><h3 id={id} className="core-help-title" tabIndex={-1}>{title}</h3>{children}</section>;
}

/** One method on its own page: the poster that led here, the explanation, and at the end the ways on. */
export function MethodPage({ page, onPage, onHome }: { page: PageId; onPage: (page: PageId) => void; onHome: () => void }) {
  const other: PageId = page === "active-recall" ? "spaced-repetition" : "active-recall";
  return (
    <div className="core-help-page">
      <MethodPoster page={page} />
      {page === "active-recall" ? <RecallPage /> : <RepetitionPage />}
      <div className="core-help-ways">
        <HelpLink to={null} onFollow={onHome} className="core-action-secondary"><ChevronLeft size={16} aria-hidden="true" />Zurück zur Hilfe</HelpLink>
        <HelpLink to={other} onFollow={() => onPage(other)} className="core-action-ghost core-help-next-page">{PAGES[other].title}<ChevronRight size={16} aria-hidden="true" /></HelpLink>
      </div>
    </div>
  );
}
