"""Vergleichsseite für visual-ab-review.

  python build.py rank <shots> [A B]        Szenen nach Anteil geänderter Pixel (Pillow nötig, sonst nur gleich/geändert)
  python build.py page <spec.json> <out.html>  baut aus template.html eine einzelne HTML mit eingebetteten Bildern

Bilder liegen unter <shots>/<variante>/<ansicht>/<szene>.png (so legt scenes.mjs sie ab).
Spec (Pfade relativ zur Spec, unbekannte Felder sind Fehler):
{
  "title": "UI vereinheitlichen",            Pflicht
  "intro": "ein Satz Kontext",               optional, nur als Tooltip am Seitentitel
  "shots": "shots",                          Pflicht, Ordner mit den Varianten
  "view": "mobile",                          Pflicht, Standardansicht der Szenen
  "variants": [{"key": "A", "label": "Variante A"}, {"key": "B", "label": "Variante B"}],   optional, das ist der Standard
  "matrix": false,                           optional: true hängt einen Reiter mit allen Szenen x Ansichten an
  "cases": [{
    "id": "K1", "title": "…", "lead": "1–3 Sätze: was und warum",          Pflicht
    "kind": "Komponente",                                                  optional
    "layout": "journey",                                                   optional: Varianten als Zeilen, Schritte als Spalten
    "variants": [...],                                                     optional, überschreibt die globalen
    "points": {"A": ["Stichpunkt mit Zahl"], "B": ["…"]},                  optional
    "scenes": [{"scene": "startseite", "title": "Schritt öffnen", "note": "worauf achten", "view": "mobile"}]   Pflicht, title/view optional
  }]
}
"""
import base64, html, io, json, sys
from pathlib import Path

DEFAULT_VARIANTS = [{"key": "A", "label": "Variante A"}, {"key": "B", "label": "Variante B"}]
SPEC_KEYS = {"title", "intro", "shots", "view", "variants", "matrix", "cases"}
CASE_KEYS = {"id", "title", "lead", "kind", "layout", "variants", "points", "scenes"}
SCENE_KEYS = {"scene", "title", "note", "view"}


def fail(msg):
    sys.exit(f"Fehler: {msg}")


def check_keys(obj, allowed, required, where):
    if not isinstance(obj, dict):
        fail(f"{where} muss ein Objekt sein")
    if unknown := set(obj) - allowed:
        fail(f"{where}: unbekannte Felder {sorted(unknown)}")
    if missing := [k for k in required if k not in obj]:
        fail(f"{where}: fehlende Felder {missing}")


def embed(path):
    try:
        from PIL import Image
        img = Image.open(path)
        if img.width > 900:
            img = img.resize((900, round(img.height * 900 / img.width)))
        buf = io.BytesIO()
        img.convert("RGB").save(buf, "WEBP", quality=82)
        return "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()
    except ImportError:
        return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode()


def rank(shots, a="A", b="B"):
    shots = Path(shots)
    rows = []
    for pa in sorted((shots / a).glob("*/*.png")):
        pb = shots / b / pa.relative_to(shots / a)
        if not pb.exists():
            continue
        try:
            from PIL import Image, ImageChops
            ia, ib = Image.open(pa).convert("L"), Image.open(pb).convert("L")
            if ia.size != ib.size:
                share = 100.0
            else:
                diff = ImageChops.difference(ia, ib).point(lambda v: 255 if v > 24 else 0)
                share = 100 * diff.histogram()[255] / (ia.width * ia.height)
        except ImportError:
            share = 0.0 if pa.read_bytes() == pb.read_bytes() else -1
        rows.append((share, f"{pa.parent.name}/{pa.stem}"))
    for share, name in sorted(rows, key=lambda r: (r[0] != 0, abs(r[0])), reverse=True):
        print(f"{'geändert' if share < 0 else f'{share:5.1f} %'}  {name}")


def page(spec_path, out):
    spec_path = Path(spec_path).resolve()
    spec = json.loads(spec_path.read_text(encoding="utf8"))
    check_keys(spec, SPEC_KEYS, ["title", "shots", "view", "cases"], "Spec")
    shots = spec_path.parent / spec["shots"]
    images = {}

    def image(key, view, scene):
        path = shots / key / view / f"{scene}.png"
        if not path.exists():
            fail(f"Bild fehlt: {path}")
        ref = f"{key}/{view}/{scene}"
        images.setdefault(ref, embed(path))
        return ref

    spec.setdefault("variants", DEFAULT_VARIANTS)
    seen = set()
    for i, case in enumerate(spec["cases"]):
        where = f"Fall {i + 1}"
        check_keys(case, CASE_KEYS, ["id", "title", "lead", "scenes"], where)
        if case["id"] in seen:
            fail(f"{where}: doppelte id {case['id']}")
        seen.add(case["id"])
        case.setdefault("variants", spec["variants"])
        if case.get("layout", "comparison") not in {"comparison", "journey"}:
            fail(f"{where}: layout muss comparison oder journey sein")
        keys = [v["key"] for v in case["variants"]]
        for k in case.get("points", {}):
            if k not in keys:
                fail(f"{where}: points für unbekannte Variante {k}")
        for j, scene in enumerate(case["scenes"]):
            check_keys(scene, SCENE_KEYS, ["scene"], f"{where}, Szene {j + 1}")
            view = scene.get("view", spec["view"])
            scene["view"] = view
            scene["images"] = {k: image(k, view, scene["scene"]) for k in keys}
    if spec.get("matrix"):
        variants_by_scene = {}
        for case in spec["cases"]:
            for scene in case["scenes"]:
                variants = variants_by_scene.setdefault(scene["scene"], {})
                variants.update({v["key"]: v for v in case["variants"]})
        first_keys = {spec["variants"][0]["key"], *(c["variants"][0]["key"] for c in spec["cases"])}
        captured = sorted({(p.stem, p.parent.name) for key in first_keys for p in (shots / key).glob("*/*.png")})
        spec["matrix"] = []
        for scene, view in captured:
            variants = list(variants_by_scene[scene].values()) if scene in variants_by_scene else spec["variants"]
            for v in variants:
                image(v["key"], view, scene)
            spec["matrix"].append([scene, view, variants])
    spec["images"] = images
    data = json.dumps(spec, ensure_ascii=False).replace("</", "<\\/")
    out = Path(out)
    out.write_text(Path(__file__).with_name("template.html").read_text(encoding="utf8").replace("__DATA__", data, 1).replace("__TITLE__", html.escape(spec["title"]), 2), encoding="utf8")
    print(f"{out} ({out.stat().st_size // 1024} KB, {len(spec['cases'])} Fälle, {len(images)} Bilder)")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "rank" and len(sys.argv) >= 3:
        rank(*sys.argv[2:5])
    elif cmd == "page" and len(sys.argv) == 4:
        page(sys.argv[2], sys.argv[3])
    else:
        sys.exit(__doc__)
