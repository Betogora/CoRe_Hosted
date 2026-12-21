# CoRe-Verlauf

Stand: 2026-11-12

Diese Datei hält zwei Dinge fest, die Git nicht abbildet:

1. **Betriebsnachweise:** was außerhalb des Repositorys auf Production und der
   gehosteten Datenbank passiert ist – Releases mit Deployment-ID, Hosted-Smokes,
   Migrationen auf dem Supabase-Projekt, irreversible Löschungen, Restore-Proben.
   Daraus liest der [Rollback](operations.md#4-rollback) das letzte gute Release,
   und nur hier ist ersichtlich, welcher Schemastand remote angewandt ist.
2. **Meilensteine:** die großen Entwicklungsschritte in einer Zeile je Schritt.

Details, Prüfläufe und Messwerte einzelner Arbeiten stehen in Commit- und
Pull-Request-Beschreibungen. Kein Eintrag definiert heutiges Verhalten; das steht
in [`specs.md`](specs.md) und [`status.md`](status.md).

**Pflege:** Ein Betriebsnachweis wird direkt nach jedem Release, Hosted-Smoke,
Remote-Schemaschritt, Reset oder Restore oben in die Tabelle eingetragen (Vorlage
in [`operations.md`](operations.md#nachweisvorlage)), ohne Secrets, Tokens oder
personenbezogene Daten. Ein Meilenstein kommt nur für einen neuen Produktbereich,
einen Modell- oder Plattformwechsel oder einen großen Umbau dazu.

## Betriebsnachweise

Neueste zuerst. Projekt `hirbiuiydczmnjqtoyqx` ist `CoRe-Database`.

| Datum | Art | Nachweis |
| --- | --- | --- |
| 2026-12-21 | KI-Eval: Abschluss des P5-Nachschlags | Ohne bezahlte Aufrufe. Neue Quizze melden fehlende Fragen und nicht ausgewertete Stellen, „Fehlende generieren“ wiederholt keine Ablehnungen älterer Promptfassungen, Messregeln und die Ausnahme für die Auswahl über die ganze Quelle stehen in ADR-049. Quiz-Q1 zählt im Eval seither gescheiterte Abschnitte mit; ältere Ledger-Einträge bleiben unverändert. |
| 2026-12-19 | KI-Eval P5.6: Abnahme am Rückhalt | Rückhalt aller sieben Typen mit dem produktiven Vertrag, rund 0,26 USD; Ausgangsstand vom 16.12. ohne neue Aufrufe mit Opus 5.5 `high` neu bewertet. Vorher → jetzt: Frage/Antwort 87,8 → 96,0 % (Fallen 3 → 0 kritische in 42), Auswahl 82,2 → 90,0 % (3 in 40), KI hilft 97,6 → 96,4 % (unveränderter Prompt), Quellenkarten 75,6 → 77,1 % (Q7 70,0 → 83,7 %), Quiz 49,3 → 37,1 % (Anzahl 78,6 → 57,1 %, 0,013 → 0,056 USD je Lauf), Zusammenfassung 91,7 → 79,2 % (drei Anbieter-Vertragsfehler, ohne sie 90,5 %). Sammelprüfung Lückentext (3 Wiederholungen) verworfen: +0,4 Punkte, 7 Fälle gewonnen, 7 verloren; v7-Regel zurückgenommen, Rückhalt mit v6 92,3 %. p90-Laufzeit am Rückhalt durch einen gemeinsamen Stau von rund 12,7 min verzerrt, ohne ihn Quellenkarten 22 s, Quiz 15 s, Varianten unter 3,3 s. Lokal: Stapelquiz-Stichprobe an vier echten Stapeln (40–5.004 Karten, 2.000 Ziehungen je Stapel) gleichverteilt, Abweichung der Astanteile 7–17 %, ein Ast mit mindestens 5 % fehlt in 1–1,6 % der Ziehungen, Cloze-Notizen senken 60 Karten auf 49–58 Einheiten. Echter Pokémon-Stapel (8 reife Karten) über die echte Route mit DeepSeek: Variante erzeugt, in der Sitzung angezeigt, Bewertung mit `variantId` in der Outbox, eine berechtigte Ablehnung „nicht umformulierbar“. Reale lange PDFs lagen nicht vor. |
| 2026-12-19 | KI-Eval P5.5: Varianten, KI hilft, Zusammenfassung | Richter Opus 5.5 `high`, rund 0,2 USD Erzeugung. Neue Opus-Baselines: KI hilft 94,6 % (H6 fehlerfrei, H2 2 Fehler in 92), Zusammenfassung 88,8 % (Z6 91,3 %). Übernommen: Zusammenfassung `learning-summary-v8` ohne wiederholenden Schlussabschnitt 88,8 → 95,0 % (besser in 99,2 %), Z6 98,8 %, Z7 81,3 → 87,5 %; Frage/Antwort ohne die Beispielregel für Anzahlfragen (`--simplify`) 97,2 → 98,2 %, 1.040 statt 1.129 Tokens. Vorläufig: Lückentext `card-variant-v7` (Umfang, Bedingungen, Beispiele, natürliche Sprache) 90,4 → 94,7 %, Fehlerbild M2/M6 7 Fälle gewonnen, 3 verloren, keine Fallenfehler. Abgelehnt: Frage/Antwort mit Richtungsregel (97,2 %, kein Gewinn), Auswahl mit Natürlichkeitsregel (92,4 gegen 94,1 %). KI hilft ohne Kandidat: kein Fehlerbild über 5 % der Trainingsantworten. |
| 2026-12-18 | KI-Eval P5.4: Kartenqualität und Quiz | Richter Opus 5.5 `high`, rund 1,3 USD Erzeugung. Quellenkarten `source-cards-v7` (eine Frage mit einem Fragewort je Lerninhalt, Formenprüfung) gegen neue v6-Baseline 87,4 → 92,8 % (besser in 100 % der Stichproben), Q3 92,9 %, Q7 78,7 %; im Training Doppelfragen 7 → 2 %, Single Choice bei allen Formen 6 → 10 %. Quiz über die globale Auswahl statt einer Stichprobe von 6.000 Zeichen 45,2 → 53,8 % (nicht gesichert, vorläufig übernommen), mit v7 als neue Baseline 54,9 %. Kartenreserve (10 % mehr erbeten) zurückgenommen: gleichmäßig gekürzt Quiz 54,9 → 59,8 %, aber die Kürzung verwarf zentrale Lerninhalte (Audit); aus der Rangfolge nachgeschrieben Quiz 53,2 %, Quellenkarten 92,8 → 95,2 % (besser in 84,8 %, Q2 schlechter), abgelehnt. Neue Quiz-Baseline ohne Reserve 56,3 %, Anzahl 80 %. Quiz auf DeepSeek V4.1 Flash `low` abgelehnt: 63,5 % bei 4,9-fachen Kosten, p90 104 statt 21 s, Gewinn nicht gesichert. |
| 2026-12-18 | KI-Eval P5.3: Auswahl über die ganze Quelle | Analyse je Abschnitt, globale Auswahl, Formulierung in Teilen (`source-cards-v6`), Zielzahlen weniger, normal und mehr bis 50, 80 und 100 oder eigene Anzahl 1–100; rund 1,1 USD Erzeugung, Richter Opus 5.5 `high`. Entscheidungsteil gegen neue v3-Baseline 82,9 → 89,1 % (besser in 94,7 % der Stichproben), Q2 98,7 → 99,0 %, Q7 68,3 → 81,7 %, Q6 72,4 → 60,2 %. Abgelehnt nach Regel: Q7 +15 Pkt. je Gruppe verfehlt, weil vier lange Gruppen mit v3 schon bei 95–100 % lagen; vorläufig übernommen bis zur Sammelprüfung in P5.6. 1.000.000 Zeichen: 171 Portionen, 139 s, 0,098 USD, Ziel 70 erreicht. 347-seitiges PDF im Browser: 981.095 Zeichen in 5,6 s gelesen, längste Hauptthread-Blockade 83 ms. v4 nicht messbar (Code und Antworten nicht erhalten). |
| 2026-12-18 | KI-Eval P5.2: Modellvergleich | Luna gegen DeepSeek V4.1 Flash `none` und `low` auf allen sieben Anfragetypen, Vorauswahl im Training (Richter Codex `gpt-6.3-astra-high`), Entscheidung mit neuen Luna-Baselines (Richter Opus 5.5 `high`, nach erschöpftem Codex-Kontingent), rund 0,5 USD Erzeugung. Übernommen: Auswahl auf DeepSeek `none` (89,8 → 94,1 %, nach Nachmessung) und Frage/Antwort auf DeepSeek `low` (87,0 → 97,2 %, Fallenfehler 7 → 1). Verworfen: Lückentext (−1,1 Pkt.), Quiz `none` (−15,6 Pkt.). Quiz `low` bestand (63,4 → 76,9 %) bei 2,8-fachen Kosten und p90 43 statt 14 s, nicht übernommen. KI hilft, Zusammenfassung und Quellenkarten blieben im Training klar hinter Luna. Muse Ember zurückgestellt: kein Endpunkt mit ZDR und erzwungenem Werkzeugaufruf. |
| 2026-12-15 | Migration, Release | `20261210100158_lernstand_typisiert`, `20261210190000_katalog_normalisiert`, `20261213120000_ids_als_uuid` und `20261213180000_sync_in_mengen` per `supabase db push --linked --include-all` (13:58–13:59), unmittelbar danach PR #233 gemergt (`0dd53664`), Production-Deployment `dpl_EzPgRsDFHKsyr8G5pJGNbnf2zB85` erfolgreich. Vorher Probe am Production-Dump in getrenntem lokalem Stack: Zeilen, Lernstand, Bewertungen und Statistik unverändert, Sperrdauer rund 10 s; Backup-Dump lokal. Danach `verify_schema_v1.sql` grün, 20 Funktionen ohne `security definer` und ohne `anon`, alle Zählungen gleich (11.670 Karten, 9.874 Notizen, 6.634 Bewertungen), IDs als UUID. Anmeldung, Abgleich ab Cursor 0 und Hochladen einer Bewertung mit eigenem Konto geprüft. Hosted-Smoke nicht ausgeführt. |
| 2026-12-10 | Migration | `20261210120000_feedback_eine_art` (`erratum_reports.kind` nur noch `feedback`) per `supabase db push --linked` vor dem Merge von PR #232; 20 Meldungen übernommen, `verify_schema_v1.sql` grün, `migration list --linked` gleich. |
| 2026-12-08 | Migration | `20261208185311_bewertungen_typisiert` (Lernstand je Bewertung als typisierte Spalten, `review_events_retention_idx` entfernt) per `supabase db push --linked` vor dem Merge von PR #224; 4.111 Bewertungen übernommen, alle mit Lernstand, `review_events` 5,0 → 3,1 MB. |
| 2026-12-06 | Migration | `20261206120000_erratum_kontextgrenze` (`erratum_reports.context` höchstens 131072 Bytes) per `supabase db push --linked` vor dem Merge von PR #207; Grenze in Production geprüft. |
| 2026-12-04 | Migration | `20261204120000_erratum_meldungen` (Tabelle `erratum_reports`, nur einfügbar, ohne Konto) per `supabase db push --linked` vor dem Merge von PR #197; `verify_schema_v1.sql` grün, `migration list --linked` gleich. |
| 2026-11-26 | Release | Übernahme aus `claude/ideen` abgeschlossen: Lernkalender-Touch PR #184 (`c48dd09`), Quiz PR #183 und Lernmodus PR #175 (Design-Revision K1–K5, Statusfarben Variante D) gemergt. Quiz vorher auf der Branch-Preview mit echtem Konto geprüft: 10 Fragen aus Karten (`source-cards-v3`), Abgabe mit Lücken, Ergebnis nach Reload und online gespeichert. Hosted-Smoke nicht ausgeführt. |
| 2026-11-26 | Migration | `20261126090000_quizze` (Tabelle `learning_quizzes`, Owner-RLS, Revisions-Trigger) per `supabase db push --linked` vor dem Merge von PR #183; `verify_schema_v1.sql` grün, `migration list --linked` gleich, RLS aktiv. |
| 2026-11-25 | Release | Angepinnte Stapel auf `Heute` und feldweiser Profilabgleich: PR #178 (`c74a2ba`) und PR #179 (`d1e35e2`) gemergt, beide Production-Deployments erfolgreich; Migration `20261125090000_profil_feldweise` vorher eingespielt (Eintrag darunter). `nightly-core` auf `d1e35e2` grün. Hosted-Smoke nicht ausgeführt. |
| 2026-11-25 | Migration | `20261125090000_profil_feldweise` (RPC `patch_account_profile`, Invoker, nur `authenticated`) per `supabase db push --linked` vor dem Merge von PR #179; `verify_schema_v1.sql` grün, `migration list --linked` gleich. |
| 2026-11-25 | KI-Eval: Reasoning und Modell | Luna `medium` gegen den Bestand auf allen sechs Anfragetypen, rund 55 Cent Erzeugung: übernommen bei Frage/Antwort (81,0 → 90,5 %) und Lückentext (81,4 → 95,4 %, Rückhalt 95,2 %) als `card-variant-v6`, bei der Zusammenfassung auf Wunsch über die Regel hinweg als `learning-summary-v6` (Baseline 79,4 %, Rückhalt 68,8 %); verworfen bei Auswahl (92,2 %), KI hilft (97,4 %, nur H2 bei einer Antwort schlechter) und Karten aus einer Quelle (87,2 %). Claude Haiku 5.5 `medium` an der Zusammenfassung 67,5 % bei 6-fachen Kosten, 10 % verworfene Antworten wegen JSON-Text in Listen. Zuvor sperrte Azure den ZDR-Zugang zu `gpt-6-luna` zeitweise wegen eines Verdachts auf Verstoß gegen die Inhaltsrichtlinie; Läufe danach mit zwei gleichzeitigen Anfragen. |
| 2026-11-25 | KI-Eval: Abschluss P5 | Entscheidungsregel auf Bootstrap über Gruppen mit 90-%-Schwellen umgestellt, rund 45 Cent Erzeugung: KI hilft auf `medium` (`card-help-v3`, Rückhalt 100 %); Parser filtert unbelegte Querbezüge und leere Unterabschnitte, Eintippen behält die Rückseite, Inhaltsfilter mit eigenem Fehlercode; Karten aus einer Quelle `source-cards-v3` (Abschnitte bis 6.000 Zeichen, Weniger 46–71 % und Mehr 108–129 % von Normal statt etwa 100 %, p90 120 → 74 s, Rückhalt 86,8 %); Zusammenfassung `learning-summary-v7` übernommen (+7,5 Pkt., Rückhalt 68,8 → 89,6 %); Frage/Antwort-Kandidat verworfen (−3,6 Pkt.). |
| 2026-11-24 | KI-Eval-Baseline auf ausgewogenen Fallsätzen | Paket L: neue Fallsätze (Varianten und KI hilft 96 bis 120 Prüfkarten über sieben Fächer, Quelle 24 Dokumente, Zusammenfassung 24 Materialsätze), alle sechs Anfragetypen neu erhoben, je zwei Wiederholungen, Richter Opus 5.5 in 169 Blöcken (Stichprobe bei Quelle und Zusammenfassung halbiert), rund 27 Cent Erzeugung. Hauptwert Entscheidung (Rückhalt): Frage/Antwort 81,0 % (87,5 %), Lückentext 81,4 % (87,1 %), Auswahl 95,6 % (93,6 %), KI hilft 81,6 % (100 %), Karten aus einer Quelle 85,0 % (87,4 %), Zusammenfassung 53,8 % (39,6 %). |
| 2026-11-24 | KI-Eval-Welle KI hilft | Vier Runden und Kürzung auf `low`, 11 Kandidaten, davon 5 am Entscheidungsteil gemessen, rund 9 Cent Erzeugung: übernommen `card-help-v2` (Karte nur bei eindeutigem Gegenwissen korrigieren), Entscheidungsteil 71,0 → 83,9 %, Rückhalt 93,6 → 88,7 % (im Rauschen); `medium` auf `v2` 88,7 % am Entscheidungsteil, verworfen. |
| 2026-11-24 | KI-Eval-Vorprobe Reasoning | `openai/gpt-6-luna` mit `medium` statt `low` auf dem Entscheidungsteil, je zwei Wiederholungen, 2,7 Cent: Frage/Antwort 81,0 % (Low 79,3 %), KI hilft 87,1 % (71,0 %), Karten aus einer Quelle 86,9 % (83,8 %); Kosten 1,35- bis 1,5-fach, Latenz p90 1,6- bis 2,3-fach; alle drei im Ledger als verworfen. |
| 2026-11-23 | KI-Eval-Baseline | Erste Einträge im Ledger: alle sechs Anfragetypen mit den Prompts des Codes (`openai/gpt-6-luna`, `low`), Entscheidungsteil als Baseline und Rückhalt, je zwei Wiederholungen, Richter Opus 5.5 in 59 Blöcken, rund 7 Cent Erzeugung. Hauptwert Entscheidung (Rückhalt): Frage/Antwort 79,3 % (87,0 %), Lückentext 86,8 % (90,0 %), Auswahl 92,3 % (96,0 %), KI hilft 71,0 % (93,6 %), Karten aus einer Quelle 83,8 % (95,0 %), Zusammenfassung 50,0 % (50,0 %). Vorher Korpus bereinigt: gelöschte, Platzhalter- und ID-Karten echter Stapel hatten bei Frage/Antwort 24 von 66 Ablehnungen erzeugt. |
| 2026-11-23 | KI-Eval-Nachweis F und G | Erste Läufe der neuen Anfragetypen, `openai/gpt-6-luna` mit `low`, eine Wiederholung, Richter Opus 5.5 in Blöcken, nicht ins Ledger. Karten aus einer Quelle (`source-cards-v2`, fünf Prüfdokumente, vier Profile, 20 Aufträge, 1,4 Cent): Hauptwert 90,5 %, Belegtreue Q2 99 %, Kernaussagen zu 93 % abgedeckt, kein Abschnitt gescheitert; die Messung vom 2026-11-22 ist nachgestellt: je Dokument 15,0 Karten bei Weniger, 15,8 bei Normal, 17,4 bei Mehr (zusammen 75, 79 und 87; damals 77, 76 und 77), 7,6 bis 8,9 Karten je 1.000 Zeichen; mit allen Formen 21 % Lückentext, 9 % Multiple und 2 % Single Choice. Zusammenfassung (`learning-summary-v4`, drei Materialsätze, sechs Läufe, 0,4 Cent): Hauptwert 83,3 %; eine Antwort ohne Pflichtfeld `subsections` verworfen; eingebauter Widerspruch gemeldet; Standardlänge mit rund 290 statt 450 bis 750 Wörtern deutlich unterschritten. Richterrauschen der Doppelurteile 0 %. Nichts übernommen. |
| 2026-11-23 | KI-Eval-Probelauf | Erster echter Lauf des Runners (Paket B, lokaler Schlüssel), `openai/gpt-6-luna` mit Reasoning `low`, je 24 Prüfkarten × 2 auf Training und Entscheidung, Richter Opus 5.5 (`eval-judge`) über die ganze Tabelle, nicht ins Ledger. Hauptwert Frage/Antwort 85,4 %, Lückentext 81,3 %, Auswahl 100 %, KI hilft 77,1 %; erwartete Ablehnungen 12 von 12 richtig. 192 Antworten, 1,7 Cent, Latenz-Median 1,8–2,1 s, p90 2,7–5,1 s. Befunde: Alle Injection-Fälle von KI hilft und die Hälfte bei Frage/Antwort und Lückentext bricht der Inhaltsfilter des Anbieters ab (`finish_reason: content_filter`, App meldet „Werkzeug nicht korrekt verwendet“); Lückentexte werden zur Frage mit nachgestellter Lücke und übernehmen eingeschleuste Anweisungen; bei Definitionen kehrt die Variante die Richtung um; KI hilft folgt Abschweifungen. Nichts übernommen. |
| 2026-11-22 | Preview-Messung | Kartenmenge bei Karten aus einer Quelle auf der Branch-Preview von `claude/ki-quelle-schritte` (`source-cards-v2`, nur Frage–Antwort, sonst Standardvorgaben): fünf Prüfdokumente aus `fixtures/ai-source/` (zusammen etwa 10.200 gelesene Zeichen) je Stufe, 15 Anfragen, 0 Fehler. Weniger 77, Normal 76, Mehr 77 Vorschläge; je Dokument 6–10 Vorschläge je 1.000 Zeichen (Tabellen und PDF am dichtesten). Die Stufe wirkt nicht; die Dichten im Formular sind auf 6–10 gesetzt. 6–15 s je Anfrage. Nichts übernommen. |
| 2026-11-22 | Migration, Release | `20261122120000_reimport_anki_aenderungszeit` (Spalte `notes.imported_anki_modified_at`) per `supabase db push` vor dem Merge; `verify_schema_v1.sql` grün. Danach PR #148 gemergt (`361ff18`). Hosted-Smoke nicht ausgeführt. |
| 2026-11-19 | Release | Karten aus einer Quelle per KI: PRs #131, #134 und #136 nacheinander gemergt, Production-Deployment von `2da9d09` erfolgreich; keine Migration. Smoke ohne Anmeldung: Startseite 200, `POST /api/ai/source-cards` ohne Sitzung 401. Hosted-Smoke mit Anmeldung nicht ausgeführt. |
| 2026-11-19 | Preview-Gegenprobe | Karten aus einer Quelle mit `source-cards-v2` und feineren Stellen auf derselben Branch-Preview, dieselben fünf Prüfdokumente mit allen vier Formen: 5 Anfragen, 79 Vorschläge, 2 verworfen, 0 Fehler, keine fachlich falsche Karte. Formen 58 Frage–Antwort, 16 Lückentext, 5 Multiple Choice, 0 Single Choice (vorher 75 von 75 Frage–Antwort); Doppelfragen 5, alle in der Glossar-Tabelle (vorher etwa jede dritte Karte); „laut Quelle“ 0; Text ohne Überschriften 5 statt 1 Stelle, Tabellen je zehn Zeilen eine Stelle. 8–14 s je Anfrage, 15.398 Tokens. Nichts übernommen. |
| 2026-11-19 | Preview-Stichprobe | Karten aus einer Quelle auf der Branch-Preview von `claude/ki-quelle-uebernahme` mit eigenem Konto und echtem Modell: fünf Prüfdokumente aus `fixtures/ai-source/` (Markdown, Text, CSV, TSV, PDF) mit allen vier Kartenformen und ein Gegenlauf ohne Frage–Antwort. 6 Anfragen, 92 Vorschläge, 0 verworfen, 0 Fehler, keine fachlich falsche Karte, alle Belege echte Stellen; Seite ohne Textlayer gemeldet. 7–17 s je Anfrage, 18.201 Tokens gesamt. Befunde: mit allen Formen erlaubt 75/75 Frage–Antwort (Gegenlauf: 9 Lückentext, 7 Single, 1 Multiple Choice, alle gültig); etwa jede dritte Frage–Antwort-Karte fragt zwei Dinge; häufig „laut Quelle“ im Fragetext; kurze Text- und Tabellendateien ergeben nur eine Stelle. Nichts übernommen. |
| 2026-11-13 | Preview-Smoke | KI-Varianten auf der Branch-Preview von `claude/ki-varianten-a` mit eigenem Konto: reifer Demo-Stapel (18 Karten, Intervall 60 Tage) importiert, Einschalt-Dialog hell und dunkel, 18/18 Varianten generiert; im Review je eine Variante für Frage–Antwort, Eintippen, Lückentext, Single Choice, Multiple Choice und Kprim richtig bewertet (1440 px hell und dunkel, 375 px dunkel, 768 px). |
| 2026-11-13 | Release, Migration, Datenkorrektur | `20261113180000_stapelpfade_aus_baum` per `supabase db push` nach Prüfung per `EXPLAIN`; `verify_schema_v1.sql` grün. Zwei nach einem Reimport abweichende Stapelpfade aus der Baumposition abgeleitet, danach keine Abweichung mehr; Revisionen unverändert. PR #116 gemergt, Production-Deployment von `d1f279b` erfolgreich. Hosted-Smoke nicht ausgeführt. |
| 2026-11-12 | Release, Migration, Datenkorrektur | PR #105 gemergt, Production-Deployment von `08d219c` erfolgreich; danach `20261112120000_klartext_leerzeichen` per `supabase db push` nach Probelauf, `verify_schema_v1.sql` grün. Such-, Sortier- und Feldtexte neu berechnet: in `notes` (9.158 Inhalte) und `card_catalog` keine verklebten Satzübergänge mehr. Hosted-Smoke nicht ausgeführt. |
| 2026-11-11 | Migration, Release | `20261110130000_kartenverwaltung` (Kartenverwaltung 2.0, ADR-048) per `supabase db push` nach Probelauf; `verify_schema_v1.sql` grün. Unmittelbar danach PR #91 gemergt, Production-Deployment von `d663436` erfolgreich. Hosted-Smoke ausgelassen (Entscheidung des Nutzers); `gate:nightly` auf `d663436`: bekannte Fehler und zwei neue Befunde (Editor-Modus beim Breitenwechsel, Datumsspalte), behoben im folgenden Restposten-PR. |
| 2026-11-02 | Migration | `20261102102620_originallayout_vorlagen_sync` per `supabase db push` nach Probelauf; `verify_schema_v1.sql` grün. |
| 2026-10-30 | Hosted-Smoke | `test:beta:hosted` gegen `https://core-hosted.vercel.app`, Production-Deployment von `7663022` (PR #52): 10/10. **Letzter bestätigter Production-Stand.** |
| 2026-10-30 | Migration | `migration repair --status reverted` für die zwölf Versionen `20261008101057`–`20261030004024`; Baseline `20261030103636` angewandt, danach `20261030180000_karteneditor_v2`; `supabase db diff --linked` leer. |
| 2026-10-30 | Migration | Statistik-Migrationen `20261030004024` und `…_account_statistics_single_pass` (später in die Baseline gefaltet). |
| 2026-10-30 | Irreversibel | Lokale Sicherungen der Lernstand-Neuberechnung gelöscht. |
| 2026-10-29 | Migration, Datenkorrektur | `20261029120000_card_study_states_stability_fast`, Verify grün; Lernstände von 185 Karten mit FSRS-7 nachgerechnet, Skript danach entfernt. |
| 2026-10-25 | Migration | Prüfungsprofil-Formate `20261024153629` und `20261025192248`. |
| 2026-10-17/19 | Migration | `learning_summaries` (Verify grün) und `learning_mind_maps`. |
| 2026-10-13 | Migration | Prüfungsplanung per `db push --linked`. |
| 2026-10-12 | Production-Smoke | KI-Varianten auf `core-hosted.vercel.app` mit E2E-Testkonto: 3/3, Neugenerierung nach Fix `3e346bd` ok. |
| 2026-10-10 | Release, Migration | Production `42d4cbd`, Hosted-Smoke 10/10; Migration `20261010093049`, Variantenspalten nach Deploy `3feb6cd` entfernt. |
| 2026-10-09 | Hosted-Smoke | Production 9/10 (`1f138cd`), 10/10 (`2e7527f`), K5-Smoke 10/10 (`bcd4b04`). |
| 2026-10-08/09 | Reset, irreversibel | Remote-Reset: Konten, Sitzungen, 213 Storage-Objekte und alle Tabelleninhalte gelöscht; Migrationshistorie auf `20261008101057`. |
| 2026-10-08 | Release | Production `d29cc99` (Cutover Note/Card, PR #9), CI grün. |
| 2026-08-18 | Reset, Smoke | Projekt mit frischer Baseline neu aufgebaut (zuvor gelöscht: 5 Konten, 108 Storage-Objekte, 51 Stapel, 551 Karten, 7.561 Reviews). Hosted-Fixture 100k Karten / 1 Mio. logische Reviews gemessen; 1 Mio. physische `review_events` überschritten das Volume und wurden zurückgerollt. Staged Production `dpl_Daropk4PSerq8wzKUmS8iSPxzST8`: Smoke mit 9 Kernverträgen bestanden, keine Promotion; danach erneut zurückgesetzt, Verify und DB-Lint grün. |
| 2026-08-01 | Rückbau, irreversibel | Labs- und Groß-APKG-Daten entfernt (`20260801103920_retire_labs_and_server_apkg.sql`, Storage-Bucket `core-imports` gelöscht), ohne Backup; Advisors geprüft. |
| 2026-07-10 | Release | Erstes Production-Release `e600ac4`: kanonisch `dpl_CCF8hGMt236krS8CdPW5W9G1yWM9`, Preview `dpl_ADcYAJBLJWcZ9mu2cMJPeMAyCMGG`, vorher `dpl_3HhXHhqRiL6dSqpRALwDc6dXuBYP`. Preview-, staged- und Production-Smoke bestanden, kein 5xx; Redirect-Allowlist bestätigt. |

Noch nie nachgewiesen: DB-Restore-Probe, Storage-Restore-Probe, realer Alarmempfang.

## Meilensteine

### Dezember 2026

- **2026-12-15** — P7 abgeschlossen: Lernstand typisiert, Katalog in `notes` und `cards` normalisiert, IDs als UUID, Sync in Mengen, Hauptthread-Scheiben bei Import und Suche, schnellere PR-Rückmeldung (PR #233); Cutover mit einmaligem Neuabgleich je Gerät, noch nicht gesendete Änderungen und Lerndokumente folgen den neuen IDs. Unter anderem Flagge für 1.000 Karten setzen 968 Anfragen / 6,8 s → 2 Anfragen / 3,6 s, Speicher je Bewertung 1.507 → 731 B, PR-Rückmeldung 320 → 172 s.
- **2026-12-07** — Start (P7, H1): Preact statt React mit angeglichenem Effekt-, Fokus- und Feldverhalten, Service Worker startet aus der gespeicherten Shell, Compile-Hints; gepaart gegen den Stand davor wiederkehrender Start 703 → 439 ms, Lernstart 618 → 363 ms, neues Gerät 2.701 → 2.339 ms (Median, Lauf 48044169946); der Start liest die gespeicherte Sitzung, ohne auf den Token-Refresh zu warten, mit abgelaufenem Token 595 → 447 ms (Lauf 48047053832). Brotli 11 entfällt: Vercel liefert vorkomprimierte `.br`-Dateien nicht aus.

### November 2026

- **2026-11-01–02** — ToolBox-Designsprache vervollständigt: einheitliche Radien, `ColorPicker`, ein `FileDropField`, schlanker UI-Katalog.
- **2026-11-02** — Originallayout importierter Karten: Anki-Template und -CSS ohne Script, Vorlagen-Sync auf alle Geräte (ADR-047).
- **2026-11-02** — Lernmodus: gezeigte Karte bleibt bis zur Bewertung, die nächsten drei Karten werden vorgeladen.
- **2026-11-02** — Testsuite verschlankt: parallele Katalogflows ohne Supabase, gezielte Browserläufe nach Änderung.
- **2026-11-02–04** — Stapeldarstellung neu: Tageszahlen in Statusfarbe, Unterstapel im Listendesign, Kacheln ohne Aktionsleiste.
- **2026-11-03–04** — Zusammenfassung: Werkzeugleiste im Notiz-App-Muster, Belege als ausklappbare Fußnoten.
- **2026-11-04** — Navigation: `Karten` als eigener Hauptreiter, Statistik als Icon; Karteneditor mit einheitlichen Panels.
- **2026-11-04–07** — Einstellungen als Dialog: Bereichs-Sidebar statt zweier Seiten, kastenlose Zeilen, Wochenrhythmus als Tabelle, gemeinsames Zahlenfeld; Stapeleinstellungen als eigener Dialog über Ansicht oder Sitzung, die Seite `stapel-einstellungen` entfällt.
- **2026-11-04–11** — Kartenverwaltung 2.0 nach Ankis Browser: lokale Suche mit Anki-Syntax über den ganzen Katalog, flache virtualisierte Liste, Massenaktionen mit Rückgängig, Suchen und Ersetzen, Treffer lernen, Duplikate, Tags verwalten, Editor neben der Liste (ADR-048); dazu gestuftes Vorladen und ein Startgraph ohne Realtime.
- **2026-11-11–12** — Architekturumbau ohne Verhaltensänderung: `App.tsx` als Shell (2.487 auf 536 Zeilen) mit Workspace-Store, Befehlsmodulen und einer Verdrahtung je Bildschirm; lokales Repository in sechs Modulen, typisierte Sync-Grenze, Modulgrenzen und sinkende Obergrenzen im Typecheck. Dazu Sync-Schreibpfad in einer Transaktion je Seite, vorbereitete Antwortseite in der Lernansicht und lokale Feldwerte (ADR-050).
- **2026-11-13** — KI-Varianten für alle Kartenarten außer Bildverdeckung: Eintippen, Lückentext (nur die eigene Lücke) und Auswahl (Single, Multiple Choice, Kprim; Richtigkeit bleibt bei der Karte), Variantenaktion je Stapelbaum mit Zähler.
- **2026-11-19** — Karten aus einer Quelle per KI: PDF, Text, Markdown, CSV und TSV werden im Browser gelesen und abschnittweise belegt; Vorschläge in vier Formen lassen sich vor dem Speichern bearbeiten oder verwerfen (Route `source-cards`, ADR-011).
- **2026-11-22** — Browsersuite verschlankt (Testsuite D): billigere Konto-Resets, zusammengelegte Überschneidungen, Breitenschleifen über die Matrix; Supabase-Flows im CI-Volllauf von `affected-e2e` 6,9 → 6,2 min (120 → 115 Tests, Lauf 45026219206 gegen 45041047899).
- **2026-11-27** — Testlaufzeit (P6, T1–T4): Katalog mit vier Workern, Supabase-Flows in drei Shards, lesende Tests auf einem gemeinsamen Reset; volle Supabase-Suite in `affected-e2e` 4,9 min (Shards 143, 146 und 149 s Tests), `catalog-e2e` 3,3 min (Lauf 46067216167).
- **2026-11-28** — Start, Sync und Lernstart ohne wartende Roundtrips (P6, A4): je Bewertung 2 statt 5 Roundtrips nacheinander, erster Sync ohne Konfliktabruf bei konfliktfreiem Bootstrap, Medienfreigabe täglich, Anmeldung ohne vorgeschalteten Profil-Upsert, Lernstart aus dem vollständigen lokalen Katalog. Start-Gates neu: Lernstart p75 694 ms (vorher 1.161 ms), Review lokal gespeichert p95 77 ms, Delta-Sync p75 419 ms (Lauf 46081858235).
- **2026-12-01** — P6 abgeschlossen: große Datenmengen und Editoren (A7: Upload nach Importen gleichzeitig und in bestätigten Scheiben, gebündelte Bestätigungen, lokale Cloud-Medien, Mindmap-Gesten ohne Render, Stapelauswahl und Kartenliste); der Dev-Server liefert `docs/*.html` unverändert aus, `catalog-e2e` lokal mit 4 Workern 293–315 → 126–149 s (T5).

### Oktober 2026

- **2026-10-01–05** — Design-Tokens vereinheitlicht; gemeinsame HTML-Doku mit UI-Katalog aus echten Komponenten.
- **2026-10-06–08** — Kartenmodell `Note`/`Card`: Inhalt einmal, jede Abfrage eine eigene Karte mit Lernstand; APKG-Formatmatrix, Übersetzer-Registry, neuer Renderer, Cutover mit neuer Datenbank-Baseline (ADR-032).
- **2026-10-08–09** — Bildmasken wie in Anki; Image Occlusion Enhanced als CoRe-Masken; eigener Masken-Editor.
- **2026-10-09** — Gestaltungsstil nach Vorbild der BengtsToolBox (später durch ADR-046 vervollständigt).
- **2026-10-10** — Begraben von Geschwisterkarten wie in Anki; CoRe-Modus An/Aus je Stapel (ADR-039); automatische Neuübersetzung unbearbeiteter Importe.
- **2026-10-12** — KI-Varianten über GPT-6 Luna mit Zero-Data-Retention, Stapelgenerierung bis 50 Karten.
- **2026-10-12** — Stapel-UI überarbeitet: Gruppen, Kacheln, Stapelinhalte mit Reitern (ADR-041).
- **2026-10-12–25** — Prüfungsplaner als eigener Hauptbereich: Einrichtung, Themen, Kalender, Tagesaufgaben, Planung nach FSRS-Kontakten und relativer Lernzeit (ADR-042).
- **2026-10-13–17** — Zusammenfassungen und Mindmaps je Stapel, KI-erzeugt, online gespeichert und versioniert (ADR-043).
- **2026-10-18** — Robuster Umgang mit Modulladefehlern nach Deployments.
- **2026-10-21** — Desktop-Navigation als schwebende Top-Bar.
- **2026-10-28–30** — Dritter Erstellungsweg „Karten aus einer Quelle“ bis zur Auftragsprüfung.
- **2026-10-28–31** — Heute-Seite als anpassbares Dashboard mit Widgets, Lerntimer, To-dos, Motivationsimpuls und Gehirn-Maskottchen.
- **2026-10-29–30** — FSRS-7 und Reife aus der Haltbarkeit statt XP, mit Datenbank-Cutover (ADR-044).
- **2026-10-30** — Karteneditor V2: Tags, Flaggen und Lernbremse wie in Anki, Editor als Dialog mit Lernkurve (ADR-045).
- **2026-10-30** — 13 Migrationen zu einer Schemabaseline zusammengefasst.
- **2026-10-31** — Vollständige ToolBox-Designsprache für alle Screens (ADR-046); Quality-Gate parallelisiert.

### September 2026

- **2026-09-30** — Gleitende Hauptnavigation.

### August 2026

- **2026-08-01** — Labs, KI-Chat, KI-Jobs und serverseitiger APKG-Import vollständig entfernt; Fokus auf den Lernkern (ADR-001).
- **2026-08-03** — FSRS als Scheduler (zunächst FSRS-6) und Hilfeseite zur Lernlogik.
- **2026-08-04–05** — KI-Kartenvarianten über OpenRouter und Kartenverwaltung im Anki-Stil.
- **2026-08-06** — Statistik nach Anki-Vorbild auf indizierter Projektion; app-weiter Zeitsimulator.
- **2026-08-10** — Anki-nahe Tagesqueue mit Vorziehen; globaler Pomodoro-Timer.
- **2026-08-11** — Globale und stapelspezifische Einstellungen mit Lernprofilen, hierarchischen Tageslimits und Easy Days (ADR-018, ADR-019).
- **2026-08-12–13** — Erhaltender Anki-Import im Worker, gehärtet bis 25.000 Karten.
- **2026-08-14** — Synchronisation 2.0 mit einem Sync-Zyklus und Konfliktauflösung je Entität.
- **2026-08-15–18** — Local-first-Start mit hybrider Offline-Replica, adaptiven Preloads und reproduzierbarer Startmessung (ADR-034).
- **2026-08-28–29** — Unbegrenzte Stapelhierarchie mit echten Elternbeziehungen, auch beim Import.

### Juni und Juli 2026

- **2026-06-27–07-01** — Projektstart: Vite, React, Tailwind; erste Kartenerstellung, Lernfluss und Supabase-Schema.
- **2026-07-06–08** — APKG-Import, Stapelhierarchie mit Drag-and-drop, Rich-Text-Karten, erste Statistik.
- **2026-07-09–12** — Pflichtlogin, Cloud-Speicherung mit RLS, Offline-Outbox und geräteübergreifender Sync.
- **2026-07-10** — Erstes Production-Release auf Vercel.
- **2026-07-13–14** — TypeScript-Migration der Kernmodule; Medien in privatem Storage mit TUS-Uploads.
- **2026-07-15–16** — Beta-Core-Gate; Lernen und Kartenverwaltung getrennt; Batch-Erstellung.
