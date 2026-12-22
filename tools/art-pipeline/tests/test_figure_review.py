"""Evidence checks must work with no licensed or personal files available."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools/art-pipeline/blender"))
from figure_review import (  # noqa: E402
    FORMS, SHOTS, CHECKS, blockers, init_record, load_record,
)


class ReviewEvidenceTests(unittest.TestCase):
    def setUp(self):
        (ROOT / "tmp").mkdir(exist_ok=True)
        temp = TemporaryDirectory(dir=ROOT / "tmp")
        self.addCleanup(temp.cleanup)
        self.record = Path(temp.name)/"chibi.json"
        init_record(self.record, "chibi", "08")
        self.report = load_record(self.record, "chibi", "08")
        self.frame = Path(temp.name)/"image.png"
        self.frame.touch()
        self.stamp = self.frame.stat().st_mtime_ns

    def test_existing_observations_cannot_be_reset_or_relabelled(self):
        with self.assertRaises(FileExistsError):
            init_record(self.record, "chibi", "08")
        for form, rev in (("mature", "08"), ("chibi", "09")):
            with self.assertRaisesRegex(ValueError, "不匹配"):
                load_record(self.record, form, rev)

    def test_accepting_template_text_is_blocked(self):
        for row in self.report["checks"].values():
            row["decision"] = "pass"
        self.assertTrue(blockers(self.report, {}, {}, [self.frame], self.stamp))

    def test_complete_record_still_requires_current_evidence(self):
        for row in self.report["checks"].values():
            row.update(decision="pass", observation="斜后可见双叶", action="保留形状")
        paths = {"hero": self.frame}
        self.assertFalse(blockers(self.report, paths, paths, [self.frame], self.stamp))
        historical = {k:v for k,v in self.report.items() if k != "art_set"}
        self.assertTrue(any("旧立绘" in issue for issue in blockers(historical,paths,paths,[self.frame],self.stamp)))
        self.assertTrue(blockers(self.report, paths, paths, [], self.stamp))
        self.assertTrue(blockers(self.report, {}, paths, [self.frame], self.stamp-1))
        self.assertTrue(blockers(self.report, {}, {"hero": self.record.with_suffix(".png")},
                                 [self.frame], self.stamp))

    def test_existing_study_records_match_the_checklist_and_are_rejected(self):
        self.assertEqual(set(SHOTS), {shot for _, _, _, shot in CHECKS})
        for form in FORMS:
            for revision in ("07", "08"):
                path = ROOT / "evaluations/results" / ("figure-"+revision) / (form+".json")
                result = load_record(path, form, revision)
                self.assertEqual(result["checks"]["fork"]["decision"], "revise")
                self.assertTrue(blockers(result, {}, {}, [self.frame], self.stamp))
