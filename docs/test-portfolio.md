# Tests und Prüfläufe

Einzige Quelle für Testkategorien, automatische und lokale Prüfläufe, die visuelle
Pflichtmatrix und die Performance-Gates. Release, Rollback und Restore stehen in
[`operations.md`](operations.md). Maßgeblich sind geschützte Produktverträge, nicht
Testzahlen oder Laufzeiten; `gate:push` und der Modultest-Runner melden ihre
Laufzeiten bei jedem Lauf selbst.

## Was wann automatisch läuft

| Auslöser | Workflow / Ort | Befehl | Blockiert |
| --- | --- | --- | --- |
| Pull Request, Push auf `main`, manuell | GitHub `ci.yml`, Job `quality` | `npm run gate:push` | ja, Pflicht-Check für `main` |
| wie oben | GitHub `ci.yml`, sechs Jobs `catalog-e2e-shard`, Sammeljob `catalog-e2e` | `npm run test:e2e:catalog` | ja, Pflicht-Check für `main` |
| Pull Request | GitHub `ci.yml`, fünf Jobs `affected-e2e-shard`, Sammeljob `affected-e2e` | `npm run test:e2e:affected:local` mit `CORE_E2E_SHARD` | ja, `affected-e2e` ist Pflicht-Check für `main` |
| Vercel-Deployment für Production | Build-Befehl in `vercel.json` | `npm run gate:push` | ja, ohne Erfolg kein Deployment |
| Vercel-Vorschau | wie oben | `npm run build` mit Bundlebudgets; den Rest prüft `quality` | ja, ohne Erfolg keine Vorschau |
| täglich 02:17 UTC, veröffentlichtes Release, manuell | GitHub `nightly-core.yml` | `npm run gate:nightly` | ja |
| montags 04:17 UTC, manuell | GitHub `weekly-performance.yml` | `npm run performance:measure:local` | ja |
| manuell | GitHub `paired-performance.yml` | `npm run performance:messlatte` und `tsx scripts/runLocalE2E.ts --gate=paired-performance` | nein, Messung |

Commits und Pushes führen lokal nichts automatisch aus, weil ein gemischter
Worktree Änderungen außerhalb des Commits enthalten kann. Ein neuer Push in einen
Pull Request bricht dessen überholten Lauf ab; Läufe auf `main` brechen nie ab.
Die zeitgesteuerten Workflows haben je genau einen blockierenden Job ohne
Abhängigkeiten oder `continue-on-error`. Jobs mit Supabase ziehen die Images
über `SUPABASE_INTERNAL_IMAGE_REGISTRY=ghcr.io`, weil `public.ecr.aws`
GitHub-Runnern wiederholt „Data limit exceeded“ meldete. Fertige
`node_modules`, Browser und die `.deb`-Pakete für WebKit kommen in `ci.yml` aus dem
Actions-Cache (`.github/actions/setup`), weil der Ubuntu-Mirror Downloads bis zu
zwölf Minuten hängen ließ; Chromiums Systempakete enthält das Runner-Image. Die
Läufe auf `main` füllen den Cache für alle Pull Requests.

## Lokale Befehle

- `npm run gate:push`: Typecheck (inkrementell) samt Modulgrenzen- und
  Obergrenzenprüfung (`scripts/verifyModuleBoundaries.ts`), Prüfung auf Ungenutztes
  (`npm run check:unused`, knip), generierte Dokumente (`npm run check:docs`),
  alle Unit-, Contract- und Integrationstests mit kompakter Ausgabe und der
  Production-Build mit Bundlebudgets laufen parallel (`scripts/runQualityGate.ts`).
  Jeder Schritt meldet seine Laufzeit; einer rot heißt Gate rot.
- `npm run gate:nightly`: Modultests, vollständige RLS- und Browser-Suite samt
  Beta-Auth-Artefakt in einem Supabase-Lauf, danach der APKG-Benchmark. Die
  Modultests laufen wegen datumsabhängiger Fälle täglich erneut.
- `npm run test:e2e:catalog`: Specs aus `tests/e2e/support/catalogSpecs.ts` über
  `playwright.catalog.config.ts`, parallel gegen den generierten Katalog oder
  vollständig abgefangene App-Flows, ohne Docker und Supabase, eigener Vite-Server
  auf Port 5195, in Chromium und WebKit (Safari; einmalig `npx playwright install
  chromium webkit`). `-- --project=chromium` nimmt nur einen; `@chromium` markiert
  Flows, die Playwrights WebKit technisch nicht ausführen kann. In CI wählt
  `CORE_CATALOG_SHARD` aus den vier Listen in `CATALOG_SHARDS`: WebKit nimmt je Job
  eine, Chromium zwei, weil es nur ein Drittel der Zeit braucht.
