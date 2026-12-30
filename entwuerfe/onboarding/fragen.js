/* Fragen, Antworten und Beispielkarten. Alles feste Texte, keine KI. */
const WAS = { q: "Womit hast du bisher gelernt?", o: { anki: "Mit Anki", app: "Mit einer anderen Karten-⁠App", skript: "Mit Skripten und Notizen", neu: "Ich fange gerade erst an" },
  ding: { anki: "koffer", app: "handy", skript: "toaster", neu: "birne" },
  r: { anki: ["Super, das kommt alles mit.", "Deine Stapel, Bilder und dein Lernstand ziehen mit um. Du machst einfach da weiter, wo du aufgehört hast."], app: ["Super, deine Karten kommen mit.", "Exportiere sie als Textdatei, dann liest CoRe sie ein."], skript: ["Aus deinem Skript werden Karten.", "Du lädst ein PDF hoch und CoRe schlägt dir Karten vor. Du entscheidest, welche du behältst."], neu: ["Dann fangen wir ganz entspannt an.", "Ein fertiger Stapel liegt schon bereit. Du kannst sofort loslernen."] },
  heute: { anki: "Du bringst deine Anki-⁠Stapel mit.", app: "Du bringst deine Karten mit.", skript: "Aus deinem Skript werden die ersten Karten.", neu: "Du startest mit einem fertigen Stapel." } };
const PROB = { q: "Kurze Pause. Was stört dich beim Lernen?", o: { vergessen: "Nach der Prüfung habe ich alles vergessen", ueberblick: "Mir fehlt der Zusammenhang", zeit: "Vor der Klausur wird es immer knapp", monoton: "Wiederholen ist eintönig" },
  ding: { vergessen: "sieb", ueberblick: "wolle", zeit: "wecker", monoton: "platte" },
  r: { vergessen: ["Das geht vielen so. Das ändern wir.", "CoRe fragt dich kurz vor dem Vergessen noch einmal, und zwar mit neuen Worten. So merkst du dir den Inhalt und nicht nur die Karte."], ueberblick: ["Verstehe. Das entwirren wir.", "Aus deinen Karten werden eine Zusammenfassung und eine Mindmap. So siehst du, was zusammengehört."], zeit: ["Durchatmen. Dafür gibt es einen Plan.", "Du sagst CoRe, wann die Klausur ist. Der Prüfungsplan verteilt den Stoff auf die Tage bis dahin."], monoton: ["Oh ja, immer dieselbe Platte.", "CoRe stellt dir die gleiche Frage mit neuen Worten und macht aus deinem Stapel ein Quiz."] },
  spaeter: { vergessen: ["Nach der Klausur", "Kurze Wiederholungen halten dein Wissen frisch."], ueberblick: ["Wenn es viel wird", "Eine Mindmap zeigt dir, wie alles zusammenhängt."], zeit: ["Bis zur Klausur", "Der Prüfungsplan teilt dir den Stoff ein."], monoton: ["Wenn es langweilig wird", "CoRe fragt anders, oder du machst ein Quiz."] } };
