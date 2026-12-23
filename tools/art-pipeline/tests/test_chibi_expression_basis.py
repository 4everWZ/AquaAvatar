"""Keep genuine non-face expressions and shared facial accessors out of the historical Q correction."""
import importlib.util
import tempfile
import unittest
from pathlib import Path

import numpy as np

spec = importlib.util.spec_from_file_location('chibi_expression_basis', Path(__file__).resolve().parents[1] / 'blender/chibi_expression_basis.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class ExpressionBasisTest(unittest.TestCase):
    def setUp(self):
        self.common = np.array([[0, 0, 0], [0, .05, 0]], dtype='<f4')
        self.zero = np.zeros_like(self.common)

    def check(self, arrays):
        return m.verified_rollback(list(range(len(arrays))), 2, 2, arrays.__getitem__)

    def test_only_common_rollback_reuses_independent_zero_accessor(self):
        zero, count, peak = self.check([self.common, self.common.copy(), self.zero, self.zero.copy()])
        self.assertEqual((zero, count), (2, 1))
        self.assertAlmostEqual(peak, 50, places=5)

    def test_genuine_expression_or_unknown_custom_is_not_erased(self):
        for fields in ([self.common, self.zero, self.zero], [self.common, self.common, self.common],
                       [self.zero, self.zero, self.zero], [self.common, self.common, self.zero[:1]]):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                self.check(fields)

    def test_sparse_position_is_observed(self):
        blob = bytes([1, 0, 0, 0]) + self.common[1].tobytes()
        g = {'bufferViews': [{'byteLength': 1}, {'byteOffset': 4, 'byteLength': 12}], 'accessors': [
            {'componentType': 5126, 'type': 'VEC3', 'count': 2, 'sparse': {'count': 1, 'indices':
             {'bufferView': 0, 'componentType': 5121}, 'values': {'bufferView': 1}}}]}
        np.testing.assert_array_equal(m.vec3_accessor(g, blob, 0), self.common)

    def test_writes_only_named_private_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            with self.assertRaises(ValueError):
                m.private_write(root, '../../models/selected.glb', b'unknown')
            m.private_write(root, 'chibi-r18.json', b'{}')
            self.assertEqual((root / m.REVIEW / 'chibi-r18.json').read_bytes(), b'{}')


def check_actual_authoring_source():
    """Blender background-only regression: run real repair_geometry without saving or exporting the source."""
    import runpy
    import bpy

    recipe = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'blender/q_repair_and_npr.py'))
    bpy.ops.wm.open_mainfile(filepath=str(recipe['SRC_BLEND']), load_ui=False)
    mesh = bpy.data.objects['Mzkagami | Original full body, with native vertex IDs'].data
    keys = mesh.shape_keys.key_blocks

    def coordinates(key):
        flat = np.empty(3 * len(mesh.vertices), dtype=np.float32)
        keys[key].data.foreach_get('co', flat)
        return flat.reshape(-1, 3)

    base = coordinates('Basis')
    names = ('Fcl_EYE_Close', 'Fcl_MTH_A', 'jawOpen', 'Fcl_ALL_Joy', 'eyes_closed')
    before = {key: coordinates(key) - base for key in names}
    recipe['repair_geometry']()
    changed_basis = coordinates('Basis')
    moved = np.count_nonzero(np.linalg.norm(changed_basis - base, axis=1) > 1e-6)
    m.need(moved > 0, 'No neutral refinements exercised')
    for key, original_delta in before.items():
        active = np.count_nonzero(np.linalg.norm(original_delta, axis=1) > .0001)
        residual = np.abs(coordinates(key) - changed_basis - original_delta).max()
        m.need(active and residual < 1e-6, f'{key}: authored expression changed with a neutral edit ({residual} m)')
        print(f'{key}: {moved} refined vertices; {active} expression vertices; max residual {residual:.3g} m')


if __name__ == '__main__':
    import sys
    if '--check-source' in sys.argv:
        check_actual_authoring_source()
    else:
        unittest.main()
