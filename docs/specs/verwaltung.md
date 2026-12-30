## 9. Überblick und Verwaltung

### Heute

`Heute` ist die Startseite: Tagesstand, Lernstart und persönliche Werkzeuge an einem Ort.

- Die Seite besteht aus wähl- und anordenbaren Bausteinen: Tagesstand, Impuls, Lerntimer, angepinnte Stapel, To-dos, Lern-Heatmap und Prüfungsaufgaben.
- **Erststart:** Ein neues Konto beginnt ohne erfundene Daten. Ohne Stapel führt die Seite zu Import, manueller Karte oder Demo; Demo-Stapel entstehen nur auf ausdrückliche Aktion, einmalig, ohne Lernhistorie.
- **Tagesstand:** fasst alle Hauptstapel ohne Doppelzählung in `Gelernt`, `Neu`, `Offen` und `Fällig` zusammen ([Tagesrunde und Limits](lernen.md#tagesrunde-und-limits)).
- **Lernstart:** nennt und startet den alphabetisch ersten Hauptstapel mit verfügbaren Karten; warten nur Lernschritte, kündigt er späteres Weiterlernen an, sonst bietet er zusätzliche neue Karten an.
- **Impuls:** einer von 60 eigenen Lernimpulsen, je Lerntag stabil, auch offline.
- **To-dos:** eigene und Planeraufgaben, letztere direkt lernbar; sie bleiben ohne Baustein.
- **Angepinnte Stapel:** bis zu fünf, neueste oben, mit Lernstart und Weg zu allen; Lücken füllen die an den meisten von 14 Lerntagen gestarteten, dann Haupt- und Unterstapel. Ein sechster Pin ersetzt einen, wie Lösen nach Rückfrage.
- **Bewusst nicht:** Zeitprognosen.

### Kartenverwaltung

`Karten` ist die Gesamtverwaltung aller Karten aller Stapel: suchen, auswählen, gemeinsam ändern, pflegen und gezielt lernen.

- Sie ist eine flache, sortierbare Liste, im geöffneten Stapel begrenzt auf seinen Teilbaum; die Stapelstruktur ordnet `Lernen`.
- Ausgesetzte, markierte, geflaggte und zu klärende Karten bleiben sichtbar und gekennzeichnet.
- Suche, Sortierung und Blättern arbeiten über den ganzen Bestand, ohne ihn vollständig zu laden ([Große Bestände](sync.md#große-bestände)).
- **Bewusst nicht:** Kartenerstellung und Stapelaktionen an dieser Stelle.

### Kartensuche

- Die Suche umfasst alle Felder, Antwortoptionen und Tags; Stapel, deren Pfad passt, werden zusätzlich als Filter angeboten.
- Sie versteht Ankis Suchschreibweise: Status, Reife, Fälligkeit, Flagge, Tag, Stapel, Inhaltsform, Notiztyp, Zeiträume, Lernwerte und einzelne Felder, mit Verneinung, `or` und Klammern. Dieselben Filter lassen sich ohne Schreibweise zusammenstellen; jede Stellung nennt ihre Wirkung.
- Sich ausschließende Filter bleiben erlaubt; die Suche nennt den Widerspruch.
- Noch nicht unterstützte Anki-Begriffe werden benannt und als Text gesucht.
- Die Dublettensuche braucht den vollständigen lokalen Katalog. Für gemeinsam unterstützte Begriffe liefern Online- und Offline-Suche dieselben Treffer ([ADR-048](../decisions.md#adr-048--kartensuche-lokal-über-den-vollständigen-katalog)).
- Stapel und Tags stehen dort als durchsuchbarer Baum; ein übergeordneter Tag umfasst alle darunter, auch wenn ihn kein Inhalt selbst trägt.
- Gespeicherte Suchen gehören zum Konto; relative Begriffe wie „heute“ gelten am Tag der Anwendung.
- **Bewusst nicht:** reguläre Ausdrücke und Ankis manuelle Neuordnung (`Reposition`). Für die Reihenfolge dienen „Treffer lernen“ und die Prüfungsplanung.

### Massenaktionen und Pflege

- Ausgewählt werden einzelne Karten, Bereiche oder alle Treffer einer Suche.
- Gemeinsame Aktionen: Stapel ändern, Tags hinzufügen und entfernen, Flagge, Markierung, Aussetzen und Reaktivieren, Zurückstellen, Fälligkeit setzen (Datum oder Zeitraum, zufälliger Tag je Karte), Lernstand zurücksetzen, Varianten erzeugen, Löschen.
- Jede Aktion fragt nach, nennt danach die Zahl der Karten und lässt sich [zurücknehmen](sync.md#rückgängig-und-manuelle-ereignisse).
- Flagge, Aussetzung und Stapel gelten je Karte, Markierung und Tags für den Inhalt.
- Offline wirken Massenaktionen nur, wenn die betroffenen Karten auf dem Gerät liegen; sonst ändern sie nichts und sagen das.
- **Suchen und Ersetzen** ersetzt wörtlichen Text in Feldern oder Tags der Auswahl, nie Formatierung oder Links, mit Vorschau. Inhalte, deren Karten sich dadurch ändern würden, bleiben und werden gezählt. Ersetzen ist eine lokale Bearbeitung: Kein Reimport überschreibt sie, Varianten veralten, der Lernstand bleibt.
- **Duplikate** filtert Inhalte gleicher Vorderseite (Schreibung, Abstände egal), gruppiert; überzählig sind je Gruppe alle außer dem meistgelernten, sonst ältesten. Braucht alle Karten lokal.
- **Tags verwalten** wirkt kontoweit auf einen oder mehrere gewählte Tags samt Untertags: umbenennen (ein vorhandener Name führt zusammen), mehrere zusammenführen, löschen oder ihre Karten im ganzen Konto anzeigen. Jede Änderung ist eine Massenaktion und lässt sich zurücknehmen. Tags existieren nur an Inhalten; ungenutzte gibt es nicht.

### Gezielt lernen und üben

- Treffer einer Suche oder eine Auswahl lassen sich unabhängig von Fälligkeit und Tageslimits lernen, ohne ausgesetzte und heute zurückgestellte Karten.
- **Vorziehen** (Standard) ist eine normale Sitzung mit gespeicherten Bewertungen; nicht fällige Karten zählen als vorgezogen mit den tatsächlich vergangenen Tagen. Jede Karte folgt ihrem Stapel; Geschwister werden nicht zurückgestellt, Tageslimits nicht verbraucht.
- **Nur üben** ändert nichts: kein Lernstand, kein Termin, kein Bewertungsereignis. `Nochmal` und `Schwer` holen die Karte in derselben Übung zurück, `Gut` und `Leicht` beenden sie.
- Ein Stapel lässt sich samt Unterstapeln direkt aus der Stapelliste frei üben, nach den Regeln von `Nur üben`, in Stapelreihenfolge oder gemischt.

### Karteneditor

- **Sofortaktionen** wirken ohne Speichern und sind rückgängig: Flagge, Markierung, Aussetzen, Zurückstellen, Neu planen, Verschieben in einen anderen Stapel, Tags. Dazu nennt der Editor alle Karten desselben Inhalts und ähnliche Inhalte.
- `Neu planen` setzt nur die Fälligkeit auf den Beginn des gewählten Lerntags; Gedächtniswerte und Aussetzung bleiben.
- **Inhaltsänderungen** sind ein Entwurf, der ausdrücklich gespeichert wird, mit Vorschau wie beim Lernen. Öffnen und Schließen ohne Eingabe ändert nichts, auch nicht an importiertem Text.
- Vor dem Speichern nennt der Editor neue Karten, entfallende Karten und veraltende Varianten. Der Lernstand entfallender Karten wird erst nach Bestätigung gelöscht; neue Abfragen werden neue Karten im Stapel des Inhalts.
- Eine gespeicherte Inhaltsänderung macht den Inhalt lokal bearbeitet; ein Reimport überschreibt ihn dann nicht mehr.
- Importierte Inhalte behalten ihr Feldschema und ihre Abfragen; nur eigene Inhalte lassen sich in Lernrichtung, Bausteinen und Masken umbauen.
- **Variantenverwaltung:** Original und Varianten mit Zustand, Aktionen und der Auskunft, was als Nächstes abgefragt wird und warum ([Varianten verwalten](lernen.md#varianten-verwalten)).
- **Lernauskunft:** Fälligkeit, Haltbarkeit, Abrufwahrscheinlichkeit, Schwierigkeit, Wiederholungen, Fehler, Reife und Lernbremse, dazu den Abrufverlauf und alle Bewertungen.
- `Lernstand zurücksetzen` setzt die Zähler auf null und hebt die Lernbremse auf; die Karte wird wieder wie eine neue gelernt. Der Verlauf bleibt und erhält einen manuellen Eintrag.

### Karten löschen und duplizieren

- Löschen verlangt eine Bestätigung und betrifft den Inhalt mit allen seinen Karten, auch in anderen Stapeln und auf allen Geräten.
- Gelöscht wird sofort auf dem Gerät; ein ausstehender Sync hält das nicht auf. Rückgängig stellt dieselben Karten samt Lernstand wieder her.
- Duplizieren legt einen eigenständigen Inhalt mit neuen Karten in denselben Stapeln an: Felder, Tags und Medien bleiben, der Lernstand beginnt neu.

### Statistik

Die Statistik zeigt Lernaktivität, Planung und Gedächtnismodell für gewählte Stapel und Zeiträume ([ADR-015](../decisions.md#adr-015--globale-fsrs-statistik-und-anki-historie)).

- Ein gemeinsamer Filter aus Zeitraum und Umfang (ganze Sammlung oder Stapel, Unterstapel ohne Doppelzählung) steuert alle Bereiche außer der Heatmap.
- Im Stapelvergleich zählt jeder Stapel seine Unterstapel mit. Ohne auswertbare Antworten bleibt ein Anteil leer; gemessene 0 % sind ein Wert.
- Drei Arten von Werten bleiben unterscheidbar: Historie (Gelerntes), Momentaufnahme (heutige Reife, Schwierigkeit, Haltbarkeit, Abrufwahrscheinlichkeit) und Ausblick (Rückstand, künftige Fälligkeiten).
- Bestandsverteilungen (Intervalle, Stabilität, Schwierigkeit, Abrufwahrscheinlichkeit) haben feste, stets vollständige Töpfe; außer Intervallen zählen sie nur gelernte Karten.
- Ausgewertet wird im Konto; noch nicht synchronisierte Bewertungen fließen sofort ein.
- Die wahre Erinnerungsquote zählt je Karte und Lerntag nur die erste Wiederholung nach mindestens einem Tag Abstand.
- Historische Kategorien folgen Anki und dem Zustand vor der Antwort; der Kartenstatus zählt die Reife.
- Die Lern-Heatmap zeigt Aktivität je Lerntag und den Streak der gewählten Stapel; ein Lerntag zählt ab einer gültigen Bewertung. Künftig zeigt sie je aktiver Karte die nächste Fälligkeit; gelernte und erwartete Tage bleiben unterscheidbar.
- Sie zeigt die letzten sieben Tage bis heute als Serie: gelernt, verpasst oder heute noch offen.
- Fehlen Historie, Zeitmessung oder Stichprobe, wird das erklärt; es werden keine Nullwerte erfunden.
- **Bewusst nicht:** Ankis klassische Leichtigkeit.

### Einstellungen und Geltungsbereiche

Jede Einstellung gilt für genau einen Bereich. Stapelwerte nennen sichtbar ihr zuerst gewähltes Ziel: einen Stapel oder den Standard für neue.

| Gilt für | Einstellungen |
| --- | --- |
| Konto, auf allen Geräten | Tagesbeginn, Vorziehfenster, Lernbremse, Easy Days, Lernprofile, Standard für neue Stapel, Flaggennamen, gespeicherte Suchen, Prüfungspläne, Pins und Lerntage von `Heute` |
| Einen Stapel | Tageslimits, Reihenfolge und Sortierung, Begraben, Lernschritte, Zielerinnerung, maximales Intervall, CoRe-Modus, Variantenschwelle, aktive Varianten, Name und Aussehen, Offline-Nutzung |
| Diesen Browser | heller oder dunkler Modus, Stapelansicht, Anordnung, Farben und eigene To-dos von `Heute` (je Konto), Lerntimer, Simulationsuhr |

- Einstellungen ändern einen Entwurf, den man ausdrücklich speichert oder verwirft; er hält jedes Verlassen auf.
- Stapeleinstellungen werden für diesen Stapel oder samt Unterstapeln gespeichert; übertragen werden nur geänderte Werte.
- Kontowerte werden nie in Stapel kopiert und von Lernprofilen nicht verändert.
- Ohne Entwurf wirken sofort: Anwenden eines Lernprofils, manueller Sync, Farben auf `Heute`, Stapelansicht und Lerneinstellungen einer laufenden Sitzung.

### Tagesrunde und Lernprofile

- Ein Lernprofil ist eine kontoweite Vorlage für Tageslimits, maximales Intervall, Reihenfolge, Sortierung und Begraben ([ADR-018](../decisions.md#adr-018--lernprofile-als-copy-on-apply-vorlagen)).
- Feste Vorlagen sind `Standard` (20 neue Karten, 200 Wiederholungen, höchstens 1.000 Tage Abstand), `Intensiv` (30, 300, 365) und `Entspannt` (10, 100, 2.000); eigene Profile kommen dazu.
- Anwenden kopiert die Werte in genau einen Stapel oder den Standard für neue Stapel, ohne Vererbung: Ändern, Umbenennen oder Löschen des Profils ändert keinen Stapel; eine neuere Fassung lässt sich erneut anwenden.
- Der Standard lässt sich für alle neuen Stapel speichern oder zusätzlich in alle vorhandenen kopieren; Name, Hierarchie, CoRe-Modus, Karten und Verlauf bleiben dabei.

### Konto und Anmeldung

- Angemeldet wird mit E-Mail und Passwort.
- **Google und Apple** (vorbereitet, bis zur Freigabe ausgeblendet): Beide stehen unter dem Passwort. Die erste Anmeldung legt das Konto an; gleiche bestätigte E-Mail führt zum selben Konto. Der Name kommt von Google. Fehlt er, etwa bei Apple, bleibt der Anzeigename leer, statt aus einer verborgenen Adresse zu entstehen. Ein Abbruch führt mit Hinweis zur Anmeldung zurück.
- Das Profil enthält Anzeigename und Login-E-Mail.
- **Rechtliches:** Impressum und Datenschutzerklärung sind ohne Anmeldung erreichbar und aus jeder Ansicht in höchstens zwei Klicks: unter der Anmeldung, im Menü, in den Lerneinstellungen einer Sitzung und unter `Über uns`. Sie öffnen in einem neuen Tab, damit Entwurf und Sitzung offen bleiben.
- Sicherheitskritische Aktionen sind von Profil- und Lernoptionen getrennt.
- **Datenabruf:** Jedes Konto lädt alles, was die Cloud über es speichert, jederzeit als eine ZIP-Datei herunter: Tabellen als JSON, Medien und Mindmap-Bilder als Dateien. Was das Gerät noch nicht gesendet hat, geht vorher in die Cloud; Medien, die schon auf dem Gerät liegen, lädt es nicht noch einmal. Fehlt eine Datei in der Cloud, entsteht das Archiv trotzdem und die App nennt die Anzahl.
- **Konto löschen:** Drei Schritte: Umfang mit angebotenem Datenabruf, Passwort, letzte Bestätigung. Ein Konto von Google oder Apple meldet sich statt des Passworts dort neu an und kommt zur letzten Bestätigung zurück; ein anderes Konto oder ein Abbruch löscht nichts. Bei Apple widerruft CoRe dabei den Zugriff und sagt es, wenn das von Hand nötig ist. Danach ist alles sofort und endgültig weg: Anmeldung, Datenbankzeilen, Dateien und die Kopie auf dem Gerät; andere Geräte entfernen ihre beim nächsten Kontakt ([ADR-061](../decisions.md#adr-061--konto-löscht-sich-selbst-in-der-datenbank)). Anonymes Feedback bleibt. Bricht der Lauf ab, besteht das Konto weiter und die Löschung lässt sich wiederholen.

### Hilfe

- Die Hilfe hat drei Teile: eine Beispielkarte zum Abrufen, Bewerten und Wiederholen, die beiden Methoden und Antworten zum Nachschlagen. Tabs führen zu den Teilen und bleiben beim Scrollen oben.
- Zwei Unterseiten erklären, warum CoRe die Frage wechselt (Content Variation) und warum die Abstände wachsen (Spaced Repetition). Jede Unterseite, die Abschnitte zu Varianten und Planung und die Antworten zu Prüfungssitzung und Kartenverwaltung haben eine teilbare Adresse.
- Alle Werte der Beispiele berechnet der Scheduler mit den Standardeinstellungen; sie gelten erkennbar nur für das Beispiel.
- Die Hilfe verändert weder Karten noch Lernstand; ihre Aussagen stimmen mit Kapitel [Lernen](lernen.md#5-lernen) überein.

### Simulator

Der Simulator verschiebt die Lernzeit der eigenen Karten in die Zukunft, um Planung und Verlauf zu prüfen ([ADR-013](../decisions.md#adr-013--transiente-lernuhr-für-echte-accountkarten)).

- Das Umstellen der Uhr verändert keine Karte; alle Bereiche rechnen mit demselben simulierten Zeitpunkt.
- Bewertungen im Zukunftsmodus sind echte Bewertungen mit simuliertem Zeitpunkt und gehen den normalen Speicher- und Syncweg. „Jetzt“ setzt nur die Uhr zurück; solche Bewertungen bleiben.
- Die Simulation gilt nur in diesem Browser und endet mit Reload oder Abmelden. Eine aktive Simulation ist überall sichtbar; während einer Sitzung lässt sich die Zeit nicht umstellen.
- Sync, Anmeldung, Medien und Bearbeitungszeiten nutzen immer die echte Uhr.
