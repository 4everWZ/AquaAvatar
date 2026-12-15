import test from 'node:test';
import assert from 'node:assert/strict';
import { dafeiyuCharacter } from '../../characters/dafeiyu/index.mjs';
import { articulateMotion } from './springs.mjs';
import { createTailMesh } from './tail.mjs';

function assertWinding({ indices }, values) {
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2;
    const b = indices[i + 1] * 2;
    const c = indices[i + 2] * 2;
    const area = (values[b] - values[a]) * (values[c + 1] - values[a + 1])
      - (values[c] - values[a]) * (values[b + 1] - values[a + 1]);
    assert.ok(area > 0, 'folded or degenerate triangle');
  }
}

// These anchors are pixel coordinates on the actual painted outline of layer
// 01. Test their positions on the rendered surface, not the transparent margin.
function projectedPoint({ positions, uvs, indices }, rig, x, y) {
  for (let i = 0; i < indices.length; i += 3) {
    const a = 2 * indices[i];
    const b = 2 * indices[i + 1];
    const c = 2 * indices[i + 2];
    const dx = uvs[b] - uvs[a];
    const dy = uvs[b + 1] - uvs[a + 1];
    const ex = uvs[c] - uvs[a];
    const ey = uvs[c + 1] - uvs[a + 1];
    const u = x / rig.width - uvs[a];
    const v = y / rig.height - uvs[a + 1];
    const area = dx * ey - ex * dy;
    const p = (u * ey - ex * v) / area;
    const q = (v * dx - u * dy) / area;
    if (Math.min(p, q, 1 - p - q) < -1e-6) continue;
    return [0, 1].map(k => (1 - p - q) * positions[a + k] + p * positions[b + k] + q * positions[c + k]);
  }
  assert.fail('The painted landmark falls outside the bound surface');
}

const painted = {
  q: [[1060, 2104], [1336, 2033], [1606, 2073]],
  mature: [[815, 2325], [1121, 2205], [1532, 2245]],
};

test('the mature tail binds a cropped material with the original atlas UVs', () => {
  const rig = dafeiyuCharacter.forms.mature;
  const image = { width: rig.width, height: rig.height };
  const calls = [];
  const patches = [];
  const createCanvas = (width, height) => ({
    width,
    height,
    getContext: () => ({
      drawImage(...args) { calls.push(args); },
      getImageData(x, y, width, height) {
        const data = new Uint8ClampedArray(width * height * 4).fill(width === 1 ? 205 : 48);
        return { data, width, height };
      },
      putImageData(patch, x, y) { patches.push({ ...patch, x, y }); },
    }),
  });
  const [left, top, right, bottom] = rig.textureRegions['01'];
  const width = right - left;
  const height = bottom - top;
  const tail = createTailMesh(rig, image, createCanvas);
  const original = createTailMesh(rig);
  const neutral = (x, y) => [x, y];
  assert.equal(tail.source.width, width);
  assert.equal(tail.source.height, height);
  assert.deepEqual(calls, [[image, left, top, width, height, 0, 0, width, height]]);
  const [patch] = patches;
  assert.ok(patch.data.every((value, i) => i % 4 !== 3 || value === 48), 'coverage is unchanged');
  for (const [y, , x] of rig.body.tail.ventral.profile.slice(3, -1)) {
    const index = (y - top - patch.y) * patch.width + x - left - patch.x;
    assert.ok(patch.data[index * 4] > 190, 'uninterrupted ventral stripe');
  }
  assert.deepEqual(tail.uvRegion, [left / rig.width, top / rig.height, width / rig.width, height / rig.height]);
  assert.deepEqual(tail.build(articulateMotion(), neutral), original.build(articulateMotion(), neutral));
});

