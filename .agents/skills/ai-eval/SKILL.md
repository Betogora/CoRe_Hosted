---
name: ai-eval
description: Führt einen Lauf des KI-Evals aus – Antworten erzeugen, Richtertabelle bewerten lassen, auswerten und ins Ledger eintragen. Verwenden, wenn ein KI-Prompt gemessen, eine Baseline erhoben, eine Hillclimb-Runde ausgewertet oder der Richter kalibriert werden soll.
---

# KI-Eval

Ablage und Ledger-Format stehen in `docs/ai-eval.md`, die Regeln in ADR-049. Jeder Schritt ist ein Befehl; denke dir keine Zwischenschritte aus und ändere keine Dateien im Datenordner (`CORE_AI_EVAL_DIR`, sonst `output/ai-eval/`) von Hand, außer Kandidatendateien.

Der Lauf kostet Geld. Nenne vor jedem `generate` ohne `--dry` Anfragetyp, Fallzahl, Wiederholungen und erwartete Kosten. Solange das Limit des Schlüssels reicht, braucht ein Lauf keine Einzelfreigabe; hält es an (`provider_budget_exhausted`), frag den Nutzer, ob er es erhöht.

## Ein Lauf

`<typ>` ist ein Anfragetyp aus `npm run ai-eval` (ohne Argumente), `<name>` ein Laufname aus Kleinbuchstaben, Ziffern, Punkt und Bindestrich, üblich `<datum>-<promptversion>` oder `<datum>-<kandidat>`.

1. `npm run ai-eval -- cases <typ>` – schreibt die Aufteilung neuer Fälle fest und zeigt die Fallzahlen.
2. `npm run ai-eval -- generate <typ> --run <name>` – erzeugt die Antworten auf dem Entscheidungsteil (`dev`), höchstens für `--budget` USD (Vorgabe 1). Meldet der Befehl offene Antworten, denselben Befehl wiederholen; vorhandene Antworten bleiben.
3. `npm run ai-eval -- table <typ> --run <name> --judge <richtermodell>` – schreibt die Richterblöcke und nennt je Block den Auftrag. Antworten mit Urteil im Cache brauchen keinen Richter.
4. Je Vergleich ein festes starkes Richtermodell mit Versionsangabe verwenden. Bei einem Wechsel mit einer neu bewerteten Baseline beginnen. Je Block einen frischen, verblindeten Subagenten `eval-judge` mit genau dem genannten Auftrag „Bewerte `<Pfad>`.“ starten, höchstens sechs gleichzeitig. Gib ihnen keine weiteren Hinweise und bewerte nicht selbst.
5. `npm run ai-eval -- score <typ> --run <name> --judge <richtermodell>` – prüft Vollständigkeit, füllt den Urteilscache und zeigt den Bericht. Für den ersten Lauf eines Anfragetyps und für jeden Neustart der Reihe `--baseline` anhängen.
6. Dem Nutzer Hauptwert und Entscheidung nennen und die Datei `grenzfaelle.md`, die `score` nennt, als Link geben. Bei Läufen auf dem Entscheidungsteil oder dem Rückhalt liest du sie nicht selbst. Dann denselben Befehl mit `--record` (bei einer Runde mit `--change "<die eine Änderung in einem Satz>"`) und danach `npm run docs:build`.

Nennt `score` fehlende Blöcke, nur für diese den Richter erneut starten; `table` nicht erneut ausführen. Verweigert `--record` den Eintrag, die Meldung dem Nutzer nennen und nichts umgehen.

## Eine Runde

Eine Runde misst Kandidaten gegen den Bestand. Ein Kandidat ist eine Datei `<Datenordner>/<typ>/candidates/<name>.ts`, deren Standardexport `(payload, request) => payload` den gebauten Payload der Route ändert, ohne den Code der Route anzufassen; `request` ist die Anfrage an die Route (bei Karten aus einer Quelle die des Abschnitts):

```ts
export default (payload: any) => ({ ...payload, reasoning: { effort: "medium" } });
```