- `npm run test:e2e:affected:local`: wählt die Specs aus den Änderungen gegenüber
  der Merge-Basis mit `origin/main`, auch uncommittet (`scripts/affectedE2ESpecs.ts`),
  und läuft als PR-Job `affected-e2e`; lokal dient er der Fehlersuche.
  Katalogflows laufen dort nicht, sie prüft der Job `catalog-e2e` vollständig.
  In CI teilt `CORE_E2E_SHARD` die Auswahl auf fünf Jobs mit festen
  Spec-Listen (`SUPABASE_SHARDS`, nach den Testdauer-Artefakten verteilt); RLS,
  Schema-, Typprüfung und Beta-Artefakt laufen im ersten. In CI startet Supabase
  mit `--supabase-only` im Hintergrund auf Docker-Daten im Arbeitsspeicher; die Tests
  beginnen, sobald Auth und Storage antworten, und niemand stoppt den Stack. Zwei
  Worker laufen dort nebeneinander, jeder mit eigenem Testkonto. Ohne die Variable läuft lokal die ganze Auswahl.
  Geänderte Supabase-Specs laufen immer; Produktquellen wählen über ihren Bereich, Doku und
  Modultests keine, geänderte RLS-Tests die vollständige RLS-Suite. Gemeinsame
  E2E-Infrastruktur, Playwright- und Build-Konfiguration, Abhängigkeiten,
  Migrationen, App-Shell und nicht zugeordnete Produktquellen führen zur
  vollständigen Browser- und RLS-Suite. Die vollständige Suite für einen
  Release-Commit liefert ein grüner `gate:nightly`-Lauf auf genau diesem Commit
  (sonst Workflow manuell starten); für Branches ersetzt `affected-e2e` den
  manuellen Nightly-Lauf. Die visuelle Pflichtmatrix gilt je visueller
  UI-Änderung, nicht zusätzlich je Release.
- `npm run test:e2e:local`: vollständige lokale Browser-Suite mit Supabase,
  einschließlich Katalogflows und Datenbanktyp-Drift.
- `npm run test:pr:local`: Kern-RLS plus die sechs `@golden-e2e`-Flows.
  `npm run test:e2e:golden:local` führt nur die Golden-Flows aus.
