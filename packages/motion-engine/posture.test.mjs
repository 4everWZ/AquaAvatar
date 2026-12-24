import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMotionEngine } from './index.mjs';
import { toContractPoseFrame } from './rig_adapter.mjs';
import { validatePoseFrame } from '../contracts/motion.mjs';

const weights = new URL('../../.local/models/navigation-policy.json', import.meta.url);
const navigationWeights = fs.existsSync(weights) ? JSON.parse(fs.readFileSync(weights)) : undefined;

// A forward-only navigator makes body-frame regressions portable. Local trials also run trained weights.
function walkingNavigators() {
  const zeros = n => Array(n).fill(0);
  const forwardOnly = {version:1, architecture:'navigation_mlp', hiddenDim:1,
    W1:zeros(18), b1:[0], W2:[0], b2:[0], W3:zeros(10), b3:[.35,...zeros(9)], outScale:Array(10).fill(1)};
  return navigationWeights ? [forwardOnly,navigationWeights] : [forwardOnly];
}

test('ground travel forgets a replaced waypoint before it affects the pose', () => {
  for (const navigator of walkingNavigators()) {
    const trace = (cancelledX, liveX) => {
      const engine = createMotionEngine({navigationWeights:navigator, autoBlink:false, restYaw:0});
      engine.setIntent({prompt:'walk forward', spatialTarget:[cancelledX,0,1]});
      engine.setTarget([liveX,0,1.2]);
      return Array.from({length:120}, (_,t) => {
        if (t===55) engine.setGazeTarget([-.9,.8,.3]);
        if (t===80) engine.setGazeTarget(null);
        const f=engine.step(1/60);
        return [f.headYaw,f.chestYaw,f.gaze.yaw,f.gaze.pitch,...f.rootPosition];
      });
    };
    const right = trace(-.9,.6);
    assert.deepEqual(right,trace(.9,.6),'an unexecuted waypoint has no residual head or chest cue');
    const left = trace(-.9,-.6);
    assert.ok(right.some((r,t)=>Math.abs(r[0]-left[t][0])>.02),'the live waypoint still changes the head cue');
    assert.ok(right.at(-1)[4]>.05 && left.at(-1)[4]<-.05,'the live goal still steers navigation');
  }
});

test('rotating an aligned floor walk does not turn the face toward a room axis', () => {
  const rad = Math.PI/180;
  for (const navigator of walkingNavigators()) {
    const means = [[0,0,0],[-85,-.3,.2],[109,.1,-.08]].map(([degrees,x,z]) => {
      const yaw=degrees*rad, engine=createMotionEngine({navigationWeights:navigator,autoBlink:false,restYaw:yaw});
      engine.relocate([x,0,z]);
      engine.setIntent({prompt:'idle',spatialTarget:[x,0,z]});
      for (let t=0;t<160;t++) engine.step(1/60);
      engine.setIntent({prompt:'walk forward',spatialTarget:[x+2.3*Math.sin(yaw),0,z+2.3*Math.cos(yaw)]});
      let head=0,chest=0,count=0;
      for (let t=0;t<140;t++) {
        const f=engine.step(1/60);
        if (t>=75) { head+=f.headYaw; chest+=f.chestYaw; count++; }
      }
      return [head/count,chest/count];
    });
    for (const j of [0,1]) {
      const angles=means.map(row=>row[j]);
      assert.ok(Math.max(...angles)-Math.min(...angles)<2*rad,'stable local head and chest cues rotate with the route');
    }
  }
});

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

test('Mature page target yields to explicit gaze, revokes and leaves Q unchanged',()=>{
  const point=[.01,.24,.38],home=[0,0,0],intent=prompt=>({prompt,spatialTarget:home});
  const e=createMotionEngine({autoBlink:false,restYaw:0}),q=createMotionEngine({autoBlink:false,restYaw:0});
  e.setIntent(intent('idle'));e.setReadingPageTarget(point,'mature');
  assert(Math.abs(ticks(e,120).headPitch)<.1,'no page without read owner');
  e.setIntent(intent('read'));ticks(e,130);q.setIntent(intent('read'));ticks(q,130);
  assert.equal(q.setReadingPageTarget(point,'chibi'),false);
  const qHead=ticks(q,90).headPitch;
  const control=createMotionEngine({autoBlink:false,restYaw:0});control.setIntent(intent('read'));ticks(control,130);
  assert.equal(qHead,ticks(control,90).headPitch,'Q never acquires page target');
  assert.equal(e.setReadingPageTarget(point,'mature'),true);
  const page=ticks(e,90);
  assert(page.activityPose.read>.99&&page.headPitch>.34&&Math.abs(page.gaze.pitch)<.01);
  e.setGazeTarget([.16,.65,.38]);const lift=ticks(e,20);
  assert(page.headPitch-lift.headPitch>.15&&lift.headYaw>.04,'external cue takes existing priority');
  e.setGazeTarget(null);const back=ticks(e,90);
  assert(Math.abs(back.headPitch-page.headPitch)<.025,'released cue returns to current page');
  // Current book plan withdrawn while raw read weights are still one.
  e.setReadingPageTarget(null,'mature');const noBook=ticks(e,90);
  assert(noBook.activityPose.read>.99&&Math.abs(noBook.headPitch)<.08);
  e.setReadingPageTarget(point,'mature');ticks(e,90);e.step(1/60,null,{footHeld:true});
  assert(Math.abs(ticks(e,90).headPitch)<.08,'exclusive foot owner revokes page without replay');
  e.setReadingPageTarget(point,'mature');ticks(e,90);
  assert.equal(e.setReadingPageTarget(point,'chibi'),false);
  assert(Math.abs(ticks(e,90).headPitch)<.08,'changed form cannot replay page');
  e.setReadingPageTarget(point,'mature');let previous=ticks(e,90),max=0;
  e.setIntent(intent('idle'));
  for(let i=0;i<90;i++){const f=e.step(1/60);max=Math.max(max,Math.abs(f.headPitch-previous.headPitch));previous=f;}
  assert(max<.045&&previous.activityPose.read<.001&&Math.abs(previous.headPitch)<.06,'read exit retires head through bounded solver');
});
