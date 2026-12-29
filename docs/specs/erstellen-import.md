## 4. Karten erstellen und importieren

### Erstellungswege

Karten entstehen manuell, durch Import oder automatisch aus einer Quelle. Manuelle Erstellung und Import speichern zuerst auf dem Gerät und synchronisieren danach. Ein abgelegtes oder an die installierte App geteiltes Anki-Paket öffnet den Import, ein geteiltes PDF die Erstellung aus einer Quelle; für ein geteiltes Bild fragt die Android-App, ob es auf die Vorderseite, auf die Rückseite oder in eine Bildverdeckung soll. Anderes weist CoRe ab.

### Manuell erstellen

Karten entstehen ohne Dokumentquelle; mehrere Karten nacheinander sind der Normalfall.

- Die Erstellung beginnt mit Vorder- und Rückseite; Auswahlfragen, Bildverdeckung, Lücken, Formeln und Bausteine folgen den [Inhaltsformen](kartenmodell.md#inhaltsformen).
- Nach dem Speichern bleibt der Entwurf offen: Der Zielstapel bleibt gewählt, bewusst festgehaltene Felder bleiben gefüllt.
- Bilder stehen direkt in den Feldern. Große JPEG-, PNG- und WebP-Bilder werden vor dem Speichern auf Full HD verkleinert; alle anderen bleiben unverändert.
- Die Vorschau zeigt jede Karte des Entwurfs wie beim Lernen.
- Neben dem Entwurf lässt sich eine Quelle (PDF, Text, Markdown) öffnen, um Text zu übernehmen; sie wird nicht gespeichert.
- Speichern ist ein einzelner Versuch: erst Bilder, dann die Karte auf dem Gerät, dann der Upload; mehrfaches Auslösen erzeugt höchstens eine Karte.
- Scheitert etwas vor der lokalen Kartenspeicherung, bleibt der Entwurf; danach gilt die Karte als gespeichert, Upload und Sync folgen.
- Der Entwurf überdauert im Browser-Tab Bereichswechsel und Neuladen, nie im Konto; Bilder kein Neuladen (mit Hinweis). Aus einem Stapel geöffnet, gilt dieser. Verworfen wird er nur nach Rückfrage.
- **Bewusst nicht:** automatisches Speichern von Entwürfen im Konto.

### Aus anderen Apps

- In der Android-App wird markierter oder geteilter Text über `CoRe-Karte erstellen` zur Karte, ohne die andere App zu verlassen: Ein kleines Fenster fragt nach Antwort oder Frage, nimmt die andere Seite und den Stapel auf und meldet `Gespeichert` mit `Rückgängig`. Es schlägt den zuletzt so genutzten Stapel vor.
- Die Karte liegt sofort auf dem Gerät und erscheint mit dem nächsten Öffnen von CoRe im Stapel; ist er inzwischen gelöscht, im ersten.
- `Im Editor öffnen` führt mit dem Text in die manuelle Erstellung. Eine dort angefangene Karte ersetzt CoRe nur nach Rückfrage.

### Bildverdeckung

Bildverdeckungen entstehen im Masken-Editor oder kommen aus Anki (Ankis Bildverdeckung, Image Occlusion Enhanced).

- Jede Maske ist eine eigene Karte; gruppierte Masken werden gemeinsam abgefragt.
- Bei einzeln übernommenen Masken verwendet CoRe seine eigenen Farben. Die abgefragte Maske trägt ein Fragezeichen, die übrigen sind grau. Bei einem fertigen Maskenbild bleiben die Farben des Bildes erhalten.
- Eine Maske kann dauerhaft verdeckt bleiben: Sie verdeckt auf allen Karten, ohne selbst abgefragt zu werden.
- Je Inhalt gilt: Beim Abfragen sind alle Masken verdeckt oder nur die abgefragte.
- Nach dem Aufdecken lassen sich die übrigen abfragbaren Masken gemeinsam aus- und wieder einblenden. Der Umriss der Lösung bleibt sichtbar, dauerhaft verdeckte Bereiche bleiben geschützt. Die nächste Karte beginnt wieder mit ihrer eigenen Vorgabe.
- Überschrift und Zusatz sind optional; Hinweis-, Zusatz- und Quellenfelder bleiben möglich, Eintippen und Rückrichtung nicht.
- Gespeichert wird erst mit Bild und mindestens einer abgefragten Maske. Ein Bildwechsel verwirft die Masken nach Rückfrage.
- Beim späteren Bearbeiten behalten verbleibende Masken ihre Karte und damit ihren Lernstand; das Bild lässt sich nicht austauschen.

### Anki-Import

Vorhandene Anki-Stapel werden vollständig auf dem Gerät gelesen und übernommen.

```schaubild
Titel: Vom Anki-Paket zur lernbaren Karte
Folge: Auf dem Gerät
Paket wählen | Anki-Paket bis 2 GiB
Analyse | abbrechbar, ändert nichts
Bericht und Vorschau | Umfang, Probleme, Beispielkarten
Übernahme | lokal gespeichert, Medien eingereiht
[erfolg] Lernbar | sofort, auch vor dem Sync
Pfeil: danach im Hintergrund, je für sich
Gruppe: Synchronisierung ins Konto
[info] Inhalte und Karten
[info] Lernstand und Verlauf
[info] Medien
```

- Pakete über 2 GiB weist CoRe ab.
- Die Analyse ist abbrechbar, nicht die Übernahme.
- Der Bericht nennt Umfang und Probleme (nur generisch oder nicht Übernommenes, fehlende Medien) mit den betroffenen Notiztypen, vor und direkt nach der Übernahme gleich. Vorher lassen sich alle Notiztypen nachschlagen, auch welche ihrer Felder nur beim Bearbeiten sichtbar sind. Die Vorschau zeigt Beispielkarten wie im Review, ohne technische Kennungen.
- Jede Anki-Notiz wird ein Inhalt, jede Anki-Karte eine CoRe-Karte; die Stapelhierarchie bleibt vollständig.
- Die Übernahme ist fertig, sobald alles geprüft auf dem Gerät liegt und die Medien eingereiht sind; der Erfolg führt zum importierten Stapel. Scheitern Sync oder Medien-Upload danach, bleiben die Karten lokal lernbar.
- Medien werden erst bei der Übernahme gelesen und gegen ihre Prüfsumme geprüft.
- Fehler beim Lesen des Pakets bleiben sichtbar, ohne stillen Ersatzweg.
- Vor der Übernahme steht fest, ob CoRe für die Stapel an ist und wie viele [Varianten](lernen.md#varianten-im-review) danach entstehen: der [Vorrat](ki.md#kartenvarianten-erzeugen) der nächsten Karten (Vorgabe) oder zusätzlich alle fälligen. Beides ist immer sichtbar. Neue Stapel übernehmen die CoRe-Wahl, vorhandene nur, wenn sie von Hand getroffen wurde.
- Der Abschluss zeigt den Fortschritt. Der Lernstart dort wartet auf die ersten zehn Varianten oder auf alle, wenn weniger fehlen. Er öffnet sofort ohne reife Karten, ohne CoRe und offline, außerdem wenn keine weitere Variante kommt, spätestens nach 30 Sekunden. Der Weg zum Stapel bleibt immer frei.
- Ein laufender Import übersteht Bereichswechsel, keinen Reload; Schließen fragt nach. Eine abgebrochene Übernahme meldet CoRe beim nächsten Start mit Kartenzahl, bis dieselbe Datei sie vervollständigt oder ihre Stapel gelöscht sind.
- **Bewusst nicht:** Serverimport, Upload-Fallback.

### Text- und Tabellenimport

- Text- und CSV-Dateien bis 20 MB und 50.000 Zeilen werden wie in Anki zu Inhalten: Ankis Kopfzeilen gelten, sonst das erste Trennzeichen, das jede Zeile teilt; `#`-Zeilen sind Kommentare.
- Jede gültige Zeile wird ein Inhalt der gewählten Form, ungültige werden mit Grund übersprungen; geschrieben wird alles oder nichts.
- Duplikate (gleiche Form, gleiches erstes Feld im Zielstapel) werden wie in Anki aktualisiert (Karten und Lernstand bleiben, Tags kommen dazu), übersprungen oder neu angelegt.
- **Bewusst nicht:** Excel- und Numbers-Dateien, Medien.

### Übersetzung von Anki-Paketen

- Registrierte Übersetzer bilden bekannte Notiztypen auf CoRe-Inhalte mit Feldrollen und Inhaltsform ab, unbekannte generisch als Feldliste.
- Importierte Inhalte behalten Feldnamen, Feldreihenfolge und Anki-Vorlage; nur die Werte sind bearbeitbar.
- Scripts der Vorlage laufen nach den [Darstellungsregeln](kartenmodell.md#kartendarstellung), Add-on-Filter nicht; Abweichungen erscheinen als Hinweis. Die Quellwerte bleiben unsichtbar für eine spätere Neuübersetzung erhalten.
- Ankis Bewertungsverlauf wird übernommen, soweit Karten eindeutig zuordenbar sind.
- Der erste Lernstand kommt aus der vollständigen Anki-Historie, nachgerechnet mit dem CoRe-Scheduler, sonst aus Ankis FSRS-Zustand, dem klassischen Kartenstatus oder als neue Karte. Wie in Anki zählen Cram und Antworten vor dem letzten Zurücksetzen nicht; ohne Zeitpunkt der letzten Wiederholung gilt die letzte Antwort. Danach gilt nur der CoRe-Scheduler.

### Reimport und Neuübersetzung

- Ein Reimport erkennt Inhalte und Karten an ihren Anki-Kennungen, auch nur im Konto liegende. Unbearbeitete Inhalte übernehmen den Paketinhalt, auch bei neuem Notiztyp; lokal bearbeitete und im Paket ältere (wie in Anki) bleiben und werden gezählt. Verlöre eine vorhandene Karte dabei ihre Abfrage, bleibt der vorhandene Inhalt; nur die Tags ziehen nach.
- Lernstand, Lernbremse, Verlauf, Aussetzung, Markierung, Flaggen und Stapel vorhandener Karten bleiben; wie in Anki bringen nur neue Karten Lernstand und Verlauf mit, außer beim Fortsetzen einer Übernahme. Neue Abfragen werden neue Karten; im Paket fehlende bleiben und werden gezählt.
- Tags werden nach [Tags](kartenmodell.md#tags) zusammengeführt. Vorhandene Stapel behalten Name, Ort im Baum und Einstellungen; neue entstehen unter dem heutigen Ort ihres Oberstapels.
- Ein verbesserter Übersetzer übersetzt unbearbeitete Importe einmal automatisch neu, ohne Karten mit Lernstand zu verlieren, und nennt ihre Zahl.

### Automatisch aus einer Quelle

Aus einer eigenen Quelle schlägt die KI Karten vor; gespeichert wird erst, was die Lernenden geprüft und übernommen haben.

- Ein Auftrag besteht in dieser Reihenfolge aus Quelle (Datei als PDF, Text, Markdown, CSV oder TSV oder eingefügter Text) mit genau einem Zielstapel (neu oder vorhanden), erlaubten Kartenformen und Lernwünschen.
- Lernwünsche sind Kartenmenge, Antwortumfang, Sprache, Formulierung, Vorwissen und freie Wünsche; Kartenmenge und Antwortumfang sind unabhängig.
- Die Kartenmenge (weniger, normal, mehr oder eigene Anzahl von 1 bis 100) bestimmt, wie viel Stoff abgefragt wird. Die Zielzahl der Stufen wächst abflachend mit der Quellenlänge und bleibt unterscheidbar (höchstens 50, 80, 100). Trägt die Quelle weniger eigenständige Inhalte, entstehen weniger mit Grund, nie Füllkarten.
- Kartenformen (Frage–Antwort, Lückentext, Single Choice, Multiple Choice) werden erlaubt, nicht erzwungen; Abruf-, Verständnis- und Anwendungsfragen mischen sich quotenfrei.
- Karten stammen nur aus der Quelle und nennen ihre Stelle (PDF-Seite oder Dateizeilen); Belege werden nie erfunden.
- Die Quelle wird nur im Browser und vor den Kartenformen gelesen. Leere, geschützte, gescannte oder zu große Quellen (50 MiB, 1.000.000 Zeichen) werden abgewiesen, nie still gekürzt; Seiten ohne Textlayer werden genannt.
- Längere Quellen werden im offenen Tab mit Fortschritt ganz gelesen, dann werden die Lerninhalte aller Abschnitte gemeinsam nach Lernwert, Abdeckung und Wünschen ausgewählt, positionsunabhängig, ohne Quote je Abschnitt, Überschneidungen einmal. Ein einzeln gescheiterter Abschnitt wird genannt, ein Fehler für alle oder in der Auswahl stoppt; Abbrechen behält Formuliertes und nennt die offenen Inhalte.
- Das Ergebnis ist eine ungespeicherte Liste mit Stellen, KI-Hinweisen und Zahl verworfener Vorschläge. Jeder Vorschlag lässt sich wie im [Karteneditor](verwaltung.md#karteneditor) bearbeiten oder verwerfen; alle zu verwerfen behält den Auftrag.
- Erst die Übernahme speichert die Vorschläge als Karten mit Antwort, Erklärung und Stelle in getrennten Feldern; ein neuer Zielstapel entsteht erst dabei, ein gescheiterter Rest bleibt zum erneuten Übernehmen.
- Ohne Verbindung ist die Erstellung gesperrt; der Entwurfsschutz gilt auch für Vorschläge.
- **Bewusst nicht:** Mischungsverhältnisse, Lernzielauswahl, Kprim, Eintippen, einzelne Vorschläge neu erzeugen, Abgleich mit dem Zielstapel.
