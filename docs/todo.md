# CoRe TODO

Stand: 2026-12-04

Nur offene Arbeit. Ist-Stand in [`status.md`](status.md), Entscheidungen in
[`decisions.md`](decisions.md), erledigte Arbeit in [`history.md`](history.md).

Reihenfolge = Priorität. Offene Nachweise brauchen keinen Code und
laufen unabhängig davon; die Release-Voraussetzungen sind vor dem ersten
externen Release fällig. Der P5-Nachschlag ist der Rest des KI-Hillclimbs.
Erratum-Modus und Community-Modus sind entschieden und noch nicht begonnen;
der Erratum-Modus kommt vor dem Community-Modus, weil er Meldungen aus der
laufenden App liefert. „Später“ ist geparkt.

## Offene Nachweise

Abnahmen gebauter Funktionen; sie brauchen echte Geräte oder Daten, keinen
neuen Code.

- [ ] **Gerätenachweise:** Bildschirmtastatur, Touch, Screenreader,
      Sprachausgabe und 200-%-Browserzoom auf echten Smartphones; dazu die
      Mindmap-Gesten (Doppeltippen, Langdrücken, Zwei-Finger-Zoom, Vollbild)
      auf iOS und Android. Karteneditor: Tag-Eingabe mit Bildschirmtastatur
      (Android schickt die Leertaste oft ohne Tastenereignis), Reiter und
      Flaggenraster bei 200 % Zoom. „KI hilft“: Die Tastatur verdeckt die
      Eingabe im Bottom Sheet nicht.
