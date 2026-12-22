## 7. Prüfungsplanung

Der Prüfungsplaner verteilt den Stoff aller Prüfungen eines Kontos auf Lerntage und macht daraus Tagesaufgaben, die sich direkt lernen lassen ([ADR-042](../decisions.md#adr-042--globaler-prüfungsplaner-mit-gemeinsamer-kontaktplanung)).

### Prüfungsplaner

```schaubild
Titel: Von der Prüfung zur Tagesaufgabe
Folge:
Prüfung | Termin, Ziel, Stapel, Lernstart, Lernzeit
-> alle Prüfungen gemeinsam
Kontaktplanung | rechnet die erwartete Last mit dem echten Scheduler voraus
-> je Lerntag
Tagesaufgaben | je Thema neue Karten und Wiederholungen
-> starten
Prüfungssitzung | normale Sitzung mit der Zielerinnerung der Prüfung
-> Antworten
[erfolg] Fortschritt | gesehen und gefestigt
```

- Prüfungen gehören zum Konto, nicht zu einem Stapel: Mehrere Prüfungen teilen Lernzeit und Karten.
- Geplant werden Kartenmengen, keine Dauer: Es gibt keine Zeitschätzung je Karte.
- Nach tatsächlichen Antworten wird nur noch ungesehener Stoff neu verteilt.
- Der Planer ändert keine Stapeleinstellungen; nach der Prüfung plant der normale Scheduler weiter.
- **Bewusst nicht:** Priorität zwischen Prüfungen, Machbarkeits- oder Zeitplanstatus, Prognose der Beherrschung, Quiz, Altfragen und Prüfungssimulation.

### Prüfung einrichten

- Eine Prüfung hat Name, Termin, Farbe, Ziel, Lernstart, Stapelauswahl, Lernzeit und Themenreihenfolge.
- Das Ziel setzt die Zielerinnerung: „Bestehen“ 85 %, „Gute Note“ 90 % (Standard), „Sehr gute Note“ 95 %, „Bestmöglich abschneiden“ 97 %. Es ist eine Lernabsicht, keine Garantie.
- Der Lernstart ist standardmäßig heute; davor entstehen keine Aufgaben.
- Ein gewählter Oberstapel schließt seine Unterstapel ein, auch später neue; einzelne lassen sich abwählen.
- Der Einführungsstichtag legt fest, wie viele Tage vor der Prüfung die letzte neue Karte eingeführt sein soll; danach wird nur noch wiederholt.
- Unterstapel sind die Themen; ihre Reihenfolge ist je Prüfung änderbar. Innerhalb eines Themas gilt die Erstellreihenfolge.
- Einbezogene Varianten gelten nur für die Prüfungssitzung und die Prognose des Plans; ausgeschlossen kommen dort nur Originale. Der CoRe-Modus jedes Stapels gilt weiter: Der Plan nennt gewählte Stapel, in denen er ausgeschaltet ist, und bietet das Einschalten an.
- Mit Name, künftigem Termin und mindestens einem Stapel lässt sich immer speichern, auch ohne fertige Vorschau. Unrealistische Mengen erzeugen nur einen Hinweis.

### Lernzeit

- Die Lernzeit je Prüfung wird entweder als Lerntage mit durchschnittlichen Minuten oder genau je Wochentag angegeben; einzelne Tage lassen sich ausnehmen.
- Die Planung nutzt nur das Verhältnis der Tage zueinander: Gleichmäßig skalierte Vorgaben ergeben dieselbe Verteilung.
- Prüfungstage bleiben frei.

### Kontaktplanung

- Alle noch ungesehenen Karten aller Prüfungen werden gemeinsam auf die verbleibenden Einführungstage verteilt.
- Teilen sich Prüfungen Stapel, wird jede Karte genau einmal eingeführt, spätestens zum frühesten Stichtag ihrer Prüfungen, und erscheint nur unter der Prüfung, die sie einführt.
- Die erwartete Last (erste Kontakte, Lernschritte, Wiederholungen) wird mit dem echten Scheduler vorausgerechnet. Die bisherige Bewertungsverteilung liefert die Annahmen; ohne ausreichende Historie gilt ein vereinfachter Normalverlauf.
- Ziel ist zuerst die geringste höchste Tageslast im Verhältnis zur Lernzeit, dann wenig Schwankung, dann die prognostizierte Erinnerung. Die Suche ist begrenzt und deterministisch und behauptet kein Optimum.
- Themen werden zusammenhängend eingeführt, ohne spätere vorzuziehen; ganze Themen und Halbierungen werden nahe am Tagesziel bevorzugt. Ein Thema kann einen frühesten Starttag bekommen und schiebt dann spätere mit.
- Stoff, der sich nicht mehr einplanen lässt, bleibt ausdrücklich offen und wird nicht stillschweigend hinter den Stichtag verschoben.
- Heutige Tagesziele bleiben beim Neuberechnen stabil. Eine ausdrückliche Planänderung ersetzt offene Ziele; Erledigtes bleibt.

### Kalender und Lernblöcke

- Der Kalender zeigt Prüfungstermine und je Tag die Lernaufgaben nach Prüfung; jede Prüfung lässt sich ein- und ausblenden, ohne die Planung zu ändern.
- Ein Lernblock reserviert Zeit an einem Tag. Einer Prüfung zugeordnet, setzt er deren Lernzeit an diesem Tag; ohne Zuordnung ist er eine Notiz ohne Wirkung auf die Verteilung. Blöcke überlappen nicht.
- Änderungen am Kalender werden mit neu berechneter Vorschau ausdrücklich gespeichert oder verworfen.

### Tagesaufgaben und Prüfungssitzung

- Je Thema gibt es eine Aufgabe mit eindeutiger Kartenmenge. Sie startet die Vereinigung ihrer neuen Karten und Wiederholungen; die heutige Einheit startet für alle Prüfungen gemeinsam oder für eine allein.
- Vorschau, Aufgabenliste und Sitzung nutzen dieselben Zielkarten.
- Prüfungssitzungen sind normale Lernsitzungen mit der Zielerinnerung der Prüfung. Sie gelten ohne die Tageslimits der Stapel und halten die Themenreihenfolge ein.
- Eine Aufgabe ist automatisch erledigt, wenn alle Zielkarten seit dem Einplanen bewertet, in der Wiederholung und erst nach diesem Lerntag wieder fällig sind. Eine zurückgenommene Bewertung öffnet sie wieder.
- Von Hand als erledigt markierte Aufgaben lassen sich wieder öffnen und ändern keinen Lernstand.
- Die Zielkarten gelten für den aktuellen Lerntag; der nächste Lerntag beginnt eine neue Liste.
- `Heute` zeigt die Aufgaben aller aktiven Prüfungen, die Prüfungsseite nur ihre eigenen.

### Leseaufgaben

- Auf Wunsch steht am ersten Einführungstag eines Themas eine Leseaufgabe vor den Karten.
- Sie öffnet vorhandene Zusammenfassungen des Stapels, wird von Hand abgehakt und bleibt je Prüfung und Thema erledigt.
- Sie blockiert das Lernen nicht und erzeugt keine Inhalte.

### Fortschritt und Lebenszyklus

- Der Fortschritt teilt alle gewählten Karten in `Gefestigt`, `Gesehen` (beantwortet, nicht reif) und `Neu` (nie beantwortet).
- Gefestigt ist eine aktive Karte mit der Reife `Reif`; nach `Nochmal` zählt sie nicht mehr. Antworten auf Varianten zählen für die Karte.
- Eine Prüfung lässt sich pausieren, fortsetzen, abschließen und löschen. Ab dem Tag nach ihrem Termin gilt sie als abgeschlossen.
- Löschen entfernt Plan, Lernblöcke und Aufgaben; Karten und Lernstände bleiben.

### Prüfung offline

- Ohne Verbindung gelten die zuletzt gespeicherten Tagesziele. Die Einheit startet mit den Zielkarten, die auf dem Gerät liegen, und nennt den Rest.
- Neu geplant wird nur online, automatisch bei Wiederverbindung.
