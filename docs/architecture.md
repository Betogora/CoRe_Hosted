# CoRe-Architektur

**Rolle:** Aufbau der Codebase, Eigentümer, Invarianten und öffentliche Schnittstellen.
Produktverhalten: [Specs](specs.md). Ist-Stand: [Status](status.md). Betrieb: [Operations](operations.md). Abwägungen: [Entscheidungen](decisions.md). Offene Umbauten: [TODO](todo.md). Anki-Format: [Anki-Referenz](anki-format-analysis.md).

## Systembild

CoRe ist eine Vite-SPA in TypeScript mit React-API auf `preact/compat`. Eine Änderung an Karten oder Notizen wird zuerst in einer accountgebundenen SQLite-Replica gespeichert und danach mit Supabase (Auth, Postgres mit RLS, privater Storage) synchronisiert. Vercel liefert die SPA und vier authentifizierte KI-Routen.

```schaubild
Titel: Schichten; Abhängigkeiten zeigen nur nach unten
Gruppe: Screens und Verdrahtung
App-Shell | StartGate.tsx: Anmeldung; App.tsx: Navigation, aktiver Bildschirm
Screens | screens/: Produkt-UI, je Bildschirm eine Verdrahtung
UI-Bausteine | ui/: gemeinsame Komponenten und Tokens
Pfeil: über useAppServices
Gruppe: Dienste und Hooks
Arbeitsbereich | Anmeldung, Store, Sync-Status
Navigation | AppRoute, Entwurfsschutz, Einstellungsdialoge
Lernsitzung | Vorbereitung, Start, laufende Sitzung
Pfeil: schreiben über
Gruppe: Befehle
cardCommands | Inhalte, Karten, Massenaktionen
deckCommands | Stapel, Einstellungen, Profil
importCommands | Importgraph, Bestätigung, Neuübersetzung
Pfeil: planen mit
Gruppe: Domäne
[primär] coreModel | Inhalte und Karten
Lernen | Queue, FSRS-7, Prüfungsplanung
Darstellung | Renderer, Sanitizer, Rahmen
Import | APKG lesen und übersetzen
Pfeil: speichern in
Gruppe: Lokales Repository und Sync
[erfolg] Web-Replica | SQLite im Worker mit Outbox
Hydrierung | Kartenseiten, Suche, Offline
Sync | Outbox senden, Deltas holen
Medien | Cache und Upload-Queue
Pfeil: gegen
Gruppe: Cloud und KI-Routen
Supabase | Postgres mit RLS und RPCs, Storage
[info] /api/ai/* | card-variant, card-help, summary, source-cards über OpenRouter
```

## Pakete

| Ordner | Inhalt | Importpfad |
| --- | --- | --- |
| `apps/web/` | Web-App: Bildschirme, Browserdienste, SQLite-Worker, Vite-Konfiguration | `#web/…`, nur in Tests und Skripten |
| `apps/mobile/` | Android-Projekt der App; `npm run app:sync` legt den Web-Build hinein | – |
| `packages/core/` | Lernregeln, Kartenmodell, Renderer, Importformate, KI-Verträge | `#core/…` |
| `packages/data/` | Kontodaten: Store, Befehle, Sync, Cloud; Vertrag der lokalen Ablage | `#data/…` |
| `api/`, `server/` | Vercel Functions und ihre gemeinsame Hülle | relativ |

## Modulkarte

[Eigentümer nach Schicht](modules.md). Die folgenden Abschnitte beschreiben die technischen Verträge.

## Importgrenzen

`scripts/verifyModuleBoundaries.ts` prüft sie in `npm run typecheck`; Ausnahmen und nur sinkende Obergrenzen stehen dort als `IMPORT_EXCEPTIONS` und `MODULE_LIMITS`.

