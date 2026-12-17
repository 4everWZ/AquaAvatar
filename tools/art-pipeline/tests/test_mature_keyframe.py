import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1]), *sys.path]):
    import mature_keyframe as frame


class StoryboardInputTest(TestCase):
    def setUp(self):
        base = Path(__file__).resolve().parents[3] / "tmp"
        base.mkdir(exist_ok=True)
        work = TemporaryDirectory(dir=base)
        self.addCleanup(work.cleanup)
        self.folder = Path(work.name)
        self.prompt = self.folder / "07-bed.json"

    def write(self, refs):
        self.prompt.write_text(json.dumps(dict(name="07-bed", prompt="demo", refs=refs)))

    def test_only_named_prior_shots_and_design_from_same_folder(self):
        refs = ["06-walk", "aqua-neutral-a"]
        images = [self.folder / (item + ".png") for item in refs]
        for image in images:
            image.write_bytes(b"fixture")
        self.write(refs)
        self.assertEqual(frame.shot_inputs(self.folder, "07-bed"), ("demo", images))
        for refs in [[], ["../raw"], ["07-bed"], ["08-tail"], ["multiview"], ["06-walk"] * 4]:
            self.write(refs)
            with self.assertRaises(ValueError):
                frame.shot_inputs(self.folder, "07-bed")

    def test_reject_linked_reference_and_wrong_job(self):
        raw = self.folder / "unregistered.png"
        raw.write_bytes(b"fixture")
        (self.folder / "06-walk.png").hardlink_to(raw)
        self.write(["06-walk"])
        with self.assertRaises(ValueError):
            frame.shot_inputs(self.folder, "07-bed")
        with self.assertRaises(ValueError):
            frame.shot_inputs(self.folder, "../07-bed")
