"""Build a private eye-binding review copy of the historical Mature r18_flow GLB.

Run with Blender's --background --factory-startup --disable-autoexec --python-exit-code 1
--python tools/art-pipeline/blender/mature_iris_binding.py. Never saves a .blend or installs a GLB.
The selected islands were verified against the source UVs and packed head atlas, not guessed by colour.
"""
from __future__ import annotations

import json
import os
import struct
import tempfile
from pathlib import Path

# Stable vertex seeds in this specific Blender mesh: iris, primary glint, secondary glint.
ISLANDS = {
    "eye.R": ((8706, 85), (8944, 29), (8973, 29)),
    "eye.L": ((8791, 85), (9002, 29), (9031, 28)),
}
NECK_MATERIALS = {"Material_upper_body": 66, "Material_skin_unified": 14}
REVIEW = Path(".local/reviews/mature-eye-rig")
ASSET = Path(".local/models/mature_milestones/r18_flow/aqua_mature_r18_flow")


def check(condition, message):
    if not condition:
        raise ValueError(message)


def atomic_private_write(root, name, data):
    check(name in {"mature-iris-private.glb", "binding.json"}, "unknown review artifact")
    directory = root / REVIEW
    check(directory.resolve() == root / REVIEW, "review directory must not redirect elsewhere")
    directory.mkdir(parents=True, exist_ok=True)
    dest = directory / name
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(dir=directory, delete=False) as f:
            tmp = Path(f.name)
            f.write(data)
        os.replace(tmp, dest)  # replace a directory entry, never write through an old link
    finally:
        if tmp is not None:
            tmp.unlink(missing_ok=True)


def classify_source(ids, sides_by_vertex):
    check(ids, "exported vertex absent from the source material")
    sides = {sides_by_vertex.get(i) for i in ids}
    check(len(sides) == 1, "ambiguous geometric seam instead of a separate iris")
    return sides.pop(), ids & sides_by_vertex.keys()


def face_lookup(obj):
    from mathutils.kdtree import KDTree

    me = obj.data
    check(me.name == "head_00001.002" and (len(me.vertices), len(me.edges)) == (12248, 27984),
          "unknown source topology; re-identify eyes against the atlas")
    face_mat = list(me.materials.keys()).index("Material_head.001")
    face_verts = {i for p in me.polygons if p.material_index == face_mat for i in p.vertices}
    mesh_edges = [[] for _ in me.vertices]
    for edge in me.edges:
        a, b = edge.vertices
        mesh_edges[a].append(b)
        mesh_edges[b].append(a)
    src = {}
    for side, islands in ISLANDS.items():
        for seed, expected_size in islands:
            visited, pending = {seed}, [seed]
            while pending:
                for v in mesh_edges[pending.pop()]:
                    if v not in visited:
                        visited.add(v)
                        pending.append(v)
            check(len(visited) == expected_size and visited <= face_verts and not src.keys() & visited,
                  f"changed or shared iris island {seed}; stop before rebinding")
            for i in visited:
                p = obj.matrix_world @ me.vertices[i].co
                check((p.x > 0) == (side == "eye.L") and p.z > 1.4, "unexpected eye geometry")
                src[i] = side
    tree = KDTree(len(face_verts))
    for i in face_verts:
        p = obj.matrix_world @ me.vertices[i].co
        tree.insert((p.x, p.z, -p.y), i)  # Blender world to glTF Y-up
    tree.balance()

    def lookup(point):
        matches = tree.find_range(tuple(float(v) for v in point), 2e-6)
        return classify_source({i for _, i, _ in matches}, src)
    return lookup, set(src)


def access(model, buf, start, ai):
    import numpy as np

    a = model["accessors"][ai]
    check("sparse" not in a and "bufferView" in a, "expected a dense accessor")
    view = model["bufferViews"][a["bufferView"]]
    dim = {"VEC3": 3, "VEC4": 4}[a["type"]]
    dt = np.dtype({5121: "u1", 5123: "<u2", 5126: "<f4"}[a["componentType"]])
    return np.ndarray((a["count"], dim), dtype=dt, buffer=buf,
                      offset=start + view.get("byteOffset", 0) + a.get("byteOffset", 0),
                      strides=(view.get("byteStride", dim * dt.itemsize), dt.itemsize))


