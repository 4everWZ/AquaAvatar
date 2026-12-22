"""The historical fix is a private replay. Reject ambiguous seams instead of reassigning facial skin."""
import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "blender" / "mature_iris_binding.py"
SPEC = importlib.util.spec_from_file_location("mature_iris_binding", SCRIPT)
binding = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(binding)


class MatureIrisReplayTest(unittest.TestCase):
    def test_duplicated_export_vertices_on_same_island_are_allowed(self):
        self.assertEqual(binding.classify_source({4, 5}, {4: "eye.L", 5: "eye.L"}),
                         ("eye.L", {4, 5}))
        self.assertEqual(binding.classify_source({6, 7}, {4: "eye.L"}), (None, set()))

    def test_eye_to_skin_or_eye_to_eye_seam_is_not_an_iris(self):
        for matches, labels in [([], {}), ([4, 5], {4: "eye.L"}), ([4, 5], {4: "eye.L", 5: "eye.R"})]:
            with self.subTest(matches=matches, labels=labels), self.assertRaises(ValueError):
                binding.classify_source(set(matches), labels)

    def test_replay_only_targets_a_known_review_artifact(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            with self.assertRaises(ValueError):
                binding.atomic_private_write(root, "../../models/daily.glb", b"not a model")
            binding.atomic_private_write(root, "binding.json", b'{"review": true}')
            self.assertEqual((root / binding.REVIEW / "binding.json").read_bytes(), b'{"review": true}')
            self.assertFalse((root / ".local/models").exists())
