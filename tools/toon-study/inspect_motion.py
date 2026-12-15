"""Run in background Blender on the baked study. Never writes to the .blend.

blender --factory-startup --disable-autoexec -b .local/turn-study/3d/mature-study.blend \
    --python-exit-code 1 --python tools/toon-study/inspect_motion.py
"""
import json
from collections import defaultdict
from pathlib import Path

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree


OUTPUT = Path(__file__).resolve().parents[2] / '.local/turn-study/qa/motion'
EPS = 1e-4
MIN_EDGE = 1e-3
PAIRS = [('tail', 'skirt'), ('legL', 'legR'), ('shoeL', 'shoeR')]
for side, other in [('L', 'R'), ('R', 'L')]:
    PAIRS.extend([('tail', 'leg' + side), ('tail', 'shoe' + side),
                  ('skirt', 'leg' + side), ('leg' + side, 'shoe' + other)])


def read(sequence, key, dtype, width):
    values = np.empty((len(sequence), width), dtype=dtype)
    sequence.foreach_get(key, values.ravel())
    return values


def parts(obj, edges, rest):
    # A blended ankle also has the foot group. Expand the thigh's connected
    # component through the ankle before assigning the separate shoe pieces.
    roots = list(range(len(obj.data.vertices)))

    def find(i):
        while roots[i] != i:
            roots[i] = roots[roots[i]]
            i = roots[i]
        return i

    for a, b in edges.tolist():
        roots[find(a)] = find(b)
    labels = np.fromiter((find(i) for i in range(len(roots))), dtype=np.int32)
    names = [g.name for g in obj.vertex_groups]
    ids = defaultdict(set)
    for v in obj.data.vertices:
        for g in v.groups:
            if g.weight > 0:
                ids[names[g.group]].add(labels[v.index])
    groups = {'tail': ids['fluke'] | ids['tail0']}
    for side in 'LR':
        groups['leg' + side] = ids['thigh' + side]
        groups['shoe' + side] = ids['foot' + side] - groups['leg' + side]
    # Identify the main pleats and underskirts by the original section meshes.
    # Their hems have skirt weights but their upper rows can be pure pelvis.
    dress = bpy.context.scene.collection.children['Dress']
    counts = np.bincount(labels)
    groups['skirt'] = set()
    for part in dress.objects:
        if part.name.split('.')[0] not in ('Box pleats', 'Ruffled underskirt'):
            continue
        source = read(part.data.vertices, 'co', np.float32, 3)
        matrix = np.array(part.matrix_world)
        source = source @ matrix[:3, :3].T + matrix[:3, 3]
        matches = [i for i in ids['skirt'] if counts[i] == len(source)
                   and np.allclose(rest[labels == i], source, atol=1e-5)]
        if len(matches) != 1:
            raise ValueError('Cannot isolate ' + part.name)
        groups['skirt'].add(matches[0])
    result = {name: np.flatnonzero(np.isin(labels, list(group))) for name, group in groups.items()}
    all_indices = np.concatenate(list(result.values()))
    if any(len(v) == 0 for v in result.values()) or len(np.unique(all_indices)) != len(all_indices):
        raise ValueError('Missing or ambiguous mesh components')
    return result


def length(v):
    return np.sqrt(np.einsum('ij,ij->i', v, v))


class Part:
    def __init__(self, rest, indices, triangles, edges):
        reverse = np.full(len(rest), -1, dtype=np.int32)
        reverse[indices] = np.arange(len(indices))
        self.idx = indices
        self.faces = reverse[triangles[reverse[triangles[:, 0]] >= 0]].tolist()
        local = edges[reverse[edges[:, 0]] >= 0]
        lengths = length(rest[local[:, 0]] - rest[local[:, 1]])
        valid = lengths >= MIN_EDGE
        self.starts, self.ends = local[valid].T
        self.lengths = lengths[valid]

    def strain(self, points, rest):
        stretch = length(points[self.starts] - points[self.ends]) / self.lengths
        lo, hi = stretch.argmin(), stretch.argmax()
        def midpoint(i):
            return float(.5 * (rest[self.starts[i], 2] + rest[self.ends[i], 2]))
        return {'minEdgeRatio': float(stretch[lo]), 'minEdgeAtRestZ': midpoint(lo),
                'maxEdgeRatio': float(stretch[hi]), 'maxEdgeAtRestZ': midpoint(hi),
                'edgesBeyond10Percent': int(np.sum(np.abs(stretch - 1) > .1))}


