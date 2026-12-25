# Betriebsprotokoll

Nach Release, Hosted-Smoke, Migration, Datenkorrektur, Reset oder Restore den tatsächlich ausgeführten Schritt nach der [Vorlage](operations.md#nachweisvorlage) oben eintragen. Keine Zugangsdaten oder personenbezogenen Daten. Für den [Rollback](operations.md#4-rollback) zählen Deployment und realer Remote-Schemastand. Entwicklungsschritte stehen in Git, Messreihen im [KI-Eval](ai-eval.html).

## Betriebsnachweise

Neueste zuerst. Projekt `hirbiuiydczmnjqtoyqx` ist `CoRe-Database`.

### Dezember 2026

| Datum | Art | Nachweis |
| --- | --- | --- |
| 2026-12-25 | Migration, Release | Etappe 3: `20261223230000_kontoloeschung`, `20261224100000_ki_kontingente` und `20261224120000_anki_bewertungskennungen` per `supabase db push --linked`, danach PR #265 gemergt (`e763c108`), Production-Deployment erfolgreich. Vorher Sicherung (102.309 Zeilen, 72 Tabellen, 3.549 Medien, 887 MB) mit Rückspielprobe und Probe der Migrationen an den echten Daten. Inhaltsprüfsumme vorher und nachher gleich, 3.641 Anki-Bewertungen mit neuen Kennungen, `verify_schema_v1.sql` grün. `CORE_SERVER_KEY` für Production und Preview angelegt. Auf dem Preview zählte eine abgebrochene KI-Anfrage nicht; Zählen ohne Schlüssel wird abgelehnt (42501). Production-Smoke mit Wegwerfkonto: Anmeldung, Neuladen, Tarifbereich, Kontolöschung; danach 6 Konten und 3.549 Medien wie zuvor. Alle Konten stehen auf Free. |
| 2026-12-23 | Umzug, Release | Umzug aller 6 Konten in das neue Anfangsschema `20261223150000_anfangsschema`. Vorher Sicherung (53.263 Zeilen, 53 Tabellen, 3.549 Medien, 887 MB) und Rückspielprobe mit gleichen Zeilen und Medien. Umzugsskript außerhalb des Repositorys in 36 s in einer Transaktion, danach `verify_schema_v1.sql` grün. Vorher und nachher gleich: 9.901 Karten, 6.635 Bewertungen, 3.547 Medienzeilen, 342 Stapel. Offene Konflikte 537 → 0; 533 zu Unrecht gelöschte Inhalte sind zurück, 4 Konflikte zu nicht mehr vorhandenen Stapeln entfallen. PR #262 gemergt (`f58f189d`), Production-Deployment erfolgreich, alte App wird mit PT426 abgewiesen. Mit einem echten Konto wurde nicht angemeldet. Alte Tabellen liegen im Schema `umzug_alt`. |
| 2026-12-22 | Datenkorrektur | `20261222083451_variantenschwelle_sieben_tage` (Variantenschwelle 21 → 7 Tage) per `supabase db push --linked` nach dem Merge von PR #247 (`fbc235ae`) und erfolgreichem Production-Deployment; 342 aktive Stapel und 3 Kontovorgaben umgestellt, kein aktiver Stapel und kein Konto mehr auf 21, alle 342 Stapel mit neuer Sync-Marke. 39 gelöschte Stapel unverändert. |
| 2026-12-22 | Sicherung, Rückspielprobe | `npm run backup:production` las Datenbank (53.444 Zeilen, 53 Tabellen) und 3.649 Medien aus beiden Speichern (899 MB) in 6 Minuten auf den Rechner. Rückspielung in einen eigenen lokalen Stack in 2,5 Minuten: Konten und 18 Fachtabellen mit gleicher Zeilenzahl, alle Medien mit gleichem Inhalt, kein Medienverweis ohne Datei; Stack danach entfernt. Production nur gelesen. |
| 2026-12-15 | Migration, Release | `20261210100158_lernstand_typisiert`, `20261210190000_katalog_normalisiert`, `20261213120000_ids_als_uuid` und `20261213180000_sync_in_mengen` per `supabase db push --linked --include-all` (13:58–13:59), unmittelbar danach PR #233 gemergt (`0dd53664`), Production-Deployment `dpl_EzPgRsDFHKsyr8G5pJGNbnf2zB85` erfolgreich. Vorher Probe am Production-Dump in getrenntem lokalem Stack: Zeilen, Lernstand, Bewertungen und Statistik unverändert, Sperrdauer rund 10 s; Backup-Dump lokal. Danach `verify_schema_v1.sql` grün, 20 Funktionen ohne `security definer` und ohne `anon`, alle Zählungen gleich (11.670 Karten, 9.874 Notizen, 6.634 Bewertungen), IDs als UUID. Anmeldung, Abgleich ab Cursor 0 und Hochladen einer Bewertung mit eigenem Konto geprüft. Hosted-Smoke nicht ausgeführt. |
| 2026-12-10 | Migration | `20261210120000_feedback_eine_art` (`erratum_reports.kind` nur noch `feedback`) per `supabase db push --linked` vor dem Merge von PR #232; 20 Meldungen übernommen, `verify_schema_v1.sql` grün, `migration list --linked` gleich. |
| 2026-12-08 | Migration | `20261208185311_bewertungen_typisiert` (Lernstand je Bewertung als typisierte Spalten, `review_events_retention_idx` entfernt) per `supabase db push --linked` vor dem Merge von PR #224; 4.111 Bewertungen übernommen, alle mit Lernstand, `review_events` 5,0 → 3,1 MB. |
| 2026-12-06 | Migration | `20261206120000_erratum_kontextgrenze` (`erratum_reports.context` höchstens 131072 Bytes) per `supabase db push --linked` vor dem Merge von PR #207; Grenze in Production geprüft. |
| 2026-12-04 | Migration | `20261204120000_erratum_meldungen` (Tabelle `erratum_reports`, nur einfügbar, ohne Konto) per `supabase db push --linked` vor dem Merge von PR #197; `verify_schema_v1.sql` grün, `migration list --linked` gleich. |

### Ende November 2026

| Datum | Art | Nachweis |
| --- | --- | --- |
| 2026-11-26 | Release | Übernahme aus `claude/ideen` abgeschlossen: Lernkalender-Touch PR #184 (`c48dd09`), Quiz PR #183 und Lernmodus PR #175 (Design-Revision K1–K5, Statusfarben Variante D) gemergt. Quiz vorher auf der Branch-Preview mit echtem Konto geprüft: 10 Fragen aus Karten (`source-cards-v3`), Abgabe mit Lücken, Ergebnis nach Reload und online gespeichert. Hosted-Smoke nicht ausgeführt. |
| 2026-11-26 | Migration | `20261126090000_quizze` (Tabelle `learning_quizzes`, Owner-RLS, Revisions-Trigger) per `supabase db push --linked` vor dem Merge von PR #183; `verify_schema_v1.sql` grün, `migration list --linked` gleich, RLS aktiv. |
| 2026-11-25 | Release | Angepinnte Stapel auf `Heute` und feldweiser Profilabgleich: PR #178 (`c74a2ba`) und PR #179 (`d1e35e2`) gemergt, beide Production-Deployments erfolgreich; Migration `20261125090000_profil_feldweise` vorher eingespielt (Eintrag darunter). `nightly-core` auf `d1e35e2` grün. Hosted-Smoke nicht ausgeführt. |
| 2026-11-25 | Migration | `20261125090000_profil_feldweise` (RPC `patch_account_profile`, Invoker, nur `authenticated`) per `supabase db push --linked` vor dem Merge von PR #179; `verify_schema_v1.sql` grün, `migration list --linked` gleich. |
| 2026-11-22 | Preview-Messung | Kartenmenge bei Karten aus einer Quelle auf der Branch-Preview von `claude/ki-quelle-schritte` (`source-cards-v2`, nur Frage–Antwort, sonst Standardvorgaben): fünf Prüfdokumente aus `fixtures/ai-source/` (zusammen etwa 10.200 gelesene Zeichen) je Stufe, 15 Anfragen, 0 Fehler. Weniger 77, Normal 76, Mehr 77 Vorschläge; je Dokument 6–10 Vorschläge je 1.000 Zeichen (Tabellen und PDF am dichtesten). Die Stufe wirkt nicht; die Dichten im Formular sind auf 6–10 gesetzt. 6–15 s je Anfrage. Nichts übernommen. |
| 2026-11-22 | Migration, Release | `20261122120000_reimport_anki_aenderungszeit` (Spalte `notes.imported_anki_modified_at`) per `supabase db push` vor dem Merge; `verify_schema_v1.sql` grün. Danach PR #148 gemergt (`361ff18`). Hosted-Smoke nicht ausgeführt. |
| 2026-11-19 | Release | Karten aus einer Quelle per KI: PRs #131, #134 und #136 nacheinander gemergt, Production-Deployment von `2da9d09` erfolgreich; keine Migration. Smoke ohne Anmeldung: Startseite 200, `POST /api/ai/source-cards` ohne Sitzung 401. Hosted-Smoke mit Anmeldung nicht ausgeführt. |
| 2026-11-19 | Preview-Gegenprobe | Karten aus einer Quelle mit `source-cards-v2` und feineren Stellen auf derselben Branch-Preview, dieselben fünf Prüfdokumente mit allen vier Formen: 5 Anfragen, 79 Vorschläge, 2 verworfen, 0 Fehler, keine fachlich falsche Karte. Formen 58 Frage–Antwort, 16 Lückentext, 5 Multiple Choice, 0 Single Choice (vorher 75 von 75 Frage–Antwort); Doppelfragen 5, alle in der Glossar-Tabelle (vorher etwa jede dritte Karte); „laut Quelle“ 0; Text ohne Überschriften 5 statt 1 Stelle, Tabellen je zehn Zeilen eine Stelle. 8–14 s je Anfrage, 15.398 Tokens. Nichts übernommen. |
| 2026-11-19 | Preview-Stichprobe | Karten aus einer Quelle auf der Branch-Preview von `claude/ki-quelle-uebernahme` mit eigenem Konto und echtem Modell: fünf Prüfdokumente aus `fixtures/ai-source/` (Markdown, Text, CSV, TSV, PDF) mit allen vier Kartenformen und ein Gegenlauf ohne Frage–Antwort. 6 Anfragen, 92 Vorschläge, 0 verworfen, 0 Fehler, keine fachlich falsche Karte, alle Belege echte Stellen; Seite ohne Textlayer gemeldet. 7–17 s je Anfrage, 18.201 Tokens gesamt. Befunde: mit allen Formen erlaubt 75/75 Frage–Antwort (Gegenlauf: 9 Lückentext, 7 Single, 1 Multiple Choice, alle gültig); etwa jede dritte Frage–Antwort-Karte fragt zwei Dinge; häufig „laut Quelle“ im Fragetext; kurze Text- und Tabellendateien ergeben nur eine Stelle. Nichts übernommen. |

### Bis Mitte November 2026

| Datum | Art | Nachweis |
| --- | --- | --- |
| 2026-11-13 | Preview-Smoke | KI-Varianten auf der Branch-Preview von `claude/ki-varianten-a` mit eigenem Konto: reifer Demo-Stapel (18 Karten, Intervall 60 Tage) importiert, Einschalt-Dialog hell und dunkel, 18/18 Varianten generiert; im Review je eine Variante für Frage–Antwort, Eintippen, Lückentext, Single Choice, Multiple Choice und Kprim richtig bewertet (1440 px hell und dunkel, 375 px dunkel, 768 px). |
| 2026-11-13 | Release, Migration, Datenkorrektur | `20261113180000_stapelpfade_aus_baum` per `supabase db push` nach Prüfung per `EXPLAIN`; `verify_schema_v1.sql` grün. Zwei nach einem Reimport abweichende Stapelpfade aus der Baumposition abgeleitet, danach keine Abweichung mehr; Revisionen unverändert. PR #116 gemergt, Production-Deployment von `d1f279b` erfolgreich. Hosted-Smoke nicht ausgeführt. |
| 2026-11-12 | Release, Migration, Datenkorrektur | PR #105 gemergt, Production-Deployment von `08d219c` erfolgreich; danach `20261112120000_klartext_leerzeichen` per `supabase db push` nach Probelauf, `verify_schema_v1.sql` grün. Such-, Sortier- und Feldtexte neu berechnet: in `notes` (9.158 Inhalte) und `card_catalog` keine verklebten Satzübergänge mehr. Hosted-Smoke nicht ausgeführt. |
| 2026-11-11 | Migration, Release | `20261110130000_kartenverwaltung` (Kartenverwaltung 2.0, ADR-048) per `supabase db push` nach Probelauf; `verify_schema_v1.sql` grün. Unmittelbar danach PR #91 gemergt, Production-Deployment von `d663436` erfolgreich. Hosted-Smoke ausgelassen (Entscheidung des Nutzers); `gate:nightly` auf `d663436`: bekannte Fehler und zwei neue Befunde (Editor-Modus beim Breitenwechsel, Datumsspalte), behoben im folgenden Restposten-PR. |
| 2026-11-02 | Migration | `20261102102620_originallayout_vorlagen_sync` per `supabase db push` nach Probelauf; `verify_schema_v1.sql` grün. |

### Bis Oktober 2026

| Datum | Art | Nachweis |
| --- | --- | --- |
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

Noch nie nachgewiesen: Restore-Proben in einem gehosteten Testprojekt samt Login und Kern-RLS, realer Alarmempfang.
