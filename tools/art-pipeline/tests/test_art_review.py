"""Exercise both the in-progress and acceptance paths without any artwork."""

from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
from art_review import CHECKS, validate  # noqa: E402


def example(form="mature"):
    return {
        "form": form,
        "revision": "07",
        "checks": {
            key: {"decision": "pass", "observation": f"{label}与设定一致", "action": "保留当前造型"}
            for key, label, _, _ in CHECKS
        },
    }


class ArtReviewTests(unittest.TestCase):
    def test_primary_views_and_identifiers(self):
        keys = [key for key, _, _, _ in CHECKS]
        self.assertEqual(len(keys), len(set(keys)))
        self.assertGreaterEqual(len(keys), 18)
        self.assertEqual({shot for _, _, _, shot in CHECKS}, {
            "front", "angle", "side", "back-angle", "rear", "root-side",
            "root-angle", "root-rear", "hero", "motion",
        })
        for key, label, criterion, _ in CHECKS:
            self.assertRegex(key, r"^[a-z][a-z_]*$")
            self.assertRegex(label, r"[一-鿿]")
            self.assertRegex(criterion, r"[一-鿿]")

    def test_complete_reports_for_both_forms_are_not_mutated(self):
        for form in ("chibi", "mature"):
            with self.subTest(form=form):
                report = example(form)
                original = deepcopy(report)
                validate(report)
                validate(report, require_pass=True)
                self.assertEqual(report, original)

    def test_incomplete_decisions_are_recordable_but_block_acceptance(self):
        report = example()
        report["checks"]["fork"].update(
            decision="unseen", observation="远侧叶被挡住", action="补拍斜后方机位",
        )
        report["checks"]["tips"].update(
            decision="revise", observation="右叶尖悬空", action="校正末端高度",
        )
        validate(report)
        with self.assertRaises(ValueError) as error:
            validate(report, require_pass=True)
        for text in ("fork", "尾叶与分叉", "unseen", "tips", "叶尖与贴地", "revise"):
            self.assertIn(text, str(error.exception))

    def test_unknown_form_and_invalid_revision(self):
        for form in ("", "Mature", "chibi ", None, []):
            with self.subTest(form=form), self.assertRaisesRegex(ValueError, "form"):
                validate(example(form))
        for revision in ("", "00", "7", 7, "007", "7.0", "０７", "07\n", " 07", None):
            with self.subTest(revision=revision), self.assertRaisesRegex(ValueError, "revision"):
                validate({**example(), "revision": revision})
        for revision in ("01", "08", "99"):
            validate({**example(), "revision": revision})

    def test_requires_objects_at_all_levels(self):
        for invalid in (None, [], " ", True):
            with self.subTest(invalid=invalid):
                with self.assertRaisesRegex(ValueError, "report"):
                    validate(invalid)
                with self.assertRaisesRegex(ValueError, "checks"):
                    validate({**example(), "checks": invalid})
                report = example()
                report["checks"]["ears"] = invalid
                with self.assertRaisesRegex(ValueError, "ears"):
                    validate(report)

    def test_rejects_missing_and_extra_fields_at_every_level(self):
        for depth in range(3):
            for key in ("extra", ("form", "motion", "action")[depth]):
                report = example()
                obj = (report, report["checks"], report["checks"]["root"])[depth]
                if key == "extra":
                    obj[key] = "多余"
                else:
                    del obj[key]
                with self.subTest(depth=depth, key=key), self.assertRaisesRegex(ValueError, key):
                    validate(report)

    def test_missing_and_unknown_check_are_both_identified(self):
        report = example()
        checks = report["checks"]
        checks["root_back"] = checks.pop("opening")
        with self.assertRaises(ValueError) as error:
            validate(report)
        self.assertIn("opening", str(error.exception))
        self.assertIn("root_back", str(error.exception))

    def test_decision_and_chinese_notes_are_required_even_for_unseen_items(self):
        for field in ("decision", "observation", "action"):
            for invalid in ("", " \n\t　", "PASS", "…", "07", None, {}):
                report = example("chibi")
                entry = report["checks"]["eyes"]
                entry["decision"] = "unseen"
                entry[field] = invalid
                with self.subTest(field=field, value=invalid), self.assertRaisesRegex(ValueError, f"eyes.*{field}"):
                    validate(report)
