import assert from 'node:assert/strict';
import test from 'node:test';
import { matureHeadRig } from '../../characters/dafeiyu/head-mature.mjs';
import { qHeadRig } from '../../characters/dafeiyu/head-q.mjs';
import { depthAt, followHair, makeProjection, surfaceMesh } from './surface.mjs';

test('the front projection preserves the registered source and follows the torso attachment', () => {
  const projection = makeProjection(qHeadRig.camera, 0, (x, y) => [x - 6, y + 12]);
  for (const depth of [-185, -48, 0, 50, 216]) {
    const [x, y] = projection(557, 864, depth);
    assert.ok(Math.abs(x - 551) < 1e-9);
    assert.ok(Math.abs(y - 876) < 1e-9);
  }
});

test('depth separates frontal and rear geometry as yaw changes direction', () => {
  const { camera, face, back } = qHeadRig;
  const [x, y] = camera.pivot;
  for (const direction of [-1, 1]) {
    const project = makeProjection(camera, direction);
    const [fore] = project(x, y, depthAt(face.depth, x, y));
    const [rear] = project(x, y, depthAt(back.depth, x, y));
    assert.ok((fore - x) * direction > 30);
    assert.ok((rear - x) * direction < -15);
  }
});

test('both production head surfaces stay finite and unfolded at the yaw endpoints', () => {
  for (const rig of [qHeadRig, matureHeadRig]) {
    const surfaces = [rig.face, rig.fore, rig.back, ...rig.ears];
    for (const region of surfaces) {
      const mesh = surfaceMesh(region.rect, 13);
      for (const direction of [-1, 1]) {
        const project = makeProjection(rig.camera, direction);
        mesh.update((x, y) => {
          const follow = region.strandRoot == null ? 1 : followHair(region, y);
          return project(x, y, depthAt(region.depth, x, y), follow);
        });
        const { indices, positions } = mesh;
        for (let offset = 0; offset < indices.length; offset += 3) {
          const a = indices[offset] * 2;
          const b = indices[offset + 1] * 2;
          const c = indices[offset + 2] * 2;
          const area = (positions[b] - positions[a]) * (positions[c + 1] - positions[a + 1])
            - (positions[b + 1] - positions[a + 1]) * (positions[c] - positions[a]);
          assert.ok(Number.isFinite(area) && area > 0);
        }
      }
    }
  }
});
