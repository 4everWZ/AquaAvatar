"""Bind pre-registered artwork through a local PSD2Live authoring session."""
import argparse
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]


def topology(client, layout):
    client.call("workspace_overview")
    client.edit("project_import_layout", path=str(layout), discard_unsaved=True)
    client.edit("rig_generate", preset_group="none")
    items = client.call("workspace_inspect", {"scope": "objects", "limit": 64})[0]["items"]
    data = {}
    for mesh in items:
        target = mesh["target"]
        query = dict(target=target, limit=4096)
        vertices = client.call("mesh_get_topology", dict(query, section="vertices"))[0]
        if vertices["vertex_count"] > 800:
            layer = mesh["layerId"]
            client.edit("layer_mesh_update", layer_id=layer,
                        changes=dict(outerMargin=2, maxEdgeDistance=42, interiorDensity=36))
            client.edit("layer_mesh_rebuild", layer_id=layer)
            vertices = client.call("mesh_get_topology", dict(query, section="vertices"))[0]
        triangles = client.call("mesh_get_topology", dict(query, section="triangles"))[0]
        if vertices["vertex_count"] != len(vertices["items"]) or len(triangles["items"]) >= 4096:
            raise ValueError(f"incomplete mesh {mesh['layerId']} {vertices['vertex_count']} {len(triangles['items'])}")
        data[mesh["layerId"]] = dict(target=target, points=vertices["items"],
                                      bounds=vertices["bounds"], triangles=triangles["items"])
    return data


def compile_keys(source, meshes):
    program = """
      import {readFileSync} from 'node:fs';
      const {compile}=await import(process.argv[1]);
      console.log(JSON.stringify(compile(JSON.parse(readFileSync(0,'utf8')))));
    """
    proc = subprocess.run(["node", "--input-type=module", "-e", program, source.as_uri()],
                          input=json.dumps(meshes), text=True, check=True, stdout=subprocess.PIPE)
    return json.loads(proc.stdout)


def batches(items, size):
    for start in range(0, len(items), size):
        yield items[start:start+size]


def author(client, meshes, recipe):
    for axis, (low, high, default) in recipe["axes"].items():
        client.edit("parameter_create", parameter_id=axis, name=axis.removeprefix("Param"),
                    min=low, max=high, default=default)
    for layer, frames in recipe["poses"].items():
        mesh = meshes[layer]
        target = mesh["target"]
        seeds, moves = [], [[]]
        for frame in frames:
            reference = dict(target=target, key=frame["key"])
            seeds.append(dict(op="seed", **reference))
            if any(item["opacity"] != 1 for item in frames):
                seeds.append(dict(op="set", channels={"opacity": frame["opacity"]}, **reference))
            # PSD2Live normalizes each change using the *current keyform*
            # extent, even within a batch. Advance that extent after each
            # group of 16, or an outer vertex changes all subsequent deltas.
            xs = {i: x for i, x, y in mesh["points"]}
            ys = {i: y for i, x, y in mesh["points"]}
            edits = [v for v in frame["positions"] if abs(v[1])+abs(v[2]) >= .001]
            if len(moves[-1])+(len(edits)+15)//16 > 128:
                moves.append([])
            for group in batches(edits, 16):
                w = max(xs.values())-min(xs.values())
                h = max(ys.values())-min(ys.values())
                ops = []
                for index, dx, dy in group:
                    ops.append(dict(type="translate", selection={"indices": [index]},
                                    delta=[dx/w, dy/h]))
                    xs[index] += dx
                    ys[index] += dy
                moves[-1].append(dict(operations=ops, **reference))
        print(layer, len(frames), len(moves), flush=True)
        for group in batches(seeds, 128):
            client.edit("keyform_apply", changes=group)
        for group in moves:
            if group:
                client.edit("rig_deform", changes=group)

    center = recipe["rotationOrigin"]
    head = [meshes[key]["target"].split(":")[1] for key in recipe["head"]]
    client.edit("canvas_rotation", id="Tilt", name="Head tilt", meshes=head,
                origin=center, angle=0, handle_length=80)
    tilt = "rotation:Tilt"
    client.edit("keyform_apply", changes=[
        dict(op="seed", target=tilt, key={"ParamAngleZ": z}) for z in (-25, 0, 25)])
    client.edit("keyform_apply", changes=[
        dict(op="set", target=tilt, key={"ParamAngleZ": z},
             geometry=dict(originX=center[0], originY=center[1], angle=-z, scale=1))
        for z in (-25, 25)])


def export(client, destination):
    destination.mkdir(exist_ok=False)
    archive = destination/"AquaFlow.psd2live"
    client.edit("project_save_as", path=str(archive))
    client.edit("project_open", path=str(archive), discard_unsaved=True)
    output = destination/"model"
    output.mkdir()
    client.edit("project_export_model", output_directory=str(output))
    client.edit("project_import_cmo3", path=str(next(output.glob("*.cmo3"))),
                mode="new", discard_unsaved=True)
    for x, tilt in ((-30, 0), (0, 0), (30, 0), (-6, 17)):
        _, images = client.call("view_render_model", dict(
            viewport=dict(mode="canvas_rect", left=0, top=0, width=640, height=720),
            target_long_edge=720, parameters=dict(ParamAngleX=x, ParamAngleZ=tilt,
                                                   ParamBodyAngleX=x*.7, ParamEyeSmile=int(tilt>0))))
        (destination/f"editor-{x}.png").write_bytes(images[0])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("tool", type=Path, help="PSD2Live headless distribution with mcp_proxy.py")
    parser.add_argument("layout", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    tool, layout, destination = (path.resolve() for path in (args.tool, args.layout, args.destination))
    if destination.exists():
        parser.error("Use a fresh version directory")
    sys.path.insert(0, str(tool))
    from mcp_proxy import Client

    tmp = ROOT / "tmp"
    tmp.mkdir(exist_ok=True)
    token = secrets.token_urlsafe(48)
    os.environ["NO_PROXY"] = "127.0.0.1,localhost"
    with tempfile.TemporaryDirectory(dir=tmp) as work:
        cmd = [
            str(tool / "runtime/bin/java.exe"), "-Xmx4g", "-Djava.awt.headless=true",
            f"-Duser.home={work}", "--enable-native-access=ALL-UNNAMED", "-jar",
            str(tool / "app/psd2live-headless.jar"), "mcp", "--port", "0",
            "--store", str(Path(work) / "workspace"), "--profile", "full",
            "--no-register-instance", "--locale", "en", "--parent-pid", str(os.getpid()),
        ]
        env = {key: value for key, value in os.environ.items()
               if not key.startswith(("PSD2LIVE_", "JAVA_TOOL", "_JAVA"))}
        env["PSD2LIVE_MCP_TOKEN"] = token
        with subprocess.Popen(cmd, cwd=work, env=env, stdout=subprocess.PIPE) as proc:
            try:
                for line in proc.stdout:
                    if not line.startswith(b"endpoint "):
                        continue
                    with Client(endpoint=line.decode().split()[1], token=token, timeout=180) as client:
                        meshes = topology(client, layout)
                        recipe = compile_keys(Path(__file__).with_name("mature-binding.mjs").resolve(), meshes)
                        author(client, meshes, recipe)
                        export(client, destination)
                        (destination / "topology.json").write_text(json.dumps(meshes), encoding="utf-8")
                    return
                raise RuntimeError("PSD2Live did not start")
            finally:
                proc.terminate()


if __name__ == "__main__":
    main()