def overlaps(points, sections):
    coords = {key: points[p.idx] for key, p in sections.items()}
    boxes = {k: (v.min(axis=0), v.max(axis=0)) for k, v in coords.items()}
    trees = {}

    def tree(k):
        if k not in trees:
            trees[k] = BVHTree.FromPolygons(coords[k].tolist(), sections[k].faces, all_triangles=True)
        return trees[k]

    for a, b in PAIRS:
        lo, hi = boxes[a]
        lo2, hi2 = boxes[b]
        separate = np.any(hi < lo2) or np.any(hi2 < lo)
        yield a + '/' + b, set() if separate else set(tree(a).overlap(tree(b)))


def landmarks(rest, indices):
    # Actual transverse chords, including both distal leaf tips. Ankle and
    # heel markers also come from mesh vertices, not animated bone transforms.
    spans = {}
    regions = {}
    tail = indices['tail']
    for name, z in [('root', 3.85), ('middle', 2.65), ('narrow', .735)]:
        ring = tail[np.isclose(rest[tail, 2], z, atol=EPS)]
        spans[name] = ring[[rest[ring, 0].argmin(), rest[ring, 0].argmax()]]
    leaves = tail[rest[tail, 2] < .61]
    spans['fluke'] = leaves[[rest[leaves, 0].argmin(), rest[leaves, 0].argmax()]]
    for side, sign in [('L', -1), ('R', 1)]:
        regions['leaf' + side] = leaves[sign * rest[leaves, 0] > .05]
        shoe = indices['shoe' + side]
        spans['shoe' + side] = shoe[[rest[shoe, 1].argmin(), rest[shoe, 1].argmax()]]
        leg = indices['leg' + side]
        regions['ankle' + side] = leg[rest[leg, 2] < .36]
    return spans, regions


def chord(points, span):
    x, y, _ = points[span[1]] - points[span[0]]
    return float(np.arctan2(y, x)), float(np.hypot(x, y))


def vent_region(rest, skirt, pairs):
    """Bound the skirt triangles touched by the tail in bind space."""
    faces = {j for _, j in pairs}
    if not faces:
        return {}
    indices = np.unique([skirt.faces[j] for j in faces])
    vertices = rest[skirt.idx[indices]]
    angle = np.degrees(np.arctan2(np.abs(vertices[:, 0]), vertices[:, 1]))
    return {'skirtTriangles': len(faces), 'maxDegreesFromBack': float(angle.max()),
            'minY': float(vertices[:, 1].min()), 'minZ': float(vertices[:, 2].min()),
            'maxZ': float(vertices[:, 2].max())}


