"""Writes what Anki renders for every rule in fixtures/apkg/anki-rules.json into that file.

Usage: npm run fixtures:anki-rules (needs `python -m pip install anki==26.5`)
A rule names fields, templates and values; `cards` is filled here and compared with CoRe in apkgFidelity.test.ts.
"""

import json
import tempfile
from pathlib import Path

from anki.collection import Collection

PATH = Path(__file__).resolve().parents[1] / "fixtures" / "apkg" / "anki-rules.json"


def render(col: Collection, rule: dict) -> list[dict]:
    notetype = col.models.new(rule["name"])
    notetype["type"] = 1 if rule.get("cloze") else 0
    notetype["css"] = rule.get("css", "")
    for name in rule["fields"]:
        col.models.add_field(notetype, col.models.new_field(name))
    for index, (front, back) in enumerate(rule["templates"]):
        template = col.models.new_template(f"Karte {index + 1}")
        template["qfmt"], template["afmt"] = front, back
        col.models.add_template(notetype, template)
    col.models.add_dict(notetype)
    note = col.new_note(col.models.by_name(rule["name"]))
    note.fields = list(rule["values"])
    note.tags = ["Klinik::Innere"]
    col.add_note(note, col.decks.id("Medizin::Klinik"))
    cards = sorted(note.cards(), key=lambda card: card.ord)
    # As in the test: the first card carries a flag.
    col.set_user_flag_for_cards(2, [cards[0].id])
    rendered = []
    for card in cards:
        card.load()
        rendered.append({"ord": card.ord, **{side: html.split("</style>", 1)[-1] for side, html in (("front", card.question()), ("back", card.answer()))}})
    return rendered


def main() -> None:
    reference = json.loads(PATH.read_text(encoding="utf-8"))
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as directory:
        col = Collection(str(Path(directory) / "collection.anki2"))
        for rule in reference["rules"]:
            rule["cards"] = render(col, rule)
        col.close()
    PATH.write_text(json.dumps(reference, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
