import test from 'node:test';
import assert from 'node:assert/strict';
import { createPerformance, demoTarget, duration } from './performance.mjs';

function demo(fps) {
  const motion = createPerformance();
  return Array.from({ length: duration * fps + 1 }, (_, i) =>
    motion.advance(demoTarget(i / fps), i ? 1 / fps : 0));
}

test('a short reversal is eye-only, a fixation moves eyes, head and shoulders in order', () => {
  for (const fps of [24, 30, 60, 120]) {
    const poses = demo(fps);
    const sweep = poses.slice(0, fps);
    assert.ok(Math.min(...sweep.map(p => p.ParamEyeBallX)) < -.6);
    assert.ok(Math.max(...sweep.map(p => p.ParamEyeBallX)) > .6);
    assert.ok(sweep.every(p => p.ParamAngleX === 0 && p.ParamBodyAngleX === 0));
    const held = createPerformance();
    let eye, head, body, pose;
    for (let i = 1; i <= fps * 2; i++) {
      pose = held.advance({ x: -1 }, 1 / fps);
      if (pose.ParamEyeBallX < -.15) eye ??= i / fps;
      if (pose.ParamAngleX < -.15) head ??= i / fps;
      if (pose.ParamBodyAngleX < -.15) body ??= i / fps;
    }
    assert.ok(eye < .1 && head >= .11 && head < body && body >= .26 && body < .45);
    assert.ok(pose.ParamAngleX < -29.99 && pose.ParamBodyAngleX < -29.99);
  }
});

test('rapid reversals respect neck travel while the shoulders catch up', () => {
  const motion = createPerformance();
  let previous = motion.advance({ x: 1 }, 2);
  for (let i = 0; i < 180; ++i) {
    const p = motion.advance({ x: -1 }, 1 / 60);
    assert.ok(Math.abs(p.ParamAngleX - p.ParamBodyAngleX) < 16);
    assert.ok(Math.abs(p.ParamAngleX - previous.ParamAngleX) < 3);
    previous = p;
  }
  assert.ok(previous.ParamAngleX < -29.99 && previous.ParamBodyAngleX < -29.99);
});

test('held targets give the same trajectory with different timestep partitions', () => {
  const a = createPerformance(), b = createPerformance();
  for (const x of [1, -.83, .34, -1, 0]) {
    for (let i = 0; i < 24; i++) {
      const target = { x, y: x * -.4 };
      const coarse = a.advance(target, 1 / 30);
      let fine;
      for (let j = 0; j < 4; j++) fine = b.advance(target, 1 / 120);
      for (const key of Object.keys(coarse)) {
        assert.ok(Math.abs(coarse[key] - fine[key]) < 1e-8, key);
      }
    }
  }
});

test('the sampled demo reaches both extremes, tips left to smile, and settles at the seam', () => {
  const slow = demo(30), fast = demo(120);
  for (const poses of [slow, fast]) {
    const fps = (poses.length - 1) / duration;
    assert.ok(poses.some(p => p.ParamAngleX > 29.9));
    assert.ok(poses.some(p => p.ParamAngleX < -29.9));
    assert.ok(poses.some(p => p.ParamEyeSmile > .95 && p.ParamAngleZ > 17 && p.ParamEyeLOpen === 0));
    assert.ok(poses.some(p => p.ParamMouthOpenY === 0));
    assert.ok(poses.some(p => p.ParamMouthOpenY === 1));
    for (const key of Object.keys(poses[0])) {
      assert.ok(Math.abs(poses.at(-1)[key] - poses[0][key]) < .001, key);
    }
    assert.deepEqual(demoTarget(duration), demoTarget(0));
    assert.ok(poses.slice(fps * 2, fps * 4).every(p => p.ParamAngleX < -8));
  }
  // Input ramps are sampled at different times. Compare at shared timestamps.
  for (let i = 0; i < slow.length; ++i) {
    for (const key of ['ParamAngleX', 'ParamAngleZ', 'ParamBodyAngleX']) {
      assert.ok(Math.abs(slow[i][key] - fast[4*i][key]) < 1.5, key);
    }
  }
});
