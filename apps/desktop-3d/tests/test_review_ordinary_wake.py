"""CPU fixtures for review provenance and native-pixel output; no live capture."""
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from PIL import Image
from review_ordinary_wake import SCHEMA, REVIEW_LABELS, read_stage, review


def fake_take(root, side="L", stage=None):
    root.mkdir()
    stage = stage or f"Q-{side}"
    sha = "1" * 64
    rows = [{"schema": SCHEMA, "kind": "run", "argv": [], "source": "abcdef0",
             "buildId": "3"*32, "exeSha256": "2"*64, "models": {"chibi": sha}}]
    def row(kind, **kw):
        rows.append({"schema": SCHEMA, "kind": kind, "stage": stage,
                     "form": "chibi", "side": side, **kw})
    row("stage")
    row("receipt", receipt={"accepted": True, "woke": True, "at": 100.0, "revision": 44,
                            "detail": {"side": side, "region": "sleeve"}})
    owner = {"form": "chibi", "modelSha256": sha, "epoch": 1, "meshEpoch": 2,
             "rendererId": "one", "sourceOwner": "actual test draw"}
    for i, label in enumerate((*REVIEW_LABELS, "rest2")):
        file = f"{stage}-{label}.png"
        with Image.new("RGBA",(64,48),(0,0,0,0)) as im:
            im.paste((40+i,70,120,255),(8+i,8,35+i,41))
            im.save(root/file)
        t = 90.0+i*50
        row("sample", draw=i+1, row={"draw":i+1,"at":t,"body": t+5, **owner,
                                    "confirmed": True, "actualVisible": True, "revision": 44+(i>=3),
                                    "plan":{"activity":"idle" if i else "nap","support":"feet" if i else "floor",
                                            "status":"selected","receipt":True,"object":None},
                                    "raster":{"width":64,"height":48,"dpr":1.5}})
        row("frame", label=label, file=file, draw=i+1, at=t, body=t+5, owner=owner,
            raster={"width":64,"height":48,"dpr":1.5},
            sha256=hashlib.sha256((root/file).read_bytes()).hexdigest())
    row("complete", requiredFrames=["nap","open","stand","rest","rest2"],
        frames=[r["file"] for r in rows if r["kind"]=="frame"])
    write(root,rows)
    return stage, rows


def write(root, rows):
    (root/"capture.jsonl").write_text("".join(json.dumps(r)+"\n" for r in rows), encoding="utf8")


class ReviewTests(unittest.TestCase):
    def test_durable_stage_survives_next_partial_and_exact_pixels(self):
        with tempfile.TemporaryDirectory() as td:
            r = Path(td)
            a, _ = fake_take(r/"a")
            b, _ = fake_take(r/"b", "R")
            with (r/"a/capture.jsonl").open("a", encoding="utf8") as f:
                f.write('{"schema": "aqua-own-wake-stream-v1", "kind": "stage", "stage": "later"')
            with self.assertRaises(ValueError):
                read_stage(r/"a", "later")
            key = review(read_stage(r/"a",a),read_stage(r/"b",b),r/"review")
            self.assertEqual({v["side"] for v in key["order"].values()},{"L","R"})
            self.assertEqual(key["nativeRaster"],[64,48])
            with Image.open(r/"review/02-open.png") as im:
                c = key["crop"]
                self.assertEqual(im.size,(2*(c[2]-c[0])+12,c[3]-c[1]+52))
            self.assertEqual(len(list((r/"review").glob("*.png"))),5)

    def test_same_package_pair_cannot_mix_rebuilds_or_repeat_a_side(self):
        with tempfile.TemporaryDirectory() as td:
            r = Path(td)
            a, _ = fake_take(r/"a")
            b, rows = fake_take(r/"b", "R")
            rows[0]["buildId"] = "7"*32
            write(r/"b", rows)
            left, right = read_stage(r/"a",a), read_stage(r/"b",b)
            with self.assertRaisesRegex(ValueError, "Different sealed package"):
                review(left, right, r/"mixed")
            self.assertFalse((r/"mixed").exists())
            key = review(left, right, r/"ablation", same_package_sides=False)
            self.assertEqual(key["comparison"], "explicit-ablation")
            with self.assertRaisesRegex(ValueError, "Opposite accepted sides"):
                review(left, left, r/"repeated")

    def test_incomplete_or_stale_receipt_is_not_reviewable(self):
        with tempfile.TemporaryDirectory() as td:
            r = Path(td)/"take"
            stage,rows = fake_take(r)
            write(r,rows[:-1])
            with self.assertRaisesRegex(ValueError,"incomplete"):
                read_stage(r,stage)
            rows[2]["receipt"]["detail"]["side"]="R"
            write(r,rows)
            with self.assertRaisesRegex(ValueError,"visible sided wake"):
                read_stage(r,stage)
            rows[2]["receipt"]["detail"]["side"]="L"
            rows[0]["offlineFixture"]=True
            write(r,rows)
            with self.assertRaisesRegex(ValueError,"Offline fixture"):
                read_stage(r,stage)
            self.assertEqual(read_stage(r,stage,allow_offline_fixture=True)["side"],"L")

    def test_wrong_sample_or_mixed_owner_is_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            r = Path(td)/"take";stage,rows=fake_take(r)
            frame = next(v for v in rows if v.get("label")=="open")
            frame["at"] += 1
            write(r,rows)
            with self.assertRaisesRegex(ValueError,"recorded successful submission"):
                read_stage(r,stage)
            frame["at"] -= 1
            frame["owner"]={**frame["owner"],"epoch":13}
            write(r,rows)
            with self.assertRaisesRegex(ValueError,"Changed actual model"):
                read_stage(r,stage)

    def test_replaced_png_or_path_is_rejected(self):
        with tempfile.TemporaryDirectory() as td:
            r = Path(td)/"take";stage,rows=fake_take(r)
            frame = next(v for v in rows if v.get("label")=="open")
            orig = r/frame["file"]
            with Image.new("RGBA",(64,48),(0,0,0,0)) as im:
                im.paste((1,7,9,255),(8,8,35,40))
                im.save(orig)
            with self.assertRaisesRegex(ValueError,"image no longer matches"):
                read_stage(r,stage)
            frame["file"]="../outside.png"
            rows[-1]["frames"]=[v["file"] for v in rows if v["kind"]=="frame"]
            write(r,rows)
            with self.assertRaisesRegex(ValueError,"Unsafe capture"):
                read_stage(r,stage)


if __name__ == "__main__":
    unittest.main()
