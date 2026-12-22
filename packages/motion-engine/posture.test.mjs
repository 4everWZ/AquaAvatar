import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMotionEngine } from './index.mjs';
import { toContractPoseFrame } from './rig_adapter.mjs';
import { validatePoseFrame } from '../contracts/motion.mjs';

const weights = new URL('../../.local/models/navigation-policy.json', import.meta.url);
const navigationWeights = fs.existsSync(weights) ? JSON.parse(fs.readFileSync(weights)) : undefined;

test('desktop turns into travel, then settles facing the viewer on the ground and in the air', () => {
  for (const policy of new Set([undefined,navigationWeights])) {
    for (const y of [0,.45]) for (const x of [-.6,.6]) {
      const engine = createMotionEngine({ navigationWeights: policy, restYaw:0 });
      engine.relocate([0,0,0]);
      engine.setIntent({prompt:'walk',spatialTarget:[x,y,0]});
      let pose, yaw=0;
      for (let tick=0; tick<270; tick++) {
        pose = engine.step(1/60);
        assert.ok(Math.abs(pose.rootYaw-yaw)<.055,'no snap');
        yaw = pose.rootYaw;
        if (tick===60) assert.ok(yaw*Math.sign(x)>1);
      }
      assert.ok(Math.abs(yaw)<.04);
      assert.ok(Math.abs(pose.rootPosition[0]-x)<.01);
    }
  }
});

test('stride cycles do not keep closing the eyelids between real blinks', () => {
  for (const autoBlink of [true,false]) {
    const engine = createMotionEngine({autoBlink,navigationWeights,restYaw:0});
    engine.relocate([0,0,0]);
    engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});
    let count = 0, closed = false;
    for (let i=0; i<60*25; i++) {
      const blink = engine.step(1/60).blendShapes.blink;
      if (blink>.28 && !closed) count++;
      closed = blink>.28;
    }
    assert.ok(autoBlink ? count>=4 && count<=9 : count===0, String(count));
  }
});

test('the shared frame preserves activity blends and rejects invalid support weights', () => {
  const engine = createMotionEngine();
  engine.setIntent({prompt:'read',spatialTarget:[0,0,0]});
  let pose;
  for (let tick=0; tick<120; tick++) pose = engine.step(1/60);
  const frame = validatePoseFrame(toContractPoseFrame(pose));
  assert.deepEqual(frame.activityPose,pose.activityPose);
  assert.ok(Object.isFrozen(frame.activityPose) && frame.activityPose.read>.95);
  assert.throws(()=>validatePoseFrame({...frame,activityPose:{...frame.activityPose,seated:2}}),RangeError);
});

test('a stationary desktop body supports its head and limbs without suppressing directed motion', () => {
  for (const y of [0, .35]) {
    const engine = createMotionEngine({ navigationWeights });
    const spatialTarget = [.5,y,0];
    engine.relocate(spatialTarget);
    const step = () => engine.step(1/60);
    const look = { prompt: 'idle', spatialTarget, gazeTarget: [1.4,y+.49,.5] };
    engine.setIntent(look);
    for (let i=0; i<90; i++) step();
    assert.ok(step().headYaw > .25);
    for (const prompt of ['sit','idle','walk']) {
      engine.setIntent({ prompt, spatialTarget, mood:'calm' });
      for (let i=0; i<150; i++) step();
      const frames = Array.from({length:240}, step);
      const range = key => {
        const values = frames.map(f => f[key]);
        return Math.max(...values) - Math.min(...values);
      };
      for (const key of ['headYaw','headPitch','headRoll','chestPitch','chestYaw','armPitchL','armPitchR']) {
        assert.ok(range(key) < .12, `${y} ${prompt} ${key}: ${range(key)}`);
      }
      assert.ok(range('kneeBendL') < .02 && range('kneeBendR') < .02);
      assert.ok(frames.every(f=>Math.hypot(f.gaze.yaw,f.gaze.pitch)<.015),
        'after releasing a target the stride oscillator must not steer the irises');
      assert.ok(range('headYaw') < .025 && range('headRoll') < .025);
    }
    engine.setIntent({ prompt:'read', spatialTarget });
    for (let i=0; i<180; i++) step();
    const reading = step();
    assert.ok(reading.gaze.pitch > .15 && Math.abs(reading.armPitchL) > .3);
    assert.ok(Math.abs(reading.headPitch+reading.chestPitch+reading.spinePitch)<.01);
  }
});

const ticks = (engine, n) => {
  let frame;
  for (let i = 0; i < n; i++) frame = engine.step(1 / 60);
  return frame;
};

