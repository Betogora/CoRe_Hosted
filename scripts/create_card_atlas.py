"""Build the independent Anki examples, then capture both renderers. See docs/test-portfolio.md."""
import io
import json
import math
import wave
import subprocess
import sys
import tempfile
from pathlib import Path

from anki.collection import Collection, DeckIdLimit, ExportAnkiPackageOptions
from anki.template import TemplateRenderContext
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "karten"
CSS = """.card { font-family: Arial; font-size: 20px; text-align: center; color: black; background: white }
.cloze { font-weight: bold; color: blue } .nightMode .cloze { color: lightblue }"""
BACK = "{{FrontSide}}<hr id=answer>{{Antwort}}"


def examples(col, folder):
    deck = col.decks.id("Kartenatlas")
    cards = []

    def add(model, fields, titles):
        note = col.new_note(model)
        note.fields = fields
        col.add_note(note, deck)
        for card, title in zip(sorted(note.cards(), key=lambda c: c.ord), titles, strict=True):
            output = TemplateRenderContext.from_existing_card(card, False).render()
            front, back = output.question_text, output.answer_text
            typed = None
            if "[[type:Antwort]]" in front:
                typed = "Hous"
                front = front.replace("[[type:Antwort]]", '<input id="typeans" style="font:20px Arial">')
                comparison = col.compare_answer(note["Antwort"], typed, True)
                back = back.replace("[[type:Antwort]]", comparison)
            cards.append(dict(group=group, title=title, id=str(card.id), ordinal=card.ord,
                              css=model["css"], front=front, back=back, typed=typed))

    def example(title, values, front="{{Frage}}", back=BACK, css=CSS, cloze=False, reverse=False):
        model = col.models.new(title)
        model["type"] = int(cloze)
        model["css"] = css
        for field in values:
            col.models.add_field(model, col.models.new_field(field))
        sides = [(front, back)]
        if reverse:
            sides.append(("{{Antwort}}", "{{FrontSide}}<hr id=answer>{{Frage}}"))
        for index, (q, a) in enumerate(sides):
            template = col.models.new_template(f"Karte {index + 1}")
            template.update(qfmt=q, afmt=a)
            col.models.add_template(model, template)
        col.models.add_dict(model)
        add(col.models.by_name(title), list(values.values()), [title, "Rückrichtung"] if reverse else [title])

    def basic(title, question, answer, **kwargs):
        example(title, dict(Frage=question, Antwort=answer), **kwargs)

    group = "Grundformen und Sprache"
    basic("Frage und Antwort", "Wie heißt die Hauptstadt von Estland?", "Tallinn")
    basic("Vokabel in zwei Richtungen", "la fenêtre", "das Fenster", reverse=True)
    basic("Schrift von rechts nach links", "Was bedeutet dieser Gruß?", '<div dir="rtl">صباح الخير</div>Guten Morgen')
    basic("Japanisch mit Lesung", "Wie liest man das Wort für Berg?", "<ruby>山<rt>やま</rt></ruby>")
    example("Hinweis zum Öffnen", dict(Frage="Wie heißt die kleinste Primzahl?", Tipp="Sie ist gerade.", Antwort="2"),
            "{{Frage}}<br>{{hint:Tipp}}", "{{Frage}}<hr id=answer>{{Antwort}}")

    basic("Eingabe mit Tippfehler", "Haus auf Englisch", "House",
          front="{{Frage}}<br>{{type:Antwort}}", back="{{Frage}}<hr id=answer>{{type:Antwort}}")
    audio = folder / "signal.wav"
    with wave.open(str(audio), "wb") as wav:
        wav.setparams((1, 1, 8000, 0, "NONE", ""))
        wav.writeframes(bytes(round(128 + 32 * math.sin(i * math.pi / 8)) for i in range(8000)))
    col.media.write_data(audio.name, audio.read_bytes())
    basic("Eingebetteter Ton", 'Wie lange dauert der Ton?<br><audio controls src="signal.wav"></audio>', "Eine Sekunde")

    group = "Lückentexte"
    for title, sentence in [
        ("Einzelne Lücke", "Die kleinste Einheit eines digitalen Signals heißt {{c1::Bit}}."),
        ("Lücke mit Hinweis", "Ein {{c1::Oktett::Fachwort}} besteht aus acht Bit."),
        ("Mehrere Lösungen zugleich", "Die Koordinaten heißen {{c1::Breite}} und {{c1::Länge}}."),
        ("Verschachtelter Begriff", "Oslo liegt in {{c1::Norwegen ({{c1::Skandinavien}})}}."),
        ("Formatierte Lösung", "Der rote Planet ist der {{c1::<b>Mars</b>}}."),
    ]:
        example(title, dict(Text=sentence), "{{cloze:Text}}", "{{cloze:Text}}", cloze=True)
    example("Zusatzfeld und Quelle", dict(Text="Die {{c1::Donau}} mündet ins Schwarze Meer.",
            Extra="Sie fließt auch durch Wien.", Quelle="Eigene Lernnotiz"), "{{cloze:Text}}",
            "{{cloze:Text}}<hr>{{Extra}}<br><small>{{Quelle}}</small>", cloze=True)

    group = "Medizin und eigene Vorlagen"
    box = CSS + """
    .card { text-align:left; line-height:1.45 } .thema { font-size:14px; color:#3986b2; font-weight:bold }
    .merke { background:#e2f2ef; color:#16504a; border-left:4px solid #289688; padding:10px; margin-top:12px }
    .nightMode .merke { background:#143c3c; color:#b6f1e7 }"""
    example("Ankiphil-Stil mit Merkkasten", dict(Fach="Anatomie", Frage="Wie heißen die beiden Unterarmknochen?",
            Antwort="Radius und Ulna", Zusatz="Der Radius liegt auf der Daumenseite."),
            '<div class="thema">{{Fach}}</div>{{Frage}}', BACK + '<div class="merke"><b>Merke</b><br>{{Zusatz}}</div>', box)
    example("Ankizin-Stil mit schrittweiser Lösung", dict(Frage="Wie heißen die drei Gehörknöchelchen?",
            Antwort="Hammer", Zweite="Amboss", Dritte="Steigbügel"), back=BACK + """
            <button onclick="this.hidden=true;document.getElementById('zwei').hidden=false">Weiter</button>
            <div id="zwei" hidden>{{Zweite}} <button onclick="this.outerHTML='{{Dritte}}'">Weiter</button></div>""", css=box)
    example("Fach und einklappbare Erklärung", dict(Fach="Histologie", Frage="Wie heißt die äußere Hautschicht?",
            Antwort="Epidermis", Extra="Mehrschichtig verhorntes Plattenepithel"),
            '<div class="thema">{{Fach}}</div>{{Frage}}', BACK + "<details><summary>Gewebe</summary>{{Extra}}</details>", box)
    basic("Selbst erstellte Eselsbrücke", "Wofür steht <b>R</b> in der Formel <i>U = R × I</i>?",
          "<b>R</b>esistance<br>Elektrischer Widerstand")
    basic("KI-Lernkarte mit Begründung", "Warum sieht man den Mond, obwohl er selbst kein Licht erzeugt?",
          "<b>Kurzantwort</b><br>Er reflektiert Sonnenlicht.<br><br><b>Einordnung</b><br>Die Mondphase zeigt, wie viel der beleuchteten Hälfte wir sehen.")

    group = "Auswahl und Scripts"
    for kind, title, question, mask, solution in [
        ("2", "Einzelauswahl", "Welche Zahl ist gerade?", "0 1 0", "4"),
        ("1", "Mehrfachauswahl", "Welche Zahlen sind Primzahlen?", "1 0 1", "3 und 5"),
        ("0", "Einzelaussagen", "Für jede Zahl einzeln prüfen – größer als drei?", "0 1 1", "Nein, ja, ja"),
    ]:
        example(title, dict(Question=question, QType=kind, Q_1="3", Q_2="4", Q_3="5", Answers=mask, Lösung=solution),
                '{{Question}}<ol id="qtable"><li>{{Q_1}}</li><li>{{Q_2}}</li><li>{{Q_3}}</li></ol>',
                "{{FrontSide}}<hr id=answer>{{Lösung}}")
    example("Per Script erzeugte Liste", dict(Frage="Ordne die Orte von Nord nach Süd.", Orte="Kiel|Bonn|Ulm", Antwort="Kiel, Bonn, Ulm"),
            """{{Frage}}<div id="orte"></div><script>
            document.getElementById("orte").innerHTML = "{{Orte}}".split("|").sort().join("<br>");
            </script>""", "{{Frage}}<hr id=answer>{{Antwort}}")
    basic("Vom Script verdeckte Lösung", "Wie viele Ecken hat ein Würfel?", "Acht",
          front='{{Frage}}<div id="antwort">{{Antwort}}</div><script>document.getElementById("antwort").style.display="none";</script>',
          back="{{Frage}}<hr id=answer>{{Antwort}}")

    group = "Bild und Bildverdeckung"
    image = Image.new("RGB", (640, 300), "#eef5fa")
    draw = ImageDraw.Draw(image)
    draw.polygon([(58, 210), (172, 44), (286, 210)], fill="#087f82")
    draw.ellipse((394, 34, 570, 210), fill="#cf573a")
    for x, name in [(172, "Dreieck"), (482, "Kreis")]:
        draw.text((x, 250), name, fill="#192d41", anchor="mm", font_size=36)
    stream = io.BytesIO()
    image.save(stream, "PNG")
    col.media.write_data("formen.png", stream.getvalue())
    (folder / "formen.png").write_bytes(stream.getvalue())
    picture = '<img src="formen.png">'
    basic("Bild auf der Vorderseite", "Welche Form hat keine Ecken?<br>" + picture, "Der Kreis")
    basic("Bild auf der Rückseite", "Zeichne einen Kreis neben ein Dreieck.", picture)
    example("Bild als Lückenhinweis", dict(Text="Die linke Figur hat {{c1::drei::" + picture + "}} Ecken."),
            "{{cloze:Text}}", "{{cloze:Text}}", cloze=True)
    io_model = next(m for m in col.models.all() if m.get("originalStockKind") == 6)
    mask = "image-occlusion:rect:top=0.735:width=0.30:height=0.2:oi=1"
    masks = "{{c1::" + mask + ":left=0.12}}{{c2::" + mask + ":left=0.60}}"
    add(io_model, [masks, picture, "Wie heißt die Form?", "Vergleiche die Umrisse.", ""],
        ["Bildmaske links", "Bildmaske rechts"])

    group = "Formeln und strukturierte Inhalte"
    basic("Mathematik im Satz", r"Was ist \(2^5\)?", r"\(2^5 = 32\)")
    basic("Abgesetzter Bruch", "Wie lautet die mittlere Geschwindigkeit?", r"\[v = \frac{\Delta s}{\Delta t}\]")
    basic("Chemische Gleichung", "Wie entsteht Wasser aus Wasserstoff und Sauerstoff?", r"\(\ce{2H2 + O2 -> 2H2O}\)")
    basic("Tabelle", "Wie viele Sekunden sind eine Minute und eine Stunde?",
          "<table border=1><tr><th>Einheit</th><th>Sekunden</th></tr><tr><td>Minute</td><td>60</td></tr><tr><td>Stunde</td><td>3600</td></tr></table>")
    basic("Quelltext", "Was gibt Python aus?<pre><code>print(7 // 2)</code></pre>", "<code>3</code>")
    basic("Nummerierte Schritte", "Wie berechnet man das arithmetische Mittel?",
          "<ol><li>Alle Werte addieren.</li><li>Die Summe durch die Anzahl teilen.</li></ol>")
    basic("Autorenlayout ohne Schriftvorgabe", "Welche Farbe ergibt Blau mit Gelb?", "Grün",
          front='<div class="pigment">{{Frage}}</div>',
          css=".card {background:#143134;color:white;font-size:22px}.pigment {padding:15px;border:2px solid #65bead}")
    col.export_anki_package(out_path=str(folder / "karten.apkg"), options=ExportAnkiPackageOptions(
        with_scheduling=True, with_deck_configs=True, with_media=True, legacy=False), limit=DeckIdLimit(deck))
    return cards


