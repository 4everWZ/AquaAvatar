import tempfile
import unittest
from pathlib import Path

from assemble_chibi_review import destination, publish_review


class PrivateBodyOutputTest(unittest.TestCase):
    def test_rejects_non_glb_and_paths_outside_the_private_tree(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            private = base / "reviews"
            self.assertEqual(destination(private / "figure" / "Aqua.glb", private),
                             (private / "figure" / "Aqua.glb").resolve())
            for name in (base / "installed" / "Aqua.glb", private / ".." / "Aqua.glb", private / "scene.md"):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    destination(name, private)

    def test_same_result_is_repeatable_and_a_different_review_is_not_overwritten(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "Aqua.glb"
            self.assertEqual(publish_review(out, b"first body"), "written")
            self.assertEqual(publish_review(out, b"first body"), "unchanged")
            with self.assertRaises(ValueError):
                publish_review(out, b"unreviewed replacement")
            self.assertEqual(out.read_bytes(), b"first body")
            self.assertEqual([p.name for p in out.parent.iterdir()], ["Aqua.glb"])

if __name__ == "__main__":
    unittest.main()
