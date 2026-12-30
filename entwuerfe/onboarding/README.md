# Onboarding-Entwurf

Klickbarer Entwurf des Onboardings für Handy und Laptop. Ausgangsstand ist Noemis `onboarding-final-1.html`; der erste Commit dieses Ordners baut diese Datei bis auf Zeilenenden identisch nach.

`node entwuerfe/onboarding/build.mjs <Zieldatei>` erzeugt eine einzelne HTML-Datei zum Ansehen und Entscheiden.

Mit `VITE_ENABLE_ONBOARDING=true` zeigt die App dieselben Seiten vor der ersten Anmeldung. `onboardingViews` in `apps/web/vite.config.ts` baut sie ein, `OnboardingScreen.tsx` reicht die Konto-Aktionen über `coreActions` herein. Google und Apple bleiben dort verborgen.

| Dateien | Inhalt |
| --- | --- |
| `fragen.js` | Alle Fragen, Antworten, Beispielkarten und Quizfragen |
| `bausteine.js` | Konto, E-Mail bestätigen, Willkommen, Tarife, gemeinsame Seitenteile und die Verbindung zur App |
| `tour.js`, `tour.css` | „Dein Stapel kann noch mehr“: Tabs, Quiz und die vier Fassungen des Prüfungsplans |
| `ansichten.js` | Übrige nachgebaute CoRe-Ansichten |
| `unterwegs-*.js`, `reise.js`, `buehne.js` | Seitenfolge, Übergänge und Bedienung |
| `figuren.js`, `bewegung.js`, `personen.js`, `campus.js`, `dinge.js` | Zeichnungen und Bewegung |
| `ansicht*.css`, `masse-*.js`, `start-*.js` | Gestaltung und Maße, je Gerät |
| `seite.*`, `pfad.js` | Vergleichsseite mit Auswahl und Klickpfad |
| `bilder.json`, `heute-*.webp` | Aufnahmen der Startseite aus der App |

## Entscheidungen

| Thema | Stand |
| --- | --- |
| Plus und Minus beim Semester | ohne Rand |
| Campus und Figur | Original |
| Tabs, Quiz und Links | wie in der App |
| Testphase im Plan | drei Zeilen |
| „Kam dir das bekannt vor?“ | gelb |
| Farben | ein Ton je Seite, die CoRe-Farben (H5) sind entfallen |
| Prüfungsplan | offen: Fassung A bis D |
| Preis von Pro und von Plus nach der Testphase | offen |
