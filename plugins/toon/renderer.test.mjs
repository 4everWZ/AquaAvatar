import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGlb } from './glb.mjs';
import { createRenderer, writeBone } from './renderer.mjs';
import { rotate } from './motion.mjs';

// Synthetic indexed triangle using the Blender exporter's attribute formats.
// Positions and normals deliberately share an interleaved buffer view.
function triangle(edit = () => {}) {
  const bufferViews = [
    { buffer: 0, byteLength: 72, byteStride: 24 },
    { buffer: 0, byteOffset: 72, byteLength: 24 },
    { buffer: 0, byteOffset: 96, byteLength: 12 },
    { buffer: 0, byteOffset: 108, byteLength: 48 },
    { buffer: 0, byteOffset: 156, byteLength: 12 },
    { buffer: 0, byteOffset: 168, byteLength: 12 },
  ];
  const field = (bufferView, type, componentType = 5126) => ({ bufferView, type, componentType, count: 3 });
  const accessors = [
    field(0, 'VEC3'), { ...field(0, 'VEC3'), byteOffset: 12 },
    { ...field(1, 'VEC4', 5123), normalized: true }, field(2, 'VEC4', 5121),
    field(3, 'VEC4'), field(4, 'SCALAR'), field(5, 'SCALAR', 5125),
  ];
  const attributes = { POSITION: 0, NORMAL: 1, COLOR_0: 2, JOINTS_0: 3, WEIGHTS_0: 4, _AQUA: 5 };
  const bin = Buffer.alloc(180);
  bin.writeUInt32LE(1, 172);
  bin.writeUInt32LE(2, 176);
  const json = {
    asset: { version: '2.0' }, buffers: [{ byteLength: bin.length }], bufferViews, accessors,
    nodes: [{ mesh: 0, skin: 0 }, { name: 'neck' }, { name: 'head' }],
    skins: [{ joints: [2, 1] }], meshes: [{ primitives: [{ attributes, indices: 6 }] }],
  };
  edit(json, bin);
  const encoded = Buffer.from(JSON.stringify(json));
  const padded = Buffer.alloc(Math.ceil(encoded.length / 4) * 4, 32);
  encoded.copy(padded);
  const words = (...values) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    words(0x46546c67, 2, 28 + padded.length + bin.length, padded.length, 0x4e4f534a),
    padded, words(bin.length, 0x004e4942), bin,
  ]);
}

test('the Blender skin palette follows joint indices, sharing interleaved buffers', () => {
  const input = triangle();
  const { joints, primitives } = parseGlb(input);
  assert.deepEqual(joints, ['head', 'neck']);
  const { attributes, indices } = primitives[0];
  assert.equal(attributes[0].data.buffer, input.buffer);
  assert.equal(attributes[0].data, attributes[1].data);
  assert.equal(attributes[1].offset, 12);
  assert.equal(attributes[1].stride, 24);
  assert.equal(attributes[2].normalized, true);
  assert.equal(attributes[3].normalized, false);
  assert.equal(indices.type, 5125);
  assert.equal(indices.count, 3);
});

test('invalid mesh data fails before allocating GPU resources', () => {
  assert.throws(() => parseGlb(triangle().subarray(1)), /binary glTF/);
  assert.throws(() => parseGlb(triangle().subarray(0, -1)), /file length/);
  assert.throws(() => parseGlb(triangle(j => { j.buffers[0].uri = 'external.bin'; })), /embedded/);
  assert.throws(() => parseGlb(triangle(j => { j.accessors[0].count = 4; })), /positions bounds/);
  assert.throws(() => parseGlb(triangle(j => { j.accessors[2].normalized = false; })), /colours format/);
  assert.throws(() => parseGlb(triangle((_, bin) => { bin[96] = 2; })), /bone index/);
  assert.throws(() => parseGlb(triangle((_, bin) => { bin[176] = 3; })), /vertex index/);
  assert.throws(() => createRenderer({ getContext: () => null }, triangle()), /WebGL 2/);
});

function transform(matrix, point) {
  const [x, y, z] = point;
  return [0, 1, 2].map(i => matrix[i]*x + matrix[i+4]*y + matrix[i+8]*z + matrix[i+12]);
}

function close(actual, expected) {
  actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]) < .000001));
}

test('absolute palette entries rotate around moved pivots in the motion solver’s XYZ order', () => {
  const block = new Float32Array(32);
  const pivot = [-.36, .085, 6.105];
  const delta = [.13, .14, -.17];
  const rotation = [-.26, .62, 1.54];
  const moved = pivot.map((value, i) => value + delta[i]);
  writeBone(block, 0, pivot);
  writeBone(block, 16, pivot, [...delta, ...rotation]);
  const point = [.36, -.5, 6.17];
  close(transform(block, point), point);
  close(transform(block.subarray(16), pivot), moved);
  const rotated = rotate(point.map((value, i) => value - pivot[i]), rotation);
  close(transform(block.subarray(16), point), moved.map((value, i) => value + rotated[i]));
});

test('blink and speech stretch along rest Z and X before rotating the head', () => {
  const block = new Float32Array(16);
  const pivot = [.2, -.4, 6.4];
  const rotation = [.6, -.26, -1.43];
  for (const [sz, sx] of [[.045, .5], [3.3, .81], [0, 1]]) {
    writeBone(block, 0, pivot, [0, 0, 0, ...rotation, sz, sx]);
    const rotated = rotate([sx, 1, sz], rotation);
    close(transform(block, pivot.map(v => v + 1)), pivot.map((v, i) => v + rotated[i]));
  }
});
