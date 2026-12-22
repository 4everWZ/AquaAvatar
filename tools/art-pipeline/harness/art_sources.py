"""Source identity, calibration, and pose contracts for Aqua's current private art pack."""
import json
import hashlib
import os
import re
from pathlib import Path
try:
    from .ref_calibration import SHEET_PANEL_SPECS
except ImportError:
    from ref_calibration import SHEET_PANEL_SPECS

ROOT = Path(__file__).resolve().parents[3]
MANIFEST = ROOT / "assets" / "references.json"
BODY_VIEWS = {
    "front": ("5view", "front", "condition"), "left": ("3view", "side", "condition"),
    "back": ("3view", "rear", "condition"), "front_three_quarter": ("5view", "angle", "held-out"),
    "rear_three_quarter": ("3view", "rear3q", "held-out"),
}
STRUCTURE = {
    "bloomer_outer_split": "standing-layer-detail", "bloomer_hole": "standing-layer-detail",
    "bloomer_tail_in": "standing-layer-detail", "bloomer_outer_cover": "standing-layer-detail",
    "bloomer_row": "standing-layer-sequence", "fluke_planform": "rear-detail",
    "skeleton_side": "standing-cutaway", "muscle_side": "standing-cutaway",
    "lift_bloomer": "tail-raised", "tail_hole_macro": "opening-detail",
    "cs_upper": "shaft-section", "cs_mid": "shaft-section",
}

def current_spec(path=MANIFEST):
    data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    pack = data["current_art"]
    if data["references_role"] != "legacy-control" or not isinstance(pack.get("id"), str) or not pack["id"]:
        raise ValueError("The current artwork and legacy control must be explicitly separated.")
    expected = {(f, s) for f, spec in SHEET_PANEL_SPECS.items() for s in spec}
    dims = {(f, s): tuple(size) for f, sheets in pack["native_png_size"].items() for s, size in sheets.items()}
    if set(dims) != expected or any(len(d)!=2 or any(type(n)!=int or n<=0 for n in d) for d in dims.values()):
        raise ValueError("The current manifest requires exact PNG sizes for both forms and all six sheets.")
    return pack["id"], dims

def _candidate(value):
    value = str(value).replace("\\", "/")
    if value.startswith(("//", "/??/")) or "\0" in value:
        raise ValueError("Current artwork must be a local directory.")
    if os.name != "nt" and re.match(r"^[A-Za-z]:/", value) and Path("/mnt").is_dir():
        return Path("/mnt") / value[0].lower() / value[3:]
    path = Path(value).expanduser()
    if not path.is_absolute():
        raise ValueError("Current artwork requires an absolute local directory.")
    return path

def resolve_pack(directory=None, bindings=None):
    """Explicit directory wins. Old private file bindings are locators only, never current images."""
    explicit = directory if directory is not None else os.environ.get("AQUA_ART_REFERENCE_DIR")
    if explicit is not None:
        candidates = [_candidate(explicit)]
    else:
        bindings = Path(bindings or ROOT / ".local" / "references.json")
        if not bindings.is_file():
            raise ValueError("Set AQUA_ART_REFERENCE_DIR to the directory containing the current six sheets.")
        config = json.loads(bindings.read_text(encoding="utf-8-sig"))
        candidates = []
        for ref in config.values():
            path = _candidate(ref)
            candidates.extend((path.parent, path.parent.parent))
    for base in dict.fromkeys(candidates):
        if all((base / row["file"]).is_file() for sheets in SHEET_PANEL_SPECS.values() for row in sheets.values()):
            return base
    raise ValueError("The current six-sheet set is incomplete; legacy artwork will not be substituted.")

