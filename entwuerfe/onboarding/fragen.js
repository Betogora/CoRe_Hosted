/* Fragen, Antworten und Beispielkarten. Alles feste Texte, keine KI. */
const WAS = { q: "Womit hast du bisher gelernt?", o: { anki: "Mit Anki", app: "Mit einer anderen Karten-⁠App", skript: "Mit Skripten und Notizen", neu: "Ich fange gerade erst an" },
  ding: { anki: "koffer", app: "handy", skript: "toaster", neu: "birne" },
  r: { anki: ["Du musst in CoRe nicht neu anfangen.", "Deine Stapel, Bilder und dein Lernstand ziehen mit um. Du machst einfach da weiter, wo du aufgehört hast."], app: ["Du kannst deine Karten mitnehmen.", "Exportiere sie als Textdatei, dann liest CoRe sie ein."], skript: ["Aus deinem Skript werden Karten.", "Ab Plus schlägt dir CoRe Karten aus deinem PDF vor. Du wählst aus, welche in deinen Stapel kommen."], neu: ["Dann fangen wir ganz entspannt an.", "Ein fertiger Stapel liegt schon bereit. Du kannst sofort loslernen."] } };
const PROB = { q: "Kurze Pause. Was stört dich beim Lernen?", o: { vergessen: "Kaum ist die Prüfung vorbei, ist alles weg", ueberblick: "Mir fehlt der Zusammenhang", zeit: "Vor der Klausur wird es immer knapp", monoton: "Wiederholen ist eintönig" },
  ding: { vergessen: "sieb", ueberblick: "wolle", zeit: "wecker", monoton: "platte" },
  r: { vergessen: ["Das geht vielen so. Das ändern wir.", "CoRe fragt dich kurz vor dem Vergessen noch einmal, und zwar mit neuen Worten. So merkst du dir den Inhalt und nicht nur die Karte."], ueberblick: ["Verstehe. Das entwirren wir.", "Aus deinen Karten werden eine Zusammenfassung und eine Mindmap. So siehst du, was zusammengehört."], zeit: ["Durchatmen. Dafür gibt es einen Plan.", "Du sagst CoRe, wann die Klausur ist. Der Prüfungsplan verteilt den Stoff auf die Tage bis dahin."], monoton: ["Oh ja, immer dieselbe Platte.", "CoRe stellt dir die gleiche Frage mit neuen Worten und macht aus deinem Stapel ein Quiz."] } };
