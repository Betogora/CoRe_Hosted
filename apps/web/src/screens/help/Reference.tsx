import React from "react";
import type { LucideIcon } from "lucide-react";
import { CalendarCheck, ChevronDown, Circle, CircleCheck, Keyboard, Layers, Play, Search } from "lucide-react";
import { MOD_KEY } from "../../ui/ShortcutsDialog.tsx";
import { EXAM_GOALS } from "../examPlanningUi.ts";
import { Answer, headProps, Panel, type EntryId, type Opener } from "./disclosure.tsx";

const NBSP = "\u00a0";

function Explained({ question, children }: { question: string; children: React.ReactNode }) {
  return <div className="core-help-answer-body"><h5 className="core-help-subtitle">{question}</h5>{children}</div>;
}

function ExamSession() {
  return (
    <>
      <Answer question={
        <div className="core-help-answer-body">
          <p className="core-help-statement">Du lernst die geplanten neuen Karten und wiederholst, was in deinen Prüfungsthemen heute fällig ist.</p>
          <p>Starte mit „Heutige Einheit lernen“. Startest du eine einzelne Lernaufgabe, übst du nur ihr Thema.</p>
        </div>
      }>
        <p>Du lernst die Themen der Reihe nach. Die Lernschritte der neuen Karten gehören dazu.</p>
        <p>Tageslimits gelten hier nicht, in deinen Stapeln bleiben sie unverändert.</p>
      </Answer>
      <Answer question={
        <Explained question="Welche gewünschte Erinnerungsrate gilt?"><p>Sie hängt davon ab, was du in der Prüfung erreichen willst. Gehört ein Stapel zu mehreren aktiven Prüfungen, gilt die höchste Rate.</p></Explained>
      }>
        <dl className="core-help-goals">
          {EXAM_GOALS.map(({ retention, label }) => <div key={retention}><dt>{label}</dt><dd>{Math.round(retention * 100)}{NBSP}%</dd></div>)}
        </dl>
      </Answer>
      <Answer question={
        <Explained question="Wann ist eine Lernaufgabe erledigt?"><p>CoRe hakt die Aufgabe ab, wenn alle Karten bewertet und erst nach heute wieder dran sind. Selbst abhaken ändert deinen Lernstand nicht.</p></Explained>
      }>
        <p className="core-help-caption">Lernaufgabe „Planeten“</p>
        <ul className="core-help-status">
          <li><Circle size={24} aria-hidden="true" /><b>Offen</b><span>Eine Karte kommt heute noch einmal.</span></li>
          <li data-done=""><CircleCheck size={24} aria-hidden="true" /><b>Abgehakt</b><span>Du hast alle Karten bewertet. Die nächste kommt frühestens morgen.</span></li>
        </ul>
      </Answer>
      <Answer question="Was passiert mit dem restlichen Plan?">
        <p>Deine Aufgaben für heute bleiben bestehen. Nach deinen Antworten verteilt CoRe nur Karten neu, die du noch nie gesehen hast. Ohne Verbindung kannst du mit den Karten üben, die schon auf diesem Gerät sind. Neu geplant wird erst wieder online.</p>
      </Answer>
    </>
  );
}

const SEARCHES = [
  ["merkur", "Karten mit dem Wort „Merkur“"],
  ["is:due", "Lernbare Karten, die heute fällig oder schon überfällig sind"],
  ["tag:planeten", "Karten mit dem Tag „planeten“ oder einem seiner Untertags"],
  ["rückseite:merkur", "Karten mit „Merkur“ im Feld „Rückseite“"],
] as const;

const KEYS: ReadonlyArray<{ keys: readonly string[]; join?: string; text: string }> = [
  { keys: ["/"], text: "Suchen" },
  { keys: ["↑", "↓"], text: "Zeile wechseln" },
  { keys: ["X"], text: "Karte auswählen oder abwählen" },
  { keys: ["1", "7"], join: "bis", text: "Flagge setzen" },
  { keys: [MOD_KEY, "Z"], join: "+", text: "Letzte Änderung zurücknehmen" },
  { keys: ["?"], text: "Tastenkürzel anzeigen" },
];

