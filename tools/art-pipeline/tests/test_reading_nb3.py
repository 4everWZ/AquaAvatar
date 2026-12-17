import base64
import contextlib
import hashlib
import io
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1]), *sys.path]):
    import reading_nb3 as nb3
    import nano_banana_layers as layers


class ReadingRequestTest(unittest.TestCase):
    def setUp(self):
        tmp = nb3.ROOT / "tmp"
        tmp.mkdir(exist_ok=True)
        scratch = tempfile.TemporaryDirectory(prefix="reading-request-", dir=tmp)
        self.addCleanup(scratch.cleanup)
        root = Path(scratch.name)
        self.base = root / ".local/reading"
        self.enterContext(patch.object(nb3, "ROOT", root))
        self.key = self.enterContext(patch.object(nb3, "read_api_key"))
        self.send = self.enterContext(patch.object(nb3, "run_request"))
        self.sheet = root / ".local/source-assets/mature/atlas/aqua-quiet-01.png"
        self.sheet.parent.mkdir(parents=True)
        Image.new("RGB", (48, 32), "purple").save(self.sheet)
        self.manifest = self.sheet.with_name("manifest.json")
        self.entry = {"file": self.sheet.name, "sha256": hashlib.sha256(self.sheet.read_bytes()).hexdigest()}
        self.manifest.write_text(json.dumps({"version": 2, "sheets": [{"file": "other.png"}, self.entry]}))
        self.portrait = root / ".local" / nb3.PORTRAIT

    def register_reading(self):
        self.portrait.parent.mkdir(parents=True)
        Image.new("RGBA", (32, 48), (10, 20, 30, 255)).save(self.portrait)
        refs = {self.portrait.name: hashlib.sha256(self.portrait.read_bytes()).hexdigest()}
        (self.base / "review").mkdir()
        (self.base / "review/quality.json").write_text(json.dumps({"reference_sha256": refs}))

    def cli(self, *args):
        with contextlib.redirect_stdout(io.StringIO()), patch.object(nb3.logging, "disable"):
            return nb3.main(list(args))

    def tearDown(self):
        self.key.assert_not_called()
        self.send.assert_not_called()

    def test_scene_is_offline_without_a_reading_directory_and_edits_require_reading_artwork(self):
        self.assertEqual(set(nb3.PROMPTS), {"scene", "layers", "blink", "look", "speak", "small", "half"})
        self.assertEqual(self.cli("scene"), 0)
        edits = set(nb3.PROMPTS) - {"scene"}
        for stage in edits:
            self.assertEqual(self.cli(stage, "--run"), 1)
        self.assertFalse(self.base.exists())
        self.register_reading()
        self.sheet.unlink()
        self.assertEqual(nb3.registered_portrait().data, self.portrait.read_bytes())
        for stage in edits:
            self.assertEqual(self.cli(stage), 0)
        self.assertFalse((self.base / "nb3").exists())

    def test_scene_rejects_replacement_or_unregistered_identity_before_credentials(self):
        self.register_reading()
        self.sheet.with_name("other.png").write_bytes(self.sheet.read_bytes())
        for sheets in [[], [self.entry, self.entry], [{"file": self.sheet.name}],
                       [{**self.entry, "file": "other.png"}], [{**self.entry, "sha256": "wrong"}]]:
            self.manifest.write_text(json.dumps({"version": 2, "sheets": sheets}))
            self.assertEqual(self.cli("scene", "--run"), 1)
        self.manifest.write_text(json.dumps({"version": 2, "sheets": [self.entry]}))
        self.sheet.write_bytes(self.portrait.read_bytes())
        self.assertEqual(self.cli("scene", "--run"), 1)
        self.sheet.unlink()
        self.assertEqual(self.cli("scene", "--run"), 1)

    def test_missing_or_replaced_plate_stops_before_credentials(self):
        self.register_reading()
        self.portrait.write_bytes(self.sheet.read_bytes())
        self.assertEqual(self.cli("look", "--run"), 1)
        self.portrait.unlink()
        self.assertEqual(self.cli("layers", "--run"), 1)

    def test_existing_attempt_is_never_retried(self):
        self.register_reading()
        (self.base / "nb3/blink-02").mkdir(parents=True)
        self.assertEqual(self.cli("blink", "--attempt", "2", "--run"), 1)
        self.assertEqual(self.cli("blink", "--attempt", "3"), 0)

    def test_whole_illustration_is_neither_a_cutout_nor_a_layer_request(self):
        master = nb3.registered_sheet()
        for composition, (aspect, direction) in nb3.COMPOSITIONS.items():
            prompt, request = nb3.prepare_illustration(master, composition)
            self.assertEqual(prompt, direction)
            self.assertEqual(request["input"][-1]["text"], prompt)
            self.assertEqual([item["type"] for item in request["input"]], ["image", "text"])
            self.assertEqual(base64.b64decode(request["input"][0]["data"]), self.sheet.read_bytes())
            self.assertEqual(request["response_format"]["aspect_ratio"], aspect)
            self.assertNotIn("background", request["response_format"])
            self.assertNotIn("image_config", request["generation_config"])
            self.assertFalse(request["store"])
            self.assertFalse(request["automatic_continuation"])
        self.assertEqual(self.cli("scene", "--composition", "chaise"), 0)
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as caught:
            self.cli("look", "--composition", "chaise", "--run")
        self.assertEqual(caught.exception.code, 2)

    def test_reading_prompts_leave_style_and_tail_palette_to_the_reference(self):
        for prompt in [nb3.REVISE, *(text for _, text in nb3.COMPOSITIONS.values())]:
            self.assertEqual(prompt.count("没有背鳍"), 1)
            self.assertNotRegex(prompt, r"日系|厚涂|悬空|隐形|尾[^。]*([蓝紫青]|渐变|增粗|对称|%|％)")

    def test_revision_requires_matching_completed_local_scene_and_retains_its_aspect(self):
        folder = self.base / "nb3/scene-01"
        folder.mkdir(parents=True)
        image = folder / "01.png"
        Image.new("RGB", (48, 32), "navy").save(image)
        receipt = {
            "attempt": 1, "requested_model": nb3.MODEL, "stage": "scene", "status": "received",
            "master_sha256": self.entry["sha256"],
            "composition": "shell", "prompt": nb3.COMPOSITIONS["shell"][1], "outputs": [],
        }
        self.assertEqual(layers.save_media(folder, receipt, [({}, "image/png", image.read_bytes())],
                                           complete=True), 0)
        log = folder / "request.json"
        log.write_text(json.dumps(receipt))
        args = ["scene", "--attempt", "2", "--revise", "1"]
        self.assertEqual(self.cli(*args), 0)
        prompt, request = nb3.prepare_illustration(nb3.reviewed_scene(1), None)
        self.assertEqual(prompt, nb3.REVISE)
        self.assertEqual(request["response_format"]["aspect_ratio"], "3:2")
        self.assertNotIn("background", request["response_format"])
        for bad in [{"status": "started"}, {"attempt": 9}, {"stage": "layers"}, {"master_sha256": ""},
                    {"revised_from": 3}, {"composition": "alcove"}]:
            log.write_text(json.dumps({**receipt, **bad}))
            self.assertEqual(self.cli(*args, "--run"), 1)
        log.write_text(json.dumps(receipt))
        Image.new("RGB", (48, 32), "teal").save(image)
        self.assertEqual(self.cli(*args, "--run"), 1)

    def test_every_composition_keeps_the_full_registered_reference(self):
        with patch.object(nb3, "prepare_illustration", wraps=nb3.prepare_illustration) as prepare:
            for composition in nb3.COMPOSITIONS:
                self.assertEqual(self.cli("scene", "--composition", composition), 0)
                self.assertEqual(prepare.call_args.args[0].data, self.sheet.read_bytes())
