# KI-Eval

Stand der per Hillclimb gemessenen KI-Prompts. Grundsätze stehen in
[ADR-049](decisions.md#adr-049--ki-änderungen-nur-mit-eval-nachweis), offene
Arbeit unter [Laufender KI-Hillclimb](todo.md#laufender-ki-hillclimb). Bestand, Verlauf und
Bilanz entstehen beim Erzeugen aus dem Ledger; die Prompttexte stehen nur im
Code.

**Datenschutz:** Die drei gemischten Dev-Läufe unter `output/ai-eval` für Basic, Cloze und Hilfe enthalten lokale Anki-Daten. Niemals an einen externen Richter geben.

## Bestand

Eine Zeile je Anfragetyp: der Prompt im Code und der beste gemessene Stand am
Entscheidungsteil, dazu die Messung am Rückhalt mit derselben Promptversion.
Weicht der Prompt im Code vom besten Stand ab, ist er nicht gemessen.

## Verlauf

Hauptwert aller Läufe in zeitlicher Folge. Ein nummerierter Lauf auf dem
Entscheidungsteil ist eine Baseline oder eine Runde mit genau einer Änderung;
Messungen am Rückhalt stehen dazwischen und gehören zu keiner Reihe. Eine neue
Baseline unterbricht den Bestand: Dort änderten sich Fälle, Richter, Bogen,
Parser oder Prompt, der Sprung ist also kein Nachweis einer Wirkung.

## Bilanz

Was das Experiment bisher gekostet hat: Läufe, Antworten, Kosten, neu
bewertete Einträge und der Anteil der Einträge aus dem Urteilscache, je Anfragetyp mit
Baseline, bestem Stand und Ziel.

## Ziele und Grenzen

Zielwerte sind Orientierung auf der Seite. Eine Reihe endet beim ersten
zutreffenden Punkt: Entscheidungsteil und Rückhalt liegen zusammen höchstens
3 Punkte unter dem Ziel, und die kritischen Schwellen halten; kein benanntes
Fehlerbild betrifft mehr als 5 % der Trainingsantworten; zwei Runden in Folge
ohne Übernahme; drei gerichtete Läufe am Entscheidungsteil je Welle.

| Anfragetyp | Hauptwert am Rückhalt | Kritisch | Weitere |
| --- | --- | --- | --- |
| Varianten | ≥ 95 % | Fallen zu Richtung, Reihenfolge und Verneinung: 0 Fehler bei mindestens 40 Antworten je Kartenart | – |
| KI hilft | ≥ 90 % | H2: höchstens 2 Fehler je 100 Antworten; H6: 0 Fehler in den Fallen bei mindestens 40 Antworten | Streaming erst, wenn die Latenz im Median über 4 s liegt |
| Karten aus einer Quelle | ≥ 90 % | Q2 ≥ 98 % der bewerteten Karten | Q7 (zentrale Kernaussagen langer Quellen) entscheidet Änderungen der Abdeckung, Q6 ≥ 80 % bei Normal, keine Dubletten, Zielanzahl bei ausreichendem Material, jede erlaubte Form kommt vor, wo das Dokument sie trägt |
| Quiz | ≥ 90 % | Q2 ≥ 98 %, Q5 fehlerfrei | Bei genügend Material genau 5, 10 und 20 Fragen mit je vier Optionen, alle Fragen fachlich prüfen |
| Zusammenfassung | ≥ 90 % | Z6 ≥ 98 % der Abschnitte | Z2 ≥ 90 %, Z8 ≥ 80 %, jeder eingebaute Widerspruch gemeldet |

- **Generator** ist der echte Payload der Route über OpenRouter mit ZDR und
  erzwungenem Tool-Call; ein Modell aus einer Subscription entwertete die
  Messung (fremder Systemprompt, kein Tool-Call, keine Kosten, keine Latenz).
- **Richter** ist je Vergleich ein festes starkes Modell in unabhängigen,
  verblindeten Sitzungen. Keine manuelle Kalibrierung erforderlich.
  Gegen einen systematischen Fehler stehen automatische Kriterien, wo eine
  Regel prüfbar ist, das Richterrauschen und die Grenzfälle je Bericht.
- **Selbst geschriebene Fälle** sind leichter als echte Karten; deshalb
  Korpusfälle und Fallen.
- **Prompts gelten für ein Modell und eine Reasoning-Stufe.** Wechselt eine
  Route eines davon, beginnt ihre Reihe mit einer neuen Baseline.
- **Bewusst nicht enthalten:** zweiter Richter, Richter über die API,
  Batch-Endpunkte, automatische Promptoptimierung und Läufe in CI.

## Ablauf

Ein Lauf besteht aus fünf Befehlen von `npm run ai-eval`; die Schrittfolge für
Agenten steht im Skill [`ai-eval`](../.agents/skills/ai-eval/SKILL.md).

| Schritt | Befehl | Ergebnis |
| --- | --- | --- |
| Fälle | `cases <typ>` | schreibt die Aufteilung neuer Fälle fest: je Kategorie und je Fach 35 % Training (`train`), 40 % Entscheidung (`dev`), 25 % Rückhalt (`holdout`), Fälle derselben `group` im selben Teil; `--corpus <n>` zieht Korpuskarten mit festem Startwert, höchstens drei je Stapel, gruppiert nach Notiz; druckt die Fallzahlen je Teil nach Kategorie, Fach und Schwierigkeit |
| Erzeugen | `generate <typ> --run <name>` | je Fall zwei Antworten (`--repetitions`) auf dem Entscheidungsteil (`--split`) über Payload-Builder und Antwortprüfung der Route, `--concurrency` parallel (Vorgabe 4), bis `--budget` USD (Vorgabe 1); `--candidate <name>` ersetzt den Payload; ein zweiter Aufruf setzt fort |
| Blöcke | `table <typ> --run <name> --judge <modell>` | Richterblöcke ohne Dubletten und ohne Herkunft, gemischt, mit Kontrolleinträgen und Doppeln |
| Richten | je Block ein Subagent [`eval-judge`](../.claude/agents/eval-judge.md) | Urteil und Sicherheit je Eintrag und Kriterium |
| Auswerten | `score <typ> --run <name> --judge <modell>` | Bericht mit richtigen Antworten „x von n“ und Grenzfälle; am Entscheidungsteil die Entscheidung; `--target` nennt das Fehlerbild, `--coverage Q7` entscheidet über die Abdeckung langer Quellen, `--confirm` macht den Lauf zur Sammelprüfung; mit `--record` der Ledger-Eintrag und die Ergebnisdatei |
| Nachmessen | `more <typ> --run <name>` | nach `score`, nur bei einem Richtereintrag je Antwort und nicht bei Sammelprüfungen: je zwei weitere Antworten für Kandidat und Bestand auf den Fällen, die kippen (Wiederholungen uneins oder anders als der Bestand); danach erneut `table`, Richter und `score` |


### Erzeugung und Kandidaten

- Jede Anfrage endet als angenommene Antwort, als Ablehnung des Falls durch das
  Modell (bei Varianten „nicht umformulierbar“), als von der Route verworfene
  Antwort oder als Zeitüberschreitung. Verworfene Antworten und
  Zeitüberschreitungen bestehen nur das Vertragskriterium nicht; eine
  Ablehnung besteht das Ablehnungskriterium (M7), wenn der Fall sie mit
  `refuse: true` erwartet. Nur angenommene Antworten auf Fälle ohne
  `refuse` gehen an automatische Prüfungen und Richter. Der Hauptwert zählt
  alle Antworten.
- Ratenlimit und Anbieterfehler werden mit wachsender Wartezeit bis zu fünfmal
  versucht; was danach scheitert, bleibt offen und wird beim nächsten Aufruf
  wiederholt. Schlüssel-, Limit- und Endpunktfehler halten den Lauf an.
- Eine Definition darf einen Fall mit mehreren Anfragen ausführen, wie die App
  einen Auftrag (Karten aus einer Quelle über alle Abschnitte); eine
  Zeitüberschreitung ist dann ein gescheiterter Abschnitt. Sie darf je Antwort
  mehrere Richtereinträge bilden (eine Kartenstichprobe, Abschnitte einer
  Zusammenfassung, einen Eintrag gegen Kernaussagen). Kriterien sind dann je
  Antwort Anteile bestandener Einträge, der Hauptwert der Anteil der Einträge
  mit allen Hauptkriterien; über den Lauf wird je Fall gemittelt. Bootstrap
  und Vergleich ziehen Gruppen (Fälle derselben `group`, sonst einzelne Fälle),
  bei Quelle und Zusammenfassung also ganze Dokumente beziehungsweise
  Materialsätze mit allen Profilen. Messgrößen wie die Kartenzahl mittelt der Bericht je
  Kategorie.
- Ein Kandidat ist ein Modul `<typ>/candidates/<name>.ts` im Datenordner,
  dessen Standardexport den gebauten Payload ändert (Prompt, Werkzeugschema,
  Ausgabegrenze, Reasoning, Modell); die Antwortprüfung bleibt die der Route.
  Der Fingerabdruck erfasst bei mehrstufigen Aufträgen auch die Version
  der Verarbeitung und repräsentative Folgeanfragen für alle Abschnitte.
  Ändert sich die Steuerung, muss die Verarbeitungsversion steigen.
  Die Gesamtzeit umfasst parallele Aufrufe nur einmal. `provider_ms`
  summiert dagegen die Einzelzeiten.

### Richter und Vergleich

- Ein Block hat höchstens 25 Einträge und etwa 48.000 Zeichen, je Block urteilt
  ein frischer Richter. Ab zwei Blöcken steht ein Zehntel der Einträge
  (mindestens zehn) ein zweites Mal in einem anderen Block, zusätzlich zu
  dessen Einträgen; der Anteil gekippter Urteile ist das Rauschen des Richters.
  `grenzfaelle.md` im Laufordner zeigt je Kriterium bis zu drei Grenzfälle:
  gekippte Urteile, dann die mit der geringsten Sicherheit. Sie enthält Ein-
  und Ausgaben und ist für den Nutzer; der Bericht selbst nennt nur
  Kennzahlen.
- Ein Urteil gilt für Richtermodell, Richterauftrag, Bogen, Eingabe und Ausgabe und landet im
  Urteilscache `<typ>/judge-cache.json`; dieselbe Ausgabe bekommt in späteren
  Läufen dasselbe Urteil ohne Richter. Ein anderer Richterauftrag oder Bogen
  ändert den Fingerabdruck des Richters, und die Reihe beginnt mit einer neuen
  Baseline aus den vorhandenen Antworten.

### Übernahmeentscheidung

- `score` entscheidet eine Runde selbst: übernommen, wenn der gepaarte Abstand
  zum Bestand in mindestens 90 % der Bootstrap-Stichproben positiv ist (mit
  `--simplify` für Kürzungen: in weniger als 90 % negativ) und kein kritisches
  Kriterium, ebenso gepaart, in mindestens 90 % der Stichproben schlechter ist.
  Ein einzelner Fehler in einem kritischen Kriterium kippt die Entscheidung so
  nicht; ob die absolute Schwelle hält, zeigt der Rückhalt. Ein Modellwechsel kann auch über Nichtunterlegenheit bestehen.
  Alle Fälle müssen gepaart vorliegen. In mindestens 90 % der Stichproben
  beträgt der Verlust höchstens zwei Prozentpunkte. Alle kritischen Kriterien
  müssen belegt sein und die obige Prüfung bestehen. Kosten pro Erfolg oder
  Laufzeit p90 sinken um mindestens 25 %, der andere Wert steigt höchstens
  10 %. Ein Mindestwert aus „Ziele und Grenzen“ hält den Wechsel nur
  auf, wenn der Bestand ihn erfüllt; Zielwerte und Q7 sind keine Hürde. Das
  Ledger vermerkt einen so übernommenen Wechsel. Die Laufzeit mehrstufiger
  Aufträge zählt Wartezeit vor Wiederholungen nicht mit. Ohne vollständige Kostendaten gibt es keinen Nachweis des
  Effizienzgewinns. Bei Nachmessungen fließen die Zusatzantworten auf beiden
  Seiten in die Effizienz ein. Bei der Lernhilfe gilt die Nullfehlergrenze für
  H6 unabhängig von H2. `--record` spielt mehrstufige Aufträge lokal mit den
  aufgezeichneten Antworten nach und prüft Folgeanfragen und Auswahl.
- Für `--coverage Q7` legt `generate` die betroffenen Fälle vor der ersten
  Antwort fest. Jeder dieser Fälle braucht beidseitige Q7-Urteile. Die übrigen
  Fälle werden separat verglichen; sind sie in mindestens 90 % der Stichproben
  schlechter, auch in einem kritischen Kriterium, wird nicht übernommen. Kleine Zielzahlen im Training werden bei
  v3 als Nutzerwünsche übergeben und als `ziel_erreicht` gemessen. Jeder reale
  Lauf enthält eine Kontrollfrage mit absichtlich verfälschter Zeitangabe.
- Scheitert ein Kandidat mit `--target` (Kriterien oder Kategorien seines
  Fehlerbilds) nur an der Schwelle für den Hauptwert, ist er vorläufig übernommen, wenn er dort
  mindestens zwei Fälle mehr gewinnt als verliert und am Rest höchstens einen
  Fall mehr verliert als gewinnt. Ein vorläufiger Schritt wird Bestand; solange
  einer offen ist, ist jede Übernahme vorläufig. Nach höchstens drei misst
  eine Sammelprüfung (`--confirm`, Code ohne Kandidat, mindestens drei
  Wiederholungen) gegen den letzten bestätigten Stand; besteht sie, ist der
  Stapel bestätigt, sonst gilt wieder der letzte bestätigte Stand.
- Ein Urteil mit Sicherheit 1 zählt weder als bestanden noch als
  durchgefallen; es steht nur unter den Grenzfällen. Hängt der Hauptwert einer
  Antwort allein an einem solchen Urteil, zählt die Antwort für ihn nicht.
- `--target` muss Kriterien oder Kategorien des Laufs nennen und einen Teil
  der Fälle treffen, nicht alle.
- Ins Ledger kommen Läufe auf dem Entscheidungsteil und Messungen am Rückhalt.
  Eine Baseline, eine Übernahme und eine Messung am Rückhalt trägt `--record`
  nur ein, wenn der Code der Route denselben Payload baut wie der Lauf; ein
  übernommener Kandidat muss also zuerst in die Route. Eine Messung am
  Rückhalt, die schon im Ledger steht, trägt `--record --as <neuer name>`
  erneut ein, etwa nach einem Richterwechsel: mit denselben Antworten, direkt
  hinter dem ursprünglichen Eintrag und mit dessen Promptversion, falls der
  Code inzwischen einen anderen Payload baut. Eine Übernahme, auch
  eine vorläufige, braucht `--reason` mit zwei Sätzen aus den geänderten
  Trainingsantworten. Ein Kontrolleintrag, den
  der Richter bei einem kritischen Kriterium fälschlich bestehen lässt,
  verhindert den Eintrag, und seine Urteile kommen nicht in den Cache.
- `generate --dry` erzeugt nachgebildete Antworten ohne Schlüssel und Kosten;
  ein Trockenlauf kommt nie ins Ledger.

### Kosten und Latenz

Richtwerte für Kosten und Latenz sind eine Größenordnung, keine Grenze. Ein
Kandidat darüber braucht eine bewusste Entscheidung, bevor er in die Route
kommt; ein Modellwechsel bleibt immer eine eigene Entscheidung.

| Anfragetyp | Einheit | Bestand (2026-12-19) | Richtwert Kosten | Richtwert Latenz p90 |
| --- | --- | --- | --- | --- |
| Varianten | eine Variante | 0,10–0,14 mUSD, 2–3 s | ≤ 0,5 mUSD | ≤ 6 s |
| KI hilft | eine Antwort | 0,11 mUSD, 3 s | ≤ 0,5 mUSD | ≤ 8 s |
| Karten aus einer Quelle | ein Dokument | 3,4 mUSD, 37 s | ≤ 10 mUSD | ≤ 3 min |
| Quiz | ein Quiz | 3,4 mUSD, 21 s | – | – |
| Zusammenfassung | eine Zusammenfassung | 1,1 mUSD, 17 s | ≤ 3 mUSD | ≤ 60 s |

Eine Kalibrierung ist nicht vorgesehen, aber möglich: `calibration-table
<typ>`, dann die Richter, dann `calibration-score <typ> --judge <modell>`.
Handurteile mit `control: true` laufen als Kontrolleinträge in jedem Lauf mit.

### Entscheidungsboard

Menschliche Urteile sammelt das Entscheidungsboard, für Anfragetypen mit einem
Richtereintrag je Antwort (Varianten, KI hilft). `board <name> --runs
<typ>/<lauf>,…` zieht aus Läufen auf dem Trainingsteil je Lauf bis zu
`--count` Fälle (Vorgabe 24) reihum über die Kategorien, ohne
Ablehnungsfälle, und schreibt eine Seite, auf der jede Ausgabe „Gut“,
„Mangel“ oder „Taugt nicht“ bekommt, optional mit Mangel-Tags und einem
Kommentar je Fall. `board-score <name> --file <ergebnis.json>` schreibt
`auswertung.md`: Urteile, Tags und, wenn der Trainingslauf bewertet ist, das
Eval-Ergebnis je Ausgabe, dazu den Auftrag, daraus Fehlerbilder,
Produktwünsche und höchstens zwei Kandidaten je Anfragetyp abzuleiten. Produktwünsche gehen zur Entscheidung an den Nutzer. Promptkandidaten benötigen mehr als 5 % der bewerteten Ausgaben und mindestens zwei Fälle. Das Board entscheidet
nichts; seine Kandidaten werden wie jede Runde am Entscheidungsteil gemessen.

## Ablage

| Ort | Inhalt | In Git |
| --- | --- | --- |
| `scripts/aiEval/definitions.ts` | je Anfragetyp: Route, Kriterien, Bewertungsbogen, Hauptwert | ja |
| `scripts/aiEval/ledger.ts` | Register der Anfragetypen mit Ziel und kritischen Kriterien, Ledger-Prüfung | ja |
| `scripts/aiEval/` sonst | `cases.ts`, `generate.ts`, `judge.ts`, `score.ts`, `cli.ts` für die Schritte, `board.ts` für das Entscheidungsboard, `page.ts` für diese Seite | ja |
| `fixtures/ai-eval/<typ>.cases.json` | von Hand geschriebene Prüfkarten mit Kategorie, Fach (`subject`; Korpusfälle `fundus`), Aufteilung und optional `difficulty`, `reference` (gesicherte Fachaussagen, die der Richter als `referenz` sieht), `group`, `trap` (Falle für ein kritisches Kriterium) und `refuse` | ja |
| `fixtures/ai-source/<dokument>.keypoints.json`, `fixtures/ai-eval/summary-material/<satz>.json` | Kernaussagen der Prüfdokumente; Materialsätze der Zusammenfassung mit Kernaussagen und eingebauten Widersprüchen | ja |
| `fixtures/ai-eval/<typ>.labels.json` | Handurteile der Kalibrierung und Kontrolleinträge | ja |
| `fixtures/ai-eval/ledger.json` | ein Eintrag je Lauf und je Kalibrierung, nur Kennzahlen | ja |
| `fixtures/ai-eval/results/<typ>/<lauf>.json` | Ergebnis je Antwort eines eingetragenen Laufs ohne Inhalte; der gepaarte Vergleich liest den Bestand von hier | ja |
| `$CORE_AI_EVAL_DIR/<typ>/`, sonst `output/ai-eval/<typ>/` | Korpusfälle, Kandidaten, Urteilscache und je Lauf ein Ordner mit Antworten samt Transkript, Richterblöcken, Urteilen und Bericht | nein |
| `$CORE_AI_EVAL_DIR/boards/<name>/`, sonst `output/ai-eval/boards/<name>/` | Entscheidungsboard: Seite, gezogene Fälle, Ergebnis und Auswertung | nein |

Ein neuer Anfragetyp ist ein Eintrag in `REQUEST_TYPES` und eine Definition in
`definitions.ts`; seine Promptversion liest das Register aus dem Vertragsmodul
der Route.

## Ledger

`runs` und `calibrations` in `fixtures/ai-eval/ledger.json` wachsen um einen
Eintrag je Lauf und je Kalibrierung. Die Reihenfolge im Ledger ist die
Reihenfolge der Läufe. `npm run check:docs` prüft Form und Reihenfolge.

| Feld eines Laufs | Bedeutung |
| --- | --- |
| `requestType`, `run`, `date`, `split` | Anfragetyp aus dem Register, Name des Laufordners im Datenordner unter `<typ>/`, Tag des Laufs, `dev` oder `holdout` |
| `promptVersion`, `candidate`, `fingerprint` | Promptversion der Kartenart oder Route (bei Baseline, Übernahme und Rückhalt die des Codes), Kandidatendatei oder `null`, Fingerabdruck des Payloads |
| `model`, `reasoning` | angefragtes Modell, Reasoning-Stufe |
| `change` | die eine Änderung dieser Runde in einem Satz |
| `decision` | `baseline` beginnt eine Reihe und setzt den Bestand neu, `accepted` wird bestätigter Bestand, `provisional` vorläufiger, `rejected` nicht, `holdout` ist eine Messung am Rückhalt |
| `cases`, `repetitions` | Fälle und Wiederholungen, die jeder Fall mindestens hat; nachgemessene Fälle haben mehr |
| `main`, `low`, `high` | Hauptwert als Anteil mit 95 %-Intervall, per Bootstrap über Gruppen |
| `criteria` | je Kriterium der Anteil, über die Antworten gemittelt; die kritischen Kriterien des Anfragetyps sind Pflicht |
| `outcomes` | Antworten je Klasse: angenommen, abgelehnt, verworfen, Zeitüberschreitung |
| `traps` | Antworten auf Fallen und davon Fehler bei kritischen Kriterien |
| `costUsd`, `costTotalUsd`, `costPerSuccessUsd`, `tokens`, `latencyP50Ms`, `latencyP90Ms` | Kosten je Antwort, insgesamt und je erfolgreichem Auftrag, mittlere Tokenzahl, Median und 90. Perzentil der Laufzeit. Ältere Läufe enthalten nur Kosten je Antwort, Gesamtkosten und p90. |
| `metrics` | optional: Messgrößen je Antwort, über den Lauf gemittelt |
| `judge` | Richtermodell, Fingerabdruck von Auftrag und Bogen, neu bewertete Einträge und Einträge aus dem Cache (ohne Kontrolleinträge), Rauschen je Kriterium |
| `comparison` | nur bei Runden, gepaart auf den gemeinsamen Fällen mit dem Bestand: `noise` als halbe Breite des 95 %-Intervalls des Abstands, optional `better` als Anteil der Bootstrap-Stichproben mit positivem Abstand, `gained` und `lost` als gewonnene und verlorene Fälle, optional `target` als Fehlerbild |
| `reason` | optional: Begründung einer Übernahme aus den Trainingsantworten |
| `repeats` | optional: der Lauf mit denselben Antworten, den ein mit `--as` eingetragener Rückhalt neu bewertet oder zuordnet; die Bilanz zählt Antworten und Kosten nur dort |
| `confirmation` | optional: `true` bei einer Sammelprüfung; verworfen setzt sie den Bestand auf den letzten bestätigten zurück |

| Feld einer Kalibrierung | Bedeutung |
| --- | --- |
| `requestType`, `date`, `judge` | Anfragetyp, Tag, Richtermodell |
| `entries` | von Hand bewertete Einträge |
| `agreement` | Übereinstimmung von Richter und Handurteil bei den kritischen Kriterien |
| `falsePasses` | Einträge, die der Richter bei einem kritischen Kriterium bestehen ließ, das Handurteil nicht |
