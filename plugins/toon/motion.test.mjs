import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMotion, rotate } from './motion.mjs';

const pivots = JSON.parse(readFileSync(
  new URL('../../characters/dafeiyu/mature-pivots.json', import.meta.url), 'utf8',
));
const { PI, abs, sin, cos, hypot } = Math;
const subtract = (a, b) => a.map((v, i) => v - b[i]);
const location = (bones, name) => pivots[name].map((v, i) => v + bones[name][i]);
const distance = (a, b) => hypot(...subtract(a, b));
const sides = ['L', 'R'];

function frames(motion, n, x, y = 0, fps = 60) {
  return Array.from({ length: n }, (_, i) => motion.update(1 / fps, { x, y }, i / fps));
}

test('a brief glance moves the irises without replaying a head turn', () => {
  const m = createMotion(pivots);
  const glance = frames(m, 4, -.9, 1);
  assert.ok(glance.at(-1).gaze[0] < -.85 && glance.at(-1).gaze[1] > .85);
  for (const { bones } of [...glance, ...frames(m, 30, 0)]) {
    assert.ok(bones.head.every(a => abs(a) < 1e-8));
    assert.ok(bones.pelvis.every(a => abs(a) < 1e-8));
  }
  const sustained = frames(m, 24, 1, -1);
  assert.ok(sustained[8].angles.head > 0 && sustained[8].angles.chest === 0);
  assert.ok(sustained[12].angles.chest > 0 && sustained[12].angles.pelvis === 0);
  const { angles, bones } = sustained.at(-1);
  assert.ok(angles.head > angles.chest && angles.chest > angles.pelvis && angles.pelvis > angles.tail);
  assert.ok(bones.head[3] < -.2 && bones.neck[3] > bones.head[3]);
  assert.ok(rotate([0, -1, 0], bones.head.slice(3))[2] > 0);
});

test('sustained edge tracking reaches the back, then returns to rest at different display rates', () => {
  for (const fps of [30, 60, 120]) {
    const m = createMotion(pivots);
    for (const side of [1, -1]) {
      const { bones, angles } = frames(m, fps * 3, side, 0, fps).at(-1);
      for (const a of Object.values(angles)) assert.ok(abs(a - PI * side) < .001);
      for (const foot of [bones.footL, bones.footR]) assert.equal(foot[5], side * PI);
      assert.ok(bones.fluke[2] >= 0 && bones.fluke[2] < 1e-5);
      const neutral = frames(m, fps * 3, 0, 0, fps).at(-1);
      for (const transform of Object.values(neutral.bones)) {
        assert.ok(transform.every(a => abs(a) < 1e-6));
      }
    }
  }
});

test('a turn alternates planted feet with raised steps without skidding or sinking', () => {
  const m = createMotion(pivots);
  let previous;
  const swings = [];
  for (const { bones } of frames(m, 160, 1)) {
    let contacts = 0;
    for (const side of sides) {
      const foot = bones['foot' + side];
      // An absolute yaw cannot tip a rest sole through the ground.
      assert.ok(foot[2] >= 0 && foot[3] === 0 && foot[4] === 0);
      if (foot[2] === 0) {
        contacts++;
        const before = previous?.['foot' + side];
        if (before?.[2] === 0) assert.deepEqual(foot, before);
      } else if (previous?.['foot' + side][2] === 0) {
        swings.push(side);
      }
    }
    assert.ok(contacts >= 1);
    previous = bones;
  }
  assert.ok(swings.length >= 6);
  assert.ok(swings.every((s, i) => s === (i % 2 ? 'L' : 'R')));
});

function checkChain(bones, ...chain) {
  for (let i = 1; i < chain.length; ++i) {
    const a = chain[i - 1], b = chain[i];
    const segment = rotate(subtract(pivots[b], pivots[a]), bones[a].slice(3));
    const posed = subtract(location(bones, b), location(bones, a));
    assert.ok(distance(segment, posed) < 1e-7, a + ' to ' + b + ' disconnected');
  }
}

test('joint continuity, limited twist and heel clearance survive rapid reversals', () => {
  const m = createMotion(pivots);
  const tail = ['tail0', 'tail1', 'tail2', 'tail3', 'tail4', 'tail5', 'tail6', 'fluke'];
  let peakLift = 0, previous;
  for (let i = 0; i < 720; i++) {
    const x = i < 180 ? 1 : i < 420 ? -1 : Math.sign(sin(.048 * i));
    const { bones, angles, gaze } = m.update(1 / 60, { x, y: sin(i / 51) }, i / 60);
    assert.ok(gaze.every(g => abs(g) <= 1));
    assert.ok(abs(angles.head - angles.chest) < .95);
    assert.ok(abs(angles.chest - angles.pelvis) < .62);
    assert.ok(abs(angles.tail - angles.pelvis) < .23);
    if (previous) assert.ok(abs(angles.head - previous.head) < .106);
    previous = angles;
    checkChain(bones, 'pelvis', 'chest', 'neck', 'head', 'hair');
    checkChain(bones, 'pelvis', 'skirt');
    checkChain(bones, 'pelvis', ...tail);
    for (const [j, name] of tail.slice(1).entries()) {
      assert.ok(abs(bones[name][5] - bones[tail[j]][5]) <= .045);
    }
    assert.ok(bones.fluke[2] >= 0);
    peakLift = Math.max(peakLift, bones.fluke[2]);
    assert.ok(distance(location(bones, 'shinL'), location(bones, 'shinR')) > .4);
    for (const side of sides) {
      checkChain(bones, 'pelvis', 'thigh' + side, 'shin' + side, 'foot' + side);
      const ankle = location(bones, 'foot' + side);
      const angle = bones['foot' + side][5] + (side === 'R' ? 1 : -1) * PI / 15;
      const fromFin = subtract(ankle, location(bones, 'fluke'));
      // Test the rear corners of the 12-degree Mary Jane block heels against
      // the foremost extent of the fluke, in the current fin frame.
      for (const corner of [-.108, .108]) {
        const dx = fromFin[0] + corner * cos(angle) - .147 * sin(angle);
        const dy = fromFin[1] + corner * sin(angle) + .147 * cos(angle);
        assert.ok(dy * cos(angles.tail) - dx * sin(angles.tail) < -.708);
      }
    }
  }
  assert.ok(peakLift > .02);
});

test('reset cancels a mid-stride turn, blink timing stays independent and poses are snapshots', () => {
  const m = createMotion(pivots);
  const initial = m.update(0, { x: 0, y: 0 }, 0);
  const active = frames(m, 32, 1, 1).at(-1);
  assert.ok(active.bones.footL[2] > 0);
  m.reset();
  assert.deepEqual(m.update(0, { x: 0, y: 0 }, 0), initial);
  const p = m.update(0, { x: 0, y: 0 }, 2.63);
  assert.equal(p.blink, 1);
  p.bones.head[5] = 42;
  const next = m.update(0, { x: 0, y: 0 }, 2.8);
  assert.equal(next.blink, 0);
  assert.equal(next.bones.head[5], 0);
});