1. Fehler des Trainingsteils lesen (`generate … --split train` mit eigenem Laufnamen, dann `table`, `score` und `grenzfaelle.md` sowie die Antworten im Laufordner), die drei häufigsten Muster benennen. Ein Lauf auf dem Trainingsteil entscheidet nichts und kommt nicht ins Ledger.
2. Drei bis fünf Kandidaten schreiben, jeder mit genau einem Hebel gegen ein Muster, und am Trainingsteil mit `--candidate <name>` vorauswählen. Zu jedem die geänderten Trainingsantworten lesen: Ist das Fehlerbild behoben, ist etwas Neues kaputt?
3. Höchstens zwei Kandidaten am Entscheidungsteil messen (`generate … --candidate <name>`, `table`, `score --target <Kriterien oder Kategorien des Fehlerbilds>`; `--simplify` bei einer Kürzung oder niedrigerem Reasoning, `--coverage Q7` statt `--target` bei einer Änderung, die nur verschiebt, welche Stellen langer Quellen abgefragt werden). Bei Varianten und KI hilft danach `more` und erneut `table`, Richter und `score`. Antworten des Entscheidungsteils nicht lesen, nur Bericht und Kennzahlen.
4. Lautet die Entscheidung `rejected`, mit `--record --change "…"` eintragen und den Kandidaten liegen lassen. Lautet sie `accepted` oder `provisional`, den Kandidaten in die Route übernehmen, die Promptversion im Vertragsmodul erhöhen und erst dann `--record --change "…" --reason "<zwei Sätze aus Schritt 2>"`; `--record` prüft, dass der Code denselben Payload baut.
5. Nach höchstens drei vorläufigen Schritten den Code mit `generate … --repetitions 3` messen und mit `score --confirm --record` als Sammelprüfung auswerten. Verworfen heißt: die vorläufigen Schritte im Code zurücknehmen (neue Promptversion) und die mit dem stärksten Beleg als neue Kandidaten messen.

Den Rückhalt (`--split holdout`) misst du nur zur Baseline und am Ende einer Reihe ohne offene vorläufige Schritte, mit `--record`, und liest seine Antworten nicht.

Tabellen für den Nutzer zeigen je Zelle einen Wert: fett die Prozentzahl richtiger Antworten, dahinter „(x von n)“; Kosten und Latenz nur, wenn sie vom Bestand abweichen.

## Entscheidungsboard

Nur auf Wunsch des Nutzers, für Varianten und KI hilft. Es zeigt nur Trainingsfälle.

1. Je Anfragetyp einen Lauf auf dem Trainingsteil ohne Kandidat: `generate <typ> --run <datum>-train --split train`. Für den Vergleich mit dem Richter danach `table`, Richter und `score` ohne `--record`.
2. `npm run ai-eval -- board <name> --runs <typ>/<lauf>,<typ>/<lauf>` und dem Nutzer die genannte `board.html` geben. Er speichert sein Ergebnis auf der Seite.
3. `npm run ai-eval -- board-score <name> --file <ergebnis.json>` schreibt `auswertung.md`.
4. Einen Subagenten mit dem stärksten Modell `auswertung.md` und den Prompt der Route lesen lassen; er liefert nach dem Auftrag darin Fehlerbilder, Produktwünsche und Kandidatendateien. Produktwünsche entscheidet der Nutzer; die Kandidaten laufen als Runde ab Schritt 2 von „Eine Runde“.

## Kalibrierung des Richters

Nur auf Wunsch des Nutzers. Handurteile stehen in `fixtures/ai-eval/<typ>.labels.json`.

1. `npm run ai-eval -- calibration-table <typ>`
2. Je Block `eval-judge` mit dem genannten Auftrag starten.
3. `npm run ai-eval -- calibration-score <typ> --judge <richtermodell>` – zeigt Übereinstimmung, Kappa und jede Abweichung. Mit `--record` ins Ledger eintragen, sobald der Nutzer zustimmt.

## Trockenlauf

`generate … --dry` erzeugt nachgebildete Antworten ohne Schlüssel und Kosten; `score` wertet ihn ohne Richter aus. Ein Trockenlauf kommt nie ins Ledger.