- [ ] **Feldwerte von Testgeräten (ADR-050):** Unter Einstellungen → Über
      uns „Leistungsdaten kopieren“ auf mehreren Geräten nach einigen
      Lernsitzungen ausführen und Median und p95 für Start, „Antwort
      anzeigen“, Bewertung und Kartensuche gegen die Laborwerte in
      [`test-portfolio.md`](test-portfolio.md#performance-gates) halten.
- [ ] **Originallayout in der App (ADR-047):** Pokémon-Stapel
      (`fixtures/apkg/corpus/Pokemon_Gen_I_Auszug.apkg`) mit echtem Konto
      importieren, auf einem zweiten Gerät öffnen und offline lernen; Review,
      Editor-Vorschau und Importvorschau in Light und Dark bei 390 und 1440 px.
      Renderer, Sync und Katalog sind automatisiert und visuell belegt, die
      eingeloggte App nicht.
- [ ] **FSRS-7 an Feldwerten prüfen (Agenda 1.10):** Erst ändern, wenn
      echte Antworten es zeigen. Gemessen wird außerhalb der App (6.3): die
      tatsächliche Erinnerung in der Wiederholung gegen die Zielerinnerung
      (Toleranz ±3 Punkte) sowie Log-Loss und RMSE von FSRS-7-Standard gegen
      FSRS-6-Standard und persönlich optimierte Parameter. Ab 1.000
      Wiederholungsantworten mit mindestens einem Tag Abstand in einem Konto;
      vorher dürfen die Anki-Historien des Korpus vormessen. Geändert wird nur
      bei mehr als 3 Punkten Abweichung oder klar besserer Vorhersage.
- [ ] **APKG-Korpus:** AnKing und ein echter Lernstand mit Lern-,
      Wiederlern-, ausgesetzten, begrabenen und geflaggten Karten. Ziel:
      mindestens 95 % voll übersetzt, 0 % nicht darstellbar. Prüfung:
      `npm run report:apkg-corpus`.

## Vor dem ersten externen Release

- [ ] **KI-Kontingent pro Nutzer:** Alle Nutzer teilen das Ausgabenlimit des
      OpenRouter-Schlüssels; ein Limit je Account (atomare Zählung in
      Supabase) verhindert, dass ein Nutzer es allein aufbraucht. Vorschlag:
      ein Budget in Kosten statt in Anfragen, etwa je Monat. KI hilft,
      Varianten und Zusammenfassung lesen die Kosten je Anfrage schon
      (`costUsd`), Karten aus einer Quelle noch nicht. Dringender seit
      Reasoning `medium` und der schrittweisen Neuerzeugung der Varianten
      (`card-variant-v6`); Richtwert: eine Variante für jede von 50.000 Karten
      kostet rund 7–8 $. Braucht eine Ergänzung zu ADR-011; Bezahlstufen
      bleiben unter „Später“.
- [ ] **Magic Link:** Gebaut, aber per Flag aus. Braucht einen eigenen
      SMTP-Server in Supabase, freigegebene Redirect-Adressen (Produktion,
      Preview), eine deutsche Mailvorlage und zusätzlich einen 6-stelligen
      Code zum Eintippen, weil der Link auf Mobilgeräten oft im falschen
      Browser landet.
- [ ] **Erste Synchronisation großer Konten:** Der lokale Schreibpfad für
      50.000 Karten sank von 570 auf rund 80 bis 110 s (isoliert in Chromium,
      ohne Netz); Validierung kostet etwa 1 s, der Rest ist IndexedDB mit
      sechs Katalogindizes. Offen: Gesamtdauer gegen den echten Server messen
      und den Zielwert festlegen (Vorschlag: höchstens 2 Minuten). Nachweis:
      Messung mit 50.000 Karten vom Login bis zum vollständigen Katalog.

## P5-Nachschlag: KI-Hillclimb

P5 ist am 2026-11-25 abgeschlossen; Stand je Route und Verlauf auf der Seite
[KI-Eval](ai-eval.md), Regel in ADR-049. Unter Ziel liegt am Rückhalt
Karten aus einer Quelle (82,1 %, Ziel 90 %); Frage/Antwort (85,4 %, Ziel
95 %) wird bewusst nicht weiter verfolgt.

- [ ] **Lange Quellen über die ganze Länge:** Ein Auftrag ergibt höchstens
      100 Karten, die Abschnitte (bis 6.000 Zeichen) laufen der Reihe nach.
      Bei Normal (3,5–5 Karten je 1.000 Zeichen) ist nach etwa 20.000 Zeichen
      (≈ 7 Seiten) Schluss, der Rest wird nicht abgefragt. Am Eval belegt
      (`source-cards-v3`): Alle Läufe auf den Quellen mit rund 72.000 Zeichen
      enden an der Grenze, die letzte belegte Stelle liegt bei 26–49 % der
      Quelle, zentrale Kernaussagen (Q7) 32 %. Ein Kontingent nach Länge
      (Ledger-Lauf `2026-12-03-v4-dev`, nicht übernommen: `limit` je
      Abschnitt = offene Karten × Abschnittslänge ÷ noch offene Länge,
      mindestens 1; Abschnitte mindestens 6.000 Zeichen und Länge ÷ 12)
      belegte bis zum Ende und hob Q7 um 36 Punkte, wurde aber abgelehnt: Q2
      sank nur bei Quellen mit ein oder zwei Abschnitten, deren Anfrage dabei
      byte-gleich bleibt, also durch Streuung. Offen: ob `--coverage` nur
      Fälle mit geänderter Anfrage vergleicht (Ergänzung von ADR-049), dann
      erneut messen; danach ein Gliederungsaufruf, der nach Lernwert
      statt Länge verteilt (braucht eine Ergänzung von ADR-011 und lange
      Quellen mit ungleich wichtigen Teilen). Nachweis: letzte belegte Stelle
      nahe am Ende, Q7 in jeder langen Gruppe +15 Punkte, Hauptwert nicht
      schlechter. In derselben Welle: mehr Single Choice (bei allen Formen
      4 % statt jeder achten Karte) und keine Doppelfragen aus Tabellenzeilen.
- [ ] **Quiz auf `source-cards-v3` klären:** Ein Quiz schickt eine
      Stichprobe in einer Anfrage, die v3 auf 6.000 Zeichen begrenzt. Ein
      PDF-Quiz fragt so nur etwa ein bis zwei zufällige Seiten ab. Zu klären:
      Fragen auf mehrere Abschnitte verteilen oder den Gliederungsaufruf oben
      mitnutzen. Ungemessen ist auch, ob luna mit der Kartenspanne von v3 und
      Kartenmenge Mehr weiter genau die gewählte Fragenzahl liefert (gemessen
      nur auf v2). Nachweis: PDF über 20.000 Zeichen mit Fragen aus Anfang,
      Mitte und Ende; Fragenzahl bei 5, 10 und 20 eingehalten.

## Erratum-Modus

Meldungen aus der App, entschieden am 2026-12-04. Jedes angemeldete Konto
meldet aus jeder Ansicht, was nicht funktioniert oder stört; gespeichert
wird kontoneutral in einer gemeinsamen Tabelle. Eine Meldung
trägt Kommentar, Art, Ort, Gerät, Boxen und einen Schnappschuss der
sichtbaren Ansicht als Text, damit ein Coding-Agent die Ursache später
nachvollzieht. Der Modus bleibt dauerhaft und trotzdem rückbaubar: Alles
liegt unter `src/erratum/` und wird erst beim Öffnen nachgeladen; die App
berührt ihn nur am Menüeintrag, am nachgeladenen Einstieg der App-Shell und
an der Leseschnittstelle des Kartenhosts. Kerntypen, Repository, Sync,
Outbox und IndexedDB bleiben unberührt. Bewusst nicht: Bild, Freihand,
Schwärzen, Video, Klickverläufe, Konsolen- und Netzwerkprotokolle; „Meine
Meldungen“, Bearbeiten nach dem Senden, Antworten, Benachrichtigungen;
automatische Umsetzung, To-do-Erzeugung, externe Feedback-Dienste.

- [ ] **ER1 – Tabelle und Abruf:** Eine eigene Migration
      (`supabase migration new`) legt `erratum_reports` an: ID vom Client
      (ein erneutes Senden erzeugt kein Duplikat), Zeitpunkt, Art
      (Fehler, Verbesserung, Wunsch), Kommentar, Status (offen, erledigt,
      verworfen), Release und `context` als JSONB mit Objekt- und
      Größenprüfung wie bei `learning_quizzes`. Die Tabelle ist
      kontoneutral: keine Konto-Spalte, keine Fremdschlüssel; Stapel-,
      Karten- und Inhalts-IDs stehen nur als Text im Kontext. Meldungen
      überleben damit eine Kontolöschung. Keine Frist. RLS: angemeldete
      Konten dürfen nur anlegen; Lesen, Ändern und Löschen sind für Clients
      nicht freigegeben, `anon` hat keinen Zugriff, gelesen und der Status
      gewechselt wird nur per CLI. Die Tabelle kommt in
      `supabase/verify_schema_v1.sql`, die
      Typen aus `npm run db:types:generate`; `cloudRepository*.ts`,
      `syncEngine.ts` und `indexedDb*.ts` ändern sich nicht. Der Skill
      `erratum-reports` (Inhalt in `.agents/skills/`, Verweis in
      `.claude/skills/`) liest offene Meldungen per
      `supabase db query --linked` als lesbare Liste und setzt auf Zuruf
      den Status; keine Automatisierung. Eine ADR hält fest, dass der
      Betreiber Meldungen samt Ansichtsinhalt liest und dass sie ohne
      Kontobezug auch nach einer Kontolöschung bleiben;
      [`specs.md`](specs.md) ergänzt das unter „Sicherheit und
      Datenschutz“, [`architecture.md`](architecture.md) nennt die Tabelle
      unter „Cloud-Schnittstellen“ als außerhalb des Syncs. Die
      Remote-Migration läuft vor dem Merge. Nachweis: eigene Datei
      `tests/rls/erratum-reports.test.ts` (Anlegen erlaubt, auch doppelt
      ohne Fehler; Lesen, Ändern und Löschen für jedes Konto verweigert;
      `anon` ohne Zugriff),
      `verify_schema_v1.sql` grün, der Skill listet eine Testmeldung.
- [ ] **ER2 – Modus und Editor:** „Erratum melden“ steht im Menü
      (`NavigationMenu` in `src/ui/AppNavigation.tsx`) als Aktion wie
      „Einstellungen“, nicht als View in `menuModel.ts` und nicht als Route
      in `appNavigation.ts`. `appFeatureLoading.tsx` bekommt das Feature
      `erratum`; `App.tsx` rendert den Einstieg nur bei geöffnetem Modus und
      reicht den Supabase-Client hinein. Der Modus friert die
      Ansicht ein (`inert` auf allem außer der eigenen Ebene, auch auf
      Dialogen und Toasts am `body`), liegt über allen Ebenen und fängt
      Esc ab, bevor ein Dialog darunter schließt. Die Leiste nutzt
      `EditorToolbar` und `EditorToolbarContext` mit `IconButton` und
      `CoreTooltip` wie Zusammenfassung und Mindmap: Box aufziehen,
      Rückgängig und Wiederholen (Verlauf und Tastenkürzel wie in der
      Mindmap), Box entfernen; dazu Kommentar, Art als
      `CoreSegmentedControl`, „Senden“ und „Abbrechen“ als `ActionButton`,
      Bestätigung per `showToast`. Boxen sind optional und liegen relativ
      zum Viewport. Gesendet wird direkt an Supabase mit einer eigenen
      Prüfung in `src/erratum/`: Kommentar, Art, Release
      (`APP_RUNTIME_INFO`), URL, Viewport, Pixeldichte, Theme, Zeigerart,
      Scrollposition, Boxen. Ohne Verbindung erscheint ein Fehler, der
      Entwurf bleibt bis zum Schließen. Eine Regel in
      `scripts/verifyModuleBoundaries.ts` erlaubt Importe aus
      `src/erratum/` nur in `appFeatureLoading.tsx`; eigene Styles liegen
      im Ordner. Offen vor Baubeginn: Der Lernmodus ersetzt die App-Shell
      samt Menü, und modale Dialoge verdecken es. Vorschlag: Der
      Menüeintrag kann die Aufnahme auch vormerken; ein schwebender Knopf
      aus `src/erratum/` bleibt dann über Lernmodus und Dialogen, bis er
      die Ansicht aufnimmt. [`specs.md`](specs.md) bekommt den Abschnitt
      „Erratum melden“ ohne UI-Detail, [`architecture.md`](architecture.md)
      die Zeile für `src/erratum/` und die Importgrenze, der UI-Katalog die
      Menü-Demo. Nachweis: Modultests für Boxverlauf und Meldungsprüfung;
      E2E `erratum.spec.ts` aus einem Bildschirm, einem offenen Dialog und
      dem Lernmodus, mit und ohne Box, mit Rückgängig und Wiederholen,
      danach URL und Zustand unverändert, offline mit Fehler und erhaltenem
      Entwurf; initialer Importgraph vor und nach dem Paket gleich groß
      (CI und Vercel); visuelle Matrix in voller Stufe mit 1279 und
      1280 × 900, Light und Dark, Touch und 200 % Zoom.
- [ ] **ER3 – Kontext:** Die Meldung nimmt beim Öffnen einmal auf, was
      sichtbar ist. Seitenschnappschuss: bereinigte Struktur der Elemente
      im Viewport mit Klartext, Rolle, Klassen-Tokens und gemessener
      Geometrie, samt der Karten-Frames (`CardPresentationSurface` rendert
      Karten in `iframe srcDoc`, gleiche Herkunft); Formularwerte maskiert,
      Passwortfelder nie gelesen, nichts außerhalb der sichtbaren Ansicht.
      Jede Box bekommt einen Anker auf das Element darunter:
      Bildschirmüberschrift, Region, Rolle und zugänglicher Name,
      vorhandene `data-*`-Attribute. Offene Dialoge und Overlays stehen mit
      Rolle und Namen im Ort. Gezeigte Karte: Der Kartenhost
      `src/ui/NoteCardContent.tsx` trägt neben `data-note-card` die
      Inhalts- und Karten-ID, `contentRevision` und `studyRevision` als
      `data-*`-Attribute; der Erratum-Code liest sie aus dem DOM. Das deckt
      Lernmodus, „Nur üben“, Kartenvorschau, Editor- und Importvorschau ab,
      ohne dass sie den Modus kennen. Bei einer Variante ist die Karten-ID
      die der Variante (`variantPresentation`); die Karte folgt aus Inhalt
      und `promptKey`. [`architecture.md`](architecture.md) nennt die
      Attribute unter „Kartendarstellung“ als Lesevertrag; der Skill zeigt
      Anker, Karte und Schnappschuss eingerückt als Text. Nachweis:
      Modultests für Bereinigung, Maskierung und Anker;
      `NoteCardContent.test.tsx` für die Attribute; das E2E prüft im
      Datensatz Route, Anker, Kartentext aus dem Frame, die gezeigte Karte
      im Lernmodus und in der Kartenvorschau sowie ein maskiertes
      Formularfeld.
- [ ] **ER4 – Messung und Grenzen:** Der Schnappschuss wird je Ansicht bei
      390 × 844 und 1440 × 900 gemessen (Mittel und Maximum in KB, gzip):
      Kartenverwaltung mit vielen Treffern (die Tabelle rendert über
      `virtualRows.ts` nur das Fenster plus Überhang), Stapelübersicht mit
      großem Baum (`DeckTree` rendert alle Zeilen), Lernmodus mit langer
      Karte und Originallayout, Karteneditor, Zusammenfassung und Mindmap
      im Editor mit vielen Knoten, Statistik (Diagramme als SVG),
      Monatskalender der Prüfungen, Heute und ein Einstellungsdialog.
      Daraus folgen feste Grenzen: Knoten- und Zeichenlimit, lange Listen
      gekürzt mit Angabe der Gesamtzahl, SVG nur als Fläche; die
      Größenprüfung der Tabelle sinkt auf die gemessene Grenze. Eine
      Hillclimb-Runde nur bei Ausreißern oder wenn ein Agent auf einem
      Messsatz aus echten Darstellungsfehlern (Umbruch, abgeschnittener
      Text, falscher Zustand) die Ursache nicht erkennt; nur dann kommt ein
      Bild der Boxen dazu. Nachweis: Tabelle mit Mittel und Maximum je
      Ansicht und die Grenzen in [`test-portfolio.md`](test-portfolio.md),
      alle Ansichten darunter; Modultests für Kürzung und Limits.

## Community-Modus

Geteilte Stapel per Link, entschieden am 2026-12-04. Stapel sind privat,
bis ihr Besitzer sie veröffentlicht; Lernstand, Lerneinstellungen und
Lerndaten anderer bleiben unsichtbar. Übernommene Inhalte folgen dem
Reimport-Vertrag. Bewusst nicht: Katalog und Suche, Bewertungen, Profile,
Ranglisten, Admin-Oberfläche, Weiterveröffentlichen übernommener Stapel,
Zusammenarbeit; Zusammenfassungen, Mindmaps und Quizze werden nicht geteilt
(eventuell später als Premium-Funktion).

- [ ] **K1 – Veröffentlichen:** Eine ADR löst „Stapel sind privat“ aus
      ADR-001 ab. Jeder Stapel mit Teilbaum wird als unveränderlicher
      Schnappschuss veröffentlicht: Inhalte, Medien, Tags ohne `marked`,
      `leech` und Flaggen, KI-Varianten nur als Text. Der Autor bestätigt
      seine Rechte und gibt optional einen Anzeigenamen an (keine E-Mail,
      keine Profilseite). Neue Versionen entstehen nur bewusst; der Stapel
      zeigt unveröffentlichte Änderungen. Jeder mit dem Link kann übernehmen.
      Ein erneuerter Link macht nur den alten ungültig; Zurückziehen beendet
      zusätzlich die Updates. Bestehende Kopien bleiben in beiden Fällen.
      Der Autor sieht nur die Zahl der Übernahmen.
      Die Sichtbarkeit ist im Modell angelegt, damit ein Katalog später nur
      eine weitere Stufe ist. Nachweis: RLS-Tests, dass ohne Link nichts und
      mit Link nur der Schnappschuss lesbar ist und kein Lernstand darin
      liegt.
- [ ] **K2 – Vorschau und Übernahme:** Die Vorschau zeigt ohne Konto Titel,
      Anzeigename, Kartenzahl und einige Beispielkarten. Übernommen wird nach
      der Anmeldung als neuer Hauptstapel über `coreModel`; jede Notiz kennt
      ihre Herkunft (Veröffentlichung, Notiz-Kennung), Medien werden in den
      Kontospeicher kopiert. Derselbe Link führt erneut zum vorhandenen
      Stapel und bietet wieder Folgen an. Meldeformular auf der Vorschau
      (Art. 16 DSA): Meldung in eine Tabelle und per Mail an den Betreiber;
      Sperre per Skript mit Runbook in [`operations.md`](operations.md),
      Kopien bleiben. Nachweis: E2E Veröffentlichen und Übernehmen mit
      zweitem Konto, offline lernbar, Medien vorhanden.
- [ ] **K3 – Updates:** Neue Versionen kommen automatisch an, mit Hinweis
      auf korrigierte, neue und entfernte Inhalte; Folgen ist je Stapel
      abschaltbar, verpasste Versionen kommen beim erneuten Folgen.
      Unbearbeitete Inhalte übernehmen die Version; bearbeitete Inhalte,
      Lernstand, Aussetzung, Markierung und Stapelplatz bleiben. Vom Autor
      entfernte Inhalte bleiben lernbar, werden gekennzeichnet und lassen
      sich gesammelt löschen; vom Empfänger gelöschte kommen nie zurück.
      Varianten folgen dem Autor, außer selbst erzeugte oder bearbeitete.
      Nachweis: Modultests je Regel und ein E2E über zwei Versionen.

## Später

### KI

- DOCX und PPTX als Quellen für Karten aus einer Quelle (ZIP und XML, ohne neue Abhängigkeit über
  `zipReader.ts` prüfen; Beleg je Folie oder Abschnitt).
- Bilder als Quelle für Karten aus einer Quelle (teurer, eigener Hillclimb); braucht eine Ergänzung
  von ADR-011 (Agenda 3.3, 3.5).
- KI-Kontingente je Nutzer im Zusammenspiel mit Bezahlstufen bzw.
  Abonnements (Umfang je Stufe, Credits, Abrechnung nach Kosten).

### Lernen und Planung

- Persönliche FSRS-Parameter je Stapelprofil, nur wenn sie den eigenen
  Verlauf messbar besser vorhersagen (ADR-044; Ausarbeitung in Commit
  `4dd2af7`).
- Quizplanung im Prüfungsplaner (ADR-042); Entwurf in Commit `71a7892`
  (`codex/klausurplaner-design`).
- Quiz-Feinschliff: Die Erstellung läuft weiter, wenn man Reiter oder Ansicht
  verlässt (heute bricht sie ab); Ablauf und Auswertung füllen wie die übrigen
  Stapelreiter die Breite, auf dem Telefon bleibt es kompakt.
- Name des Schalters „CoRe-Modus“ nach dem Variantenkonzept; Vorschlag
  „Umformulierungen“ (Agenda 1.7).
- Simulator für das ganze Konto entfernen; stattdessen eine selbst klickbare
  Simulationskette je Karte für alle, Vorbild Flashka recherchieren (6.1).
- Tageszahlen der Lernsitzung nach einem mitten in der Sitzung geänderten
  Tageslimit neu aus den lokalen Stapelzählungen laden (heute Stand beim Start).
- Semantische Themenzuordnung in ungegliederten Stapeln, ohne Lernstände zu
  ändern; ein Lösungsweg über Tags ist `Treffer lernen` der Kartenverwaltung.
- Kopf der Lernsitzung fertigstellen: Anki-Kopf recherchieren, „Letzte
  Bewertung zurücknehmen“ (heute Strg+Z) als Knopf im Kopf, Telefon und Desktop.

### Kartenverwaltung

- Rest der Revisionskaskade, ungemessen: Verdrahtungen wählen `snapshot.state` statt `state?.decks`, je Stapelzeile ein
  `ResizeObserver` ohne `content-visibility`, Import- und Variantenfortschritt als State in `AppContent`.
- Gliederung nach Tags als aufklappbarer Tag-Baum in einer Seitenleiste, wie
  in Anki (Agenda 5.7).
- Massenaktionen schneller: 1.000 Karten lokal in höchstens 1 s statt 2 bis 4 s.
  Weniger Katalogindizes reichen nicht (auch ohne Index über 1 s); Hebel sind
  weniger Stores je Aktion und Katalogzeilen nur bei geänderten Feldern schreiben.

### Anki-Austausch

- Stapel-Export als `.apkg`. Dabei `marked`, `leech` und Flaggen
  zurückschreiben, `importedTags` und Anki-Rohtexte nutzen.
- Aus `.colpkg` zusätzlich Flaggennamen und Einklappzustand der Tags
  übernehmen; der Import selbst steht.
- AnkiHub-Schutz-Tags (`AnkiHub_Protect::Feld`) als Feldschutz beim Reimport
  auswerten.
- `furigana`/`kana`/`kanji` erst bei der Darstellung anwenden statt beim
  Import in den Inhalt zu schreiben; heute geht die Lesehilfe im Inhalt auf.
- Eine Vorderseite nur aus `{{type:Feld}}` ergibt heute keine Karte; Anki
  fragt dann nur nach der Eingabe.
- Inhaltsform importierter Inhalte wechseln, als Umwandlung in einen eigenen
  Inhalt.
- Feldeigenschaften aus Notiztypen: Schreibrichtung rechts nach links,
  Schriftart, Ausschluss von der Suche.

### Plattform

- Native App nach ADR-036.
- Serverseitiger APKG-Import, falls Import auf Mobilgeräten nötig wird.
- AMBOSS-Tooltips nur über eine offizielle Kooperation oder API.
- Community nach K3: öffentlicher Katalog als weitere Sichtbarkeitsstufe mit
  Suche und Moderation; Änderungsvorschläge an den Autor.

### Oberfläche

- Bild einer eigenen Bildverdeckung im Karteneditor austauschen.