function FindCards() {
  return (
    <>
      <Answer question={
        <div className="core-help-answer-body">
          <p className="core-help-statement">Unter „Karten“ findest du alle Karten aus deinen Stapeln.</p>
          <p>Du kannst ein Wort eingeben oder Suchbegriffe aus Anki verwenden. In der „Erweiterten Suche“ wählst du Filter aus und kannst deine Suche speichern.</p>
        </div>
      }>
        <table className="core-help-table">
          <thead><tr><th scope="col">Eingabe</th><th scope="col">Treffer</th></tr></thead>
          <tbody>{SEARCHES.map(([term, found]) => <tr key={term}><th scope="row"><code>{term}</code></th><td>{found}</td></tr>)}</tbody>
        </table>
      </Answer>
      <Answer question={
        <Explained question="Wie finde ich doppelte Inhalte?"><p>Der Filter „Duplikate“ (<code>is:duplicate</code>) zeigt Inhalte mit gleicher Vorderseite zusammen.</p></Explained>
      }>
        <p>„Überzählige auswählen“ lässt in jeder Gruppe den Inhalt mit den meisten Wiederholungen ungewählt. Bei Gleichstand bleibt der ältere ungewählt. Prüfe die Auswahl. Gelöscht wird erst, wenn du das Löschen bestätigst.</p>
      </Answer>
    </>
  );
}

function ChangeCards() {
  return (
    <Answer question={<p className="core-help-statement">Wähle die Karten unter „Karten“ aus und öffne „Aktionen“.</p>}>
      <p>Dort kannst du den Stapel ändern, Tags hinzufügen oder entfernen, eine Flagge setzen und Karten markieren. Du kannst sie auch aussetzen, ihre Fälligkeit ändern oder sie löschen. Prüfe die Auswahl, bevor du bestätigst. Mit „Rückgängig“ nimmst du die letzte Änderung zurück.</p>
      <p>Mit „Suchen und Ersetzen“ änderst du Text in den ausgewählten Karten. In der „Erweiterten Suche“ kannst du unter „Tags verwalten“ Tags für alle Karten umbenennen, zusammenführen oder löschen.</p>
    </Answer>
  );
}

function PractiseCards() {
  return (
    <Answer question={<p className="core-help-statement">Suche die Karten unter „Karten“ und wähle „Treffer lernen“.</p>}>
      <p>Danach entscheidest du, ob deine Antworten zählen. <b>Bei „Nur üben“ bleibt dein Lernstand unverändert.</b> Bei „Vorziehen“ zählen deine Antworten für den Lernstand. Das Tageslimit gilt hier nicht.</p>
      <p>Willst du einen ganzen Stapel samt Unterstapeln üben, wähle im Stapelmenü „Alle Karten frei üben“. Auch dabei bleibt dein Lernstand unverändert.</p>
    </Answer>
  );
}

function Shortcuts() {
  return (
    <Answer question={<p className="core-help-statement">Diese Tasten gelten in der Liste unter „Karten“.</p>}>
      <dl className="core-help-keys">
        {KEYS.map(({ keys, join, text }) => <div key={text}><dt>{keys.map((key, index) => <React.Fragment key={key}>{join && index ? ` ${join} ` : null}<kbd>{key}</kbd></React.Fragment>)}</dt><dd>{text}</dd></div>)}
      </dl>
    </Answer>
  );
}

const ENTRIES: ReadonlyArray<{ id: EntryId; icon: LucideIcon; question: string; Content: React.ComponentType; keyboardOnly?: boolean }> = [
  { id: "pruefungssitzung", icon: CalendarCheck, question: "Wie läuft eine Prüfungssitzung ab?", Content: ExamSession },
  { id: "kartenverwaltung", icon: Search, question: "Wie finde ich eine Karte?", Content: FindCards },
  { id: "aendern", icon: Layers, question: "Wie ändere ich mehrere Karten auf einmal?", Content: ChangeCards },
  { id: "ueben", icon: Play, question: "Wie übe ich bestimmte Karten?", Content: PractiseCards },
  { id: "tasten", icon: Keyboard, question: "Welche Tasten kann ich verwenden?", Content: Shortcuts, keyboardOnly: true },
];

export function Reference({ opener }: { opener: Opener }) {
  return (
    <div className="core-help-reference">
      {ENTRIES.map(({ id, icon: Icon, question, Content, keyboardOnly }) => (
        <div key={id} className="core-help-entry" data-keyboard-only={keyboardOnly ? "" : undefined}>
          <h4><button {...headProps(id, opener)} className="core-help-entry-head"><Icon size={22} aria-hidden="true" /><span>{question}</span><ChevronDown size={20} aria-hidden="true" /></button></h4>
          <Panel id={id} opener={opener}><Content /></Panel>
        </div>
      ))}
    </div>
  );
}
