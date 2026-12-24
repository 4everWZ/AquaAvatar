"""Export Aqua's authored Chibi skirt lattices and, optionally, their open trim bindings.

Run inside Blender with --source character.blend --output source-grid.npz [--with-trim].
v0/v1/v2 are unchanged world-space XYZ in glTF metres. Trim data uses the same
space. Each authored column is one eight-vertex section; the two ends stay open
at the rear tail passage. No nearest-point matching across skirt folds is used.
"""
import argparse
from pathlib import Path
import sys

import numpy as np

COLUMNS = 355
SURFACES = (("Pleated navy overskirt • rear caudal opening", 27),
            ("Ruffled gathered petticoat tier 1", 11),
            ("Ruffled gathered petticoat tier 2", 11))
# key, Blender mesh, parent lattice, material rows
TRIMS = (("gold1", "Continuous hem border.001", 0, 23, 24),
         ("gold2", "Continuous hem border.002", 0, 22, 23),
         ("white1", "Rounded ruffle piping 1", 1, 10, 10),
         ("white2", "Rounded ruffle piping 2", 2, 10, 10))


def native_quads(rows, columns, wrap=False):
    r, c = np.indices((rows - 1, columns if wrap else columns - 1))
    r, c = r.ravel(), c.ravel()
    d = (c + 1) % columns
    return np.column_stack((r*columns+c, (r+1)*columns+c, (r+1)*columns+d, r*columns+d))


def unit(v):
    norm = np.linalg.norm(v, axis=-1, keepdims=True)
    if np.any(norm < 1e-10) or not np.all(np.isfinite(norm)):
        raise ValueError("Collapsed or non-finite authored material frame")
    return v / norm


def material_frame(grid, lower, upper, alpha):
    a, b = grid[lower], grid[upper]
    origin = a + alpha[:, None] * (b-a)
    tangent = unit(np.gradient(origin, axis=0))  # one-sided at the two open ends
    up = b-a if upper != lower else a-grid[lower-1]
    normal = unit(np.cross(tangent, up))
    across = np.cross(normal, tangent)
    return origin, np.stack((tangent, across, normal), axis=-1)


def bind_trim(grid, lower, upper, rings):
    center = rings.mean(axis=1)
    a, b = grid[lower], grid[upper]
    if lower == upper:
        alpha = np.zeros(len(center))
    else:
        d = b-a
        sq = np.sum(d*d, axis=1)
        if np.any(sq < 1e-12):
            raise ValueError("Collapsed strip between attachment rows")
        alpha = np.clip(np.sum((center-a)*d, axis=1)/sq, 0, 1)
    origin, frame = material_frame(grid, lower, upper, alpha)
    return {"rows":np.array((lower,upper)), "alpha":alpha,
            "offset":np.einsum("nji,nj->ni", frame, center-origin),
            "section":np.einsum("nji,nkj->nki", frame, rings-center[:,None])}


def lattice(obj, rows, columns, wrap=False):
    mesh = obj.data
    expected = native_quads(rows, columns, wrap)
    if (obj.type != "MESH" or len(mesh.vertices) != rows * columns
            or len(mesh.polygons) != len(expected)
            or any(len(f.vertices) != 4 for f in mesh.polygons)
            or not np.array_equal(np.array([tuple(f.vertices) for f in mesh.polygons]), expected)):
        raise ValueError(f"Unexpected ordered quad topology: {obj.name}")
    vertices = np.array([tuple(obj.matrix_world @ v.co) for v in mesh.vertices])
    return vertices[:,[0,2,1]] * [1,1,-1]


def extract(source, with_trim):
    import bpy
    bpy.ops.wm.open_mainfile(filepath=str(source.resolve(strict=True)))
    result = {f"v{i}":lattice(bpy.data.objects[name], rows, COLUMNS)
              for i,(name,rows) in enumerate(SURFACES)}
    if with_trim:
        for key, name, parent, lo, hi in TRIMS:
            points = lattice(bpy.data.objects[name], COLUMNS, 8, True).reshape(COLUMNS,8,3)
            grid = result[f"v{parent}"].reshape(-1,COLUMNS,3)
            values = dict(parent=np.array(parent), **bind_trim(grid,lo,hi,points))
            result.update({f"trim_{key}_{k}":v for k,v in values.items()})
    return result


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--source",type=Path,required=True)
    ap.add_argument("--output",type=Path,required=True)
    ap.add_argument("--with-trim",action="store_true",help="Include the four authored eight-point seam profiles (metres)")
    args = ap.parse_args(argv)
    out = args.output
    if out.exists() or out.suffix.lower() != ".npz":
        ap.error("Choose a new .npz output; existing files are preserved")
    result = extract(args.source,args.with_trim)
    out.parent.mkdir(parents=True,exist_ok=True)
    with out.open("xb") as fp:
        try:
            np.savez_compressed(fp,**result)
        except BaseException:
            fp.close()
            out.unlink(missing_ok=True)
            raise


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--")+1:])