def publish(folder, cards):
    OUT.mkdir(exist_ok=True)
    index = []
    for i, card in enumerate(cards):
        entry = dict(group=card["group"], title=card["title"])
        for side in ("front", "back"):
            # Each sheet holds Anki and CoRe side by side, with the night views below.
            images = [Image.open(folder / f"{i}-{theme}-{side}-{app}.png").convert("RGB")
                      for theme in ("light", "dark") for app in ("anki", "core")]
            height = max(image.height for image in images)
            sheet = Image.new("RGB", (780, 2 * height))
            for j, image in enumerate(images):
                x, y = j % 2 * 390, j // 2 * height
                sheet.paste(image.getpixel((0, 0)), (x, y, x + 390, y + height))
                sheet.paste(image, (x, y))
            sheet.save(OUT / f"{i + 1:02}-{side}.webp", lossless=True)
            entry[side] = height
        index.append(entry)
    (OUT / "atlas.json").write_text(json.dumps(index, ensure_ascii=False, indent=2) + "\n", encoding="utf8")


def main():
    web = Path(sys.argv[1]).resolve()
    if not (web / "js/reviewer.js").is_file():
        raise ValueError("Pfad zum Webordner aus aqt 26.5 angeben")
    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        col = Collection(str(folder / "collection.anki2"))
        try:
            cards = examples(col, folder)
        finally:
            col.close()
        (folder / "cards.json").write_text(json.dumps(cards), encoding="utf8")
        subprocess.run(["node", "--import", "tsx", "scripts/captureCardAtlas.ts", folder, web], cwd=ROOT, check=True)
        publish(folder, cards)


if __name__ == "__main__":
    main()
