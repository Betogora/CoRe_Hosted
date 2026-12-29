# Gültige Entscheidungen

[Aufnahmekriterien](README.md#wann-ein-adr-entsteht). Nummern bleiben stabil. Die Begründung steht hier, der aktuelle Vertrag beim jeweiligen Fachthema.

## ADR-011 — Schmale KI-Routen über OpenRouter

Vier authentifizierte Serverrouten begrenzen Zugriff, Kosten und Datenabfluss ohne allgemeine Chat- oder Jobplattform. Quiz und Quellenkarten teilen `source-cards`. Nur bereinigter, erforderlicher Text geht an festgelegte bezahlte OpenRouter-Modelle mit ZDR und Trainingsverbot. Keine Bilder, keine gespeicherten Chats. Ohne Einzelauftrag laufen im geöffneten Tab nur die begrenzte Varianten-Vorausschau und ein kleiner Variantenvorrat je Stapel: Lernen wartet nie auf die KI, deshalb müssen die nächsten Varianten vor dem Lernstart bereitliegen. Das Schlüssellimit schützt das Gesamtbudget, das Kontingent je Konto den Einzelnen (ADR-062).

## ADR-013 — Transiente Lernuhr für echte Accountkarten

Nur echte Kontokarten bilden den tatsächlichen Lernverlauf ab. Daher ist der Zeitversatz flüchtig und berührt keine Betriebszeit. Das Umstellen schreibt nichts, eine Bewertung in der simulierten Zukunft ist dagegen ein echtes synchronisiertes Review.

## ADR-015 — Globale FSRS-Statistik und Anki-Historie

Eine gemeinsame Zeit- und Stapelauswahl macht Aktivität und Gedächtniswerte vergleichbar. Grundlage sind unveränderliche Bewertungsereignisse einschließlich deduplizierter Anki-Historie. Für Gedächtniswerte zählt FSRS statt Ease.

## ADR-018 — Lernprofile als Copy-on-apply-Vorlagen

Eine Live-Vererbung neben gespeicherten Stapelwerten hätte zwei Wahrheiten. Anwenden kopiert die Vorgaben mit Herkunftsversion. Erst erneutes Anwenden ändert bestehende Stapel.

## ADR-019 — Easy Days als globaler Wochenrhythmus

Die verfügbare Zeit gilt für das ganze Konto. Eine Verschiebung innerhalb der FSRS-Fuzz-Spanne vermeidet eine zweite Intervallformel und lässt die Gedächtniswerte unverändert.

## ADR-032 — Inhaltsmodell: Note und Card

Ein Inhalt kann mehrere unabhängig lernbare Abfragen erzeugen. Eine gemeinsame Note vermeidet divergierende Inhaltskopien. Jede Card besitzt Stapel, Lernstand und Varianten. Änderungen müssen die Identität erhaltener Karten bewahren.

## ADR-034 — Persistenz, Web-Replica und Sync

Supabase bleibt kanonisch, weil lokaler Speicher verloren gehen kann. Eine begrenzte lokale Replik mit inkrementellem Abgleich hält Start und Lernen unabhängig von der Kontogröße. Vor dem ersten externen Release sind ersatzlose Resets zulässig. Gleichzeitige Änderungen führt ADR-060 zusammen. Die Domänenlogik bleibt browserunabhängig; Web und App teilen Tabellen und Abfragen, nur die SQLite-Anbindung ist je Plattform eigen (ADR-036). Nach dem ersten externen Release ist ein ersatzloser Reset unzulässig. Supabase bleibt Plattform, solange Replica-RPCs p95 ≤ 1 s, Fehlerrate ≤ 0,1 %, Cursor-Lag < 5 s und der 100k-/1m-Zieltest bei doppelter Last ≤ 70 % DB-CPU und Pool halten und Kosten sowie Regionsanforderungen passen; bei wiederholtem Bruch zuerst Indizes, Query-Plan, RPC und Compute, danach ein eigener Sync-Dienst vor demselben Postgres, kein sofortiger Datenbankwechsel.

Die Replik liegt auch im Web in SQLite (WASM auf OPFS, im Worker) statt in IndexedDB. Mit 50.000 Karten schreibt es den Erstabgleich in Chrome, Safari, Android-Emulator und iPhone-Simulator mindestens 6-mal schneller und Aktionen auf 1.000 Karten 4- bis 11-mal schneller. Startzähler werden mitgeschrieben statt gezählt. Stapel, Zähler und Outbox spiegelt der Hauptthread im Speicher, damit eine Antwort sofort sichtbar ist; scheitert ihr Speichern an vollem Speicher, bleibt sie dort, wird erneut versucht und trotzdem gesendet. Medien und Lerndokumente bleiben in IndexedDB.

Mehrere Tabs teilen die Datei über `OPFSCoopSyncVFS` (`@journeyapps/wa-sqlite`); das offizielle `opfs-sahpool` sperrt jeden zweiten Tab. Nach jeder Schreibung meldet ein Tab den anderen seine Änderung, nur einer synchronisiert zugleich, und ein verborgener Tab gibt die Datei nach jedem Aufruf frei. Ohne OPFS (private Safari-Fenster) liegt dieselbe Datenbank in IndexedDB. Unverändert übersieht dieses VFS das Rollback-Journal eines Tabs, der mitten in einer großen Transaktion endet, und beschädigt die Datenbank: `jAccess` muss die aktuelle Größe der Journaldatei prüfen. Gesucht wird weiter im Speicherindex, den SQLite füllt; FTS5 mit Trigrammen ist bei breiten Treffern langsamer.

## ADR-035 — APKG-Kompatibilitätsmatrix als Abnahmevertrag

Einzelne Testpakete übersehen Wechselwirkungen von Format, Medien und Lernstand. Eine erzeugte Matrix mit maschinenlesbaren Erwartungen und ein lokaler Realwelt-Korpus ergänzen sich. Anki-Bibliotheken dienen ausschließlich der Fixture-Erzeugung. Bekannte Lücken stehen als offene Erwartungen in der Matrix. Ein Übersetzer ist erst mit grüner Matrixzeile fertig. Realwelt-Stapel bleiben lokal.

## ADR-036 — Native App als lokale Vollreplik mit Capacitor

Vollständiges Offline-Lernen auf Android und iOS leistet eine Capacitor-App mit derselben Oberfläche und demselben Umfang wie im schmalen Browser, Großimporte eingeschlossen. Supabase bleibt kanonisch. Daher Domänenlogik browserunabhängig, Kartenmodell relational abbildbar und Darstellung skriptfrei halten.

Die Webseiten liegen in der App und starten ohne Netz; eine Hülle, die nur die Website öffnet, könnte das nicht. SQLite bleibt die Web-Fassung (ADR-034): Im WebView misst sie sich wie im Browser, eine native Anbindung wäre eine zweite Datenschicht. `@capacitor/core` und `@capacitor/android` sind die Hülle, `@capacitor/app` liefert die Zurück-Taste. Anmeldung, Dateien, Benachrichtigungen und Anzeigen außerhalb der App übernehmen kleine eigene Plugins: Die Sitzung liegt mit einem Schlüssel aus dem Android-Keystore verschlüsselt und wandert in keine Gerätesicherung; ein fremdes Plugin sähe das Sitzungstoken. Benachrichtigungen mit Knöpfen, die ohne die App wirken, kann `@capacitor/local-notifications` nicht. Text aus anderen Apps nimmt ein eigenes Fenster mit einer kleinen Seite an, die weder Anmeldung noch Datenbank öffnet; die Karte entsteht erst in der App. Widgets und Benachrichtigungen zeigen nur Zahlen, Worte und den Stapelnamen, nie Kartentext; gerechnet wird allein in der Webschicht. Links aus E-Mails führen auf die Website, bis die Signatur für App-Links feststeht.

## ADR-038 — Anmeldung und Sitzungsstart

Ein lokaler Passwortprüfer würde eine zweite Identität schaffen. Nur Supabase authentifiziert. Die gespeicherte Sitzung erlaubt einen schnellen Start mit paralleler Bestätigung. Bis dahin nur serverseitig autorisierte Abrufe, bei Ablehnung zurück zur Anmeldung. Magic Link bleibt bis zur Freigabe deaktiviert.

## ADR-039 — CoRe-Modus An/Aus und Variantenkette

Ein Schalter je Stapel ersetzt mehrdeutige Betriebsarten. Eine gemeinsame Freigabe begrenzt Varianten auf gefestigtes Wissen. Nach einem Fehler prüft das Original, ob der Inhalt selbst noch sitzt.

## ADR-041 — Stapelhierarchie und Stapelsammlung

Ein Ebenenlimit zerstört beim Import echte Elternbeziehungen. Stapel bleiben über beliebige Tiefe erhalten. Verschieben hängt den gesamten Teilbaum direkt unter das Ziel. Die Einrückung darf die Hierarchie optisch begrenzen.

## ADR-042 — Globaler Prüfungsplaner mit gemeinsamer Kontaktplanung

Prüfungen teilen Karten und Lernzeit. Eine deterministische Planung im Kontoprofil verteilt Kontakte mit dem echten Scheduler, ohne Stapelwerte zu überschreiben oder alle Kartenkörper zu laden. Neuplanung braucht Netz, offline gelten die letzten Tagesziele.

## ADR-043 — Zusammenfassungen und Mindmaps als versionierte Online-Dokumente

Rein lokale Dokumente gingen bei Gerätewechsel verloren. Zusammenfassungen, Mindmaps und Quizze liegen deshalb als validierte, versionierte Dokumente mit Datenbankrevision im Konto. Die [Konfliktregeln](architecture.md#ki-und-lerninhalte) unterscheiden sich je Dokumentart.

## ADR-044 — FSRS-7-Scheduler und Reife aus der Haltbarkeit

Bewertungszahlen allein ignorieren Zeit und Gedächtnis. Ein gemeinsamer FSRS-7-Scheduler mit Standardparametern und stapelspezifischer Zielerinnerung liefert die Haltbarkeit für Reife, Statistik, Planung und Varianten. Persönliche Parameter brauchen einen Vorhersagenachweis.

## ADR-045 — Tags, Flaggen und Lernbremse ankitreu speichern

Tags dürfen weder Inhaltsänderungen vortäuschen noch beim Reimport verloren gehen. Deshalb bleiben Anki-Semantik und Rohwerte erhalten. Der Abgleich nutzt den letzten Import als dritte Vergleichsbasis. Flaggennamen fehlen im APKG.

## ADR-047 — Originallayout importierter Karten

Feldrollen allein verlieren die Struktur individueller Vorlagen. Geeignete generisch übersetzte Inhalte nutzen deshalb ihr eigenes CSS im bestehenden isolierten Rahmen. Vorlagen mit Scripts folgen ADR-064.

Unverändert wirken viele Vorlagen fremd und sind klein oder kontrastarm; ganz im CoRe-Design verlieren sie, was ihr Autor damit zeigt. CoRe mischt deshalb automatisch: Alltagsschriften, Größen, Abstände, Bedienelemente und zu schwache Kontraste folgen CoRe. Was der Autor sichtbar gewählt hat (Farbtöne, Kästen, besondere Schriften, Reihenfolge, Hervorhebungen), bleibt, ebenso jede Funktion; im Zweifel ändert CoRe nichts. Text, den der Autor versteckt, bleibt versteckt. Es gibt keinen Umschalter und keine Regel nach Stapelnamen. Die [Darstellungsregeln](specs/kartenmodell.md#kartendarstellung) gelten geräteübergreifend.

## ADR-048 — Kartensuche lokal über den vollständigen Katalog

Netzlaufzeit verhindert schnelle interaktive Suche. Gesucht wird deshalb nur lokal in einem Speicherindex über den Katalog. Eine zweite Suche in der Cloud für den unvollständigen Katalog entfiel (ADR-060): Sie musste jede Suchregel doppelt führen, und das Verzeichnis ist nach Sekunden vollständig. Die Dublettensuche braucht den vollständigen Katalog. Feldtexte werden pro Inhalt übertragen, damit Bewertungen sie nicht erneut laden.

`prop:r` (Abrufwahrscheinlichkeit) entfällt, weil sie sich mit der Uhrzeit ändert; `is:buried` umfasst nur manuell zurückgestellte Karten, weil zurückgestellte Geschwister erst beim Aufbau der Sitzung entstehen. `npm run benchmark:search` hält das Budget fest (p95 höchstens 100 ms, erste Suche höchstens 250 ms bei 50.000 Karten).
## ADR-049 — KI-Änderungen nur mit Eval-Nachweis

Einzelne Chatbeispiele belegen keine Verbesserung. Änderungen an Prompt, Werkzeugschema, Reasoning, Ausgabegrenzen oder Modell erfordern einen reproduzierbaren Vergleich pro Anfragetyp nach dem [Eval-Vertrag](ai-eval.md). Jede Übernahme erhöht die Promptversion. Bezahlte Läufe bleiben manuell und budgetiert. Echte Stapel und Rohdaten bleiben lokal.

## ADR-050 — Leistungsdaten nur lokal

Gerätewerte sollen Laborbefunde ergänzen, ohne Telemetrie oder eine weitere personenbezogene Datenbank. Nur Tag und Dauer je Messgröße bleiben lokal pro Konto; gemessen werden Startphasen, Lernstart, Antwort, Bewertung und Suche. Lernende geben eine Zusammenfassung selbst weiter.

## ADR-051 — Acht Regeln der Designsprache und eine gemeinsame Mittelschicht

Gemeinsame ToolBox-Tokens allein verhinderten keine divergierenden Ansichten. Deshalb verwenden alle Screens die gemeinsame Mittelschicht und lokale Manrope-Schriften. Die [UI-Referenz](../apps/web/src/ui/README.md) und der [Katalog](ui-elements.html) führen die Gestaltungsregeln und Bausteine.

## ADR-052 — Navigationskopf: Top-Bar und Pillen, Menü, Ausblenden ohne Neulayout

Animierte Höhe, Abstände und Rahmen erzwingen Layoutarbeit auf der ganzen Seite. Die Navigation wechselt sofort auf die Zielhöhe und animiert nur Ausschnitt, Verschiebung und Deckkraft. Bei Änderungen dürfen nicht mehr Layoutdurchläufe als ohne Animation anfallen. Angeheftete Elemente folgen dem Kopfversatz.

## ADR-053 — Erratum-Meldungen kontoneutral und nur anlegbar

Meldungen liegen in einer gemeinsamen Tabelle `erratum_reports` ohne Konto-Spalte und ohne Fremdschlüssel; Stapel-, Karten- und Inhalts-IDs stehen nur als Text im Kontext. Angemeldete Konten dürfen nur anlegen, Zeitpunkt und Status setzt die Datenbank. Lesen, Status setzen und Löschen geschieht nur durch den Betreiber per Supabase-CLI. Meldungen haben keine Frist und keine Art (`kind` ist immer `feedback`); eine Meldung markiert höchstens eine Box, wer mehr melden will, sendet eine weitere. Bewusst nicht: Bild, Freihand, Schwärzen, Video, Klickverläufe, Konsolen- und Netzwerkprotokolle; „Meine Meldungen“, Bearbeiten nach dem Senden, Antworten, Benachrichtigungen; automatische Umsetzung, To-do-Erzeugung.

Der Betreiber liest den gemeldeten Ansichtsinhalt, aber keine Feldwerte: Eingabe- und Textfelder stehen nur mit ihrer Länge darin, Passwortfelder werden nie gelesen. Was die Ansicht als Text zeigt, steht darin, auch Karten, Editorflächen, eine aufgedeckte getippte Antwort oder ein gewähltes Datum. Meldungen bleiben nach einer Kontolöschung erhalten und lassen sich keinem Konto zuordnen, auch nicht für Auskunft oder Löschung. Ohne Kontobezug lässt sich die Zahl der Meldungen je Konto nicht begrenzen, nur die Größe je Meldung. Ein erneutes Senden derselben Meldungs-ID scheitert als Duplikat und gilt im Client als gesendet. Die noch ausstehende Datenschutzerklärung muss beides nennen.

## ADR-054 — React-API im Browser auf Preact

Die React-API bleibt erhalten. Das kleinere Browserpaket rechtfertigt Preact über das Vite-Preset. Node-Skripte und Modultests bleiben bei React, deshalb muss die Kompatibilität auch im Browser geprüft werden.

## ADR-055 — Katalog aus Karten und Inhalten statt eigener Projektion

Eigene Projektionen für Katalog und Suchtext duplizierten Inhalte und verteuerten Schreibvorgänge. Der Cloud-Katalog liest Karten und Notizen per Änderungszeiger. Mengenbasierte Trigger pflegen abgeleitete Varianten- und Bewertungswerte.

## ADR-056 — Konto-IDs als UUID

Alle Kontoentitäten, Geräte und Lerndokumente tragen `uuid`. Neue IDs erzeugt der Client als UUIDv7 (zeitlich geordnet); IDs, die bei jedem Import gleich ausfallen müssen (Anki-Revlog-Ereignisse, Beispielstapel), sind UUIDv5 eines Namens in einem festen Namensraum. Frühere Text-IDs wurden einmalig auf die UUIDv5 ihres Texts abgebildet; Anki-IDs und Übersetzer-IDs bleiben Text.

Die Abbildung ist ohne Tabelle wiederholbar: Ein Reimport findet die früher importierten Revlog-Ereignisse wieder. Medienpfade (`<userId>/<sha1>`) bleiben gültig. Alte Direktlinks zeigen „nicht mehr verfügbar“.

## ADR-057 — Outbox als Verweis, Sync in Mengen

Eine `entity-mutation` nennt Tabelle, ID, Basisrevision, die ersetzten Werte (ADR-060) und bei Löschungen den Zeitpunkt; gesendet wird der Wert der Replik zum Sendezeitpunkt, die Replik behält Zeilen mit ausstehender Änderung. Je Entität bleibt eine Mutation mit der Basisrevision der ersten ungesendeten; bestätigt die Cloud eine gerade gesendete Vorgängerin, übernimmt die Nachfolgerin deren Revision. Ein Insert, dessen Zeile dasselbe Gerät schon schrieb, gilt als verlorene Antwort und wird Update; sonst zählt allein die Basisrevision, denn Bewertungen setzen das Gerät, ohne die Revision zu erhöhen. `apply_entity_mutations` schreibt Seiten einer Tabelle (bis 1.000 Zeilen und 512 KiB, weil der Browser eine Seite in einem Task serialisiert) in einer Transaktion und prüft jede Zeile gegen ihre Basisrevision; das Ergebnis nennt je Zeile geschrieben, schon vorhanden, inzwischen geändert oder später erneut. `record_reviews_atomic` bündelt Bewertungen über `record_review_atomic`. Weist die Datenbank eine Seite ab, halbiert der Client sie, bis die abgewiesene Zeile allein steht. Die Reihenfolge ergibt sich aus Klassen (Profil, Eltern vor Kindern, Löschungen umgekehrt, Rest in Eingangsfolge) statt aus einer Sortierung.

Eine Massenaktion auf 1.000 Einträge braucht zwei bis drei Anfragen. Eine inzwischen geänderte Zeile hält ihre Nachbarn nicht auf. Jeder Neuaufbau der Replik muss die Zeilen ausstehender Mutationen behalten. Ist die Zeile einer ausstehenden Mutation verschwunden, gibt es nichts mehr zu senden.

## ADR-058 — Datenarbeit im Hauptthread in Scheiben statt im Worker

Datenbank und Suche laufen im Datenbank-Worker, weil SQLite dort ohnehin liegt (ADR-034). Für Sync-Prüfung und Prüfungsprognose würde ein Worker nur Datenübergaben und einen zweiten Zustand erfordern; sie teilen die Arbeit mit einem Richtwert von 20 ms auf. Einen weiteren Worker erst erwägen, wenn die Aufteilung das Ziel verfehlt.

## ADR-059 — Monorepo mit Node-Importpfaden statt Workspaces

Web-App, Lernregeln und Datenzugriff liegen in getrennten Ordnern mit einem gemeinsamen `package.json`; `imports` darin löst `#core/…` und `#data/…` in Node, TypeScript, Vite und Playwright ohne Zusatzwerkzeug auf. npm-Workspaces legen Verknüpfungen in `node_modules` an. Worktrees dürfen diesen Ordner mit dem Haupt-Checkout teilen und würden dann dessen Pakete statt der eigenen laden.

Alle Pakete teilen Abhängigkeiten und Versionen. Die Grenzen sichert deshalb `verifyModuleBoundaries.ts`, nicht der Paketmanager. Vercel übersetzt Funktionsdateien einzeln und passt Importpfade nicht an; ihre Kette bleibt relativ mit `.js`. Workspaces erst erwägen, wenn ein Paket eigene Versionen einer Abhängigkeit braucht.

## ADR-060 — Änderungen zweier Geräte zusammenführen

Bisher galt jede gleichzeitige Änderung derselben Zeile als Konflikt, auch wenn ein Gerät nur die Flagge und das andere einen Text geändert hatte. Ein Konto sammelte nach gelöschten Importen 537 offene Fragen. Gefragt wird jetzt nur noch, wo Menschen entscheiden müssen: wenn derselbe Text zweimal anders lautet. Die Regeln stehen in der [Produktspezifikation](specs/sync.md#sync-und-konflikte).

- **Zusammenführen auf dem Gerät:** Die Outbox merkt sich je Änderung die ersetzten Werte. Die Cloud weist eine Zeile mit älterer Basisrevision ab und gibt ihre Fassung zurück; das Gerät vergleicht drei Stände je Feld und sendet das Ergebnis neu. So kennt nur `coreModel/merge.ts` die Regeln, auch für die späteren Apps; SQL vergleicht nur Revisionen.
- **Löschen nur, was das Gerät kannte:** `delete_account_entities` nimmt den Cursor des Geräts entgegen und lässt Zeilen stehen, die seitdem bearbeitet wurden (`revised_change_id`). Eine spätere Bearbeitung holt ihren Inhalt samt Stapeln und Karten zurück. Reine Bewertungen retten einen gelöschten Inhalt nicht.
- **Beiseitegelegter Text:** `sync_conflicts` hält je Feld die Fassung, die nicht gilt. Sie zählt als Bearbeitung, damit kein Gerät einen Inhalt löscht, ohne sie gesehen zu haben.
- **Versionierte Schnittstelle:** Jede Anfrage nennt `x-core-api`. Eine Prüfung vor jeder Anfrage weist ältere Apps mit `PT426` und verständlicher Meldung ab. Die Version steigt, sobald ältere Apps Daten falsch schreiben würden.
- **Ein Anfangsschema:** 22 Migrationen wurden zu einer. Vor dem ersten externen Release genügt ein einmaliger Umzug der bestehenden Konten außerhalb des Repositorys.

Verworfen: Zusammenführen in SQL (doppelte Regeln, schwer zu testen) und CRDTs (Textverschmelzung Zeichen für Zeichen erzeugt bei Karteikarten Texte, die niemand geschrieben hat).

## ADR-061 — Konto löscht sich selbst in der Datenbank

Ein Konto löscht die App in zwei Schritten: erst alle Dateien über die Storage-API, dann mit `delete_own_account` die Zeile in `auth.users`, an der jede Tabelle hängt. Die Funktion nimmt keine Kennung entgegen, verlangt eine Anmeldung aus den letzten fünf Minuten und weigert sich, solange Dateien übrig sind; bis dahin bleibt das Konto benutzbar, ein abgebrochener Lauf beginnt einfach neu. Sie, `account_exists` und die Kontingentfunktionen (ADR-062) sind die einzigen öffentlichen Funktionen mit erhöhten Rechten. Ein eigener Server-Endpunkt mit Admin-Schlüssel entfällt: Er brächte einen Schlüssel für alle Konten in eine weitere Umgebung.

Ein Token gilt nach der Löschung noch bis zu einer Stunde; die Fremdschlüssel verhindern neue Zeilen, die Einfügeregeln der Buckets neue Dateien. `account_exists` beantwortet auch ohne Anmeldung, ob eine ID vergeben ist, damit andere Geräte ihre Kopie löschen können. IDs sind zufällig und nicht öffentlich, deshalb verrät das nichts über Personen.

Jedes Gerät räumt selbst auf, auch das löschende: Sobald die Anmeldung erscheint, fragt es für jede Kontodatei, ob es das Konto noch gibt, und entfernt sonst Kartenspeicher, Medien, Lerninhalte, Warteschlangen und gespeicherte Sitzung. Die Kontodatei geht zuletzt; ein unterbrochener Lauf beginnt damit beim nächsten Mal neu. Ohne eindeutige Antwort der Cloud bleibt alles liegen. Ist auf einem geteilten Gerät ständig ein anderes Konto angemeldet, bleibt die Kopie bis zu dessen Abmeldung.

## ADR-062 — KI-Kontingente zählt die Datenbank

Die KI-Routen laufen in mehreren Instanzen ohne gemeinsamen Speicher; deshalb zählt die Datenbank je Konto, Funktion und Kalendermonat (UTC). Eine Route belegt vor der Anfrage an den Anbieter einen Platz und meldet danach das Ergebnis. Belegte Plätze zählen gegen die Grenze, damit parallele Anfragen sie nicht überziehen; verbraucht ist ein Platz erst mit einem Ergebnis. Stirbt eine Route, wird ihr Platz nach fünf Minuten frei. Bricht die Person ab, endet auch die Anfrage an den Anbieter, und nichts zählt.

Ein Quiz und Karten aus einer Quelle bestehen aus vielen Anfragen. Sie tragen eine gemeinsame Auftrags-ID des Browsers und zählen einmal, mit den ersten Karten. Der Preis: Ein manipulierter Client kann in einem Auftrag bis zu 1.000 Anfragen bündeln. Damit Fehlversuche und Vorarbeiten ohne Ergebnis nicht unbegrenzt Kosten verursachen, darf ein Konto je Monat höchstens fünfmal so viele Aufträge beginnen, wie sein Kontingent Ergebnisse erlaubt. Verwirft erst der Browser ein Ergebnis, etwa eine schon vorhandene Variante, hat die Route es bereits gezählt.

Zähler und Tarif liegen in Tabellen, die über die Schnittstelle nicht erreichbar sind. Belegen und Melden verlangt zwei Nachweise zugleich: das Token der Person und einen Schlüssel, den nur die Routen kennen (`CORE_SERVER_KEY`; die Datenbank speichert seinen Hash). Allein öffnet er nichts, anders als ein Admin-Schlüssel, der alle Konten öffnen würde. Im Testbetrieb wählt jedes Konto seinen Tarif selbst.

## ADR-063 — Anki-Datenbank lesen in Rust, übersetzen in TypeScript

Der Import großer Pakete kostete im Browser vor allem drei Dinge: Übersetzen in einem Thread, tausende kleine Dateizugriffe und das Speichern. Der frühere SQLite-Leser in TypeScript machte nur rund 5 % aus.

- **In Rust liegt**, was Bytes verarbeitet: Zstandard, SQLite-Seiten und Records, die Zuordnung von Karten und Bewertungen zu ihren Notizen und die Ausgabe in Blöcken. Erst diese Blöcke erlauben es, in mehreren Threads zu übersetzen, ohne die Datenbank zu kopieren.
- **In TypeScript bleiben** Bereinigung und Übersetzungsregeln. Anzeige, Editor und Neuübersetzung nutzen dieselben Funktionen; eine zweite Fassung in Rust müsste jede Regeländerung doppelt nachvollziehen, und Abweichungen wären Sicherheitslücken. Deflate, SHA-1 und das Packen der Teile erledigt der Browser nativ.
- **Ein Weg:** Der TypeScript-Leser und `fzstd` sind entfallen. Fehlt WebAssembly, scheitert der Import sichtbar; der Kartenspeicher braucht es ohnehin.
- **Eingecheckte Binärdatei:** CI und Vercel haben kein Rust. `npm run wasm:build` erzeugt `ankiCollectionBinary.ts` mit einer Prüfsumme der Rust-Quellen, die ein Test vergleicht. Das Modul lädt erst mit dem Import-Worker. Als Text in einer TypeScript-Datei funktioniert es in Browser, Node und einer WebView gleich.
- **Abhängigkeit:** `ruzstd` (MIT) entpackt Zstandard ohne C-Code. Sonst nutzt das Crate nur die Standardbibliothek; Ankis Rust-Code (AGPL) ist weder kopiert noch nacherzählt.

Eine Content-Security-Policy muss wie für den Kartenspeicher `wasm-unsafe-eval` erlauben. Startet ein Browser keine Worker aus Workern oder hat das Gerät wenige Kerne, übersetzt der Import-Worker selbst. Das Crate kennt weder Browser noch JavaScript-Objekte und eignet sich so auch für den Import auf dem Telefon.

## ADR-064 — Karten-Scripts in einem Interpreter ohne Außenwelt

Viele Vorlagen bauen ihre Karte erst mit einem Script auf. Ohne es fehlen Inhalte oder steht die Lösung offen da. Fremder Code darf aber nur laufen, wenn er nichts Unerwünschtes tun kann und immer dasselbe Ergebnis liefert. Verbote genügen dafür nicht: Ein Browser-Rahmen mit erlaubten Scripts hält WebKit bei einer Endlosschleife an und lässt in Chromium WebRTC als Weg nach außen offen.

Deshalb läuft das Script in einem eigenen JavaScript-Interpreter (QuickJS-ng 0.18, MIT) als WebAssembly-Modul in einem Worker, gegen ein nachgebildetes Dokument. Das Modul hat keine Importe: Es kann Text annehmen und Text zurückgeben, sonst nichts. Heraus kommt HTML, das durch Bereinigung und scriptfreien Rahmen geht wie jedes Feld.

- **Zählwerk:** Ein Umbau des übersetzten Moduls (`harden.ts`) zieht an jeder Schleife, jedem Aufruf und jeder Blockkopie von einem Budget ab. Damit enden auch reguläre Ausdrücke und eingebaute Funktionen, die eine Zählung im Interpreter nicht sähe. Ein übergelaufener Aufrufstapel beendet den Lauf genauso, auch hinter einem `catch`. `inspectEngine` prüft die fertige Datei unabhängig vom Umbau.
- **Gleiches Ergebnis:** Uhr, Sprache, Fenstergröße und Zufall sind fest. Textvergleiche und Zahlenformate gibt es nur für Deutsch und Englisch, in allen Browsern gleich nachgerechnet; andere Sprachen und Optionen beenden den Lauf. Der Startwert des Zufalls ist die Karten-ID mit der Zahl ihrer Antworten: Er gilt für jede Seite von vorn, weil viele Rückseiten das Script der Vorderseite wiederholen: Beide Seiten einer Anzeige passen zusammen, Neuladen ändert nichts, und die nächste Wiederholung mischt neu, damit sich die Position der Lösung nicht einprägt.
- **Vorderseite zuerst:** Der Interpreter bekommt die Rückseite erst, wenn das Ergebnis der Vorderseite fertig ist. Verstecken genügt nicht: Ein Script kann jede eingebaute Methode ersetzen und dort mithören.
- **Begrenzte Ausgabe:** Was herauskommt, bearbeitet der Hauptthread ohne Zählwerk. Er nimmt deshalb nur Text und vollständige Tags an, höchstens 2 MB und 40.000 Tags je Seite und 500 Formeln; die größte gemessene echte Karte hat 1.520 Elemente.
- **Positivliste:** Fragt ein Script nach etwas, das nicht nachgebildet ist (etwa Maße, Zeichenflächen, eingebettete Seiten, die Stelle eines Klicks), endet der Lauf, auch hinter einem `catch`. Dasselbe gilt für eine Datei, die im Paket lag und nicht mitkam: Der Import hält je Notiztyp fest, welche solchen Dateien das Paket enthielt; bringt ein weiteres Paket denselben Notiztyp, gelten beide Listen zusammen. Ohne vollständige Liste (ältere Importe) endet jede Karte, die eine fehlende Datei verlangt; ebenso eine, deren Script den Namen einer fehlenden Datei selbst zusammensetzt. Die Karte erscheint dann ohne Scripts, nie halb.
- **Kartenzeit:** Gezeigt wird der Stand nach einer Sekunde. Der Interpreter schaut auf einer Kopie seines Speichers bis zu einer Minute voraus, sonst fehlte still, was eine Vorlage verzögert zeigt. Hinten gilt der spätere Stand, wenn er zu dem Gezeigten nur etwas hinzufügt; sonst und vorn immer bleibt es beim ersten, mit Hinweis: Ob das Spätere die Lösung ist, lässt sich nicht erkennen, sie kann auch durch eine Farbe oder Höhe erscheinen. Zeitgeber der Vorderseite laufen nach dem Umdrehen weiter wie in Anki. Enthält die Rückseite dieselben Scripts, startet sie sie neu; weiter läuft dann nur, was vorn noch nichts zu schreiben fand, sonst stünde alles doppelt da. Je Kette oder Intervall laufen höchstens 1.000 Durchläufe, sonst verbrauchte eine endlose Bewegung alle Schritte. Uhren bleiben leer, weil eine stehende Uhr eine falsche Restzeit zeigte; standen Wörter an ihrer Stelle oder daneben eine Zahl, die sich binnen einer Minute nicht ändert, sagt das der Hinweis. Eine CSS-Überblendung, die auf der Vorderseite verzögert beginnt, lange dauert oder ihre Zeit nicht offen nennt, beendet den Lauf; ändert sich nur eine Breite, dann, wenn das Element etwas enthält oder über anderem liegen kann: Der Balken eines Countdowns ist leer und verdeckt nichts, auch nicht als dünner Streifen am oberen Rand.
- **Links mit Kartentext** öffnen erst nach einer Rückfrage mit der vollen Adresse, denn die Vorlage bestimmt, was darin mitgeht. Als harmlos gilt nur eine Adresse, die so in Vorlage oder Feld steht. Unter mehreren festen Links kann ein Script weiterhin je nach Karte einen auswählen; das verrät höchstens, welcher es war. Ohne laufendes Script öffnet jeder Link direkt, wie in Anki.
- **Bedienung:** Ein Klick wird nicht im Rahmen verarbeitet, sondern im Interpreter mit allen früheren Klicks. Weil WebKit in einem Rahmen ohne `allow-scripts` gar keine Ereignisse meldet, liegen über den klickbaren Stellen unsichtbare Knöpfe der App; der Rahmen wird dafür nicht gelockert. Sie enden am Rand des Rahmens, damit keine Karte Bedienelemente der App verdeckt.
- **Fortsetzen statt Neuabspielen:** Ein Klick macht mit einer Kopie des Speichers weiter, den der letzte hinterlassen hat; sonst kostete jeder Klick die ganze Karte und jeder weitere mehr. Eine solche Kopie gilt nur für genau dieselbe Eingabe (beide Seiten, Startwert, Dateien, Medien) mit genau denselben früheren Klicks, verglichen als ganzer Text. Sie ist damit nur eine Abkürzung zu dem Stand, den ein Neuabspielen Byte für Byte ergäbe, und trägt nichts zu einer anderen Karte oder Anzeige. Die Kopie der Vorderseite entsteht vor der Vorausschau und bevor die Rückseite in den Interpreter kommt. Die verbrauchten Schritte zählen über alle Klicks weiter, ein abgelehnter Klick ändert die Kopie nicht. Kopien liegen nur im Arbeitsspeicher des Workers, zusammen höchstens 48 MB; reicht das nicht, wird neu abgespielt.

Auch ohne Script kann eine Karte den Browser anhalten: Jede weitere Ebene verschachtelter Raster, Spalten oder senkrechter Flexkästen verdoppelt in WebKit die Rechenzeit, und sehr tiefe Verschachtelung lässt Chromium abstürzen. `limitNesting` (`frameNesting.ts`) stellt deshalb jeden Rahmen ab der neunten solchen Ebene auf einfache Blöcke um, ab der fünften bei über 1.000 und ab der dritten bei über 10.000 Elementen, und hebt alles unter Tiefe 100 an (40 über 200 Elementen oder 5.000 Zeichen, 20 über 10.000 oder 50.000, weil WebKit je Zeile alle Ebenen durchgeht). Welche Kästen das CSS trifft, wird im Zweifel zu weit gelesen. Echte Karten kommen im Korpus auf höchstens 3 Ebenen und Tiefe 36.

Verglichen wurden `quickjs-emscripten` und `quickjs-wasi` (fertige Module mit Importen, die erst Hostcode begrenzt) und Boa in Rust (größer, reguläre Ausdrücke ohne Zählung). Der eigene Bau aus QuickJS-ng ist die einzige Variante ohne Importe und mit lückenlosem Zählwerk; der Preis ist eine eingecheckte Binärdatei, die `npm run engine:build` aus gepinnten Quellen erzeugt. jQuery steckt im nachgebildeten Dokument, weil Ankis Kartenfenster es mitbringt.

Offen bleibt das Vertrauen in die WebAssembly-Sandbox des Browsers. Ein Fehler im Interpreter selbst erreicht nur dessen eigenen Speicher; danach schützen Bereinigung, die CSP `default-src 'none'` und das Beenden des Workers.

## ADR-065 — Webinhalte als Link, Warnbilder unscharf, Überschriften des Autors

Entscheidung des Nutzers vom 25.12.2026 zu importierten Karten.

- **Webinhalte werden Links.** Ein eingebetteter Rahmen lädt von selbst und erfährt, wer wann welche Karte lernt; ihn wegzulassen verschweigt Lerninhalt. `embeddedPages.ts` setzt deshalb an seine Stelle einen Link, ohne Vorschaubild und ohne Anfrage. Die Bereinigung wandelt um, damit Import, Editor und Anzeige dasselbe zeigen. Als Text eingefügter Einbettungscode wird nur bei YouTube ein Link: Anderer Code kann das sein, was die Karte lehrt. Ein Karten-Script findet den Rahmen noch vor, denn einen Link an seiner Stelle könnte es still übergehen; ersetzt wird erst danach. Greift es in die Seite hinein, wartet es auf Nachrichten oder ändert es die Adresse, endet der Lauf. Ein Rahmen, den die Karte verbirgt, ergibt keinen Link; auf seine Nachrichten zu warten beendet den Lauf ebenso, denn auch er kann Inhalt liefern.
- **Warnbilder bleiben bis zum Antippen unscharf**, wenn die Vorlage `.blur` wirklich als Unschärfe eines Bilds definiert. Die Klasse allein genügt nicht, weil sie anderswo etwas anderes heißt; nur wenn die Vorlage nicht zu lesen ist, bleibt das Bild vorsorglich unscharf. Im Karten-HTML steht nur, dass das Bild verhüllt ist; ob es offen ist, weiß allein der Host (`CardPresentationSurface`, für Antwortoptionen `NoteCardContent`), für diese eine Anzeige.
- **Überschriften des Autors** ersetzen im CoRe-Design den Feldnamen. Die Vorlage beschriftet Felder für Menschen, der Feldname ist oft ein Kürzel.
- **Countdowns entfallen** ohne leere Stelle; CoRe hat keine Zeitvorgabe je Karte.

Verworfen: Rahmen nach einem Klick laden (die Adresse bestimmt der Autor, und fremde Scripts liefen in der App) und eine Vorschau vom Anbieter (verrät die Karte schon vor dem Klick).

## ADR-066 — Vorlagendateien einmal je Notiztyp

Entscheidung des Nutzers vom 26.12.2026. Schriften, Bilder und Scripts gehören zur Vorlage und sind für alle Inhalte eines Notiztyps gleich. An jedem Inhalt wiederholt machte ihr Verzeichnis bei einem Stapel mit 46.729 Notizen 63 MB aus, auf dem Gerät und beim Sync; am Notiztyp sind es 3 KB.

Das Verzeichnis liegt in der gespeicherten Vorlage statt in einer eigenen Tabelle, weil es nur mit ihr gelesen und ersetzt wird. Die Datenbank ergänzt es bei jedem Schreiben, statt es zu ersetzen: Ein späteres Paket muss nicht alle Notizen des früheren enthalten, und eine noch offene ältere App kennt das Verzeichnis nicht. Vorhandene Inhalte werden nicht umgeschrieben; ihre eigenen Einträge gelten weiter, bis ein Reimport sie ersetzt. Eine ältere App verwirft das Verzeichnis beim Abgleich, obwohl ihr Cursor weiterrückt; deshalb liest jedes Gerät nach dem Update alle Notiztypen einmal neu.

## ADR-067 — MathJax als Reserve hinter KaTeX

KaTeX ist klein und schnell, lehnt aber Formeln ab, die Anki mit MathJax setzt. Entscheidung des Nutzers vom 26.12.2026: KaTeX setzt weiter jede Formel; nur was es ablehnt, geht an MathJax.

- **Nur bei Bedarf:** MathJax (`mathjax-full` 3.2.2, Apache-2.0, die Fassung aus Anki) ist mit rund 460 KB übertragen viermal so groß wie KaTeX. Es lädt erst mit der ersten Karte, die es braucht, nie auf Vorrat, und hat dafür in `verifyBuildChunks.ts` ein eigenes Budget. Ohne Netz bleibt bei einer solchen Karte der Quelltext stehen.
- **Als Zeichnung:** Es liefert SVG aus Umrissen, ohne Schriften und Stylesheet. Die Zeichnung geht wie jedes Feld durch die Bereinigung; Erweiterungen, die nachladen oder Klicks und Links brauchen, fehlen.
- **Definitionen** (`\newcommand`) gelten wie in Anki für alle Formeln der Karte und in beiden Setzern.

MathJax allein hätte jede Karte mit Formel verlangsamt, KaTeX allein die übrigen Formeln verloren. Ein eigener Setzer wäre Aufwand ohne Gewinn.
