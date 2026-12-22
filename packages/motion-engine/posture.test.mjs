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
