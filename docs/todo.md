# Offene Arbeit

Unter „Jetzt“ geht der Umbau vor; der KI-Hillclimb kann parallel laufen.

## Jetzt

### Umbau: Web-App und Apps

Eine Codebasis für Web, Android und iOS: zuerst die Web-App, dann die App. Mobil gelten dieselbe Oberfläche und derselbe Umfang wie im schmalen Browser. Umstellungen sind harte Schnitte ohne Altpfade in der App; die Daten der bestehenden Konten ziehen einmalig mit um (R5a).

**Ablauf je Paket (R0, R1a und so weiter):** umsetzen, War/Ist-Werte der Messlatte ausgeben, `audit-last-change`, committen, `git audit-ok`, pushen; erst dann beginnt das nächste. Jede Etappe hat einen eigenen Branch und wird nach Zustimmung als Ganzes gemergt, Etappe 1 in zwei Teilen (vor und nach M1). R5b, R6, R7, R8 und R10 legen ihre sichtbaren Änderungen vor der Umsetzung als Visual A/B Review vor (Bestehendes Ist gegen Soll, Neues als A, B und C) und ziehen danach die UI-Elemente nach.

| Messwert | War (Labor, Dezember 2026) | Ziel |
| --- | --- | --- |
| JavaScript bis zur Anmeldung (gzip) | 218 KiB | ≤ 100 KiB |
| Start, wiederkehrend | 0,45–0,51 s | nicht langsamer |
| Start, neues Gerät | 2,3–2,4 s | ≤ 2,0 s |
| Erste Synchronisation, 50.000 Karten | 15,8 s | ≤ 8 s |
| Aktion auf 1.000 Karten | 2–4 s | ≤ 1 s |
| Offene Konflikte im Konto aus Meldung ae13c370 | 537 | 0 |
| Ansichten mit Touchzielen unter 44 px (390 px, 20 geprüft) | 9 | 0 |

#### Etappe 1: Fundament und Start