- `npm run test:beta`: `gate:push`, Kern-RLS und die `@beta-core`-Flows; Magic Link
  bleibt deaktiviert. `npm run test:beta:hosted` läuft gegen eine
  gehostete URL (siehe [Hosted-Core-Smoke](operations.md#hosted-core-smoke)).
- `npm run test:rls:local`: vollständiges RLS isoliert.
- `npm run test:release:local`: Integration, komplette RLS- und Browser-Suite,
  APKG-Benchmark. `npm run test:release` stellt `gate:push` voran.

Screenshot-Matrizen der Browserflows laufen nur mit `CORE_VISUAL_OUTPUT=1`.
Ohne die Variable prüfen Flows mit Breitenschleife 390 × 844 und 1440 × 900 im
hellen Theme ohne Screenshots; die Prüfungsflows behalten zusätzlich 720 × 450
(200 %). Mit der Variable laufen alle Größen der Pflichtmatrix, betroffene
Rasterumbrüche und beide Themes.

Unter Windows kann WinNAT die Supabase-Ports reservieren
(`netsh interface ipv4 show excludedportrange protocol=tcp`); `supabase start`
scheitert dann mit „Zugriff auf einen Socket … unzulässig“. Ohne Systemeingriff
hilft, die Ports in `supabase/config.toml` für den Lauf zu verschieben und die
Datei danach zurückzusetzen; die Testskripte lesen URLs aus `supabase status`.

### Kartenatlas

Der [Kartenatlas](kartenatlas.html) zeigt dieselben selbst erstellten Notizen in Anki und CoRe, jeweils vor und nach dem Aufdecken. Die Beispiele decken typische Darstellungsformen ab. Sie messen weder deren Häufigkeit noch die Bedienung. Ankizin und Ankiphil sind durch eigene, vereinfachte Vorlagen vertreten. Die Aufnahmen zeigen den ersten Zustand ohne weitere Klicks. Beim Eingabebeispiel wird vor dem Aufdecken „Hous“ eingegeben.

Für neue Aufnahmen lokal Python mit `anki==26.5` und Pillow 12.3, den entpackten Webordner aus `aqt==26.5` und Playwright mit Chromium verwenden. Im Projektstamm `python scripts/create_card_atlas.py <Pfad-zu-_aqt/data/web>` ausführen. Die temporäre Anki-Sammlung liefert die Referenz und das APKG für den regulären CoRe-Import. Chromium zeigt Ankis Reviewer mit lokalem Webinhalt und die CoRe-Lernkarte. Die Anki-Eingabe ist für die Aufnahme nachgebildet, den Vergleich berechnet Anki selbst.

Nach Änderungen an Beispielen oder Renderer die Bilder in beiden Modi prüfen und mit `npm run docs:build` die Leseseiten erneuern. Der normale Dokumentationsbuild verwendet nur die gespeicherten Aufnahmen und braucht keine lokale Anki-Installation.

## Visuelle Pflichtmatrix

Jede visuelle UI-Änderung wird in den Viewports ihrer Stufe gerendert und anhand
von Screenshots geprüft. Die Matrix gilt für alle betroffenen Ansichten und
Zustände; Änderungen an gemeinsamen Komponenten oder der App-Shell beziehen alle
konsumierenden Screens ein. Vor einer Produktfreigabe werden sämtliche sichtbaren
Menüs und Kernjourneys geprüft.

| Ziel | Viewport in CSS-Pixeln | Stufe |
| --- | --- | --- |
| Sehr schmales Smartphone | 320 × 720 | immer |
| Schmales Smartphone | 360 × 800 | voll |
| Standard-Smartphone | 390 × 844 | immer |
| Breites Smartphone | 430 × 932 | voll |
| Desktop-Mindestziel | 1280 × 720 | immer |
| Primärer Desktop | 1440 × 900 | immer |

Die volle Stufe gilt für Navigation, App-Shell, Breakpoints, gemeinsame
Komponenten aus `apps/web/src/ui/` und Produktfreigaben.

- Bei Änderungen an Navigation, Shell oder Breakpoints zusätzlich 767 × 900 und
  768 × 900; weitere betroffene Breakpoints jeweils unmittelbar darunter und darauf.
- Light und Dark gehören immer dazu, auch wenn nur in einem Modus entwickelt wurde.
- Prüfkriterien: lesbare lange Inhalte, vollständige Beschriftungen, keine
  Überlagerungen, saubere Umbrüche, Touchziele (mit Touch-Emulation in jeder
  Breite mindestens 44 × 44 px, mit Maus 36 px für Buttons und Felder),
  Scrollbarkeit und die erreichbare letzte Aktion oberhalb fester Navigation und
  Speicherleisten. Horizontales Hauptscrolling ist unzulässig; dokumentierte lokale
  Scrollbereiche werden auf Bedienbarkeit geprüft.
- Betroffene Dialoge, Popover und Selects werden geöffnet; Entwürfe sowie Lade-,
  Fehler- und Leerzustände berücksichtigt. Bei Eingaben gehört die geöffnete
  Smartphone-Tastatur dazu. Die betroffene Kernjourney wird zusätzlich bei 200 %
  Zoom geprüft.

Änderungen an Kartendarstellung oder APKG-Import prüfen zusätzlich diese
Referenzinhalte aus `fixtures/apkg/matrix/`, je Fall in Light und Dark vor und
nach dem Aufdecken in Review und Kartenvorschau bei mindestens 390 × 844 und
1440 × 900:

| Fall | Fixture | Notiz-GUID |
| --- | --- | --- |
| Lückentext mit Mehrfachnummer, verschachtelt, in Formel | `standard-latest`, `special-latest` | `matrix-cloze`, `matrix-cloze-nested`, `matrix-cloze-math` |
| Bildverdeckung nativ und Image Occlusion Enhanced | `special-latest` | `matrix-io-native`, `matrix-ioe-1` |
| Hinweise, Zusatz und Quellen-Link | `special-latest` | `matrix-hint-tts`, `matrix-anking` |
| Antwort eintippen | `standard-latest` | `matrix-type-in` |
| Kprim, Multiple und Single Choice | `special-latest` | `matrix-mc-kprim`, `matrix-mc-multiple`, `matrix-mc-single` |
| Formeln und LaTeX | `special-latest` | `matrix-math` |
| Tabelle, farbiger Text, Audio und Video | `special-latest` | `matrix-media-rich` |
| Originallayout (Template, CSS, Feld im Attribut, Nachtregeln) | `special-latest` | `matrix-originallayout` |

Der Abschlussbericht nennt Version, Viewports, Theme, geprüfte Zustände und
Screenshots. Nicht geprüfte Fälle bleiben ausdrücklich offen; Geometrieprüfungen,
Builds, Entwürfe oder Mockups ersetzen die Sichtprüfung nicht.

## Performance-Gates

Zielwerte:

| Messgröße | Ziel |
| --- | --- |
| LCP / INP / CLS / TTFB (p75) | ≤ 2,5 s / ≤ 200 ms / ≤ 0,1 / ≤ 800 ms |
| Wiederkehrendes oder offline eingerichtetes Gerät bis lokaler Workspace | p75 ≤ 1,5 s, p95 ≤ 3 s |
| Neues Gerät bis Stapel-Bootstrap | p75 ≤ 3 s; Vollabgleich läuft danach weiter |
| Sichtbare Tab- oder Reviewreaktion | Beginn ≤ 100 ms |
| Vorgeladener Tab vollständig bereit | p75 ≤ 300 ms, p95 ≤ 750 ms |
| Nicht vorgeladener Tab vollständig bereit | p75 ≤ 1 s, p95 ≤ 2 s |
| Erste Seite eines 100k-Stapels und Lernstart | p75 ≤ 1 s, p95 ≤ 2 s |
| Review lokal dauerhaft gespeichert | p95 ≤ 250 ms |
| Normaler Delta-Sync | p75 ≤ 2 s, p95 ≤ 5 s, nie startblockierend |
| JavaScript bis zur Anmeldung (gzip) | Grenze 40 KiB |
| Initiales JavaScript mit App-Shell (gzip) | Ziel ≤ 220 KiB, Grenze 225 KiB |
| Normaler Feature-Tab (gzip) | Ziel ≤ 150 KiB, Grenze 200 KiB |
| Statistik-Tab (gzip) | Ziel ≤ 75 KiB, Grenze 200 KiB; Radix und Floating UI (rund 23 KiB) zählen rechnerisch mit, lädt aber schon die App-Shell, sobald ihre Navigation einhängt |
| Bootstrapdaten | < 200 KiB komprimiert, ohne Kartenkörper oder Medien |
| Hintergrundarbeit | Portionen von höchstens 50 ms |

Geprüft werden sie so:

- Der Production-Build erzwingt die Bundle-Grenzen (40 KiB gzip bis zur
  Anmeldung, 225 KiB initial, 200 KiB je Lazy-Feature) bei jedem `gate:push`.
- `npm run performance:measure:local` startet lokales Supabase, baut die
  E2E-Production-App und misst je zehn gedrosselte Läufe (Chromium, etwa 1,6 Mbit/s,
  150 ms RTT, vierfache CPU-Verlangsamung) für wiederkehrenden Browser (auch mit
  abgelaufenem Access-Token), frischen
  Kontext, persistenten Kontext ohne Service Worker, Offline-Kaltstart und einen
  kontrollierten 4G-Preload (nur Herunterladen; gemessen werden lange Tasks in
  seinem Zeitfenster). Im selben Lauf misst er den Statistikpfad mit
  100.000 Karten und 1 Mio. logisch aggregierten Reviews.
- Das Artefakt `test-results/performance.json` enthält nur Laufzeiten, Stapel- und
  Outboxanzahl und den Service-Worker-Status; `npm run performance:gates --
  test-results/performance.json` prüft es gegen die festen Grenzen (u. a. keine
  automatischen 3G-Preloads, höchstens 50 ms je 4G-Preload-Task, Statistik-RPC p95
  ≤ 1.000 ms, Katalogseite mit 100.000 Karten ≤ 2.000 ms, Clientprojektion ≤ 50 ms).
  Die persistierte Stapelzusammenfassung (≤ 50 ms) ist die Lesezeit im
  Datenbank-Worker; wartet ihre Antwort auf den Haupt-Thread, zählt das im
  Wiederholungsstart.
- Bei Änderungen an Bootstrap, Preload, Sync, Katalog, Statistik, Service Worker,
  Abhängigkeiten oder Chunking läuft `weekly-performance.yml` vor dem Merge auf
  dem gepushten Branch (`gh workflow run weekly-performance.yml --ref <branch>`,
  etwa 8 Minuten, Artefakt `performance.json`). Unter Windows mit Docker Desktop
  streut die lokale Messung stark (2026-11-11: Preload-Task lokal 96 ms, im
  Workflow 52 ms; neues Gerät 3,6 statt 2,6 s) und taugt dort nur zur
  Aufschlüsselung der Zeitanteile.
- Vorher/nachher misst `paired-performance.yml` (`gh workflow run
  paired-performance.yml -f vergleich=<branch>`, Basis `main`, etwa 90 Minuten):
  Auf zwei Runnern wechseln sich beide Builds je Runde ab, denn getrennte Läufe
  streuen zwischen Runnern bis 45 %. Die Zusammenfassung des Laufs zeigt je
  Szenario Median und p75 vorher und nachher und die Änderung gegen die Basis
  desselben Runners; „uneinheitlich“ heißt, die Runner widersprechen sich.
  `-f umfang=startmatrix` misst nur die Startmatrix der Messlatte (unten).
- `npm run performance:messlatte` gibt die War/Ist-Tabelle des Umbaus aus: „War“
  ist der Stand vor dem Umbau oder `--war=<Commit>`, „Ist“ der Arbeitsstand samt
  offener Änderungen. `--teile=start,daten,touch` wählt die Teile, `--netze`,
  `--arten` und `--runs` grenzen die Starts ein; `touch` liest den Katalog aus dem letzten
  `docs:build`. Die Startmatrix braucht kein
  Supabase: Beide Builds laufen im Wechsel über HTTP/2 und Brotli gegen
  aufgezeichnete Cloud-Antworten (`tests/performance/start-cloud.json.gz`), mit
  vierfach verlangsamter CPU auf WLAN (50 Mbit/s, 30 ms), 4G (9 Mbit/s, 170 ms)
  und schwachem Netz (1,6 Mbit/s, 150 ms). Der Verbindungsaufbau (DNS, TLS) ist
  nicht enthalten. Ändert sich der Vertrag der Startabfragen, zeichnet
  `--aufzeichnen` sie gegen das laufende lokale Supabase neu auf. Lokal streut
  derselbe Build um 10 bis 25 %; Entscheidungen darunter trifft der Workflow.
- Ein rotes Gate bleibt rot; ein fehlendes oder nur technisch erzeugtes Artefakt
  ist kein Freigabenachweis. Feld-p75/p95 und die vollständige 100k-Browserjourney
  misst der Lauf nicht.

### Feedback-Schnappschuss

Gemessen am 2026-12-06 gegen lokales Supabase mit Weltstädte-Seed plus 90 Stapeln
in drei Ebenen, 2.400 Karten und einer langen Karte (Liste, Tabelle), je bei
390 × 844 und 1440 × 900. Kalender, Zusammenfassung und Mindmap stammen aus der
Katalogvorschau. Gemessen wurden Ort, gezeigte Karten und Gliederung als JSON.
Weil nur Sichtbares gelesen wird, wächst der Schnappschuss mit der Fläche, nicht
mit der Datenmenge. Die Erfassung dauerte höchstens 27 ms.

| Ansicht | gzip Mittel / Max (KB) | roh Max (KB) | Zeilen Max |
| --- | --- | --- | --- |
| Heute | 1,8 / 2,4 | 8,6 | 108 |
| Stapelübersicht (alle Zeilen gerendert) | 2,6 / 2,9 | 28,4 | 287 |
| Kartenverwaltung, alle Karten / Suche | 2,1 / 2,3 | 12,5 | 159 |
| Karteneditor | 3,5 / 3,8 | 18,0 | 216 |
| Lernmodus, lange Karte mit Antwort | 1,4 / 1,5 | 6,8 | 50 |
| Statistik | 1,5 / 1,6 | 5,2 | 75 |
| Einstellungen | 2,5 / 3,2 | 12,3 | 165 |
| Prüfungen, Monatskalender | 2,6 / 3,1 | 11,6 | 122 |
| Zusammenfassung im Editor | 1,5 / 1,7 | 5,6 | 65 |
| Mindmap aus einer Zusammenfassung | 1,8 / 2,0 | 7,1 | 76 |
| Dichtetest, 3.000 Textzellen über der App | 4,3 | 33,5 | 558 |

Die Grenzen liegen etwa beim Doppelten des größten Werts: Text je Element
2.000 Zeichen, 60 Geschwister, 1.000 Zeilen und 64 KiB UTF-8 je Gliederung.
Gekürztes nennt seine Gesamtzahl. `erratum_reports.context` lässt 128 KiB zu.
Die Modultests in `apps/web/src/erratum/viewSnapshot.test.ts` sichern die Kürzung ab.

## Kategorien

| Kategorie | Inhalt | Läuft in |
| --- | --- | --- |
| `unit` | deterministische Regeln eines Domänenmoduls ohne Netzwerk, Browser oder Persistenz | `gate:push`, nightly |
| `contract` | öffentliche Modul-, Payload-, Sicherheits-, UI-Copy-, Schema- oder Boundary-Verträge | `gate:push`, nightly |
| `integration` | Zusammenspiel mehrerer Module oder persistenter lokaler Adapter; Browserflows ohne Golden-Status | Modulsuites in `gate:push`; Browserflows nightly und lokal |
| `golden-e2e` | sechs verpflichtende Nutzerziele durch Browser, App und lokales Supabase | nightly, `test:pr:local`, Release |
| `heavy-release` | ressourcen- oder zeitintensive Infrastruktur-, Medien- und Restore-Pfade | nightly, Release |
| `performance` | Bundle-, Start-, Preload-, Statistik- und Skalierungsgrenzen | Build, weekly, manuell |

Die Zuordnung der Modultests liegt in `scripts/runModuleTests.ts`. Neue
`*.test.ts(x)` unter `apps/`, `packages/`, `server/` und `scripts/aiEval/` sind zunächst `unit`, API- und Screen-Tests `contract`. Der
Runner verteilt die Dateien auf einen Prozess je CPU-Kern ohne Prozessisolation
(`--test-isolation=none`): Ein Test räumt jeden globalen Zustand, den er setzt
(Mocks, Timer, `globalThis`, Fake-IndexedDB), selbst ab und setzt weder
Dateireihenfolge noch frischen Prozess voraus.

## Inventur

### Module und Verträge

| Suite | Kategorie | Geschützter Vertrag | Infrastruktur |
| --- | --- | --- | --- |
| `npm run test:unit` | `unit` | Kernmodell, Scheduler, Navigation, lokale Transformationen und reine UI-Helfer bleiben deterministisch. | Node.js |
| `packages/core/src/coreModel/notes.test.ts`, `packages/core/src/coreModel/noteContent.test.ts` | `unit` | Note-/Card-Domäne: validierte Inhalte, Abfrageableitung, stabile Kartenidentität und Lernstände bei Änderungen, bestätigungspflichtige Entfernungen, Löschplanung samt Undo, Wiederherstellung, Markierung und Kopie. | Node.js |
| `packages/core/src/notePresentation.test.ts`, `packages/core/src/colorMath.test.ts` | `unit` | Renderer: Seitenkomposition, Feldrollen, verschachtelte Lücken und Formeln ohne Antwortleck, relative Bildmasken, sichere Medien/Links, zugänglicher Formeltext, Unicode-Vergleich, Auswahlregeln, Theme-Kontrast. | Node.js |
| `apps/web/src/cardScriptEngine.test.ts` | `unit` | Garantien des Script-Interpreters (ADR-064): keine Importe, Zählwerk an jeder Schleife, Angriffe auf Zeit, Speicher, Ausgabe und Prototypen, Abbruch bei Unbekanntem, gleiche Bytes, getrennte Karten; fortgesetzte Klicks ergeben Bytes und Schritte eines Neuabspielens, dienen keiner anderen Karte und halten höchstens 48 MB; die eingecheckte Datei passt zu ihren Quellen. | Node.js |
| `packages/data/src/importRetranslation.test.ts`, `packages/core/src/coreVariantService.test.ts` | `unit` | Neuübersetzung: unveränderte Inhalte bleiben ungeschrieben, Karten behalten Lernstand, neue Abfragen werden Karten, eine entfallende Karte mit Lernstand hält den Inhalt fest. Variantenquelle, Erzeugungseignung, Variantenwahl im Review und Darstellung. | Node.js |
| `npm run test:contract` | `contract` | APKG-Grenzen, Auth- und Medienadapter, Import, Migrationen, sichere Fehler, sichtbare deutsche UX, Buildbudgets. | Node.js, In-Memory-Adapter |
| `apps/web/src/apkgFormatMatrix.test.ts` | `contract` | Zwölf mit `anki==26.5` erzeugte Pakete aus `fixtures/apkg/matrix/` laufen über `readAnkiPackage`, Note-Übersetzung und `renderCard` gegen `apkg-matrix.expected.json`; bekannte Lücken stehen streng in `KNOWN_GAPS`. | Node.js, versionierte Fixtures |
| `apps/web/src/apkgFidelity.test.ts` | `contract` | Selbst geschriebene Vorlagen, gebaut wie die Stapel aus dem Medizinstudium und von KI-Agenten: Jede Notiz und Karte besteht die Prüfungen aus `tests/support/apkgCheck.ts` (Inhalte, Medien, Lernstand, leere Vorderseite, roher Vorlagentext, Lösung vorn, zweiter Import), und beide Seiten zeigen, was der Autor wollte. Dazu 116 Regeln der Kartendarstellung aus `fixtures/apkg/anki-rules.json` gegen Ankis eigene Ausgabe; Abweichungen stehen mit Grund streng in `DIFFERS_FROM_ANKI`. | Node.js, versionierte Fixture |
| `packages/core/src/apkgNoteTranslation.test.ts` | `contract` | Mediendubletten und -normalisierung, Feldlisten-Rückfall, geänderte Standardvorlagen, AnKing-Feldrollen, Image-Occlusion-Eigenschaften, Lernstand, abgeleitete und überzählige Karten, Medienzuordnung, Dateigrenzen. | Node.js, Matrix-Fixture |
| `packages/core/src/ankiCollection.test.ts` | `contract` | Rust-Leser gegen natives SQLite, Aufteilung in Blöcke, abgeschnittene, zyklische und zufällig beschädigte Datenbanken, Prüfsumme der eingecheckten Binärdatei gegen die Rust-Quellen. | Node.js mit `node:sqlite` |
| `npm run test:integration` | `integration` | Workspace, Cloud-Repository, Sync-Outbox/-Engine, SQLite-Replica, Hydration und persistenter Mediencache arbeiten zusammen. | Node.js mit `node:sqlite`, Fake IndexedDB |
| `npm run test:rls:core:local` | `contract` | Eigene Rows nutzbar, fremde Rows und `anon` gesperrt; Ownership-Fälschungen, fremde FKs und Neuplanungen abgewiesen; entfernte Tabellen und `core-imports` fehlen. | Docker, lokales Supabase |

### Browser, Last und Leistung

| Suite | Kategorie | Geschützter Vertrag | Infrastruktur |
| --- | --- | --- | --- |
| Golden 1–6 (`@golden-e2e`) | `golden-e2e` | Erster Account → erste Karte → Review · APKG → Vorschau → Import → Review · manuell mit PDF → Bearbeiten → Review · Review offline → Reconnect → Reload · Variante → Reveal → Originalkarte → Verwaltung · KI-Umformulierung → Persistenz → Reload. | Chromium, Docker, lokales Supabase, Mailpit, Fixtures |
| `tests/e2e/note-presentation.spec.ts` | `integration` | Katalog-Kartenbausteine: Eintippen bei Frage–Antwort und importierten Lücken (Vergleich, Vorladen, Wiederholung), Auswahlmodi, Hinweise, Script-CSP, Formelschriften, Medien, Sprachausgabe, Textauswahl ohne Einblendung, übrige Masken der Bildverdeckung aus- und einblenden. Automatische Tonwiedergabe in der Lernsitzung einschließlich Seitenwechsel und Browsersperre (Chromium). | Chromium, WebKit, generierte Doku |
| Kartenlebenszyklus, Batch-Erstellung, Stapel-IA und URL-Kontext | `integration` | Jede Kartenform als eigenständige Karte durch Erstellung, Bearbeitung, Persistenz und Review; Begraben reloadfest; Reimport erhält Lernstand; Batch, Löschen, Undo, Importzustände; URL-, Reload- und History-Kontext. | Chromium, Docker, lokales Supabase |
| `tests/e2e/card-scripts.spec.ts` | `integration` | Karten-Scripts (ADR-064): dieselben Bytes wie in Node, auch nach fortgesetzten Klicks, nachgespielte Klicks, Bedienbarkeit bei Endlosschleife, Rekursion und Speicherbombe im Worker, keine Anfrage nach außen, Rückfrage bei Links mit Kartentext, Warnbilder unscharf bis zum Antippen (ADR-065), keine Fläche über der App; tief verschachtelte Kartenrahmen. | Chromium, WebKit, generierte Doku |
| `tests/e2e/card-colors.spec.ts` | `integration` | Lesbare Farben im Originallayout (ADR-047): Kontrast in beiden Designs, abweichendes Gerätedesign und Ankis Farbvariablen, eigene Dunkelfassung bleibt, versteckter Text bleibt versteckt. | Chromium, WebKit |
| `tests/e2e/replica-crash.spec.ts` | `integration` | Ein Tab endet mitten in einer Transaktion, die größer als der SQLite-Seitencache ist: Der andere liest danach den letzten vollständigen Stand, `integrity_check` ist fehlerfrei. | Chromium |
| Lerninhalte (`learning-summaries`, `mindmaps`, `[Vertrag: Lerninhalte]`) | `integration` | Bedienung, Speicherfehler und Reload der Panels; Tabs per URL, Entwurfsschutz, KI-Fassung mit nachgebildeter Route, Kontobindung; `apps/web/src/latestSaver.test.ts` sichert Autospeichern. | Chromium; App-Verträge mit Supabase |
| Übrige Playwright-Flows | `integration` | Auth-Resilienz, Navigation, Neuplanung, Accessibility-Smokes, Einstellungen, Hierarchie, Konflikte, Fehlerzustände; frühere Labs-Routen fallen zurück. | Chromium, Docker, lokales Supabase |
| TUS über 6 MB, RLS-/Zwei-Geräte-Lauf | `heavy-release` | Große Uploads bleiben privat; zwei Geräte führen ihre Änderungen je Regel aus [ADR-060](decisions.md#adr-060--änderungen-zweier-geräte-zusammenführen) zusammen; zwölf zufällige Änderungsfolgen enden auf beiden im selben Stand, weitere mit `CORE_SYNC_SEEDS=13,14,…`. | Docker, lokales Supabase Storage |
| Medien-Reconciliation, APKG-Medien-E2E | `heavy-release` | SHA-1-Deduplizierung, Referenzreihenfolge, Shared-Object-Schutz, Pending-Queue, Signed URLs. | Chromium, Docker, Supabase Storage |
| `npm run benchmark:apkg` | `heavy-release` | Worker liefert 25.000 Karten, 1.000 Medien und höchstens fünf Vorschaukarten; Übergabe unter 100 ms, unter 1 GiB Heap plus ArrayBuffer. | Node.js, Python |
| `npm run benchmark:apkg:large` | `heavy-release` | Paket knapp unter 2 GiB aus dateigestützter Blob-Quelle mit 1-GiB-Heap-Grenze. Nur manuell. | Node.js, Python, ~2 GB Platz |
| `npm run performance:measure:local` | `performance` | siehe [Performance-Gates](#performance-gates). | Chromium, Docker, lokales Supabase |
| `npm run benchmark:local-data` | `performance` | Lokaler Anteil großer Konten mit echtem SQLite auf OPFS in Chromium: Katalog des Erstabgleichs (50.000 Karten), Massenaktionen mit 1.000 Karten, „Review lokal gespeichert“ p95; kein Grenzwert. Nur manuell. | Chromium |
| `npm run measure:footprint` | `performance` | Speicherbedarf je 1.000 Basic-, Reverse- und Lückentext-Inhalte in Postgres, Sync und Replica; kein Grenzwert. Nur manuell. | Python `anki==26.5`, Docker |
| `npm run fixtures:apkg-matrix` | Werkzeug | Erzeugt Matrix-Pakete und Erwartungsmanifest gemeinsam neu; nie einzeln bearbeiten. | Python `anki==26.5` |
| `npm run fixtures:anki-rules` | Werkzeug | Trägt Ankis Ausgabe (`cards`) zu jeder Regel in `anki-rules.json` ein; Regeln von Hand ergänzen, Ausgaben nie. | Python `anki==26.5` |
| `npm run report:apkg-corpus` | Werkzeug | Übersetzt echte Stapel aus dem gitignorierten `fixtures/apkg/corpus/` oder ein einzelnes Paket (`-- <Datei>`), berichtet je Notiztyp und prüft jede Notiz und Karte mit `tests/support/apkgCheck.ts`; Exit-Code 1 bei Befunden, 2 ohne Dateien. Ob eine Karte aussieht wie in Anki, sagt es nicht. Gefundene Muster gehen als Nachbau in die Matrix. | Node.js, lokaler Korpus |

`@beta-core` umfasst die Golden-Flows plus Kartenlebenszyklus, Batch und
Fehlertoleranz, URL-/History-Journeys, Passwort-Recovery, einen kleinen
APKG-Medienimport und Konfliktauflösung. `@hosted-core` ist der hosted-taugliche
Teil ohne Mailpit; Registrierung, Bestätigung und Recovery werden hosted
getrennt mit realer SMTP-Zustellung abgenommen.

## Bekannte Testlücken

1. Hydration: fehlgeschlagener Lernpuffer-Refill und sichtbarer Offlineabbruch auf Serviceebene.
2. Quota: serviceübergreifender Schutz gepinnter und aktiver Medien sowie die Bereinigung von 80 auf 70 % Speicherbelegung.
3. APKG-Benchmark: Parserzeit und Speicherspitze sind noch nicht blockierend; erst belastbare Korridore erheben.
4. Keine vollständige automatisierte Accessibility- und Screenshot-Abnahme; ARIA-, Tastatur- und Geometrieprüfungen ersetzen die Pflichtmatrix nicht.
5. Globale Storage-Orphan-Reconciliation und Postgres-Disaster-Restore sind keine Produktverträge; das Heavy-Gate ist kein Nachweis dafür.

## Bekannte Fallen

- **Linux rendert Text breiter:** Chromium in CI rundet Glyphenbreiten auf ganze Pixel (ein Datum ist dort etwa 80 statt 76,5 px breit). Spaltenbreiten nicht auf ein unter Windows gemessenes Textmaß festlegen, sondern Reserve lassen oder die gerenderte Breite messen; enge Spalten vor dem Push mit `letter-spacing: 0.35px` auf `body *` simulieren.
- **Toast über dem Dialog-Kreuz:** Der Toast steht bewusst oben rechts über dem Schließen-Kreuz offener Dialoge und pausiert dort mit Rückgängig. Hängt ein Klick auf „Schließen“, im Call-Log nach einem abfangenden Toast suchen und den Dialog per `Escape` schließen.
- **Ein Konto je Worker:** Supabase-Flows setzen ihr Konto zurück und stören sich deshalb in einem gemeinsamen. In CI laufen zwei Worker mit je einem Konto (`E2E_ACCOUNT_COUNT` in `scripts/localE2EEnvironment.ts`), lokal einer; `--workers` auf der Befehlszeile legt keine weiteren Konten an und erzeugt Dutzende Scheinfehler. Ein dritter Worker lohnt nicht: Schon mit zweien dauert jeder Test 35 bis 50 % länger.
- **Katalogseiten sind gebaut:** Katalogtests öffnen `docs/*.html`. Eine Änderung an App-Code wirkt dort erst nach `npm run docs:build`, auch bei einer Gegenprobe mit altem Code. Schriften stecken als `data:`-URL in der Seite, `page.route` fängt sie nicht ab.
- **Klick direkt nach dem Öffnen:** Trifft eine Berechnung erst später ein und verschiebt die Seite, geht ein Klick daneben, vor allem in WebKit. Vorher auf den sichtbaren Inhalt warten, der die Verschiebung auslöst.
- **Escape direkt nach dem Öffnen:** Ein Dialog ist einen Moment sichtbar, bevor der Fokus hineingeht. `Escape` trifft dann, was darunter liegt, im Katalog etwa die ganze Produktansicht. Vorher mit `toBeFocused()` auf den Fokus im Dialog warten.
- **Seite beim Laden verlassen:** Laufen beim Wechsel noch Anfragen, scheitern in WebKit gelegentlich Module der neuen Seite („Importing a module script failed“, „WebKit encountered an internal error“). Eine leere Seite dazwischen hilft nicht. Lieber auf der offenen Seite bleiben.
- **Supabase-Ports in CI:** Linux vergibt 54320 bis 54329 sonst auch an ausgehende Verbindungen, und Supabase startet dann nicht („port is already allocated“). Jeder Job mit Supabase beginnt deshalb mit „Supabase-Ports freihalten“.
- **Lokal unter Windows:** „Die Marke der Kommandoleiste folgt dem aktiven Ziel …“ in `app-navigation.spec.ts` scheitert mit `[0, -0]` statt `[0, 0]`, auch auf unverändertem `main`; in CI grün.
- **Einzelne Flakes:** „Freie Text- und Markerfarben …“ in `mindmaps.spec.ts` verliert gelegentlich die Auswahl; der Multiple-Choice-Lebenszyklus in `card-lifecycle.spec.ts` scheitert selten, auch auf `main`; „Heute“ in `exam-planning.spec.ts` (Element nicht stabil) bisher nur auf PR-Branches. Erst den Screenshot im Artefakt prüfen, dann den Job neu starten; erst bei Wiederholung untersuchen.

## Pflegevertrag

- Ein Test wird nur entfernt, wenn sein Vertrag anderswo nachweisbar bleibt oder aus dem Produkt entfernt wurde.
- Ein Export, den außer Tests niemand nutzt, ist toter Code; Funktion und Test entfallen gemeinsam. Ausnahmen tragen `/** @internal */` (bewusst nur für Tests angebotene Seam-Hilfe) oder `/** @public */` (fertige Schnittstelle mit ausstehendem Aufrufer).
- Abwesenheitsprüfungen gehören zur Entfernung selbst. Ausgenommen sind die Browserprüfungen für [Beta-Abnahme Punkt 4](specs/qualitaet.md#beta-abnahme), auch hosted.
- Jeder Supabase-Browserflow beginnt mit einem Konto-Reset (`resetToFreshLocalState` oder der Seeder seiner Spec), weil alle Flows eines Workers ein Konto teilen; kein Flow räumt nach sich auf. Tests, die weder Konto noch gespeicherten App-Zustand ändern, teilen sich in einem Block über `shareFreshLocalState` einen Reset; der Block bleibt auf einem Worker. Feste Wartezeiten stehen nur dort, wo die Dauer selbst geprüft wird.
- Eine neue Spec steht in einer Liste von `CATALOG_SHARDS` in `tests/e2e/support/catalogSpecs.ts` (ohne Supabase, läuft immer vollständig in `catalog-e2e`) oder in einem Projekt von `playwright.config.ts` und ist dann in `AREAS` von `scripts/affectedE2ESpecs.ts` zugeordnet; `apps/web/src/affectedE2ESpecs.test.ts` meldet Lücken.
- Golden- und RLS-Testnamen beginnen mit `[Vertrag: …]`.
- Neue schwere Browser-, Storage-, Großdatei- oder Restore-Pfade werden `heavy-release`; ins PR-Gate darf nur ein enges Golden- oder Security-Smoke.
- APKG-Matrix: Erwartungen ändern sich nur im Generator `scripts/create_apkg_matrix_fixtures.py` und nur bei belegter Abweichung von Anki oder einer ADR. Neue `KNOWN_GAPS` nur für bisher unentdeckte Lücken, nie um ein Gate grün zu machen.
- Jeder neue Test nennt im Review den verletzbaren Vertrag, eine plausible Änderung, bei der er fehlschlägt, und den zusätzlichen Schutz gegenüber vorhandenen Tests. Fixtures bleiben so klein wie der Fehlerfall erlaubt.