def main():
    if not bpy.app.background or not bpy.data.filepath:
        raise RuntimeError('Open the baked study in a separate background Blender process')
    scene = bpy.context.scene
    obj = scene.objects['Aqua']
    mesh = obj.data
    if not obj.matrix_world.is_identity or not obj.find_armature():
        raise ValueError('Expected a world-space baked skin')
    rest = read(mesh.vertices, 'co', np.float32, 3)
    edges = read(mesh.edges, 'vertices', np.int32, 2)
    triangles = read(mesh.loop_triangles, 'vertices', np.int32, 3)
    indices = parts(obj, edges, rest)
    sections = {k: Part(rest, v, triangles, edges) for k, v in indices.items()}
    spans, regions = landmarks(rest, indices)
    baseline = dict(overlaps(rest, sections))
    summary = {
        'blender': bpy.app.version_string, 'fps': scene.render.fps, 'vertices': len(rest),
        'sections': {k: {'vertices': len(p.idx), 'triangles': len(p.faces), 'edges': len(p.lengths)}
                     for k, p in sections.items()},
        'restPairs': {k: len(pairs) for k, pairs in baseline.items()},
        'limits': [
            'World-space evaluated vertices at integer frames, not continuous swept volumes.',
            'Triangle-surface crossings using bind triangulation; not containment, visibility or penetration depth.',
            'New pairs exclude exact triangle pairs present in the unposed mesh. Existing contacts may move.',
            'Skirt includes pleats and both underskirts, excluding decorative trims and apron.',
            'Excludes internal self-intersection, intentional same-side ankle/shoe joins and upper body.',
            'Ground tolerance 0.0001. Edge ratios exclude rest lengths below 0.001. Units are Blender units.',
        ],
    }
    print('QA static', summary['sections'], summary['restPairs'], flush=True)
    frames = []
    vent_pairs = set()
    previous = None
    points = np.empty_like(rest)
    for frame in range(scene.frame_start, scene.frame_end + 1):
        scene.frame_set(frame)
        obj_eval = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        if len(obj_eval.data.vertices) != len(rest) or not obj_eval.matrix_world.is_identity:
            raise ValueError('Evaluated mesh changed topology or coordinates')
        obj_eval.data.vertices.foreach_get('co', points.ravel())
        if not np.isfinite(points).all():
            raise ValueError(f'Nonfinite vertex in frame {frame}')
        row = {'frame': frame}
        for name, p in sections.items():
            row.update({name + '.' + key: value for key, value in p.strain(points, rest).items()})
            row[name + '.minZ'] = float(points[p.idx, 2].min())
            row[name + '.maxStep'] = float(length(points[p.idx] - previous[p.idx]).max()) if previous is not None else 0.
            if name.startswith('shoe'):
                grounded = previous is not None and abs(row[name + '.minZ']) <= EPS and \
                    abs(frames[-1][name + '.minZ']) <= EPS
                row[name + '.plantedStep'] = row[name + '.maxStep'] if grounded else 0.
        for name, idx in regions.items():
            row[name + '.minZ'] = float(points[idx, 2].min())
        for name, span in spans.items():
            angle, width = chord(points, span)
            row[name + '.angle'] = angle
            row[name + '.spanXY'] = width
        for name, pairs in overlaps(points, sections):
            if name == 'tail/skirt':
                vent_pairs.update(pairs)
            row[name + '.pairs'] = len(pairs)
            row[name + '.new'] = len(pairs - baseline[name])
        frames.append(row)
        previous = points.copy()
        if frame % 100 == 0:
            print('QA processed', frame, flush=True)

    for name, span in spans.items():
        angles = np.unwrap([f[name + '.angle'] for f in frames])
        delta = np.degrees(angles - chord(rest, span)[0])
        for row, angle, step in zip(frames, delta, np.diff(delta, prepend=delta[0])):
            del row[name + '.angle']
            row[name + '.yawDegrees'] = float(angle)
            row[name + '.angularStep'] = abs(float(step))

    summary['frames'] = len(frames)
    summary['tailVentRest'] = vent_region(rest, sections['skirt'], baseline['tail/skirt'])
    summary['tailVentAll'] = vent_region(rest, sections['skirt'], vent_pairs)
    summary['ranges'] = {}
    for key in frames[0].keys() - {'frame'}:
        values = np.array([f[key] for f in frames])
        low, high = frames[values.argmin()], frames[values.argmax()]
        extent = {'min': low[key], 'minAt': low['frame'], 'max': high[key], 'maxAt': high['frame']}
        if key.endswith('.minZ'):
            extent['belowGround'] = int(np.sum(values < -EPS))
        if key.endswith(('.new', '.pairs')):
            extent['active'] = int(np.count_nonzero(values))
        summary['ranges'][key] = extent
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for name, content in [('summary', summary), ('frames', frames)]:
        (OUTPUT / (name + '.json')).write_text(json.dumps(content, indent=2, sort_keys=True), encoding='utf-8')
    print('QA inspected', len(frames), 'frames')


if __name__ == '__main__':
    main()