- `screens/` und `ui/` laden Persistenz-, Sync- und Cloud-Module höchstens als Typ.
- APKG-Interna (Worker, Protokoll, ZIP, SQLite) nur über `apkgImport.ts`; `coreModel/` nur über `coreModel.ts`.
- Capacitor kennt nur `nativeApp.ts`.
- `ui/` importiert nichts aus `screens/`.
- `erratum/` (Feedback) nur über `appFeatureLoading.tsx`; im Startpaket allein `erratumShortcut.ts`, Köpfe über `ui/feedbackEntry.ts`. Kerntypen, Repository, Sync und Replica kennen es nicht.
- `.ts`-Module direkt unter `apps/web/src/` außer `use*.ts` und `appScreenProps.ts` sowie alle Pakete kennen weder React noch `screens/` oder `ui/`.
- `packages/core` importiert weder `packages/data` noch die App, `packages/data` nicht die App. Der Server lädt Werte nur aus `packages/core`. Nur Tests greifen weiter. `packages/tsconfig.json` prüft die Pakete ohne DOM-Typen; `localStorage` und `navigator` kennt es über die Node-Typen trotzdem.
- Jede Datei, die eine Vercel Function ausführt, importiert relativ mit der Endung `.js`, auch in `packages/core` ([ADR-059](decisions.md#adr-059--monorepo-mit-node-importpfaden-statt-workspaces)).

## Navigation und URL-Kontext

- `AppRoute` trägt View sowie zulässigen Stapel-, Karten-, Erstellungs-, Review- und Einstellungskontext; Parse und Serialize prüfen die Kombinationen, unbekannte Routen führen zur Übersicht.
- Einstellungsdialoge sind URL-Kontext jeder View, keine eigenen Routen. Öffnen legt einen History-Eintrag an, Bereichs- und Reiterwechsel ersetzen ihn, Schließen geht zurück.
- Die Sitzungsstapel `exam-session` und `hit-session` bestehen nur in der Sitzung; nach einem Neuladen wird die Prüfungseinheit neu vorbereitet.
- Entwürfe und Fokus bleiben transient. Offene Entwürfe halten App- und Browsernavigation an, bis gespeichert oder verworfen ist (`useNavigationGuard`).

## Domäneninvarianten

- Ein Inhalt (`Note`) speichert Felder mit Rollen, Interaktion, Tags, Medien (Name → SHA-1), Herkunft, Markierung und `importedTags` genau einmal. Jede Karte (`Card`) trägt Stapel, Abfrageschlüssel, Status, Flagge, eigenen Lernstand und Varianten.
- `Deck.cards` enthält nur geladene Karten, nie Inhaltskopien. Aufrufer von `coreModel.ts` übergeben die vollständige, nicht gelöschte Kartenmenge eines Inhalts; fremde oder doppelte Karten werden abgewiesen.
- Inhaltsänderungen planen nur über `coreModel.ts`; unveränderter bereinigter Inhalt schreibt nichts. Tags und Markierung erhöhen nur `revision`, nicht `contentRevision`. Löschen betrifft immer den Inhalt mit allen Geschwistern.
- Importierte Inhalte tragen beim Import `importedContentRevision` = `contentRevision`, manuelle `null`; lokal bearbeitet ist ein Inhalt mit `contentRevision` > `importedContentRevision`.
- Varianten in `card.variants[]` haben keinen eigenen Lernstand oder Termin und zählen nicht für Queue oder Bestand. Ihre Wahl folgt aus Stapeleinstellungen, Lernstand und Uhrzeit; die erreichte Kettenstufe (`study.extra.variantStage`) wird mit der Bewertung geschrieben.
- Der Lernstand hat mit `studyRevision` eine eigene Revision. Bewertungen und manuelle Lernstandsänderungen laufen als `ReviewEvent` über `record_reviews_atomic`, Inhalts- und Kartenänderungen über die Entitätsrevision; Review und Korrektur zweier Geräte kollidieren nie. Speichern und Reimport übernehmen unter der Schreibsperre einen inzwischen neueren Lernstand der gespeicherten Karte samt Variantenleistung, etwa aus einem anderen Tab.
- Review Events sind accountgebunden und unveränderlich; manuelle tragen `rating: "manual"` und ihre Art in `flags.kind`. Nur das Zurücknehmen einer Bewertung entfernt ein Ereignis (`undo_review_atomic`).
- Das Reifeband (`study.extra.maturityBand`) wird bei jeder Bewertung aus dem FSRS-7-Zustand abgeleitet und mitgeschrieben. Katalog, Stapelzahlen und Statistik lesen das Band, Prüfungsplanung und Variantenwahl rechnen mit derselben Funktion.
- Begraben und Zurückstellen sind nicht persistiert: `siblingBurying.ts` leitet sie aus den Ereignissen des Lerntags ab. `get_account_bootstrap` bildet die Regel in SQL nach; ein RLS-Test prüft beide gegen dieselben Fälle.
- Bewertungsarten bestimmen den Tagesverbrauch an einer Stelle (`reviewEventKinds.ts`); Lernplan, Replica und `get_account_bootstrap` zählen gleich, `hit_review` verbraucht keine Limits.
- `Deck.hierarchyPath` ist immer der Pfad des Oberstapels plus eigener Name; Verschieben und Umbenennen schreiben ihn für den ganzen Teilbaum neu.
- Konto-IDs sind `uuid`: neue UUIDv7, feste UUIDv5 eines Namens (ADR-056).
- Fremdpayloads bleiben `unknown`, bis das besitzende Modul sie validiert; ohne zentrale Sammelvalidierung und Anbieter-Adapterebene.
- React kennt keine Parser-, Storage-, RLS-, Scheduler-, Provider- oder Persistenzdetails. Fehler des APKG-Workers bleiben sichtbar, ohne stillen Direktparser-Retry.
- Gerendertes HTML wird nie persistiert. Kartenrahmen führen kein Script aus und laden nichts von außen; Scripts der Vorlagen laufen nur im Interpreter (ADR-064).
- Ownership stammt aus Supabase Auth, nie aus veränderbaren User-Metadaten; RLS schützt jede Nutzertabelle.

## Inhalte und Karten

`coreTypes.ts` definiert `Note`, `Card` und `CardStudyState` nach ADR-032. Fachbegriffe und ihre Namen im Code:

| Fachbegriff | Code | Tabelle |
| --- | --- | --- |
| Stapel | `Deck` | `decks` |
| Inhalt | `Note` | `notes`, Rohfelder in `note_sources` |
| Karte | `Card` | `cards` |
| Variante | `CardVariant` | `card_variants` |
| Lernstand | `CardStudyState`, flach `ReviewState` | Spalten von `cards` |
| Bewertungsereignis | `ReviewEvent` | `review_events` |
| Lernbremse, Aussetzen, Zurückstellen | `leech`, `suspended`, `bury` | – |

- Scheduler und Queue arbeiten auf `ReviewState`; `reviewStateFromCardStudy` und `cardStudyFromReviewState` bilden beide Formen verlustfrei ab.
- Abfrageschlüssel sind persistiert: `forward`/`reverse`, `anki-<Ordinal>`, `cloze:N`, `io:N` und `choice`.
- `updatedByDeviceId` setzt der Cloud-Write, nicht die Planung.

## Kartendarstellung

- `notePresentation.ts` rendert validierte `Note`/`Card`-Paare asynchron. Das Ergebnis trägt `srcdoc`, zugänglichen Text, Medienverweise, Interaktionen, Diagnosen und das Layout `core` oder `original`.
- `presentationFrame.ts` besitzt das gemeinsame CSP-Gerüst und die Auflösung zu `blob:`/`data:`-URLs. `CardPresentationSurface` zeigt das Ergebnis im Sandbox-Iframe; Schriften kommen als `blob:` vom Host; der Rahmen lädt nichts nach. Vor dem Anzeigen begrenzt `limitNesting` (`frameNesting.ts`), wie tief Raster und Elemente verschachtelt sind (ADR-064). Eingebettete Webseiten macht die Bereinigung über `embeddedPages.ts` zu Links (ADR-065). Töne spielt der Host: Der Rahmen hält nur ihre Stelle frei (`placeSounds`), `CardSoundPlayer` liegt darüber.
- `ui/NoteCardContent.tsx` ist der einzige Host für Review, Vorschau, Kartenverwaltung, Erstellung und Importvorschau und besitzt nur transienten Zustand. Medien nennt `shownMedia`: die des Inhalts und die seines Notiztyps. Sein Wurzelelement nennt Inhalt, Karte und Revisionen als `data-*` (Feedback).
- Feld-HTML durchläuft `sanitizeNoteHtml`, beim Speichern generisch übersetzter Notizen `sanitizeStyledNoteHtml`, das ihre Inline-Gestaltung für das Originallayout behält; Vorlagen-HTML durchläuft `sanitizeLayoutHtml` (`htmlSafety.ts`). Eingabevergleich und Auswahlauswertung bleiben reine Helfer des Renderers.
- `safeTemplate.ts` liefert mit `visibleTemplate` die Vorlage ohne Scripts, Bedienelemente und alles, was ihr CSS auf der Seite versteckt, aber mit den Wörtern aus `::before` und `::after`. `visibleField` wertet dasselbe CSS im Inhalt eines Felds aus. Daraus bestimmt der Übersetzer die Fragefelder und der Renderer den Vorlagenaufbau im CoRe-Design; Varianten und die Feldliste folgen den Feldrollen.
- Originallayout (ADR-047): Die Regel steht einmal in `originalLayout.ts`, das auch der Importbericht nutzt. Der Host liest Vorlage und Stapelpfad über `NoteLayoutContext`, den die App an die replizierten `noteTypeSources` und die Importvorschau an ihre Vorlage bindet; bei leerer Vorderseite gilt das CoRe-Design mit Diagnose. Unter dem CSS des Stapels liegt Ankis Grundgestaltung aus `presentationFrame.ts` (Ränder, Links, Hintergrund), weil Vorlagen darauf aufbauen. Der Rahmen setzt auch die Standardwerte für `--fg` und `--canvas` und wertet `prefers-color-scheme` nach dem gewählten CoRe-Design aus. CoRes Typografie und Abstände setzt `cardTypography.ts` in CSS und HTML der Vorlage ein, die Bedienelemente der Scripts ordnet `cardControls.ts` ein. Über Farben entscheidet `cardColors.ts` erst im Rahmen, weil nur der Browser die wirksamen kennt. Alles gilt nur für die Anzeige; Vorlage und Felder bleiben, wie sie importiert wurden.
- Karten-Scripts (ADR-064): `renderCard` gibt beide Seiten in Ankis Markup an `CardScripts` (`cardScriptProtocol.ts`) und macht aus dem Ergebnis über `sanitizeScriptedHtml` das Originallayout. `apps/web/src/cardScripts.ts` liefert Startwert, Dateien des Pakets und Klicks und lädt den Worker mit `cardScriptEngine.wasm` erst bei der ersten Karte, die ihn braucht, oder mit dem Offline-Download eines Stapels. Jede Karte bekommt eine frische Kopie des vorbereiteten Speichers; ein Klick setzt eine Kopie des Stands fort, den er sonst neu abspielen würde. Klicks kommen vor Karten dran, die nur vorbereitet werden. `packages/core/engine/` hält die Quellen dieser Datei: C-Anbindung, Zählwerk und das nachgebildete Dokument (`document.ts`), das im Interpreter läuft und keinen App-Code importiert. Bedienbare Elemente tragen im Rahmen `data-core-target`; `CardPresentationSurface` meldet Klicks darauf an den Host, der die Karte neu rendert.
- Eigene Elemente und Attribute eines Autors stehen im Rahmen unter Namen mit Bindestrich (`x-…`, `data-x-…`), denen kein Browser je eine Bedeutung gibt; das CSS folgt.
- Vorgerenderte Ergebnisse und aufgelöste Medien werden je Inhaltsobjekt bzw. Medienmenge geteilt; Varianten sind eigene Objekte und teilen nichts mit ihrem Original.

## Persistenz, Sync und Medien

### Lokale Ablage

| Name | Ort | Inhalt |
| --- | --- | --- |
| `core-v<Version>-<userId>.db` | SQLite auf OPFS, ohne OPFS in IndexedDB (`core.sqlite`) | Stapel, Zähler, Katalog, Inhalte, Kartenkörper, Varianten, Reviewereignisse, Notiztyp- und Notizquellen, Outbox, Konflikte, Sync-Stand |
| `core-media-store.v3` | IndexedDB | Mediendateien und persistente SHA-1-Upload-Queue |
| `core.learningSummaries.v2.<userId>`, `core.learningMindMaps.v2.<userId>` | IndexedDB | Zwischenspeicher und Warteschlange der Lerndokumente |
| `core.accountState.v2`, `core.syncDevice.v2` | `accountStorage` | Accountzustand und Gerät; darin `core.fieldTimings.v1` |
| `core.pomodoroTimer.v1`, `core.dashboard.*` | Accountnamespace | Fokustimer, Widgetlayout und eigene To-dos |
| `core.theme.v1` | Browser | Theme-Präferenz |
| `core.learnReminder.v1` | App | Uhrzeit der Lernerinnerung; fehlt, wenn sie aus ist |
| `core.liveLearning.v1`, `core.appIconCount.v1` | App | `off`, wenn laufendes Lernen oder die Zahl am App-Symbol aus ist |
| `core.quietTimer.v1`, `core.timerQuestions.v1` | App | `on`, wenn der Lerntimer „Nicht stören“ einschaltet; welche Fragen des Lerntimers schon gestellt sind |
| `core.quickDecks.v1` | App | Stapelnamen für das Schnellfenster über anderen Apps; leer ohne Konto |
| `quickCards.v1`, `quickDraft.v1`, `quickDeck.v1` | Accountnamespace, App | Schnellkarten, die CoRe beim nächsten Öffnen übernimmt, Text für den Editor, zuletzt gewählter Stapel |
| `core-learn-status` | App, `SharedPreferences` | Inhalt der Widgets, geplante Lernerinnerungen, laufendes Lernen und die in der Benachrichtigung geänderte Restzeit; leer ohne Konto |
| `core.replica.account` | Browser | Konto, dessen Datenbank der nächste Start vorab öffnet |
| `core.manualDraft.v1.<userId>` | `sessionStorage` | manueller Entwurf ohne Bilder |

### Sync

- Endet der Datenbank-Worker, startet der nächste Aufruf ihn neu; bis dahin und bei vollem Gerät hält der Hauptthread gezeigte Änderungen in ihrer Reihenfolge, sendet sie und speichert sie nach.
- Lokale Mutation und Outbox teilen eine Transaktion; eine `entity-mutation` verweist nur auf ihre Zeile in der Replik (ADR-057). Scheitert der Sync, bleibt die lokale Änderung.
- Ein Sync-Zyklus sendet die Outbox (`entity-mutation`, `profile-patch`, `review-atomic`, `review-undo`), führt dabei zurückgewiesene Zeilen zusammen, lädt Deltas seit den `sync_change_id`-Cursorn und ein neueres Profil und liest zuletzt offene Textkonflikte und Status. Gleichzeitige Anfragen teilen einen Lauf.
- Die Outbox hält je Entität höchstens eine Mutation (Basisrevision der ersten), eine Massenaktion in einem Eintrag. Ein Insert, dessen Zeile dieses Gerät schon schrieb, wird Update. Ersetzt eine neue Änderung eine des laufenden Syncs, gehen alle wartenden mit. Löschungen laufen zuletzt in umgekehrter Fremdschlüsselreihenfolge.
- `review-undo` wartet auf seine angekommene `review-atomic`-Mutation. Ausstehende Bewertungen und Rücknahmen schützen Karte und Ereignis vor dem Überschreiben durch Abrufe.
- Zusammengeführt wird je Feld aus drei Ständen (ADR-060): `changedFields` legt beim Speichern die ersetzten Werte in die Mutation, `mergeEntity` (`coreModel/merge.ts`) verbindet sie mit der Cloudfassung, `replicaMerge.ts` schreibt das Ergebnis und stellt es erneut in die Outbox. Der Lernstand folgt nie der Zusammenführung, sondern `studyRevision` und den Bewertungen.
- `delete_account_entities` löscht Stapelbäume, Inhalte und Varianten nur, soweit sie seit dem Cursor des Geräts niemand bearbeitet hat; was bleibt, kommt mit dem nächsten Abruf zurück. Schreibt ein Gerät in einen gelöschten Stapel oder Inhalt, stellt `private.restore_edited_graph` seine Eltern wieder her. Mit einem Inhalt entfernt `apply_entity_mutations` dessen Karten, nach denen er nicht mehr fragt (`notes.prompt_keys`).
- `sync_conflicts` hält je Feld die beiseitegelegte Fassung; betroffene Karten (alle Geschwister eines Inhalts) fehlen im Review, nicht in der Verwaltung.
- `x-core-api` (`coreApi.ts`) nennt die Schnittstellenversion; `private.require_current_app` weist ältere Apps vor jeder Anfrage ab (`PT426`). Direkte REST-Aufrufe brauchen den Kopf ebenfalls.
- Profilpatches tragen nur geänderte Schlüssel; wartende liegen über jedem Cloud-Profil.
- Start (ADR-038): Die gespeicherte Sitzung startet sofort, `getUser()` bestätigt parallel; eine Ablehnung verwirft den Lauf. Ein bekanntes Gerät öffnet seine Datenbank schon, während die App lädt; ein neues zeigt die Kontodaten aus dem Speicher und lädt SQLite danach.

### Hydrierung und Offline

- Hydrierung lädt begrenzte Karten- und Lernfenster samt Inhalten (`hydrate_account_cards`). Ein Kartenkörper ist aktuell, wenn Körper-, Lernstands- und Abhängigkeitsrevision zum Katalog passen.
- Die Kartenverwaltung lädt einen Inhalt immer mit allen Geschwistern; offline geht das nur bei vollständigem Katalog.
- Offline-Downloads pinnen Karten, Inhalte, Varianten und hashgeprüfte Medien. Die Quota-Bereinigung entfernt ab 80 % bis 70 % nur ungepinnte, bestätigte Kartenkörper und Medien nach letzter Nutzung, nie Medien mit ausstehendem Upload, und läuft nie parallel.
- `supplyDevice` füllt nur die App voraus und endet bei 70 % des Speichers, damit es der Bereinigung nicht entgegenarbeitet.

### Cloud-Schnittstellen

- Tabellen mit Owner-RLS: `decks`, `notes`, `cards`, `card_variants`, `review_events`, `note_sources`, `note_type_sources`, `media_files`, `note_media`, `profiles`, `sync_devices`, `sync_conflicts`, `learning_summaries`, `learning_mind_maps`, `learning_quizzes`; Projektionen `deck_study_summaries`, `review_statistics_daily`; nur einfügbar, ohne Konto: `erratum_reports` (ADR-053).
- Projektionen und abgeleitete Kartenspalten pflegen anweisungsbezogene Trigger ohne fachliche Revisionsänderung. Alle Tabellen des Katalog-Deltas tragen `sync_change_id`.

| RPC | Liefert |
| --- | --- |
| `get_account_bootstrap` | Stapel, Summaries, Tagesübersicht |
| `get_account_due_forecast` | Fälligkeitsprognose |
| `pull_account_catalog_delta` | Katalog-Delta seit Cursor (Spalten, Wertzeilen) |
| `list_catalog_steps` | Anfänge der Katalogseiten nach einem Cursor, je 1.000 Änderungen |
| `list_study_catalog` | nächste Lernkarten einiger Stapel, solange der Katalog lädt |
| `hydrate_account_cards` | Kartenkörper und Inhalte |
| `list_account_card_study_states` | Lernstände ganzer Stapel ohne Körper, nicht in die Replica |
| `apply_entity_mutations`, `record_reviews_atomic`, `undo_review_atomic` | Zeilen, Bewertungen; Rücknahme |
| `delete_account_entities` | Stapelbäume, Inhalte und Varianten löschen |
| `get_deck_offline_manifest` | Revisionen, Größen, Medienhashes |
| `get_account_statistics` | begrenzte Aggregate |
| `load_reimport_targets`, `list_retranslation_candidates` | Reimportziele je Anki-GUID; unbearbeitete Importe älterer Übersetzer |
| `list_account_tags`, `list_similar_notes` | Tag-Verzeichnis; ähnliche Inhalte |
| `list_releasable_media` | nicht mehr referenzierte Medien |
| `patch_account_profile` | Profilpatch je Schlüssel |
| `list_stored_files`, `delete_own_account` | Dateien des Kontos; danach das Konto mit allen Zeilen (ADR-061) |
| `account_exists` | ob es ein Konto noch gibt, auch ohne Anmeldung |
| `reserve_ai_use`, `settle_ai_use` | KI-Kontingent belegen und zählen, nur für die KI-Routen (ADR-062) |
| `get_ai_quota`, `choose_ai_plan` | Tarif, Grenzen und Verbrauch des Monats; Tarifwahl im Testbetrieb |

### Medien

- Medien liegen privat unter `<userId>/<sha1>` im Bucket `core-media`; `media_files` registriert jede Datei einmal je Konto, `note_media` folgt per Trigger `notes.media`. Dateien einer Vorlage stehen einmal am Notiztyp ([ADR-066](decisions.md#adr-066--vorlagendateien-einmal-je-notiztyp)).
- Inhalte speichern nur Namen und SHA-1, keine Bytes, Tokens oder Signed URLs. Uploads warten auf bestätigte Cloud-Eltern.
- Vorlagendateien (`_`-Präfix) nennt `media` in `note_type_sources.definition`, sobald ein Inhalt seine Vorlage zeigt. Freigabe und Offline-Manifest rechnen sie jedem Inhalt des Notiztyps zu. Ein weiterer Import ergänzt das Verzeichnis und löscht nichts daraus. Bringt der Abgleich neue Dateien, gelten Downloads von Stapeln mit Inhalten dieses Notiztyps als veraltet.
- In `notes.media` stehen nur Vorlagendateien mit Feldwert im Namen und die aus älteren Importen. Sie überleben Bearbeiten und Bereinigen; ein Reimport ergänzt fehlende auch bei unverändertem Inhalt.

### Katalog und Suche

- Der Katalog führt je Karte alle Such- und Sortierwerte (Lernstand, Flagge, Lernbremse, Tags, Inhaltsform, Bewertungsverlauf); die Cloud verbindet dafür `cards` und `notes` (ADR-055), lokal `replicaCatalog.ts` die Deltazeilen mit den gespeicherten Inhaltswerten; lokale Schreibungen führen sie fort.
- `parseCardSearchQuery` liefert Klauseln, die alle zutreffen müssen. Relative Begriffe löst ein `CardSearchContext` vorher zu festen Grenzen und IDs auf. `matchesCardSearch` wertet sie aus; ein fehlender Wert trifft nie, seine Verneinung immer.
- `catalogSearchIndex.ts` beantwortet jede Seite lokal (ADR-048). `notes.search_fields` nennt je Feld seine Stelle im Suchtext (`{n,s,l}`, Zeichen), sonst den Text (`{n,t}`).
- Große Deltas laden als Seiten nebeneinander, deren Anfänge `list_catalog_steps` nennt, und werden in der Reihenfolge des Cursors geschrieben. Die Seitengröße richtet sich nach der Antwortzeit. Solange eine Lernrunde vorbereitet wird, fordert der Katalog keine weitere Seite an und schreibt keine (`catalogPriority.ts`).
- Eine Seite ist eine Transaktion, weil jede einen großen Teil der Indizes neu schreibt. Wartet ein anderer Aufruf, endet sie nach dem laufenden Teil von 1.000 Zeilen und geht danach weiter; der Cursor rückt erst mit dem letzten Teil vor. Eine Karte oder ein Inhalt mit ausstehender Änderung behält dabei seine lokale Zeile.

### Kartenverwaltung

- Seitenabfragen der Kartenliste warten auf das Nachlesen geänderter Zeilen in den Suchindex, damit keine Seite einen veralteten Stand zeigt.
- Bringt ein Abgleich Karten oder Inhalte von einem anderen Gerät oder Tab, bleibt eine offene Kartenliste stehen, bis alle geladenen Seiten neu gelesen sind, und wechselt dann in einem Schritt. Zurückkommende eigene Änderungen lösen das nicht aus.
- Massenaktionen planen über `coreModel.ts` und schreiben mit einem Repository-Aufruf; Lernstandsänderungen laufen als manuelle Ereignisse. Rückgängig stellt nur Werte zurück, die noch dem Ergebnis entsprechen, Lernstände nur bei unveränderter `studyRevision`.
- Suchen und Ersetzen ändert nur Text zwischen HTML-Tags und plant jeden Inhalt über `coreModel.ts`; Inhalte, deren Kartenmenge sich ändern würde, bleiben unverändert.
- `is:duplicate` kennt nur der vollständige lokale Katalog, nicht die Cloud. Vor dem Laden des Cloud-Tag-Verzeichnisses wird die Outbox gesendet.

### App-Shell und Vorladen

- `preactReactParity.ts` gleicht den Effektzeitpunkt nach Nutzereingaben und die Rückkehr kontrollierter Felder zum gerenderten Wert bei abgelehnter Eingabe an React an. Später eingefügte Elemente nutzen `focusOnMount` statt `autoFocus`. Fokus, Escape und Schließen von Popover und Select im Browser prüfen. React-Modultests decken diese Unterschiede nicht ab (ADR-054).

- Vercel revalidiert HTML und Service Worker; Assets sind unveränderlich, ohne SPA-Rewrite. `apps/web/public/sw.js` startet App-Routen aus dem gespeicherten HTML (Netzstand ab dem nächsten Start), cacht JavaScript nur mit passendem MIME-Typ und behält Assets der letzten zwei Builds (`sw-assets.json`). Kein automatischer Reload: offene Entwürfe bleiben.
- Der Bildschirm der geöffneten URL und der Code der ersten Kontoabfrage laden und starten neben der Sitzungsprüfung. Alle anderen Bildschirm-Chunks lädt das automatische Vorladen nur herunter; ausgeführt werden sie erst bei Absicht oder Aufruf. Hinter dem Anmeldebildschirm laden Kontocode und SQLite samt Worker vor, damit sie nicht erst nach der Anmeldung mit dem Katalog um die Leitung ringen.

## API-Vertrag

- `POST /api/ai/card-variant`, `/card-help`, `/summary` und `/source-cards` sind die einzigen CoRe-Serverendpunkte. Sie teilen `server/aiRoute.ts`, der Browser ruft sie über `aiRouteRequest.ts`; `npm run dev` stellt sie per Vite-Middleware bereit.
- Jede Route verlangt Same Origin oder die Herkunft der Android-App (`https://localhost`), einen Supabase-Bearer (lokal gegen die gecachten JWKS geprüft) und den Serverschlüssel, bevor sie den begrenzten Body liest; sie antwortet mit `no-store`, erzeugt genau einen erzwungenen Tool Call und loggt dessen Kosten auch bei verworfener Antwort.
- Nach der Prüfung der Eingabe belegt die Route einen Platz im [Kontingent](specs/ki.md#kontingent-und-tarif) des Kontos und meldet danach, ob ein Ergebnis entstand (`server/aiQuota.ts`). Ohne freien Platz antwortet sie mit 403, ohne den Anbieter zu fragen (`quota_exhausted`, `not_in_plan`); ist das Kontingent nicht prüfbar, mit 503. Die Anfragen eines Quiz oder Quellenauftrags tragen dieselbe `job.id`.
- Eingaben, Grenzen, Fristen und Antwortprüfung stehen in den `ai*Contract.ts`.
- Modell: `OPENROUTER_MODEL` (`server/aiRoute.ts`), für Varianten je Kartenart `CARD_VARIANT_MODELS`; Reasoning je Route; ZDR, `data_collection: "deny"`; ohne Katalog und Fallback (ADR-011).
- Der OpenRouter-Zugang steht nur in `process.env`; Secrets gehören weder in `VITE_*`, Browsercode, `localStorage`, Exporte noch Logs. Alle anderen Datenzugriffe laufen über die Supabase-Module. Betrieb: [Operations](operations.md).

## Import und Übersetzung

### Ablauf

- Der Worker öffnet die Datei mit `openAnkiPackage` (ZIP64, nur gebrauchte Bereiche aus dem Blob), übersetzt einmal und hält den Graphen bis Commit oder Verwerfen. Medien prüft er, während die Datenbank entpackt.
- Rust (`packages/core/rust`, ADR-063) entpackt Zstandard, liest die SQLite-Datei und gibt Blöcke aus höchstens 500 Notizen mit allen ihren Karten und Bewertungen aus. Jeder Block lässt sich allein übersetzen: `translatePackageFile` verteilt sie bei Paketen mit mehr als 16 Blöcken auf zwei `apkgTranslationWorker` und fügt die Teile in Paketreihenfolge zusammen. Alle Threads leiten die IDs von Stapeln und Notiztypen aus demselben Startwert ab. Fertige Teile liegen bei großen Paketen gepackt im Speicher.
- `ankiCollection.ts` ist der einzige Aufrufer des WebAssembly-Moduls. Größen und Verweise aus dem Paket sind bis zu ihrer Prüfung unglaubwürdig; ein beschädigtes Paket endet mit einer Meldung. Je Paket entsteht eine eigene Instanz, ihr Speicher geht mit ihr.
- Beim Commit reicht der Worker Chunks in Fremdschlüsselreihenfolge direkt an den Datenbank-Worker. Der schreibt die ersten Karten sofort und danach bis zu vier Chunks samt Suchtext (ohne DOM) und Outbox je Transaktion, solange kein anderer Aufruf wartet. Der Main Thread speichert daneben die SHA-1-geprüften Medien in Gruppen und zeigt den Fortschritt. Ein Medienfehler beendet den Import erst nach den Karten.
- `ApkgTranslationReport` nennt Zahlen und Befunde je Notiztyp; Texte und Reihenfolge des Importberichts bildet daraus allein `apkgImportReport.ts`, gleich für Vorschau und Abschluss. Der Bericht lebt nur in der Importsitzung und wird nicht gespeichert.
- Die flüchtige Importsitzung überlebt interne Navigation; nach Neuladen oder Abmelden laufen nur Outbox und Medienqueue weiter. `interruptedImport` (Meta-Store) vermerkt eine begonnene Übernahme bis zu ihrem Ende. Die Cloud-Bestätigung je Import wiederholt sich nach jedem gespeicherten Sync, auch im nächsten Arbeitsbereich des Kontos.

### Reimport

- Reimport ordnet Inhalte per Anki-GUID und Karten per Anki-Karten-ID zu, lokal und über `load_reimport_targets`; persistierte IDs stehen vor dem Schreiben fest. Notizen eines Pakets mit derselben GUID bleiben wie in Anki getrennt: Jede gespeicherte steht für höchstens eine davon, erkannt an der Anki-Karten-ID oder an gleichem Inhalt; sonst entsteht eine neue.
- Paketbewertungen gehen nur an neue Karten, mit `resume` an alle; Ereignis-IDs sind stabil. Tags werden dreiseitig gegen `importedTags` zusammengeführt; eine Notiz mit `mod` älter als `importedAnkiModifiedAt` schreibt nichts.
- Vorhandene Stapel behalten Name, Oberstapel und Einstellungen; ohne Anki-ID erkennt sie der Reimport an Oberstapel und Name. Neue entstehen unter dem Pfad ihres persistierten Oberstapels.

### Note-Übersetzung

- Die Übersetzer-Registry erkennt in fester Reihenfolge: native Bildverdeckung, „Multiple Choice for Anki“, Quizvorlagen mit einem Feld je Option oder einem für alle und Buchstaben, Ziffern, einer Markierung je Option oder der ersten Option als Lösung, deren Script die Optionen aufbaut (Notizen ohne solche Lösung gehen an den generischen Übersetzer), Image Occlusion Enhanced, AnKing-/Ankizin-Familie, Anki-Standardtypen, generischer Übersetzer. Jeder Inhalt trägt `translator: { id, version }`.
- Standardtypen zählen nur mit unveränderten Standardvorlagen, weil Anki `originalStockKind` auch an geklonte Notiztypen vergibt.
- Der generische Übersetzer leitet Feldrollen aus der Position im Template ab, das `compileSafeTemplate` ohne Scripts auswertet. Ein Inhalt, der zu keinem Übersetzer passt, wird Feldliste (`field-list`), statt verloren zu gehen.
- Der Lernstand folgt einem FSRS-7-Replay der vollständigen Historie, sonst Ankis FSRS-Gedächtnis, klassischem Intervall oder bleibt neu.
- Medien zählen nur aus `src`, `poster` und `[sound:…]`; je SHA-1 bleibt eine Datei, nur referenzierte kommen mit. Vorlagen mit Scripts behalten dazu jede Datei mit `_` am Anfang, deren Name in Vorlage, CSS oder einem ihrer Scripts steht.
- `noteTypeSources` (Vorlage je Notiztyp) und `noteSources` (rohe Feldwerte je Inhalt) sind die Eingabe jeder Neuübersetzung. Ankis Format- und Templatedetails stehen in der [Anki-Referenz](anki-format-analysis.md).

### Neuübersetzung

- `TRANSLATOR_VERSIONS` nennt die Version je Übersetzer. Nach dem Sync prüft `runAccountRetranslation` einmal je Übersetzerstand und Gerät die Kandidaten aus `list_retranslation_candidates`. Vorher lädt es alle Notiztypen neu, weil eine ältere App beim Abgleich verwirft, was sie davon nicht kennt.
- Karten behalten Identität und Lernstand. Würde eine Karte mit Lernstand entfallen, fehlt die Eingabe (Image Occlusion Enhanced) oder wartet eine lokale Änderung, bleibt der Inhalt unverändert.
- Geschrieben werden nur geänderte Inhalte, mit `importedContentRevision` = `contentRevision`.

## Lernen und Prüfungsplanung

### Lernen

- `reviewService.ts` baut die Tagesqueue aus Lernständen, Ereignissen des Lerntags und Stapeloptionen und liefert die begrabenen Schlüssel; die Sitzung hält die gezeigte Karte, bis sie bewertet ist.
- `scheduler.ts` kapselt `ts-fsrs`. Die Prüfungsplanung simuliert Laufbahnen über dieselbe FSRS-7-Planung samt Easy Days, nur ohne Buchführung zwischen den Antworten.
- Eine Neuplanung ist genau ein manuelles `ReviewEvent`, das alten und neuen Termin festhält.
- `newCardsTodayOverride` gilt für einen Stapel und Lerntag; eine Änderung des Neulimits hebt ihn auf.

### Prüfungsplanung

- Pläne liegen in `schedulerPreferences.examPlanning` (Version 3) im Profil und werden von `examPlanSettings.ts` validiert; andere Formate liest die App nicht, frühere haben Migrationen einmalig umgestellt.
- `examPlanning.ts` ist die öffentliche Planungsschnittstelle; die Kontaktplanung in `examContactPlanning.ts` ist privat, deterministisch und teilt mit der Lastverteilung ein Hauptthread-Budget.
- `workspaceHydrationService.loadExamPlanningData` lädt Lernstände über `list_account_card_study_states` und ersetzt sie durch noch nicht synchronisierte Antworten.
- Die Zeitzone aller Prüfungsansichten liefert `getLearningTimeZone` (Profil, sonst Browser, sonst UTC).
- Die Tagescheckliste besitzt `examDailyTasks.ts` mit Grenzen in `EXAM_PLANNING_LIMITS`; `deckCommands.ts` mischt sie in den Profilstand.
- `createExamSessionDecks` und `Treffer lernen` markieren ihren transienten Wurzelstapel mit `plannedOrder`; nur dann hebt `reviewService.ts` Mengengrenzen auf und erhält die Reihenfolge, ohne die Planung zu kennen.
- Ohne Verbindung meldet die Prognose `offline`, die Tagesaufgaben arbeiten mit den gespeicherten Zielen und der Sitzungsstart mit den lokalen Zielkarten.

## KI und Lerninhalte

### Varianten und Lernhilfe

- Varianten entstehen nur aus der bereinigten Quelle einer Karte (`cardVariantSource`; Art `basic`, `type-in`, `cloze`, `choice`). Vor der Mutation prüft der Vertrag Anzahl, Schema, Änderung, Duplikate, Größen und den aktuellen Inhalt.
- Antwort, Eintippvergleich, Lückenlösung, Options-IDs und Richtigkeit kommen beim Darstellen von der Karte. Eine Auswahl-Variante speichert Stamm und Optionen in `front`/`back`, umformulierte Optionstexte in `meta.options`. `clozeSyntax.ts` zerlegt Anki-Lücken für Renderer und Vertrag.
- `not_rephrasable` (422) oder drei Abweisungen in Folge (`AI_CARD_VARIANT_REJECTIONS`) vermerkt die Karte in `variantRefusal`, gültig bei gleicher `contentRevision`; `activeVariantRefusal`, `catalogEntryWithNote` und die Katalog-RPCs werten gleich aus.
- Geänderter Text einer behaltenen Karte, auch per Reimport, macht ihre aktiven Varianten veraltet (`meta.outdated`); eine Neuerzeugung ersetzt sie.
- `aiCardHelp.ts` bildet den Kartentext der Lernhilfe: ohne Quellenfelder und Bildverdeckungen, eine Lücke verdeckt nur sich selbst.

### Karten aus einer Quelle

- `aiSourceCardsContract.ts` prüft je Schritt Anfrage und Antwort: Strukturfehler verwerfen sie ganz, ungültige, unbelegte oder doppelte Einträge fallen einzeln heraus. `aiSourceCards.ts` zerlegt die Quelle im Browser in belegte Einheiten (PDF-Seite, Zeilenblöcke, Tabellenzeilen mit Kopfzeile); ein Abschnitt wird direkt zu Karten, mehrere werden parallel analysiert, gemeinsam ausgewählt und mit ihren Einheiten formuliert; `requestAiSourceCards` prüft jede Antwort erneut. Gespeichert wird erst bei der Übernahme über `saveManualNote`.

### Zusammenfassungen und Mindmaps

- Online liegen sie in `learning_summaries` (eine Zeile je Fassung), `learning_mind_maps` (Zeilen-ID = Stapel-ID) und `learning_quizzes` (eine Zeile je Quiz), mit `document` als versioniertem JSONB, Owner-RLS, Fremdschlüssel auf den eigenen Stapel und `deleted_at` (ADR-043).
- Die Datenbank vergibt `revision` und `updated_at` per Trigger; `cloudLearningDocuments.ts` schreibt nur gegen die bekannte Revision. Ohne Supabase-Client bleibt alles lokal.
- Speichern schreibt zuerst lokal und lädt dann hoch; offline Gespeichertes bleibt als ausstehend markiert und wird beim nächsten Öffnen abgeglichen.
- Konflikte: Eine Zusammenfassung erhält eine `Konfliktfassung von …`, das Original den Cloudstand. Ein Quiz ergänzt den Cloudstand um die eigenen Durchgänge. Bei einer Mindmap gewinnt der zuletzt gespeicherte Stand; ein gleichzeitiges erstes Speichern (`23505`) gilt auch als Konflikt.
- Mindmap-Bilder liegen lokal unter ihrem SHA-1 und online im privaten Bucket `learning-mind-map-images` (`<userId>/<sha1>`). Sie werden vor der Map hochgeladen und erst freigegeben, wenn keine lokale und keine Online-Map sie mehr nutzt.
- Erweiterungen des Dokumentformats sind optional, damit ältere Fassungen lesbar bleiben. In Mindmaps bilden `parentId` die azyklische Hierarchie und `edges` unabhängige Querverbindungen.
- Mindmap-Operationen besitzt `learningMindMaps.ts`, der Screen nur Auswahl, Gesten und Ansicht. Autospeichern über `latestSaver.ts` überschreibt nie einen neueren Stand mit einem älteren.
- `aiLearningSummary.ts` verarbeitet nur vollständig geladene Inhalte des gewählten Stapelbaums, je Inhalt eine Einheit. `aiLearningSummaryContract.ts` ist die einzige Quelle des Prompts und trennt Anweisung, Einstellungen und nicht vertrauenswürdiges Material.
- Die App setzt die Antwort zu semantischem HTML zusammen; `mindMapFromSummary` liest genau dieses HTML. Eine Signatur des erzeugten Baums erlaubt, ihn später nur unbearbeitet zu ersetzen.

## Pflege dieser Datei

Hinein gehört:

- **Eigentümer:** welches Modul welchen Zustand, welche Regel oder welche Grenze besitzt.
- **Invarianten,** die über Modulgrenzen hinweg gelten.
- **Öffentliche Schnittstellen:** Routen, RPCs, Tabellen, Buckets, Speicher- und Datenbanknamen, Outbox-Arten und persistierte Schlüssel.
- **Gründe,** die der Code nicht zeigt; Abwägungen zwischen Alternativen gehören in ein ADR.

Nicht hinein gehört:

- Funktions- und Exportlisten, Algorithmen Schritt für Schritt, Aufzählungen von URL-Parametern, Einstellungsbereichen oder Zuständen.
- Maße, Breakpoints, Tastenkürzel, Messwerte und Etappenkürzel aus der Planung.
- Was die [Specs](specs.md) fachlich regeln, offene Umbauten ([TODO](todo.md)) und Betriebsabläufe ([Operations](operations.md)).

Probe: Ein Satz gehört nicht hinein, wenn er falsch wird, sobald man eine Funktion umbenennt oder umbaut, ohne dass sich ein Vertrag ändert.

Form: Stichpunkte oder Tabellenzeilen, je ein Gedanke.
