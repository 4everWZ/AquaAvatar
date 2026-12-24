"""Sampler and evidence regressions for the read-only masked-face authoring tool."""
from dataclasses import replace
from pathlib import Path
import struct
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from mask_alpha_proof import (
    ACTUAL_MIP_READBACK, LINEAR, LINEAR_MIPMAP_LINEAR, REPEAT, UNKNOWN,
    UV_ROW_ORDER, WHOLE_MASKED, AlphaPlane, MaskAlphaProof, MaskSampling,
)


def plane(w, h, values, order=UV_ROW_ORDER):
    return AlphaPlane(w, h, bytes(values), order)


def material(**kw):
    s = MaskSampling('MASK', .45, 1., 0, False, 'baseColor',
                     ACTUAL_MIP_READBACK, REPEAT, REPEAT,
                     LINEAR_MIPMAP_LINEAR, LINEAR, 1.)
    return replace(s, **kw)


def prove(levels, sampling=None, source=None):
    return MaskAlphaProof(sampling or material(), source or levels[0], levels)


def point(u, v):
    return ((u,v),(u,v),(u,v))


class MaskAlphaProofTests(unittest.TestCase):
    def test_opaque_outside_triangle_but_inside_aabb_retained(self):
        # Only the bottom-right texel center (outside the triangle) is opaque.
        a = [0]*15+[255]
        r = prove([plane(4,4,a), plane(2,2,[0,0,0,64]), plane(1,1,[16])])
        result = r.classify(((.125,.125),(.875,.125),(.125,.875)))
        self.assertEqual(result.status, UNKNOWN)
        self.assertEqual(result.levels[0].rect_alpha_upper_u8, 255)

    def test_bilinear_boundary_uses_uv_value_not_neighbor_max(self):
        r = prove([plane(2,1,[0,255]),plane(1,1,[128])],
                  material(alpha_cutoff=.9))
        bound = r.classify(point(.5,.5))
        self.assertGreaterEqual(bound.levels[0].rect_alpha_upper_u8,127.5)
        self.assertLess(bound.levels[0].rect_alpha_upper_u8,127.502)
        self.assertEqual(bound.status,WHOLE_MASKED)
        # At an opaque neighboring texel center must retain despite same texture.
        self.assertEqual(r.classify(point(.75,.5)).status, UNKNOWN)

    def test_repeat_opposite_bank_negative_and_one_boundary(self):
        r = prove([plane(4,1,[0,0,0,255]),plane(2,1,[0,128]),plane(1,1,[64])])
        a=r.classify(point(0,.5)); b=r.classify(point(1,.5))
        self.assertEqual(a.status,UNKNOWN)
        self.assertGreaterEqual(a.levels[0].rect_alpha_upper_u8,127.5)
        self.assertAlmostEqual(a.levels[0].rect_alpha_upper_u8,b.levels[0].rect_alpha_upper_u8,places=7)
        u=r.classify(((-.02,.5),(.02,.5),(-.02,.51)))
        self.assertGreater(u.levels[0].rect_alpha_upper_u8,147.8)
        w=r.classify(((.98,.5),(1.02,.5),(.98,.51)))
        self.assertAlmostEqual(u.levels[0].rect_alpha_upper_u8,w.levels[0].rect_alpha_upper_u8,places=3)

    def test_repeat_other_axis_and_full_period_npot(self):
        r=prove([plane(3,2,[0,0,0,0,255,0]),plane(1,1,[42])])
        a=r.classify(point(.5,0))
        self.assertGreaterEqual(a.levels[0].rect_alpha_upper_u8,127.5)
        both=r.classify(((-1.3,-2),(2.4,-2),(-1.3,3)))
        self.assertEqual(both.levels[0].rect_alpha_upper_u8,255)
        self.assertEqual(both.status,UNKNOWN)

    def test_deep_mip_reveals_otherwise_transparent_uv(self):
        a=[0,0,255,255,0,0,255,255,255,255,255,255,255,255,255,255]
        r=prove([plane(4,4,a),plane(2,2,[0,255,255,255]),plane(1,1,[191])],
                material(alpha_cutoff=.65))
        e=r.classify(point(.25,.25))
        self.assertLess(e.levels[0].rect_alpha_upper_u8,.01)
        self.assertLess(e.levels[1].rect_alpha_upper_u8,.01)
        self.assertEqual(e.levels[2].rect_alpha_upper_u8,191)
        self.assertEqual(e.status,UNKNOWN)

    def test_strict_cutoff_equality_and_guard_equality(self):
        levels=[plane(1,1,[64])]
        self.assertEqual(prove(levels,material(alpha_cutoff=64/255)).classify(point(.5,.5)).status,UNKNOWN)
        self.assertEqual(prove(levels,material(alpha_cutoff=65/255)).classify(point(.5,.5)).status,UNKNOWN)
        self.assertEqual(prove(levels,material(alpha_cutoff=66/255)).classify(point(.5,.5)).status,WHOLE_MASKED)

    def test_shader_float_rounding_does_not_certify_equal_near_cut(self):
        # Source JSON might differ in double while shader uniforms round equal.
        p=prove([plane(1,1,[255])],material(color_alpha=.449999988,alpha_cutoff=.45))
        self.assertEqual(p.classify(point(.5,.5)).status,UNKNOWN)

    def test_non_amplifying_color_and_vertex_alpha(self):
        a=prove([plane(1,1,[255])],material(color_alpha=.2))
        self.assertEqual(a.classify(point(.5,.5)).status,WHOLE_MASKED)
        result=prove([plane(1,1,[255])]).classify(point(.5,.5),(.1,.2,.3))
        self.assertEqual(result.status,WHOLE_MASKED)
        self.assertGreaterEqual(result.alpha_upper,.3)
        self.assertEqual(a.classify(point(.5,.5),(.5,1.01,.6)).status,UNKNOWN)
        self.assertEqual(a.classify(point(.5,.5),(.5,float('nan'),.6)).status,UNKNOWN)
        self.assertEqual(a.classify(point(.5,.5),()).status,UNKNOWN)

    def test_unsupported_material_or_actual_sampling_never_certified(self):
        for kw in (
            {'alpha_mode':'OPAQUE'},{'alpha_mode':'BLEND'},{'texture_semantic':'normal'},
            {'texture_coord':1},{'texture_coord':False},{'has_texture_transform':True},
            {'has_texture_transform':None},{'actual_readback_kind':'cpu-box'},
            {'min_filter':LINEAR},{'mag_filter':9728},{'wrap_s':33071},{'wrap_t':33648},
            {'color_alpha':1.01},{'color_alpha':-0.01},{'alpha_cutoff':float('nan')},
            {'max_anisotropy':2.},{'max_anisotropy':None}
        ):
            with self.subTest(kw=kw):
                r=prove([plane(1,1,[0])],material(**kw))
                e=r.classify(point(.1,.1))
                self.assertEqual(e.status,UNKNOWN)
                self.assertIsNone(e.alpha_upper)

    def test_readback_horizontal_vertical_orientation_or_dimensions_mismatch(self):
        src=plane(2,2,[1,2,3,4])
        xflip=plane(2,2,[2,1,4,3]); yflip=plane(2,2,[3,4,1,2])
        for got in [xflip,yflip,plane(4,1,[1,2,3,4]),
                    plane(2,2,[1,2,3,4],'u1-col0-v0-row0')]:
            with self.subTest(got=got):
                r=prove([got,plane(1,1,[2])],source=src)
                self.assertEqual(r.classify(point(.3,.4)).status,UNKNOWN)
                self.assertIsNotNone(r.validation_error)
        r=prove([src,plane(1,1,[2])])
        self.assertEqual(r.classify(point(.3,.4)).status,WHOLE_MASKED)

    def test_incomplete_or_wrong_mip_chain_and_bad_alpha_data(self):
        src=plane(4,3,[0]*12); mid=plane(2,1,[0,0]); last=plane(1,1,[0])
        for chain in [[src,mid],[src,last],[src,mid,last,last],[src,plane(1,2,[0,0]),last],
                      [src,AlphaPlane(2,1,b'\x00',UV_ROW_ORDER),last]]:
            with self.subTest(chain=chain):
                self.assertEqual(prove(chain,source=src).classify(point(.5,.5)).status,UNKNOWN)
        self.assertEqual(prove([src,mid,last]).classify(point(.5,.5)).status,WHOLE_MASKED)

    def test_unknown_nonfinite_or_malformed_uv(self):
        p=prove([plane(1,1,[0])])
        for uv in (None, [], ((0,1),(0,1)), ((0,1),(0,1),(float('nan'),1)),
                   ((0,1),(0,1),(False,1)), ((0,1),(0,1),('0',1)),
                   ((0,0),(10**1000,0),(0,1))):
            with self.subTest(uv=uv):
                self.assertEqual(p.classify(uv).status,UNKNOWN)

    def test_transparent_texture_every_repeat_bound_safe(self):
        p=prove([plane(3,5,[0]*15),plane(1,2,[0]*2),plane(1,1,[0])])
        r=p.classify(((-1000.,-2000.),(8000.,-.1),(.9,10000.)))
        self.assertEqual(r.status,WHOLE_MASKED)
        self.assertTrue(all(q.rect_alpha_upper_u8==0 for q in r.levels))


if __name__ == '__main__':
    unittest.main()
