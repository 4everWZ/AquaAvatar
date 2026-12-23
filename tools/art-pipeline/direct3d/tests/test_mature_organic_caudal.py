"""Portable control tests and an optional actual rigged replay, using a private manifest."""
from pathlib import Path
import io
import json
import os
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from build_mature_organic_caudal import ArrayPaint, main, joint_roles, owned_output, read_json
from runtime_review_skin import RuntimeSkin


def topology(faces, nverts):
    directed = np.vstack([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    ordered = np.sort(directed, axis=1)
    edges, rev, count = np.unique(ordered, axis=0, return_counts=True, return_inverse=True)
    directions = np.bincount(rev.ravel(), weights=np.where(directed[:, 0] < directed[:, 1], 1, -1))
    return [int(nverts-len(edges)+len(faces)), int(sum(count != 2)),
            int(np.count_nonzero(directions)), int(len(np.unique(faces)))]


def extract(path, rig, poses):
    skin = RuntimeSkin(path)
    j = skin.json
    n = next(n for n in j['nodes'] if n.get('name') == rig['node'])
    pr = j['meshes'][n['mesh']]['primitives'][0]
    a = pr['attributes']
    bind = skin.a(a['POSITION'])
    tri = skin.a(pr['indices']).reshape(-1, 3)
    palette = [j['nodes'][i]['name'] for i in j['skins'][n['skin']]['joints']]
    dense = np.zeros((len(bind), len(palette)))
    for col in range(4):
        np.add.at(dense, (np.arange(len(bind)), skin.a(a['JOINTS_0'])[:, col]),
                  skin.a(a['WEIGHTS_0'])[:, col])
    # Sample actual encoded sRGB at every registered surface UV. Different valid
    # gamut bases/PNG encodings may be equivalent, so never compare image bytes.
    mat = j['materials'][pr['material']]['pbrMetallicRoughness']
    tex = j['textures'][mat['baseColorTexture']['index']]
    view = j['bufferViews'][j['images'][tex['source']]['bufferView']]
    begin = view.get('byteOffset', 0)
    im = np.array(Image.open(io.BytesIO(skin.bin[begin:begin+view['byteLength']])).convert('RGB'))
    uv = skin.a(a['TEXCOORD_0']) * [im.shape[1], im.shape[0]] - .5
    lo = np.floor(uv).astype(int)
    u, v = np.clip(uv-lo, 0, 1).T[:, :, None]
    x, y = lo.T
    def sample(dx, dy):
        return im[(y+dy) % im.shape[0], (x+dx) % im.shape[1]]
    rgb = (1-u)*(1-v)*sample(0,0) + u*(1-v)*sample(1,0) + (1-u)*v*sample(0,1) + u*v*sample(1,1)
    parts = [skin.project(w)[rig['node']][0] for w in poses]
    return bind, tri, palette, dense, rgb, parts


def compare_shapes(reference, candidate, rig, poses):
    a, old_f, old_names, old_w, old_rgb, old_p = extract(reference, rig, poses)
    b, face, names, weight, color, posed = extract(candidate, rig, poses)
    if set(names) != set(old_names):
        raise ValueError('Different skin joint names')
    dist, match = cKDTree(a).query(b)
    if len(np.unique(match)) != len(a) or len(a) != len(b):
        raise ValueError('No unique bijection between the old and rebuilt skin')
    order = [old_names.index(n) for n in names]
    # Connectivity equality is expressed after positional correspondence, not identical primitive order.
    def face_keys(f):
        return {tuple(row) for row in np.sort(f, axis=1)}
    color_error = abs(color-old_rgb[match])
    return {
        'vertices': len(b), 'triangles': len(face), 'topology': topology(face, len(b)),
        'sameTriangleConnectivity': face_keys(old_f) == face_keys(match[face]),
        'maxBindMm': float(dist.max()*1000),
        'maxNeutralMotionMm': [float(np.linalg.norm(now-old[match],axis=1).max()*1000)
                               for old,now in zip(old_p,posed)],
        'maxJointWeightError': float(np.max(abs(weight-old_w[match][:,order]))),
        'maxWeightSumError': float(np.max(abs(weight.sum(1)-1))),
        'sampledPigment_p99_sRGB8': float(np.quantile(color_error,.99)),
    }


class OrganicCaudal(unittest.TestCase):
    def test_role_indices_do_not_depend_on_skin_order(self):
        r = {'hip':'hip','shaft':[str(i) for i in range(7)],'flukes':['left','right']}
        names = ['unused','right','5','hip','4','6','3','left','0','2','1']
        chain, leaves = joint_roles(names, r)
        self.assertEqual([names[i] for i in chain], [r['hip'],*r['shaft']])
        self.assertEqual([names[i] for i in leaves], r['flukes'])
        with self.assertRaises(ValueError):
            joint_roles(names+['left'],r)

    def test_derived_pigment_retains_side_and_chord(self):
        p = np.zeros((2,2,2,3),np.uint8)
        p[1,:,:,0] = 60
        p[:,1,:,1] = 100
        p[:,:,1,2] = 200
        c = ArrayPaint(p)
        s = c.sample(np.array([.25,.75]),np.array([-1,1]),np.array([.60,.20]))
        np.testing.assert_allclose(s,[[0,25,120],[60,75,40]],atol=1e-6)
        with self.assertRaises(ValueError):
            ArrayPaint(np.zeros((2,2,3)))

    def test_output_guard(self):
        with tempfile.TemporaryDirectory() as td:
            r = Path(td)
            self.assertEqual(owned_output(r / '.local/reviews/test/out.glb',r),r.resolve()/'.local/reviews/test/out.glb')
            with self.assertRaises(ValueError):
                owned_output(r / '.local/reviews/../../assets/current.glb',r)

    @unittest.skipUnless(os.environ.get('AQUA_MATURE_ORGANIC_REPLAY'), 'Private rig + calibrated art fixture required')
    def test_actual_replay(self):
        cfg = read_json(os.environ['AQUA_MATURE_ORGANIC_REPLAY'])
        from local_paths import REPO
        def local(raw):
            value = Path(os.path.expandvars(raw))
            return value if value.is_absolute() else REPO/value
        flags = cfg['argv'][:]
        for i,flag in enumerate(cfg['argv'][:-1]):
            if flag in ('--source','--poses','--calibration','--out','--capture','--slots','--rear-art','--paint-chart'):
                flags[i+1] = str(local(flags[i+1]))
        self.assertEqual(main(flags),0)
        candidate = local(cfg['candidate'])
        report = compare_shapes(local(cfg['reference']),candidate,read_json(local(cfg['calibration']))['rig'],
                                [read_json(local(p))['poses'][k]['world'] for p,k in cfg['checks']])
        self.assertEqual(report['topology'],[2,0,0,report['vertices']])
        self.assertTrue(report['sameTriangleConnectivity'])
        self.assertLess(report['maxBindMm'],.02)
        self.assertLess(max(report['maxNeutralMotionMm']),.02)
        self.assertLess(report['maxJointWeightError'],1e-5)
        self.assertLess(report['maxWeightSumError'],1e-5)
        self.assertLess(report['sampledPigment_p99_sRGB8'],1.1)
        owned_output(candidate.with_suffix('.replay.json')).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')


if __name__ == '__main__':
    unittest.main()
