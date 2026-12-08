# CoRe TODO

Stand: 2026-12-07

Nur offene Arbeit. Ist-Stand in [`status.md`](status.md), Entscheidungen in
[`decisions.md`](decisions.md), erledigte Arbeit in [`history.md`](history.md).

Reihenfolge = Priorität. Offene Nachweise brauchen keinen Code und
laufen unabhängig davon; die Release-Voraussetzungen sind vor dem ersten
externen Release fällig. Der P5-Nachschlag ist der Rest des KI-Hillclimbs.
P7 sucht große Performance-Gewinne bei gleichem Verhalten und gleicher
Optik. Der Community-Modus ist entschieden und noch nicht begonnen. „Später“
ist geparkt.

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

## P7: Performance-Hillclimb

Verhalten und Optik bleiben gleich. Jedes Paket misst zuerst und übernimmt
nur, was seine Messgröße verbessert, ohne ein Gate aus
[`test-portfolio.md`](test-portfolio.md#performance-gates) zu verschlechtern.
Jedes Paket schließt mit einer Tabelle seiner Messgrößen vorher und nachher
(gepaarter Median und p75 gegen main) im Pull Request.
Reihenfolge: H1 vor H3 und dem Compiler in H4 (Budget), H2 vor H3 (kein
Umzug von Code, der neu entsteht); H5–H7 unabhängig, H6 vor dem ersten
externen Release, solange der Cutover ohne Migrationskette geht.

- [ ] **H1 – Start, Rest:** Start aus der gespeicherten Sitzung, ohne
      auf den Token-Refresh zu warten (auth-js wartet bei weniger als 90 s
      Restlaufzeit auf `POST /token`, nach über einer Stunde Pause also fast
      jeden Start); Brotli 11 vorkomprimiert, falls
      Vercel es ausliefert (heute ist Vercels Brotli größer als gzip -9);
      gepaarte Startmessung als Werkzeug (Varianten abwechselnd auf einem
      Runner, mindestens 20 Läufe), weil getrennte Läufe zwischen Runnern
      bis 45 % streuen. Nachweis: gepaarter Median und p75 je Szenario
      besser als main.
- [ ] **H2 – Lokale Datenhaltung:** Login bis vollständiger Katalog bei
      50.000 Karten unter 30 s, Massenaktion mit 1.000 Karten unter 1 s
      (lokaler Anteil der ersten Synchronisation großer Konten). Messbank in
      echtem Chromium-IndexedDB neu bauen; weniger Indizes allein reichen
      für Massenaktionen nicht (auch ohne Index über 1 s).
      Hebel: Katalogindizes 6 → 3 (`deckSort` und `deckVariants` liest nur die
      lokale Suche, `deckReviewDue` nur die Stapelzählung), Katalog in Blöcken
      je Stapel samt Gegenprobe Bewertung, ein Outbox-Eintrag je
      Massenaktion, Katalogzeilen nur bei geänderten Feldern, größere und
      parallele Seiten beim Erstabgleich; SQLite-WASM auf OPFS als
      Vergleichsmessung. „Review lokal gespeichert“ p95 bleibt ≤ 77 ms.
- [ ] **H3 – Datenarbeit im Worker:** längster Hauptthread-Task bei Sync,
      Import und Suche höchstens 50 ms bei vierfacher CPU-Drossel. Stufen:
      APKG-Worker schreibt selbst in IndexedDB; Sync mit Validierung und
      Schreiben im Worker (Sitzungstoken übergeben, `localStorage` fehlt
      dort); Suchindex und Prüfungsprognose im Worker; Sanitizer und KaTeX
      ohne DOM prüfen. Mehrere Tabs über Web Locks.
- [ ] **H4 – Statistik, Kartenwechsel, Compiler:** Statistik-Reiter 175 →
      45 KiB gzip ohne recharts (nur `d3-scale` und `d3-shape`), pixelgleich
      je Diagramm, Zeitraum, Theme und Breite über `?preview=statistics`.
      Rahmen der nächsten Karte unsichtbar vorab einhängen (Audio, Höhe,
      Fokus, `inert` prüfen); Ziel: Bewertung bis nächste Karte in einem
      Frame. React Compiler je Verzeichnis, zuerst `screens/cardList` und
      `ui/DeckTree`, gemessen an Bundle-Zuwachs und Commits je Revision;
      deckt den Rest der Revisionskaskade unter „Später“.
- [ ] **H5 – KI-Wartezeit und -Kosten:** Karten aus einer Quelle 74 → 30 s
      p90 bei gleichem Hauptwert (ADR-049). Systemprompts mit festem Teil
      vorn für Prompt-Caching (vorher klären, ob es unter ZDR greift);
      Abschnitte in Wellen von zwei bis drei mit Duplikatfilter im Client
      (hängt am Kontingent-Punkt im P5-Nachschlag); Ausgabetokens je Route
      aus dem Ledger; Kaltstart der Functions; Gleichzeitigkeit im
      Variantenlauf. Streaming für Zusammenfassung und KI hilft nur nach
      eigener Entscheidung.
- [ ] **H6 – Speicherbedarf in Postgres:** Bytes je Bewertung und je 1.000
      Inhalte −50 %, gemessen mit `measure:footprint` und Tabellen- und
      Indexgrößen der Benchmark-Fixture. Hebel: `scheduler_before` in
      `review_events` (Leser: Zurücknehmen, Replay) entfallen lassen oder
      typisieren, `review_events_retention_idx` gegen
      `review_events_user_card_answered_idx` (Nutzung über
      `pg_stat_user_indexes`), Text-IDs als UUID, `real` statt `numeric`,
      `lz4` als TOAST-Kompression. Statistik-RPC p95 bleibt unter 1.000 ms.
- [ ] **H7 – PR-Rückmeldung:** bis grün 5 → 3 min. Chromium in CI cachen,
      Inbucket nur im Shard mit `auth-lifecycle`, migrierten Stand als Dump
      statt `migration up`, Shards nach gemessenen Dauern, `.tsbuildinfo`
      cachen und nativen TypeScript-Compiler vergleichen, knip-Aufrufe
      zusammenlegen, Anteil voller Läufe neu messen.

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
- Systembenachrichtigungen: Ende des Lerntimers bei verdecktem Tab, später
  Lernerinnerungen per Push.
- Zahl fälliger Karten am Symbol der installierten App (`setAppBadge`).
- Bildschirm wach halten, solange Lerntimer oder Pomodoro laufen (Wake Lock).
- Eigener Eintrag „App installieren“ in den Einstellungen statt nur des
  Browserhinweises (`beforeinstallprompt`).

### Oberfläche

- Feedback: Bild der Boxen oder Hillclimb am Schnappschuss nur, wenn ein Agent
  an echten Meldungen die Ursache nicht erkennt.
- Bild einer eigenen Bildverdeckung im Karteneditor austauschen.
- Eigene Bedienung für Audio und Video in Karten; heute die nativen
  Bedienelemente im skriptlosen Kartenframe, ein Player müsste außerhalb liegen.
