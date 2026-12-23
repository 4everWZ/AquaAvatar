import fs from 'node:fs';
import assert from 'node:assert/strict';
import { glbParts, encodeGlb, stripGeometry } from './geometry-model.mjs';
const [source] = process.argv.slice(2);
if (!source)
    throw Error('usage: node test-binding-geometry.mjs LOCAL_CHIBI_GLB');
const bytes = fs.readFileSync(source);
const good = stripGeometry(bytes);
assert(good.manifest.geometryGlbBytes < bytes.length);
const [clean] = glbParts(good.bytes);
assert(!clean.images && !clean.textures && !clean.samplers);
function bad(label, change, re) {
    const [j, bin] = glbParts(bytes);
    change(j);
    assert.throws(() => stripGeometry(encodeGlb(j, bin)), re, label);
    console.log(label + ' rejected');
}
bad('external-buffer', j => {
    j.buffers[0].uri = 'external.bin';
}, /buffer field: uri/);
bad('external-image', j => {
    j.images[0].uri = 'private.png';
}, /image field: uri/);
bad('shared-image-view', j => {
    j.images[0].bufferView = j.accessors[j.meshes[0].primitives[0].attributes.POSITION].bufferView;
}, /shared with omitted/);
bad('alias-overlap', j => {
    const src = j.bufferViews[j.accessors[j.meshes[0].primitives[0].attributes.POSITION].bufferView], i = j.images[0].bufferView;
    j.bufferViews[i].byteOffset = src.byteOffset;
    j.bufferViews[i].byteLength = src.byteLength;
}, /Overlapping selected/);
bad('path metadata', j => {
    j.nodes[0].name = 'D:\\person\\private';
}, /Name contains/);
bad('unrecognized cross-reference', j => {
    j.nodes[0].skin = j.skins.length;
}, /Invalid skin reference/);
bad('unexpected extension', j => {
    j.extensionsUsed = ['KHR_mesh_quantization'];
}, /root field: extensionsUsed/);
console.log('geometry-only valid input + 7 negative controls passed');
import { compareBinding } from './compare-binding.mjs';
const checkpoint = {
    world: [[1, 0]], palette: [0, 1], soleModelMinimumY: { L: 0.001, R: 0.001 },
    soleModelX: { L: 0, R: 0 }, tail: [0.1], anchors: { hands: [[0, 0], [0, 1]] },
    activity: { read: 0 }, contact: { left: true },
};
const base = {
    shoeSamples: { L: 1, R: 1 }, geometryTypedArrayBytes: 12,
    checkpoints: { idle: structuredClone(checkpoint), read: structuredClone(checkpoint) },
};
const live = {
    form: 'chibi', coldCache: { soleSamples: base.shoeSamples }, geometryTypedArrayBytes: 12,
    checkpoints: structuredClone(base.checkpoints),
};
assert(compareBinding(base, live, 'chibi').worldAndPaletteExact);
for (const [category, mutate] of [
    ['world', x => {
            x.world[0][0] += 1e-12;
        }],
    ['palette', x => {
            x.palette[1] += 1e-12;
        }],
]) {
    const badReport = structuredClone(live);
    mutate(badReport.checkpoints.read);
    assert.throws(() => compareBinding(base, badReport, 'chibi'), new RegExp('read\\.' + category));
}
const missing = structuredClone(live);
delete missing.checkpoints.read;
assert.throws(() => compareBinding(base, missing, 'chibi'), /missing checkpoint/);
const approximateReport = structuredClone(live);
approximateReport.checkpoints.read.tail[0] += 1e-12;
assert(compareBinding(base, approximateReport, 'chibi').worldAndPaletteExact);
console.log('exact matrix/palette rejection, missing phase rejection, derived-witness tolerance passed');
