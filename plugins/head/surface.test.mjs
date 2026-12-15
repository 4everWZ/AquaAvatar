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

test('wide turns move the face before the torso and preserve local eye planes', () => {
  for (const rig of [qHeadRig, matureHeadRig]) {
    const { pivot: [x, y], radius } = rig.camera;
    for (const yaw of [-1, 1]) {
      for (const pitch of [-1, 1]) {
        const project = makeProjection(rig.camera, yaw, undefined, { turn: yaw, pitch });
        const still = makeProjection(rig.camera, yaw, undefined, { pitch });
        const skin = { part: 'skin' };
        const [nx, ny] = project(x, y, 0, 1, false, skin);
        assert.deepEqual([nx, ny], still(x, y, 0, 1, false, skin));
        assert.ok((nx - x) * yaw > radius * 0.64);
        assert.ok((ny - y) * pitch > radius * 0.18);
        const [hx, hy] = project(x, y, 0, 1, false, { part: 'hair' });
        assert.ok(Math.hypot(nx - hx, ny - hy) < radius * 0.095);
        for (const eye of rig.eyes) {
          const plane = project.feature({ part: 'eye', anchor: [eye.anchor, eye.iris[1] + eye.iris[3] / 2] });
          const [a, b] = [eye.upper[0], eye.upper[3]].map(([u, v]) => plane(u, v));
          const fraction = (b[0] - a[0]) / (eye.upper[3][0] - eye.upper[0][0]);
          const near = yaw * (eye.anchor - x) < 0;
          assert.ok(near ? fraction > .94 && fraction < 1.02 : fraction > .58 && fraction < .7);
          assert.equal(plane(eye.anchor, y + 10)[0], plane(eye.anchor, y)[0]);
        }
      }
    }
  }
});

test('the collar holds the neck until the spine turns', () => {
  const project = makeProjection(qHeadRig.camera, 1, (x, y) => [x + 28, y], {}, (x, y) => [x + 2, y]);
  assert.deepEqual(project(800, 961, 86, 0, true), [802, 961]);
  assert.ok(project(800, 845, 86, 1, true)[0] > 828);
});

function sections(rig) {
  return [
    [{ ...rig.fore, part: 'hair' }, 13], [{ ...rig.back, part: 'rear' }, 22],
    [{ ...rig.face, part: 'skin' }, 10], [{ ...rig.neck, part: 'neck' }, 13],
    ...rig.ears.map(ear => [{ ...ear, part: 'ear' }, 18]),
  ];
}

test('both production head surfaces stay finite and unfolded through yaw, turn and pitch', () => {
  for (const rig of [qHeadRig, matureHeadRig]) {
    for (const [region, step] of sections(rig)) {
      const mesh = surfaceMesh(region.rect, step, region);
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
          assert.ok(Number.isFinite(area) && area > 0, [region.part, rig.camera.radius, yaw, turn, pitch, area, a].join(" "));
        }
      }
    }
  }
});

test('bound head depth reproduces the direct projection, including moving bangs', () => {
  for (const rig of [qHeadRig, matureHeadRig]) {
    for (const [profile, step] of sections(rig)) {
      const { rect } = profile;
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
          const heightAtPoint = profile.floor != null ? profile.depth : depthAt(profile.depth, x, y);
          const follow = profile.floor != null ? 1 - smoothstep(top, profile.floor, y)
            : profile.strandRoot != null ? followHair(profile, y) : 1;
          const t = tuft ? 1 - smoothstep(tuft.tipY, tuft.rootY, y) : 0;
          const bend = tuft ? Math.sin(time * 3.4) * t * t * tuft.sway : 0;
          expected.set(project(x + bend, y, heightAtPoint + (tuft ? tuft.depth * t : 0), follow, profile.floor != null, profile), i);
        }
        assert.deepEqual(mesh.positions, expected);
      }
    }
  }
});
