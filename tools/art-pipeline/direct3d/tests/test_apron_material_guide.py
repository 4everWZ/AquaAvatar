"""A rectangular reference panel fixes the exporter axis conventions and binary layout."""
from pathlib import Path
import json
import sys
import tempfile
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from export_apron_material_guide import compile_rails, write_pack


class MaterialRailExportTest(unittest.TestCase):
    def test_recovers_native_uv_seam_free_length_and_offsets(self):
        uv = np.array([[0., 0.], [1., 0.], [1., 1.], [0., 1.]])
        rest = np.array([[-20., 60., 2.], [20., 60., 2.], [20., 0., 2.], [-20., 0., 2.]])
        source = dict(uv=uv, rest=rest, faces=np.array([[0, 1, 2], [0, 2, 3]]), component=np.array([7, 7]))
        panel = dict(uv=uv, V=rest.copy(), upperU=np.array([0., 1.]), upperIndex=np.array([5, 9]), seam=np.array([0, 1]))
        panel["V"][2, 2] += 2.75
        out = compile_rails(source, panel, 7, columns=3, rows=5)
        np.testing.assert_allclose(out["x"], np.tile([[-20.], [0.], [20.]], (1, 5)))
        np.testing.assert_allclose(out["sag"], np.tile([0., 15., 30., 45., 60.], (3, 1)))
        np.testing.assert_allclose(out["detail"][2], [0., 0., 2.75])
        np.testing.assert_array_equal(out["seam"], [0, 1])
        with tempfile.TemporaryDirectory() as d:
            base = Path(d) / "apron"
            write_pack(base, out)
            meta = json.loads(base.with_suffix(".json").read_text())
            buf = base.with_suffix(".bin").read_bytes()
            for key in ("UI", "seam", "sag", "detail", "uv"):
                offset, count, kind, shape = meta[key]
                self.assertEqual(kind, "uint32" if key in ("UI", "seam") else "float32")
                a = np.frombuffer(buf, dtype="<u4" if kind=="uint32" else "<f4", count=count, offset=offset*4).reshape(shape)
                np.testing.assert_allclose(a, out[key])
        with self.assertRaisesRegex(ValueError, "component"):
            compile_rails(source, panel, 99)


if __name__ == "__main__":
    unittest.main()
