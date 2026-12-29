## 8. Zusammenfassungen und Mindmaps

Zusammenfassungen und Mindmaps verdichten die Karten eines Stapels zu lesbaren Fassungen und einer frei gestaltbaren Landkarte des Stoffs.

```schaubild
Titel: Von den Karten zur Mindmap
Folge:
Material | Karten des Stapels, optional eine Quelle
-> vollständig geladen
[primär] KI-Zusammenfassung | Abschnitte, Stichpunkte, Belege, Querbezüge
-> die App baut den Text
Entwurf | prüfen, bearbeiten, zeichnen
-> Speichern beim Verlassen
Fassung | im Konto, mehrere je Stapel
-> auf dem Gerät, ohne KI
[erfolg] Mindmap | Überschriften werden Äste, Stichworte Karten
```

### Erstellung im Hintergrund

- Zusammenfassung, Mindmap und Quiz entstehen weiter, wenn man Reiter oder Ansicht verlässt. Der Reiter zeigt die laufende Erstellung; endet sie, während er geschlossen ist, nennt eine Meldung das Ergebnis und öffnet es. Der wieder geöffnete Reiter zeigt den Auftrag, das Ergebnis oder den Fehler.
- Je Stapel und Reiter läuft höchstens eine Erstellung. Sie endet nur mit Abbrechen, Abmelden, dem Löschen des Stapels oder dem Schließen der Seite; davor warnt der Browser, solange sie läuft oder ihr Ergebnis noch nicht gespeichert ist.

### Zusammenfassungen

- Ein Stapel hat beliebig viele benannte Fassungen; eine neue überschreibt keine bestehende.
- Eine Fassung entsteht per [KI-Zusammenfassung](ki.md#ki-zusammenfassung) oder von Hand aus einem leeren Entwurf.
- Jede Fassung nennt Titel, Umfang, Detailgrad und die aus ihrem Text berechnete Lesezeit.
- Fassungen liegen im Konto und erscheinen auf jedem Gerät ([ADR-043](../decisions.md#adr-043--zusammenfassungen-und-mindmaps-als-versionierte-online-dokumente)).
- Löschen gilt auf allen Geräten; daraus erzeugte Mindmap-Karten bleiben.
- Unter den eigenen Fassungen zeigt ein Stapel die seiner Unterstapel, gruppiert, bearbeitbar und löschbar; sie bleiben ihrem Stapel. Neue entstehen im geöffneten Stapel oder seiner Sitzung.

### Zusammenfassung bearbeiten und speichern

- Eine Fassung ist eine durchgehende Schreibfläche mit formatiertem Text und Handzeichnungen.
- Eine Textmarkierung gehört zum Text und wandert mit ihm; freie Striche liegen auf der Zeichenfläche.
- Gespeichert wird bewusst oder beim Verlassen; dann fragt ein geänderter Entwurf nach Speichern, Verwerfen oder Weiterbearbeiten, nie automatisch.
- Offline wird lokal gespeichert, als nicht synchronisiert markiert und beim nächsten Öffnen hochgeladen.
- Hat ein anderes Gerät die Fassung inzwischen geändert, bleibt dessen Stand; eigene Änderungen werden eine „Konfliktfassung“.
- **Bewusst nicht:** Seiten und Seitenformate, Export.

### Mindmap erzeugen

- Jeder Stapel hat genau eine unbegrenzte Fläche; darauf können mehrere Bäume stehen.
- Aus einer gespeicherten Fassung desselben Stapels entsteht ein Baum auf dem Gerät, ohne KI: Überschriften werden Äste; Stichworte, kurze Absätze und Listenpunkte Karten; längere Absätze Text ihrer Abschnittskarte. Materialhinweise und Belege ergeben keine Karten.
- Belegte Querbezüge aus der Zusammenfassung werden Querverbindungen.
- Jede erzeugte Karte behält ihre Textstelle als unveränderliche Quelle.
- Erneutes Erzeugen ersetzt den Baum dieser Fassung an seiner Stelle. Wurde er bearbeitet, fragt CoRe: überschreiben, daneben anlegen oder abbrechen. Andere Karten der Fläche bleiben.
- Ohne Fassung und bei leerer Fläche entstehen Zusammenfassung und Mindmap in einem Zug; ohne gespeicherte Zusammenfassung entsteht keine Mindmap.

### Mindmap bearbeiten und speichern

- Karten sind Stichwortkarten (Text eingeklappt) oder Textkarten (Text sichtbar), mit formatiertem Text und Bildern.
- Die Hierarchie ist zyklenfrei; Querverbindungen sind davon getrennt und dürfen Kreise bilden.
- Eine Klammer fasst benachbarte Geschwister unter einer frei schreibbaren Karte zusammen, ohne KI; eine Umrandung gruppiert nur optisch. Beide lassen sich entfernen, ohne Karten zu verlieren. Dazu kommen freie Zeichnungen und Text.
- Automatisch platzierte Karten weichen wachsenden Nachbarn aus; von Hand platzierte bleiben stehen.
- Änderungen speichern automatisch nach kurzer Pause. Rückgängig und Wiederholen umfassen alle Inhaltsänderungen, nicht die Ansicht.
- Die Mindmap liegt samt Bildern im Konto, offline lokal bis zum Hochladen. Hat ein anderes Gerät inzwischen gespeichert, gewinnt der zuletzt gespeicherte Stand, mit Hinweis.
- Eine Mindmap hat feste Obergrenzen, darunter 2.000 Karten; eine Änderung darüber hinaus wird mit Grenze und aktuellem Wert abgewiesen.
- **Bewusst nicht:** Export, gemeinsames Bearbeiten.

### Quiz

Ein Selbsttest zum Stoff eines Stapels, ohne Wirkung auf Lernstand und Statistik.

- Die KI stellt über [Karten aus einer Quelle](erstellen-import.md#automatisch-aus-einer-quelle) 5–20 Single- und Multiple-Choice-Fragen mit je vier Antworten in gemischter Reihenfolge, ausgewählt aus dem ganzen Material: zufällig gewählten Karten (optional samt Unterstapeln) oder einer ungespeicherten PDF mit Textebene. Fehlen Fragen oder blieben Stellen unausgewertet, sagt es das neue Quiz.
- Antworten bleiben bis zur Abgabe änderbar; offene zählen falsch, Multiple Choice nur ganz richtig. Durchgänge werden nicht zwischengespeichert.
- [KI hilft](ki.md#ki-hilft) sieht vor der Abgabe die Frage ohne Lösung und Erklärung und markiert sie. **Grenze:** Die KI kann die Lösung selbst wissen.
- Die Auswertung zeigt den Anteil richtiger Antworten, auf Wunsch die Dauer, und jede Frage mit Lösung. Falsche Fragen lassen sich als eigenes Quiz wiederholen, Fragen als Auswahlkarten mit Erklärung und ohne Quelle übernehmen.
- Quizze und ihre letzten 100 Durchgänge liegen im Konto; Durchgänge zweier Geräte bleiben beide.
- **Bewusst nicht:** Zeitlimit, Nachbau einer Altklausur, neue Fragen zu einem bestehenden Quiz.
