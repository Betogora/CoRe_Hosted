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
Pfeil: nur wenn zwei Geräte dieselbe Sache unterschiedlich geändert haben
Gruppe:
[warnung] Konflikt | betrifft nur diese Karte oder diesen Stapel und wartet auf eine Entscheidung
```

- Ausstehende Änderungen gelten nie als gespeichert im Konto und sind als ausstehend erkennbar; Schließen oder Neuladen mit ihnen fragt nach, auch offline.
- Die App ist ohne Netz nutzbar, soweit die Daten auf dem Gerät liegen.

### Sync und Konflikte

- Manueller und automatischer Sync sind derselbe Ablauf.
- Der automatische Sync läuft nach Änderungen, bei Netzrückkehr, beim Verlassen oder Ausblenden der Seite und in einem wählbaren Intervall; er lässt sich abschalten, dann wird von Hand synchronisiert.
- Solange alles läuft, meldet die App nichts; sichtbar werden nur Offline, Fehler und Konflikte.
- Lernstand und Inhalt sind getrennt: Eine Bewertung auf einem Gerät und eine Inhaltskorrektur auf einem anderen erzeugen keinen Konflikt.
- Bewertungen gehen nie verloren: Die Ereignisse beider Geräte bleiben, das jüngste bestimmt den Lernstand. Bei Neuplanungen bestimmt die spätere Aktion den Termin.
- Ein Konflikt betrifft nur seine Karte oder seinen Stapel. Vor der Entscheidung zwischen dem Stand dieses Browsers und dem des Kontos zeigt CoRe die Folgen beider Richtungen.
- Konfliktkarten bleiben bis zur Entscheidung außerhalb der Lernrunde und sind in der Kartenverwaltung gekennzeichnet.

### App-Start und neues Gerät

- Ein eingerichtetes Gerät zeigt sofort den lokalen Stand, vor jedem Netzabgleich, und startet auch offline mit der gespeicherten Anmeldung ([ADR-038](../decisions.md#adr-038--anmeldung-und-sitzungsstart)).
- Online bestätigt der Server die Anmeldung parallel; lehnt er sie ab, erscheint die Anmeldung mit Hinweis.
- Ein neues Gerät wartet nur auf den ersten Teil der Kontodaten; der Rest lädt fortsetzbar im Hintergrund.
- Scheitert dieser erste Abruf, bietet CoRe Wiederholen an und zeigt nie ein scheinbar leeres Konto.

### Große Bestände

- Start, Kartenliste und Lernstart laden nie ganze Stapel, sondern ein Verzeichnis aller Karten und die Inhalte bei Bedarf.
- Liegt das Verzeichnis vollständig auf dem Gerät, laufen Suche, Sortierung und Blättern lokal, online wie offline.
- Solange es unvollständig ist, ergänzt online das Konto die Suche; offline wird nur durchsucht, was vorhanden ist, und das wird gesagt.

### Offline lernen

- Eine Sitzung hält die nächsten Karteninhalte vor, bei sparsamer oder langsamer Verbindung weniger.
- Fällt das Netz aus, läuft die Sitzung mit dem Vorrat weiter und pausiert dann, ohne fällige Karten zu überspringen; bei Netzrückkehr lädt sie selbst weiter.
- Ein Stapel lässt sich ausdrücklich offline verfügbar machen: Karten, Inhalte, Varianten und Medien werden fortsetzbar geladen und gelten erst nach Prüfung auf Vollständigkeit als verfügbar.

### Speicherplatz

- Wird der Speicher knapp, entfernt CoRe nur im Konto bestätigte Inhalte und Medien, die nicht ausdrücklich offline verfügbar sind. Ausstehende Änderungen, Konflikte, Downloads und gerade gelernte Karten bleiben.
- CoRe nennt den belegten Speicher und warnt, wenn der Browser ihn räumen darf.
- Programmteile werden erst bei absehbarer Nutzung vorgeladen, nie pauschal bei sparsamer oder langsamer Verbindung.

### Rückgängig und manuelle Ereignisse

- Sofort- und Massenaktionen an Karten lassen sich direkt zurücknehmen. Rückgängig ist eine neue, synchronisierte Änderung: Eine inzwischen geänderte Karte behält ihren neuen Stand, mit Hinweis.
- Neu planen, Lernstand zurücksetzen, Lernbremse setzen oder zurücksetzen, Zurückstellen und ihr Rückgängig sind je ein manuelles Ereignis im Verlauf; es zählt nicht als Lernen und kollidiert nie mit Bewertungen oder Inhaltsänderungen anderer Geräte.
- **Bewusst nicht:** ein wiederherstellbarer Versionsverlauf von Karteninhalten.
