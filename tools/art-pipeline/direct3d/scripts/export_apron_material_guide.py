"""Extract material rails from a real upper/lower apron pattern for apron_material_guide.mjs.

Inputs are the two local NPZ exports in the figure study's apron-pattern/ folder.
No seated animation, test pose, appearance texture, or hand target enters this pack.
"""
import argparse
import json
from pathlib import Path

import numpy as np


def slice_column(u, original_uv, original_xyz, faces):
    """Intersect the requested longitudinal material coordinate with the actual source triangles."""
    hits = []
    for face in faces:
        uv, xyz = original_uv[face], original_xyz[face]
        dx = uv[:, 0] - u
        if (dx > 1e-6).all() or (dx < -1e-6).all():
            continue
        for i, j in ((0, 1), (1, 2), (2, 0)):
            if dx[i] * dx[j] < 0:
                t = dx[i] / (dx[i] - dx[j])
                hits.append((uv[i, 1]+t*(uv[j, 1]-uv[i, 1]), xyz[i]+t*(xyz[j]-xyz[i])))
            elif abs(dx[i]) < 1e-7:
                hits.append((uv[i, 1], xyz[i]))
    hits.sort(key=lambda a: a[0])
    keep = []
    for v, p in hits:
        if not keep or v - keep[-1][0] >= 1e-6:
            keep.append((v, p))
    if len(keep) < 1:
        raise ValueError(f'No original material at u={u:.6g}')
    return np.asarray([v for v,_ in keep]), np.stack([p for _,p in keep])


def compile_rails(source, panel, component, *, columns=49, rows=120):
    uv = panel['uv']
    faces = source['faces'][source['component'] == component]
    if not len(faces) or not (3 <= columns <= 256 and 3 <= rows <= 512):
        raise ValueError('Original material component or rail dimensions invalid')
    us = np.linspace(uv[:, 0].min(), uv[:, 0].max(), columns)
    vs = np.linspace(uv[:, 1].min(), uv[:, 1].max(), rows)
    rest = np.empty((columns, rows, 3))
    for i, u in enumerate(us):
        v, points = slice_column(u, source['uv'], source['rest'], faces)
        rest[i] = np.stack([np.interp(vs, v, p) for p in points.T], axis=1)
    sagittal = rest[:, :, [2, 1]]  # Forward and height; original width retained independently.
    sag = np.concatenate((np.zeros((columns, 1)), np.cumsum(np.linalg.norm(np.diff(sagittal, axis=1), axis=2), axis=1)), axis=1)
    uv_min = np.array([us[0], vs[0]])
    grid_size = np.array([columns-1, rows-1])
    q = np.clip((uv-uv_min)/(np.array([us[-1], vs[-1]])-uv_min)*grid_size, 0, grid_size)
    indices = np.minimum(np.floor(q).astype(int), grid_size-1)
    i, j = indices.T; a, b = (q-indices).T
    grid = ((1-a)[:,None]*rest[i,j]+a[:,None]*rest[i+1,j])*(1-b)[:,None] + ((1-a)[:,None]*rest[i,j+1]+a[:,None]*rest[i+1,j+1])*b[:,None]
    return dict(uv=uv, us=us, vs=vs, U=panel['upperU'], UI=panel['upperIndex'],
                seam=panel['seam'], x=rest[:, :, 0], sag=sag, detail=panel['V']-grid)


def write_pack(prefix, data):
    """Little-endian, four-byte-aligned segments. All offsets are counted in 32-bit elements."""
    payload = bytearray(); meta = {}
    for key, value in data.items():
        a = np.ascontiguousarray(value, dtype='<u4' if key in ('UI', 'seam') else '<f4')
        meta[key] = (len(payload)//4, a.size, a.dtype.name, a.shape)
        payload.extend(a.tobytes())
    prefix.with_suffix('.bin').write_bytes(payload)
    prefix.with_suffix('.json').write_text(json.dumps(meta, separators=(',', ':')), encoding='utf-8')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Original source.npz, with per-face material components and rest coordinates in mm')
    parser.add_argument('pattern', type=Path, help='Independent lower pattern.npz with native UV and upper seam')
    parser.add_argument('output', type=Path, help='Filename prefix for .bin and .json')
    parser.add_argument('--component', type=int, required=True)
    options = parser.parse_args()
    with np.load(options.source) as source, np.load(options.pattern) as panel:
        write_pack(options.output, compile_rails(source, panel, options.component))


if __name__ == '__main__':
    main()