- [ ] **R0 – Messen und absichern:** Ein Befehl erzeugt die War/Ist-Tabelle. Netzprofile festlegen: WLAN 50 Mbit/s und 30 ms, 4G 9 Mbit/s und 170 ms, schwaches Netz wie im bestehenden Gate (1,6 Mbit/s, 150 ms), jeweils mit gedrosselter CPU, dazu offline. Je Profil Zeit, geladene Bytes, Zahl der nacheinander nötigen Anfragen und ungenutzt geladene Bytes erfassen. WebKit in die Browsertests aufnehmen. Datenbank und Medien der Production per Skript auf den Rechner sichern, weil der kostenlose Supabase-Tarif keine automatischen Sicherungen enthält, und in das lokale Supabase zurückspielen ([Restore-Proben](operations.md#6-datenbank-rls-und-restore)). Sicherungen enthalten echte Lerndaten und liegen nie im Repository.
- [ ] **R1a – Gestaffelter Start:** Die Anmeldung lädt ohne Lern-App, Datenbank und deren Stile. Die App lädt parallel im Hintergrund, während jemand das Passwort eintippt; Angemeldete überspringen die Anmeldung. Kein Schritt darf erst nach einem anderen entdeckt werden: PR #213 halbierte das Startpaket und machte Starts ohne Service Worker 32 % langsamer. Nachweis: Zielgröße erreicht, kein Startfall langsamer.
- [ ] **R1b – Start-Hillclimb:** Je Runde ein Hebel, gemessen auf allen Netzprofilen für neues Gerät, wiederkehrend, nach einem Release und offline. Hauptwert ist die gewichtete Zeit bis zur bedienbaren App (4G 40 %, WLAN 30 %, schwaches Netz 30 %). Übernommen wird ab 3 % Gewinn, wenn kein Startfall über die Messstreuung hinaus langsamer wird und die Gesamtmenge nicht steigt. Ende nach drei Runden ohne Gewinn, spätestens nach zehn. Schnelle Läufe sortieren vor, `paired-performance.yml` bestätigt nur den Endstand.
      Hebel: Zuschnitt der Pakete (wenige parallele statt vieler kleiner), Vorladehinweise und früher Verbindungsaufbau zu Supabase, erste Datenanfrage parallel zum Code, Anmeldestile getrennt vom Rest, kleinerer Supabase-Client bis zur Anmeldung, „Heute“ sofort aus einem kleinen gespeicherten Stand, stabile Pakete, damit ein Release nur Geändertes neu lädt, Vorladen nach Verbindung und Datensparmodus.
- [ ] **M1 – Freigabe für R2:** R0 bis R1b sind gemergt, PR #247 (Varianten) ist gemergt oder bewusst verworfen, und kein weiterer Branch mit offener Arbeit ist betroffen, denn R2 verschiebt fast alle Dateien. Fehlt #247 noch, geht R3 vor.
- [ ] **R2 – Monorepo:** Web-App, Server und gemeinsame Pakete trennen; Lernregeln und Datenzugriff laufen ohne Browser, der Importkreis um `coreModel` entfällt. Der App-Ordner entsteht erst in R9. Nachweis: unverändertes Verhalten, alle Prüfungen grün, Messlatte unverändert.

#### Etappe 2: Datenumbau

- [ ] **R3 – SQLite-Beweis:** Wegwerf-Prototyp mit 50.000 Karten in Chrome, WebKit, zwei Tabs und auf Android, gemessen gegen IndexedDB: Download und Start je Netzprofil, erster Abgleich, Suche, Massenaktion. Wiederkehrende laden SQLite nicht erneut, neue Geräte erst nach der Anmeldung oder im Hintergrund. *Entscheidungspunkt:* Fällt das Web durch, erhält nur die App SQLite, und das Web prüft Katalog-Segmente ohne Kartenzeilen (im Spike Erstabgleich ×31, ADR-034).
- [ ] **R4 – Neue Datenschicht:** Karten, Suche, Zähler und Warteschlange laufen auf SQLite; alte Ablage und Umstiegspfade entfallen. Geräte synchronisieren vor dem Wechsel und laden danach neu. Mehrere Tabs teilen sich eine Datenbank, statt dass der zuletzt schreibende gewinnt. Weniger Katalogindizes allein bringen Massenaktionen nicht unter 1 s. Nachweis: Keine ungesendete Änderung geht bei Absturz, vollem Speicher oder Tabwechsel verloren.
- [ ] **R5a – Server und Sync:** Komprimierte erste Synchronisation in großen Portionen, eine statt doppelter Suchlogik, ein sauberes Anfangsschema statt 21 Migrationen, versionierte Schnittstelle, die zu alte Apps verständlich abweist.
      **Konflikte:** Verschiedene Felder und Tags werden zusammengeführt. Bei Flaggen, Stapelplatz und Einstellungen gilt die letzte Änderung. Eine bearbeitete Karte bleibt, auch wenn ein anderes Gerät sie löscht. Gefragt wird nur, wenn derselbe Text zweimal geändert wurde. Der Lernstand bleibt auch erhalten, wenn eine Bewertung vom anderen Gerät beim Speichern erst im Katalog steht oder nach einem Löschen vor dem Rückgängig kam.
      **Löschkonflikte nach Importen (Meldung ae13c370):** Das Gerät will Inhalte neu anlegen, die in der Cloud schon als gelöscht stehen. Nachstellen: Stapel während oder kurz nach dem Upload löschen, auch nach verlorener Serverantwort. Ob die neuen IDs seit dem 2026-12-15 den Fall schon beheben, ist ungeprüft; ein erneuter Import hilft nicht.
      **Umzug der bestehenden Konten:** Alle Geräte synchronisieren, Production sichern, Daten mit einem einmaligen Skript außerhalb des Repositorys ins neue Schema übertragen, Geräte laden neu. Anmeldungen und Mediendateien bleiben, wo sie sind. Zuerst an einer lokalen Kopie proben. Offene Konflikte werden dabei nach den neuen Regeln aufgelöst.
      Nachweis: Zwei-Geräte-Test je Regel ohne verbleibende Konflikte; je Konto Karten, Bewertungen, Lernstände und Medien vor und nach dem Umzug gezählt gleich.
- [ ] **R5b – Daten-Hillclimb:** Nach den Regeln aus R1b, Hauptwert ist die Zeit bis zur ersten lernbaren Karte und bis zum vollständigen Bestand; der Start wird mit SQLite erneut gemessen. Hebel: heute Fälliges zuerst, dann der Rest; Portionsgröße, Kompression und Zahl paralleler Anfragen; Indizes erst nach dem Befüllen; SQLite ohne ungenutzte Teile; Suchindex im Hintergrund.
      Ausgangslage: Login bis vollständiger Katalog 15,8 s lokal, 23,3 s mit 50 Mbit/s und 40 ms. Gegen den echten Server messen und prüfen, ob das Produktions-Gateway komprimiert (85 MB JSON).
      **Lernstart direkt nach einem Import (Meldung 25e18651):** sofort sichtbarer Ladezustand, Start aus lokalen Karten, Cloud-Daten danach. Vermutete Ursache: `prepareStudyWindow` wartet bei unvollständigem Katalog auf Katalogseiten aus der Cloud, und `prepareDeckStart` zeigt dabei nichts an. Den Lernstart in `fieldTimings.ts` als Messwert aufnehmen (Ergänzung zu ADR-050). Nachweis: Zeit vom Klick bis zur ersten Karte bei unvollständigem Katalog.

#### Etappe 3: Konto und Tarife

- [ ] **R6 – Kontolöschung und Datenabruf:** Warnung mit Umfang der Löschung, dann Passwort und eine letzte Bestätigung; danach sofort und endgültig, ohne Bedenkzeit. Gelöscht werden Anmeldung, Datenbankzeilen, Medien, lokale Daten und Warteschlangen, auch auf anderen Geräten beim nächsten Kontakt; anonymes Feedback bleibt ([ADR-053](decisions.md#adr-053--erratum-meldungen-kontoneutral-und-nur-anlegbar)). Ein abgebrochener Lauf lässt sich fortsetzen. Vorher bietet die App den Datenabruf an.
      Bekannter Fehler: `private.review_statistics_after_delete` legt in der Löschkaskade noch Statistik für das gelöschte Konto an (Fremdschlüsselfehler).
      Nachweis: Test, der ein Konto mit Bewertungen und Medien vollständig löscht und danach in keiner Tabelle und keinem Bucket etwas findet; [Auth-Abnahme](operations.md#5-auth-abnahme).
- [ ] **R7 – Free, Plus und Pro:** Neuer Einstellungsbereich „Tarif“ mit Umschalter statt Bezahlung, deutlich als Testbetrieb gekennzeichnet; er zeigt Verbrauch und Rest. Der Server zählt je Konto, Funktion und Monat über alle vier KI-Routen; Quiz und Karten aus einer Quelle zählen getrennt. Gezählt werden nur erfolgreiche Ergebnisse. Ist ein Kontingent leer oder eine Funktion nicht enthalten, sagt die App das vor dem Start; Lernen, vorhandene Inhalte und andere KI-Funktionen bleiben nutzbar, auch nach einem Wechsel nach unten. Ergänzt ADR-011 und ändert die Nichtziele im [Produktumfang](specs/produkt.md#umfang).
      Nachweis: Parallele Anfragen überziehen kein Kontingent, und kein Client kann Zähler oder Tarif am Server vorbei ändern.

| Je Monat | Free | Plus | Pro |
| --- | --- | --- | --- |
| Varianten | 300 | 10.000 | 100.000 |
| KI hilft | 50 | 1.000 | 5.000 |
| Zusammenfassungen, jeweils samt Mindmap | 3 | 50 | 200 |
| Quizze | nicht enthalten | 30 | 150 |
| Karten aus einer Quelle (Dokumente) | nicht enthalten | 30 | 150 |
| KI-Kosten bei voller Nutzung (geschätzt) | 0,05 $ | 1,80 $ | 16 $ |

Startwerte für den Testbetrieb; nach vier Wochen an der echten Nutzung prüfen.

#### Etappe 4: Mobil und Apps

- [ ] **R8 – Schmale Ansichten:** Kartenverwaltung (Fragen abgeschnitten, Sortierköpfe 16 px), Prüfungskalender (Einträge unlesbar gekürzt), Karte selbst erstellen (erstes Feld am unteren Bildrand), Heute (Schnellknöpfe 32 px), Lernsitzung (Timer verdrängt den Stapelnamen), Stapelinhalte und Statistik (Reiter abgeschnitten), Import („Datei hier ablegen“ auf Touch), Umschalter (36 statt 44 px). Noch prüfen: Einstellungen, Mindmaps, Zusammenfassungen, aufgedeckte Karten, offene Tastatur. Nachweis: 320 bis 430 px in Light und Dark.
- [ ] **R9 – Android- und iOS-Hülle:** Dieselbe Oberfläche in Capacitor mit SQLite, sicher gespeicherter Anmeldung, Zurück-Geste und Dateiübergabe. ADR-036 anpassen: Großimporte laufen auch auf dem Telefon. Nachweis: Kernabläufe auf zwei Android-Geräten und im iPhone-Simulator.
- [ ] **R10 – Mobil vollständig:** Import bis 800 MB auf dem Gerät. Ein neues Gerät lädt alle Texte, im WLAN die Medien der nächsten Lerntage und ganze Stapel samt Medien auf Knopfdruck. Vom Gerät geplante Lernerinnerungen, kein Server-Push; die Nichtziele im [Produktumfang](specs/produkt.md#umfang) entsprechend fassen. Nachweis: Ankizin-Import auf einem Android-Mittelklassegerät ohne Absturz, gegen das lokale Supabase, solange Production 1 GB Medien fasst.
- [ ] **R11 – Stores:** Impressum und Datenschutzerklärung statt Platzhaltern, Signierung, Testspuren. Zuerst Android; iPhone folgt nach Tests auf zwei bis drei echten Geräten.

Nicht enthalten: echtes Bezahlen, Google- und Apple-Anmeldung, 6-stelliger Code, Community, Server-Push, Anki-Export.

### Laufender KI-Hillclimb

[Ziele und Stoppregeln](ai-eval.md#ziele-und-grenzen), [Messreihen](ai-eval.html) und [Datenschutz](ai-eval.md#ki-eval). [Entscheidungsboard](ai-eval.md#entscheidungsboard) für menschliche Urteile nutzen.

- [ ] **Abstand zum Original festlegen (ohne Kosten):** Je Kartenart an den
      Urteilen des Entscheidungsboards ein gutes und ein zu ähnliches Beispiel
      begründen.
- [ ] **Richter abgleichen:** Neben dem Wortabstand zu Original und Varianten
      (M4/M5) prüfen, ob Satzbau, Lückenmuster oder Optionen die Lösung ohne
      erneutes Lesen erkennen lassen. Sprache, Schwierigkeit und Natürlichkeit
      (M6) getrennt ausweisen. Mit Zustimmung selbst geschriebene Beispiele
      je Kriterium über `<typ>.labels.json` abgleichen. Erst bei verlässlichem
      Urteil zählt die Struktur zum Hauptwert. Dann vorhandene Antworten nach
      ADR-049 neu bewerten statt neu erzeugen; alte Werte sind nicht vergleichbar.
- [ ] **Erste bezahlte Runde, Quiz (37,1 %, Ziel 90 %):** Bei 20 Fragen findet
      die Analyse zu wenige eigenständige Lerninhalte. Aus Trainingsfehlern
      einen Kandidaten ableiten. Bei genug Stoff genau 5, 10 und 20 Fragen
      ohne Dubletten belegen, bei langen Quellen aus Anfang, Mitte und Ende.
- [ ] **Varianten (Ziel 95 %):** Aktuelle Trainingsantworten nach Kategorien
      im Board prüfen, getrennt von alten Luna-Ausgaben und Kandidaten. Je
      Kandidat einen Hebel am Entscheidungsteil messen. Beim Lückentext (92,3 %)
      den Satz um die Lücke neu bauen, bei Auswahl (90 %, drei Fallenfehler)
      Aussagen sinngleich umformulieren, bei Frage/Antwort (96 %) nur bei
      bestätigtem Muster den Blickwinkel wechseln.
- [ ] **Karten ohne sinnvolle Variante (entschieden am 2026-12-21):** Fragen,
      die auf ein Bild verweisen („Was zeigt der Pfeil?“), und Fragen, die ihre
      möglichen Antworten selbst aufzählen („Wal, Fledermaus oder Pinguin?“),
      meldet die KI als nicht umformulierbar. Einfache Fakten und Auswahlkarten
      behalten Varianten. Als eigenen Prompt-Kandidaten messen, mit Fällen für
      beide Ausnahmen und mit kurzen Fakten als Gegenprobe; bei Übernahme die
      [Spec](specs/ki.md#kartenvarianten-erzeugen) ergänzen.
- [ ] **Weitere Runden nur bei Trainingsbefund:** Karten aus einer Quelle
      (77,1 %) und Zusammenfassung (79,2 %) auf mindestens 90 % bringen.
      Bei KI hilft fachliche Fehler (H2) von zwei in 92 im Entscheidungsteil
      auf höchstens zwei je 100 senken. Auswahl und KI hilft breiter beurteilen.
- [ ] **Bei der nächsten passenden Messung:** Rückhalt vom 19.12. für Karten
      aus einer Quelle, Quiz und Zusammenfassung wiederholen. Zehn von 72
      Aufträgen dauerten rund 750 s. Bei vier Kartenaufträgen und zwei
      Zusammenfassungen brachen Anfragen ab. Die vier Quizze meldeten
      keinen gescheiterten Abschnitt und verfehlten Anzahl und Single Choice.
- [ ] **Sobald verfügbar:** Reale PDFs über 20.000 Zeichen mit Karten aus einer
      Quelle und Quiz prüfen.
- [ ] **Modellrunde:** Höchstens zwei Herausforderer je Funktion. Muse Ember
      erst, wenn ein ZDR-Endpunkt den erzwungenen Werkzeugaufruf annimmt.

## Vor Release

### Anmeldung und Kontoverwaltung

- [ ] **Eigener Mailversand:** Bestätigungs- und Passwortmails kommen heute vom eingebauten Supabase-Versand (`noreply@mail.app.supabase.io`, englisch, 2 Mails je Stunde, nicht für den Betrieb gedacht). Vor den ersten fremden Nutzern, spätestens vor R11: eigene Domain, Mailanbieter mit kostenlosem Kontingent als SMTP in Supabase eintragen, deutsche Vorlagen, dann die [Auth-Abnahme](operations.md#5-auth-abnahme) einschließlich „Passwort vergessen“. Am Code ändert sich nichts.
- [ ] **Magic Link:** Gebaut, standardmäßig per Flag aus. Braucht den
      eigenen Mailversand, freigegebene Redirect-Adressen (Produktion,
      Preview) und zusätzlich einen 6-stelligen
      Code zum Eintippen, weil der Link auf Mobilgeräten oft im falschen
      Browser landet.

### Start und große Bestände

- [ ] **Großer Medienimport in privaten Fenstern:** Liegt IndexedDB nur im
      Speicher, bricht der Import großer Medienstapel ab, und die Fehlerbox
      bleibt leer. Nachweis: verständliche Meldung oder erfolgreicher Import
      im privaten Fenster.

### Geräte und Barrierefreiheit

- [ ] [Beta-Abnahme](specs/qualitaet.md#beta-abnahme) der Kernjourneys einschließlich moderierter Tests und Tastaturbedienung abschließen.
- [ ] **Gerätenachweise:** Bildschirmtastatur, Touch, Screenreader,
      Sprachausgabe und 200-%-Browserzoom auf echten Smartphones; dazu die
      Mindmap-Gesten (Doppeltippen, Langdrücken, Zwei-Finger-Zoom, Vollbild)
      auf iOS und Android. Karteneditor: Tag-Eingabe mit Bildschirmtastatur
      (Android schickt die Leertaste oft ohne Tastenereignis), Reiter und
      Flaggenraster bei 200 % Zoom. „KI hilft“: Die Tastatur verdeckt die
      Eingabe im Bottom Sheet nicht.

### Leistung und Lernplanung

- [ ] **Feldwerte von Testgeräten (ADR-050):** Unter Einstellungen → Über uns
      „Leistungsdaten kopieren“ auf mehreren Geräten nach einigen
      Lernsitzungen ausführen und Median und p95 für Start, „Antwort
      anzeigen“, Bewertung und Kartensuche, sobald gemessen auch den
      Lernstart, gegen die Laborwerte in
      [`test-portfolio.md`](test-portfolio.md#performance-gates) halten.

- [ ] **FSRS-7 an Feldwerten prüfen (Agenda 1.10):** Erst ändern, wenn
      echte Antworten es zeigen. Gemessen wird außerhalb der App (6.3): die
      tatsächliche Erinnerung in der Wiederholung gegen die Zielerinnerung
      (Toleranz ±3 Punkte) sowie Log-Loss und RMSE von FSRS-7-Standard gegen
      FSRS-6-Standard und persönlich optimierte Parameter. Ab 1.000
      Wiederholungsantworten mit mindestens einem Tag Abstand in einem Konto;
      vorher dürfen die Anki-Historien des Korpus vormessen. Geändert wird nur
      bei mehr als 3 Punkten Abweichung oder klar besserer Vorhersage.

### Import und Darstellung

- [ ] **Originallayout in der App (ADR-047):** Pokémon-Stapel
      (`fixtures/apkg/corpus/Pokemon_Gen_I_Auszug.apkg`) mit echtem Konto
      importieren, auf einem zweiten Gerät öffnen und offline lernen; Review,
      Editor-Vorschau und Importvorschau in Light und Dark bei 390 und 1440 px.
      Renderer, Sync und Katalog sind automatisiert und visuell belegt, die
      eingeloggte App nicht. Auch einen einfachen Stapel mit eigenem CSS
      prüfen, bei dem Vorder- und Rückseite getrennt wirken (Meldung f3b201d6).

- [ ] **APKG-Korpus:** AnKing und ein echter Lernstand mit Lern-,
      Wiederlern-, ausgesetzten, begrabenen und geflaggten Karten. Ziel:
      mindestens 95 % voll übersetzt, 0 % nicht darstellbar. Prüfung:
      `npm run report:apkg-corpus`.

### Betrieb

- [ ] Vollständige Browserjourney mit 100.000 Karten und Hosted-Kapazität für eine Million Bewertungsereignisse belegen. Die Rohdaten überschritten beim letzten Versuch das Volume. Der tägliche Statistikrollup allein belegt die Kapazität nicht.

- [ ] Alarmempfang belegen.

## Entscheidung erforderlich

### Konten und Tarife der Dienste

Bis zum Release bleiben GitHub, Supabase und Vercel im kostenlosen Tarif und das Repository öffentlich. Zum kommerziellen Start stehen an:

- [ ] **GitHub:** Repository privat stellen. Dafür vorher GitHub Pro buchen und ein CI-Budget setzen (rund 6.000 Minuten im Monat, geschätzt im Dezember 2026); im kostenlosen Tarif entfallen für private Repositories die Pflicht-Checks für `main` und Auto-Merge.
- [ ] **Supabase:** Medien belegen 899 MB von 1 GB (2026-12-22), davon 857 MB ein aktiv gelernter Stapel; Testkonten zu löschen schafft kaum Platz. Bis zum Wechsel laufen Tests mit großen Medien nur lokal. Vorziehen, falls Uploads an der Grenze scheitern.
- [ ] **Vercel:** Hobby erlaubt nur nicht kommerzielle Nutzung und deployt bei privaten Repositories nur Commits des Kontoinhabers.

## Später

Ab „KI“ sind die Themen geparkt.

### Community-Modus

Geteilte Stapel per Link, entschieden am 2026-12-04. Stapel sind privat,
bis ihr Besitzer sie veröffentlicht; Lernstand, Lerneinstellungen und
Lerndaten anderer bleiben unsichtbar. Übernommene Inhalte folgen dem
Reimport-Vertrag. Bewusst nicht: Katalog und Suche, Bewertungen, Profile,
Ranglisten, Admin-Oberfläche, Weiterveröffentlichen übernommener Stapel,
Zusammenarbeit; Zusammenfassungen, Mindmaps und Quizze werden nicht geteilt
(eventuell später als Premium-Funktion).

- [ ] **K1 – Veröffentlichen:** Ein ADR begründet die Ausnahme für private Stapel. Jeder Stapel mit Teilbaum wird als unveränderlicher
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

### KI

- DOCX und PPTX als Quellen für Karten aus einer Quelle (ZIP und XML, ohne neue Abhängigkeit über
  `zipReader.ts` prüfen; Beleg je Folie oder Abschnitt).
- Bilder als Quelle für Karten aus einer Quelle (teurer, eigener Hillclimb); braucht eine Ergänzung
  von ADR-011 (Agenda 3.3, 3.5).
- Kartentext bei der Variantenerzeugung nur einmal laden.
- Varianten mit anderer Kartenform, falls neu gebaute oder gekürzte Sätze nicht reichen: zuerst nur
  Lückentext zu Frage bei unveränderter Antwort; braucht neue Regeln und einen eigenen Eval.
- Echtes Bezahlen für Plus und Pro, im Web und über die Stores.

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

- Serverseitiger APKG-Import, falls der Import auf dem Gerät (R10) scheitert.
- Eigene Domain, spätestens mit dem eigenen Mailversand. Beim Wechsel melden sich alle neu an und laden neu; der Verlust lokaler Browserdaten ist akzeptiert, vorher synchronisieren.
- Abstürze der Apps still protokollieren, ohne Knopf oder Meldung für Nutzer: Fehlertext, Version und Gerätetyp, nie Karteninhalte. Braucht eine Ergänzung zu ADR-050 und einen Satz in der Datenschutzerklärung.
- AMBOSS-Tooltips und das Nachschlagen markierten Texts nur über eine offizielle
  Kooperation oder API; Links im Karteninhalt bleiben.
- Community nach K3: öffentlicher Katalog als weitere Sichtbarkeitsstufe mit
  Suche und Moderation; Änderungsvorschläge an den Autor.
- Systembenachrichtigung am Ende des Lerntimers bei verdecktem Tab.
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
