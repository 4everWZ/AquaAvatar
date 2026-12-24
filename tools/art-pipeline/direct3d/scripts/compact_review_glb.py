"""Offline compaction of embedded, extension-free Aqua GLB review assets."""
import argparse
import json
import struct
from pathlib import Path


def fields(obj, allowed):
    if not isinstance(obj, dict) or set(obj) - set(allowed.split()):
        raise ValueError("Unsupported GLB fields")


def index(value, length):
    if type(value) is not int or not 0 <= value < length:
        raise ValueError("Invalid GLB reference")
    return value


def uint(value):
    if type(value) is not int or value < 0:
        raise ValueError("Invalid GLB range")
    return value


def read_glb(raw):
    if len(raw) < 28 or struct.unpack_from("<4sII", raw) != (b"glTF", 2, len(raw)):
        raise ValueError("Invalid GLB header")
    n, kind = struct.unpack_from("<I4s", raw, 12)
    if kind != b"JSON" or n % 4 or 28+n > len(raw):
        raise ValueError("Invalid JSON chunk")
    size, kind = struct.unpack_from("<I4s", raw, 20+n)
    if kind != b"BIN\0" or size % 4 or 28+n+size != len(raw):
        raise ValueError("Expected single embedded BIN")
    return json.loads(raw[20:20+n]), memoryview(raw)[28+n:]


def extras(obj, kind):
    x = obj.get("extras", {})
    allowed = {"asset":"aquaSeatedRear", "node":"aquaSeatFit",
               "material":"aquaOutline", "mesh":"targetNames"}
    fields(x, allowed.get(kind, ""))
    if "aquaSeatedRear" in x:
        r = x["aquaSeatedRear"]
        fields(r, "version hip reference joints surfaces")
        for v in r["joints"]:
            fields(v, "name hipLocal")
            if not isinstance(v["name"], str) or len(v["hipLocal"]) != 16 or not all(type(n) in (int,float) for n in v["hipLocal"]):
                raise ValueError("Invalid seated reference")
        for v in r["surfaces"]:
            fields(v, "node material")
            if not all(isinstance(n, str) for n in v.values()):
                raise ValueError("Invalid seated surface")
        if type(r["version"]) is not int or not all(isinstance(r[k], str) for k in ("hip","reference")):
            raise ValueError("Invalid seated metadata")
    if "aquaSeatFit" in x:
        fields(x["aquaSeatFit"], "radiusPerThigh dropPerThigh")
        if not all(type(n) in (int,float) for n in x["aquaSeatFit"].values()):
            raise ValueError("Invalid seat metadata")
    if "targetNames" in x and not all(isinstance(n,str) for n in x["targetNames"]):
        raise ValueError("Invalid target names")
    if "aquaOutline" in x and type(x["aquaOutline"]) is not bool:
        raise ValueError("Invalid outline metadata")


def references(j, bin_size):
    """Enumerate only core accessor and image references; reject foreign schemas."""
    fields(j, "asset scene scenes nodes meshes skins animations accessors bufferViews buffers materials textures images samplers cameras")
    fields(j["asset"], "version minVersion generator copyright extras")
    extras(j["asset"], "asset")
    if j["asset"]["version"] != "2.0" or len(j["buffers"]) != 1:
        raise ValueError("Expected glTF2 with one buffer")
    fields(j["buffers"][0], "byteLength name")
    length = uint(j["buffers"][0]["byteLength"])
    if not 0 <= bin_size-length <= 3:
        raise ValueError("Invalid buffer length")
    for name, allowed in {
        "nodes":"camera children skin matrix mesh rotation scale translation weights name extras",
        "scenes":"nodes name", "meshes":"primitives weights name extras",
        "skins":"inverseBindMatrices skeleton joints name",
        "materials":"name pbrMetallicRoughness normalTexture occlusionTexture emissiveTexture emissiveFactor alphaMode alphaCutoff doubleSided extras",
        "textures":"sampler source name", "images":"bufferView mimeType name",
        "samplers":"magFilter minFilter wrapS wrapT name", "cameras":"name type orthographic perspective",
        "animations":"channels samplers name"}.items():
        for obj in j.get(name, []):
            fields(obj, allowed)
            extras(obj, {"nodes":"node","meshes":"mesh","materials":"material"}.get(name,""))
    # Core nested objects contain no binary references beyond the slots below.
    for m in j.get("materials", []):
        p = m.get("pbrMetallicRoughness", {})
        fields(p, "baseColorFactor baseColorTexture metallicFactor roughnessFactor metallicRoughnessTexture")
        for key, container, allowed in (
            ("baseColorTexture",p,"index texCoord"), ("metallicRoughnessTexture",p,"index texCoord"),
            ("normalTexture",m,"index texCoord scale"), ("occlusionTexture",m,"index texCoord strength"),
            ("emissiveTexture",m,"index texCoord")):
            if key in container:
                fields(container[key], allowed)
    for c in j.get("cameras", []):
        if "orthographic" in c: fields(c["orthographic"], "xmag ymag zfar znear")
        if "perspective" in c: fields(c["perspective"], "aspectRatio yfov zfar znear")
    views = j["bufferViews"]
    for v in views:
        fields(v, "buffer byteLength byteOffset byteStride target name")
        off = uint(v.get("byteOffset",0))
        if v["buffer"] != 0 or not uint(v["byteLength"]) or off+v["byteLength"] > length:
            raise ValueError("Invalid bufferView range")
    accessors = j["accessors"]
    all_view_refs = []
    for a in accessors:
        fields(a, "bufferView byteOffset componentType normalized count type max min sparse name")
        refs = [(a,"bufferView")] if "bufferView" in a else []
        if "sparse" in a:
            s = a["sparse"]
            fields(s,"count indices values")
            fields(s["indices"],"bufferView byteOffset componentType")
            fields(s["values"],"bufferView byteOffset")
            refs += [(s[k],"bufferView") for k in ("indices","values")]
        for o,k in refs:
            index(o[k],len(views))
        all_view_refs.append(refs)
    ar = []
    for m in j.get("meshes", []):
        for p in m["primitives"]:
            fields(p,"attributes indices material mode targets")
            ar.extend((p["attributes"],k) for k in p["attributes"])
            if "indices" in p: ar.append((p,"indices"))
            for target in p.get("targets",[]):
                ar.extend((target,k) for k in target)
    for s in j.get("skins", []):
        if "inverseBindMatrices" in s: ar.append((s,"inverseBindMatrices"))
    for a in j.get("animations", []):
        for s in a["samplers"]:
            fields(s,"input output interpolation")
            ar.extend((s,k) for k in ("input","output"))
        for c in a["channels"]:
            fields(c,"sampler target")
            fields(c["target"],"node path")
    used = sorted({index(o[k],len(accessors)) for o,k in ar})
    vr = [ref for i in used for ref in all_view_refs[i]]
    for image in j.get("images",[]):
        vr.append((image,"bufferView"))
    # A binary reference outside the supported core slots is not safe to relocate.
    known = {(id(o),k) for refs in all_view_refs for o,k in refs}
    known.update((id(image),"bufferView") for image in j.get("images",[]))
    def verify_shape(value):
        if isinstance(value,dict):
            for k,v in value.items():
                if k.startswith("extensions") or (k == "bufferView" and (id(value),k) not in known):
                    raise ValueError("Unsupported binary reference or extension")
                verify_shape(v)
        elif isinstance(value,list):
            for v in value:
                verify_shape(v)
    verify_shape(j)
    retained = sorted({index(o[k],len(views)) for o,k in vr})
    return ar, used, vr, retained


