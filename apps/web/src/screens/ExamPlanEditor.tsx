import React from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Save } from "lucide-react";
import type { Deck, ExamPlan, GlobalSchedulerPreferences, StudyTimeCapacity } from "#core/coreTypes.ts";
import { EXAM_PLANNING_LIMITS, EXAM_RETENTION_LEVELS, createExamPlan } from "#core/examPlanSettings.ts";
import { examDayDistance, getExamDeckIds, getExamLastNewDate, getExamTopicOrder, shiftExamDay, toggleExamDeckSelection } from "#core/examPlanning.ts";
import { getLearningDayKey } from "#core/learningDay.ts";
import { createDeckLibraryModel, type DeckLibrarySummary } from "#core/libraryModel.ts";
import { ActionButton } from "../ui/actionUi.tsx";
import { CoreDatePicker } from "../ui/CoreDatePicker.tsx";
import { ColorPicker } from "../ui/ColorPicker.tsx";
import { commitNumberInput, CoreNumberField } from "../ui/CoreNumberField.tsx";
import { ActionDialog, PageHeader } from "../ui/coreUi.tsx";
import { InfoHint } from "../ui/InfoHint.tsx";
import { CoreCheckbox, CoreRadio, CoreSwitch } from "../ui/formControls.tsx";
import { DeckMultiSelect } from "../ui/selectUi.tsx";
import { StatusMessage } from "../ui/feedbackUi.tsx";
import { useSaveShortcut } from "../ui/useSaveShortcut.ts";
import { MetricRow } from "../ui/MetricRow.tsx";
import { Steps } from "../ui/Steps.tsx";
import { ExamCalendar } from "./ExamCalendar.tsx";
import { ExamTopicPreview } from "./ExamTopicPreview.tsx";
import { ExamTopicOrder } from "./ExamTopicOrder.tsx";
import { examColor, examTextColor, formatExamCount, formatExamDate, formatExamMinutes } from "./examPlanningUi.ts";
import { useExamForecast } from "./useExamForecast.ts";
import type { ExamPlanningScreenProps } from "./ExamPlanningScreen.tsx";

const STEPS = ["Prüfung", "Lernstoff", "Lernzeit", "Lernplan"];
const EXAM_GOALS = EXAM_RETENTION_LEVELS.map((retention, index) => ({ retention, label: ["Bestehen", "Gute Note", "Sehr gute Note", "Bestmöglich abschneiden"][index] }));
const WEEKDAYS = ["Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag", "Sonntag"];

const FIELD_GROUP = "core-field-group min-w-0";
const HINT = "core-body text-core-muted";

function Summary({ children }: { children: React.ReactNode }) {
  return <summary className="flex min-h-control cursor-pointer list-none items-center justify-between gap-3 rounded-inset py-2 core-control-label font-semibold text-core-text [&::-webkit-details-marker]:hidden"><ChevronDown size={16} aria-hidden="true" className="order-last shrink-0 text-core-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" />{children}</summary>;
}

interface ExamPlanEditorProps {
  embedded?: boolean; onDirtyChange?: (dirty: boolean) => void;
  decks: Deck[]; deckSummaries?: ReadonlyMap<string, DeckLibrarySummary>; exams: ExamPlan[]; capacity: StudyTimeCapacity;
  initialPlan: ExamPlan | null; preferences: GlobalSchedulerPreferences; timeZone: string; now: string;
  onLoadPlanningData: ExamPlanningScreenProps["onLoadPlanningData"];
  onSetDeckCoreMode: ExamPlanningScreenProps["onSetDeckCoreMode"];
  onSave: (plan: ExamPlan, capacity: StudyTimeCapacity) => Promise<void>; onCancel: () => void; saving: boolean; saveError: string;
}

