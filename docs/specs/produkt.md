## 1. Produkt

**CoRe ist ein Lernwerkzeug für alle, die große Stoffmengen über Monate sicher im Kopf behalten müssen, zuerst für Studierende und Auszubildende auf dem Weg zur Prüfung.** Es wiederholt nicht Karten, sondern Inhalte: Gefestigtes Wissen kehrt in neuer Formulierung zurück, damit Verstehen geübt wird statt Wiedererkennen. Ziel ist Wissen, das in der Prüfung auch bei anders gestellter Frage abrufbar ist.

### Zielgruppen

CoRe startet Anki-kompatibel und plant vorhersehbar: Jede planbare Karte ist eine eigene Lerneinheit, eine Sitzung behält ihren Plan, und jede Bewertung nennt vorab ihren Abstand.

- Für Studierende und Auszubildende mit großen, langfristig gepflegten Kartenbeständen.
- Für Anki-Nutzer, die vorhandene Stapel weiterverwenden wollen.

### Prinzipien

1. **Anki-kompatibel starten:** Import und bekannte Kartenformen senken die Einstiegshürde.
2. **Karten bleiben eigenständig:** Jede Karte besitzt genau einen Lernstand; ihre KI-Umformulierungen teilen ihn.
3. **Review first:** Vor dem Aufdecken ist nicht erkennbar, ob eine Karte oder eine Umformulierung abgefragt wird.
4. **Inhalt durch Varianten merken:** Gefestigte Karten kehren in neuer Formulierung zurück, damit der Inhalt abgerufen wird und nicht die vertraute Formulierung.

### Umfang

Was gebaut, vorbereitet oder abgeschaltet ist und welche Lücken bekannt sind, nennt [`status.md`](../status.md).

- **Nichtziele:** Einblick in Lernmengen und Lerndaten anderer, Rankings und soziale Leistungsmetriken; generische Backend-, Auth- oder KI-Adapter; KI-Chat ohne Kartenbezug; KI-erzeugte Bilder; Admin-Portal, Zahlungen und Abonnements (die [Tarife](ki.md#kontingent-und-tarif) laufen im Testbetrieb ohne Bezahlung); Push-Benachrichtigungen vom Server (die App plant [Lernerinnerungen](lernen.md#lernerinnerungen) selbst); vollständige Ausführung von Anki-Templates.

### Bereiche und Gesamtbild

- Hauptbereiche sind `Heute`, `Lernen`, `Erstellen`, `Prüfung` und `Karten`; Statistik, Hilfe und Einstellungen ergänzen sie. Feedback meldet aus jeder Ansicht Fehler und Wünsche an den Betreiber, ohne sie zu verändern; Zurück verlässt nur Feedback, eine begonnene Meldung erst nach Rückfrage.
- `Lernen` führt vom Stapel in die Sitzung, `Karten` verwaltet alle Karten aller Stapel. Beide teilen den zuletzt gewählten Stapel.
- Ansicht, Stapel, Karte und Sitzung sind Teil des Links: Reload, Direktlink und Browser-Zurück führen an dieselbe Stelle.

```schaubild
Titel: Wie die Bereiche zusammenspielen
Gruppe: Karten kommen hinein (Erstellen)
Import | Anki-Paket, Text oder CSV
Manuell | Felder, Auswahl, Lücken, Bildverdeckung
[primär] Automatisch aus einer Quelle | KI-Vorschläge, vor dem Speichern geprüft
Pfeil: werden zu
Gruppe: Bestand
Stapel | Hierarchie mit eigenen Lernoptionen
Inhalt | Felder, Tags und Medien, einmal gespeichert
Karte | eine Abfrage mit eigenem Lernstand
[primär] Variante | KI-Umformulierung, teilt den Lernstand der Karte
[primär] Zusammenfassung und Mindmap | verdichten die Karten eines Stapels
Pfeil: wird gelernt
Folge: Lernen
Tagesrunde | fällige und neue Karten innerhalb der Limits
Sitzung | Frage, Antwort, vier Bewertungen
Scheduler | nächster Termin, Haltbarkeit, Reife
[erfolg] Bewertungsverlauf | unveränderliche Ereignisse
Pfeil: speist
Gruppe: Überblick und Planung
Heute | Tagesstand und Lernstart
Statistik | Aktivität, Planung, Gedächtnismodell
Prüfung | verteilt den Stoff bis zum Termin
Pfeil: alles
Gruppe:
[info] Lokal zuerst | jede Änderung wird erst auf dem Gerät gespeichert und danach mit dem Konto synchronisiert
```
