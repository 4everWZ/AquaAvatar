import assert from 'node:assert/strict';
import test from 'node:test';
import { dafeiyuCharacter } from '../../characters/dafeiyu/index.mjs';
import { makeGridMesh } from '../../packages/engine/mesh.mjs';
import { makeProjection } from '../head/surface.mjs';
import { contactType, response } from './contact.mjs';
import { bodyPlugin } from './index.mjs';

const neutral = {
  activity: 'idle', yaw: 0, pitch: 0, gazeX: 0, gazeY: 0, turn: 0,
  lean: 0, lift: 0, tail: 0, blink: 0, speech: 0,
};

test('only a visible tail responds, with deformed geometry and cropped atlas coordinates', () => {
  const mesh = makeGridMesh({
    x: 100, y: 200, width: 100, height: 100, imageWidth: 400, imageHeight: 400,
  }, (x, y) => [x + 45, y - 5]);
  const material = alpha => ({
    width: 100, height: 100,
    getContext: () => ({ getImageData: (x, y) => ({ data: [0, 0, 0, alpha(x, y)] }) }),
  });
  const tail = { mesh, uvRegion: [.25, .5, .25, .25], source: material((x, y) => x > 10 && y > 15 ? 255 : 0) };
  const torso = { ...tail, source: material(x => x > 70 ? 255 : 0) };
  const hit = (x, y) => contactType({ x, y }, { pivotY: 90, dy: 10 }, { tail: { pelvis: [130, 150] } }, torso, tail);
  assert.equal(hit(140, 99), 'pet');
  assert.equal(hit(140, 101), 'poke');
  assert.equal(hit(141, 245), 'poke');
  assert.equal(hit(150, 245), 'poke');
  assert.equal(hit(185, 203), 'poke');
  assert.equal(hit(185, 245), 'tail');
  assert.equal(hit(225, 245), 'poke');
});

test('successive strokes keep the eyes closed and release into idle without retriggering', () => {
  const active = { gesture: 'stroke', type: 'pet', at: 1, last: 1.8 };
  const smile = response(neutral, 1.82, active);
  assert.ok(smile.blink > .9 && smile.smile === 1 && smile.ear > 0);
  assert.equal(response(neutral, 2.55, active), neutral);
  assert.equal(response(neutral, 1.2, { type: 'pet', at: 1 }), neutral);
});

for (const [form, rig] of Object.entries(dafeiyuCharacter.forms)) {
  function sample(touch, time) {
    const plugin = bodyPlugin.create({ rig });
    const frame = { time, dt: 0, pose: neutral, poseAt: () => neutral, touch };
    plugin.seek(frame);
    Object.assign(frame, plugin.contributeFrame(frame));
    const [fin, torso] = plugin.buildFrame(frame);
    const feet = torso.mesh.positions.slice(-98);
    const flukes = fin.mesh.positions.slice(-50);
    plugin.dispose();
    return { pose: frame.pose, feet, flukes, neck: frame.body.dy };
  }

  test(form + ': a stroke moves the ear tip around its root', () => {
    const { camera, ears } = rig.head;
    const [cx, cy] = camera.pivot;
    const ear = { ...ears[0], part: 'ear' };
    const project = makeProjection(camera, 0, undefined, { ear: 1 });
    const x = cx - camera.earRoot;
    const tip = ear.rect[0];
    assert.deepEqual(project(x, cy, 0, 1, false, ear), [x, cy]);
    const [tx, ty] = project(tip, cy, 0, 1, false, ear);
    assert.ok(ty < cy - 25);
    assert.ok(Math.abs(Math.hypot(tx - x, ty - cy) - (x - tip)) < .001);
  });

  test(form + ': a poke crouches, touching the fluke glances first then turns and recoils', () => {
    const poke = { gesture: 'tap', type: 'poke', at: 0, side: 1 };
    const tail = { ...poke, type: 'tail' };
    const startled = sample(poke, .2);
    const rest = sample(null, .2);
    assert.ok(startled.neck > rest.neck + 20);
    assert.ok(startled.pose.speech > .7);
    assert.deepEqual(startled.feet, rest.feet);
    const glance = response(neutral, .08, tail);
    assert.ok(glance.gazeX > .7 && glance.yaw === 0);
    const turn = sample(tail, .38);
    assert.ok(turn.pose.yaw > .75 && turn.pose.lean < 0);
    const still = sample(null, .38);
    assert.ok(turn.flukes.some((v, i) => Math.abs(v - still.flukes[i]) > 35));
    assert.deepEqual(turn.feet, still.feet);
  });

  test(form + ': lifting takes the soles off the ground and landing absorbs the drop', () => {
    const carry = { gesture: 'hold', type: 'hold', at: 0, direction: 1 };
    const held = sample(carry, 1);
    const rest = sample(null, 1);
    held.feet.forEach((value, i) => assert.equal(value, rest.feet[i] - (i % 2 ? 54 : 0)));
    const drop = { ...carry, gesture: 'drop', released: 1 };
    const landing = sample(drop, 1.33);
    const grounded = sample(null, 1.33);
    assert.deepEqual(landing.feet, grounded.feet);
    assert.ok(landing.neck > grounded.neck + 12);
    assert.equal(response(neutral, 1.9, drop), neutral);
  });
}
