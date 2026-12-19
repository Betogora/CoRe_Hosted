# CoRe-Status

Stand: 2026-12-16

Was heute vorhanden ist und was noch fehlt. Das Verhalten jeder Funktion steht
in [`specs.md`](specs.md), offene Arbeit in [`todo.md`](todo.md), datierte
Nachweise in [`history.md`](history.md).

## Gesamtbild

CoRe ist ein auf den freigegebenen Kartenlern-Kern reduzierter Web-MVP auf Vercel
und Supabase. Alle Bereiche der Hauptnavigation (`Heute`, `Lernen`, `Erstellen`,
`Prüfung`, `Karten`) sowie Statistik, Einstellungen, Hilfe, Feedback und Simulator sind
gebaut und entsprechen den Specs, soweit unten keine Lücke genannt ist. Die
manuelle Produkt-, Accessibility- und Hosted-Betriebsabnahme ist noch nicht
vollständig.

## Plattform und Datenstand

- Production: `https://core-hosted.vercel.app`; Datenbank ist das Pre-Release-Projekt `CoRe-Database` (`hirbiuiydczmnjqtoyqx`), zuletzt am 2026-10-08 vollständig zurückgesetzt.
- Schema: einzige Baseline `20261030103636_kartenmodell_baseline.sql` plus spätere Migrationen; keine Upgrade- oder Backfillkette (ADR-034).
- Browser-Replica: IndexedDB `core.workspace.entities.v5.<userId>`, ohne Lesepfade für frühere lokale Datenbanken.
- Server: nur die authentifizierten KI-Routen `/api/ai/card-variant`, `/api/ai/card-help`, `/api/ai/summary` und `/api/ai/source-cards` über OpenRouter (ADR-011).
- KI-Eval: Sieben Anfragetypen einschließlich Quiz mit getrennten Trainings-, Entscheidungs- und Rückhaltfällen, verblindeten Richterblöcken und versionierten Ergebnissen (ADR-049). Messstand und Grenzen im [KI-Eval](ai-eval.md), offene Arbeit im [P5-Nachschlag](todo.md#p5-nachschlag-ki-hillclimb).
- Kartenmodell `Note`/`Card` in App, Import, Persistenz und Sync (ADR-032); Scheduler FSRS-7 mit Reife aus der Haltbarkeit (ADR-044).

## Reifestatus

- **Core:** Account, Heute, Erstellen (manuell, APKG-Import, Karten aus einer Quelle per KI), Lernen, Kartenverwaltung und Karteneditor, Prüfungsplaner, Zusammenfassungen, Mindmaps und Quiz, Statistik, Einstellungen, accountgebundene Persistenz mit Sync. Bildverdeckung gehört zum Kern.
- **Disabled:** Anki-Pakete über 2 GiB (ohne Serverfallback abgewiesen), Magic Link (eigener Schalter), DOCX/OCR bei der manuellen Erstellung und bei Zusammenfassungen, vollständige Account-Auskunft und -Löschung.
- **Entfernt:** Labs-Oberflächen und -Routen, serverseitiger APKG-Import und ihre Persistenz.

Die verbindliche Reifeentscheidung steht in [ADR-001](decisions.md#adr-001--produktumfang-nur-mit-auftrag).

## P5-Nachschlag im Arbeitsbranch

Zwischenstand vom 16.12.2026 auf `codex/p5-roadmap`, noch ohne Freigabe.
Die 14 verbuchten Luna-Messungen nutzen den erweiterten synthetischen
Fallsatz mit je zwei Durchgängen und den Richter `gpt-6.3-astra-high`.
Die älteren Reihen haben andere Fälle und Richter. Aus einem niedrigeren
Wert allein folgt daher keine Verschlechterung des Produktmodells.

| Anfragetyp | Entscheidungsteil | Rückhalt | Ziel |
| --- | ---: | ---: | ---: |
| Frage/Antwort | 88,0 % (95/108) | 86,5 % (64/74) | 95 % |
| Lückentext | 86,2 % (81/94) | 88,5 % (69/78) | 95 % |
| Auswahl | 86,4 % (102/118) | 80,0 % (72/90) | 95 % |
| KI hilft | 92,4 % (85/92) | 96,4 % (81/84) | 90 % |
| Quellenkarten | 72,5 % über 58 Aufträge | 72,6 % über 34 Aufträge | 90 % |
| Quiz | 34,0 % über 20 Aufträge | 20,7 % über 14 Aufträge | 90 % |
| Zusammenfassung | 91,3 % über 40 Aufträge | 85,4 % über 24 Aufträge | 90 % |

Bei Aufträgen mit mehreren Ergebnissen zählt der mittlere Anteil je Fall.
Quellenkarten erreichen im Entscheidungsteil 52,2 % bei den zentralen
Kernaussagen (Q7) und 96,3 % bei Belegtreue (Q2), im Rückhalt 58,0 % und
98,4 %. Das Quiz liefert bei
13 von 20 Aufträgen die gewünschte Anzahl. KI hilft erreicht den Hauptwert,
verfehlt aber H2 mit 94,6 % bzw. 97,6 % bei geforderten 98 %. H6 liegt
jeweils bei 100 %. Alle drei Variantenarten zeigen kritische Fehler. Im
Rückhalt der Auswahl bleiben 37 bewertete Fallenantworten, weil die Route
9 Antworten verworfen hat.

P5.0 ist abgeschlossen: Runner, Fälle und alle Referenzwerte stehen im
Ledger. P5.1 ist abgeschlossen: Automatische Umformulierungen bereiten
Varianten für die laufende Sitzung vor; ein Integrationstest belegt den Weg
vom reifen Import bis zur Bewertung einer Variante auf zwei Geräten. Ein
großer echter Stapel folgt in P5.6. P5.2 ist abgeschlossen: Frage/Antwort-
und Auswahlvarianten laufen auf DeepSeek V4.1 Flash, alle übrigen Anfragetypen
auf Luna ([Verlauf](history.md)). P5.3 ist umgesetzt: Karten aus einer
Quelle wählen über die ganze Quelle aus, mit eigener Anzahl von 1 bis 100;
der Hauptwert steigt im Entscheidungsteil von 82,9 auf 89,1 %, Q7 und Q6 bei
Normal verfehlen ihre Schwellen. P5.4 ist umgesetzt: Jede Karte fragt eine
Sache ab (`source-cards-v7`, Entscheidungsteil 87,4 → 92,8 %), das PDF-Quiz
wählt aus der ganzen Quelle; das Quiz verfehlt mit 56,3 % sein Ziel. P5.5 ist
umgesetzt: Zusammenfassungen ohne wiederholenden Schluss (88,8 → 95,0 %),
Lückentextvarianten vorläufig 90,4 → 94,7 %, Frage/Antwort 98,2 %; Auswahl
bleibt mit 94,1 % unter dem Ziel. P5.6 ist offen. [Fortsetzung und offene Abnahmen](todo.md#p5-nachschlag-ki-hillclimb).

## Bekannte Lücken

- **Abnahmen:** P0-Produktgate mit Zielviewports, Tastatur- und Screenreader-Abnahme offen; Hosted-Account-Lifecycle, vollständiger Art.-15-Export und Löschung fehlen.
- **Betrieb:** realer Alarmempfang sowie getrennte DB- und Storage-Restore-Proben fehlen ([`operations.md`](operations.md#6-datenbank-rls-und-restore)).
- **Performance:** Alle gedrosselten Startgates bestehen („Neues Gerät bis Dashboard“ p75 2.574 ms bei 3.000 ms Grenze, Lernstart p75 694 ms, Review lokal gespeichert p95 77 ms, Delta-Sync p75 419 ms). Offen sind die vollständige 100k-Browserjourney, Feldwerte von Testgeräten (die App zeichnet sie lokal auf, ADR-050; eingesammelt ist noch nichts) und Hosted-Rohdatenkapazität: 1 Mio. physische `review_events` überschreiten das aktuelle Volume; der tägliche Statistikrollup funktioniert.
- **Import-Korpus:** Ankizin v5, Ankiphil, Dellas, Image Occlusion Enhanced, Anki-Bildverdeckung und ein Auszug mit FSRS-Lernstand werden vollständig übersetzt. AnKing sowie Lernstände mit Lern-, Wiederlern-, ausgesetzten, begrabenen und geflaggten Karten fehlen im Korpus und sind nur synthetisch über die Matrix belegt.
- **Bewusst nicht ausgeführt:** Template-JavaScript, Add-on- und Custom-Filter, native LaTeX-Toolchains und nicht browserfähige Codecs bleiben erhalten, laufen aber nicht.
- **Bewusst anders als Anki:** Lücken, die nur in einem Feld außerhalb der Frage stehen, ergeben keine Karte (Anki erzeugt eine mit leerer Vorderseite). `{{C1::…}}` mit großem C gilt als Lücke, in Anki nicht; gespeicherte Inhalte hängen an dieser Lesart.
- **Begraben:** Stapelzähler zählen zwei noch unbeantwortete Geschwister bis zur ersten Antwort beide (Anki zeigt eines). Ein Gerät mit unvollständigem lokalen Katalog übernimmt Antworten erst mit dem nächsten Bootstrap in die Zähler.
- **Speicher:** Ein vollständiger 10-GB-Medienbestand ist im Browser nicht garantiert; Browser-Eviction bleibt Plattformgrenze. Die native App mit lokaler Vollreplik (ADR-036) ist nicht begonnen.
- **Gerätelokal:** Dashboard-Layout, eigene To-dos sowie Ansicht und Sortierung der Stapelliste liegen pro Konto nur im Browser und synchronisieren nicht.