def make_candidate(source, lookup, expected):
    import numpy as np

    buf = bytearray(source)
    magic, version, total, js_size, tag = struct.unpack_from("<5I", buf)
    check((magic, version, total, tag) == (0x46546C67, 2, len(buf), 0x4E4F534A), "invalid GLB")
    doc = json.loads(buf[20:20+js_size])
    start = 28 + js_size
    check(struct.unpack_from("<I", buf, start - 4)[0] == 0x004E4942, "expected GLB binary chunk")
    nodes = doc["nodes"]
    skin = doc["skins"][0]["joints"]
    slots = {nodes[n]["name"]: i for i, n in enumerate(skin)}
    parents = {ch: i for i, node in enumerate(nodes) for ch in node.get("children", [])}
    check(all(parents[skin[slots[k]]] == skin[slots["head"]] for k in ISLANDS),
          "eyes are not direct children of head")
    seen, iris, neck = set(), dict.fromkeys(ISLANDS, 0), {}
    for mesh in doc["meshes"]:
        for prim in mesh["primitives"]:
            a = prim["attributes"]
            if "JOINTS_0" not in a:
                continue
            j, w, pos = (access(doc, buf, start, a[key]) for key in ("JOINTS_0", "WEIGHTS_0", "POSITION"))
            mat = doc["materials"][prim["material"]]["name"]
            if mesh["name"] == "head_00001.002" and mat == "Material_head.001":
                check(len(pos) == 9082 and np.all(w[:, 0] == 1) and not np.any(w[:, 1:])
                      and np.all(j[:, 0] == slots["head"]), "face is not the original all-head binding")
                for vi, p in enumerate(pos):
                    side, ids = lookup(p)
                    if side:
                        seen.update(ids)
                        iris[side] += 1
                        j[vi, 0] = slots[side]
                continue
            stray = ((j == slots["eye.L"]) | (j == slots["eye.R"])) & (w > 0)
            if not np.any(stray):
                continue
            mask = stray.any(axis=1)
            check(mesh["name"] == "body_00001.001" and mat in NECK_MATERIALS and mat not in neck
                  and int(mask.sum()) == NECK_MATERIALS[mat] and pos[mask, 1].max() < 1.38,
                  "unexpected non-iris eye weights; inspect instead of guessing")
            neck[mat] = {"vertices": int(mask.sum()), "slots": int(stray.sum())}
            j[stray] = slots["head"]  # preserve each existing slot weight exactly
    check(seen == expected and iris == {"eye.L": 142, "eye.R": 143} and neck.keys() == NECK_MATERIALS.keys(),
          "source and exported islands/strays did not match the measured rig")
    changes = sum(iris.values()) + sum(row["slots"] for row in neck.values())
    check(sum(a != b for a, b in zip(source, buf)) == changes, "unexpected non-index change")
    return buf, {"milestone": "r18_flow", "source_islands": ISLANDS, "exported_iris_vertices": iris,
                 "neck_vertices_reassigned_to_eye_parent": neck, "changed_joint_index_bytes": changes}


def main():
    import bpy

    root = Path(__file__).resolve().parents[3]
    path = root / ASSET
    bpy.ops.wm.open_mainfile(filepath=str(path.with_suffix(".blend")), load_ui=False, use_scripts=False)
    lookup, expected = face_lookup(bpy.data.objects["Head"])
    binary, report = make_candidate(path.with_suffix(".glb").read_bytes(), lookup, expected)
    atomic_private_write(root, "mature-iris-private.glb", binary)
    atomic_private_write(root, "binding.json", json.dumps(report, indent=2).encode())
    print(f"Wrote {REVIEW.as_posix()}/mature-iris-private.glb: {report['changed_joint_index_bytes']} joint bytes")


if __name__ == "__main__":
    main()
