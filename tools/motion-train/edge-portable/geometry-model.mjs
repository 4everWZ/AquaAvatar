const need = (ok, msg) => {
    if (!ok)
        throw Error(msg);
};
const integer = x => Number.isSafeInteger(x) && x >= 0;
function only(x, keys, label) {
    need(x && typeof x === 'object' && !Array.isArray(x), label);
    for (const k of Object.keys(x))
        need(keys.includes(k), `Unsupported ${label} field: ${k}`);
}
function index(i, a, label) {
    need(integer(i) && i < a.length, `Invalid ${label} reference`);
    return i;
}
function nameValue(x) {
    if (x === undefined)
        return;
    need(typeof x === 'string' && !/[\\/:\u0000-\u001f]/.test(x) && x.length <= 256, 'Name contains file/path or invalid metadata');
}
function safeMeta(x) {
    if (typeof x === 'string')
        nameValue(x);
    else if (Array.isArray(x))
        x.forEach(safeMeta);
    else if (x && typeof x === 'object') {
        for (const [k, v] of Object.entries(x)) {
            nameValue(k);
            safeMeta(v);
        }
    }
    else
        need(x === null || typeof x === 'boolean' || Number.isFinite(x), 'Non-finite binding metadata');
}
const C = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }, T = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
export function glbParts(bytes) {
    const a = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    need(a.length >= 28 && a.readUInt32LE(0) === 0x46546c67 && a.readUInt32LE(4) === 2 && a.readUInt32LE(8) === a.length, 'Expected exact binary glTF2');
    const n = a.readUInt32LE(12);
    need(n % 4 === 0 && n <= a.length - 28 && a.readUInt32LE(16) === 0x4e4f534a, 'Invalid JSON chunk');
    const x = 20 + n, bn = a.readUInt32LE(x);
    need(bn % 4 === 0 && a.readUInt32LE(x + 4) === 0x004e4942 && x + 8 + bn === a.length, 'Expected one embedded BIN chunk, no trailing data');
    return [JSON.parse(a.toString('utf8', 20, x)), a.subarray(x + 8)];
}
export function encodeGlb(j, b) {
    const p = x => Buffer.concat([x, Buffer.alloc((4 - x.length % 4) % 4, 0)]);
    const json = Buffer.from(JSON.stringify(j)), jb = Buffer.concat([json, Buffer.alloc((4 - json.length % 4) % 4, 32)]), bb = p(b), h = Buffer.alloc(28);
    h.writeUInt32LE(0x46546c67, 0);
    h.writeUInt32LE(2, 4);
    h.writeUInt32LE(28 + jb.length + bb.length, 8);
    h.writeUInt32LE(jb.length, 12);
    h.writeUInt32LE(0x4e4f534a, 16);
    h.writeUInt32LE(bb.length, 20);
    h.writeUInt32LE(0x004e4942, 24);
    return Buffer.concat([h.subarray(0, 20), jb, h.subarray(20), bb]);
}
export function stripGeometry(bytes) {
    const [j, bin] = glbParts(bytes);
    only(j, ['asset', 'scene', 'scenes', 'nodes', 'materials', 'meshes', 'textures', 'images', 'skins', 'accessors', 'bufferViews', 'samplers', 'buffers'], 'glTF root');
    for (const k of ['nodes', 'materials', 'meshes', 'skins', 'accessors', 'bufferViews', 'buffers'])
        need(Array.isArray(j[k]), `Missing ${k}`);
    only(j.asset, ['version', 'generator', 'extras'], 'asset');
    need(j.asset.version === '2.0', 'Unsupported asset version');
    if (j.asset.extras) {
        only(j.asset.extras, ['aquaSeatedRear'], 'asset extras');
        safeMeta(j.asset.extras);
    }
    need(j.buffers.length === 1, 'Exactly one embedded buffer required');
    only(j.buffers[0], ['byteLength'], 'buffer');
    const length = j.buffers[0].byteLength;
    need(integer(length) && length <= bin.length && bin.length - length <= 3, 'Invalid buffer length');
    const views = j.bufferViews, access = j.accessors, images = j.images ?? [], textures = j.textures ?? [], samplers = j.samplers ?? [];
    const bounds = [];
    for (const v of views) {
        only(v, ['buffer', 'byteOffset', 'byteLength', 'target'], 'bufferView');
        const start = v.byteOffset ?? 0;
        need(v.buffer === 0 && integer(start) && integer(v.byteLength) && start + v.byteLength <= length, 'Invalid embedded view range');
        bounds.push([start, start + v.byteLength]);
    }
    // Retain only known tightly packed accessor spans; hidden bytes in shared
    // or interleaved views cannot be proven safe for geometry export here.
    const allAccessViews = [], usedRanges = new Map();
    function span(i, start, count, size, label) {
        index(i, views, label);
        need(integer(start) && integer(count) && count > 0 && Number.isSafeInteger(count * size) && start + count * size <= views[i].byteLength, label);
        if (!usedRanges.has(i))
            usedRanges.set(i, []);
        usedRanges.get(i).push([start, start + count * size]);
        return i;
    }
    for (const a of access) {
        only(a, ['bufferView', 'byteOffset', 'componentType', 'count', 'type', 'min', 'max', 'normalized', 'sparse'], 'accessor');
        need(C[a.componentType] && T[a.type] && integer(a.count) && a.count > 0, 'Unknown accessor component or element count');
        let vv = [];
        if (a.bufferView !== undefined)
            vv.push(span(a.bufferView, a.byteOffset ?? 0, a.count, C[a.componentType] * T[a.type], 'accessor range'));
        else
            need(!a.byteOffset, 'Offset without view');
        if (a.sparse) {
            const sp = a.sparse;
            only(sp, ['count', 'indices', 'values'], 'sparse');
            need(integer(sp.count) && sp.count > 0 && sp.count <= a.count, 'Bad sparse count');
            only(sp.indices, ['bufferView', 'byteOffset', 'componentType'], 'sparse indices');
            only(sp.values, ['bufferView', 'byteOffset'], 'sparse values');
            need([5121, 5123, 5125].includes(sp.indices.componentType), 'Bad sparse index type');
            vv.push(
                span(sp.indices.bufferView, sp.indices.byteOffset ?? 0, sp.count,
                    C[sp.indices.componentType], 'sparse index range'),
                span(sp.values.bufferView, sp.values.byteOffset ?? 0, sp.count,
                    C[a.componentType] * T[a.type], 'sparse value range'),
            );
        }
        allAccessViews.push(vv);
    }
    // Validate omitted payload references before removing them.
    const imageViews = new Set();
    for (const img of images) {
        only(img, ['bufferView', 'mimeType', 'name'], 'image');
        need(['image/png', 'image/jpeg', 'image/webp'].includes(img.mimeType), 'Unknown embedded image mime');
        imageViews.add(index(img.bufferView, views, 'image'));
    }
    for (const tx of textures) {
        only(tx, ['source', 'sampler', 'name'], 'texture');
        index(tx.source, images, 'image');
        if (tx.sampler !== undefined)
            index(tx.sampler, samplers, 'sampler');
    }
    for (const s of samplers)
        only(s, ['magFilter', 'minFilter', 'wrapS', 'wrapT', 'name'], 'sampler');
    for (const n of j.nodes) {
        only(n, ['name', 'children', 'translation', 'rotation', 'scale', 'matrix', 'mesh', 'skin', 'extras'], 'node');
        nameValue(n.name);
        if (n.mesh !== undefined)
            index(n.mesh, j.meshes, 'mesh');
        if (n.skin !== undefined)
            index(n.skin, j.skins, 'skin');
        for (const c of n.children ?? [])
            index(c, j.nodes, 'child');
        if (n.extras) {
            only(n.extras, ['aquaSeatFit'], 'node extras');
            safeMeta(n.extras);
        }
    }
    for (const s of j.scenes ?? []) {
        only(s, ['nodes', 'name'], 'scene');
        nameValue(s.name);
        for (const n of s.nodes ?? [])
            index(n, j.nodes, 'scene node');
    }
    if (j.scene !== undefined)
        index(j.scene, j.scenes ?? [], 'scene');
    // Whitelist only positions, skinning, topology and position morph data.
    const keep = new Set();
    for (const s of j.skins) {
        only(s, ['inverseBindMatrices', 'joints', 'name', 'skeleton'], 'skin');
        nameValue(s.name);
        keep.add(index(s.inverseBindMatrices, access, 'inverse bind'));
        for (const n of s.joints)
            index(n, j.nodes, 'joint');
        if (s.skeleton !== undefined)
            index(s.skeleton, j.nodes, 'skeleton');
    }
    for (const m of j.meshes) {
        only(m, ['name', 'primitives', 'weights', 'extras'], 'mesh');
        nameValue(m.name);
        if (m.extras) {
            only(m.extras, ['targetNames'], 'mesh extras');
            safeMeta(m.extras);
        }
        for (const p of m.primitives) {
            only(p, ['attributes', 'indices', 'material', 'targets', 'mode'], 'primitive');
            need((p.mode ?? 4) === 4, 'Only triangle topology supported');
            index(p.material, j.materials, 'material');
            for (const i of Object.values(p.attributes))
                index(i, access, 'attribute');
            need(integer(p.attributes.POSITION), 'Missing POSITION');
            p.attributes = Object.fromEntries(Object.entries(p.attributes).filter(([k]) => ['POSITION', 'JOINTS_0', 'WEIGHTS_0'].includes(k)));
            for (const i of Object.values(p.attributes))
                keep.add(i);
            if (p.indices !== undefined)
                keep.add(index(p.indices, access, 'indices'));
            if (p.targets) {
                for (const t of p.targets) {
                    for (const i of Object.values(t))
                        index(i, access, 'target');
                    need(integer(t.POSITION), 'Missing position morph');
                }
                p.targets = p.targets.map(t => ({ POSITION: t.POSITION }));
                for (const t of p.targets)
                    keep.add(t.POSITION);
            }
        }
    }
    for (const m of j.materials) {
        only(m, ['name', 'pbrMetallicRoughness', 'normalTexture', 'occlusionTexture', 'emissiveTexture', 'emissiveFactor', 'alphaMode', 'alphaCutoff', 'doubleSided', 'extras'], 'material');
        nameValue(m.name);
        if (m.extras) {
            only(m.extras, ['aquaOutline'], 'material extras');
            safeMeta(m.extras);
        }
        const checkTex = x => {
            if (x) {
                only(x, ['index', 'texCoord', 'scale', 'strength'], 'material texture');
                index(x.index, textures, 'texture');
            }
        };
        for (const k of ['normalTexture', 'occlusionTexture', 'emissiveTexture']) {
            checkTex(m[k]);
            delete m[k];
        }
        if (m.pbrMetallicRoughness) {
            const p = m.pbrMetallicRoughness;
            only(p, ['baseColorFactor', 'metallicFactor', 'roughnessFactor', 'baseColorTexture', 'metallicRoughnessTexture'], 'PBR');
            for (const k of ['baseColorTexture', 'metallicRoughnessTexture']) {
                checkTex(p[k]);
                delete p[k];
            }
        }
    }
    const ai = [...keep].sort((a, b) => a - b), vi = [...new Set(ai.flatMap(i => allAccessViews[i]))].sort((a, b) => a - b), selected = new Set(vi);
    // Reject aliased payloads even if a malicious/different view merely overlaps a selected byte range.
    const forbidden = new Set([...imageViews, ...allAccessViews.flatMap((v, i) => keep.has(i) ? [] : v)]);
    for (const i of vi) {
        need(!forbidden.has(i), 'A selected view is shared with omitted texture/attribute');
        const [a, b] = bounds[i];
        let end = 0;
        for (const [s, t] of usedRanges.get(i).sort((x, y) => x[0] - y[0])) {
            need(s <= end || s - end <= 3 && bin.subarray(a + end, a + s).every(x => x === 0), 'Unreferenced data inside selected view');
            end = Math.max(end, t);
        }
        need(b - a - end <= 3 && bin.subarray(a + end, b).every(x => x === 0), 'Unreferenced selected view tail');
        for (let k = 0; k < bounds.length; k++) {
            if (k === i)
                continue;
            const [c, d] = bounds[k];
            need(!(a < d && c < b), 'Overlapping selected bufferView range');
        }
    }
    // Pack only approved, non-overlapping byte ranges, with zero alignment padding.
    const am = new Map(ai.map((a, i) => [a, i])), vm = new Map(vi.map((a, i) => [a, i]));
    let cursor = 0;
    const chunks = [], newViews = [];
    for (const i of vi) {
        const [a, b] = bounds[i], pad = (4 - cursor % 4) % 4;
        chunks.push(Buffer.alloc(pad));
        cursor += pad;
        newViews.push({ ...views[i], byteOffset: cursor });
        chunks.push(bin.subarray(a, b));
        cursor += b - a;
    }
    const newAccess = ai.map(i => {
        const a = access[i];
        if (a.bufferView !== undefined)
            a.bufferView = vm.get(a.bufferView);
        if (a.sparse) {
            for (const k of ['indices', 'values'])
                a.sparse[k].bufferView = vm.get(a.sparse[k].bufferView);
        }
        return a;
    });
    for (const s of j.skins)
        s.inverseBindMatrices = am.get(s.inverseBindMatrices);
    for (const m of j.meshes)
        for (const p of m.primitives) {
            for (const k of Object.keys(p.attributes))
                p.attributes[k] = am.get(p.attributes[k]);
            if (p.indices !== undefined)
                p.indices = am.get(p.indices);
            for (const t of p.targets ?? [])
                t.POSITION = am.get(t.POSITION);
        }
    delete j.images;
    delete j.textures;
    delete j.samplers;
    delete j.asset.generator;
    j.accessors = newAccess;
    j.bufferViews = newViews;
    j.buffers = [{ byteLength: cursor }];
    safeMeta(j);
    const stripped = encodeGlb(j, Buffer.concat(chunks));
    return {
        bytes: stripped,
        manifest: {
            sourceBytes: bytes.length,
            geometryGlbBytes: stripped.length,
            geometryBinBytes: cursor,
            accessors: ai.length,
            views: vi.length,
            images: 0,
            textures: 0,
            skinnedNodeCount: j.nodes.length,
            joints: j.skins[0].joints.length,
        },
    };
}
