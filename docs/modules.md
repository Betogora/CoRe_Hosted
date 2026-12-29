# Modulkarte

Dateinamen sind über `apps/web/src/`, `packages/core/src/` und `packages/data/src/` hinweg eindeutig; andere Pfade stehen ausgeschrieben ([Pakete](architecture.md#pakete)). Private Teilmodule stehen nur, wo sie eine Importgrenze bilden.

### Screens und Verdrahtung

| Eigentümer | Verantwortung |
| --- | --- |
| `main.tsx`, `StartGate.tsx`, `startSession.ts`, `LoadingScreen.tsx`, `login.css` | Startpaket: Theme, Fehlerseite und Anmeldung; entscheidet anhand einer gespeicherten Sitzung, ob Anmeldung oder App zuerst lädt. `App.tsx` und `loginActions.ts` lädt es nur dynamisch nach; `postcss.config.ts` lässt aus `styles.css` weg, was es nicht verwendet |
| `App.tsx` | App-Shell des angemeldeten Kontos: Ladezustand, Navigation, aktiver Bildschirm, globale Dialoge |
| `screens/`, `screens/*Wiring.tsx` | Produkt-UI; je Bildschirm stellt eine Verdrahtung die Props aus Store und Diensten zusammen ([Screen-Landkarte](../apps/web/src/screens/README.md)) |
| `ui/`, `styles.css`, `coreTheme.ts` | gemeinsame UI, semantische Tokens und Theme-Präferenz ([UI-Module](../apps/web/src/ui/README.md), [UI-Elements](ui-elements.html)) |
| `appFeatureLoading.tsx`, `appFeaturePreload.ts`, `useFeaturePreloading.ts` | gestuftes Vorladen der Bildschirm-Chunks nach Verbindung und Absicht |
| `platform.ts`, `nativeApp.ts`, `nativeSessionStore.ts` | was Website und App verschieden lösen (Sitzung, Dateien speichern und empfangen, Vorausladen, Anzeigen außerhalb der App); `nativeApp.ts` kennt als einziges Modul Capacitor und lädt nur im App-Build |
| `learnReminders.ts`, `outsideApp.ts`, `useOutsideApp.ts` | Lernerinnerungen, laufendes Lernen, „Nicht stören“ und Zahl am App-Symbol: Inhalte, Aktualisierung beim Verlassen, Tippen darauf |
| `homeWidgets.tsx`, `homeWidgetLook.tsx` | Zahlen und Worte der Widgets; Farben und Stapel-Icons der App in einer Form, die das Gerät zeichnen kann |
| `quickCards.ts`, `quickCardApp.tsx` | Text aus anderen Apps: Übergabe zwischen Schnellfenster und App, Start der kleinen Seite |
| `dailyGoal.ts` | Zahl und Worte des Tagesziels für `Heute` und sein Widget |
| `pwa.ts`, `apps/web/public/sw.js`, `sharedFile.ts` | Service Worker, Share Target, Neuladehinweis bei Modulfehlern |

### Dienste und Hooks

| Eigentümer | Verantwortung |
| --- | --- |
| `useAppServices.ts` | einziger Zugang der Verdrahtungen zu den Diensten des geöffneten Arbeitsbereichs |
| `loginActions.ts`, `useAccountWorkspace.ts`, `authenticatedWorkspaceBoot.ts`, `cloudAuth.ts`, `accountDeletion.ts`, `deletedAccounts.ts` | Aktionen der Anmeldung, Sitzungsprüfung, accountgebundener Start (ADR-038) und Kontolöschung samt Kopien auf den Geräten (ADR-061) |
| `useAccountData.ts`, `accountExport.ts`, `zipWriter.ts` | Datenabruf: ausstehende Änderungen senden, Tabellen und Medien aus der Cloud als ZIP-Archiv; der ZIP-Schreiber kennt CoRe nicht |
| `workspace.ts` | geöffneter Arbeitsbereich ohne React: verbindet Repository, Hydrierung, Sync und Befehle; lebt so lange wie das Repository |
| `useWorkspaceSync.ts`, `appSyncLifecycle.ts` | Sync im Hintergrund, Warnung vor dem Schließen mit Ungesendetem |
| `workspaceStore.ts`, `useWorkspaceStore.ts` | Store des geöffneten Kontos ohne React; Bildschirme abonnieren nur ihren Teil |
| `appNavigation.ts`, `useAppNavigation.ts`, `modalHistory.ts`, `historyScroll.ts` | typisierter AppRoute, einzige History-Anbindung samt Dialogen und Scrollposition |
| `useNavigationGuard.ts`, `useSettingsOverlay.ts` | Entwurfsschutz vor jeder Navigation; Einstellungsdialoge mit Entwurf |
| `studyPreparation.ts`, `useStudyStart.ts`, `useStudySession.ts` | Lernsitzung vorbereiten (ohne React), starten samt Platzhalter und führen |
| `useLearningClock.ts`, `learningDay.ts`, `simulationClock.ts` | Lernzeit mit Simulationsversatz, Tagesbeginn, Zeitzone und Lerntagwechsel |
| `usePomodoroTimer.ts`, `pomodoroTimer.ts` | einziger accountgebundener Fokustimer über Tabs |
| `useImportSession.ts`, `apkgImportSession.ts` | flüchtige APKG-Importsitzung bis zum Kontowechsel, Warnung beim Schließen und Hinweis auf eine unterbrochene Übernahme |
| `useCardVariantBatch.ts` | der eine app-weite Variantenlauf und seine Rückmeldung |
| `useLearningContent.ts` | Zusammenfassungen, Quiz und Quellkarten des angemeldeten Kontos erzeugen und laden, Beispielstapel; entsteht in `App.tsx`, damit kein Bildschirm diese Dateien vorlädt |
| `learningGenerations.ts`, `useLearningGeneration.ts` | laufende KI-Erstellungen der Reiter Zusammenfassungen, Mind Map und Quiz, unabhängig vom geöffneten Bildschirm, samt Übergabe an den Reiter und Meldung |
| `useVariantStock.ts` | Variantenvorrat der ersten Karten jedes Stapels außerhalb der Sitzung, größer für den geöffneten |

### Befehle

Befehlsmodule laufen ohne React; `workspace.ts` erzeugt sie je Arbeitsbereich aus Store, Repository und Sync. Jede Schreibung übernimmt den Repository-Stand in den Store und fordert einen Sync an.

| Eigentümer | Verantwortung |
| --- | --- |
| `cardCommands.ts` | Kartenseiten, Inhalte speichern und duplizieren; Lernstand, Varianten, Medien, Erstellung, Textimport, Kartenhilfe |
| `deckCommands.ts` | Stapel, Stapel- und globale Einstellungen, Lernprofile, Prüfungsaufgaben, gespeicherte Suchen, Offline-Download |
| `importCommands.ts` | Importgraph übernehmen, Cloud-Bestätigung je Import, einmalige Neuübersetzung |
| `cardBatchActions.ts` | Aktionen an Karten als ein Schreibvorgang; Rückgängig überspringt seither geänderte Karten |
| `cardVariantBatch.ts` | Stapelgenerierung von Varianten mit Abbruch |

### Domäne

| Eigentümer | Verantwortung |
| --- | --- |
| `coreTypes.ts`, `coreModel.ts` | kanonische Typen; einzige Grenze zum Anlegen, Ändern, Löschen und Wiederherstellen von Inhalten und Karten |
| `ids.ts` | neue und aus Namen abgeleitete IDs, Inhalts-Hash; importiert nichts aus der Domäne |
| `coreWorkspace.ts`, `coreRepository.ts` | Arbeitsbereich, Stapelbaum, Platzierungs- und Zyklusprüfung |
| `libraryModel.ts` | Stapelbaum mit Lernzahlen, Tagesplan, Zeilen, Suche und Sortierung der Kartentabelle |
| `deckSettings.ts`, `learningProfiles.ts`, `settingsDraft.ts` | normalisierte Lernwerte, Lernprofile (ADR-018), Entwurfsvergleich |
| `reviewService.ts`, `siblingBurying.ts`, `reviewEventKinds.ts` | Tagesqueue, Begrabregel, Bewertungsarten und ihr Tagesverbrauch |
| `scheduler.ts`, `easyDays.ts` | FSRS-7 über `ts-fsrs`, Haltbarkeit, Reifeband, Easy-Days-Entlastung (ADR-044, ADR-019) |
| `schedulerExampleChains.ts` | berechnete Beispielketten für Hilfe, Lerneinstellungen, Golden-Test und `docs:build` |
| `coreVariantService.ts` | Eignung, Bereitschaft und Wahl von Varianten im Review |
| `variantSupply.ts` | fällige Karten mit bereiter und mit fehlender Variante; Lücken im Variantenvorrat |
| `cardSearchQuery.ts`, `tagDirectory.ts` | Anki-Suchsprache: Parser, lokale Auswertung, Filterbearbeitung, Widersprüche; Tag-Verzeichnis (ADR-045) |
| `catalogSearchIndex.ts`, `duplicateContents.ts` | In-Memory-Suche über den vollständigen Katalog (ADR-048); Duplikate (`is:duplicate`) |
| `hitStudySession.ts` | `Treffer lernen`, `Nur Varianten` und Üben ohne Schreibpfad |
| `examPlanning.ts`, `examPlanSettings.ts`, `examDailyTasks.ts`, `examCalendarModel.ts` | Prüfungsplanung, Planablage im Profil, Tagesaufgaben, Kalenderprojektion (ADR-042) |
| `statisticsModel.ts`, `studyHeatmapModel.ts` | Statistikreihen, Tageszähler, Streak, Kalender |
| `creationWorkflow.ts`, `creationBatch.ts`, `manualCreationDraft.ts` | manuelle Erstellung mit Bildverdeckung, Medienvorbereitung und Entwurf im Tab |
| `notePresentation.ts`, `mathJaxFormula.ts`, `presentationFrame.ts`, `originalLayout.ts`, `htmlSafety.ts` | Kartenrenderer, Formelreserve, CSP-Rahmen, Regel des Originallayouts, Sanitizer |
| `cardTypography.ts`, `cardTables.ts`, `cardColors.ts`, `cardControls.ts`, `deckOptions.ts`, `occlusionMarkup.ts` | Anpassung importierter Karten an CoRe: Schrift und Abstände, Tabellen, lesbare Farben, Bedienelemente und Antwortknöpfe der Scripts; Masken der Bildverdeckung |
| `cardScripts.ts`, `cardScriptWorker.ts`, `cardScriptEngine.ts`, `cardScriptProtocol.ts`, `packages/core/engine/` | Scripts importierter Karten: Client, Worker, Interpreter, Vertrag und Quellen des Interpreters |
| `apkgImport.ts`, `apkgNoteTranslation.ts`, `importRetranslation.ts`, `apkgImportReport.ts` | APKG-Vorschau und Importgraph, Übersetzung, Neuübersetzung, Texte des Importberichts |
| `apkgImportInternal.ts`, `apkgImportGraph.ts`, `apkgTranslation.ts` | Paket öffnen, Blöcke auf Threads verteilen und gepackt halten; privat hinter `apkgImport.ts` |
| `ankiCollection.ts`, `packages/core/rust` | Anki-Datenbank und Zstandard in WebAssembly (ADR-063) |
| `textImport.ts` | Text- und CSV-Import |
| `learningSummaries.ts`, `learningMindMaps.ts` | Zusammenfassungen und Mindmaps: Format und Operationen |
| `learningDocumentStore.ts`, `cloudLearningDocuments.ts` | Zusammenfassungen, Mindmaps und Quizze: lokale Ablage samt Warteschlange, Abgleich mit der Cloud |
| `quiz.ts`, `learningQuizzes.ts` | Quiz: Format, Bewertung, Erstellung über `source-cards` |
| `aiSourceCreation.ts`, `aiSourceCardsContract.ts`, `aiSourceCards.ts` | Karten aus einer Quelle: Auftrag, Prompts und Vertrag der Route, Auslesen, Ablauf, Vorschlagsinhalt |
| `dashboardWidgets.ts`, `dailyMotivation.ts`, `brainMascots.ts` | Dashboard-Layout und To-dos, Tagesimpuls, Maskottchen; nur lokal |
| `fieldTimings.ts` | Feldwerte nur auf dem Gerät (ADR-050) |
| `mainThreadBudget.ts` | teilt lange Hauptthread-Schleifen in begrenzte Scheiben |

### Lokales Repository und Sync

| Eigentümer | Verantwortung |
| --- | --- |
| `workspaceRepository.ts` | Vertrag der lokalen Ablage und ihrer Datenformen; jede Plattform bringt ihre Umsetzung mit |
| `packages/data/src/replica/` | plattformneutrale Umsetzung von `workspaceRepository.ts` auf SQLite: `replicaRepository.ts` hält Stapel, Zähler und Outbox gespiegelt für die Oberfläche, `replicaStore.ts` führt die Datenbankaufrufe aus |
| `replicaStart.ts`, `replicaConnection.ts`, `replicaWorker.ts`, `replicaSqlite.ts` | Browserseite der Replica: früher Start aus dem Startpaket, Verbindung zum Worker, Abgleich zwischen Tabs, SQLite-Datei auf OPFS |
| `workspaceHydrationService.ts` | Hydrierung, Kartenseiten und Suche, Offline-Download, Quota-Bereinigung |
| `deviceSupply.ts`, `useDeviceSupply.ts` | Vorausladen der App: alle Kartenkörper, im WLAN Medien der nächsten Tage |
| `workspaceReplica.ts` | Datensatzformen der Replica (Katalogzeile, Kartenkörper, Status) |
| `host.ts` | Browserfunktionen, die Lernregeln und Datenzugriff nutzen, wenn es sie gibt (Fenster, Dokument, Verbindung, Speicher), Adresse der Website für KI-Routen und E-Mail-Links; einzige Abfrage der Verbindung außerhalb von React |
| `syncEngine.ts`, `syncMutationPlanner.ts` | Sync-Zyklus und Outbox-Arten |
| `mediaStore.ts` | Mediencache, persistente Upload-Queue, URL-Auflösung |
| `accountStorage.ts`, `profileIntegrity.ts`, `uiPreferences.ts` | kleine Accountnamespaces, Profilpatches, UI-Präferenzen im Profil |

### Cloud und KI-Routen

| Eigentümer | Verantwortung |
| --- | --- |
| `cloudRepository.ts`, `cloudCatalog.ts`, `catalogPriority.ts`, `cloudRepositoryValidation.ts` | einzige öffentliche Cloudgrenze (`cloudRepository.ts`): accountgefilterte Abfragen und Mutationen, Laden des Katalogs und sein Vorrang für den Lernstart, Revisionen, Zeilenvalidierung |
| `cloudConflicts.ts` | offene Textkonflikte lesen und entscheiden |
| `packages/core/src/coreApi.ts` | Version der Cloud-Schnittstelle |
| `cloudMediaStore.ts` | Supabase Storage, Signed URLs, TUS |
| `cloudLearningDocuments.ts` | revisionierte Tabellen der Zusammenfassungen und Mindmaps |
| `supabaseClient.ts`, `supabaseConfig.ts`, `supabaseRealtimeStub.ts` | der eine Supabase-Client von Anmeldung und App, seine Umgebungswerte; Realtime im Browserbuild ersetzt, weil CoRe keine Kanäle öffnet |
| `aiRouteRequest.ts`, `ai*Contract.ts`, `aiCardVariant.ts`, `aiCardHelp.ts`, `aiLearningSummary.ts`, `aiSourceCards.ts` | Browseraufrufe und validierte Verträge der KI-Routen |
| `api/ai/*.ts`, `server/aiRoute.ts`, `server/httpError.ts` | Vercel Functions; `createAiRoute` bildet die Hülle, jede Route liefert Parse, Payload und Extraktion |
| `server/aiQuota.ts`, `packages/core/src/aiQuota.ts`, `packages/data/src/aiPlan.ts`, `useAiPlan.ts`, `ui/aiPlanContext.ts`, `ui/AiQuotaNotice.tsx` | Kontingent je Konto (ADR-062): Prüfung in den Routen; gemeinsame Funktionsnamen und die Regel, wann eines fehlt; Tarif und Verbrauch lesen und wechseln; Hinweis statt der Eingaben |
| `supabase/migrations/`, `supabase/verify_schema_v1.sql` | ausführbare SQL-Quellen; `database.types.ts` wird nur daraus erzeugt |

### Außerhalb der App

| Eigentümer | Verantwortung |
| --- | --- |
| `library/`, `fixtures/worldCapitals.ts` | Grundbibliothek mit stabilen Inhalts-IDs; die Demo committet Welt-Hauptstädte als Importgraph |
| `scripts/` | Doku-Bau, Gates und Messungen ([Testportfolio](test-portfolio.md)) |