export function ExamPlanEditor({ embedded = false, onDirtyChange, decks, deckSummaries, exams, capacity: savedCapacity, initialPlan, preferences, timeZone, now, onLoadPlanningData, onSetDeckCoreMode, onSave, onCancel, saving, saveError }: ExamPlanEditorProps) {
  const today = getLearningDayKey(now, { timeZone }) ?? now.slice(0, 10);
  const [originalPlan] = React.useState(() => {
    const original = initialPlan ?? createExamPlan(today);
    const index = initialPlan ? Math.max(0, exams.findIndex((exam) => exam.id === original.id)) : exams.length;
    const token = `--core-exam-color-${(original.colorIndex ?? index) + 1}`;
    const fallback = typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    return { ...original, color: original.color ?? (fallback || "#6f7e9e") };
  });
  const [plan, setPlan] = React.useState<ExamPlan>(originalPlan);
  const [capacity, setCapacity] = React.useState(savedCapacity);
  const [step, setStep] = React.useState(0);
  const [selectionError, setSelectionError] = React.useState("");
  const [discarding, setDiscarding] = React.useState(false);
  const [showErrors, setShowErrors] = React.useState(false);
  const dirty = JSON.stringify(plan) !== JSON.stringify(originalPlan) || JSON.stringify(capacity) !== JSON.stringify(savedCapacity);
  React.useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  React.useEffect(() => {
    if (!dirty) return undefined;
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty]);
  function cancel() { if (dirty) setDiscarding(true); else onCancel(); }
  const heading = React.useRef<HTMLHeadingElement>(null);
  const inspector = React.useRef<HTMLFieldSetElement>(null);
  const variantsSwitch = React.useRef<HTMLDivElement>(null);
  const previewCalendar = React.useRef<HTMLDivElement>(null);
  const previewActions = React.useRef<HTMLDivElement>(null);
  const rows = React.useMemo(() => createDeckLibraryModel(decks, { now, timeZone, dayStartHour: preferences.dayStartHour, learnAheadMinutes: preferences.learnAheadMinutes, deckSummaries }).rows, [deckSummaries, decks, now, preferences.dayStartHour, preferences.learnAheadMinutes, timeZone]);
  const selected = getExamDeckIds(decks, plan);
  const studyStartDate = plan.studyStartDate ?? today;
  const minStudyStart = initialPlan?.studyStartDate && initialPlan.studyStartDate < today ? initialPlan.studyStartDate : today;
  const validBasics = Boolean(plan.name.trim() && plan.examDate > today && plan.examDate <= shiftExamDay(today, 365) && studyStartDate >= minStudyStart && studyStartDate < plan.examDate);
  const valid = validBasics && selected.size > 0;
  const canAdvance = step === 0 ? validBasics : step === 1 ? selected.size > 0 : true;
  const candidate = { ...plan, status: "active" as const, name: plan.name.trim() || "Neue Prüfung" };
  const plannedExams = (embedded || step >= 2) && valid ? exams.some((exam) => exam.id === plan.id) ? exams.map((exam) => exam.id === plan.id ? candidate : exam) : [...exams, candidate] : [];
  const { forecast, current, busy, error } = useExamForecast({ decks, exams: plannedExams, capacity, preferences, timeZone, now, onLoadPlanningData, delayMs: 250 });
  const summary = current ? forecast?.exams.find((exam) => exam.examId === plan.id) ?? null : null;
  const time = plan.studyTime;
  const topicOrder = getExamTopicOrder(decks, plan).filter((id) => (rows.find((row) => row.id === id)?.directInventory.totalCards ?? 0) > 0);
  const coreOffDecks = topicOrder.flatMap((id) => decks.filter((deck) => deck.id === id && deck.deckSettings.coreMode === "off"));
  const selectedCards = rows.filter((row) => selected.has(row.id)).reduce((sum, row) => sum + row.directInventory.totalCards, 0);
  function patch(fields: Partial<ExamPlan>) { setPlan((value) => ({ ...value, ...fields })); }
  function save() {
    if (!valid) { setShowErrors(true); return; }
    void onSave({ ...plan, name: plan.name.trim(), ...embedded ? {} : { status: initialPlan?.status ?? "active" }, updatedAt: new Date().toISOString() }, capacity);
  }
  useSaveShortcut(true, dirty && !saving && (embedded || step === 3) ? save : null);
  function patchCapacity(fields: Partial<StudyTimeCapacity>) { setCapacity((value) => ({ ...value, ...fields })); }
  function go(next: number) {
    if (next > step && !canAdvance) {
      setShowErrors(true);
      requestAnimationFrame(() => inspector.current?.querySelector<HTMLElement>(step === 1 ? '[data-testid="exam-deck-selection"] [role="combobox"]' : plan.name.trim() ? '[role="spinbutton"]' : "input")?.focus());
      return;
    }
    setShowErrors(false); setStep(next); requestAnimationFrame(() => { heading.current?.focus(); heading.current?.scrollIntoView({ block: "start", behavior: "instant" }); }); }
  function toggleDeck(deckId: string, on: boolean) {
    const next = toggleExamDeckSelection(decks, plan, deckId, on), scope = getExamDeckIds(decks, next);
    if (next.deckIds.length > EXAM_PLANNING_LIMITS.decksPerExam || (next.excludedDeckIds?.length ?? 0) > EXAM_PLANNING_LIMITS.decksPerExam) { setSelectionError("Bitte wähle höchstens 200 Stapel aus."); return; }
    setSelectionError(""); patch({ ...next, topicOrder: topicOrder.filter((id) => scope.has(id)), completedSummaryDeckIds: plan.completedSummaryDeckIds?.filter((id) => scope.has(id)), ...(plan.topicDates ? { topicDates: plan.topicDates.filter((topic) => scope.has(topic.deckId)) } : {}) });
  }
  return <div className="grid w-full min-w-0 gap-6" data-testid="exam-plan-editor" data-embedded={embedded || undefined}>
    {!embedded ? <>
    <PageHeader title={initialPlan ? "Prüfung bearbeiten" : "Prüfung planen"} back={{ label: "Prüfungen", onSelect: () => { if (!saving) cancel(); } }} />
    <Steps ariaLabel="Schritte der Prüfungsplanung" current={step} onSelect={go} items={STEPS.map((label, index) => ({ label, disabled: saving || index > step + 1 }))} />
    </> : null}
    <div className={!embedded && step !== 3 ? "exam-setup-sheet grid min-w-0" : "min-w-0"}>
    {!embedded && step !== 3 ? renderContext() : null}
    <div className="grid min-w-0 gap-6">
    <fieldset ref={inspector} disabled={saving} className={embedded ? "grid min-w-0 gap-5" : "core-surface-raised grid min-w-0 gap-6 rounded-panel p-5 sm:p-6"} data-testid="exam-plan-inspector">
      {!embedded ? <h2 ref={heading} tabIndex={-1} className="sr-only scroll-mt-24">{STEPS[step]}</h2> : null}
      {embedded || step === 0 ? <div className="grid min-w-0 gap-5">
        <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <div className={FIELD_GROUP}><label htmlFor={`${plan.id}-name`} className="core-field-label">Name</label><div className="flex min-w-0 items-center gap-3"><ColorPicker value={plan.color ?? "#6f7e9e"} ariaLabel="Prüfungsfarbe auswählen" onValueCommit={(color) => patch({ color, colorIndex: undefined })} /><input id={`${plan.id}-name`} autoComplete="off" aria-invalid={showErrors && !plan.name.trim()} aria-describedby={showErrors && !plan.name.trim() ? `${plan.id}-name-error` : undefined} placeholder="Zum Beispiel Anatomie" className="core-field" maxLength={120} value={plan.name} onChange={(event) => patch({ name: event.target.value })} /></div>
          {showErrors && !plan.name.trim() ? <p id={`${plan.id}-name-error`} role="alert" className="core-field-error">Bitte gib der Prüfung einen Namen.</p> : null}</div>
        <div className="grid min-w-0 gap-5 sm:grid-cols-2">
          <div className={FIELD_GROUP}><span className="core-field-label">Prüfungsdatum</span><CoreDatePicker value={plan.examDate} min={shiftExamDay(studyStartDate > today ? studyStartDate : today, 1)} max={shiftExamDay(today, 365)} today={today} ariaLabel="Prüfungsdatum auswählen" onValueChange={(examDate) => { patch({ examDate, ...(plan.topicDates ? { topicDates: plan.topicDates.filter((topic) => topic.date < examDate) } : {}) }); if (capacity.timeBlocks) patchCapacity({ timeBlocks: capacity.timeBlocks.filter((block) => block.examId !== plan.id || block.date < examDate) }); }} className="w-full" /></div>
          <div className={FIELD_GROUP}><span className="core-field-label">Lernstart</span><CoreDatePicker value={studyStartDate} min={minStudyStart} max={shiftExamDay(plan.examDate, -1)} today={today} ariaLabel="Lernstart auswählen" onValueChange={(studyStartDate) => { patch({ studyStartDate }); if (capacity.timeBlocks) patchCapacity({ timeBlocks: capacity.timeBlocks.filter((block) => block.examId !== plan.id || block.date >= studyStartDate) }); }} className="w-full" /></div>
        </div>
        </div>
        {showErrors && (plan.examDate <= today || plan.examDate > shiftExamDay(today, 365)) ? <p role="alert" className="core-field-error">Wähle einen zukünftigen Termin innerhalb der nächsten 365 Tage.</p> : null}
        <fieldset className="grid min-w-0 gap-3" aria-describedby={`${plan.id}-goal-hint`}>
          <legend className="mb-3 core-field-label">Ziel</legend>
          <div className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-4">{EXAM_GOALS.map(({ retention, label }) => <label key={retention} className={`flex min-h-12 min-w-0 cursor-pointer items-center justify-between gap-3 rounded-control border px-4 py-2 core-body text-core-text ${plan.desiredRetention === retention ? "border-core-action bg-core-info-soft" : "border-core-border bg-core-surface"}`}>
            <span className="min-w-0 break-words">{label}</span><CoreRadio name={`${plan.id}-goal`} value={retention} checked={plan.desiredRetention === retention} onCheckedChange={() => patch({ desiredRetention: retention })} />
          </label>)}</div>
          <p id={`${plan.id}-goal-hint`} className={HINT}>Ein höheres Ziel plant häufigere Wiederholungen ein.</p>
        </fieldset>
      </div> : null}
      {embedded || step === 1 ? <details className="group min-w-0" open={embedded ? (showErrors && !selected.size) || undefined : true}>
        {embedded ? <Summary>Lernstoff: {formatExamCount(selected.size, "Stapel", "Stapel")}</Summary> : <summary className="hidden" />}<div className="grid min-w-0 gap-4">
        <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
        <div className={FIELD_GROUP} data-testid="exam-deck-selection"><span className="core-field-label">Stapel</span><DeckMultiSelect decks={decks} selected={selected} onToggle={toggleDeck} triggerLabel={selected.size ? `${formatExamCount(selected.size, "Stapel", "Stapel")}, ${formatExamCount(selectedCards, "Karte", "Karten")}` : "Stapel wählen"} />
          {showErrors && !selected.size ? <p role="alert" className="core-field-error">Wähle mindestens einen Stapel.</p> : null}
          {selectionError ? <StatusMessage tone="error">{selectionError}</StatusMessage> : null}</div>
        <div className="grid min-w-0 gap-2"><label htmlFor={`${plan.id}-buffer`} className="core-field-label">Puffer vor der Prüfung (Tage)</label><div className="flex min-w-0 items-center gap-3"><CoreNumberField id={`${plan.id}-buffer`} className="w-20 shrink-0 sm:w-24" value={plan.bufferDays} min={1} max={365} onChange={(bufferDays) => patch({ bufferDays })} /><p className={`min-w-0 ${HINT}`}>Letzte neue Karten am <span className="whitespace-nowrap">{formatExamDate(getExamLastNewDate(plan))}</span></p></div></div>
        </div>
        <ExamTopicOrder topics={topicOrder.map((id) => ({ id, name: decks.find((deck) => deck.id === id)!.name }))} disabled={saving} onChange={(topicOrder) => patch({ topicOrder })} />
      </div></details> : null}
      {embedded ? <details className="group min-w-0"><Summary>Lernzeit und weitere Einstellungen</Summary><div className="mt-4 grid gap-6">{renderPlanningOptions()}</div></details> : null}
      {!embedded && step === 2 ? <div className="grid gap-6">{renderPlanningOptions()}</div> : null}
      {valid && (embedded || step === 3) ? renderPreview() : null}
      {saveError ? <StatusMessage tone="error" announce="assertive">{saveError}</StatusMessage> : null}
      {embedded ? <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end"><ActionButton variant="secondary" disabled={saving} onClick={cancel}>Abbrechen</ActionButton><ActionButton variant="primary" icon={Save} loading={saving} onClick={save}>Speichern</ActionButton></div> : step < 3 ? renderStepActions() : null}
    </fieldset>
    {!embedded && step === 3 ? <>
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_17rem]" data-testid="exam-preview-layout">
        <div ref={previewCalendar} className="min-w-0">{renderCalendar()}</div>
        <ExamTopicPreview calendarRef={previewCalendar} actionsRef={previewActions} examDate={plan.examDate} color={plan.color} topics={topicOrder.map((id) => {
          const deck = summary?.decks.find((deck) => deck.deckId === id);
          const first = current ? forecast?.days.flatMap((day) => day.blocks.filter((block) => block.deckId === id && block.method === "new").map((block) => ({ key: day.key, own: block.examIds.includes(plan.id), examIds: block.examIds }))).sort((a, b) => Number(b.own) - Number(a.own))[0] : undefined;
          const owner = first && !first.own ? plannedExams.find((exam) => first.examIds.includes(exam.id))?.name : undefined;
          return { id, name: decks.find((deck) => deck.id === id)!.name, detail: first ? `${owner ? `Mit ${owner} ab` : "Ab"} ${formatExamDate(first.key, "short")}` : !current ? "Wird berechnet …" : deck && deck.known >= deck.total ? "Bereits eingeführt" : "Noch nicht eingeplant" };
        })} />
      </div>
      <div ref={previewActions} className="exam-plan-actions sticky z-30 rounded-panel border border-core-border bg-core-surface p-2 sm:p-3" data-testid="exam-plan-actions">{renderStepActions()}</div>
    </> : null}
    </div>
    </div>
    <ActionDialog open={discarding} title="Änderungen verwerfen?" description="Deine Änderungen an dieser Prüfung wurden noch nicht gespeichert." cancelLabel="Weiter bearbeiten" confirmLabel="Verwerfen" onCancel={() => setDiscarding(false)} onConfirm={onCancel} />
  </div>;

  function renderPlanningOptions() { return <>
    <div className="grid min-w-0 gap-2" aria-label="Lernzeit festlegen">
      <div className="min-w-0">
        <button type="button" aria-expanded={!time.weeklyMinutes} aria-controls={`${plan.id}-average-time`} onClick={() => {
          if (!time.weeklyMinutes) return;
          const minutes = time.weeklyMinutes.filter((value, index) => time.weekdays[index] && value > 0);
          patch({ studyTime: { ...time, dailyMinutes: minutes.length ? Math.round(minutes.reduce((sum, value) => sum + value, 0) / minutes.length) : 0, weekdays: time.weekdays.map((selected, index) => selected && time.weeklyMinutes![index] > 0), weeklyMinutes: undefined } });
        }} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left core-control-label font-semibold text-core-text"><span>Lerntage und durchschnittliche Lernzeit</span><ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-core-muted transition-transform motion-reduce:transition-none ${!time.weeklyMinutes ? "rotate-180" : ""}`} /></button>
        {!time.weeklyMinutes ? <div id={`${plan.id}-average-time`} className="grid min-w-0 gap-4 pb-4">
          <div className="grid grid-cols-4 gap-1 sm:grid-cols-7 sm:gap-2" role="group" aria-label="Lerntage">{WEEKDAYS.map((name, index) => <label key={name} className={`flex min-h-control cursor-pointer flex-col items-center justify-center gap-2 rounded-control border px-1 py-3 core-caption font-semibold ${time.weekdays[index] ? "border-core-action bg-core-info-soft text-core-text" : "border-core-border text-core-muted"}`}><CoreCheckbox aria-label={name} checked={time.weekdays[index]} onCheckedChange={(checked) => patch({ studyTime: { ...time, weekdays: time.weekdays.map((value, i) => i === index ? checked : value) } })} /><span aria-hidden="true">{name.slice(0, 2)}</span></label>)}</div>
          <label className={`${FIELD_GROUP} sm:max-w-xs`}><span className="core-field-label">Lernzeit pro Lerntag (Min.)</span><input className="core-field" type="number" inputMode="numeric" min={0} max={1440} step={15} value={time.dailyMinutes} onChange={(event) => patch({ studyTime: { ...time, dailyMinutes: commitNumberInput(event.target.value, 0, 0, 1440) } })} /></label>
        </div> : null}
      </div>
      <div className="min-w-0">
        <button type="button" aria-expanded={Boolean(time.weeklyMinutes)} aria-controls={`${plan.id}-weekday-time`} onClick={() => {
          if (!time.weeklyMinutes) patch({ studyTime: { ...time, weeklyMinutes: time.weekdays.map((selected) => selected ? time.dailyMinutes : 0) } });
        }} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left core-control-label font-semibold text-core-text"><span>Lernzeit je Wochentag festlegen</span><ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-core-muted transition-transform motion-reduce:transition-none ${time.weeklyMinutes ? "rotate-180" : ""}`} /></button>
        {time.weeklyMinutes ? <div id={`${plan.id}-weekday-time`} className="grid min-w-0 grid-cols-2 gap-3 pb-4 sm:grid-cols-3" role="group" aria-label="Lernzeit je Wochentag">{WEEKDAYS.map((name, index) => <label key={name} className={FIELD_GROUP}><span className="core-field-label">{name} (Min.)</span><input className="core-field self-end" type="number" inputMode="numeric" min={0} max={1440} step={15} value={time.weekdays[index] ? time.weeklyMinutes![index] : 0} onChange={(event) => {
          const minutes = commitNumberInput(event.target.value, 0, 0, 1440);
          patch({ studyTime: { ...time, weekdays: time.weekdays.map((selected, i) => i === index ? minutes > 0 : selected), weeklyMinutes: time.weeklyMinutes!.map((value, i) => i === index ? minutes : time.weekdays[i] ? value : 0) } });
        }} /></label>)}</div> : null}
      </div>
      <p className={HINT}>Konkrete Lernzeiten kannst du später im Kalender der Planerübersicht festlegen.</p>
    </div>
    <div className="grid min-w-0 gap-3">
      <CoreSwitch label="Vor neuen Themen Zusammenfassung lesen" checked={plan.readSummaryBeforeTopics ?? false} onCheckedChange={(readSummaryBeforeTopics) => patch({ readSummaryBeforeTopics })} />
      <div ref={variantsSwitch} className="flex min-w-0 items-center gap-1">
        <CoreSwitch label="Varianten einbeziehen" checked={plan.variants} onCheckedChange={(variants) => patch({ variants })} />
        <InfoHint label="Varianten einbeziehen">Gilt, wenn du „Heutige Einheit lernen“ startest, und für die Prognose dieses Plans. Ausgeschaltet kommen dort nur Originale. Deine normalen Lernrunden bleiben unverändert.</InfoHint>
      </div>
      {plan.variants && coreOffDecks.length ? <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-panel bg-core-subtle p-4" data-testid="exam-core-off">
        <div className="grid min-w-0 gap-0.5">
          <p className="core-body font-semibold text-core-text">{topicOrder.length === 1 ? "Dieser Stapel zeigt nur Originale" : `${coreOffDecks.length} von ${topicOrder.length} Stapeln ${coreOffDecks.length === 1 ? "zeigt" : "zeigen"} nur Originale`}</p>
          <p className="break-words core-body text-core-secondary">{`CoRe ist ausgeschaltet: ${coreOffDecks.slice(0, 3).map((deck) => deck.name).join(", ")}${coreOffDecks.length > 3 ? ` und ${coreOffDecks.length - 3} weitere` : ""}`}</p>
        </div>
        <ActionButton variant="secondary" onClick={() => { coreOffDecks.forEach((deck) => onSetDeckCoreMode(deck.id, "on")); variantsSwitch.current?.querySelector("input")?.focus(); }}>CoRe einschalten</ActionButton>
      </div> : null}
    </div>
  </>; }
  function renderContext() {
    const weeklyMinutes = time.weekdays.reduce((sum, on, index) => sum + (on ? time.weeklyMinutes?.[index] ?? time.dailyMinutes : 0), 0);
    const facts = [["Lernstart", formatExamDate(studyStartDate)], ["Lernstoff", selected.size ? `${formatExamCount(selected.size, "Stapel", "Stapel")}, ${formatExamCount(selectedCards, "Karte", "Karten")}` : "Noch auswählen"], ...(step > 0 ? [["Letzte neue Karten", formatExamDate(getExamLastNewDate(plan))]] : []), ...(step >= 2 ? [["Lernzeit pro Woche", formatExamMinutes(weeklyMinutes)]] : [])];
    const index = exams.findIndex((exam) => exam.id === plan.id);
    const colored = Boolean(initialPlan) || step > 0;
    return <aside className="dashboard-poster exam-setup-poster" aria-label="Deine Prüfung" data-testid="exam-setup-context" data-neutral={colored ? undefined : ""} style={colored ? { "--bg": examColor(index < 0 ? exams.length : index, plan), "--fg": examTextColor(plan) } as React.CSSProperties : undefined}>
      <div className="exam-setup-poster-title"><h3 className="exam-poster-eyebrow">{plan.name.trim() || "Neue Prüfung"}</h3><span className="exam-poster-date">{formatExamDate(plan.examDate)}</span></div>
      <p className="exam-setup-poster-days"><span className="exam-setup-poster-number">{examDayDistance(studyStartDate, plan.examDate)}</span><span>Tage vom Lernstart bis zur Prüfung</span></p>
      <dl className="exam-setup-facts">{facts.map(([term, value]) => <div key={term}><dt>{term}</dt><dd>{value}</dd></div>)}</dl>
    </aside>;
  }
  function renderPreview() { return <div className="grid gap-4" data-testid="exam-plan-preview" aria-busy={busy}>
    {error ? <StatusMessage tone="error">{error}</StatusMessage> : null}
    {!summary && !error ? <p role="status" className="core-body text-core-muted">Dein Plan wird berechnet …</p> : null}
    {summary ? <><MetricRow aria-label="Lernplan in Zahlen" items={[{ label: "Karten", value: summary.totalCards }, { label: "Noch neu", value: summary.remainingNewCount }, { label: "Lerntage", value: summary.studyDays }, { label: "Eingeplante Lernzeit", value: formatExamMinutes(summary.availableMinutes) }]} />
      {summary.issues.map((issue) => <StatusMessage key={issue} tone="info">{issue}</StatusMessage>)}</> : null}
  </div>; }
  function renderCalendar() { return <ExamCalendar exams={plannedExams} capacity={capacity} forecast={current ? forecast : null} decks={decks} today={today} initialExamId={plan.id} busy={busy} onChange={(nextExams, nextCapacity) => { const changed = nextExams.find((exam) => exam.id === plan.id); if (changed) patch(changed); setCapacity(nextCapacity); }} />; }
  function renderStepActions() { return <div className="core-step-actions">{step > 0 ? <ActionButton variant="secondary" icon={ChevronLeft} aria-label="Vorheriger Schritt" disabled={saving} onClick={() => go(step - 1)}>{step === 3 ? <><span className="sm:hidden">Zurück</span><span className="hidden sm:inline">Vorheriger Schritt</span></> : "Vorheriger Schritt"}</ActionButton> : <span aria-hidden="true" />}{step < 3 ? <ActionButton variant="primary" icon={ChevronRight} disabled={saving} onClick={() => go(step + 1)}>{["Weiter zum Lernstoff", "Weiter zur Lernzeit", "Lernplan ansehen"][step]}</ActionButton> : <ActionButton variant="primary" icon={Save} loading={saving} disabled={!valid} onClick={save}>{initialPlan ? "Speichern" : "Plan aktivieren"}</ActionButton>}</div>; }
}
