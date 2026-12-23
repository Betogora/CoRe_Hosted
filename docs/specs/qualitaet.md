## 11. Qualität und Abnahme

### Sicherheit und Datenschutz

- Kontodaten und Inhalte sind nur für ihr Konto lesbar und schreibbar.
- Geheimnisse liegen nur auf dem Server und nie in Protokollen.
- Daten von außen (Pakete, Dateien, KI-Antworten, Kontodaten) werden vor dem Speichern geprüft.
- Inhalte verlassen ihr Konto nur über die [KI-Funktionen](ki.md#6-ki-funktionen) und Feedback ohne Kontobezug (ADR-053).
- Datenschutztexte versprechen nur, was technisch wirksam ist.

### Bedienbarkeit

- CoRe ist auf Desktop und Smartphone vollständig bedienbar; die abzunehmenden Größen nennt die [visuelle Pflichtmatrix](../test-portfolio.md#visuelle-pflichtmatrix).
- Kernabläufe funktionieren mit Tastatur, Touch und Screenreader, bei 200 % Zoom und mit reduzierter Bewegung. Bedeutung wird nie nur durch Farbe vermittelt.
- Abbrechen eines Dialogs verändert keine Fachdaten.
- Texte sind korrektes Deutsch; technische Bezeichnungen gelangen nicht ungefiltert in die Oberfläche.
- Es gibt einen hellen und einen dunklen Modus, von Hand gewählt. Die Designsprache regelt [ADR-051](../decisions.md#adr-051--acht-regeln-der-designsprache-und-eine-gemeinsame-mittelschicht).
- Hinweistexte erklären nur Folgen, Abwägungen und nicht offensichtliches Verhalten.

### Rückmeldungen und Zuverlässigkeit

- Jeder Ablauf, der warten muss, hat einen Lade-, Fehler-, Wiederholen- und Erfolgszustand.
- Fehlt in einem Ablauf mit Schritten eine Pflichtangabe, nennt er sie und führt dorthin, statt stumm zu sperren.
- Fehler, laufende Vorgänge und Ergebnisse mit Folgeaktion bleiben an ihrer Stelle sichtbar; kurze Erfolge erscheinen vorübergehend.
- Ein ungespeicherter Entwurf geht nie stillschweigend verloren: Verlassen, Schließen und Reload fragen nach, soweit er nicht ohnehin erhalten bleibt.
- Ausstehende Änderungen und Konflikte überleben Reload und Browserende.
- Fehler werden nicht durch stille Ersatzwege verdeckt.
- Ein Release braucht die Betriebsfreigabe aus [`operations.md`](../operations.md).

### Performance

- Der lokale Stand erscheint vor dem Netz; Sync blockiert nie den Start.
- Eine Bewertung ist gespeichert, bevor die nächste Karte erscheint.
- CoRe misst die Dauer von Start, Lernstart, Aufdecken, Bewertung und Kartensuche nur auf dem Gerät, ohne Inhalte, und überträgt nichts; Lernende können die Zusammenfassung selbst weitergeben ([ADR-050](../decisions.md#adr-050--leistungsdaten-nur-lokal)).
- Zielwerte und Messung stehen unter [Performance-Gates](../test-portfolio.md#performance-gates).

### Beta-Abnahme

Der Beta-Kern gilt als erfüllt, wenn:

1. alle acht [Kernjourneys](journeys.md#3-kernjourneys) automatisiert und manuell bestehen;
2. ein neuer Account, kleiner Import, manuelle Erstellung, Review und Reload ohne Entwicklerwissen bedienbar sind;
3. eine Variante vor dem Aufdecken nicht erkennbar ist;
4. keine Labs-Navigation, Labs-Route oder ausgemusterte API ausgeliefert wird;
5. keine sichtbare Einstellung eine nicht vorhandene Wirkung verspricht;
6. Zielgrößen, Tastatur, Screenreader, Zoom, lange Inhalte und mindestens ein realistischer Fehlerfall abgenommen sind;
7. keine Blocker oder ungeklärten hohen Reibungsverluste aus moderierten Tests verbleiben;
8. automatisierte Tests konkrete Produkt- und Sicherheitsverträge schützen, ohne Testanzahl als Produktabnahme zu behandeln.

Offene Gates und Nachweise stehen ausschließlich in [`todo.md`](../todo.md).
