## 10. Sync, Offline und Rückgängig

### Lokal zuerst

Bewertungen und Änderungen an Karten oder Notizen werden zuerst auf dem Gerät gespeichert und danach mit dem Konto synchronisiert ([ADR-034](../decisions.md#adr-034--persistenz-web-replica-und-sync)).

```schaubild
Titel: Weg einer Änderung
Folge:
Änderung | Bewertung, Bearbeitung, Import
-> sofort
Auf dem Gerät gespeichert | übersteht Reload und Browserende
-> Sync
[info] Konto | erst senden, dann laden, dann Status
-> nächster Sync dort
Andere Geräte
Pfeil: nur wenn zwei Geräte denselben Text unterschiedlich geändert haben
Gruppe:
[warnung] Konflikt | betrifft nur diesen Inhalt; beide Fassungen bleiben bis zur Entscheidung
```

- Ausstehende Änderungen gelten nie als gespeichert im Konto und sind als ausstehend erkennbar; Schließen oder Neuladen mit ihnen fragt nach, auch offline.
- Die App ist ohne Netz nutzbar, soweit die Daten auf dem Gerät liegen.

### Sync und Konflikte

- Manueller und automatischer Sync sind derselbe Ablauf.
- Der automatische Sync läuft nach Änderungen, bei Netzrückkehr, beim Verlassen oder Ausblenden der Seite und in einem wählbaren Intervall; er lässt sich abschalten, dann wird von Hand synchronisiert.
- Solange alles läuft, meldet die App nichts; sichtbar werden nur Offline, Fehler und Konflikte.
- Lernstand und Inhalt sind getrennt: Eine Bewertung auf einem Gerät und eine Inhaltskorrektur auf einem anderen erzeugen keinen Konflikt.
- Bewertungen gehen nie verloren: Die Ereignisse beider Geräte bleiben, das jüngste bestimmt den Lernstand. Bei Neuplanungen bestimmt die spätere Aktion den Termin.
- Haben zwei Geräte dieselbe Sache geändert, führt CoRe das zusammen, soweit es geht ([ADR-060](../decisions.md#adr-060--änderungen-zweier-geräte-zusammenführen)):

| Beide Geräte ändern | Ergebnis |
| --- | --- |
| verschiedene Felder, Optionen oder Einstellungen | beide Änderungen gelten |
| Tags | hinzugefügte und entfernte Tags beider Geräte gelten |
| Stapelplatz, Flagge, Aussetzen, Name oder dieselbe Einstellung | die spätere Änderung gilt |
| Inhalt auf einem gelöscht, auf dem anderen bearbeitet oder neu angelegt | der Inhalt bleibt, mit Stapel und Karten |
| Inhalt auf einem gelöscht, auf dem anderen nur gelernt, auch mit dabei entstandenen KI-Varianten | der Inhalt wird gelöscht |
| Abfrage auf einem entfernt, ihre Karte auf dem anderen verschoben, markiert oder gelernt | die Karte geht mit ihrer Abfrage |
| denselben Text | CoRe fragt; bis dahin gilt die Fassung im Konto |

- Gefragt wird nur beim selben Text. CoRe zeigt beide Fassungen; sie lassen sich einzeln, je Gruppe oder alle zusammen entscheiden oder zurückstellen. Eine nicht gewählte Fassung geht erst mit der Entscheidung verloren. Verschwindet die Textstelle, entfällt die Frage.
- Hat ein bearbeiteter Text nach dem Zusammenführen keinen Platz mehr, etwa eine Option nach dem Wechsel der Kartenart, bleibt er als eigenes Feld am Inhalt.
- Karten mit offener Entscheidung bleiben außerhalb der Lernrunde und sind in der Kartenverwaltung gekennzeichnet.
- Ist eine App zu alt für die Schnittstelle des Kontos, sagt sie das und bittet um Aktualisierung. Nicht gesendete Änderungen bleiben auf dem Gerät.

### App-Start und neues Gerät

- Ein eingerichtetes Gerät zeigt sofort den lokalen Stand, vor jedem Netzabgleich, und startet auch offline mit der gespeicherten Anmeldung ([ADR-038](../decisions.md#adr-038--anmeldung-und-sitzungsstart)).
- Online bestätigt der Server die Anmeldung parallel; lehnt er sie ab, erscheint die Anmeldung mit Hinweis.
- Ein neues Gerät wartet nur auf den ersten Teil der Kontodaten; der Rest lädt fortsetzbar im Hintergrund.
- Scheitert dieser erste Abruf, bietet CoRe Wiederholen an und zeigt nie ein scheinbar leeres Konto.

### Große Bestände

- Start, Kartenliste und Lernstart laden nie ganze Stapel, sondern ein Verzeichnis aller Karten und die Inhalte bei Bedarf.
- Liegt das Verzeichnis vollständig auf dem Gerät, laufen Suche, Sortierung und Blättern lokal, online wie offline.
- Solange es unvollständig ist, wird durchsucht, was schon da ist, und das wird gesagt. Suchbegriffe, die alle Karten brauchen, warten auf das vollständige Verzeichnis.

### Offline lernen

- Eine Sitzung hält die nächsten Karteninhalte vor, bei sparsamer oder langsamer Verbindung weniger.
- Fällt das Netz aus, läuft die Sitzung mit dem Vorrat weiter und pausiert dann, ohne fällige Karten zu überspringen; bei Netzrückkehr lädt sie selbst weiter.
- Ein Stapel lässt sich ausdrücklich offline verfügbar machen: Karten, Inhalte, Varianten und Medien werden fortsetzbar geladen und gelten erst nach Prüfung auf Vollständigkeit als verfügbar.
- Die installierte App lädt von selbst alle Karteninhalte des Kontos, im WLAN auch die Medien der Karten der nächsten drei Tage. Bei Datensparen lädt sie nichts voraus, und sie hört auf, bevor der Speicher knapp wird.

### Speicherplatz

- Wird der Speicher knapp, entfernt CoRe nur im Konto bestätigte Inhalte und Medien, die nicht ausdrücklich offline verfügbar sind. Ausstehende Änderungen, Konflikte, Downloads und gerade gelernte Karten bleiben.
- CoRe nennt den belegten Speicher und warnt, wenn der Browser ihn räumen darf.
- Programmteile werden erst bei absehbarer Nutzung vorgeladen, nie pauschal bei sparsamer oder langsamer Verbindung.

### Rückgängig und manuelle Ereignisse

- Sofort- und Massenaktionen an Karten lassen sich direkt zurücknehmen. Rückgängig ist eine neue, synchronisierte Änderung: Eine inzwischen geänderte Karte behält ihren neuen Stand, mit Hinweis.
- Neu planen, Lernstand zurücksetzen, Lernbremse setzen oder zurücksetzen, Zurückstellen und ihr Rückgängig sind je ein manuelles Ereignis im Verlauf; es zählt nicht als Lernen und kollidiert nie mit Bewertungen oder Inhaltsänderungen anderer Geräte.
- **Bewusst nicht:** ein wiederherstellbarer Versionsverlauf von Karteninhalten.