def supplementary_review(form, work):
    """Optional, private author-approved views; never returned from desired_body or measured as calibration."""
    data = json.loads(MANIFEST.read_text(encoding="utf-8-sig")).get("supplementary_art", {})
    base = Path(work) / "refs" / "supplementary"
    registry = base / "references.json"
    if not registry.is_file():
        return {}
    rows = json.loads(registry.read_text(encoding="utf-8-sig")).get("entries", {})
    found = {}
    for key, spec in data.items():
        row = rows.get(key)
        if spec["form"] != form or row is None:
            continue
        if any(row.get(k) != spec[k] for k in ("source","form","pose","calibrated")) or spec["calibrated"] or spec["use"] != "visual-review-only":
            raise ValueError("A supplementary image must retain its source class and non-calibrated review role.")
        file = Path(row["file"])
        if file.name != row["file"] or file.suffix.lower() != ".png" or not (base/file).is_file():
            raise ValueError("Missing or invalid private supplementary PNG.")
        from PIL import Image
        with Image.open(base/file) as img:
            if img.format != "PNG" or list(img.size) != row["native_size"]:
                raise ValueError("Supplementary PNG does not match its private review record.")
        found[key] = base/file
    return found

def panel_record(form, sheet, panel):
    spec = SHEET_PANEL_SPECS[form][sheet]
    split = panel.split(".")
    coords = spec
    for key in split:
        try: coords = coords[key]
        except (KeyError,TypeError) as e: raise ValueError(f"No registered {form}/{sheet}/{panel} panel.") from e
    if not isinstance(coords,(list,tuple)) or len(coords)!=4: raise ValueError("Expected one calibrated panel.")
    pose = STRUCTURE[panel] if sheet=="structure" else ("detail" if panel.startswith("details.") else "neutral-standing")
    return {"form":form,"sheet":sheet,"panel":panel,"pose":pose,"file":spec["file"],"roi_norm":list(coords)}

def native_box(size, rec):
    w,h=size; return tuple(round(v*s) for v,s in zip(rec["roi_norm"],(w,h,w,h)))

def desired_body(form):
    out={}
    for slot,(sheet,panel,role) in BODY_VIEWS.items():
        out[slot]={**panel_record(form,sheet,panel),"use":role}
    return out

def check_current_book(folder, asset, condition, manifest=MANIFEST):
    from PIL import Image
    form,part=asset.split("-",1);pack,dims=current_spec(manifest)
    if part!="fullbody":
        raise ValueError("No current same-pose isolated three-camera tail set. Raised/section panels cannot fill camera slots.")
    f=Path(folder);path=f/"viewbook.json"
    if not path.is_file(): raise ValueError("Missing current 4K viewbook; prepare_current_views.py must register these inputs.")
    book=json.loads(path.read_text(encoding="utf-8"))
    if (book.get("art_source"),book.get("set_id"),book.get("asset"),book.get("pose"))!=("current",pack,asset,"neutral-standing"):
        raise ValueError("Refusing stale or cross-form/pose views; use the current 4K source receipt.")
    expected=desired_body(form)
    if set(book.get("panels",{}))!=set(expected):raise ValueError("Incomplete current standing and held-out panel registry.")
    for k,r in expected.items():
        given=book["panels"][k]
        if any(given.get(key)!=val for key,val in r.items()) or given.get("native_size")!=list(dims[(form,r["sheet"])]):
            raise ValueError(f"Wrong current {k} source, form, calibrated panel, use, or pose.")
        expected_file=k+".png"
        if given.get("output")!=expected_file or given.get("native_box")!=list(native_box(dims[(form,r["sheet"])],r)):
            raise ValueError(f"Incorrect panel framing or output file for {k}.")
        with Image.open(f/expected_file) as im:
            if im.format!="PNG" or im.mode!="RGBA" or im.size!=(512,512) or not im.getchannel("A").getbbox():
                raise ValueError(f"{k} requires actual 512x512 RGBA source pixels.")
            if hashlib.sha256(im.tobytes()).hexdigest()!=given.get("rgba_sha256"):
                raise ValueError(f"{k} pixels changed since source registration. Re-prepare the mapped original; do not swap named PNGs.")
    return {"art_source":"current","set_id":pack,"pose":"neutral-standing","form":form,
            "inputs":{k:{key:book["panels"][k][key] for key in ("sheet","panel","pose","use","native_size")} for k in (("front",) if condition=="front-only" else ("front","left","back"))},
            "held_out":["front_three_quarter","rear_three_quarter"]}
