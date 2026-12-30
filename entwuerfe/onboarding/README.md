# Onboarding-Entwurf

Klickbarer Entwurf des Onboardings für Handy und Laptop, eigenständig und ohne Verbindung zur App. Ausgangsstand ist Noemis `onboarding-final-1.html`; der erste Commit dieses Ordners baut diese Datei bis auf Zeilenenden identisch nach.

`node entwuerfe/onboarding/build.mjs <Zieldatei>` erzeugt eine einzelne HTML-Datei.

| Dateien | Inhalt |
| --- | --- |
| `fragen.js` | Alle Fragen, Antworten, Beispielkarten und Quizfragen |
| `bausteine.js` | Konto, Pläne, Tour und gemeinsame Seitenteile |
| `ansichten.js`, `modus.js` | Nachgebaute CoRe-Ansichten |
| `unterwegs-*.js`, `reise.js`, `buehne.js` | Seitenfolge, Übergänge und Bedienung |
| `figuren.js`, `bewegung.js`, `personen.js`, `campus.js`, `dinge.js` | Zeichnungen und Bewegung |
| `ansicht*.css`, `masse-*.js`, `start-*.js` | Gestaltung und Maße, je Gerät |
| `seite.*`, `pfad.js`, `links-*.webp` | Vergleichsseite mit Auswahl und Klickpfad |

## Entscheidungen

| Thema | Stand |
| --- | --- |
| Plus und Minus beim Semester | ohne Rand |
| Reiter bei „Dein Stapel kann noch mehr“ | Text mit Linie |
| Testphase im Plan | drei Zeilen |
| „Kam dir das bekannt vor?“ | gelb |
| Farben | ein Ton je Seite, die CoRe-Farben (H5) sind entfallen |
| Links | offen: ohne Linie wie in CoRe oder mit Linie |