test('a gaze-only interruption keeps the held activity, tail, ears and destination; release returns to the page', () => {
  const engine = createMotionEngine({ autoBlink: false, restYaw: 0 });
  const anchor = [.18, 0, .2];
  engine.relocate(anchor);
  engine.setIntent({ prompt: 'read', spatialTarget: anchor, mood: 'calm', urgency: .3,
    tail: { lift: .7, extension: .55 }, finEar: { left: 1, right: -1 } });
  const reading = ticks(engine, 180);
  assert.ok(reading.tailShapeBlend > .65);
  const before = engine.getState();
  const right = [1.3, 1.25, .8];
  engine.setGazeTarget(right);
  right[0] = -40; // the caller may reuse its pointer buffer
  const entered = engine.getState();
  assert.deepEqual(entered.intent, before.intent);
  assert.deepEqual(entered.q, before.q);
  assert.deepEqual(entered.v, before.v);
  assert.deepEqual(entered.meta, before.meta);
  assert.deepEqual(entered.target, anchor);
  assert.deepEqual(entered.tail, before.tail);
  assert.equal(entered.stepCount, before.stepCount);
  const first = ticks(engine, 1);
  assert.ok(Math.abs(first.gaze.pitch - reading.gaze.pitch) < .12, 'acquire from the visible page gaze');
  let frame = ticks(engine, 89);
  assert.ok(frame.headYaw + frame.gaze.yaw > .4 && frame.gaze.pitch < -.07);
  assert.ok(frame.activityPose.read > .99 && frame.activityPose.seated > .99);
  assert.ok(frame.secondary.finEarL - frame.secondary.finEarR > .4);
  assert.ok(Math.abs(frame.armPitchL) > .3 && Math.abs(frame.tailShapeBlend - reading.tailShapeBlend) < .01);
  assert.throws(() => engine.setGazeTarget([NaN, 0, 1]), TypeError);
  assert.throws(() => engine.setGazeTarget(undefined), TypeError);
  frame = ticks(engine, 1);
  assert.ok(frame.headYaw + frame.gaze.yaw > .4, 'invalid update leaves the last valid target active');
  engine.setGazeTarget([-.95, 1.25, .8]);
  frame = ticks(engine, 100);
  assert.ok(frame.headYaw + frame.gaze.yaw < -.4);
  engine.setGazeTarget(null);
  const released = ticks(engine, 1);
  assert.ok(Math.abs(released.gaze.pitch - frame.gaze.pitch) < .12, 'release does not snap the iris down to the page');
  assert.ok(Math.abs(released.headPitch - frame.headPitch) < .09, 'release does not snap the head upright');
  const returned = ticks(engine, 150);
  assert.ok(returned.activityPose.read > .99 && returned.gaze.pitch > .20);
  assert.ok(Math.abs(returned.headYaw + returned.gaze.yaw) < .07);
  assert.ok(Math.abs(returned.armPitchL) > .3 && Math.abs(returned.tailShapeBlend - reading.tailShapeBlend) < .01);
});

test('a temporary fixation neither cancels travel nor restores a stale body target after the body changes', () => {
  const engine = createMotionEngine({ autoBlink: false, restYaw: 0, navigationWeights });
  const destination = [.8, .22, .55];
  const travel = { prompt: 'walk', spatialTarget: destination, gazeTarget: [-1, .6, .9] };
  engine.setIntent(travel);
  ticks(engine, 12);
  const oldRoot = engine.getState().frame.rootPosition;
  const distance = p => Math.hypot(...p.map((value, i) => value - destination[i]));
  engine.setGazeTarget([1.8, .8, 1.3]);
  const moving = ticks(engine, 70);
  assert.deepEqual(engine.getState().target, destination);
  assert.ok(distance(moving.rootPosition) < distance(oldRoot) - .12);
  const home = [0, 0, 0];
  engine.relocate(home);
  engine.setIntent({ prompt: 'eat', spatialTarget: home, gazeTarget: [-1.6, .55, 1.3] });
  const eating = ticks(engine, 150);
  assert.ok(eating.activityPose.eat > .99 && eating.headYaw + eating.gaze.yaw > .4,
    'the ongoing fixation overlays even a newly chosen activity');
  engine.setGazeTarget(null);
  const back = ticks(engine, 150);
  assert.ok(back.activityPose.eat > .99 && back.headYaw + back.gaze.yaw < -.4,
    'release reveals the new body target, not the old travel goal');
  engine.setGazeTarget([2, .6, 1]);
  engine.reset();
  engine.setIntent({ prompt: 'sit', spatialTarget: home });
  const reset = ticks(engine, 160);
  assert.ok(reset.activityPose.seated > .99 && Math.abs(reset.headYaw + reset.gaze.yaw) < .08);
});