const FACH = { q: "Was lernst du gerade?" };
const F = (name, deck, q1, q2, a, falsch, sum, map, lob) => ({ name, deck, q1, q2, a, falsch, sum, map, lob });
const FACHER = {
  bio: F("Medizin, Biologie", "Zellbiologie", "Welche Organellen stellen den Großteil des ATP her?", "Herzmuskelzellen arbeiten ohne Pause. Von welchen Organellen haben sie deshalb besonders viele?", "Mitochondrien", ["Ribosomen", "Lysosomen", "Zellkerne"], ["Zellbiologie im Überblick", "Mitochondrien stellen den Großteil des ATP her. Ribosomen bauen Proteine, der Zellkern bewahrt die DNA."], ["Zelle", "Zellkern", "Mitochondrien", "Ribosomen", "Membran"], "Respekt, da kommt viel Stoff zusammen."),
  jura: F("Jura", "BGB Allgemeiner Teil", "Ab welchem Alter ist man in Deutschland voll geschäftsfähig?", "Jonas will einen Handyvertrag ohne seine Eltern abschließen. Ab welchem Alter geht das?", "Ab 18", ["Ab 14", "Ab 16", "Ab 21"], ["Geschäftsfähigkeit", "Unter 7 ist man geschäftsunfähig. Von 7 bis 17 gilt die beschränkte Geschäftsfähigkeit, ab 18 die volle."], ["Geschäfts\u00adfähigkeit", "Unter 7", "7 bis 17", "Ab 18", "Taschengeld"], "Viele Definitionen. Da hilft es, sie wirklich zu verstehen."),
  wirt: F("Wirtschaft", "Kostenrechnung", "Wie heißt der Punkt, an dem Erlöse und Kosten gleich hoch sind?", "Ein Café deckt mit 400 Kaffees im Monat genau seine Kosten. Was hat es erreicht?", "Break-even-Point", ["Grenzertrag", "Cashflow", "Deckungsbeitrag"], ["Kosten und Erlöse", "Fixkosten fallen immer an, variable Kosten steigen mit der Menge. Am Break-even-Point decken die Erlöse beides."], ["Kosten", "Fixkosten", "Variable Kosten", "Erlöse", "Break-even"], "Viele Begriffe, die du auch anwenden musst."),
  psy: F("Psychologie, Soziales", "Lernpsychologie", "Wie heißt das Lernen durch die Kopplung zweier Reize?", "Ein Hund speichelt, sobald eine Glocke klingelt. Welche Lernform steckt dahinter?", "Klassische Konditionierung", ["Operante Konditionierung", "Lernen am Modell", "Habituation"], ["Formen des Lernens", "Die klassische Konditionierung koppelt zwei Reize. Bei der operanten entscheidet die Folge des Verhaltens."], ["Lernen", "Klassisch", "Operant", "Am Modell", "Einsicht"], "Spannend, da geht es sogar ums Lernen selbst."),
  mathe: F("Mathe, Physik", "Mechanik", "Welche Größe ist die Ableitung des Ortes nach der Zeit?", "Ein Weg-Zeit-Diagramm wird immer steiler. Welche Größe nimmt dabei zu?", "Geschwindigkeit", ["Beschleunigung", "Masse", "Kraft"], ["Bewegung", "Die Ableitung des Ortes ist die Geschwindigkeit. Leitest du noch einmal ab, erhältst du die Beschleunigung."], ["Bewegung", "Ort", "Geschwindigkeit", "Beschleunigung", "Zeit"], "Da zählt Verstehen mehr als Auswendiglernen."),
  info: F("Informatik, Technik", "Datenstrukturen", "Welche Datenstruktur gibt das zuletzt abgelegte Element zuerst zurück?", "„Rückgängig“ nimmt immer den letzten Schritt zurück. Welche Datenstruktur passt dazu?", "Stack", ["Queue", "Baum", "Hashtabelle"], ["Datenstrukturen", "Ein Stack gibt zuletzt Abgelegtes zuerst zurück. Eine Queue arbeitet in der Reihenfolge der Ankunft."], ["Daten\u00adstrukturen", "Stack", "Queue", "Baum", "Hashtabelle"], "Da baut vieles aufeinander auf."),
  gesch: F("Geschichte, Philosophie", "Französische Revolution", "In welchem Jahr begann die Französische Revolution?", "Erst fällt die Bastille, sechs Wochen später werden die Menschenrechte erklärt. In welchem Jahr sind wir?", "1789", ["1776", "1804", "1815"], ["Französische Revolution", "1789 stürmt Paris die Bastille. 1792 wird Frankreich Republik, 1799 übernimmt Napoleon die Macht."], ["Revolution", "Bastille", "Menschen\u00adrechte", "Republik", "Napoleon"], "Da hängt alles mit allem zusammen."),
  sprache: F("Sprachen, Literatur", "Stilmittel", "Welches Stilmittel gibt Dingen menschliche Eigenschaften?", "„Die Sonne lacht.“ Welches Stilmittel ist das?", "Personifikation", ["Alliteration", "Anapher", "Ironie"], ["Stilmittel", "Eine Personifikation gibt Dingen menschliche Züge. Eine Anapher wiederholt den Satzanfang."], ["Stilmittel", "Personifikation", "Metapher", "Anapher", "Ironie"], "Schön, da lebt alles von guten Beispielen."),
  rest: F("Etwas anderes", "Allgemeinwissen", "Welcher Planet hat die kürzeste Umlaufzeit um die Sonne?", "Auf welchem Planeten hättest du am häufigsten Geburtstag?", "Merkur", ["Venus", "Mars", "Jupiter"], ["Unser Sonnensystem", "Merkur umkreist die Sonne in 88 Tagen. Je weiter außen ein Planet liegt, desto länger braucht er."], ["Sonnensystem", "Merkur", "Venus", "Erde", "Mars"], "Auch gut. CoRe passt zu jedem Thema."),
};
/** Reihenfolge so, dass die Auswahl auch auf dem Handy in wenige Zeilen passt. */
FACH.o = Object.fromEntries(["bio", "wirt", "gesch", "jura", "mathe", "info", "psy", "sprache", "rest"].map((k) => [k, FACHER[k].name]));
const fachOf = (s) => FACHER[s.fach || "rest"];
const SEM = { q: "In welchem Semester bist du?" };
const TERMIN = { q: "Wann ist deine nächste Klausur?", o: { bald: "In zwei Wochen", monat: "In ein bis zwei Monaten", ende: "Am Semesterende", keine: "Gerade steht keine an" }, tage: { bald: 14, monat: 42, ende: 90, keine: 42 } };
const FEAT = { sum: "Zusammenfassung", map: "Mindmap", quiz: "Quiz", plan: "Prüfungsplan" };
const reihe = (s) => { const f = { ueberblick: ["map", "sum"], zeit: ["plan", "quiz"], monoton: ["quiz", "sum"], vergessen: ["quiz", "sum"] }[s.prob] || ["sum", "map"]; return [...f, ...["sum", "map", "quiz", "plan"].filter((x) => !f.includes(x))]; };

