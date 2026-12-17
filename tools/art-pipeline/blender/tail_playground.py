"""Build a self-contained, offline WebGL study of the Mature tail in metres.

From the repository root:
uv run --project tools/art-pipeline --offline --locked python -B tools/art-pipeline/blender/tail_playground.py
"""
import base64
import json
import math
from pathlib import Path
import struct
import subprocess

from mature_fluke_06 import geometry
from tail_contact import GroundDrag, mature_drag, weights

HERE = Path(__file__).resolve().parent
DEST = HERE.parents[2] / ".local/reviews/tail-07/play.html"


def parameters(solve):
    return {k: getattr(solve, k) for k in ("mass", "stiffness", "damping", "static", "kinetic")}


def compare_solver(source):
    """Fail the build for any mismatch in velocity, offset or stick/slip transitions."""
    cases = []
    for model in (mature_drag(), GroundDrag(static=0, kinetic=0),
                  GroundDrag(static=.86, kinetic=.62), GroundDrag()):
        steps = []
        for i in range(200):
            dt = (1/60, 1/75, 1/144, .021, .004)[i % 5]
            velocity = (.08, -.19) if 45 <= i < 55 else (0, 0)
            force = ((1., -.5) if i < 10 else (9., 7.) if i < 30 else
                     (-10., 3.) if i < 45 else (0, 0))
            model.step(velocity, dt, force)
            steps.append([velocity, dt, force, model.offset, model.velocity, model.sticking])
        cases.append([parameters(model), steps])
    check = """
    let largest = 0
    for (const [params, path] of cases) {
      const model = new GroundDrag(params)
      for (const [target, dt, force, offset, speed, stuck] of path) {
        model.step(target, dt, force)
        const expected = offset.concat(speed)
        model.offset.concat(model.velocity).forEach((n, j) => {
          largest = Math.max(largest, Math.abs(n - expected[j]))
        })
        if (!(largest <= 1e-10) || model.sticking !== stuck) {
          throw new Error('GroundDrag trajectory diverged')
        }
      }
    }
    console.log('GroundDrag steps', cases.flatMap(([, steps]) => steps).length, 'max error', largest)
    """
    subprocess.run(["node", "--input-type=module", "-"],
                   input=source + "\nconst cases=" + json.dumps(cases) + "\n" + check,
                   text=True, encoding="utf-8", check=True)


def encode_mesh():
    """Triangulate the source faces. No decimation, rescaling or rebinding."""
    verts, colors, _, faces = geometry()
    normals = [[0., 0., 0.] for _ in verts]
    triangles = bytearray()
    for face in faces:
        a = face[0]
        x, y, z = verts[a]
        for b, c in zip(face[1:], face[2:]):
            triangles.extend(struct.pack("<III", a, b, c))
            ux, uy, uz = (p-q for p, q in zip(verts[b], (x, y, z)))
            vx, vy, vz = (p-q for p, q in zip(verts[c], (x, y, z)))
            nx, ny, nz = uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx
            for index in (a, b, c):
                n = normals[index]
                n[0] += nx
                n[1] += ny
                n[2] += nz
    vertices = bytearray()
    pads = set()
    for pos, color, normal in zip(verts, colors, normals, strict=True):
        x, _, z = pos
        contact = weights(z)[1]
        if not (0 <= contact <= 1 and z >= 0 and (z < .95 or contact == 0)):
            raise ValueError("Tail contact mask or height outside the supported range")
        if z < .001 and contact == 1 and abs(x) > .08:
            pads.add(x > 0)
        # Linear horizontal shear. Its inverse transpose adjusts the rest normal in GLSL.
        slope = (weights(z+.00001)[1] - weights(z-.00001)[1]) / .00002
        length = math.hypot(*normal)
        unit = [v/length for v in normal] if length > 0 else [0., 0., 1.]
        vertices.extend(struct.pack("<11f", *pos, contact, *unit, slope, *color))
    if len(pads) != 2:
        raise ValueError("Both lobes need ground contact in the reference pose")
    print(f"Mesh {len(verts)} vertices, {len(triangles)//12} triangles")
    return [base64.b64encode(buf).decode("ascii") for buf in (vertices, triangles)]


def main():
    solver = (HERE / "tail_drag.js").read_text(encoding="utf-8")
    compare_solver(solver)
    html = (HERE / "tail_playground.html").read_text(encoding="utf-8")
    for marker, data in zip(("/*SOLVER*/", "/*DEFAULTS*/", "__VERTICES__", "__INDICES__"),
                            (solver, json.dumps(parameters(mature_drag())), *encode_mesh()), strict=True):
        if html.count(marker) != 1:
            raise ValueError(f"Missing or duplicated template key {marker}")
        html = html.replace(marker, data)
    DEST.parent.mkdir(parents=True, exist_ok=True)
    DEST.write_text(html, encoding="utf-8")
    print(f"Offline study {DEST.name}, {DEST.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
