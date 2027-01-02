# Onboarding-Entwurf

Klickbarer Entwurf des Onboardings für Handy und Laptop. Ausgangsstand ist Noemis `onboarding-final-1.html`; der erste Commit dieses Ordners baut diese Datei bis auf Zeilenenden identisch nach.

`node entwuerfe/onboarding/build.mjs <Zieldatei>` erzeugt eine einzelne HTML-Datei zum Ansehen.

Mit `VITE_ENABLE_ONBOARDING=true` zeigt die App dieselben Seiten vor der ersten Anmeldung. `onboardingViews` in `apps/web/vite.config.ts` baut sie ein, `OnboardingScreen.tsx` reicht die Konto-Aktionen über `coreActions` herein. Google und Apple bleiben dort verborgen.

| Dateien | Inhalt |
| --- | --- |
| `fragen.js` | Alle Fragen, Antworten, Beispielkarten und Quizfragen |
| `bausteine.js` | Konto, E-Mail bestätigen, Willkommen samt Anki-Import, Tarife, gemeinsame Seitenteile und die Verbindung zur App |
| `tour.js`, `tour.css` | „Dein Stapel kann noch mehr“: Tabs, Quiz und Prüfungsplan |
| `ansichten.js` | Übrige nachgebaute CoRe-Ansichten |
| `unterwegs-*.js`, `reise.js`, `buehne.js` | Seitenfolge, Übergänge und Bedienung |
| `figuren.js`, `bewegung.js`, `personen.js`, `campus.js`, `dinge.js` | Zeichnungen und Bewegung |
| `ansicht*.css`, `masse-*.js`, `start-*.js` | Gestaltung und Maße, je Gerät |
| `seite.*`, `pfad.js` | Ansichtsseite und Klickpfad |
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
| Prüfungsplan | „Plan einrichten“ in Hellblau, wächst mit der Breite, Plus und Minus ohne Rand |
| Preise | Plus 5 €, Pro 8 €, jeweils pro Monat, rechts im Tarif, nicht beim Account; bleiben in der Testphase sichtbar, obwohl noch nichts bezahlt wird |
| Textmarker an den Tarifen | gerade Kante, Blau, Grün und Orange |
| Ladebildschirm und Startmenü | drei Zeilen mit CoRe, drei farbige Flächen; beides gilt für die ganze App |
| Karten | je Fach aus drei Vorschlägen von fünf Stimmen gewählt |
| Anki-Datei | Import auf „Willkommen“ mit den Voreinstellungen, danach direkt lernen |
| Import läuft | im Onboarding Zeile mit Balken, im normalen Import wie bisher |
| Import fertig | Haken und Überschrift in einer Zeile, im Onboarding und im normalen Import |
| Import ist freiwillig | steht im Satz darüber, zwei gleich große Knöpfe, keine Ablagefläche; ablegen geht überall auf der Seite |
| Schrift auf den Karten | Frage und Antwort 26 px, auf dem Handy muss die aufgedeckte Karte 2 ohne Scrollen passen |
| Tarife | Kästen enden nach dem letzten Eintrag, das Blatt ist nur so hoch wie sein Inhalt |
| Haken | in der ganzen App ohne Kreis, auch im Quiz des Onboardings |
| Ende der Probezeit | „Du entscheidest“ ohne weiteren Satz |
