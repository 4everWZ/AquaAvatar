import assert from 'node:assert/strict';
import test from 'node:test';
import { matureHeadRig } from '../../characters/dafeiyu/head-mature.mjs';
import { qHeadRig } from '../../characters/dafeiyu/head-q.mjs';
import { depthAt, followHair, makeProjection, smoothstep, surfaceMesh } from './surface.mjs';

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

test('wide turns preserve the eye opening, carry the bangs with the face and follow vertical gaze', () => {
  for (const rig of [qHeadRig, matureHeadRig]) {
    const [x, y] = rig.camera.pivot;
    const face = depthAt(rig.face.depth, x, y);
    const hair = depthAt(rig.fore.depth, x, y);
    for (const turn of [-1, 1]) {
      const small = makeProjection(rig.camera, turn)(x, y, face);
      for (const pitch of [-1, 1]) {
        const project = makeProjection(rig.camera, turn, undefined, { turn, pitch });
        const [nx, ny] = project(x, y, face);
        assert.ok((nx - x) * turn > 1.8 * Math.abs(small[0] - x));
        assert.ok((ny - y) * pitch > rig.face.rect[3] * 0.06);
        const [hx, hy] = project(x, y, hair);
        assert.ok(Math.hypot(nx - hx, ny - hy) < rig.face.rect[2] * 0.025);
        for (const { upper } of rig.eyes) {
          const [a, b] = [upper[0], upper[3]].map(([x, y]) => project(x, y, depthAt(rig.face.depth, x, y)));
          assert.ok(b[0] - a[0] > 0.48 * (upper[3][0] - upper[0][0]));
        }
      }
    }
  }
});

test('both production head surfaces stay finite and unfolded through yaw, turn and pitch', () => {
  for (const rig of [qHeadRig, matureHeadRig]) {
    const surfaces = [rig.face, rig.fore, rig.back, rig.neck, ...rig.ears];
    for (const region of surfaces) {
      const mesh = surfaceMesh(region.rect, 13, region);
      const poses = [[0, 0], [0.5, -0.5], [1, -1], [1, 1]];
      for (const [yaw, turn, pitch] of poses.flatMap(([t, p]) => [[1, t, p], [-1, -t, p]])) {
        const project = makeProjection(rig.camera, yaw, undefined, { turn, pitch });
        mesh.update(project);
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

test('bound head depth reproduces the direct projection, including face patches and moving bangs', () => {
  for (const rig of [qHeadRig, matureHeadRig]) {
    const surfaces = [
      [rig.fore, 19], [rig.back, 22], [rig.face, 13], [rig.neck, 13],
      ...rig.ears.map(ear => [ear, 18]),
      ...[...rig.eyes, ...rig.brows, rig.mouth].map(patch => [rig.face, 9, patch.rect]),
    ];
    for (const [profile, step, rect = profile.rect] of surfaces) {
      const mesh = surfaceMesh(rect, step, profile);
      const [left, top, width, height] = rect;
      const { tuft } = profile;
      for (const [yaw, time] of [[-1, .28], [0, 0], [.58, 2.74], [1, 1.24]]) {
        const project = makeProjection(rig.camera, yaw, (x, y) => [x + 4.2 - y * .03, y + x * .03]);
        mesh.update(project, time);
        const expected = new Float32Array(mesh.positions.length);
        for (let i = 0; i < expected.length; i += 2) {
          const x = left + mesh.uvs[i] * width;
          const y = top + mesh.uvs[i + 1] * height;
          const heightAtPoint = profile === rig.neck ? profile.depth : depthAt(profile.depth, x, y);
          const follow = profile === rig.neck ? 1 - smoothstep(top, profile.floor, y)
            : profile === rig.fore || profile === rig.back ? followHair(profile, y) : 1;
          const t = tuft ? 1 - smoothstep(tuft.tipY, tuft.rootY, y) : 0;
          const bend = tuft ? Math.sin(time * 3.4) * t * t * tuft.sway : 0;
          expected.set(project(x + bend, y, heightAtPoint + (tuft ? tuft.depth * t : 0), follow), i);
        }
        assert.deepEqual(mesh.positions, expected);
      }
    }
  }
});