const FACH = { q: "Was lernst du gerade?" };
const F = (name, deck, q1, q2, a, sum, map) => ({ name, deck, q1, q2, a, sum, map });
const FACHER = {
  bio: F("Medizin, Biologie", "Zellbiologie", "Wie heißt die Diffusion von Wasser durch eine semipermeable Membran?", "Du salzt Gurkenscheiben. Bald steht Flüssigkeit in der Schüssel. Welcher Vorgang zieht sie aus den Zellen?", "Osmose", ["Transport durch Membranen", "Bei der Osmose wandert Wasser dorthin, wo mehr gelöst ist. Aktiver Transport kostet die Zelle ATP."], ["Membran\u00adtransport", "Osmose", "Diffusion", "Aktiv mit ATP", "Endozytose"]),
  jura: F("Jura", "BGB Allgemeiner Teil", "Wie heißt die nachträgliche Zustimmung zu einem Rechtsgeschäft?", "Mia (16) bestellt ein Rad auf Rechnung. Erst danach sagen ihre Eltern Ja. Wie heißt dieses Ja im BGB?", "Genehmigung", ["Zustimmung im BGB", "Die Einwilligung kommt vor dem Geschäft, die Genehmigung danach. Beides sind Formen der Zustimmung."], ["Zustimmung", "Einwilligung", "Genehmigung", "Taschengeld", "Widerruf"]),
  wirt: F("Wirtschaft", "Geld und Preise", "Wie hoch ist das reale Lohnwachstum, wenn Nominallohn und Preisniveau um je 5\u00a0% steigen?", "Du verdienst 22\u00a0€ statt 20\u00a0€ pro Stunde. Alles kostet 10\u00a0% mehr. Wie ändert sich die Kaufkraft deines Lohns?", "0\u00a0%", ["Nominal und real", "Der Nominallohn steht auf der Abrechnung. Der Reallohn zeigt, wie viel du dir davon kaufen kannst."], ["Lohn", "Nominallohn", "Reallohn", "Inflation", "Kaufkraft"]),
  psy: F("Psychologie, Soziales", "Sozialpsychologie", "Wie nennt man es, wenn wir überschätzen, wie sehr wir anderen auffallen?", "Du denkst, der ganze Kurs hat den Fleck auf deinem Pulli gesehen. Nur zwei haben ihn bemerkt. Wie nennt man das?", "Spotlight-Effekt", ["Denkfehler im Alltag", "Beim Spotlight-Effekt glauben wir, alle achten auf uns. Beim Halo-Effekt überstrahlt ein Merkmal alle anderen."], ["Denkfehler", "Spotlight", "Halo-Effekt", "Rückschau", "Bestätigung"]),
  mathe: F("Mathe, Physik", "Kreisgeometrie", "Um welchen Faktor wächst die Kreisfläche bei doppeltem Radius?", "Die große Pizza misst 32\u00a0cm im Durchmesser, die kleine 16\u00a0cm. Wie viele kleine bedecken genauso viel Tisch?", "4", ["Umfang und Fläche", "Doppelter Radius heißt doppelter Umfang, aber vierfache Fläche. Denn in der Fläche steckt r im Quadrat."], ["Kreis", "Radius", "Umfang", "Fläche", "Pi"]),
  info: F("Informatik, Technik", "Binärsystem", "Wie viele verschiedene Werte lassen sich mit acht Bit darstellen?", "Im Haus gegenüber hat jedes der 8 Fenster eine eigene Lampe. Wie viele Muster aus Hell und Dunkel sind möglich?", "256", ["Bits und Bytes", "Jedes weitere Bit verdoppelt die Zahl der möglichen Werte. Acht Bit ergeben ein Byte."], ["Binärsystem", "Bit", "Byte", "Zweier\u00adpotenzen", "Hexadezimal"]),
  gesch: F("Geschichte, Philosophie", "Politische Philosophie", "Wie heißt die Aufteilung staatlicher Macht auf Legislative, Exekutive und Judikative?", "Der König erlässt Gesetze, setzt sie durch und sitzt selbst zu Gericht. Welches Prinzip der Machtverteilung fehlt?", "Gewaltenteilung", ["Drei Gewalten", "Die Legislative beschließt Gesetze, die Exekutive setzt sie um. Die Judikative entscheidet im Streitfall."], ["Gewalten\u00adteilung", "Legislative", "Exekutive", "Judikative", "Montesquieu"]),
  sprache: F("Sprachen, Literatur", "Rhetorik", "Wie heißt die Wiederholung eines Wortes am Anfang aufeinanderfolgender Sätze?", "„Hier stand der Herd. Hier hing die Uhr. Hier saßen wir bis spät.“ Welche Stilfigur steckt im dreifachen „Hier“?", "Eine Anapher", ["Stilfiguren", "Eine Anapher wiederholt den Satzanfang, eine Epipher das Satzende. Eine Alliteration wiederholt den Anlaut."], ["Stilfiguren", "Anapher", "Epipher", "Alliteration", "Metapher"]),
  rest: F("Etwas anderes", "Wasser im Alltag", "Wie heißt der Übergang vom gasförmigen in den flüssigen Zustand?", "Du holst eine verschlossene Flasche aus dem Kühlschrank. Außen bilden sich Tropfen. Wie heißt dieser Vorgang?", "Kondensation", ["Wasser wechselt die Form", "Kühlt Wasserdampf ab, wird er flüssig: Er kondensiert. Beim Verdunsten läuft es umgekehrt."], ["Wasser", "Kondensation", "Verdunstung", "Schmelzen", "Gefrieren"]),
};
/** Reihenfolge so, dass die Auswahl auch auf dem Handy in wenige Zeilen passt. */
FACH.o = Object.fromEntries(["bio", "wirt", "gesch", "jura", "mathe", "info", "psy", "sprache", "rest"].map((k) => [k, FACHER[k].name]));
const fachOf = (s) => FACHER[s.fach || "rest"];
const SEM = { q: "In welchem Semester bist du?" };

