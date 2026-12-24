"""Prepare the private profile-bound Q native surface worker; no pose or replay input.

Usage: python prepare.py <repo-root> <approved-Q.glb> <private-output> [--profile original-q|preview-989c260|combined-q-27d450ce]
The Windows compiler and Node must already be installed. This tool does not
download assets, add services, or modify the repository.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

HERE = Path(__file__).resolve().parent


def digest(path: Path) -> str:
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--profile", choices=("original-q", "preview-989c260", "combined-q-27d450ce"), default="original-q")
    args = parser.parse_args()
    if os.name != "nt":
        parser.error("This private AQF3 test worker targets Windows.")
    repo, source, output = args.repo.resolve(strict=True), args.source.resolve(strict=True), args.output.resolve()
    node, cxx = shutil.which("node"), shutil.which("g++")
    if not node or not cxx:
        parser.error("Existing Node and g++ executables are required.")
    if not (repo / "packages/aqua-avatar-runtime/src/preview_gl.mjs").is_file():
        parser.error("Not the AquaAvatar repository root.")
    if not source.is_file() or source.suffix.lower() != ".glb":
        parser.error("The selected approved local Q GLB is required.")
    output.mkdir(parents=True, exist_ok=True)
    subprocess.run([node, str(HERE / "export.mjs"), str(repo), str(source), str(output), "--profile", args.profile], check=True)
    binding = json.loads((output / "surface-binding.json").read_text(encoding="utf-8"))
    if binding.get("assetProfile") != args.profile or not binding["verified"] or digest(source) != binding["source"]["sha256"] or digest(output / "morph-mesh.bin") != binding["cert"]["sha256"]:
        raise RuntimeError("Selected Q source or certificate identity failed.")
    exe = output / "certificate-morph-pipe.exe"
    selector = {"original-q": 0, "preview-989c260": 1, "combined-q-27d450ce": 2}[args.profile]
    flags = ["-std=c++20", "-O3", "-march=native", "-ffp-contract=off", "-DNDEBUG", f"-DAQUA_FOREARM_PROFILE={selector}"]
    subprocess.run([cxx, *flags,
                    str(HERE / "certificate.cpp"), "-o", str(exe), "-lpsapi", "-lbcrypt"], check=True)
    # Only a ready/EOF handshake; does not grant authority or evaluate any pose.
    result = subprocess.run([str(exe), str(output), "--stdin", "1"], input=b"",
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=15, check=True,
                            creationflags=subprocess.CREATE_NO_WINDOW)
    reply = json.loads(result.stdout)
    manifest = binding["manifest"]
    if any(reply.get(k)!=v for k,v in {"sweptMagic":"AQFS","sweptProtocol":1,"sweptPacketBytes":117548}.items()):
        raise RuntimeError("Rebuilt worker lacks the bounded two-endpoint sweep.")
    if not reply.get("ready") or reply.get("protocol") != manifest["protocol"] or reply.get("assetEpoch") != 1 or reply.get("assetProfile") != args.profile or reply.get("certificateSha256") != binding["cert"]["sha256"] or reply.get("certificateBytes") != binding["cert"]["byteLength"] or any(
        reply.get(k) != manifest[k] for k in ("matrixCount", "morphPrimitiveCount", "weightCount", "payloadBytes")
    ):
        raise RuntimeError("Native worker is not the selected Q profile protocol.")
    binding["workerBuild"] = {"assetProfile": args.profile, "selector": selector, "compilerVersion": subprocess.check_output([cxx, "--version"], text=True).splitlines()[0], "flags": flags, "executableSha256": digest(exe), "protocol": reply["protocol"]}
    (output / "surface-binding.json").write_text(json.dumps(binding, indent=2), encoding="utf-8")
    print("Source/certificate/worker ready binding verified:", output)


if __name__ == "__main__":
    main()
