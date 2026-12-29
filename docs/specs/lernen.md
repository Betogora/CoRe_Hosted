## 5. Lernen

Die Lernlogik bestimmt Termine, Tagesmenge und den Wechsel zwischen Karte und Varianten. Sie ist eine reine Funktion aus Stapeleinstellungen, Lernstand und Bewertungsverlauf.

### Lernphasen und Bewertungen

```schaubild
Titel: Phasen einer Karte
Folge: Normaler Weg
Neu | noch nie beantwortet
-> erste Antwort
Lernen | Lernschritte nach 1 und 10 Minuten
-> letzter Schritt „Gut“ oder jederzeit „Leicht“
Wiederholung, jung | Abstände in Tagen nach dem Gedächtnismodell; ab der Stapelschwelle können Varianten erscheinen
-> Haltbarkeit ab 21 Tagen
[erfolg] Wiederholung, reif | die Erinnerung hält mindestens drei Wochen
Pfeil: „Nochmal“ in der Wiederholung zählt als Fehler
Folge: Nach einem Fehler
[gefahr] Wiederlernen | Schritt nach 10 Minuten, die Haltbarkeit bricht ein
-> „Gut“ oder „Leicht“
Wiederholung, jung | zunächst kurze Abstände, bis die Haltbarkeit wieder wächst
```

