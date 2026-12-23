"""Count a resident set only when the Windows host really reported it."""
import sys
import unittest
from unittest.mock import patch

if sys.platform == "win32":
    import job_scope as job


@unittest.skipUnless(sys.platform == "win32", "Windows Job memory accounting")
class PrivateWorkingSetTests(unittest.TestCase):
    def query(self, provider):
        with patch.object(job, "meminfo", side_effect=provider):
            return job.read_member_memory(None)

    def test_commit_total_working_and_private_resident_are_distinct(self):
        def read(_, out, size):
            rec = out._obj
            rec.PrivateUsage, rec.WorkingSetSize, rec.PrivateWorkingSetSize = 8192, 4096, 2048
            return True
        self.assertEqual(self.query(read), (8192, 4096, 2048))

    def test_legacy_only_or_unsupported_suffix_reports_unknown(self):
        for mode in ("refuse", "ignore", "empty"):
            def read(_, out, size):
                rec = out._obj
                if isinstance(rec, job.Memory2):
                    if mode == "refuse":
                        return False
                    if mode == "empty":
                        rec.PrivateWorkingSetSize = 0
                rec.PrivateUsage, rec.WorkingSetSize = 8192, 4096
                return True
            with self.subTest(mode=mode):
                self.assertEqual(self.query(read), (8192, 4096, None))

    def test_partial_process_tree_coverage_does_not_report_a_zero_emulated_median(self):
        row = dict(incompleteMemorySample=False, activeProcesses=1, totalProcesses=1,
                   terminatedProcesses=0, kernelSeconds=0, privateCommitBytes=8192,
                   sumMemberWorkingSetBytes=4096, sumPrivateWorkingSetBytes=2048)
        samples = [dict(row, monotonic=i, userSeconds=i/2) for i in range(31)]
        self.assertEqual(job.summarize_window(samples)["sumPrivateWorkingSetBytes"]["median"], 2048)
        for s in samples[:4]:
            s["sumPrivateWorkingSetBytes"] = None
        result = job.summarize_window(samples)
        self.assertEqual(result["completePrivateWorkingSetSamples"], 27)
        self.assertIsNone(result["sumPrivateWorkingSetBytes"])
        self.assertEqual(result["sumMemberWorkingSetBytes"]["median"], 4096)