/** Was in der Zusammenfassung nach „Vollständig öffnen“ dazukommt. */
const MEHR = {
  bio: ["Lysosomen bauen ab, was die Zelle nicht mehr braucht.", "Das endoplasmatische Retikulum transportiert Proteine.", "Die Membran regelt, was hinein- und hinausdarf."],
  jura: ["Unter 7 ist jede eigene Willenserklärung nichtig.", "Von 7 bis 17 müssen die Eltern meist zustimmen.", "Mit dem Taschengeld darf man auch allein einkaufen."],
  wirt: ["Deckungsbeitrag je Stück: Preis minus variable Kosten.", "Break-even-Menge: Fixkosten geteilt durch Deckungsbeitrag je Stück.", "Darüber beginnt der Gewinn."],
  psy: ["Klassisch: Pawlows Hund speichelt beim Klang der Glocke.", "Operant: Lob macht ein Verhalten häufiger.", "Am Modell: Wir schauen uns Verhalten bei anderen ab."],
  mathe: ["Die Steigung im Weg-Zeit-Diagramm ist die Geschwindigkeit.", "Bei konstanter Geschwindigkeit ist die Beschleunigung null.", "Die Fläche unter der Geschwindigkeit ist der Weg."],
  info: ["Stack: „Rückgängig“ und Funktionsaufrufe.", "Queue: die Warteschlange beim Drucken.", "Eine Hashtabelle findet Einträge meist in einem Schritt."],
  gesch: ["1789: Erklärung der Menschen- und Bürgerrechte.", "1793: Hinrichtung Ludwigs XVI.", "1799: Mit Napoleons Staatsstreich endet die Revolution."],
  sprache: ["Alliteration: „Milch macht müde Männer munter.“", "Metapher: „Du bist mein Fels in der Brandung.“", "Ironie: Gemeint ist das Gegenteil des Gesagten."],
  rest: ["Merkur: 88 Tage", "Erde: 365 Tage", "Neptun: rund 165 Jahre"],
};
/** Eigene Quizfrage je Fach, damit das Quiz nicht die erste Karte wiederholt: Frage, Antworten, Stelle der richtigen. */
const QUIZ = {
  bio: ["Wo liegt die DNA einer menschlichen Zelle zum größten Teil?", ["Im Zellkern", "In den Ribosomen", "In der Membran"], 0],
  jura: ["Ein Fünfjähriger tauscht sein Fahrrad gegen Sticker. Ist der Tausch wirksam?", ["Ja, sofort", "Nur mit Quittung", "Nein, er ist nichtig"], 2],
  wirt: ["Welche Kosten bleiben, auch wenn nichts produziert wird?", ["Variable Kosten", "Fixkosten", "Stückkosten"], 1],
  psy: ["Ein Kind räumt öfter auf, weil es dafür gelobt wird. Welche Lernform ist das?", ["Operante Konditionierung", "Klassische Konditionierung", "Lernen am Modell"], 0],
  mathe: ["Was erhältst du, wenn du die Geschwindigkeit nach der Zeit ableitest?", ["Den Weg", "Die Kraft", "Die Beschleunigung"], 2],
  info: ["Welche Datenstruktur arbeitet wie eine Warteschlange?", ["Stack", "Queue", "Baum"], 1],
  gesch: ["Wer übernahm 1799 in Frankreich die Macht?", ["Robespierre", "Ludwig XVI.", "Napoleon"], 2],
  sprache: ["„Milch macht müde Männer munter.“ Welches Stilmittel ist das?", ["Alliteration", "Metapher", "Ironie"], 0],
  rest: ["Welcher Planet braucht am längsten für eine Runde um die Sonne?", ["Erde", "Neptun", "Mars"], 1],
};
/** Bei mehreren Fächern zählt das zuerst gewählte. „Etwas anderes“ rückt nach hinten, weil es dafür nur eine allgemeine Karte gibt. */
const leitfach = (l) => l.find((f) => f !== "rest") || l[0];

