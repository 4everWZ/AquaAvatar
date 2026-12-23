"""Repair only the audited Chibi facial-expression Basis rollback in two private r18-family exports.

Run from the repository: python tools/art-pipeline/blender/chibi_expression_basis.py {r18,organic}.
A new rig or an intentional expression on a non-face surface requires a fresh investigation.
"""
import argparse
import json
import os
import struct
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
SOURCES = {
    'r18': Path('.local/models/chibi_milestones/r18_flow/aqua_chibi_r18_flow.glb'),
    'organic': Path('.local/reviews/volume-graft/chibi/organic-y/Aqua.glb'),
}
REVIEW = Path('.local/reviews/chibi-expression-basis')
SURFACES = {
    'N00_000_Hair_00_HAIR_03', 'N00_000_Hair_00_HAIR_04', 'N00_000_Hair_00_HAIR_08',
    'N00_000_00_HairBack_00_HAIR', 'N00_000_00_Body_00_SKIN', 'N00_002_03_Tops_01_CLOTH_01',
    *(f'Accessory_CatEar_01_CLOTH_0{i}' for i in range(1, 5)),
}
CUSTOM = ['Mouth_Gulp_Open', 'Cheek_Puff_Chew', 'Eye_Peek_Curious', 'Eye_Happy_Arc']
PREFIXES = ('Fcl_', 'brow', 'eye', 'cheek', 'nose', 'jaw', 'mouth', 'tongue', '_eye', '_mouth', 'vee_', 'vrc.')


def need(ok, reason):
    if not ok:
        raise ValueError(reason)


def split_glb(raw):
    need(len(raw) >= 28 and struct.unpack_from('<4sII', raw) == (b'glTF', 2, len(raw)), 'Expected a binary glTF 2 file')
    size, tag = struct.unpack_from('<I4s', raw, 12)
    need(tag == b'JSON' and size <= len(raw) - 28, 'Missing JSON chunk')
    gltf = json.loads(raw[20:20 + size])
    bsize, tag = struct.unpack_from('<I4s', raw, 20 + size)
    need(tag == b'BIN\0' and 28 + size + bsize == len(raw), 'Expected a single embedded binary chunk')
    need(len(gltf['buffers']) == 1 and 'uri' not in gltf['buffers'][0], 'Expected an embedded buffer')
    return gltf, raw[28 + size:]


def vec3_accessor(gltf, binary, index):
    def array(view_index, offset, count, dtype, width):
        view = gltf['bufferViews'][view_index]
        item = np.dtype(dtype).itemsize
        stride = view.get('byteStride', item * width)
        need(view.get('buffer', 0) == 0 and stride >= item * width and count > 0
             and offset + (count - 1) * stride + width * item <= view['byteLength'], 'Invalid accessor range')
        return np.ndarray((count, width), dtype=dtype, buffer=binary,
                          offset=view.get('byteOffset', 0) + offset, strides=(stride, item))

    a = gltf['accessors'][index]
    need(a['componentType'] == 5126 and a['type'] == 'VEC3' and not a.get('normalized'), 'Expected VEC3 float positions')
    out = np.zeros((a['count'], 3), dtype='<f4')
    if 'bufferView' in a:
        out[:] = array(a['bufferView'], a.get('byteOffset', 0), a['count'], '<f4', 3)
    if 'sparse' in a:
        sp = a['sparse']
        indices, values = sp['indices'], sp['values']
        dt = {5121: 'u1', 5123: '<u2', 5125: '<u4'}[indices['componentType']]
        ids = array(indices['bufferView'], indices.get('byteOffset', 0), sp['count'], dt, 1).ravel()
        need(ids[-1] < a['count'] and np.all(ids[1:] > ids[:-1]), 'Invalid sparse vertex indices')
        out[ids] = array(values['bufferView'], values.get('byteOffset', 0), sp['count'], '<f4', 3)
    return out


def verified_rollback(refs, first_custom, count, read):
    """Each legacy field must be identical and every independent custom field zero on *this* primitive."""
    base = read(refs[0])
    need(base.shape == (count, 3) and np.isfinite(base).all(), 'Shape mismatch or nonfinite Basis')
    norms = np.linalg.norm(base, axis=1)
    affected = int((norms > 1e-6).sum())
    need(affected > 0, 'No demonstrated Basis rollback')
    for ref in set(refs[:first_custom]):
        need(np.array_equal(read(ref), base), 'Genuine or changed per-expression deformation; refusing repair')
    for ref in set(refs[first_custom:]):
        field = read(ref)
        need(field.shape == base.shape and not np.any(field != 0), 'Custom target carries deformation; refusing repair')
    return refs[first_custom], affected, float(norms.max() * 1000)


def repair(gltf, binary):
    nodes = [n for n in gltf['nodes'] if n.get('name', '').startswith('Mzkagami | Original full body')]
    need(len(nodes) == 1, 'Not the inspected Chibi body')
    mesh = gltf['meshes'][nodes[0]['mesh']]
    names = mesh['extras']['targetNames']
    need(len(names) == 141 and names[0] == 'Fcl_ALL_Neutral' and names[136] == 'eyes_closed'
         and names[137:] == CUSTOM and all(k.startswith(PREFIXES) for k in names[:137]), 'Unknown expression layout')
    changes, seen, report = [], set(), []
    for index, p in enumerate(mesh['primitives']):
        material = gltf['materials'][p['material']]['name']
        if material not in SURFACES:
            continue
        need(material not in seen and len(p['targets']) == len(names)
             and all(set(t) == {'POSITION'} for t in p['targets']), f'Unknown primitive layout: {material}')
        refs = [t['POSITION'] for t in p['targets']]
        count = gltf['accessors'][p['attributes']['POSITION']]['count']
        zero, n, peak = verified_rollback(refs, 137, count, lambda i: vec3_accessor(gltf, binary, i))
        changes.append((p, zero))
        seen.add(material)
        report.append(dict(material=material, primitive=index, vertices=n, maxCommonDeltaMm=peak))
    need(seen == SURFACES, 'A previously audited material is missing')
    for p, zero in changes:
        for target in p['targets'][:137]:
            target['POSITION'] = zero
    data = json.dumps(gltf, ensure_ascii=False, separators=(',', ':')).encode('utf8')
    data += b' ' * (-len(data) % 4)
    return (struct.pack('<4sIII4s', b'glTF', 2, 28 + len(data) + len(binary), len(data), b'JSON')
            + data + struct.pack('<I4s', len(binary), b'BIN\0') + binary), report


def private_write(root, name, data):
    allowed = {f'chibi-{variant}.{ext}' for variant in SOURCES for ext in ('glb', 'json')}
    need(name in allowed and root.is_absolute(), 'Unknown private review destination')
    directory = root / REVIEW
    need(directory.resolve() == directory, 'Refusing a redirected output directory')
    directory.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=directory, delete=False) as tmp:
        tpath = Path(tmp.name)
        try:
            tmp.write(data)
        except BaseException:
            tmp.close()
            tpath.unlink(missing_ok=True)
            raise
    try:
        os.replace(tpath, directory / name)
    finally:
        tpath.unlink(missing_ok=True)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('variant', choices=SOURCES)
    variant = ap.parse_args().variant
    source = ROOT / SOURCES[variant]
    corrected, affected = repair(*split_glb(source.read_bytes()))
    private_write(ROOT, f'chibi-{variant}.glb', corrected)
    private_write(ROOT, f'chibi-{variant}.json', json.dumps(affected, indent=2).encode())
    print(f"{variant}: {sum(p['vertices'] for p in affected)} corrected vertices in {len(affected)} independently checked primitives; {REVIEW}")