/** Was in der Zusammenfassung nach „Alles anzeigen“ dazukommt. */
const MEHR = {
  bio: ["Diffusion: Teilchen verteilen sich von selbst gleichmäßig.", "In Salzwasser verliert eine Zelle Wasser und schrumpft.", "Die Natrium-Kalium-Pumpe arbeitet gegen das Gefälle."],
  jura: ["Bis zur Genehmigung ist der Vertrag schwebend unwirksam.", "Die Genehmigung wirkt auf den Vertragsschluss zurück.", "Sagen die Eltern Nein, ist der Vertrag endgültig unwirksam."],
  wirt: ["Reallohn: Nominallohn geteilt durch das Preisniveau.", "Steigen die Preise schneller als der Lohn, sinkt der Reallohn.", "Das Preisniveau misst man mit einem festen Warenkorb."],
  psy: ["Rückschaufehler: Hinterher war angeblich alles vorhersehbar.", "Bestätigungsfehler: Wir suchen, was zu unserer Meinung passt.", "Im Versuch fiel ein peinliches T-Shirt nur etwa jedem Vierten auf."],
  mathe: ["Umfang: U = 2πr", "Fläche: A = πr²", "Dreifacher Radius heißt neunfache Fläche."],
  info: ["Ein Bit hat zwei Werte: 0 oder 1.", "Ein Byte stellt die Zahlen 0 bis 255 dar.", "Zwei Hexadezimalziffern beschreiben genau ein Byte."],
  gesch: ["Montesquieu beschrieb die drei Gewalten 1748.", "In Deutschland beschließt der Bundestag die Bundesgesetze.", "Gerichte entscheiden unabhängig von der Regierung."],
  sprache: ["Alliteration: „Milch macht müde Männer munter.“", "Metapher: „Du bist mein Fels in der Brandung.“", "Ironie: Gemeint ist das Gegenteil des Gesagten."],
  rest: ["Nebel besteht aus winzigen Wassertröpfchen.", "Wasser verdunstet auch weit unter 100\u00a0°C.", "Raureif entsteht direkt aus Wasserdampf."],
};
/** Eigene Quizfrage je Fach, damit das Quiz nicht die erste Karte wiederholt: Frage, Antworten, Stelle der richtigen. */
const QUIZ = {
  bio: ["Welcher Transport kostet die Zelle ATP?", ["Aktiver Transport", "Diffusion", "Osmose"], 0],
  jura: ["Mias Eltern erlauben den Kauf schon vorher. Wie heißt diese Zustimmung?", ["Genehmigung", "Einwilligung", "Vollmacht"], 1],
  wirt: ["Der Lohn steigt um 2\u00a0%, die Preise steigen um 6\u00a0%. Was macht der Reallohn?", ["Er sinkt", "Er steigt", "Er bleibt gleich"], 0],
  psy: ["Jemand ist gut gekleidet und gilt deshalb auch als klug. Welcher Effekt ist das?", ["Spotlight-Effekt", "Halo-Effekt", "Rückschaufehler"], 1],
  mathe: ["Der Radius eines Kreises verdoppelt sich. Was passiert mit dem Umfang?", ["Er bleibt gleich", "Er vervierfacht sich", "Er verdoppelt sich"], 2],
  info: ["Du nimmst ein Bit dazu. Was passiert mit der Zahl der möglichen Werte?", ["Sie verdoppelt sich", "Sie steigt um eins", "Sie vervierfacht sich"], 0],
  gesch: ["Welche Gewalt beschließt die Gesetze?", ["Exekutive", "Judikative", "Legislative"], 2],
  sprache: ["„Milch macht müde Männer munter.“ Welche Stilfigur ist das?", ["Alliteration", "Metapher", "Ironie"], 0],
  rest: ["Nasse Wäsche trocknet auf der Leine. Was passiert mit dem Wasser?", ["Es kondensiert", "Es verdunstet", "Es schmilzt"], 1],
};
/** Bei mehreren Fächern zählt das zuerst gewählte. „Etwas anderes“ rückt nach hinten, weil es dafür nur eine allgemeine Karte gibt. */
const leitfach = (l) => l.find((f) => f !== "rest") || l[0];

