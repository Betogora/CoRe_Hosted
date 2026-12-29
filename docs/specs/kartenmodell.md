## 2. Begriffe und Kartenmodell

### Begriffe

Abweichende Code- und Tabellennamen erklärt [`architecture.md`](../architecture.md#inhalte-und-karten).

| Begriff | Bedeutung |
| --- | --- |
| Stapel (Deck) | Hierarchisch geordnete Sammlung von Karten mit eigenen Lernoptionen |
| Inhalt (Note) | Einmal gespeicherte Felder mit Rollen, Tags, Medien und Markierung; erzeugt eine oder mehrere Karten |
| Karte (Card) | Eigenständig planbare Abfrage eines Inhalts mit Stapel, eigenem Lernstand, Flagge und Aussetzung |
| Variante | KI-Umformulierung einer Karte ohne eigenen Lernstand oder Termin |
| CoRe-Modus | Stapeleinstellung `An` oder `Aus` für Content Repetition |
| Lernstand (Review State) | Persönlicher Planungszustand einer Karte: Phase, Termin, Gedächtniswerte |
| Bewertungsereignis (Review Event) | Unveränderlicher Eintrag einer Bewertung oder einer manuellen Aktion am Lernstand |
| Haltbarkeit | Tage, bis die Erinnerung an eine Karte auf 90 % fällt; folgt dem Gedächtnis, nicht der Zielerinnerung |
| Reife | Aus dem Lernstand abgeleitete Stufe `Neu`, `Lernen`, `Jung` oder `Reif`; nie gesammelt oder gezählt |
| Tag | Schlagwort eines Inhalts im Anki-Format; `::` bildet die Hierarchie |
| Flagge | Farbige Kennzeichnung einer Karte (1–7 wie in Anki), auf Wunsch mit eigenem Namen |
| Lernbremse | Zustand einer wiederholt vergessenen Karte (Anki „Leech“); getrennt von der Aussetzung |
| Aussetzen | Karte pausieren, bis sie reaktiviert wird; der Lernstand bleibt unverändert |
| Zurückstellen | Karte bis zum nächsten Lerntag aus der Runde nehmen |

### Inhalt, Karte und Variante

Ein Inhalt wird einmal gespeichert; planbar sind seine Karten ([ADR-032](../decisions.md#adr-032--inhaltsmodell-note-und-card)).

```schaubild
Titel: Ein Inhalt, mehrere Karten, ein Lernstand je Karte
Folge:
Inhalt | Felder mit Rollen, Tags, Medien, Markierung
-> erzeugt eine oder mehrere
Karte | eine Abfrage: Richtung, Lücke oder Maske; dazu Stapel, Flagge, Aussetzung
-> besitzt genau einen
[erfolg] Lernstand | Phase, Termin, Haltbarkeit; aus dem Bewertungsverlauf berechnet
Pfeil: bei eingeschaltetem CoRe-Modus zusätzlich
Folge:
Karte
-> hat keine bis mehrere
[primär] Variante | andere Formulierung von Frage und Antwort
-> teilt
[erfolg] Lernstand der Karte | eine Antwort auf die Variante zählt wie eine Antwort auf die Karte
```

- Der Inhalt besitzt Felder, Tags, Medien und Markierung genau einmal; jede Karte besitzt Stapel, Abfrage, Status, Lernstand und Varianten.
- Medien sind optionaler Teil eines Inhalts, kein eigener Kartentyp. Die Karte speichert nur Verweise; die Dateien liegen im Medienspeicher des Kontos.
- Gespeichert werden Felder, nie die fertig dargestellte Karte.
- **Bewusst nicht:** Quelldokumente, Inhaltsversionen, ein CoRe-eigenes Export- oder Importformat.

### Inhaltsformen

- **Frage–Antwort:** optional mit Rückrichtung; dann entstehen zwei unabhängige Karten mit eigenem Lernstand.
- **Lückentext:** Jede Lückengruppe ist eine eigene Karte. Bei Importen zählen die Lücken aller Felder, die die Vorlage als Lückentext zeigt, auch die eines Felds namens „Extra“ oder „Quelle“.
- **Auswahl:** Single Choice (genau eine richtige von mindestens zwei Optionen), Multiple Choice (mindestens eine richtige; alle dürfen richtig sein) und Kprim (beliebig viele Aussagen, jede richtig oder falsch; nur aus Anki-Importen). Ein Inhalt ergibt genau eine Karte, nicht mit Lücken oder Rückrichtung kombinierbar.
- **Bildverdeckung:** Jede Maskengruppe ist eine eigene Karte ([Bildverdeckung](erstellen-import.md#bildverdeckung)).
- **Antwort eintippen:** Bei Frage–Antwort-Karten und bei importierten Lückentexten mit `{{type:cloze:Text}}` auf der Vorderseite vergleicht CoRe die Eingabe Zeichen für Zeichen. Bei Lückentexten erscheint das Eingabefeld unter der Frage. Nach dem Aufdecken steht der Vergleich unter dem gelösten Satz oder an der von der Originalvorlage vorgesehenen Stelle. Mehrere Lösungen derselben Gruppe trennst du durch Komma und Leerzeichen. Sind alle gleich, genügt eine Eingabe. Die Bewertung wählst du selbst. Normale und selbst erstellte Lückentexte bleiben ohne Eingabefeld.
- **Zusätzliche Felder** tragen eine Rolle: `Zusatzfrage` (Teil der Frage, in Rückrichtung Teil der Antwort), `Hinweis` (vor der Antwort aufdeckbar), `Zusatz` und `Quelle` (erst nach der Antwort), `Notiz` (nur im Editor).
- Felder sind formatierter Text, der vor Speicherung und Darstellung bereinigt wird.

### Kartendarstellung

- Review, Vorschau, Editor und Importvorschau zeigen dieselbe Karte gleich, im CoRe-Design.
- Beim Aufdecken bleibt die Frage stehen; die Antwort folgt und wiederholt die Frage nicht.
- Text, den der Autor im Feld selbst versteckt, bleibt wie in Anki versteckt. Beim Eintippen zählen die Töne des Felds nicht mit.
- Generisch übersetzte Importe zeigen auch im CoRe-Design Text, Reihenfolge, Abschnitte und Bilder ihrer Vorlage, nur nicht deren Gestaltung. Was die Vorlage versteckt oder erst ein Script oder Bedienelement zeigt, steht vorn nicht und folgt nach der Antwort als Zusatz. `Zusatz`, `Quelle` und `Notiz` bleiben vorn auch dann aus, wenn die Vorlage sie dort zeigt. Baut erst ein Script die Vorderseite auf, stehen die Fragefelder unter dem Text, den die Vorlage selbst zeigt; eingeklappte Abschnitte sind dann Hinweise und folgen darunter. Bei importierten Bildverdeckungen und Auswahlfragen gilt: Das Bild mit seinen Masken steht an seinem Platz in der Vorlage; Optionen und Lösung zeigt CoRe selbst, deren Beschriftung in der Vorlage entfällt.
- Im Editor ergänzte Felder eines Imports kennt dessen Vorlage nicht. Sie folgen ihrer Rolle nach unter der Karte, auch im Originallayout und neben einem Script.
- Single Choice deckt mit der Auswahl auf, Multiple Choice und Kprim erst nach ausdrücklicher Prüfung.
- **Ausnahme Originallayout** ([ADR-047](../decisions.md#adr-047--originallayout-importierter-karten)): Generisch übersetzte Importe, deren Notiztyp ohne Script eigene Bausteine gestaltet, erscheinen ohne Schalter im Layout ihres Autors, mit CoRe-Bedienung und in CoRes Grundschrift; schlecht lesbare Farben gleicht CoRe an, auch im dunklen Design. Farbregeln der Vorlage für helle und dunkle Geräte folgen dem in CoRe gewählten Design. Was der Autor sichtbar gestaltet hat, bleibt. Passt das CSS nur Ankis Standardkarte an (etwa Schrift, Farben, Bildgröße, Lücken), gilt das CoRe-Design. Auch hier bleibt die Frage beim Aufdecken stehen: Zeigt die Rückseite einer Frage–Antwort-Karte nichts von der Frage, setzt CoRe sie davor; wiederholt sie einen Teil, gilt das Layout des Autors. Bei leerer Vorderseite gilt das CoRe-Design mit Hinweis.
- Formeln werden gesetzt, ein `[latex]`-Block als Text mit seinen Formeln ([ADR-067](../decisions.md#adr-067--mathjax-als-reserve-hinter-katex)). Enthält ein solcher Block, was nur LaTeX selbst kann (etwa Tabellen oder Zeichnungen), kommt beim Import Ankis fertiges Bild aus dem Paket an seine Stelle. Ein unbekannter Befehl steht wie in Anki rot in der Formel; lässt sie sich gar nicht setzen, bleibt der Quelltext sichtbar. MathML zeigt der Browser, außer wenn eine Lücke mitten darin liegt: Dann bleiben ihre Zeichen als Text.
- Beschriftet eine importierte Vorlage ein Feld selbst, steht im CoRe-Design diese Überschrift statt des Feldnamens; über leeren Feldern und vor Inhalten, die schon damit beginnen, steht keine.
- Webinhalte ([ADR-065](../decisions.md#adr-065--webinhalte-als-link-warnbilder-unscharf-überschriften-des-autors)): Eine eingebettete Webseite erscheint an ihrer Stelle als beschrifteter Link, ein YouTube-Video auch dann, wenn sein Einbettungscode als Text im Feld steht; er führt zur Videoseite und behält die Startzeit. Vor dem Klick geht keine Anfrage hinaus. Nur `http` und `https`.
- Warnbilder: Definiert die Vorlage `.blur` als Unschärfe für Bilder, bleiben diese Bilder in jeder Darstellung unscharf, bis jemand sie antippt oder per Tastatur auslöst; lässt sich die Vorlage nicht laden, vorsorglich ebenso. In Antwortoptionen, wo ein Antippen wählt, zeigt eine eigene Aktion alle zugleich. Das gilt nur für die aktuelle Anzeige, wird nicht gespeichert und erst danach lässt sich das Bild vergrößern. Der Editor und Bildverdeckungen sind ausgenommen.
- **Scripts aus Vorlagen** ([ADR-064](../decisions.md#adr-064--karten-scripts-in-einem-interpreter-ohne-außenwelt)) laufen nur in einer abgeschlossenen Umgebung, aus der allein der Text der fertigen Karte herauskommt. Für sie gilt:
  - Kein Netz, kein Speicher, kein Zugriff auf App, Lernstand oder andere Karten. Bilder, Töne und Schriften kommen nur aus dem Paket; Links bleiben nur, wenn der Autor sie so geschrieben hat. Setzt die Vorlage Kartentext in die Adresse ein, fragt CoRe vor dem Öffnen nach und zeigt die vollständige Adresse.
  - Jeder Lauf endet nach einer festen Zahl von Rechenschritten, und dieselbe Karte sieht auf jedem Gerät gleich aus. Gemischte Optionen stehen auf Vorder- und Rückseite gleich und bei der nächsten Wiederholung neu.
  - Die Karte erscheint im Originallayout, auch ohne eigene Bausteine. Die Vorderseite zeigt, was Anki dort zeigt; eingetippt wird wie sonst über CoRe.
  - Knöpfe, Auswahl und Aufklappen der Vorlage wirken wie in Anki, ändern aber nie eine Bewertung. Auswahllisten und Textfelder einer Vorlage bleiben in Safari ohne Wirkung.
  - Gelingt der Lauf nicht vollständig, erscheint die Karte wie ohne Scripts, nie halb. Vorn steht dann nicht, was die Vorlage oder ihr Script dort versteckt; bleibt so keine Frage übrig, sagt das ein Hinweis. Vor dieser Regel importierte Stapel brauchen für Vorlagen mit eigenen Script-Dateien einen Reimport; fehlt dem Paket selbst eine verlangte Datei, bleiben sie auch danach ohne Scripts. Eine Bibliothek aus dem Netz wird nie geladen; die Karte gilt nur, wenn ihre Scripts ohne sie auskommen.
  - Gezeigt wird der Stand nach einer Sekunde Kartenzeit, nach jedem Klick eine Sekunde später. Was auf der Rückseite binnen einer Minute Kartenzeit noch hinzukommt, steht gleich mit da. Ändert sich dort Gezeigtes oder vorn überhaupt noch etwas, bleibt es beim ersten Stand, denn vorn kann das Spätere die Lösung sein; das sagt ein Hinweis, ebenso, wenn eine Vorlage nie zur Ruhe kommt.
  - Uhren und Countdowns zeigt CoRe nicht, denn sie stünden still; auch die kurze Meldung an ihrer Stelle, wenn die Zeit um ist, fehlt. Stehen dort noch andere Wörter, etwa die Frage, oder verschwindet daneben eine feste Zahl, sagt es ein Hinweis. Eine leere Stelle bleibt nicht zurück.
  - Auswahlfragen und Bildverdeckungen, die CoRe selbst erkennt, behalten ihre CoRe-Bedienung; ihre Scripts laufen nicht.

### Tags

- Tags werden genau wie in Anki gespeichert und erst in der Oberfläche vereinfacht ([ADR-045](../decisions.md#adr-045--tags-flaggen-und-lernbremse-ankitreu-speichern)); ein späterer Export bleibt verlustfrei möglich.
- Tags, die sich nur in Groß- und Kleinschreibung unterscheiden, sind ein Tag; die zuerst gespeicherte Schreibweise gilt.
- Eine Tag-Änderung ist keine Inhaltsänderung: Sie wirkt sofort und hält spätere Import-Updates der Felder nicht auf.
- Ein importierter Inhalt merkt sich die Tags seines letzten Imports getrennt von den eigenen.
- Ein Reimport führt Tags zusammen: Lokale Ergänzungen und Entfernungen bleiben, im Paket neue kommen dazu, entfallene gehen.

### Flaggen, Markierung und Lernbremse

- Flaggen sind die sieben Anki-Farben je Karte; eigene Namen gelten kontoweit. Anki-Flaggen werden übernommen, Flaggennamen nicht, weil das Paket sie nicht enthält.
- Die Markierung gehört zum Inhalt (Anki-Tag `marked`), die Lernbremse zur Karte (Anki-Tag `leech`); beide erscheinen danach nicht mehr als Tag.
- Die Lernbremse kennzeichnet eine Karte, wenn ein `Nochmal` in der Wiederholung die kontoweite Fehlerschwelle (Standard 8) erreicht, danach je halbe Schwelle, nie rückwirkend. Sie setzt nie aus und lässt sich zurücksetzen.

### Stapel

- Stapel sind privat.
- Stapel bilden eine Hierarchie ohne Tiefenlimit ([ADR-041](../decisions.md#adr-041--stapelhierarchie-und-stapelsammlung)); ein Elternstapel fasst alle Unterstapel zusammen. Standard ist je Ebene alphabetisch wie in Anki.
- Jeder Stapel trägt eigene Lernoptionen. Ein neuer Stapel erhält den Standard als eigene Werte.
- Verschieben macht einen Stapel samt Unterbaum zum direkten Unterstapel des Ziels oder zum Hauptstapel. Ausgeschlossen sind nur der Stapel selbst und seine Nachfahren. Importherkunft und Tags bleiben.
- Das Löschen eines Stapelbaums ist endgültig, auch gegen späteren Sync, und nennt vorher Unterstapel und Kartenzahl.
- Je Stapel zeigen `Heute` und `Lernen` die Tageszahlen `Neu`, `Offen` und `Fällig` nach [Tagesrunde und Limits](lernen.md#tagesrunde-und-limits); Elternstapel zählen ihren Teilbaum. `Lernen` sortiert auch danach oder Z–A, je Ebene, bei Gleichstand alphabetisch.
- Ein geöffneter Stapel bündelt Unterstapel, die Karten des ganzen Teilbaums, Zusammenfassungen, Mindmap und Quizze; gelernt wird aus den Unterstapeln.
- Jede Stapelwahl zeigt den vollständigen Pfad, damit gleichnamige Unterstapel unterscheidbar bleiben.
