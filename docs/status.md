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

Abgeschlossen am 19.12.2026 auf `codex/p5-roadmap`, noch ohne Freigabe für
`main`. Alle Reihen nutzen den erweiterten synthetischen Fallsatz mit je
zwei Durchgängen und den Richter Opus 5.5 `high` (`claude-opus-5-5-high`).
Ausgangsstand ist der Rückhalt vom 16.12., mit demselben Richter neu bewertet.

| Anfragetyp | Entscheidungsteil | Rückhalt vorher | Rückhalt jetzt | Ziel |
| --- | ---: | ---: | ---: | ---: |
| Frage/Antwort | 98,2 % (106/108) | 87,8 % (65/74) | 96,0 % (71/74) | 95 % |
| Lückentext | 90,4 % (85/94) | 92,3 % (72/78) | unverändert | 95 % |
| Auswahl | 94,1 % (111/118) | 82,2 % (74/90) | 90,0 % (81/90) | 95 % |
| KI hilft | 94,6 % (87/92) | 97,6 % (82/84) | 96,4 % (81/84) | 90 % |
| Quellenkarten | 92,8 % über 58 Aufträge | 75,6 % über 34 | 77,1 % über 34 | 90 % |
| Quiz | 56,3 % über 20 Aufträge | 49,3 % über 14 | 37,1 % über 14 | 90 % |
| Zusammenfassung | 95,0 % über 40 Aufträge | 91,7 % über 24 | 79,2 % über 24 | 90 % |

Bei Aufträgen mit mehreren Ergebnissen zählt der mittlere Anteil je Fall.
Frage/Antwort erreicht das Ziel ohne kritische Fehler in 42 Fallenantworten.
Die Zusammenfassung verliert am Rückhalt drei Antworten an Vertragsfehler des
Anbieters; ohne sie liegt sie bei 90,5 % (19 von 21). Quellenkarten heben am
Rückhalt die zentralen Kernaussagen (Q7) von 70,0 auf 83,7 %. Das Quiz liefert
seltener die gewünschte Anzahl (57,1 statt 78,6 %) und kostet etwa viermal so
viel. Einzelheiten stehen im [Verlauf](history.md#betriebsnachweise), der
verkürzte Abschluss in der [TODO](todo.md#p5-nachschlag-ki-hillclimb).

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
