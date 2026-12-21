import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMotionEngine } from '../../../packages/motion-engine/index.mjs';
import { createNavigation, toRoot } from './navigation.mjs';
import { followLife } from './autonomous_motion.mjs';
import { projectTailTarget } from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import { tailSpan } from '../../../packages/motion-engine/tail_control.mjs';

test('tail tracking uses local projected reach, can be released and never redirects navigation', () => {
  const engine = createMotionEngine();
  engine.setIntent({ prompt: 'walk', spatialTarget: [.45,0,0] });
  const state = engine.getState();
  const virtual = tailSpan(state.frame);
  const camera = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  engine.setTailIntent({ lift: .5, extension: .4, curl: -.8 });
  for (const length of [.46,.98]) {
    const bind = { origin:[0,.1,0], length };
    const point = projectTailTarget([.5 + .2*length,.45], camera, bind, virtual);
    assert.ok(Math.abs(point[0] - virtual.origin[0] - virtual.length*.4) < 1e-6);
    assert.ok(Math.abs(point[1] - virtual.origin[1]) < 1e-6);
    assert.ok(engine.setTailTarget(point));
  }
  assert.equal(projectTailTarget(null, camera, {}, virtual), null);
  assert.ok(engine.setTailTarget(null));
  engine.setTailIntent(null);
  assert.equal(engine.setTailTarget([0,0,0]), false);
  assert.deepEqual(engine.getState().target, state.target);
  assert.deepEqual(engine.getState().q, state.q);
});

test('life revision steers continuously, preserving intent and independent gaze', async () => {
  // Run against the trained local model when installed. The same contract
  // remains executable in a clean checkout using the documented fallback.
  const weightsPath = new URL('../../../.local/models/navigation-policy.json', import.meta.url);
  const navigationWeights = fs.existsSync(weightsPath) ? JSON.parse(fs.readFileSync(weightsPath)) : undefined;
  const engine = createMotionEngine({ navigationWeights });
  let point = [.43, 1];
  const nav = createNavigation(engine, async next => point = next ?? point, assert.fail);
  await nav.sync();
  const calls = [];
  const observedNav = {
    move(goal, intent) {
      calls.push({ goal, intent });
      nav.move(goal, intent);
    },
  };
  const first = {
    revision: 41,
    step: 'stroll',
    motion: { point: [.87, .28], prompt: 'swim', urgency: .76, gaze: [.17, .53], mood: 'happy' },
  };
  let revision = followLife(observedNav, first, null);
  assert.equal(revision, 41);
  assert.deepEqual(calls[0], {
    goal: first.motion.point,
    intent: { prompt: 'swim', urgency: .76, gazeTarget: toRoot(first.motion.gaze), mood: 'happy' },
  });
  assert.equal(engine.getState().meta.mood, 'happy');
  for (let i = 0; i < 80; i++) await nav.follow(engine.step(1 / 60));
  assert.ok(point[0] > .43 && point[1] < .99);
  // Polling the same persisted decision must not reset or reissue its goal.
  assert.equal(followLife(observedNav, { ...first }, revision), revision);
  assert.equal(calls.length, 1);

  const saved = engine.getState();
  const second = {
    revision: 42,
    step: 'stroll',
    motion: { point: [.08, 1], prompt: 'move', urgency: .42, gaze: [.91, .65], mood: 'calm' },
  };
  revision = followLife(observedNav, second, revision);
  const redirected = engine.getState();
  assert.equal(revision, 42);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].intent.gazeTarget, toRoot(second.motion.gaze));
  assert.deepEqual(redirected.target, toRoot(second.motion.point));
  assert.equal(redirected.meta.mood, 'calm');
  assert.deepEqual(redirected.q, saved.q);
  assert.deepEqual(redirected.v, saved.v);
  assert.equal(redirected.phase, saved.phase);
  for (let i = 0; i < 900; i++) await nav.follow(engine.step(1 / 60));
  assert.ok(nav.arrived());
  assert.ok(Math.hypot(...point.map((value, i) => value - second.motion.point[i])) < 1e-6);
  assert.equal(followLife(observedNav, { revision: 43, step: 'read' }, revision), null);
  assert.equal(calls.length, 2);
});

test('missing motion and a cancelled life activity produce no new navigation', () => {
  const calls = [];
  const nav = { move: (...args) => calls.push(args) };
  assert.equal(followLife(nav, { revision: 1, step: 'stroll' }, null), null);
  assert.equal(followLife(nav, { revision: 1, step: 'idle', motion: {} }, 1), null);
  assert.equal(followLife(nav, {
    revision: 2, step: 'stroll',
    motion: { point: [.5, 1], prompt: 'walk', urgency: .2, gaze: null, mood: null },
  }, null), 2);
  assert.deepEqual(calls, [[[.5, 1], { prompt: 'walk', urgency: .2 }]]);
});
