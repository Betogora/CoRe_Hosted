# Produktstand

CoRe ist als Web-App für das Lernen mit eigenen Stapeln nutzbar. Die Freigabe für externe Nutzer steht aus.

## Was funktioniert

- Konto, Tagesübersicht, manuelle Erstellung, Bildverdeckung, Anki- und Textimport, Kartenverwaltung und Lernen mit FSRS-7.
- Prüfungsplanung, Statistik, Simulator, KI-Varianten und Lernhilfe, Quellenkarten, Zusammenfassungen, Mindmaps und Quiz.
- Lokale Replik mit Sync und Offline-Lernen. Die [Kernjourneys](journeys.html) zeigen Abläufe und Abnahmebedingungen.

## Grenzen

- APKG bis 2 GiB lokal. Magic Link erscheint nur mit expliziter Freischaltung. Vollständige Kontoauskunft und Löschung fehlen.
- Bekannte Risiken beim Abgleich betreffen [Löschkonflikte](todo.md#sync-nach-importen) und [paralleles Bearbeiten in zwei Tabs](todo.md#synchronisation-in-zwei-tabs).
- Die manuelle Produkt-, Geräte- und Betriebsabnahme ist offen. [Prioritäten](todo.md#jetzt), [Release](todo.md#vor-release) und [Entscheidungen](todo.md#entscheidung-erforderlich) stehen in der Aufgabenliste.
- [KI-Qualität](ai-eval.html) und [Leistungsziele](test-portfolio.md#performance-gates) getrennt prüfen. Labormessungen ersetzen keine Gerätetests.

- **Bewusst nicht ausgeführt:** Template-JavaScript, Add-on- und Custom-Filter, native LaTeX-Toolchains und nicht browserfähige Codecs bleiben erhalten, laufen aber nicht.
- **Bewusst anders als Anki:** Lücken, die nur in einem Feld außerhalb der Frage stehen, ergeben keine Karte (Anki erzeugt eine mit leerer Vorderseite). `{{C1::…}}` mit großem C gilt als Lücke, in Anki nicht; gespeicherte Inhalte hängen an dieser Lesart.
- **Begraben:** Stapelzähler zählen zwei noch unbeantwortete Geschwister bis zur ersten Antwort beide (Anki zeigt eines). Ein Gerät mit unvollständigem lokalen Katalog übernimmt Antworten erst mit dem nächsten Bootstrap in die Zähler.
- **Speicher:** Ein vollständiger 10-GB-Medienbestand ist im Browser nicht garantiert; Browser-Eviction bleibt Plattformgrenze. Die native App mit lokaler Vollreplik (ADR-036) ist nicht begonnen.
- **Gerätelokal:** Dashboard-Layout, eigene To-dos sowie Ansicht und Sortierung der Stapelliste liegen pro Konto nur im Browser und synchronisieren nicht.