for (const [form, rig] of Object.entries(dafeiyuCharacter.forms)) {
  test(`${form}: the flukes fan out across the peduncle and clear the feet`, () => {
    const tail = createTailMesh(rig);
    const mesh = tail.build(articulateMotion(), (x, y) => [x, y]);
    assertWinding(mesh, mesh.uvs);
    const [left, notch, right] = painted[form].map(point => projectedPoint(mesh, rig, ...point));
    const heel = tail.rows.find(row => row.s === rig.body.tail.peduncle);
    assert.ok(Math.abs(heel.x - notch[0]) < 35);
    assert.ok(Math.abs((left[0] + right[0]) / 2 - notch[0]) < 40);
    for (const [, y] of [left, right]) {
      assert.ok(y > notch[1] + 40 && rig.body.sole - y < 115 && rig.body.sole > y);
    }
    if (form === 'q') {
      assert.ok(Math.abs(notch[0] - rig.body.neck[0]) < 10);
      assert.ok(right[0] - left[0] > 1090 && right[0] - left[0] < 1210);
    } else {
      const [a, b] = rig.body.stance.legs.map(leg => leg.plantX);
      assert.ok(Math.abs(notch[0] - (a + b) / 2) < 28, 'the fork rests behind the ankles');
      assert.ok(left[0] < a && right[0] > b && right[0] - left[0] > 650);
      assert.ok(Math.abs(left[1] - right[1]) < 5, 'both tips at the same ground depth');
      for (const [y, , x] of rig.body.tail.ventral.profile.slice(3)) {
        const [bellyX] = projectedPoint(mesh, rig, x, y);
        assert.ok(Math.abs(bellyX - notch[0]) < 18, 'the belly stays on axis up to the fork');
      }
    }
  });

  test(`${form}: independent joint limits preserve arc length, attachment, orientation and bounds`, () => {
    const tail = createTailMesh(rig);
    const state = articulateMotion();
    const [left, top, right] = rig.bounds;
    const bottom = rig.body.sole - rig.body.tail.groundInset;
    for (let mask = 0; mask < (rig.body.tail.followPelvis ? 128 : 64); mask++) {
      const sign = bit => (mask & (1 << bit)) ? 1 : -1;
      const place = (x, y) => [x + sign(0) * 59, y + (sign(1) > 0 ? 59 : -94)];
      state.pelvis.value = sign(6);
      ['root', 'middle', 'fluke', 'twist'].forEach((name, i) => { state[name].value = sign(i + 2) * 1.5; });
      const mesh = tail.build(state, place);
      assertWinding(mesh, mesh.positions);
      const origin = tail.rows.find(row => row.s === 0);
      assert.deepEqual([origin.x, origin.y], place(...rig.body.tail.pelvis));
      for (let i = 1; i < tail.rows.length; i++) {
        const a = tail.rows[i - 1];
        const b = tail.rows[i];
        const ds = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        assert.ok(Math.abs(ds - (b.s - a.s)) < 1e-8);
        assert.ok(Math.hypot(a.heading - b.heading, a.angle - b.angle) < 0.1);
      }
      for (let i = 0; i < mesh.positions.length; i += 2) {
        assert.ok(mesh.positions[i] >= left && mesh.positions[i] <= right);
        assert.ok(mesh.positions[i + 1] >= top && mesh.positions[i + 1] <= bottom);
      }
    }
  });
}

test('a transient propagates from base to fluke and its extra spring energy decays', () => {
  const joints = ['root', 'middle', 'fluke'];
  const excited = articulateMotion();
  const control = articulateMotion();
  const peaks = joints.map(() => ({ value: 0, time: 0 }));
  let peakEnergy = 0;
  let residual;
  const pose = { yaw: 0, lean: 0, lift: 0, tail: 0, activity: 'idle' };
  for (let i = 0; i < 480; i++) {
    const time = i / 120;
    excited.update(time, 1 / 120, { ...pose, tail: i < 22 ? 1 : 0 });
    control.update(time, 1 / 120, pose);
    residual = 0;
    joints.forEach((name, k) => {
      const displacement = excited[name].value - control[name].value;
      const speed = excited[name].speed - control[name].speed;
      residual += (speed ** 2 + (displacement * excited[name].frequency) ** 2) / 2;
      if (Math.abs(displacement) > peaks[k].value) peaks[k] = { value: Math.abs(displacement), time };
    });
    peakEnergy = Math.max(peakEnergy, residual);
  }
  assert.ok(peaks[0].time < peaks[1].time && peaks[1].time < peaks[2].time);
  assert.ok(peaks[2].value > 0.1 && residual < peakEnergy * 1e-7);
});
