# CoRe TODO

Stand: 2026-12-16

Nur offene Arbeit. Ist-Stand in [`status.md`](status.md), Entscheidungen in
[`decisions.md`](decisions.md), erledigte Arbeit in [`history.md`](history.md).

Reihenfolge = Priorität. Zuerst kommt die Feedback-Runde, beschrieben als
Roadmap für einen eigenständig arbeitenden Agenten. Offene Nachweise brauchen
keinen Code und laufen unabhängig davon; die Release-Voraussetzungen sind vor
dem ersten externen Release fällig. Der P5-Nachschlag umfasst automatische
Umformulierungen, Modellvergleich und KI-Hillclimb. Der Community-Modus ist entschieden und noch nicht begonnen.
„Später“ ist geparkt.

## Feedback-Runde Dezember 2026

Umsetzung der Meldungen aus dem Feedback-Modus vom 5. bis 15. Dezember 2026,
Stand des Codes `7de5644c`. Die Kürzel in Klammern sind die ersten acht Zeichen
der Meldungs-ID. Ursachen sind im Code gelesen, nicht im Browser nachgestellt;
„vermutet“ heißt: zuerst prüfen.

### Arbeitsweise

- **Reihenfolge:** Paket 0 bis 7 nacheinander. Paket 8 beginnt erst, wenn
  „Löschkonflikte nach Importen“ (unten) erledigt ist; bis dahin endet die
  Runde mit Paket 7.
- **Ablage:** Eigener Worktree von `origin/main` mit `npm ci`, nicht der
  Hauptordner. Je Paket ein Branch und ein Pull Request. Auf `main` landet
  nichts ohne Freigabe; ist das vorige Paket noch nicht gemergt, zweigt das
  nächste von dessen Branch ab und nennt ihn als Basis des Pull Requests.
- **Je Punkt:** Stelle über den genannten Symbolnamen suchen, Ist-Zustand
  prüfen, kleinste Änderung bauen, Test anpassen oder ergänzen. Gilt eine
  Angabe hier nicht mehr, zählt der Code; die Abweichung steht im Pull Request.
