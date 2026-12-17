import assert from 'node:assert/strict';
import test from 'node:test';
import { AvatarRenderer } from './renderer.mjs';

function recordingRenderer() {
  const calls = [];
  let nextHandle = 0;
  const gl = new Proxy({}, {
    get(_target, name) {
      if (name === name.toUpperCase()) return name;
      if (name === 'getParameter') return () => 2048;
      if (name === 'getUniformLocation') return (_, name) => name;
      if (name === 'getShaderParameter' || name === 'getProgramParameter') return () => true;
      return (...args) => {
        calls.push([name, ...args]);
        if (name.startsWith('create')) return ++nextHandle;
      };
    },
  });
  const canvas = { getContext: () => gl, width: 6, height: 6 };
  const renderer = new AvatarRenderer(canvas, undefined, {});
  const source = { width: 2, height: 2 };
  const frame = { rig: {} };
  const mesh = {
    positions: new Float32Array([1, 1, 2, 2, 3, 3]),
    uvs: new Float32Array([0, 0, 0, 1, 1, 0]),
    indices: new Uint16Array([0, 1, 2]),
  };
  renderer.begin([0, 0, 6, 6], 6, 6);
  calls.length = 0;
  const byName = name => calls.filter(call => call[0] === name);
  return { renderer, byName, calls, source, frame, mesh };
}

test('static atlases can sample level zero without changing other textures or bypassing the cache', () => {
  const { renderer, byName, source, frame, mesh } = recordingRenderer();
  const command = { source, mesh, sourceKey: 'page' };
  const atlas = { ...command, atlasPadding: 4 };
  const filters = () => byName('texParameteri')
    .filter(([, , key]) => key === 'TEXTURE_MIN_FILTER').map(call => call.at(-1));
  renderer.draw({ ...command, atlasPadding: 0 }, frame, 'test');
  renderer.draw(atlas, frame, 'test');
  assert.deepEqual(filters(), ['LINEAR']);
  assert.equal(byName('generateMipmap').length, 0);
  assert.equal(byName('texImage2D').length, 1);
  assert.equal(byName('texSubImage2D').length, 0);

  renderer.draw(command, frame, 'test');
  renderer.draw(atlas, frame, 'test');
  renderer.draw({ ...command, textureRevision: 0 }, frame, 'other');
  assert.deepEqual(filters(), ['LINEAR', 'LINEAR_MIPMAP_LINEAR', 'LINEAR', 'LINEAR']);
  assert.equal(byName('generateMipmap').length, 1);
  assert.deepEqual(byName('uniform1f').filter(([, name]) => name === 'atlasPadding')
    .map(call => call.at(-1)), [0, 4, 0, 4, 0]);
});

test('stable topology uploads UVs and indices once while positions and draw calls continue every frame', () => {
  const { renderer, byName, source, frame, mesh } = recordingRenderer();
  const command = { source, mesh, topologyId: 0 };
  renderer.draw(command, frame, 'body');
  mesh.positions[0] = 1.7;
  renderer.draw(command, frame, 'body');
  assert.deepEqual(byName('bufferData'), [
    ['bufferData', 'ARRAY_BUFFER', mesh.uvs, 'STATIC_DRAW'],
    ['bufferData', 'ELEMENT_ARRAY_BUFFER', mesh.indices, 'STATIC_DRAW'],
    ['bufferData', 'ARRAY_BUFFER', mesh.positions.byteLength, 'STREAM_DRAW'],
  ]);
  assert.deepEqual(byName('bufferSubData'), [
    ['bufferSubData', 'ARRAY_BUFFER', 0, mesh.positions],
    ['bufferSubData', 'ARRAY_BUFFER', 0, mesh.positions],
  ]);
  assert.equal(byName('drawElements').length, 2);
});

test('plugins without a topology ID can mutate UVs and indices in place each frame', () => {
  const { renderer, byName, source, frame, mesh } = recordingRenderer();
  const command = { source, mesh };
  renderer.draw(command, frame, 'legacy');
  mesh.uvs[0] = 0.125;
  mesh.indices[0] = 2;
  renderer.draw(command, frame, 'legacy');
  assert.equal(byName('bufferData').filter(([, , value]) => value === mesh.uvs).length, 2);
  assert.equal(byName('bufferData').filter(([, , value]) => value === mesh.indices).length, 2);
  assert.equal(byName('bufferSubData').length, 2);
  assert.equal(byName('createVertexArray').length, 0);
});

test('topology IDs stay plugin-local, replace old layouts and release GL data with each scene', () => {
  const { renderer, byName, calls, source, frame, mesh } = recordingRenderer();
  const command = { source, mesh, topologyId: 0 };
  renderer.draw(command, frame, 'first');
  renderer.draw(command, frame, 'second');
  assert.equal(byName('createVertexArray').length, 2);
  mesh.indices = new Uint16Array(mesh.indices);
  renderer.draw(command, frame, 'first');
  assert.equal(byName('createVertexArray').length, 3);
  assert.equal(byName('deleteVertexArray').length, 1);
  assert.equal(byName('deleteBuffer').length, 2);

  renderer.clearScene();
  assert.equal(byName('deleteVertexArray').length, 3);
  assert.equal(byName('deleteBuffer').length, 6);
  assert.equal(byName('deleteTexture').length, 1);

  calls.length = 0;
  renderer.draw(command, frame, 'first');
  assert.equal(byName('createVertexArray').length, 1);
  renderer.dispose();
  assert.equal(byName('deleteVertexArray').length, 2);
  assert.equal(byName('deleteBuffer').length, 5);
  assert.equal(byName('deleteProgram').length, 1);
});
