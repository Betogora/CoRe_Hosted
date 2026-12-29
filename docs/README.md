# CoRe

## Einstieg

| Frage | Direkt zum Thema |
| --- | --- |
| Was funktioniert? | [Produktstand und Grenzen](status.md) |
| Was steht an? | [Jetzt](todo.md#jetzt), [vor Release](todo.md#vor-release), [Entscheidung erforderlich](todo.md#entscheidung-erforderlich), [später](todo.md#später) |
| Wie prüfe ich Verhalten? | [Kernjourneys](journeys.html), [Specs als Leseseite](specs.html), [Themenindex mit Quelldateien](specs.md) |
| Was sehe ich in der App? | [Screens und UI-Bausteine](ui-elements.html), [Kartenbausteine](card-types.html), [Anki und CoRe im Kartenatlas](kartenatlas.html) |
| Wie ist die Qualität? | [KI-Eval](ai-eval.html), [Performance](test-portfolio.md#performance-gates), [Abnahme](specs/qualitaet.md#beta-abnahme) |
| Wo liegt die Verantwortung? | [Technische Leseseite](reference.html), [Systembild](architecture.md#systembild), [Modulkarte](modules.md), [Entscheidungen](decisions.md) |

Die [Startseite](index.html) bündelt Produktstand, Wegweiser und Aufgaben. Die Seiten funktionieren lokal oder über `npm run dev` unter `http://127.0.0.1:5190/docs/index.html`. Die Katalogtests öffnen echte Screens mit Beispieldaten über `ui-elements.html?preview=<name>`.

## Welche Datei wofür

| Frage | Quelle | Gehört nicht hinein |
| --- | --- | --- |
| Was soll das Produkt tun und warum? | [Fachkapitel](specs.md) | Oberflächendetails, Architektur, APIs, Messwerte, Runbooks, Roadmap ([Pflegeregel](#pflege-der-specs)) |
| Wie ist es gebaut, wem gehört was? | [`architecture.md`](architecture.md) | Umsetzungsdetails (stehen in Code, Kommentaren und Tests), Produktregeln, Nachweise ([Pflegeregel](architecture.md#pflege-dieser-datei)) |
| Was ist heute da, was fehlt? | [`status.md`](status.md) | Verhalten (steht in den Specs), Planung |
| Was ist warum entschieden? | [`decisions.md`](decisions.md) | offene Schritte, Layoutregeln |
| Was ist als Nächstes zu tun? | [`todo.md`](todo.md) | Erledigtes |
| Wie wird getestet und geprüft? | [`test-portfolio.md`](test-portfolio.md) | Release-Abläufe |
| Welcher KI-Prompt ist gemessen, wie lief der Hillclimb? | [`ai-eval.md`](ai-eval.md) | Prompttexte (stehen im Code), offene Evals |
| Wie wird freigegeben, zurückgerollt, wiederhergestellt? | [`operations.md`](operations.md) | Testinventur, ausgefüllte Nachweise |
| Was lief auf Production? | [`history.md`](history.md) | heutiger Vertrag, Arbeitsdetails (stehen in Commits) |
| Wie verhält sich Anki? | [`anki-format-analysis.md`](anki-format-analysis.md) | CoRes Übersetzung (steht in der Architektur) |
| Wie heißen Dateien? | [`file-naming-conventions.md`](file-naming-conventions.md) | – |

Technische Einstiege außerhalb von `docs/`:
[`AGENTS.md`](../AGENTS.md) (Regeln für Coding-Agenten),
[`apps/web/src/ui/README.md`](../apps/web/src/ui/README.md) (UI-Bausteine),
[`apps/web/src/screens/README.md`](../apps/web/src/screens/README.md) (Screen-Landkarte),
[`supabase/migrations/`](../supabase/migrations/20261223150000_anfangsschema.sql)
(Anfangsschema) und [`supabase/verify_schema_v1.sql`](../supabase/verify_schema_v1.sql)
(Struktur-, RLS- und Policy-Gate).

## Pflege

1. Eine Änderung nur in der Quelle ihrer Rolle vornehmen; andere Dokumente verlinken.
2. UI-Änderungen in den App-Quellen umsetzen und die betroffenen Demos in
   `scripts/uiCatalogDemos.tsx` mitziehen.
3. `npm run docs:build` erzeugt die Leseseiten, `npm run check:docs` prüft
   Quellenstand, Verweise, Journey-Regeln und die Zuordnung aller exportierten
   UI-Komponenten zu Demos. HTML-Dateien nie direkt bearbeiten.
4. Sichtbare Änderungen nach der
   [visuellen Pflichtmatrix](test-portfolio.md#visuelle-pflichtmatrix) ansehen;
   ein technischer Check ersetzt das nicht.

- Schaubilder stehen als `schaubild`-Codeblock im Markdown: `Titel:`, dann Zeilen aus Kästen als
  `Folge:` (mit Pfeilen) oder `Gruppe:` (nebeneinander), dazwischen `Pfeil:` nach unten. Ein Kasten ist
  `Titel | Detail`, wahlweise mit Ton davor (`[primär]`, `[erfolg]`, `[warnung]`, `[gefahr]`, `[info]`);
  `-> Text` beschriftet den nächsten Pfeil einer Folge.
- `architecture.md` ändert sich nur mit einem Eigentümer, einer Invariante
  oder einer öffentlichen Schnittstelle.
- Zuerst den Themenindex lesen und nur die betroffenen Kapitel und verlinkten Verträge laden. Bei größeren Änderungen den Bereich auf Widersprüche, Dopplungen und abgelöste Regeln prüfen. Lokale Memories sind keine Vertragsquelle.
- `docs/specs.md` wird aus den Fachkapiteln erzeugt. Dateinamen und verlinkte Überschriften stabil halten. Jeder Abschnitt hat einen Eigentümer. Neue Regeln ersetzen ihre Vorgänger. Bei langen Abschnitten die Gliederung prüfen, ohne Beispiele oder Abnahmen für ein Größenlimit zu opfern.
- `npm run check:docs` meldet Abschnitte über 600 Wörter und prüft Kapitel, Querverweise, ADR-Nummern und Modulpfade. Der CI-Bericht zählt geänderte Regelpunkte als Orientierung. Eine Umformulierung zählt als Entfernung und Ergänzung.
- Erledigtes verschwindet aus `todo.md`; Details stehen in Commit und Pull
  Request, Production- und Datenbankschritte als Betriebsnachweis in `history.md`.
- Gestaltungsvarianten werden als Screenshots vorgelegt, auf Wunsch per
  `visual-ab-review` als temporäre Vergleichsseite, die danach gelöscht wird.
- Historische Roadmaps, Audits und Zwischenstände bleiben nur in Git.
- `npm run mascots:build` erzeugt den lokalen Maskottchen-Vorrat unter
  `output/mascots/` (nicht im Repository); das App-Logo entsteht in `docs:build`.

## Wann ein ADR entsteht

Nur wenn alle drei Punkte zutreffen:

- Die Entscheidung betrifft mehrere Module oder Bereiche oder ist schwer umkehrbar (Datenmodell, Persistenz, Sicherheit, Anbieter, Kosten, Datenschutz).
- Ihr Grund steht weder im Code noch in den Specs, weil er Alternativen abwägt.
- Ohne Festhalten würde sie wahrscheinlich erneut diskutiert oder versehentlich umgekehrt.

Ändert sich eine Entscheidung, wird ihr Text aktualisiert; eine aufgehobene wird
gelöscht. Nummern bleiben stabil.

## Pflege der Specs

Je Funktion zuerst den Zweck, dann Regeln und Daten beschreiben. Bei strittigen Grenzfällen ein prüfbares Beispiel ergänzen. Gemeinsame Abnahmekriterien in den Kernjourneys verlinken.

- **Zweck:** wozu es sie gibt, in einem Satz.
- **Regeln:** was unter welcher Bedingung geschieht, in fachlichen Begriffen.
- **Daten:** was gespeichert wird, was erhalten bleibt und was Gerät oder Konto verlässt. Bei KI: was hineingeht, was zurückkommt und was daraus wird.
- **Entscheidungen:** der gewählte Weg und bewusste Grenzen („Bewusst nicht“), mit Verweis auf das ADR, wenn es eines gibt.
- **Zahlen** nur, wenn sie das Verhalten fachlich bestimmen (Schwellen, Standards, Obergrenzen).

Nicht hinein gehört:

- **Oberfläche:** Bedienelemente, Beschriftungen, Anordnung, Maße, Farben, Breakpoints, Tastenkürzel, Gesten und Eingabegeräte. Das steht im Code und im [UI-Katalog](ui-elements.html).
- **Zustände einzelner Ansichten** (Laden, leer, Fehler, Bestätigung) und Meldungstexte. Dafür gelten einmal die Regeln unter [Rückmeldungen und Zuverlässigkeit](specs/qualitaet.md#rückmeldungen-und-zuverlässigkeit).
- **Technik:** Module, Tabellen, Routen und Protokolle stehen in [`architecture.md`](architecture.md), Messwerte und Budgets in [`test-portfolio.md`](test-portfolio.md), Offenes in [`todo.md`](todo.md).
- **Vollständige Aufzählungen,** die die App selbst zeigt (Suchsyntax, Tastenkürzel, Formatlisten).

Probe: Ein Satz gehört hinein, wenn er nach einer Neugestaltung der Oberfläche unverändert gälte und eine Abweichung ein fachlicher Fehler wäre.

Form: Stichpunkte, ein Gedanke je Punkt. Eine neue Regel ersetzt die alte. Hängen Funktionen voneinander ab, steht ein `schaubild`-Block beim Text und wird mit ihm geändert (siehe [Pflege](#pflege)). In Schaubildern sind KI-Schritte blau, Ergebnisse grün markiert.