- Es gibt vier Bewertungen: `Nochmal`, `Schwer`, `Gut`, `Leicht`. Geplant wird mit FSRS-7 und den offiziellen Standardparametern ([ADR-044](../decisions.md#adr-044--fsrs-7-scheduler-und-reife-aus-der-haltbarkeit)); keine persönliche Optimierung.
- Standard sind 93 % Zielerinnerung, Lernschritte nach 1 und 10 Minuten und ein Wiederlernschritt nach 10 Minuten; jeder Stapel kann abweichen.
- `Gut` geht einen Lernschritt weiter und führt nach dem letzten in die Wiederholung. `Leicht` beendet die Lernphase sofort. `Schwer` bleibt mit kürzerem Abstand in der Phase. `Nochmal` beginnt die Lernschritte von vorn und führt aus der Wiederholung ins Wiederlernen.
- Eingestellte Lernschritte haben Vorrang vor einem längeren Abstand aus dem Modell.
- Jede Bewertung nennt vorab ihren Abstand; angezeigter und angewandter Wert sind derselbe.
- Jede Bewertung wird als unveränderliches Ereignis mit gemessener Antwortzeit gespeichert; der Lernstand ergibt sich daraus. Nur das [Zurücknehmen in der Sitzung](#lernsitzung) entfernt ein Ereignis.
- **Bewusst nicht:** KI-Erzeugung beim Antworten; interne Schedulerzustände in der Oberfläche.

### Lernverlauf einer Karte

Die Leseseite zeigt typische Bewertungsketten, die Wirkung jeder Bewertung, den Einfluss der Zielerinnerung und die erste Variante je Stapelschwelle, berechnet mit dem echten Scheduler unter festen Annahmen (Antwort zum Termin, Standardlernschritte, eine aktive Variante); keine Zusage für einzelne Karten.

### Reife und Haltbarkeit

- Haltbarkeit sind die Tage, bis die Erinnerung auf 90 % fällt. Sie folgt dem Gedächtnis; eine höhere Zielerinnerung verkürzt nur die Abstände.
- Eine Karte in der Wiederholung ist ab 21 Tagen Haltbarkeit `Reif`, darunter `Jung`; Lern- und Wiederlernphase zählen als `Lernen`.
- Reife wird bei jeder Antwort neu aus dem Lernstand abgeleitet; ein Fehler senkt sie sofort.

### Lerntag und Vorziehen

- Ein Lerntag beginnt zum kontoweiten Tagesbeginn in der Zeitzone des Profils, ersatzweise des Browsers.
- Wiederholungen werden tageweise freigegeben und sind am ganzen Fälligkeitstag verfügbar. Lernschritte haben minutengenaue Termine.
- Das kontoweite Vorziehfenster (Standard 20 Minuten) zeigt einen Lernschritt früher, wenn er am selben Lerntag weniger als das Fenster entfernt liegt. Wiederholungen werden nie vorgezogen, nichts über die Tagesgrenze.
- Ein fälliger Lernschritt kommt wie in Anki als nächste Karte, einer im Vorziehfenster erst nach den übrigen Karten. Warten nur noch spätere Lernschritte, endet die Runde vorläufig; die Karten bleiben `Offen`.
- Eine von Hand auf einen künftigen Lerntag gesetzte Karte bleibt bis dahin in jeder Phase zurückgestellt.

### Tagesrunde und Limits

```schaubild
Titel: Wie die Tagesrunde eines Stapels entsteht
Folge:
Alle Karten des Stapelbaums
-> ohne ausgesetzte, zurückgestellte, begrabene und Konfliktkarten
Heute relevant | fällige Wiederholungen, Lernschritte, neue Karten
-> Limits des Stapels und seiner Elternstapel
Tagesrunde | Wiederholungen vor neuen Karten
-> Reihenfolge des gestarteten Stapels
[erfolg] Sitzung | stabiler Plan ab dem Start
Pfeil: jede Karte zählt genau einmal
Gruppe: Tagesstand
Neu | ausgewählte neue Karten
Offen | heutige Lernschritte, auch noch nicht verfügbare
Fällig | ausgewählte Wiederholungen
[erfolg] Gelernt | heute beantwortet, kein weiterer Schritt heute
```

- Jeder Stapel hat ein Tageslimit für neue Karten und eines für Wiederholungen. Das Wiederholungslimit umfasst fällige Karten, Lernschritte aus Vortagen und neue Karten; Wiederholungen haben Vorrang.
- Lernschritte desselben Tages umgehen die Limits.
- Wird ein Stapelbaum gelernt, braucht eine Karte Budget in ihrem Stapel und in allen Elternstapeln bis zum gestarteten Stapel. Ein direkt gestarteter Unterstapel beachtet die Eltern darüber nicht.
- Der gestartete Stapel bestimmt die Reihenfolge: fällige zuerst, neue zuerst oder gemischt; neue nach Alter oder stabilem Tageszufall, fällige nach Überfälligkeit oder Abrufwahrscheinlichkeit.
- Der Sitzungsstart bildet einen stabilen Plan. Nachgeladene Karten gehören dazu; ein Nachladefehler verkleinert den Tagesumfang nicht und täuscht keinen Abschluss vor.
- Eine Karte zählt genau einmal, auch wenn sie als Variante oder mehrfach erscheint. Sie ist `Gelernt`, sobald heute kein weiterer Schritt ansteht.
- Halten nur die Limits Karten zurück, sagt CoRe das und nennt, wie viele fällige und neue Karten warten.
- Ist das Tagesziel erreicht, lassen sich für einen Stapel zusätzliche neue Karten nur für den aktuellen Lerntag freigeben. Wiederholungen rücken dadurch nicht vor; ein geändertes Limit hebt die Freigabe auf.

### Lernerinnerungen

- Nur die installierte App erinnert, auf Wunsch einmal am Tag zu einer gewählten Uhrzeit. Das Gerät plant die Benachrichtigung selbst; kein Server ist beteiligt, und jedes Gerät hat seine eigene Einstellung.
- Die Erinnerung nennt, wie viele Karten beim Verlassen der App noch offen waren. Ist die Tagesrunde geschafft, entfällt sie für diesen Lerntag; für die Tage danach nennt sie keine Zahl.
- Geplant wird für sieben Tage ab der letzten Nutzung; wer länger wegbleibt, wird nicht weiter erinnert. Solange die App offen ist, erscheint keine Erinnerung. Android darf sie bis zu einer Stunde später zeigen, um Strom zu sparen.

### Anzeigen außerhalb der App

Die installierte App zeigt den Lernstand auch, während sie im Hintergrund ist. Alle Anzeigen entstehen auf dem Gerät aus dem Stand beim Verlassen; was auf anderen Geräten gelernt wird, kennen sie erst nach dem nächsten Öffnen. Mit dem Abmelden und beim Kontowechsel verschwinden sie.

- **Widgets** im Aussehen von CoRe, hell und dunkel wie in der App gewählt, je nach Gerät auch auf dem Sperrbildschirm: `Heute` nennt das Tagesziel mit denselben Zahlen und Worten wie die App, `Angepinnte Stapel` zeigt deren Zähler, `Nächste Prüfung` die Tage bis zum Termin und die Karten für heute, `Lernserie` den Streak und die Woche. Mit dem Ende des Lerntags verlieren sie die Zahlen des Tages, statt veraltete zu zeigen. Karteninhalte zeigt keines.
- **Laufendes Lernen:** Wer eine Lernsitzung mit offenen Karten oder einen laufenden Lerntimer verlässt, sieht eine Benachrichtigung mit Stapel, offenen Karten und Restzeit. Sie endet beim Öffnen der App, mit dem Lerntimer oder nach einer Stunde. Läuft der Lerntimer im Hintergrund ab, meldet das Gerät das, sofern die Benachrichtigung noch da ist. Der Lerntimer lässt sich dort anhalten, fortsetzen und zurücksetzen; die App übernimmt das.
- **Lernerinnerung:** `Jetzt lernen` öffnet die Lernsitzung, `In 1 Stunde erinnern` verschiebt sie, ohne die App zu öffnen.
- **App-Symbol gedrückt halten:** `Lernen`, `Neue Karte` und die ersten beiden angepinnten Stapel.
- **„Nicht stören“:** Auf Wunsch bleibt das Gerät still, solange der Lerntimer läuft. CoRe fragt einmal, beim zweiten Lerntimer; ein selbst eingeschaltetes „Nicht stören“ bleibt an.
- **Zahl am App-Symbol:** offene Karten des Lerntags, nur auf Geräten, deren Startbildschirm eine Zahl von der App annimmt.
- Ein Tippen führt zu dem, was angezeigt wird: die Prüfung in ihre Einheit, die Lernserie in die Statistik, alles andere direkt in die Lernsitzung: in die noch offene, sonst in den gemeinten oder den ersten Stapel mit offenen Karten; ist nichts offen, nach `Heute`. Ein offener Entwurf ist dabei geschützt wie bei jedem Wechsel des Bereichs.
- Laufendes Lernen und die Zahl am App-Symbol sind anfangs an und je Gerät abschaltbar. Benachrichtigungen erscheinen erst, wenn sie erlaubt sind; gefragt wird beim Einschalten und einmal beim ersten Lerntimer, nie beim Start. Sind sie verboten, erinnert eine durchgestrichene Glocke neben dem laufenden Lerntimer daran.

### Begraben und Zurückstellen

- Wie in Anki lässt sich je Stapel einstellen, ob neue, fällige und tagesübergreifende Lernkarten warten, wenn heute schon eine Geschwisterkarte desselben Inhalts dran war. Standard ist aus.
- Eine begrabene Karte wartet bis zum nächsten Lerntag, verbraucht kein Limit und behält Lernstand und Termin. Lernschritte des Tages werden nie begraben.
- `Zurückstellen` nimmt eine einzelne Karte auf dieselbe Weise bis zum nächsten Lerntag aus Runde und Tageszahlen.
- Beides wird nicht an der Karte gespeichert, sondern folgt aus den Ereignissen des Lerntags; es übersteht Reload und endet mit dem Tagesbeginn.

### Easy Days

- Je Wochentag gilt kontoweit eine Stufe `Normal`, `Weniger` oder `Minimal` ([ADR-019](../decisions.md#adr-019--easy-days-als-globaler-wochenrhythmus)).
- Easy Days verschiebt nur neu berechnete Wiederholungstermine innerhalb des Spielraums, den der Scheduler ohnehin hat, hin zu Tagen mit geringerer erwarteter Last und höherer Stufe.
- Es ändert nur Termin und Abstand, nie den Gedächtniszustand; Vorschau und Speichern rechnen mit derselben Last.

### Lernsitzung

- Jeder Start öffnet sofort die Lernsitzung und zeigt einen Platzhalter, bis die erste Karte da ist. Abbrechen führt zum Ausgangspunkt zurück; eine Sitzung ohne Karten lässt die Ansicht, aus der sie kam, unverändert.
- Vor dem Aufdecken zeigt die Sitzung nur den Lerninhalt, ohne Hinweis auf Herkunft, Variante, Reife oder Planung.
- Sie nennt Stapel und Tagesfortschritt, aber keine Kartenposition.
- Die Karte wechselt erst mit ihrer Bewertung; die nächsten samt Medien werden währenddessen vorbereitet.
- Die automatische Wiedergabe der CoRe-Tonspieler ist pro Stapel einschaltbar und standardmäßig aus. Es gilt die Einstellung des gestarteten Stapels. CoRe spielt auf der sichtbaren Lernkarte die Töne der Vorderseite und beim Aufdecken nur neu hinzugekommene Töne. Beim Kartenwechsel endet die Wiedergabe. Wer die Wiedergabe anhält, stoppt auch die weiteren Töne dieser Seite.
- Der Schalter hat keinen Einfluss auf Videos, Sprachausgabe oder Ton, den eine Originalvorlage ohne Bedienelemente selbst startet. In Vorschau und Editor starten CoRe-Tonspieler nur von Hand.
- Kein eigener Sitzungsstand: Nach Reload, Verlassen und Sync folgt der Fortschritt aus gespeicherten Bewertungen und Lernständen.
- Das Ende nennt die Zahl beantworteter Karten und führt zum Ausgangspunkt zurück. Ein Reload erhält Sitzung und Rückweg; fremde Rücksprungziele werden nicht angenommen.
- In der installierten App bleibt der Bildschirm während der Sitzung an, bis sie fünf Minuten lang niemand berührt.
- Fehlt ein Stapel oder eine Karte, folgt eine verständliche nächste Aktion; nie öffnet sich stillschweigend eine andere.
- In der Sitzung wirken sofort Flagge, Markierung, Reihenfolge und Timer, Aussetzen nach Rückfrage. Editor und Stapeleinstellungen öffnen sich über der Sitzung und führen zur selben Karte zurück; gespeicherte Einstellungen gelten sofort.
- Aussetzen pausiert die Karte samt Varianten, ohne ihren Lernstand zu ändern; sie fehlt dann in Runde, Tageszahlen und Fortschritt. Nach dem Reaktivieren ist ein vergangener Termin sofort wieder relevant.
- Löst eine Bewertung die Lernbremse aus, weist die Sitzung einmal darauf hin.
- Bewertungen und Aussetzen der laufenden Sitzung lassen sich rückwärts zurücknehmen, mit dem Lernstand von davor; eine Bewertung verschwindet auf allen Geräten aus Verlauf, Statistik und Tageszahlen. Flagge, Markierung oder Aussetzung sperren das für frühere Bewertungen derselben Karte; Kartenreihenfolge, neuer Lerntag oder Verlassen beenden es.
- Inhalte mit Vorlese-Angabe aus Anki lassen sich über die Sprachausgabe des Geräts vorlesen: Text, Sprache, Tempo und bevorzugte Stimme wie in der Vorlage, eine Lücke als „Lücke“. Auf der Antwortseite stehen auch die Texte der Frage bereit.
- In der Sitzung lassen sich die [Zusammenfassungen](lernmaterialien.md#zusammenfassungen) des Stapels lesen und von Hand schreiben, ohne dabei Karten zu bewerten; ein ungespeicherter Entwurf fragt beim Verlassen nach.

### Lerntimer

- Je Konto ein Timer je Browser, in echter Uhrzeit über Navigation, Reload und Tabs hinweg, ohne Konto und Simulation.
- Dauer: ganze Minuten, Vorschläge 10, 25, 50 (Standard 25).
- Läuft oder pausiert er, ist er überall sichtbar und pausier- und fortsetzbar, zurücksetzbar nur pausiert. Sein Ablauf wird gemeldet.
- **Bewusst nicht:** Töne, automatische Pausenzyklen.

### Freigabe der Varianten

Bei eingeschaltetem CoRe-Modus kommen gefestigte Karten im Review nur noch als Varianten, eine nach der anderen ([ADR-039](../decisions.md#adr-039--core-modus-anaus-und-variantenkette)). Die Freigabe entscheidet, ob eine Variante kommt, die Kette, welche.

```schaubild
Titel: Wann statt der Karte eine Variante abgefragt wird
Folge: Alle fünf Bedingungen müssen gelten
CoRe-Modus | im Stapel der Karte eingeschaltet
-> und
Phase | die Karte ist in der Wiederholung
-> und
Letzte Bewertung | war nicht „Nochmal“
-> und
Haltbarkeit | erreicht die Schwelle des Stapels
-> und
Abstand | seit der letzten Antwort mindestens drei Tage, ohne bekannten Zeitpunkt seit Fälligkeit minus Intervall
-> dann
[primär] Kette | die nächste Variante nach der erreichten Stufe
Pfeil: sonst
Gruppe:
Originalkarte | wird selbst abgefragt; die Kette wartet
```

- Die Schwelle `Haltbarkeit für Varianten` beträgt je Stapel 7 (Standard), 21 oder 60 Tage. Die Zielerinnerung ändert sie nicht, sondern nur, wann eine Karte sie erreicht; die Einstellung nennt dafür einen berechneten Beispieltag. Der Mindestabstand schützt vor kurzen Abständen nach `Schwer`, beim Vorziehen und in Prüfungssitzungen.
- Die Kette besteht aus den aktiven Varianten, die ältesten zuerst, höchstens so viele, wie der Stapel je Karte erlaubt (1 bis 3). Der Lernstand merkt sich die erreichte Stufe; Stufe 0 ist die Karte selbst.
- Nach einer Variante führen `Gut` und `Leicht` zur nächsten Stufe, `Schwer` wiederholt die Variante, `Nochmal` geht eine Stufe zurück. Antworten auf die Karte selbst ändern die Stufe nicht.
- Nach der letzten Variante kommt die, deren Formulierung am längsten nicht gesehen wurde; `Schwer` wiederholt auch dann die eben gefragte.
- Eine Antwort auf eine Variante wirkt auf den Lernstand der Karte wie eine Antwort auf die Karte selbst. Nach `Nochmal` bricht die Haltbarkeit ein; Varianten kommen erst wieder, wenn die Freigabe erneut offen ist.
- Die Stufe wird mit jeder Antwort gespeichert und synchronisiert; das Zurücknehmen einer Antwort stellt sie wieder her.

### Varianten im Review

- Vor der Antwort deutet nichts auf eine Variante hin. Erst danach ist sie gekennzeichnet, und die Originalkarte lässt sich aufdecken.
- Von dort führt der Weg in die Variantenverwaltung der Karte und zurück in die Sitzung.
- Fehlt eine Variante oder ist sie fehlerhaft, wird die Karte selbst abgefragt.
- Eine Variante ersetzt nur Frage und Antwort; Hinweise, Zusatz und Quelle bleiben. Vorgelesen wird nur, was die Variante unverändert übernimmt.
- Persönliche Lerndaten werden nie in einer Variante gespeichert.

### Varianten verwalten

- Jede Variante ist `aktiv`, `ausgeschlossen`, `gemeldet` (inhaltlich falsch oder unklar formuliert) oder `veraltet`. Die Verwaltung nennt, was bei der nächsten Abfrage kommt: die Variante oder das Original samt Grund.
- Ändert sich Frage oder Antwort der Karte, werden ihre aktiven Varianten `veraltet` und nicht mehr abgefragt.
- Varianten lassen sich bearbeiten, ausschließen, wieder aufnehmen, ersetzen und löschen. Eine aktive Variante lässt sich auch bei erreichter Höchstzahl ersetzen, eine inaktive nur mit freiem Platz; die bisherige Variante bleibt, bis die neue gespeichert ist. Eine bearbeitete Variante gilt als eigene und wird von einer Neuerzeugung für den Stapel nicht ersetzt.
- Ausgeschlossene und gemeldete Varianten lassen sich wieder aufnehmen, solange die Höchstzahl aktiver Varianten nicht erreicht ist; veraltete nicht.
- Löschen entfernt die Variante auf allen Geräten; Karte und Lernstand bleiben.

### CoRe-Modus

- Der CoRe-Modus ist je Stapel `An` oder `Aus`.
- Standard ist `An`; ein ausgeschalteter Stapel bleibt aus. Einschalten wirkt sofort; die Information zur KI-Verarbeitung bleibt am Schalter erreichbar.
- CoRe-Modus, Schwelle und Zahl aktiver Varianten gehören nicht zu Lernprofilen und bleiben bei einem Profilwechsel unverändert.
- **Nur Varianten:** Für einen Stapelbaum mit eingeschaltetem CoRe-Modus lassen sich die fälligen Karten lernen, die jetzt eine Variante abfragen, die am längsten fälligen zuerst. Die Freigabe gilt unverändert, die Antworten zählen wie in der Tagesrunde. Eine vergessene Karte verlässt die Sitzung, weil ihr Original folgt.
- Fehlen dafür Varianten, nennt CoRe die Zahl der fälligen Karten, die sie bräuchten, und bereitet sie auf Wunsch vor.
- **Bewusst nicht:** eine eigene Betriebsart je Stapel nur mit Varianten; `Nur Varianten` ist eine einzelne Sitzung.
