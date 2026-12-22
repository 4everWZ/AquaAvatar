from io import BytesIO
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image


TOOL = Path(__file__).resolve().parents[1]
REPO = TOOL.parents[1]
PRIVATE_MARKER = "fake-private-marker"


class ReferencePreflightTest(unittest.TestCase):
    def setUp(self):
        tmp = REPO / "tmp"
        tmp.mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(prefix="aqua-preflight-test-", dir=tmp)
        self.addCleanup(temp.cleanup)
        self.cwd = Path(temp.name)
        self.repo = self.cwd / "fixture"
        self.cli = self.repo / "tools" / "art-pipeline" / "preflight.py"
        self.manifest = self.repo / "assets" / "references.json"
        self.bindings = self.repo / ".local" / "references.json"
        for path in (self.cli, self.manifest, self.bindings):
            path.parent.mkdir(parents=True)
        shutil.copyfile(TOOL / self.cli.name, self.cli)
        (self.cli.parent / "harness").mkdir()
        for name in ("art_sources.py","ref_calibration.py","blueprint_gates.py","svg_blueprints.py"):
            shutil.copyfile(TOOL / "harness" / name, self.cli.parent / "harness" / name)
        shutil.copyfile(REPO / "assets" / self.manifest.name, self.manifest)

        self.references = json.loads(self.manifest.read_text(encoding="utf-8-sig"))["references"]
        self.private_dir = self.cwd / PRIVATE_MARKER
        self.private_dir.mkdir()

    def write_bindings(self, paths):
        self.bindings.write_text(
            json.dumps({slot: str(path) for slot, path in paths.items()}), encoding="utf-8"
        )

    def valid_fixture(self):
        paths = {}
        for slot, reference in self.references.items():
            path = self.private_dir / f"{slot}.png"
            Image.new("RGB", (reference["width"], reference["height"])).save(path)
            paths[slot] = path
        self.write_bindings(paths)
        return paths

    def run_preflight(self, *args, current=False, env=None):
        result = subprocess.run(
            [sys.executable, str(self.cli), *([] if current else ["--legacy-control"]), *args],
            env=env,
            cwd=self.cwd,
            text=True,
            capture_output=True,
            check=False,
        )
        output = result.stdout + result.stderr
        self.assertNotIn(PRIVATE_MARKER, output)
        self.assertNotIn(str(self.cwd), output)
        self.assertNotIn("Traceback", output)
        return result.returncode, output

    def test_manifest_only_ignores_local_bindings(self):
        self.bindings.write_text(PRIVATE_MARKER, encoding="utf-8")
        code, output = self.run_preflight("--manifest-only")
        self.assertEqual(code, 0, output)
        self.assertIn("mode: manifest-only", output)
        self.assertEqual(output.count(": OK (PNG "), 4)

    def test_strict_decodes_four_references_from_another_working_directory(self):
        self.valid_fixture()
        code, output = self.run_preflight()
        self.assertEqual(code, 0, output)
        self.assertIn("mode: strict", output)
        self.assertEqual(output.count(": OK (PNG "), 4)

    def test_default_uses_six_current_sheets_never_the_legacy_files(self):
        import os
        env = dict(os.environ, AQUA_ART_REFERENCE_DIR=str(self.private_dir))
        self.valid_fixture()
        code, output = self.run_preflight("--manifest-only", current=True, env=env)
        self.assertEqual(code, 0, output); self.assertEqual(output.count(": OK (PNG "), 6)
        self.assertIn("chibi-3view-structure-4k.png", output)
        code, output = self.run_preflight(current=True, env=env)
        self.assertNotEqual(code, 0); self.assertIn("six-sheet", output)

    def test_strict_reports_missing_and_invalid_map(self):
        code, output = self.run_preflight()
        self.assertEqual(code, 1, output)
        self.assertIn("local reference map is missing", output)

        paths = self.valid_fixture()
        paths["q-design-sheet"] = PRIVATE_MARKER
        self.write_bindings(paths)
        code, output = self.run_preflight()
        self.assertEqual(code, 1, output)
        self.assertIn("q-design-sheet requires an absolute local file path", output)

    def test_manifest_only_rejects_duplicate_json_entries(self):
        data = self.manifest.read_text(encoding="utf-8-sig")
        data = data.replace('"schema_version": 2', '"schema_version": 2, "schema_version": 2')
        self.manifest.write_text(data, encoding="utf-8")
        code, output = self.run_preflight("--manifest-only")
        self.assertEqual(code, 1, output)
        self.assertIn("manifest contains invalid or duplicate JSON entries", output)

    def test_strict_rejects_missing_wrong_size_wrong_format_and_damaged_png(self):
        paths = self.valid_fixture()
        paths["q-design-sheet"].unlink()
        Image.new("RGB", (1, 1)).save(paths["q-anatomy-sheet"])
        Image.new("RGB", (1672, 941)).save(paths["mature-design-sheet"], format="JPEG")
        damaged = paths["mature-anatomy-sheet"]
        damaged.write_bytes(damaged.read_bytes()[:64])

        code, output = self.run_preflight()
        self.assertEqual(code, 1, output)
        self.assertIn("q-design-sheet: FAIL (expected PNG 1672x941; file is missing)", output)
        self.assertIn("dimensions differ from manifest (found 1x1)", output)
        self.assertIn("mature-design-sheet: FAIL (expected PNG 1672x941; file is not a readable PNG)", output)
        self.assertIn("mature-anatomy-sheet: FAIL (expected PNG 1448x1086; PNG verification failed)", output)

    def test_strict_rejects_missing_or_incorrect_iend_crc(self):
        paths = self.valid_fixture()
        truncated = paths["q-design-sheet"]
        truncated.write_bytes(truncated.read_bytes()[:-4])
        corrupted = paths["mature-design-sheet"]
        data = corrupted.read_bytes()
        corrupted.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))

        code, output = self.run_preflight()
        self.assertEqual(code, 1, output)
        for slot in ("q-design-sheet", "mature-design-sheet"):
            self.assertIn(f"{slot}: FAIL (expected PNG 1672x941; PNG terminal IEND is invalid)", output)

    def test_unc_and_device_paths_are_rejected_without_target_io(self):
        preflight = runpy.run_path(str(TOOL / "preflight.py"))
        read_bindings = preflight["read_bindings"]
        prefixes = (r"\\", "//", "/\\", "\\\\.\\", "\\\\?\\", "//?/", "\\??\\")
        for prefix in prefixes:
            with self.subTest(prefix=prefix):
                paths = dict.fromkeys(self.references, str(self.private_dir))
                paths["q-design-sheet"] = f"{prefix}{PRIVATE_MARKER}.invalid/share/image.png"
                with (
                    patch.dict(read_bindings.__globals__, {"read_json": lambda *_: paths}),
                    patch.object(Path, "stat", side_effect=AssertionError("target stat")),
                    patch.object(Path, "resolve", side_effect=AssertionError("target resolve")),
                    patch.object(Path, "open", side_effect=AssertionError("target open")),
                ):
                    with self.assertRaisesRegex(
                        preflight["ConfigError"],
                        r"^q-design-sheet requires a local path outside UNC shares and device namespaces$",
                    ):
                        read_bindings(self.bindings)

    def test_strict_rejects_identical_paths_and_hard_link_aliases(self):
        paths = self.valid_fixture()
        alias = self.private_dir / "alias.png"
        alias.hardlink_to(paths["q-anatomy-sheet"])
        paths["mature-design-sheet"] = paths["q-design-sheet"]
        paths["mature-anatomy-sheet"] = alias
        self.write_bindings(paths)

        code, output = self.run_preflight()
        self.assertEqual(code, 1, output)
        self.assertIn("mature-design-sheet: FAIL (expected PNG 1672x941; same file target as q-design-sheet)", output)
        self.assertIn("mature-anatomy-sheet: FAIL (expected PNG 1448x1086; same file target as q-anatomy-sheet)", output)

    def test_pixel_decoding_failure_is_reported_after_successful_verification(self):
        verify_png = runpy.run_path(str(TOOL / "preflight.py"))["verify_png"]
        source = BytesIO()
        Image.new("RGB", (1, 1)).save(source, format="PNG")
        with patch("PIL.Image.open") as open_image:
            with open_image.return_value as image:
                image.size = (1, 1)
                image.n_frames = 1
                image.load.side_effect = OSError(PRIVATE_MARKER)

            result = verify_png(source, (1, 1))

            self.assertEqual(result, "PNG pixel decoding failed")
            self.assertEqual(open_image.call_count, 2)
            image.verify.assert_called_once_with()
            image.load.assert_called_once_with()

    def test_invalid_arguments_do_not_echo_user_values(self):
        code, output = self.run_preflight(f"--manifest-only={PRIVATE_MARKER}")
        self.assertEqual(code, 2, output)
        self.assertIn("unsupported arguments", output)