- **Je Paket vor dem Pull Request:** betroffene Tests
  (`npx tsx --test <datei>`), `npm run typecheck`, Demos in
  `scripts/uiCatalogDemos.tsx`, genannte Specs, danach `npm run docs:build`
  und `npm run check:docs`; Screenshots nach der [visuellen
  Pflichtmatrix](test-portfolio.md#visuelle-pflichtmatrix) in Light und Dark;
  zuletzt `audit-last-change` auf dem fertigen Diff. Browsertests laufen im
  Pull Request; genannte E2E-Dateien trotzdem im selben Paket anpassen.
- **Specs:** Nur Regeln ändern, keine Maße und Beschriftungen aufnehmen.
  `specs.md` hat fast kein freies Budget: Sätze ersetzen statt anhängen.
- **Grenzen:** Keine Migration, keine neue Abhängigkeit, kein geänderter
  KI-Prompt, keine zusätzliche Einstellung über die genannten hinaus. Keine
  Datenbankbefehle gegen Produktion; den Status der Meldungen setzt nur der
  Auftraggeber.
- **Bei Unklarheit:** Die einfachere Lösung wählen, die vorhandene Bausteine
  nutzt, und sie im Pull Request nennen. Anhalten nur, wenn ein Punkt Daten
  löschen, eine ADR verletzen oder eine Funktion entfernen würde, die hier nicht
  genannt ist.
- **Abschluss je Paket:** Der Pull Request entfernt das Paket aus dieser Datei
  und listet die erledigten Meldungskürzel. Nach dem letzten Paket entfällt der
  ganze Abschnitt samt dieser Arbeitsweise.

### Paket 0 – Browsertests nur gegen lokales Supabase

Zuerst, weil ein direkter Playwright-Lauf sonst Daten in Produktion anlegt und
zurücksetzt (`.env.e2e.local` kann auf das Produktionsprojekt zeigen).

- [ ] **Sperre:** `loadE2EEnvironment` in `tests/e2e/support/e2eEnvironment.ts`
      prüft bisher nur das Protokoll der Adresse.
  - Soll: Ist `isLocalSupabaseUrl` (dort schon importiert) falsch, bricht die
    Funktion mit deutscher Meldung ab. Einzige Ausnahme ist der gewollte
    Hosted-Smoke: Er setzt `CORE_HOSTED_BASE_URL` in `process.env`
    (`playwright.hosted.config.ts`). Die Ausnahme nur aus `process.env` lesen,
    nie aus der Datei.
  - Tests in `src/localE2EEnvironment.test.ts`: lokale Adresse erlaubt,
    fremde Adresse abgelehnt, fremde Adresse mit `CORE_HOSTED_BASE_URL`
    erlaubt. Umgebungsvariablen danach zurücksetzen.
- **Fertig, wenn** jeder Lauf mit Anmeldung (`auth-setup` und alles, was davon
  abhängt) bei fremder Adresse vor der ersten Anfrage abbricht. Die Projekte
  ohne Anmeldung (`auth-gate`, `auth-resilience`) laden die Funktion nicht und
  bleiben, wie sie sind. Bis dahin keinen Playwright-Lauf direkt starten, nur
  `npm run test:e2e:affected:local`.

### Paket 1 – Startseite

Dateien: `src/screens/DashboardScreen.tsx`, `DashboardWidgets.tsx`,
`PinnedDecksWidget.tsx`, `DailyMotivationWidget.tsx`, `src/uiPreferences.ts`,
`src/dashboardWidgets.ts`, `src/ui/pomodoroTimerUi.tsx`, `src/styles.css`.

- [ ] **Stapel-Widget füllen** (d0b511e5, f04b08cb): Aufgefüllt wird nur mit
      Hauptstapeln; mit vier Hauptstapeln bleibt unten Platz.
  - Soll: Reihenfolge Pins, oft gelernte, Hauptstapel, dann Unterstapel in
    Baumreihenfolge.
  - Weg: In `PinnedDecksWidget` an `fillDashboardDecks` erst die Zeilen mit
    `depth === 0`, dahinter die übrigen Zeilen übergeben; den Parameter
    `mainDeckIds` passend umbenennen und den veralteten Kommentar („four
    existing decks“) berichtigen.
- [ ] **Höchstens fünf Stapel, ohne Scrollen** (f1fa725b): Die Liste ist
      326 px hoch, eine Zeile 67 px.
  - Weg: `DASHBOARD_PIN_LIMIT` auf 5. Gespeicherte Pins kürzt
    `normalizeUiPreferences` schon; die neuesten stehen vorn und bleiben. Fünf
    Zeilen passen nur mit höchstens 65 px je Zeile, auf Touchgeräten rund
    62 px. `.dashboard-pin` allein reicht dafür nicht: zusätzlich den Namen von
    `core-body-large` auf `core-body` setzen. Knöpfe behalten ihre
    Mindestgröße. `overflow-y: auto` bleibt als Rückfall bei großer Schrift.
  - Mitziehen: `src/uiPreferences.test.ts` (nutzt sechs Einträge),
    `DashboardScreen.test.tsx` (erwartet sechs Vorschläge),
    `tests/e2e/product-surfaces.spec.ts`, `src/screens/README.md`.
- [ ] **Seitentitel mobil gleich groß** (5ec08a64): Unter 30rem verkleinert nur
      `.core-page-header-with-action h2` den Titel (30 → 22 px). Seiten ohne
      Knopf im Kopf, etwa „Neue Karte“, bleiben groß.
  - Weg: Der Titel in `PageHeader` bekommt eine eigene Klasse mit der kleinen
    Größe (`--core-type-metric`) unter 30rem; die Sonderregel entfällt. Nicht
    über `[data-screen-heading]` lösen: Das trifft auch den Titel der
    Stapelinhalte (`.core-deck-content-title`), der bleibt. Danach „Neue
    Karte“, „Karten“, „Statistik“ und „Lernen“ bei 390 px vergleichen.
- [ ] **Begrüßung in einer Zeile** (4e03b841, d9e62139): `PageHeader` zeigt
      `greeting` als eigene Zeile über dem Namen.
  - Soll: „Willkommen zurück, Noemi!“ als ein Titel in einer Zeile; ein langer
    Name wird gekürzt statt umgebrochen. Auf schmalen Telefonen bleibt der
    Bearbeiten-Knopf in derselben Zeile. Bei 390 px passt der Text nur mit der
    kleinen Titelgröße aus dem Punkt davor.
  - Weg: In beiden `PageHeader`-Aufrufen von `DashboardScreen` den ganzen Text
    als `title` übergeben, das Element mit `.core-dashboard-name` kürzen
    (`min-width: 0`, Auslassung). Danach die Prop `greeting` entfernen, samt
    Test in `src/ui/coreUi.test.tsx`, Katalogdemo und Eintrag in
    `src/ui/README.md`. `DashboardScreen.test.tsx` prüft den alten Aufbau.
- [ ] **Jahres-Heatmap nur horizontal scrollen** (5c975619): Die Felder haben
      im Widget mindestens 19 px, das Raster ist dadurch rund 24 px zu hoch.
  - Weg: In der Regel `.dashboard-widget [data-heatmap-period="year"]` die
    Untergrenze des `clamp` auf 10 px senken. Das genügt nicht: Die
    Wochentagslabel (`min-h-4` und Zeilenhöhe in `StudyHeatmap.tsx`) erzwingen
    16 px je Zeile und müssen im Widget auf die Zellhöhe begrenzt werden,
    notfalls nur jeder zweite Wochentag sichtbar.
  - `overflow-y: hidden` gehört auf
    `.core-study-heatmap-view:has([data-heatmap-period="year"])`, nicht auf
    das Raster; dort bräche die klebende Wochentagsspalte. Erst setzen, wenn
    alles passt, sonst wird Inhalt abgeschnitten.
  - Die Grundgröße 19 px außerhalb des Widgets (Statistik) und die freie Höhe
    auf dem Telefon bleiben.
  - Prüfen: 1280 × 720 und 1440 × 900, aktuelle Woche sichtbar, Monatszeile
    nicht abgeschnitten.
- [ ] **Titel beim Impuls ausblenden** (d28cdfc0): In `DailyMotivationWidget`
      den `SectionHeader` „Dein Impuls“ durch eine `sr-only`-Überschrift
      zweiter Ebene ersetzen und den Platz dem Inhalt geben. Name in Bibliothek
      und Bearbeitungsleiste bleibt. `tests/e2e/dashboard-widgets.spec.ts`
      prüft die Überschrift als sichtbar und ist anzupassen.
- [ ] **Balken in der Farbe ihrer Zahl** (b0b8f9d2): In
      `.dashboard-learning-scale > div::before` den Hintergrund auf
      `var(--count)` setzen und `--shade` in den drei Metrikregeln entfernen.
      `data-shade` an `.dashboard-poster-action` ist etwas anderes und bleibt.
      Im dunklen Modus liegen `--count-new` und `--count-due` fast auf demselben
      Ton; dort weniger Schriftfarbe beimischen, bis sich alle drei Balken
      unterscheiden und die Zahlen lesbar bleiben.
- [ ] **Farbe jedes Widgets beim Bearbeiten wählen** (c52c4011): `ColorPicker`
      gibt es in der Bearbeitungsleiste nur für `heatmap` und `timer`,
      zusätzlich doppelt in den Einstellungen.
  - Soll: Jedes Widget hat im Bearbeitungsmodus eine Farbwahl. Die Zeilen
    „Heatmap-Farbe“ und „Lerntimer-Farbe“ in den Einstellungen entfallen.
  - Speicher: `heatmap` und `timer` behalten ihre vorhandenen Hooks
    (`useHeatmapHistoryColor`, `useStudyTimerColor`), weil Statistik und
    Kopfleiste sie mitnutzen. Die übrigen Widgets bekommen ein optionales Feld
    `color` in `DashboardWidget`; `normalizeDashboardPreferences` übernimmt es
    nur als gültigen Hexwert (`src/colorMath.ts`), sonst fehlt es. Ohne `color`
    sieht alles aus wie heute; alte Daten brauchen keine Umwandlung.
  - Darstellung: Am Widget-Rahmen zwei CSS-Variablen für Fläche und Schrift
    setzen und per Attribut `.dashboard-poster` (`--bg`, `--fg`) sowie die
    Fläche der angepinnten Stapel daraus speisen. Schriftfarbe wie
    `studyTimerColorStyle` nach Kontrast wählen. Im Tagesstand gilt die eigene
    Farbe für jeden Status. Die Statusfarben könnten darauf unlesbar werden:
    Dann nehmen die Zahlen die Schriftfarbe und die Balken deren Abstufungen
    (34, 62 und 100 %, wie heute). Die angepinnten Stapel nutzen feste
    Textfarben; mit eigener Fläche müssen Text, Zähler, Trennlinien und Symbole
    dort ebenfalls auf die Schriftfarbe umgestellt werden.
  - „Standardlayout“ entfernt die eigenen Farben dieser Widgets.
  - Einstellungen: in `SettingsScreen.tsx` beide Zeilen samt Hooks und Imports
    entfernen.
  - Tests: `src/dashboardWidgets.test.ts` (gültig, ungültig, fehlend, bleibt
    beim Verschieben), `SettingsScreen.test.tsx`,
    `tests/e2e/dashboard-widgets.spec.ts` (eine Farbe über Reload),
    `tests/e2e/core-stabilization.spec.ts` (öffnet die Farbwahl bisher in den
    Einstellungen).
- [ ] **Lerntimer mit Sekunden** (2e08e0bb): Nur die Minuten sind editierbar,
      „:00“ steht fest.
  - Soll: Minuten und Sekunden sind zwei Felder in derselben Uhr, von 1 Sekunde
    bis zum heutigen Höchstwert. Vorgaben (Preset-Knöpfe) setzen volle Minuten.
  - Weg: In `pomodoroTimerUi.tsx` `useTimerMinutes` auf Sekunden umstellen und
    ein Sekundenfeld nach dem Muster von `MinutesInput` ergänzen (0–59, Pfeil
    hoch/runter, eigener zugänglicher Name). Das Minutenfeld erlaubt dann 0;
    die Vorgabe von 25 Minuten kommt erst zurück, wenn der Fokus beide Felder
    verlässt und die Dauer 0 ist. Sonst lässt sich 0:30 nicht eingeben.
    `onStart(minutes)` darf bleiben: `usePomodoroTimer` rechnet Bruchteile
    schon mit `createPomodoroTimerFromSeconds` um. Das Speicherformat ändert
    sich nicht.
  - Falle: `Math.round(timer.durationMinutes)` beim Vorbelegen (je zweimal in
    `StudyTimerTile` und `PomodoroTimerControl`) verliert die Sekunden.
    Angaben der eingestellten Dauer nennen bei krummen Werten die Sekunden
    („1:30 Min.“); die Restzeit („noch 25 Min.“) bleibt, E2E prüfen sie.
  - Tests: `pomodoroTimerUi.test.tsx`, `product-surfaces.spec.ts`
    (Lerntimer). Startseite, Einstellungen und Lernsitzung einmal ansehen.
- **Specs:** `Heute` (Angepinnte Stapel: bis zu fünf, dann Haupt- und
  Unterstapel, sechster Pin ersetzt einen); „Einstellungen und
  Geltungsbereiche“: statt Heatmap- und Timerfarbe die Farben der Bausteine von
  `Heute`.
- **Fertig, wenn** fünf Stapel ohne Scrollen passen, alle Seitentitel bei 390
  px gleich groß sind, die Jahresansicht nur waagerecht scrollt und
  vollständig ist, jede Widget-Farbe einen Reload übersteht und ein Timer mit
  1:30 richtig abläuft.

### Paket 2 – App-Rahmen

- [ ] **Obere Leiste über die volle Breite** (55df0bab): `.core-top-bar-row` hat
      `max-width: 80rem` und ist zentriert.
  - Soll: Logo ganz links, Menü ganz rechts, Bereichsreiter in der Mitte, auch
    wenn der Inhalt darunter Ränder hat. Seitenabstand aus `px-4 sm:px-6`
    bleibt.
  - Prüfen: 768, 1024, 1440 und 1920 px, mit laufendem Timer und auf
    Unterseiten (`data-shell-mode="app"`). Die mobile Leiste bleibt.
- [ ] **Fokusrahmen nur bei Tastaturnavigation** (223a74ad): Nach Enter oder
      Escape setzt die App den Fokus selbst, der Browser wertet das als
      `:focus-visible` und zeichnet den Rahmen, zum Beispiel beim Anlegen eines
      To-dos.
  - Soll: Der Rahmen erscheint nach Tab oder Pfeiltasten, nicht nach einem
    Fokuswechsel durch die App infolge von Enter, Escape oder Klick. Der Fokus
    selbst wandert weiter wie bisher; kein `.focus()` entfernen.
  - Weg: An einer Stelle lösen, nicht je Komponente. Ein kleines Modul merkt
    sich die letzte Taste. Wechselt der Fokus (`focusin`) direkt nach Enter,
    Leertaste oder Escape, setzt es am Wurzelelement ein Attribut mit der
    Bedeutung „Rahmen aus“; Tab, Pfeiltasten und die übrigen Navigationstasten
    entfernen es. Ohne Attribut gilt das heutige Verhalten, auch für
    Screenreader und wenn der Fokus nach Enter stehen bleibt.
  - CSS: Die globale Regel `:where(a, button, summary, [tabindex]…):focus-visible`
    bleibt wörtlich, weil `src/themeContract.test.ts` sie prüft. Direkt danach
    eine Regel mit dem Attribut in `:where(…)`, die `outline` ausschaltet. Ohne
    `:where` überstimmt sie die Ringfarben auf Widgets und Prüfungskalender.
    Textfelder behalten ihre Kennzeichnung.
  - Einbinden in `src/main.tsx` und in `scripts/uiCatalog.tsx`:
    `dashboard-widgets.spec.ts` läuft gegen den Katalog.
  - Falle: Wer nach Enter mit Tab weitergeht, muss den Rahmen sofort sehen.
  - Tests: Modultest für den Wechsel des Attributs; E2E in
    `dashboard-widgets.spec.ts`: To-do mit Escape verlassen zeigt keinen
    Rahmen, danach Tab zeigt ihn.
- **Specs:** keine Änderung. `src/ui/README.md` nennt die Fokusregel kurz.
- **Fertig, wenn** die Leiste bei 1920 px bis an beide Ränder reicht und jede
  Seite weiterhin nur mit der Tastatur und sichtbarem Fokus bedienbar ist.

### Paket 3 – Einstellungen

- [ ] **Hell oder dunkel als Umschalter** (935acc39): In `SettingsScreen.tsx`
      den `CoreSwitch` „Dark Mode“ durch `CoreSegmentedControl` mit „Hell“
      (Sonne) und „Dunkel“ (Mond) ersetzen; ein Muster steht in derselben
      Datei. Wirkt weiter sofort. `src/coreTheme.ts` kann bisher nur
      umschalten: `toggleCoreTheme` durch eine Funktion ersetzen, die den
      gewählten Wert setzt und speichert, samt Test.
  - Mitziehen: `SettingsScreen.test.tsx`, `tests/e2e/support/navigationMenu.ts`
    und `product-surfaces.spec.ts` (bedienen `switch "Dark Mode"`),
    `src/ui/README.md`.
- [ ] **Kein Springen durch die Scrollleiste** (001239e4): In
      `SettingsDialogFrame.tsx` wechselt die Breite mit der Scrollleiste
      (706 → 694 px).
  - Weg: `nav` und Inhaltsbereich bekommen `scrollbar-gutter: stable`; nur bei
    Mausbedienung (`@media (pointer: fine)`) wird der Innenabstand rechts um
    `--core-scrollbar-size` gekürzt, weil Touchgeräte nichts reservieren.
    Vorbild ist `.core-screen-region` in `App.tsx`. Gilt damit auch für die
    Stapeleinstellungen.
  - Prüfen: Inhaltsbreite in allen Bereichen und mit offener Speicherleiste
    gleich; mobil kein zusätzlicher Rand.
- [ ] **Erst Stapel wählen, dann einstellen** (4d248907): In der Gruppe
      „Stapel“ stehen „Einzelne Stapel“, „Tagesrunde & Lernprofile“ und
      „Scheduler & CoRe“ gleichrangig. Die beiden letzten ändern aber den
      Standard für neue Stapel, nicht den gewählten Stapel.
  - Soll: Die Gruppe zeigt zuerst nur „Stapel“. Diese Seite bietet zwei Ziele:
    einen Stapel (`DeckSelect`, öffnet wie heute dessen Einstellungen) und
    darunter „Standard für neue Stapel“ mit je einem Eintrag für „Tagesrunde &
    Lernprofile“ und „Scheduler & CoRe“. Ist einer der beiden offen, erscheinen
    sie auch in der Navigation unter „Stapel“, eingerückt und mit dem Ziel als
    Überschrift. Rahmen und Anordnung bleiben.
  - Beide Einträge müssen auf der Seite stehen: Auf dem Telefon ist die
    Navigation in jedem Bereich ausgeblendet, der zweite wäre sonst nicht
    erreichbar.
  - Weg: Kein neuer Zustand. In `SettingsDialog.tsx` die Gruppe aus `section`
    ableiten. `GlobalCardSettingsScreen` bekommt einen Callback zum
    Bereichswechsel, der denselben Weg nimmt wie die Navigation, damit der
    Entwurfsschutz greift. Auf dem Telefon führt Zurück aus beiden Bereichen zu
    `stapel`; die feste Beschriftung „Zurück zu den Bereichen“ in
    `SettingsDialogFrame` dafür anpassbar machen. Routen in
    `SETTINGS_SECTIONS` und Direktlinks bleiben gültig.
  - Stapeleinstellungen (`DeckSettingsScreen.tsx`): Der gewählte Stapel steht
    schon in Titel und Navigation; nur sicherstellen, dass er auch mobil in
    jedem Bereich sichtbar ist.
  - Der Entwurfsschutz beim Wechseln und die Speicherwahl (nur neue oder alle
    Stapel) bleiben unverändert.
  - Mitziehen: `SettingsDialog.test.tsx`, `SettingsDialogFrame.test.tsx`,
    `GlobalCardSettingsScreen.test.tsx`, `src/screens/README.md`;
    `openSettingsArea` in `tests/e2e/support/settingsDialog.ts` muss für die
    zwei Bereiche erst `stapel` öffnen.
- [ ] **Geschwisterkarten verständlich** (ce6cec83): In
      `LearningSettingsPanel.tsx` heißen die drei Schalter (`buryOptions`)
      „… Lern-Geschwisterkarten begraben“, der Hinweis erklärt nur den Begriff.
  - Soll: Überschrift „Verwandte Karten am selben Tag“; Schalter „Neue Karten
    auf morgen verschieben“, „Wiederholungen auf morgen verschieben“ und
    „Mehrtägige Lernschritte auf morgen verschieben“. Der vorhandene `InfoHint`
    erklärt in je einem Satz, was verwandte Karten sind (aus demselben Inhalt,
    etwa beide Richtungen), was jeder Schalter bewirkt und dass Lernschritte
    desselben Tages nie warten. Keine Untertitel unter den Schaltern.
  - Verhalten, Feldnamen und Test-IDs (`learning-settings-bury-…`) bleiben.
    Tests mit den alten Texten: `LearningSettingsPanel.test.tsx`,
    `card-lifecycle.spec.ts`.
- **Specs:** „Einstellungen und Geltungsbereiche“ nur ergänzen, dass das Ziel
  vor den Stapelwerten gewählt wird und erkennbar bleibt.
- **Fertig, wenn** auf jeder Einstellungsseite erkennbar ist, wofür sie gilt, und
  beim Wechsel zwischen Bereichen nichts springt.

### Paket 4 – Prüfungsplaner

Dateien: `src/screens/ExamPlanEditor.tsx`, `ExamDeckSelection.tsx`,
`ExamDashboardWidget.tsx`, `src/ui/selectUi.tsx`, `src/styles.css`. Der Editor
läuft auch eingebettet auf der Prüfungsseite (`embedded`); diese Fassung bei
jedem Punkt mitprüfen.

- [ ] **Schritt 1 breit, Farbe zuerst** (4e246a00):
  - Breite: `max-w-5xl` und `xl:max-w-[45.5rem]` an der Schrittleiste,
    `max-w-5xl` an `exam-setup-sheet` sowie `max-w-2xl` an den Schrittinhalten
    und der Aktionszeile entfernen; `ExamPlanningScreen.test.tsx` prüft diese
    Klassen. Auf breiten Schirmen füllen Felder die Fläche im Raster, statt
    einzeln über die volle Breite zu laufen.
  - Farbe: `ColorPicker` vom Ende des ersten Schritts in dieselbe Zeile vor den
    Namen setzen.
  - Farbbox (`renderContext`): in Schritt 1 neutral grau mit lesbarer Schrift,
    ab Schritt 2 in der Prüfungsfarbe. Beim Bearbeiten einer vorhandenen Prüfung
    sofort farbig.
- [ ] **Schritt 2 mit dem normalen Stapelmenü** (5f8d4b7a): `ExamDeckSelection`
      ist ein Eigenbau mit aufklappbarem Baum.
  - Soll: das Auswahlmenü aus `selectUi.tsx` mit Kontrollkästchen je Zeile,
    Suche und Einrückung.
  - Weg: `DeckMultiSelect` (heute nur Statistik) um eine zweite Betriebsart
    erweitern: ausgewählte IDs, `onToggle(deckId, on)` und die Beschriftung des
    Auslösers als Prop, ohne den Eintrag „Gesamte Sammlung“.
    `DeckPickerContent` und Zeilen gemeinsam nutzen, nicht kopieren.
  - Übergeben wird die wirksame Auswahl, im Editor schon als `selected`
    vorhanden (`getExamDeckIds`), nicht `plan.deckIds`; sonst erscheinen
    eingeschlossene Unterstapel als nicht gewählt.
  - Das Kästchen ist nur Darstellung (`aria-hidden`): Die Zeilen sind Schalter
    mit `role="option"`, ihr Zustand bleibt `aria-selected`.
  - Falle: In der Statistik sind Unterstapel eines gewählten Stapels gesperrt.
    Im Planer müssen sie einzeln abwählbar bleiben (`excludedDeckIds`); die
    Regel steckt in `toggleExamDeckSelection` und bleibt unverändert. Das Menü
    bleibt beim Wählen offen, der Auslöser nennt Stapel- und Kartenzahl.
  - Danach `ExamDeckSelection.tsx` samt Test löschen. Der Fehlerfokus in `go()`
    sucht `[data-testid="exam-deck-selection"] input[type="checkbox"]` und muss
    auf den Auslöser zeigen.
  - Tests: `selectUi.test.tsx` (Unterstapel abwählen, Statistik unverändert),
    `ExamPlanningScreen.test.tsx`, `tests/e2e/exam-contact-planning.spec.ts`,
    `planExam` in `exam-planning.spec.ts` (sucht „Stapel durchsuchen“ und ein
    Kontrollkästchen im Formular; das Menü liegt außerhalb, seine Suche
    erscheint erst bei mehreren Stapeln). `src/screens/README.md` nennt die
    alte Komponente, `src/ui/README.md` `DeckMultiSelect` bisher
    „ausschließlich für den Statistik-Scope“.
- [ ] **Schritt 3 ohne Linien, volle Breite** (d6e9fbbe): In
      `renderPlanningOptions` `divide-y` und `border-y` entfernen und die
      Gruppen nur durch Abstand trennen; `max-w-2xl` entfällt. Die beiden
      Möglichkeiten (Durchschnitt oder je Wochentag) schließen sich weiter aus.
      „Weitere Lerneinstellungen“ enthält nur einen Schalter: direkt zeigen
      statt hinter einem Aufklapper.
- [ ] **Kompakter Balken „Prüfungen heute“** (f944e811): `.exam-today-head` ist
      rund 140 px hoch, die Zahl 4,5rem groß.
  - Soll: auf dem Desktop eine Zeile mit Titel, offener Aufgabenzahl und
    Startknopf, höchstens 80 px hoch; Zahl etwa 2rem. Auf dem Telefon zwei
    Zeilen. Farbe und Schriftcharakter bleiben, der Balken soll ein
    Gestaltungselement sein. Titel ohne „·“.
  - Test: `DashboardScreen.test.tsx` schließt „Prüfungen · Heute“ aus und prüfte
    sonst nichts mehr; dort den neuen Titel ausschließen.
- **Specs:** keine Änderung; „Prüfung einrichten“ gilt weiter.
- **Fertig, wenn** alle Schritte so breit sind wie „Karten“ und „Statistik“, es
  nur noch eine Stapelauswahl gibt und ein abgewählter Unterstapel nach dem
  Speichern abgewählt bleibt.

### Paket 5 – Erstellen und Import

- [ ] **KI-Karten über die volle Breite** (4e89ebee): In
      `AiSourceCreationPanel.tsx` `max-w-3xl` am Wurzelelement entfernen.
      Kartenformen und Vorgaben laufen auf breiten Schirmen im Raster
      nebeneinander; Schrittfolge und mobile Anordnung bleiben.
- [ ] **Grenze nur einmal nennen** (5154f800): Bei langen Quellen liefert
      `estimateAiSourceCards` für jede Kartenmenge denselben Satz über die Grenze
      von 100.
  - Soll: Liegt schon der untere Schätzwert einer Stufe bei 100 oder mehr, zeigt
    sie „Bis zu 100 Karten“, sonst ihre Spanne wie heute. Liegt bei mindestens
    einer Stufe der obere Wert über 100, steht unter der Auswahl genau einmal
    „Ein Auftrag erstellt höchstens 100 Karten.“ Die Prüfansicht nennt nur den
    Wert der gewählten Stufe.
  - Tests: `src/aiSourceCreation.test.ts`, `ai-source-creation.spec.ts`.
- [ ] **Auswahlkarten beginnen mit zwei Optionen** (de88ed48): In
      `src/creationBatch.ts` `EMPTY_ANSWER_OPTIONS` auf zwei leere Einträge, bei
      Multiple Choice nur die erste als richtig vorwählen; Single Choice bleibt
      bei der zweiten.
  - Prüfen: Optionen hinzufügen und entfernen bis mindestens zwei, Wechsel der
    Kartenart mit leeren und gefüllten Optionen, Entwurf nach dem Speichern.
    Tests: `src/creationBatch.test.ts`, `card-lifecycle.spec.ts`.
- [ ] **Listen im Editor** (2773480e, Ursache offen): Gemeldet ist, dass die
      Stichpunkte „weg“ sind. Knopf und CSS sind vorhanden: in der vollen
      Leiste sichtbar, in der kurzen hinter „Weitere Textwerkzeuge“
      (`RichTextEditor.tsx`).
  - Zuerst nachstellen, bei 390 und 1440 px: „Neue Karte“, Karteneditor und
    Zusammenfassung; leeres Feld, mitten im Text, mit Auswahl; nach Öffnen der
    weiteren Werkzeuge; danach speichern und in Vorschau und Lernsitzung
    ansehen. `runCommand` nutzt `execCommand` mit wiederhergestellter Auswahl.
  - Schlägt ein Fall fehl: Ursache beheben und mit Browsertest absichern.
  - Funktioniert alles: Stichpunkte und nummerierte Liste in die erste Reihe
    der kurzen Leiste holen, sofern sie bei 320 px in höchstens zwei Reihen
    passt.
- [ ] **Importvorschau ohne Notiztypliste** (ea8c085e): `NotetypeReport` in
      `ApkgImportPanel.tsx` listet jeden Notiztyp, auch ohne Befund.
  - Soll: Die Liste entfällt. Übersprungene Inhalte und fehlende Medien zeigen
    schon Warnungen, Kennzahl und Hinweis; diese Anzeigen bleiben unverändert.
    Neu kommt nur eine Zeile hinzu, wenn Inhalte generisch als Feldliste
    übernommen werden (`fallbackNotes`, Summe über alle Notiztypen).
  - Die Daten in `ApkgTranslationReport` bleiben, weil der Korpusbericht sie
    nutzt; nur die Anzeige schrumpft.
- [ ] **Eine blätterbare Kartenvorschau** (a07d3066): „Kartenbeispiele“ zeigt
      drei Karten untereinander mit Plakette und technischem Notiztypnamen.
  - Soll: Überschrift „Vorschau“, eine Karte, darunter Zurück, „1 von 3“ und
    Weiter. Ohne Plakette „Originalkarte“ und ohne Notiztypnamen. Beide Seiten
    der Karte sichtbar wie bisher.
  - Weg: eine gemeinsame Komponente für `ApkgImportPanel.tsx` und
    `TextImportPanel.tsx`; `ApkgCardSample` bleibt der Inhalt. Nach dem Import
    entfallen die Beispiele auf der Erfolgsseite (`CreationScreen.tsx`,
    `import-completion-samples`) samt dafür gespeicherten Daten, wenn sie
    niemand sonst nutzt.
- [ ] **Nach dem Import zum Stapel** (43ef84be): „Zur Übersicht“ öffnet
      `Heute`.
  - Soll: Der zweite Knopf heißt „Zum Stapel“ und öffnet „Lernen“ mit dem
    importierten Stapel im Blick. „Jetzt lernen“ bleibt der Hauptknopf.
  - Weg: In `CreationScreenWiring.tsx` `onOpenDashboard` durch `onOpenDeck`
    ersetzen: `navigateToViewNow("lernen", { focusedDeckId: deckId })`.
  - `LearnScreen` nutzt `focusedDeckId` bisher nur für „Stapel nicht gefunden“.
    Neu zu bauen: beim Öffnen eingeklappte Oberstapel aufklappen und einmal zur
    Zeile scrollen, nur wenn sie nicht sichtbar ist. Auch die Rückkehr aus einer
    Lernsitzung setzt den Wert; dabei darf nichts springen, eine
    wiederhergestellte Scrollposition hat Vorrang.
  - Tests: `CreationScreen.test.tsx`, `ApkgImportPanel.test.tsx`,
    `TextImportPanel.test.tsx`, `apkg-quality-report.spec.ts`,
    `first-learning.spec.ts`, `card-lifecycle.spec.ts`,
    `batch-resilience.spec.ts`.
- **Specs:** „Anki-Import“: Der Bericht nennt Umfang und Probleme statt jeden
  Notiztyp, die Vorschau zeigt Beispielkarten, der Erfolg führt zum Stapel und
  nennt keine Beispielkarten mehr; Schaubildzeile „Bericht und Vorschau“
  mitziehen.
- **Fertig, wenn** ein Import ohne Befund nur Kennzahlen und Vorschau zeigt und
  im importierten Stapel endet, und Listen nachweislich in jedem Editor
  funktionieren.

### Paket 6 – Lernen

- [ ] **Seitenfenster überall schließbar** (fb9cd202, c33817d3): Der Kopf mit dem
      Kreuz in `StudySidePanel.tsx` ist ab 64rem ausgeblendet
      (`.core-study-side-sheet-head`).
  - Soll: Das Kreuz steht in jeder Breite oben rechts im Fenster, in der Liste
    wie in einer geöffneten Zusammenfassung, und scrollt nicht mit. Am Desktop
    kein doppelter Titel; es genügt eine flache Zeile mit dem Kreuz. Der
    Griff oben bleibt nur im Bottom Sheet.
  - Schließen lässt den Entwurf stehen (die Komponente bleibt eingehängt) und
    gibt den Fokus an den Knopf in der Kopfzeile zurück. Am Desktop ist das neu
    zu bauen: `useModalDialog` übernimmt es nur im Bottom Sheet.
  - Tests: `StudyMode.test.tsx`, `tests/e2e/learning-summaries.spec.ts` bei
    1440 px: öffnen, Zusammenfassung öffnen, per Kreuz schließen, Entwurf noch
    da.
- [ ] **Stapel-Icons unterscheidbar** (981af193): Neue Stapel tragen alle
      dasselbe graue Buch (`DEFAULT_DECK_APPEARANCE`).
  - Soll: Steht genau dieser Standard im Stapel, leitet die Anzeige Icon und
    Farbe fest aus der Stapel-ID ab. Das gilt auch für bestehende Stapel. Wer
    selbst etwas gewählt hat, behält es.
  - Weg: nur Anzeige, keine Migration, kein Schreiben. In
    `src/ui/deckAppearance.tsx` (`getDeckAppearance`) aus der ID einen kleinen
    stabilen Hash bilden und damit aus einer kurzen, neutralen Auswahl von
    `DECK_ICON_PICKER_KEYS` (etwa Buch, Ordner, Doktorhut, Stift) und aus den
    Markenfarben `#2c7da0`, `#4f93c4`, `#78a1b6`, `#f5893a`, `#ef7d00` wählen.
    Dunkelblau bleibt weg, es ist im dunklen Modus kaum sichtbar.
    Ob der Standard vorliegt, per Vergleich mit `normalizeDeckAppearance()`
    prüfen; die Konstante ist nicht exportiert.
  - Falle 1: `DeckSettingsScreen` übergibt nur `appearance` ohne ID und würde
    weiter Grau zeigen; die ID mitgeben. Das Formular zeigt die abgeleiteten
    Werte, speichert sie aber erst, wenn Icon oder Farbe geändert wird; dann
    beide zusammen. Speichern anderer Werte schreibt das Aussehen nicht fest.
  - Falle 2: Beim Speichern samt Unterstapeln gehen nur geänderte Werte weiter
    (`applyDeckSettingsDraftChanges`). Wird nur die Farbe geändert, muss die
    Vergleichsbasis deshalb das abgeleitete Aussehen sein, nicht das graue Buch;
    sonst überschreibt das Icon die eigene Wahl der Unterstapel.
  - Tests: `src/ui/deckAppearance.test.tsx` (stabil je ID, eigene Wahl
    gewinnt, verschiedene IDs unterscheiden sich), `DeckSettingsScreen`-Test
    für unverändertes Speichern, `settingsDraft`-Test für Falle 2.
    `coreModel.test.ts` bleibt unverändert; ändert er sich, wurde an der
    falschen Stelle gebaut.
- [ ] **AMBOSS bei Textauswahl entfernen** (5035321d): In `NoteCardContent.tsx`
      den Knopf „In AMBOSS nachschlagen“, den Zustand `selectedText` und die
      Übergabe `onTextSelectionChange` entfernen; danach die Prop samt
      `selectionCleanupRef` in `CardPresentationSurface.tsx`, wenn sie niemand
      mehr nutzt.
  - Mitziehen: `tests/e2e/note-presentation.spec.ts`,
    `docs/test-portfolio.md`, `src/ui/README.md`, `scripts/uiCatalog.tsx`,
    Demo „Vorlesen und AMBOSS-Textauswahl“.
  - Bleibt: Vorlesen sowie AMBOSS-Felder und -Links im Karteninhalt
    (`apkgNoteTranslation.ts`, `htmlSafety`, Fixtures).
- **Specs:** den Satz zum Nachschlagen in AMBOSS streichen und die AMBOSS-Suche
  aus der Aufzählung unter Datenschutz nehmen.
- **Fertig, wenn** sich das Seitenfenster in jeder Breite per Kreuz schließen
  lässt, neue Stapel unterscheidbar sind und Textauswahl in Karten nichts mehr
  einblendet.

### Paket 7 – Trennpunkte entfernen

Zuletzt, damit die neue Oberfläche der Pakete davor enthalten ist.

- [ ] **Kein „·“ in sichtbaren Texten** (b252be50): rund 90 Zeilen in 40
      Dateien; finden mit
      `grep -rn "·" src --include=*.ts --include=*.tsx --include=*.css`, auch
      Fälle ohne Leerzeichen, in `title`, `aria-label` und Tooltips und der
      per CSS erzeugte Punkt zwischen den Zählern im Stapelbaum.

  | Muster | Beispiel | Ersatz |
  | --- | --- | --- |
  | Tastenkürzel im Tooltip | „Speichern · Strg+Enter“ | Klammern: „Speichern (Strg+Enter)“ |
  | Einheit im Feldnamen | „Lernzeit · Min.“ | „Lernzeit (Min.)“ |
  | Zustand und Wert | „Läuft · 12 Min.“, „Synchronisiert · 14:05“ | Satz oder Doppelpunkt: „Läuft noch 12 Min.“, „Synchronisiert: 14:05“ (an anderen Tagen steht dort ein Datum) |
  | Zwei Angaben | „3 Stapel · 40 Karten“ | Komma: „3 Stapel, 40 Karten“ |
  | Mehrere eigenständige Angaben | Kennzahlenzeilen | getrennte Elemente mit Abstand |
  | Begriff und Erklärung | „R · Abrufwahrscheinlichkeit“ | Klammern: „Abrufwahrscheinlichkeit (R)“ |

  - **Nicht anfassen:** gespeicherte, verglichene oder an die KI geschickte
    Werte: `answerListText` in `aiCardVariantContract.ts`,
    `aiLearningSummary.ts`, Quellenangaben in `aiSourceCards.ts`, Quiztitel „·
    nur falsche“ in `quiz.ts`, das Einlesen von Trennzeichen
    (`LEADING_SEPARATOR` in `apkgNoteTranslation.ts`), Karteninhalte und
    Fixtures. Wird ein solcher Wert zusätzlich angezeigt, nur die Anzeige
    trennen.
  - Regel ergänzen in `AGENTS.md` unter „UI Copy“ (auf Englisch): keine
    Mittelpunkte als Trenner in der Oberfläche. Kein neuer Prüfschritt in der
    CI.
  - Tests, E2E-Dateien und Katalogtexte mit denselben Wortlauten mitziehen.
- **Fertig, wenn** die Suche in `src/` nur noch die genannten Ausnahmen und
  Tests dazu findet.

### Paket 8 – Konflikte gebündelt lösen

Beginnt erst nach „Löschkonflikte nach Importen“: Die lange Liste ist nur das
Symptom.

- [ ] **Zusammenfassung statt langer Liste** (ae13c370): `SyncConflictPanel.tsx`
      zeigt alle offenen Konflikte untereinander, bei 537 Konflikten rund
      100.000 px.
  - Soll in den Einstellungen: Zahl der offenen Konflikte, die vorhandenen
    beiden Sammelentscheidungen mit ihren Folgen und ein Knopf „Einzeln
    prüfen“. Ohne Konflikte sieht der Bereich aus wie heute.
  - Soll beim Einzelnprüfen: eigenes Fenster (`DialogFrame`), nach Art
    gruppiert (Stapel, Inhalte samt Anki-Vorlagen und -Feldern, Karten,
    Varianten; gelöscht gegen geändert), je Gruppe eine Sammelentscheidung mit
    Folgen, höchstens 20 Einträge auf einmal. Zurückgestellte Konflikte stehen
    dort als eigene Gruppe.
  - Weg: `resolveAll` und `createConflictImpactPreview` für eine Teilmenge
    nutzbar machen, nicht kopieren. Die Prüfung, ob sich der Cloud-Stand seit der
    Vorschau geändert hat, gilt auch je Gruppe.
  - Fokus: `decide` springt nach jeder Entscheidung auf „Neu laden“ im
    Einstellungsbereich. Im Fenster stattdessen auf den nächsten Eintrag oder die
    Gruppenüberschrift.
  - Vermutet: Eine Sammelentscheidung lädt nach jedem einzelnen Konflikt alle neu
    (`syncEngine.ts`). Mit 500 Konflikten messen und gegebenenfalls erst am Ende
    neu laden.
  - Tests: Vorschau und Entscheidung für eine Teilmenge lassen andere Konflikte
    unberührt; 500 Konflikte erzeugen keine 500 Einträge; Konflikttests in
    `core-stabilization.spec.ts`.
- **Specs:** keine Änderung; die Folgen beider Richtungen bleiben vor jeder
  Entscheidung sichtbar.
- **Fertig, wenn** sich 500 gleichartige Konflikte mit einer geprüften
  Entscheidung lösen lassen.

## Offene Nachweise

Abnahmen gebauter Funktionen; sie brauchen echte Geräte oder Daten, keinen
neuen Code.

- [ ] **Gerätenachweise:** Bildschirmtastatur, Touch, Screenreader,
      Sprachausgabe und 200-%-Browserzoom auf echten Smartphones; dazu die
      Mindmap-Gesten (Doppeltippen, Langdrücken, Zwei-Finger-Zoom, Vollbild)
      auf iOS und Android. Karteneditor: Tag-Eingabe mit Bildschirmtastatur
      (Android schickt die Leertaste oft ohne Tastenereignis), Reiter und
      Flaggenraster bei 200 % Zoom. „KI hilft“: Die Tastatur verdeckt die
      Eingabe im Bottom Sheet nicht.
- [ ] **Feldwerte von Testgeräten (ADR-050):** Unter Einstellungen → Über uns
      „Leistungsdaten kopieren“ auf mehreren Geräten nach einigen
      Lernsitzungen ausführen und Median und p95 für Start, „Antwort
      anzeigen“, Bewertung und Kartensuche, sobald gemessen auch den
      Lernstart, gegen die Laborwerte in
      [`test-portfolio.md`](test-portfolio.md#performance-gates) halten.
- [ ] **Originallayout in der App (ADR-047):** Pokémon-Stapel
      (`fixtures/apkg/corpus/Pokemon_Gen_I_Auszug.apkg`) mit echtem Konto
      importieren, auf einem zweiten Gerät öffnen und offline lernen; Review,
      Editor-Vorschau und Importvorschau in Light und Dark bei 390 und 1440 px.
      Renderer, Sync und Katalog sind automatisiert und visuell belegt, die
      eingeloggte App nicht. Auch einen einfachen Stapel mit eigenem CSS
      prüfen, bei dem Vorder- und Rückseite getrennt wirken (Meldung f3b201d6).
- [ ] **FSRS-7 an Feldwerten prüfen (Agenda 1.10):** Erst ändern, wenn
      echte Antworten es zeigen. Gemessen wird außerhalb der App (6.3): die
      tatsächliche Erinnerung in der Wiederholung gegen die Zielerinnerung
      (Toleranz ±3 Punkte) sowie Log-Loss und RMSE von FSRS-7-Standard gegen
      FSRS-6-Standard und persönlich optimierte Parameter. Ab 1.000
      Wiederholungsantworten mit mindestens einem Tag Abstand in einem Konto;
      vorher dürfen die Anki-Historien des Korpus vormessen. Geändert wird nur
      bei mehr als 3 Punkten Abweichung oder klar besserer Vorhersage.
- [ ] **APKG-Korpus:** AnKing und ein echter Lernstand mit Lern-,
      Wiederlern-, ausgesetzten, begrabenen und geflaggten Karten. Ziel:
      mindestens 95 % voll übersetzt, 0 % nicht darstellbar. Prüfung:
      `npm run report:apkg-corpus`.

## Vor dem ersten externen Release

- [ ] **KI-Kontingent pro Nutzer:** Alle Nutzer teilen das Ausgabenlimit des
      OpenRouter-Schlüssels; ein Limit je Account (atomare Zählung in
      Supabase) verhindert, dass ein Nutzer es allein aufbraucht. Vorschlag:
      ein Budget in Kosten statt in Anfragen, etwa je Monat. KI hilft,
      Varianten und Zusammenfassung lesen die Kosten je Anfrage schon
      (`costUsd`), Karten aus einer Quelle noch nicht. Dringender seit
      Reasoning `medium` und der schrittweisen Neuerzeugung der Varianten
      (`card-variant-v6`); Richtwert: eine Variante für jede von 50.000 Karten
      kostet rund 7–8 $. Braucht eine Ergänzung zu ADR-011; Bezahlstufen
      bleiben unter „Später“.
- [ ] **Magic Link:** Gebaut, aber per Flag aus. Braucht einen eigenen
      SMTP-Server in Supabase, freigegebene Redirect-Adressen (Produktion,
      Preview), eine deutsche Mailvorlage und zusätzlich einen 6-stelligen
      Code zum Eintippen, weil der Link auf Mobilgeräten oft im falschen
      Browser landet.
- [ ] **Erste Synchronisation großer Konten:** Login bis vollständiger Katalog
      bei 50.000 Karten gegen lokales Supabase 15,8 s, mit 50 Mbit/s und 40 ms
      23,3 s (H2). Offen: gegen den echten Server messen und prüfen, ob das
      Produktions-Gateway komprimiert (85 MB JSON). Dazu der Lernstart direkt
      nach einem Import (Meldung 25e18651): sofort sichtbarer Ladezustand,
      Start aus lokalen Karten, Cloud-Daten danach. Vermutete Ursache:
      `prepareStudyWindow` (`workspaceHydrationService.ts`) wartet bei
      unvollständigem Katalog auf Katalogseiten aus der Cloud, und
      `prepareDeckStart` (`useStudyStart.ts`) zeigt dabei nichts an. Den
      Lernstart in `fieldTimings.ts` als Messwert aufnehmen (Ergänzung zu
      ADR-050). Nachweis: Zeit vom Klick bis zur ersten Karte bei
      unvollständigem Katalog.
- [ ] **Löschkonflikte nach Importen (Meldung ae13c370):** 537 offene Konflikte
      in einem Konto: Das Gerät will Inhalte neu anlegen, die in der Cloud schon
      als gelöscht stehen. Ein erneuter Import scheidet aus, er vergibt neue
      IDs; ob die Umstellung vom 2026-12-15 (P7) den Fall behebt, ist ungeprüft.
      Nachstellen: Stapel während oder kurz nach dem Upload löschen, auch nach
      verlorener Serverantwort. Nachweis: Test ohne verbleibende Konflikte;
      danach die gebündelte Konfliktansicht (Paket 8 der Feedback-Runde).
- [ ] **Varianten für importierte reife Karten:** [P5.1](#p51--automatische-umformulierungen) vor dem ersten externen Release abschließen.
- [ ] **Großer Medienimport in privaten Fenstern:** Liegt IndexedDB nur im
      Speicher, bricht der Import großer Medienstapel ab, und die Fehlerbox
      bleibt leer. Nachweis: verständliche Meldung oder erfolgreicher Import
      im privaten Fenster.

## P5-Nachschlag: KI-Hillclimb

Alle bestehenden KI-Funktionen fachlich zuverlässig, schnell und günstig
betreiben. Frage/Antwort-Varianten wieder aufnehmen. Ausgangspunkt sind
[KI-Eval](ai-eval.md), das Ledger in `fixtures/ai-eval/` und ADR-049.
KI-Kontingente, Abrechnung, zusätzliche Dateiformate und Bildverarbeitung
bleiben außerhalb dieser Pakete.

### Arbeitsweise

- Auf ausdrücklichen Nutzerwunsch je abgeschlossenem Paket
  `audit-last-change` am gesamten Paketdiff, lokal committen und knapp
  tabellarisch berichten. Auf diesem Branch bleiben. Kein Push, kein
  Pull Request, kein Merge. P5.1 kann parallel zu P5.0 laufen.
  P5.2 folgt auf P5.0, P5.3 und P5.5 auf P5.2, P5.4 auf P5.3.
  P5.6 schließt alle Pakete ab.
- Bestand im Code und letzte bestätigte Läufe prüfen. Mit `ai-eval` messen,
  Ergebnisse im bestehenden Ledger und den Ergebnisdateien dokumentieren.
  Kandidaten nur aus Trainingsfehlern entwickeln. Entscheidungsteil und
  Rückhalt gemäß ADR-049 getrennt halten. Keine Optimierung an deren Antworten.
- Modell, Reasoning, Prompt und Verarbeitungslogik getrennt variieren.
  Den Vergleich für künftige Modelle mit denselben Fällen, Verträgen und
  Kriterien wiederholen können. Keine anbieterspezifischen Sonderwege,
  automatischen Ersatzmodelle oder parallelen Produktimplementierungen.
- ZDR, Trainingsverbot, Authentifizierung, serverseitige Modellwahl,
  erzwungene Tool-Aufrufe und strikte Antwortvalidierung beibehalten.
  Geänderte Verträge bei der Umsetzung in Specs und ADRs nachziehen.

### Übergabe am 16.12.2026

**Hier fortsetzen.** Auf dem lokalen Branch `codex/p5-roadmap` bleiben.
Ausgangspunkt für den gesamten Diff ist `06314f45`. Die lokalen
Zwischenstände sind keine Paketabnahmen. Die nicht versionierten Urteile
liegen nur in diesem Worktree. Erst `git status -sb`, `git log -3 --oneline`
und `git diff --stat 06314f45..HEAD` prüfen. [Messstand](status.md)
und Ledger zusammen lesen. Zuerst P5.0 abschließen, danach P5.1 prüfen.
Die folgenden Hinweise ersetzen keine Abnahmekriterien.

#### P5.0 fertig messen

Alle 14 synthetischen Luna-Läufe haben Antworten und Richtertabelle.
Elf stehen im Ledger. Diese drei brauchen noch Urteile und `score`:

| Typ | Lauf | `CORE_AI_EVAL_DIR` relativ zum Worktree | Antworten | Offene Blöcke |
| --- | --- | --- | ---: | ---: |
| `learning-summary` | `2026-12-16-luna-dev` | `output/ai-eval` | 40 | 10 |
| `card-variant-choice` | `2026-12-16-luna-holdout` | `output/p5` | 90 | 3 |
| `source-cards` | `2026-12-16-luna-holdout` | `output/p5` | 34 | 10 |

1. `.agents/skills/ai-eval/SKILL.md`, `.claude/agents/eval-judge.md`,
   [ADR-049](decisions.md#adr-049--ki-änderungen-nur-mit-eval-nachweis)
   und `scripts/aiEval/cli.ts` beachten. Vorhandene `judge/block-NNN.json`
   je mit frischem verblindetem Richter bearbeiten, wenn
   `block-NNN.verdicts.json` fehlt. `generate` und `table` hier nicht
   wiederholen. Keine eigenen Bewertungen durch das implementierende Modell.
2. Dieselbe Reihe erfordert denselben Richter. Bisher Codex CLI,
   `gpt-6.3-astra`, Reasoning `high`, Ledger-ID `gpt-6.3-astra-high`.
   Bei fehlendem Zugriff die betreffende Referenz mit dem neuen Richter
   auf den gespeicherten Antworten neu bewerten, Vergleichsreihe und Cache
   sauber trennen. Keine fremden Urteile umetikettieren. Ein Wechsel bei
   schon verbuchtem Lauf braucht einen neuen Laufnamen. Nie Ledger oder
   Rohdaten von Hand ändern.
3. In PowerShell je Tabellenzeile das Ausgabeverzeichnis setzen, etwa
   `$env:CORE_AI_EVAL_DIR='output/p5'`. Dann
   `npm run ai-eval -- score <typ> --run <lauf> --judge gpt-6.3-astra-high --baseline`.
   Der Split bestimmt die Rückhaltwertung. Bericht und Grenzfall-Link
   melden, dann denselben Befehl um `--record` ergänzen. Nacheinander
   schreiben. Ergebnisse und Ledger prüfen, Dokumentation neu bauen.
4. Für neue Läufe `output/p5` verwenden. **Nie die drei gemischten
   Dev-Läufe** für Basic, Cloze und Hilfe unter `output/ai-eval` an einen
   externen Richter geben. Sie enthalten lokale Anki-Daten. Nur die
   versionierten künstlichen Fälle zulassen. Rohdaten, Antworten,
   Grenzfälle und Schlüssel bleiben außerhalb von Git. Bei Dev und
   Rückhalt nur Kennzahlen lesen. Keine Optimierung aus Einzelantworten.

Prüfpunkte vor Abschluss: `verifyPipeline` spielt dynamische Folgeaufrufe
lokal nach. Bei P5.3 auch die neue Auswahl und die Aufrufe nach der Analyse
versionieren. `coverageCases` gilt aktuell für mehr als zwei Portionen.
Für geänderte Verarbeitung die Menge **vor** dem Lauf bestimmen und
unveränderte Fälle separat auf Rückschritte prüfen. Kleine Ziele 1 und 3
liegen im Training bislang als Wünsche vor. Später gegen das echte
Zahlenfeld und zusätzlich an langen Quellen prüfen. H6-Fallen getrennt
von H2 auswerten. Die aggregierte Zahl kritischer Fehler umfasst beides.

#### P5.1 zuerst absichern

Der bisherige Auslöser nach der Antwort erklärt, warum ein reifer Import
in der ersten Sitzung ohne Variante bleiben konnte. Das ist eine plausible
Ursache, kein Beleg für den Ablauf eines bestimmten Nutzerkontos.
Im Zwischenstand führt `src/screens/StudyMode.tsx` beide Auslöser über
`src/studyVariants.ts` zusammen. Der Startwert von 50 Anfragen pro
Sitzung ist eine Arbeitshypothese. Vorausschau 10, Parallelität 2,
reale Wartezeit und Trefferquote bei schnellem Lernen zusammen prüfen.

- [ ] **Sichtbare Frage fixieren.** Eine vorbereitete Variante anzeigen,
      dann eine weitere Seite nachladen oder Einstellungen ändern.
      `sessionIndexRef` wird aus älteren Stapelkopien neu aufgebaut.
      Die angezeigte Karte samt Varianten-ID bis zur Bewertung stabil
      halten. Eine verspätete Antwort darf die Frage nie austauschen.
- [ ] **Gleichzeitige Erzeugung.** `src/cardCommands.ts` teilt laufende
      Anfragen derzeit nur nach Karten-ID. Ein manueller `refresh` während
      einer automatischen Erzeugung darf keinen falschen Erfolg melden.
      Unmittelbar vor dem Speichern Inhalt, Modus, Stufe, Sperre und
      aktuelle Variantenzahl erneut prüfen. Eine inzwischen synchronisierte
      Variante darf die Höchstzahl nicht überschreiten lassen.
- [ ] **Nachweis mit zwei lokalen Replikaten.** In den bestehenden Tests
      zu `cardCommands` und `indexedDbCoreRepository` einen reifen
      Importgraphen mit `commitImportGraph` und `loadReviewSession` nutzen.
      Die KI-Antwort gezielt verzögern. Original sofort, vorbereitete
      Folgekarte als Variante, Bewertung und Undo, Outbox und Übernahme
      auf dem zweiten Gerät prüfen. Auch den Katalog nach einer späten
      Antwort prüfen. Offline, Tab-Ende und erneuten Start abdecken.
- [ ] Anschließend ADR-011, ADR-039 und Specs nachziehen. Schalter,
      Datenschutzinformation, manuelle Erzeugung und Editor an App
      und Katalog gemäß visueller Pflichtmatrix prüfen. Kein Reset
      des gemeinsamen Supabase-Stacks.

#### Leitlinien für P5.2 bis P5.6

- In der Vorprüfung antworteten Luna und DeepSeek `low` auf je einen
  synthetischen Hilfefall. Das ist kein Qualitätsvergleich. Muse Ember
  lieferte unter dem geforderten Werkzeugvertrag HTTP 404. Endpunkte
  vor der Runde neu prüfen. Keine Lockerung von ZDR oder Tool-Pflicht.
  Zuerst DeepSeek `none` und `low` im Training. Effizienz verlangt
  mindestens 25 % Gewinn bei höchstens 10 % Verlust im anderen Wert.
  Pro Route entscheiden. Bei fehlender Evidenz bleibt Luna.
- Für lange Quellen zuerst die Originalstellen aller Abschnitte erfassen,
  dann ähnliche Lernziele zusammenführen, global auswählen und erst
  danach Karten mit begrenzten Originalauszügen formulieren. IDs durch
  alle Schritte erhalten. Ein spätes Kapitel muss auch bei Ziel 1 gewinnen
  können. Bei gleichwertigen Themen breit verteilen. Keine starre Quote
  je Kapitel. Reihenfolge durch Umstellen derselben Quelle kontrollieren.
  Das ist ein Entwurf, der Vergleich gegen v3 und v4 steht aus.
- Quiz und Quellenkarten teilen die Auswahl. Anzahl, Eindeutigkeit und
  Belege nach der Generierung separat prüfen. Promptkürzung, Modellwechsel
  und Auswahl nie in einem Experiment vermischen. Die Schwellen unter
  P5.3 bis P5.6 bleiben bestehen, auch wenn kein Kandidat sie erreicht.

### P5.0 – Evaluation und Messverfahren

- [ ] Bei mehrstufigen und parallelen Aufträgen die verstrichene Gesamtzeit
      und die Summe der Providerlaufzeiten getrennt messen. Die gesamte
      Verarbeitung einschließlich Auswahlverfahren und nachgelagerter
      Aufrufe versionieren. Der erste Abschnitt allein reicht als Nachweis
      für den übernommenen Kandidaten nicht aus.
- [ ] Bei reiner Änderung der Abdeckung die betroffenen Fälle vor dem Lauf
      anhand der Verarbeitung festlegen. `--coverage Q7` entscheidet auf
      diesen Fällen. Unveränderte Fälle separat auf Regressionen prüfen.
      ADR-049 und Auswertung gemeinsam anpassen.
- [ ] Modellwechsel zusätzlich bei belegter Nichtunterlegenheit erlauben.
      Im gepaarten Bootstrap über Gruppen mit mindestens 90 % Sicherheit
      höchstens zwei Prozentpunkte Verlust im Hauptwert, kein kritisches
      Kriterium nach ADR-049 schlechter, alle Mindestwerte eingehalten.
      Mindestens 25 % geringere Kosten oder kürzere Laufzeit p90, ohne
      erhebliche Verschlechterung des anderen Werts. Toleranz dafür vorab
      festlegen. Bei unzureichender Evidenz den Stand behalten.
- [ ] Mindestens sechs unabhängige lange Quellen im Entscheidungsteil und
      drei im Rückhalt. Ungleicher Lernwert, zentrale Kapitel in der Mitte
      und am Ende, lange Einleitungen, Anhänge, Wiederholungen, Tabellen,
      kleine Zielzahlen und Nutzerwünsche. Umgestellte Fassungen derselben
      Quelle bleiben im selben Teil. Kurze Quellen als Kontrolle erhalten.
- [ ] Quiz als eigenen Eval-Anfragetyp über `source-cards` aufnehmen.
      Kritische Fallen je Variantenart und für KI hilft auf mindestens
      40 bewertete Antworten je Typ ausbauen. Fehlende oder veraltete
      Baselines erneuern, insbesondere Auswahlvarianten v6 und die
      Quellenverarbeitung in Wellen.
- [ ] Vollautomatisch bewerten. Regelprüfungen zuerst, fachliche Urteile
      durch unabhängige, verblindete Richteragenten mit frischem Kontext.
      Je Vergleich ein festes starkes Richtermodell mit dokumentierter
      Version und gleichem Bewertungsbogen. Kontrollfälle und Doppelurteile
      messen das Rauschen. Bei Richterwechsel die Referenz neu bewerten
      und fremde Cache-Urteile ausschließen. Vorhandene fachliche Referenzen
      behalten. Kein manuell zu bewertender Kalibrierungssatz erforderlich.

### P5.1 – Automatische Umformulierungen

Meldung f3b201d6, vor dem ersten externen Release abschließen. Unabhängig
vom Prompt-Hillclimb und vom späteren KI-Kontingent der Nutzer.

- [ ] Import reifer Karten ohne Varianten, Lernstart, Erzeugung, Speicherung,
      Synchronisierung und nächste Wiederholung bis zur Bewertung einer
      angezeigten Variante als Integrationstest nachstellen.
- [ ] Standard eingeschaltet lassen, bewusst ausgeschaltete Stapel erhalten.
      Schalter überall „Automatische Umformulierungen“ nennen (Agenda 1.7).
      Einschalten aktiviert die Automatik unmittelbar. Dialog mit
      vorausgewählter Stapelerzeugung entfernen. Manuelle Stapelerzeugung
      und zugängliche Information über die KI-Verarbeitung erhalten.
- [ ] Beim Lernstart und während der Sitzung fehlende Varianten für die
      nächsten fälligen, geeigneten und reifen Karten der tatsächlichen
      Lernwarteschlange vorbereiten. Nur das aktuelle Lernfenster betrachten,
      keine stapelweite Voraberzeugung. Pro Sitzung begrenzen. Mit zehn
      Karten Vorausschau und zwei gleichzeitigen Anfragen beginnen, anhand
      von Latenz und Lerngeschwindigkeit prüfen. ADR-011 und ADR-039 ergänzen.
- [ ] Erzeugung nach der Antwort beibehalten. Beide Auslöser teilen
      Eignungsprüfung und laufende Anfragen. Keine doppelte Erzeugung für
      dieselbe Karte und Stufe. Unterstapel nach eigenen Einstellungen
      behandeln. Bei deaktiviertem Modus, ungeeigneter Karte oder aktiver
      Sperre keine automatische Anfrage.
- [ ] Lernstart und Kartenwechsel warten nie auf KI. Sichtbare Fragen
      bleiben unverändert. Ohne fertige Variante gilt die bisherige Auswahl.
      Standardmäßig 21 Tage Haltbarkeit und 72 Stunden seit der letzten
      Antwort als getrennte Freigabebedingungen beibehalten.
- [ ] Sitzungsende direkt nach der letzten Antwort, Tab-Schließen,
      Offline-Betrieb, Abbruch, konkurrierende Anfragen, verzögerten
      Sync und Gerätewechsel prüfen. Fehlende Varianten beim nächsten
      geeigneten Lernstart erneut berücksichtigen.
- [ ] Karteneditor zeigt Erzeugung und tatsächliche Anzeigefreigabe
      getrennt. Fehlende Haltbarkeit, zeitliche Sperre, fehlende oder
      laufende Variante, Ablehnung, Fehler und ausgeschalteten Modus
      korrekt unterscheiden.

Nachweis: In der ersten Sitzung mit einem großen reifen Importstapel
erscheinen vorbereitete Varianten, sobald sie rechtzeitig vorliegen.
Lernstart ohne zusätzliche Wartezeit und gespeicherte Variantenbewertung
nach dem Gerätewechsel nachweisen.

### P5.2 – Wiederholbarer Modellvergleich

- [ ] Vor jeder Runde Kompatibilität der bezahlten OpenRouter-Endpunkte
      mit den unveränderten Datenschutz- und Werkzeugverträgen prüfen.
      Inkompatible Kandidaten mit Grund zurückstellen.
- [ ] Zuerst `openai/gpt-6-luna` in der aktuellen Konfiguration gegen
      `deepseek/deepseek-v4.1-flash-1214` mit `none` und `low` vergleichen,
      soweit unterstützt. `meta/muse-ember-1.1` mit `minimal` und `low`
      erst bei kompatiblem ZDR-Endpunkt erneut prüfen. Kein Blocker für
      die erste Runde.
- [ ] Alle sechs bisherigen Anfragetypen und das Quiz messen. Kandidaten
      am Trainingsteil vorauswählen, höchstens zwei je Typ auf dem
      Entscheidungsteil. Vor jedem bezahlten Lauf Kosten abschätzen.
      Hauptwert, kritische Kriterien, Ablehnungen, Vertragsfehler,
      Zeitüberschreitungen, Tokenverbrauch, Gesamtkosten, Kosten je
      erfolgreichem Auftrag sowie Laufzeit p50 und p90 ausweisen.
- [ ] Modell und Reasoning je Anfragetyp unabhängig nach Evidenz wählen.
      Verschiedene Modelle gleichzeitig zulassen. Die gemeinsame Konstante
      erst bei unterschiedlichen Gewinnern auflösen. Bei Übernahme
      Promptversion, Baseline, Eval-Anzeige und Modellhinweise aktualisieren.

### P5.3 – Lerninhalte der gesamten Quelle auswählen

Meldung e1214d49. Alle lesbaren Teile berücksichtigen, bevor die wichtigsten
Begriffe, Fakten, Zusammenhänge und Anwendungen ausgewählt werden. Auch
ohne zusätzliche Nutzerwünsche muss die Auswahl die ganze Quelle abbilden.

- [ ] Textreiches Vorlesungsskript mit 300 Seiten prüfen. Ziel bis zu
      1.000.000 extrahierte Zeichen. Dateigröße, Browserlast, Kosten,
      Antwortgrenzen und Laufzeit nachweisen. Keine stille Kürzung.
- [ ] v3 und Längenverteilung v4 (Ledger `2026-12-03-v4-dev`) auf
      denselben langen Dokumenten als Vergleich messen. v4 nur im Eval.
- [ ] Bestehende Einheiten mit Seiten, Zeilen und Überschriften zu fachlich
      sinnvollen Analyseabschnitten gruppieren. Für jeden Abschnitt kompakte
      Lerninhalte mit Bedeutung und eindeutigen Originalstellen ermitteln.
- [ ] Lerninhalte der gesamten Quelle gemeinsam priorisieren, Überschneidungen
      zusammenführen und nach Lernwert, Themenabdeckung und Nutzerwünschen
      auswählen. Keine starren Mindestquoten für unwichtige Abschnitte.
      Karten aus den ausgewählten Originalstellen formulieren. Ausschließlich
      tatsächlich übermittelte Belegstellen zulassen.
- [ ] Weniger, Normal und Mehr erhalten und bei langen Quellen unterscheidbar
      machen. Eigene Zielanzahl von 1 bis 100 ergänzen. Bei ausreichendem
      Material erreichen, sonst weniger liefern und den Grund nennen.
      Keine Füllkarten. ADR-011, Quellenvertrag und Specs anpassen.
- [ ] Kurze Quellen ohne unnötige Modellaufrufe verarbeiten. Keine dauerhafte
      Speicherung von Quelle, Zwischenanalyse oder Vorschlägen. Fortschritt,
      Abbruch und unvollständig analysierte Teile sichtbar machen. Bereits
      erstellte Vorschläge erhalten.

Nachweis: Alle lesbaren Teile fließen in die Auswahl ein. Q7 je bestehender
langer Gruppe mindestens 15 Prozentpunkte über v3 und insgesamt mindestens
80 % bei ausreichender Zielanzahl. Bei ungleich wichtigen Kapiteln bessere
Auswahl zentraler Inhalte als v4. Q2 mindestens 98 %, Q6 bei Normal mindestens
80 %, Hauptwert nicht messbar schlechter, Ziel 90 %. Bei gleichmäßig relevantem
Material Belege aus Anfang, Mitte und Ende, letzte Stelle im letzten Zehntel.
Kapitel umstellen und die Auswahl zentraler Inhalte auf Positionsabhängigkeit
prüfen. Kosten und Gesamtzeit für kurze, mittlere und sehr lange Quellen messen.

### P5.4 – Kartenqualität und Quiz

- [ ] Genau einen Lerngegenstand je Karte abfragen. Doppelfragen aus
      Tabellenzeilen vermeiden. Fragen eigenständig verständlich formulieren.
      „Laut Quelle“ und ähnliche Floskeln als weiche Regel vermeiden, außer
      die Herkunft selbst ist Lerninhalt (aac23bc2).
- [ ] Bei allen erlaubten Formen geeignete Inhalte häufiger als Single
      Choice formulieren. Richtwert jede achte Karte, keine erzwungene Quote.
      Optionen eindeutig und plausibel halten, Lösung nicht verraten.
- [ ] PDF-Quiz nutzt die globale Lerninhaltsauswahl der Quellenkarten.
      Einzelne Zufallsstichprobe von 6.000 Zeichen ablösen. Bei Stapelquizzen
      Repräsentativität der Stichprobe über gewählte Stapel und Unterstapel
      prüfen.
- [ ] Schwellen, Intervalle und Grenzwerte eindeutig abfragen (5e00d9c1).
      Eigene Evalfälle dafür aufnehmen. Bei Single Choice genau eine
      richtige Antwort, keine überlappenden Antwortbereiche.

Nachweis: Bei ausreichendem Material genau 5, 10 und 20 Fragen. Bei PDFs
über 20.000 Zeichen mit gleichmäßig relevantem Material Fragen aus Anfang,
Mitte und Ende. Keine Dubletten, mehrdeutigen Schwellenfragen oder fehlerhaften
Single-Choice-Lösungen in den vorgesehenen Prüffällen.

### P5.5 – Prompts und Qualität der weiteren Funktionen

- [ ] Je Funktion zuerst die drei häufigsten Fehlerbilder im Trainingsteil
      bestimmen. Nur belegte Schwächen gezielt bearbeiten. Zusätzlich bei
      jeder Modellrunde überflüssige oder doppelte Promptregeln einzeln
      kürzen und mit `--simplify` prüfen. Qualität, kritische Fallen und
      Tokenersparnis ausweisen. Datenschutz, Sicherheitsregeln und
      Vertragsprüfungen bleiben verbindlich.
- [ ] Frage/Antwort-Varianten auf fachliche Gleichwertigkeit, Richtung,
      Verneinung, Reihenfolge, Voraussetzungen und berechtigte Ablehnungen
      optimieren. Bei Lückentext Natürlichkeit, gleiche Schwierigkeit und
      unverratene Lösung prüfen. Bei Auswahlvarianten aktuellen Vertrag,
      Bedeutung und Wahrheitswert jeder Option, Verneinungen und Schwellen
      nachmessen.
- [ ] Zusammenfassungen auf Belegtreue, Verständlichkeit, Vollständigkeit
      und Erkennung widersprüchlicher Aussagen optimieren. KI hilft auf
      fachliche Korrektheit, notwendige Korrektur falscher Ausgangskarten
      und sichere Verarbeitung fremder Anweisungen prüfen.

Ziele gemäß KI-Eval: Varianten mindestens 95 %, KI hilft und Zusammenfassung
mindestens 90 %. Keine kritischen Variantenfehler in mindestens 40
Fallenantworten je Kartenart. H2 höchstens zwei Fehler je 100 Antworten,
H6 keine Fehler in mindestens 40 Fallenantworten. Z6 mindestens 98 % und
alle eingebauten Widersprüche erkannt.

### P5.6 – Abschluss und Abnahme

- [ ] Vorläufige Übernahmen durch Sammelprüfung bestätigen oder zurücknehmen.
      Für jeden finalen Anfragetyp vollständige Rückhaltmessung mit dem
      produktiven Vertrag durchführen. Ausgangs- und Endstand mit Hauptwert,
      kritischen Kriterien, Fallzahlen, Kosten und echter Laufzeit vergleichen.
- [ ] Reale lange Dokumente und importierte reife Stapel lokal prüfen.
      Keine echten Nutzerinhalte versionieren. Varianten vom Import bis
      zur Anzeige und Speicherung einer Bewertung mit Variante nachweisen.
- [ ] Verbleibende Zielverfehlungen mit Ursache und bewusster Entscheidung
      dokumentieren. Keine stillschweigende Absenkung der Qualitätsziele.

## Community-Modus

Geteilte Stapel per Link, entschieden am 2026-12-04. Stapel sind privat,
bis ihr Besitzer sie veröffentlicht; Lernstand, Lerneinstellungen und
Lerndaten anderer bleiben unsichtbar. Übernommene Inhalte folgen dem
Reimport-Vertrag. Bewusst nicht: Katalog und Suche, Bewertungen, Profile,
Ranglisten, Admin-Oberfläche, Weiterveröffentlichen übernommener Stapel,
Zusammenarbeit; Zusammenfassungen, Mindmaps und Quizze werden nicht geteilt
(eventuell später als Premium-Funktion).

- [ ] **K1 – Veröffentlichen:** Eine ADR löst „Stapel sind privat“ aus
      ADR-001 ab. Jeder Stapel mit Teilbaum wird als unveränderlicher
      Schnappschuss veröffentlicht: Inhalte, Medien, Tags ohne `marked`,
      `leech` und Flaggen, KI-Varianten nur als Text. Der Autor bestätigt
      seine Rechte und gibt optional einen Anzeigenamen an (keine E-Mail,
      keine Profilseite). Neue Versionen entstehen nur bewusst; der Stapel
      zeigt unveröffentlichte Änderungen. Jeder mit dem Link kann übernehmen.
      Ein erneuerter Link macht nur den alten ungültig; Zurückziehen beendet
      zusätzlich die Updates. Bestehende Kopien bleiben in beiden Fällen.
      Der Autor sieht nur die Zahl der Übernahmen.
      Die Sichtbarkeit ist im Modell angelegt, damit ein Katalog später nur
      eine weitere Stufe ist. Nachweis: RLS-Tests, dass ohne Link nichts und
      mit Link nur der Schnappschuss lesbar ist und kein Lernstand darin
      liegt.
- [ ] **K2 – Vorschau und Übernahme:** Die Vorschau zeigt ohne Konto Titel,
      Anzeigename, Kartenzahl und einige Beispielkarten. Übernommen wird nach
      der Anmeldung als neuer Hauptstapel über `coreModel`; jede Notiz kennt
      ihre Herkunft (Veröffentlichung, Notiz-Kennung), Medien werden in den
      Kontospeicher kopiert. Derselbe Link führt erneut zum vorhandenen
      Stapel und bietet wieder Folgen an. Meldeformular auf der Vorschau
      (Art. 16 DSA): Meldung in eine Tabelle und per Mail an den Betreiber;
      Sperre per Skript mit Runbook in [`operations.md`](operations.md),
      Kopien bleiben. Nachweis: E2E Veröffentlichen und Übernehmen mit
      zweitem Konto, offline lernbar, Medien vorhanden.
- [ ] **K3 – Updates:** Neue Versionen kommen automatisch an, mit Hinweis
      auf korrigierte, neue und entfernte Inhalte; Folgen ist je Stapel
      abschaltbar, verpasste Versionen kommen beim erneuten Folgen.
      Unbearbeitete Inhalte übernehmen die Version; bearbeitete Inhalte,
      Lernstand, Aussetzung, Markierung und Stapelplatz bleiben. Vom Autor
      entfernte Inhalte bleiben lernbar, werden gekennzeichnet und lassen
      sich gesammelt löschen; vom Empfänger gelöschte kommen nie zurück.
      Varianten folgen dem Autor, außer selbst erzeugte oder bearbeitete.
      Nachweis: Modultests je Regel und ein E2E über zwei Versionen.

## Später

### KI

- DOCX und PPTX als Quellen für Karten aus einer Quelle (ZIP und XML, ohne neue Abhängigkeit über
  `zipReader.ts` prüfen; Beleg je Folie oder Abschnitt).
- Bilder als Quelle für Karten aus einer Quelle (teurer, eigener Hillclimb); braucht eine Ergänzung
  von ADR-011 (Agenda 3.3, 3.5).
- KI-Kontingente je Nutzer im Zusammenspiel mit Bezahlstufen bzw.
  Abonnements (Umfang je Stufe, Credits, Abrechnung nach Kosten).

### Lernen und Planung

- Persönliche FSRS-Parameter je Stapelprofil, nur wenn sie den eigenen
  Verlauf messbar besser vorhersagen (ADR-044; Ausarbeitung in Commit
  `4dd2af7`).
- Quizplanung im Prüfungsplaner (ADR-042); Entwurf in Commit `71a7892`
  (`codex/klausurplaner-design`).
- Quiz-Feinschliff: Die Erstellung läuft weiter, wenn man Reiter oder Ansicht
  verlässt (heute bricht sie ab); Ablauf und Auswertung füllen wie die übrigen
  Stapelreiter die Breite, auf dem Telefon bleibt es kompakt.
- Simulator für das ganze Konto entfernen; stattdessen eine selbst klickbare
  Simulationskette je Karte für alle, Vorbild Flashka recherchieren (6.1).
- Tageszahlen der Lernsitzung nach einem mitten in der Sitzung geänderten
  Tageslimit neu aus den lokalen Stapelzählungen laden (heute Stand beim Start).
- Semantische Themenzuordnung in ungegliederten Stapeln, ohne Lernstände zu
  ändern; ein Lösungsweg über Tags ist `Treffer lernen` der Kartenverwaltung.
- Kopf der Lernsitzung fertigstellen: Anki-Kopf recherchieren, „Letzte
  Bewertung zurücknehmen“ (heute Strg+Z) als Knopf im Kopf, Telefon und Desktop.

### Kartenverwaltung

- Rest der Revisionskaskade, ungemessen: Verdrahtungen wählen `snapshot.state` statt `state?.decks`, je Stapelzeile ein
  `ResizeObserver` ohne `content-visibility`, Import- und Variantenfortschritt als State in `AppContent`.
- Gliederung nach Tags als aufklappbarer Tag-Baum in einer Seitenleiste, wie
  in Anki (Agenda 5.7).
- Massenaktionen schneller: 1.000 Karten lokal in höchstens 1 s statt 2 bis 4 s.
  Weniger Katalogindizes reichen nicht (auch ohne Index über 1 s); Hebel sind
  weniger Stores je Aktion und Katalogzeilen nur bei geänderten Feldern schreiben.

### Anki-Austausch

- Stapel-Export als `.apkg`. Dabei `marked`, `leech` und Flaggen
  zurückschreiben, `importedTags` und Anki-Rohtexte nutzen.
- Aus `.colpkg` zusätzlich Flaggennamen und Einklappzustand der Tags
  übernehmen; der Import selbst steht.
- AnkiHub-Schutz-Tags (`AnkiHub_Protect::Feld`) als Feldschutz beim Reimport
  auswerten.
- `furigana`/`kana`/`kanji` erst bei der Darstellung anwenden statt beim
  Import in den Inhalt zu schreiben; heute geht die Lesehilfe im Inhalt auf.
- Eine Vorderseite nur aus `{{type:Feld}}` ergibt heute keine Karte; Anki
  fragt dann nur nach der Eingabe.
- Inhaltsform importierter Inhalte wechseln, als Umwandlung in einen eigenen
  Inhalt.
- Feldeigenschaften aus Notiztypen: Schreibrichtung rechts nach links,
  Schriftart, Ausschluss von der Suche.

### Plattform

- Native App nach ADR-036.
- Serverseitiger APKG-Import, falls Import auf Mobilgeräten nötig wird.
- AMBOSS-Tooltips und das Nachschlagen markierten Texts (entfällt mit Paket 6
  der Feedback-Runde) nur über eine offizielle Kooperation oder API; Links im
  Karteninhalt bleiben.
- Community nach K3: öffentlicher Katalog als weitere Sichtbarkeitsstufe mit
  Suche und Moderation; Änderungsvorschläge an den Autor.
- Systembenachrichtigungen: Ende des Lerntimers bei verdecktem Tab, später
  Lernerinnerungen per Push.
- Zahl fälliger Karten am Symbol der installierten App (`setAppBadge`).
- Bildschirm wach halten, solange Lerntimer oder Pomodoro laufen (Wake Lock).
- Eigener Eintrag „App installieren“ in den Einstellungen statt nur des
  Browserhinweises (`beforeinstallprompt`).
- Replik-Kern auf Katalog-Snapshot-Segmente ohne Kartenzeilen umbauen: im
  Spike Erstabgleich ×31, mit Kartenzeilen nur ×1,9–3,9 (ADR-034).
- Mehrere Tabs desselben Kontos über Web Locks abstimmen; heute gewinnt beim
  Sync der zuletzt schreibende Tab.

### Oberfläche

- Feedback: Bild der Boxen oder Hillclimb am Schnappschuss nur, wenn ein Agent
  an echten Meldungen die Ursache nicht erkennt.
- Bild einer eigenen Bildverdeckung im Karteneditor austauschen.
- Eigene Bedienung für Audio und Video in Karten; heute die nativen
  Bedienelemente im skriptlosen Kartenframe, ein Player müsste außerhalb liegen.