def compact(raw):
    j, binary = read_glb(raw)
    ar, used, vr, retained = references(j,len(binary))
    views = j["bufferViews"]
    report = {"accessorsRemoved":len(j["accessors"])-len(used),
              "viewsRemoved":len(views)-len(retained), "inputBytes":len(raw)}
    if not report["viewsRemoved"] and not report["accessorsRemoved"]:
        return None, {**report,"outputBytes":len(raw),"unchanged":True}
    # Merge intersecting retained ranges, retaining aliasing and byte alignment.
    groups = []
    for i in sorted(retained,key=lambda i:views[i].get("byteOffset",0)):
        start = views[i].get("byteOffset",0)
        end = start + views[i]["byteLength"]
        if groups and start <= groups[-1][1]:
            groups[-1][1] = max(groups[-1][1],end)
            groups[-1][2].append(i)
        else:
            groups.append([start,end,[i]])
    packed = bytearray()
    for start,end,ids in groups:
        packed.extend(b"\0"*((start-len(packed))%4))
        offset = len(packed)-start
        packed.extend(binary[start:end])
        for i in ids:
            old = views[i].get("byteOffset",0)
            changed = old+offset
            if packed[changed:changed+views[i]["byteLength"]] != binary[old:old+views[i]["byteLength"]]:
                raise ValueError("Compaction corrupted retained bytes")
            views[i]["byteOffset"] = changed
    amap = {old:i for i,old in enumerate(used)}
    vmap = {old:i for i,old in enumerate(retained)}
    for obj,key in ar: obj[key] = amap[obj[key]]
    for obj,key in vr: obj[key] = vmap[obj[key]]
    j["accessors"] = [j["accessors"][i] for i in used]
    j["bufferViews"] = [views[i] for i in retained]
    j["buffers"][0]["byteLength"] = len(packed)
    packed.extend(b"\0"*((-len(packed))%4))
    encoded = json.dumps(j,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode("utf8")
    encoded += b" "*((-len(encoded))%4)
    result = (struct.pack("<4sII",b"glTF",2,28+len(encoded)+len(packed))+
              struct.pack("<I4s",len(encoded),b"JSON")+encoded+
              struct.pack("<I4s",len(packed),b"BIN\0")+packed)
    return result,{**report,"outputBytes":len(result),"unchanged":False}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("source",type=Path)
    p.add_argument("output",type=Path)
    a = p.parse_args()
    root = next((p for p in Path(__file__).resolve().parents if (p/".git").exists()), None)
    src = a.source.resolve(strict=True)
    out = a.output.resolve()
    if (out == src or a.output.is_symlink() or out.exists() or out.suffix.lower() != ".glb"
            or (root is not None and out.is_relative_to(root) and not out.is_relative_to(root/".local"/"reviews"))):
        raise ValueError("Choose an unused private review GLB")
    data,report = compact(src.read_bytes())
    if data is not None:
        with out.open("xb") as f:
            f.write(data)
    print(json.dumps(report))


if __name__ == "__main__":
    main()
