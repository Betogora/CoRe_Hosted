# CoRe TODO

Stand: 2026-12-21

Nur offene Arbeit. Ist-Stand in [`status.md`](status.md), Entscheidungen in
[`decisions.md`](decisions.md), erledigte Arbeit in [`history.md`](history.md).

Reihenfolge = Priorität. Offene Nachweise brauchen keinen Code; die
Release-Voraussetzungen sind vor dem ersten externen Release fällig. Der
P5-Nachschlag ist der Rest des KI-Hillclimbs. Der Community-Modus ist
entschieden und noch nicht begonnen. „Später“ ist geparkt.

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
- [ ] **Feldwerte von Testgeräten (ADR-050):** Unter Einstellungen → Über uns
      „Leistungsdaten kopieren“ auf mehreren Geräten nach einigen
      Lernsitzungen ausführen und Median und p95 für Start, „Antwort
      anzeigen“, Bewertung und Kartensuche, sobald gemessen auch den
      Lernstart, gegen die Laborwerte in
      [`test-portfolio.md`](test-portfolio.md#performance-gates) halten.
- [ ] **Originallayout in der App (ADR-047):** Pokémon-Stapel
      (`fixtures/apkg/corpus/Pokemon_Gen_I_Auszug.apkg`) mit echtem Konto
      importieren, auf einem zweiten Gerät öffnen und offline lernen; Review,
      Editor-Vorschau und Importvorschau in Light und Dark bei 390 und 1440 px.
      Renderer, Sync und Katalog sind automatisiert und visuell belegt, die
      eingeloggte App nicht. Auch einen einfachen Stapel mit eigenem CSS
      prüfen, bei dem Vorder- und Rückseite getrennt wirken (Meldung f3b201d6).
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
- [ ] **Erste Synchronisation großer Konten:** Login bis vollständiger Katalog
      bei 50.000 Karten gegen lokales Supabase 15,8 s, mit 50 Mbit/s und 40 ms
      23,3 s (H2). Offen: gegen den echten Server messen und prüfen, ob das
      Produktions-Gateway komprimiert (85 MB JSON). Dazu der Lernstart direkt
      nach einem Import (Meldung 25e18651): sofort sichtbarer Ladezustand,
      Start aus lokalen Karten, Cloud-Daten danach. Vermutete Ursache:
      `prepareStudyWindow` (`workspaceHydrationService.ts`) wartet bei
      unvollständigem Katalog auf Katalogseiten aus der Cloud, und
      `prepareDeckStart` (`useStudyStart.ts`) zeigt dabei nichts an. Den
      Lernstart in `fieldTimings.ts` als Messwert aufnehmen (Ergänzung zu
      ADR-050). Nachweis: Zeit vom Klick bis zur ersten Karte bei
      unvollständigem Katalog.
- [ ] **Löschkonflikte nach Importen (Meldung ae13c370):** 537 offene Konflikte
      in einem Konto: Das Gerät will Inhalte neu anlegen, die in der Cloud schon
      als gelöscht stehen. Ein erneuter Import scheidet aus, er vergibt neue
      IDs; ob die Umstellung vom 2026-12-15 (P7) den Fall behebt, ist ungeprüft.
      Nachstellen: Stapel während oder kurz nach dem Upload löschen, auch nach
      verlorener Serverantwort. Nachweis: Test ohne verbleibende Konflikte.
- [ ] **Großer Medienimport in privaten Fenstern:** Liegt IndexedDB nur im
      Speicher, bricht der Import großer Medienstapel ab, und die Fehlerbox
      bleibt leer. Nachweis: verständliche Meldung oder erfolgreicher Import
      im privaten Fenster.

## P5-Nachschlag: KI-Hillclimb

P5.0 bis P5.6 sind umgesetzt und am Rückhalt abgenommen
([Verlauf](history.md#betriebsnachweise), [Messstand](status.md)). Offen
sind die Zielverfehlungen unten. Die Ziele bleiben bestehen; jede Verfehlung
braucht einen Kandidaten aus Trainingsfehlern oder eine bewusste Zieländerung.

- Kandidaten nur aus Trainingsfehlern entwickeln; Entscheidungsteil und
  Rückhalt gemäß ADR-049 getrennt halten, keine Optimierung an deren Antworten.
  Modell, Reasoning, Prompt und Verarbeitungslogik getrennt variieren; keine
  anbieterspezifischen Sonderwege, Ersatzmodelle oder parallelen
  Produktimplementierungen.
- Alle Reihen nutzen seit dem 2026-12-19 den Richter Opus 5.5 `high` über
  `eval-judge` (`claude-opus-5-5-high`) und `output/p5`. **Nie die drei
  gemischten Dev-Läufe** für Basic, Cloze und Hilfe unter `output/ai-eval` an
  einen externen Richter geben; sie enthalten lokale Anki-Daten.
- Muse Ember bleibt zurückgestellt, bis ein ZDR-Endpunkt den erzwungenen
  Werkzeugaufruf annimmt.
- `verifyPipeline` spielt mehrstufige Aufträge lokal nach. Für geänderte
  Verarbeitung die betroffenen Fälle **vor** dem Lauf festlegen
  (`coverageCases`) und unveränderte Fälle getrennt auf Rückschritte prüfen.
  Quiz und Quellenkarten teilen die Auswahl; Anzahl, Eindeutigkeit und Belege
  nach der Generierung separat prüfen.

### Zielverfehlungen

- [ ] **Quiz:** Rückhalt 37,1 % (vorher 49,3 %), Entscheidungsteil 56,3 %,
      Ziel 90 %. Häufigstes Fehlerbild ist die Anzahl (Rückhalt 57,1 % statt
      78,6 %): Bei 20 Fragen findet die Analyse nicht genug eigenständige
      Lerninhalte, verworfene Vorschläge fehlen. Multiple Choice hat teils fünf
      Optionen, Schwellenfälle Q2 70 %, Single Choice im Training 10 % statt
      12,5 %. Ein Quiz kostet rund 0,004 statt 0,001 USD. Entscheidung: Die
      globale Auswahl bleibt, weil nur sie Fragen aus der ganzen Quelle stellt;
      eine Kartenreserve ist abgelehnt.
      Nachweis: Bei ausreichendem Material genau 5, 10 und 20 Fragen; bei PDFs
      über 20.000 Zeichen mit gleichmäßig relevantem Material Fragen aus
      Anfang, Mitte und Ende; keine Dubletten, mehrdeutigen Schwellenfragen
      oder fehlerhaften Single-Choice-Lösungen in den Prüffällen.
- [ ] **Quellenkarten:** Rückhalt 77,1 % (vorher 75,6 %), Entscheidungsteil
      92,8 %, Ziel 90 %. Q6 66,6 % statt 80 %, weil mittlere Quellen weniger
      Karten erhalten; Q2 97,7 % statt 98 %. Q7 steigt in vier langen
      Gruppen nicht um 15 Punkte über v3, weil v3 dort schon 95–100 % erreicht.
      Entscheidung: Auswahl über die ganze Quelle (`source-cards-v6`) und `source-cards-v7` bleiben, weil Q7
      am Rückhalt von 70,0 auf 83,7 % steigt und der Hauptwert nicht sinkt. Der
      Vergleich mit v4 ist nicht messbar; die Auswahl zentraler Inhalte bei
      ungleich wichtigen Kapiteln ist nur gegen v3 belegt.
      Nachweis: Q7 insgesamt mindestens 80 % bei ausreichender Zielanzahl,
      Q2 mindestens 98 %, Q6 bei Normal mindestens 80 %; bei gleichmäßig
      relevantem Material Belege aus Anfang, Mitte und Ende.
- [ ] **Auswahl- und Lückentextvarianten:** Auswahl am Rückhalt 90,0 %
      (vorher 82,2 %) mit 3 kritischen Fehlern in 40 Fallenantworten,
      Lückentext 92,3 % mit 1 in 41; Ziel 95 % und keiner in mindestens 40.
      Häufigstes Fehlerbild ist M6, gestelzte Sprache. Die Lückentextregel zu
      Umfang und Natürlichkeit hat die Sammelprüfung verworfen (+0,4 Punkte,
      7 Fälle gewonnen, 7 verloren) und ist zurückgenommen.
- [ ] **KI hilft H2:** 3 Fehler in 84 Rückhaltantworten statt höchstens 2 je
      100. Hauptwert 96,4 % und H6 erfüllen das Ziel. Kein Fehlerbild liegt im
      Training über 5 % der Antworten, daher fehlt ein Kandidat.
- [ ] **Zusammenfassung:** Rückhalt 79,2 % (vorher 91,7 %), Ziel 90 %. Drei
      Antworten scheitern am Anbietervertrag (`invalid_provider_response`,
      `invalid_response`); ohne sie 90,5 %. Im Entscheidungsteil und Training
      mit `learning-summary-v8` keiner in 72 Antworten. Z6 95,2 % statt 98 %.
      Entscheidung: v8 bleibt (Entscheidungsteil 88,8 → 95,0 %, Z7 am Rückhalt
      66,7 → 73,8 %); die Vertragsfehler des Anbieters im Betrieb beobachten.
- [ ] Reale lange PDFs über 20.000 Zeichen lokal durch Quellenkarten und Quiz
      prüfen; lokal liegt keines vor, belegt sind nur die künstlichen langen
      Fälle des Evals.

### Korrekturen aus dem Review

Reihenfolge = Priorität. Eine Modellrunde mit höchstens zwei Herausforderern
je Funktion beginnt erst nach Messnachweis und Quiz.

- [ ] **Messnachweis:** Quellenkarten-Auswahl und globale Quizauswahl sind im
      Ledger verworfen und trotzdem Bestand: als Produktentscheidung
      festhalten oder per Sammelprüfung bestätigen. Der Quiz-Bericht zählt
      gescheiterte Abschnitte in Q1 mit, trennt Q5 von der Anzahl und misst Q6
      nur bei Normal. Den Rückhalt vom 19.12. für Quellenkarten, Quiz und
      Zusammenfassung wiederholen: Zehn von 72 Aufträgen dauerten rund
      750 Sekunden und verfehlten fast alle den Hauptwert, vermutlich durch
      eine gemeinsame Störung. Die neu bewerteten Ausgangswerte versionieren und den
      Rückhalt von Quiz und Zusammenfassung vergrößern.
- [ ] **Quiz:** Teilweise ausgewertete Quellen sichtbar melden, bei neuen
      Fragen genau vier Optionen verlangen und eine eigene Anzahl über 45
      nicht still kürzen.
- [ ] **Varianten:** „Fehlende generieren“ wiederholt nach einem Promptwechsel
      keine früheren Ablehnungen.
- [ ] **Zwei Tabs:** Speichert ein Tab eine geöffnete Notiz, nachdem ein
      anderer ihre Karte bewertet hat, bleibt der neuere Lernstand erhalten.
- [ ] **Abschluss:** Kartentext bei der Variantenerzeugung nur einmal laden,
      Gerätewechsel über den echten Sync testen, visuelle Pflichtmatrix.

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
- AMBOSS-Tooltips und das Nachschlagen markierten Texts nur über eine offizielle
  Kooperation oder API; Links im Karteninhalt bleiben.
- Community nach K3: öffentlicher Katalog als weitere Sichtbarkeitsstufe mit
  Suche und Moderation; Änderungsvorschläge an den Autor.
- Systembenachrichtigungen: Ende des Lerntimers bei verdecktem Tab, später
  Lernerinnerungen per Push.
- Zahl fälliger Karten am Symbol der installierten App (`setAppBadge`).
- Bildschirm wach halten, solange Lerntimer oder Pomodoro laufen (Wake Lock).
- Eigener Eintrag „App installieren“ in den Einstellungen statt nur des
  Browserhinweises (`beforeinstallprompt`).
- Replik-Kern auf Katalog-Snapshot-Segmente ohne Kartenzeilen umbauen: im
  Spike Erstabgleich ×31, mit Kartenzeilen nur ×1,9–3,9 (ADR-034).
- Mehrere Tabs desselben Kontos über Web Locks abstimmen; heute gewinnt beim
  Sync der zuletzt schreibende Tab.

### Oberfläche

- Feedback: Bild der Boxen oder Hillclimb am Schnappschuss nur, wenn ein Agent
  an echten Meldungen die Ursache nicht erkennt.
- Bild einer eigenen Bildverdeckung im Karteneditor austauschen.
- Eigene Bedienung für Audio und Video in Karten; heute die nativen
  Bedienelemente im skriptlosen Kartenframe, ein Player müsste außerhalb liegen.
