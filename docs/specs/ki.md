## 6. KI-Funktionen

### Anbindung und Datenschutz

```schaubild
Titel: Weg jeder KI-Anfrage
Folge:
App im Browser | Auftrag oder Varianten-Vorausschau mit bereinigtem Text
-> nur angemeldet
Eigene Server-Route | prüft Anmeldung, Herkunft und Größe; hält den Schlüssel
-> ohne Speicherung, ohne Training
[primär] Modell über OpenRouter | ein festes Modell, eine strukturierte Antwort
-> Antwort
Prüfung | Struktur und Grenzen werden validiert
-> nur wenn gültig
[erfolg] Ergebnis in der App | Antwort, Variante oder Entwurf
```

- KI-Anfragen laufen ausschließlich über die freigegebenen Server-Routen ([ADR-011](../decisions.md#adr-011--schmale-ki-routen-über-openrouter)). Der Browser spricht nie direkt mit dem Anbieter; der Schlüssel liegt nur auf dem Server.
- Jede Funktion nutzt ein serverseitig festgelegtes, bezahltes Modell über OpenRouter, das Texte weder speichern noch damit trainieren darf; welches, nennt [`architecture.md`](../architecture.md#api-vertrag).
- An die KI geht nur der bereinigte Text, den die jeweilige Funktion braucht: nie Medien, Tags, Kennungen oder Lerndaten.
- Die KI antwortet in einer vorgegebenen Struktur. Eine Antwort, die die Struktur oder ihre Grenzen verletzt, wird verworfen statt angezeigt.
- KI läuft nur auf ausdrückliche Aktion; nur Varianten für die nächsten Karten entstehen [von selbst](#kartenvarianten-erzeugen). Jede Anfrage hat eine feste Frist; Fehler ändern nichts und werden nicht automatisch wiederholt, außer beim Variantenvorrat.
- Die Kosten begrenzen das [Kontingent](#kontingent-und-tarif) je Konto und das Limit des Schlüssels; jede Anfrage wird mit ihren Kosten protokolliert, ohne Inhalte.
- Prompt, Antwortstruktur oder Modell ändern sich nur mit gemessenem Nachweis ([ADR-049](../decisions.md#adr-049--ki-änderungen-nur-mit-eval-nachweis); Stand unter [KI-Eval](../ai-eval.md)).
- **Bewusst nicht:** Modellwahl durch Nutzer, Ersatzmodelle ohne Speicherverbot, Serverwarteschlange, gespeicherte Chatverläufe.

### Kontingent und Tarif

| Je Monat | Free | Plus | Pro |
| --- | --- | --- | --- |
| Varianten | 300 | 10.000 | 100.000 |
| KI hilft | 50 | 1.000 | 5.000 |
| Zusammenfassungen, jeweils samt Mindmap | 3 | 50 | 200 |
| Quizze | nicht enthalten | 30 | 150 |
| Karten aus einer Quelle (Dokumente) | nicht enthalten | 30 | 150 |

- Jedes Konto beginnt mit Free. Der Monat ist der Kalendermonat in UTC.
- Es zählen nur Ergebnisse, keine Fehler, Abbrüche ohne Ergebnis oder nicht umformulierbaren Karten. Ein Quiz und ein Quellenauftrag zählen je einmal, unabhängig von ihrer Länge. Begonnene Aufträge ohne Ergebnis sind auf das Fünffache des Kontingents begrenzt.
- Ist ein Kontingent leer oder eine Funktion nicht enthalten, bleiben Lernen, vorhandene Inhalte und die anderen KI-Funktionen nutzbar.
- Fehlt das Kontingent oder die Funktion, sagt die App das vor dem Start statt der Eingaben, nennt den Tag des nächsten Kontingents oder den kleinsten passenden Tarif und führt dorthin. Solange sie den Tarif nicht kennt, etwa ohne Verbindung, entscheidet der Server.
- Im Testbetrieb wählt jedes Konto seinen Tarif in den Einstellungen selbst, ohne Bezahlung und als Testbetrieb gekennzeichnet. Dort stehen auch Verbrauch und Rest des Monats.
- Der Verbrauch bleibt bei einem Tarifwechsel stehen; ein kleinerer Tarif sperrt nur weitere Aufträge.

### Überblick der KI-Funktionen

| Funktion | Auslöser | Geht an die KI | Kommt zurück | Was daraus wird |
| --- | --- | --- | --- | --- |
| [KI hilft](#ki-hilft) | Frage zur aufgedeckten Karte | Text der Karte wie abgefragt, Hinweis-, Zusatz- und Notizfelder, die Frage, bis zu sechs frühere Antworten | eine Antwort als reiner Text | flüchtiger Verlauf, der mit der Karte endet |
| [Kartenvariante](#kartenvarianten-erzeugen) | Aktion an einer Karte oder für einen Stapel, sonst von selbst für die nächsten Karten | Frage und Antwort, Lückentext oder Frage und Optionen der Karte, Fragen ihrer vorhandenen Varianten | eine Umformulierung oder die Meldung „nicht umformulierbar“ | Variante an der Karte, falls neu und Karte unverändert |
| [Zusammenfassung](#ki-zusammenfassung) | Erstellen einer Fassung | lesbare Inhalte des Stapels, optional eine Quelle, die Wünsche als getrennter Auftrag | Abschnitte, Stichpunkte, Belege, Querbezüge | ungespeicherter Entwurf; den Text baut die App |
| [Karten aus einer Quelle](erstellen-import.md#automatisch-aus-einer-quelle) | Erstellen mit einer Quelle oder eines [Quiz](lernmaterialien.md#quiz) | Auftrag als getrennte Daten, je Anfrage ein Abschnitt der Quelle mit Stellen oder Lerninhalte zur Auswahl | belegte Lerninhalte, Auswahl oder belegte Kartenvorschläge mit Hinweisen | ungespeicherte Vorschläge; Karten erst nach Übernahme |

### KI hilft

Eine Lernhilfe zu genau der aufgedeckten Karte oder einer [Quizfrage](lernmaterialien.md#quiz).

- Angeboten werden Erklären, ein Beispiel und eine eigene Frage.
- Die KI sieht die Karte so, wie sie abgefragt wurde: Bei Lückentext ist nur die eigene Lücke verdeckt, bei Auswahlfragen sind richtige und falsche Optionen benannt. Das Quellenfeld bleibt auf dem Gerät.
- Der Verlauf bleibt nur, solange die Karte offen ist, und wird nie gespeichert; ein Kartenwechsel bricht eine laufende Anfrage ab.
- Bildverdeckungen und Karten ohne lesbaren Text bekommen keine Lernhilfe.
- **Bewusst nicht:** Chat ohne Kartenbezug, Bilder.

### Kartenvarianten erzeugen

Eine Variante fragt denselben Inhalt mit anderer Formulierung ab.

- Varianten gibt es für Frage–Antwort-, Lückentext- und Auswahlkarten; Bildverdeckungen und Karten ohne Fragetext erhalten keine.
- Die KI erhält den Text der Karte in begrenzter Länge und die Fragen vorhandener Varianten, damit die neue sich unterscheidet. Sie soll die Frage möglichst anders beginnen; das ist eine Anweisung, keine Prüfung.
- Bei diesen Kartenformen prüft CoRe, dass gleich bleibt, was abgefragt wird; eine Variante, die das verletzt, wird abgewiesen, auch nach eigener Bearbeitung:
- **Lückentext:** dieselbe Lückengruppe mit derselben Lösung. Andere Lücken stehen als Text, die Lösung nie im übrigen Text. Die Variante hat keine Anki-Vorlage und wird auch dann ohne Eingabefeld gezeigt, wenn die importierte Karte zum Eintippen auffordert.
- **Frage–Antwort mit Eingabe:** Die Antwort bleibt zeichengleich, und auch die Variante wird eingetippt.
- **Auswahl:** dieselben Optionen, jede gleich richtig oder falsch, ohne gewonnene oder verlorene Verneinung; die Variante hat eine eigene feste Reihenfolge, bearbeitbar ist nur die Frage. Karten mit zu langem Text, weniger als zwei oder mehr als zehn Optionen erhalten keine Varianten.
- Ergibt eine Karte keinen erkennbaren Sinn oder braucht sie privaten Kontext, meldet die KI sie als nicht umformulierbar, statt eine Deutung zu erfinden. Das oder drei abgewiesene Ergebnisse in Folge sperren die Karte für Stapelläufe und Vorausschau, bis ihr Inhalt sich ändert oder ein eigener Versuch gelingt.
- Eine Karte erhält Varianten bis zur Höchstzahl aktiver Varianten ihres Stapels. Gespeichert wird nur, wenn sie während der Anfrage unverändert blieb und die Formulierung neu ist.
- **Vorausschauend:** Fehlt einer reifen Karte die nächste Variante, entsteht sie im geöffneten Tab ohne eigene Aktion ([ADR-011](../decisions.md#adr-011--schmale-ki-routen-über-openrouter)): für die nächsten zehn Karten der Sitzung, danach für die gezeigte und die beantworteten, deren Variante der nächsten Wiederholung dient. Kommende Karten gehen immer vor, damit schnelles Lernen die Erzeugung nicht einholt. Je Karte läuft im Tab höchstens eine Anfrage; vor dem Speichern prüft CoRe erneut, ob sie noch fehlt. Eine Sitzung erzeugt so höchstens 200 Varianten; gescheiterte und anderswo erledigte Anfragen zählen nicht. Dieselbe Karte wird je Stufe und Sitzung nur einmal angefragt, und nach fünf Fehlern in Folge pausiert die Vorausschau fünf Minuten. Lernen wartet nie auf die KI, außer beim [Lernstart im Importabschluss](erstellen-import.md#anki-import); eine gezeigte Frage bleibt bis zur Antwort. Fehlt eine Variante, kommt das Original ohne Hinweis; den Grund trägt nur eine Feedback-Meldung.
- **Vorrat:** Außerhalb der Sitzung hält CoRe Varianten so bereit, dass jeder Stapel und Unterstapel umformuliert beginnen kann: Jeder Stapel mit eingeschaltetem CoRe-Modus hat eine für seine ersten 5 reifen Karten, die heute oder morgen fällig sind. Für den geöffneten oder gerade importierten Stapel sind es samt Unterstapeln 15, auch für noch nicht fällige Karten. Es zählt die Reihenfolge, in der eine Sitzung des Stapels fragt, nach Überfälligkeit oder Abrufwahrscheinlichkeit. Der geöffnete oder importierte Stapel kommt immer und zuerst dran, danach alle Stapel reihum mit je einer Karte. Ergänzt wird im geöffneten Tab nach dem Start, einer Sitzung, einem Import, geänderten Stapeleinstellungen und bei Netzrückkehr, beim Wechsel der Ansicht für alle Stapel höchstens alle zehn Minuten. Auf Wunsch umfasst der Vorrat eines importierten Stapels alle fälligen Karten ohne Variante; dieser Wunsch gilt, bis alle versorgt sind oder der Tab schließt. Fünf Karten überbrücken bei drei Sekunden je Karte eine übliche Anfrage, zehn die längste von 30 Sekunden; fünf weitere gleichen einen Lernstart direkt nach dem Import aus. Der Vorrat zählt zum Kontingent und hat keine eigene Grenze. Fehler bleiben still.
- **Für einen Stapel:** Eine Erzeugung gibt nacheinander allen Karten des Stapelbaums mit CoRe-Modus und ohne aktive Variante je eine und speichert jede sofort; wahlweise nur den heute fälligen, die eine bräuchten. Die Stapeleinstellungen nennen beide Zahlen. Für eine Auswahl von Karten steht vor dem Start fest, wie viele Varianten entstehen.
- Die Stapelerzeugung läuft im offenen Tab, höchstens eine zugleich, mit Fortschritt. Abbrechen behält Erzeugtes; ein Fehler, der jede Karte träfe, hält den Lauf mit Grund an. Nicht umformulierbare und gescheiterte Karten zählt das Ergebnis getrennt; gescheiterte und offene lassen sich direkt erneut versuchen, gesperrte zeigt die Kartenverwaltung.
- Varianten aus einer älteren Fassung der Erzeugung ihrer Kartenart lassen sich nach Rückfrage mit Anzahl ersetzen und ihre Sperren erneut versuchen. Jede bisherige bleibt aktiv, bis die neue ihrer Karte gespeichert ist; Karten und Lernstand bleiben.
- **Bewusst nicht:** neu erfundene falsche Optionen, weil sie versehentlich stimmen könnten.

### KI-Zusammenfassung

Aus den Karten eines Stapels entsteht eine gegliederte, belegte Fassung zum Lesen.

- **Material:** die Karten des Stapels, auf Wunsch samt Unterstapeln, und optional eine angehängte Quelle (PDF, Text, Markdown, CSV, TSV). Die Quelle kann die Karten ergänzen oder ersetzen und wird nicht gespeichert.
- Jeder Inhalt geht genau einmal ein, gleich wie viele Karten er hat; Varianten zählen nicht. Bei Auswahlkarten sind richtige und falsche Optionen unterschieden.
- Das Material wird vor der Anfrage vollständig geladen. Ist es größer als die Obergrenze (3.000 Inhalte oder 400.000 Zeichen), wird die Erstellung sichtbar abgewiesen, nie still gekürzt.
- **Wünsche:** Länge, Darstellung, Lernziel, Fokus, Beispiele, sichtbare Verweise (vorab aus). Die Länge (etwa 1–2, 3–5 oder 6–10 Min. Lesezeit) setzt auch den Detailgrad. Die Wünsche sind ein eigener Auftrag; Fokus und Material überschreiben die Anweisungen nicht.
- **Materialtreue:** Die KI darf nur wiedergeben, was im Material steht. Definitionen, Zahlen, Einheiten, Formeln, Verneinungen, Bedingungen und Ausnahmen bleiben; Widersprüche nennt sie mit beiden Fundstellen, Lücken als Hinweis. Bei knapper Länge gehen Fokus und zentrale Konzepte vor; wenig Material wird nicht aufgefüllt.
- **Antwort:** Hauptabschnitte mit höchstens einer Ebene Unterabschnitten, darin Absätze und Stichpunkte aus Stichwort und Aussage, je Abschnitt Verweise auf das Material und optional belegte Querbezüge.
- Den Text baut die App aus dieser Struktur. Kartenverweise führen zu vorhandenen Karten, Quellverweise nennen Datei und Seite. Abgewiesen werden unbekannte Verweise, leere Hauptabschnitte und abgeschnittene Antworten; leere Unterabschnitte und unbelegte Querbezüge entfallen.
- Das Ergebnis öffnet als ungespeicherter Entwurf unter dem Stapelnamen; Modell, Promptfassung und Erstellungszeit bleiben an der gespeicherten Fassung.
- Abbrechen beendet die Anfrage, eine verspätete Antwort verfällt. Ein Fehler erhält den Auftrag.
- Bilder, Ton und gescannte Seiten ohne Text werden nicht ausgewertet; was ausgelassen wurde, steht im Ergebnis.
- **Grenze:** Der Prompt allein garantiert keine Faktentreue; deshalb die Belege. Ausgabesprache ist Deutsch.
