import test from 'node:test';
import assert from 'node:assert/strict';
import { dafeiyuCharacter } from '../../characters/dafeiyu/index.mjs';
import { bodyPlugin, shoeModel } from './index.mjs';

function render(instance, time, lean, lift, touch) {
  const pose = { lean, lift, yaw: lean, tail: lean, activity: 'idle' };
  const frame = { time, pose, poseAt: () => pose, touch, dt: 0 };
  instance.seek(frame);
  instance.contributeFrame(frame);
  const [tail, body] = instance.buildFrame();
  assert.ok(tail.order < body.order);
  return { tail: tail.mesh, body: body.mesh };
}

function distance(a, b) {
  return Math.hypot(...a.map((value, index) => value - b[index]));
}

function rowX(mesh, rig, x, y) {
  const { positions, uvs } = mesh;
  for (let i = 0; i < positions.length - 2; i += 2) {
    if (Math.abs(uvs[i + 1] * rig.height - y) > 0.001) continue;
    const a = uvs[i] * rig.width;
    const b = uvs[i + 2] * rig.width;
    if (a <= x && x < b) return positions[i] + (positions[i + 2] - positions[i]) * (x - a) / (b - a);
  }
  assert.fail('expected an authored mesh slice at the landmark');
}

for (const [form, rig] of Object.entries(dafeiyuCharacter.forms)) {
  test(`${form}: both lasts turn outwards without stretching the toe, heel, band or sole`, () => {
    const { stance } = rig.body;
    const neutral = shoeModel(stance, 0);
    for (const leg of stance.legs) {
      const model = shoeModel(stance, leg.turnout);
      const { turn, project, pivot, tip, trim } = model;
      const angle = Math.asin((project(tip)[0] - project(pivot)[0]) / stance.footLength);
      assert.ok(angle > 0.12 && angle < 0.27);
      assert.ok(project(trim)[0] > stance.footRadius * 0.65);
      assert.ok(Math.abs(Math.max(...model.ground.map(point => project(point)[1]))) < 1e-8);
      for (const contact of [...model.ground, ...model.heelBase]) assert.equal(turn(contact)[1], 0);

      for (const surface of ['ground', 'welt', 'toe', 'heel', 'heelBase', 'heelTop', 'vamp', 'strap']) {
        // Four non-coplanar references constrain size, shear and relative
        // placement of each component in 3D before the camera projection.
        const markers = [pivot, tip, trim, neutral.heel[0]];
        for (const [i, point] of model[surface].entries()) {
          for (const reference of markers) {
            const from = distance(neutral[surface][i], reference);
            const to = distance(turn(point), turn(reference));
            assert.ok(Math.abs(from - to) < 1e-8, surface);
          }
        }
      }
    }
  });

  test(`${form}: the entire shoe area translates as a unit, including both edges`, () => {
    const { body } = render(bodyPlugin.create({ rig }), 0, 0, 0);
    const { legs, split, bridge, ankle } = rig.body.stance;
    let samples = 0;
    for (let i = 0; i < body.uvs.length; i += 2) {
      const x = body.uvs[i] * rig.width;
      const y = body.uvs[i + 1] * rig.height;
      if (y < ankle - 0.001 || Math.abs(x - split) < bridge - 0.001) continue;
      const leg = legs[x < split ? 0 : 1];
      assert.ok(Math.abs(body.positions[i] - x - (leg.plantX - leg.heelX)) < 0.001);
      assert.ok(Math.abs(body.positions[i + 1] - y) < 0.001);
      samples++;
    }
    assert.ok(samples > 100);
  });

  test(`${form}: the shins follow the pelvis while the shoes and soles stay planted`, () => {
    const instance = bodyPlugin.create({ rig });
    const { body } = render(instance, 0, 0, 0);
    const fixed = body.positions.slice();
    const { knee, ankle, legs } = rig.body.stance;
    const restKnees = legs.map(leg => rowX(body, rig, leg.kneeX, knee));
    for (const lean of [-1, 1]) {
      const touch = { type: 'poke', at: 0.1, x: lean > 0 ? 0.25 : 0.75, y: 0.67 };
      for (const lift of [-1, 1]) {
        for (const time of [0.1, 0.37, 0.75, 2]) {
          const { body: moved } = render(instance, time, lean, lift, touch);
          const { positions, uvs, indices } = moved;
          legs.forEach((leg, side) => {
            const x = rowX(moved, rig, leg.kneeX, knee);
            assert.ok((x - restKnees[side]) * lean > 3);
          });
          for (let i = 0; i < positions.length; i += 2) {
            if (uvs[i + 1] * rig.height < ankle - 0.001) continue;
            assert.equal(positions[i], fixed[i]);
            assert.equal(positions[i + 1], fixed[i + 1]);
          }
          for (let i = 0; i < indices.length; i += 3) {
            const a = indices[i] * 2;
            const b = indices[i + 1] * 2;
            const c = indices[i + 2] * 2;
            const area = (positions[b] - positions[a]) * (positions[c + 1] - positions[a + 1])
              - (positions[c] - positions[a]) * (positions[b + 1] - positions[a + 1]);
            assert.ok(area > 0, 'body mesh collapsed or folded');
          }
        }
      }
    }
  });
}
