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
        self.pose = root / ".local" / nb3.PORTRAIT
        self.tail = root / ".local" / nb3.DEFAULT_OUTPUT / "tail.png"
        self.tail.parent.mkdir(parents=True)
        refs = {}
        for i, path in enumerate((self.pose, self.tail)):
            Image.new("RGBA", (32, 48), (10, 20, 30 + i, 255)).save(path)
            refs[path.name] = hashlib.sha256(path.read_bytes()).hexdigest()
        (self.base / "review").mkdir()
        (self.base / "review/quality.json").write_text(json.dumps({"reference_sha256": refs}))

    def cli(self, *args):
        with contextlib.redirect_stdout(io.StringIO()), patch.object(nb3.logging, "disable"):
            return nb3.main(list(args))

    def tearDown(self):
        self.key.assert_not_called()
        self.send.assert_not_called()

    def test_preview_is_offline_and_uses_only_registered_plates(self):
        for stage in nb3.PROMPTS:
            self.assertEqual(self.cli(stage), 0)
            if stage != "room":
                expected = self.tail if stage == "tail" else self.pose
                self.assertEqual(nb3.reference_for(stage).data, expected.read_bytes())
        self.assertFalse((self.base / "nb3").exists())

    def test_missing_or_replaced_plate_stops_before_credentials(self):
        self.pose.write_bytes(self.tail.read_bytes())
        self.assertEqual(self.cli("look", "--run"), 1)
        self.tail.unlink()
        self.assertEqual(self.cli("tail", "--run"), 1)
        self.assertEqual(self.cli("room"), 0)

    def test_existing_attempt_is_never_retried(self):
        (self.base / "nb3/blink-02").mkdir(parents=True)
        self.assertEqual(self.cli("blink", "--attempt", "2", "--run"), 1)
        self.assertEqual(self.cli("blink", "--attempt", "3"), 0)
