// The offline exporter bakes the rest mesh into Blender world space (Z up).
// We only need indexed triangles, embedded vertex colours and skin indices.
// Keep aligned views into the binary chunk until WebGL has copied the buffers.
const formats = new Map([[5121, 1], [5123, 2], [5125, 4], [5126, 4]]);
const sizes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

function check(condition, message) {
  if (!condition) throw new Error('Invalid toon GLB: ' + message);
}

function checkIndices(field, limit, name) {
  const bytes = formats.get(field.type);
  if (limit >= 2 ** (bytes * 8)) return;
  const view = new DataView(field.data.buffer, field.data.byteOffset, field.data.byteLength);
  const stride = field.stride || field.size * bytes;
  for (let i = 0, row = field.offset; i < field.count; i++, row += stride) {
    for (let j = 0; j < field.size; j++) {
      const offset = row + j * bytes;
      const index = bytes === 1 ? view.getUint8(offset)
        : bytes === 2 ? view.getUint16(offset, true) : view.getUint32(offset, true);
      if (index >= limit) throw new Error('Invalid toon GLB: out-of-range ' + name);
    }
  }
}

function chunks(input) {
  const bytes = ArrayBuffer.isView(input)
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = offset => view.getUint32(offset, true);
  check(bytes.length >= 28 && read(0) === 0x46546c67 && read(4) === 2, 'expected binary glTF 2');
  check(read(8) === bytes.length, 'file length');
  let cursor = 12;
  function take(type) {
    check(cursor + 8 <= bytes.length && read(cursor + 4) === type, 'missing chunk');
    const length = read(cursor);
    cursor += 8;
    check(length % 4 === 0 && cursor + length <= bytes.length, 'chunk length');
    cursor += length;
    return bytes.subarray(cursor - length, cursor);
  }
  const json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(take(0x4e4f534a)));
  const bin = take(0x004e4942);
  check(json.asset?.version === '2.0' && json.buffers?.length === 1 && !json.buffers[0].uri &&
    json.buffers[0].byteLength <= bin.byteLength, 'expected an embedded buffer');
  return { json, bin };
}

export function parseGlb(input) {
  const { json, bin } = chunks(input);
  const nodes = json.nodes?.filter(node => node.mesh != null);
  check(nodes?.length === 1, 'expected a single baked mesh');
  const node = nodes[0];
  const skin = json.skins?.[node.skin];
  const mesh = json.meshes?.[node.mesh];
  check(mesh?.primitives?.length && skin?.joints?.length, 'missing skinned geometry');
  const joints = skin.joints.map(index => json.nodes[index]?.name);
  check(joints.every(name => typeof name === 'string' && name.length) &&
    new Set(joints).size === joints.length, 'expected distinct named joints');

  const views = new Map();
  function attribute(index, name, dimensions, types, normalized = false) {
    const source = json.accessors?.[index];
    check(source && !source.sparse, name + ' missing or sparse');
    const { componentType: type, count, byteOffset: offset = 0, bufferView } = source;
    const size = sizes[source.type];
    const bytes = formats.get(type);
    check(dimensions.includes(size) && types.includes(type) &&
      Boolean(source.normalized) === (normalized && type !== 5126), name + ' format');
    const block = json.bufferViews?.[bufferView];
    check(block?.buffer === 0, name + ' buffer');
    const { byteOffset: start = 0, byteLength: length, byteStride: stride = 0 } = block;
    check([start, length, stride, offset, count].every(value => Number.isSafeInteger(value) && value >= 0) &&
      start + length <= json.buffers[0].byteLength && offset % bytes === 0 && count > 0 &&
      (!stride || (stride >= size * bytes && stride <= 252 && stride % 4 === 0)) &&
      offset + (count - 1) * (stride || size * bytes) + size * bytes <= length, name + ' bounds');
    if (!views.has(bufferView)) views.set(bufferView, bin.subarray(start, start + length));
    return { data: views.get(bufferView), size, type, count, offset, stride, normalized: Boolean(source.normalized) };
  }

  const primitives = mesh.primitives.map(primitive => {
    const a = primitive.attributes;
    check(a && (primitive.mode ?? 4) === 4 && a.JOINTS_1 == null, 'expected triangles with four influences');
    const indices = attribute(primitive.indices, 'indices', [1], [5121, 5123, 5125]);
    check(!indices.stride && indices.count % 3 === 0, 'indices layout');
    const attributes = [
      attribute(a.POSITION, 'positions', [3], [5126]),
      attribute(a.NORMAL, 'normals', [3], [5126]),
      attribute(a.COLOR_0, 'colours', [3, 4], [5121, 5123, 5126], true),
      attribute(a.JOINTS_0, 'joints', [4], [5121, 5123]),
      attribute(a.WEIGHTS_0, 'weights', [4], [5121, 5123, 5126], true),
      a._AQUA != null ? attribute(a._AQUA, 'surface', [1], [5126])
        : attribute(a.TEXCOORD_0, 'surface', [2], [5126]),
    ];
    check(attributes.every(field => field.count === attributes[0].count), 'inconsistent vertex counts');
    checkIndices(indices, attributes[0].count, 'vertex index');
    checkIndices(attributes[3], joints.length, 'bone index');
    return { indices, attributes };
  });
  return { joints, primitives };
}
