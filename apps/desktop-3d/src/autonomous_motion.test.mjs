import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMotionEngine } from '../../../packages/motion-engine/index.mjs';
import { createNavigation, toRoot } from './navigation.mjs';
import { followLife, toGaze } from './autonomous_motion.mjs';
import { projectTailTarget } from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import { tailSpan } from '../../../packages/motion-engine/tail_control.mjs';
import { createTailAttention } from './tail_attention.mjs';
import { validateMotionIntent } from '../../../packages/contracts/motion.mjs';

test('native tail leases do not renew, restore stale snapshots, or replay after touch', () => {
  const calls=[];
  const t=createTailAttention({setTailIntent:v=>calls.push(v),setTailTarget:()=>{}});
  const intent={pointer:false,seconds:2,lift:.008,extension:.003,curl:.010};
  const lease=(id,wall=100000,extra={})=>({id,until:102,wall,private:true,...extra});
  t.apply(intent,0,0,lease(1));
  assert.equal(calls.length,1);
  t.apply(intent,0,1500,lease(1,101500));
  t.tick(2001);
  assert.equal(calls.at(-1),null);
  const after=calls.length;
  t.apply(intent,0,2100,lease(1,101900)); // even an apparently younger delayed frame is spent
  t.restore(2200);
  assert.equal(calls.length,after);
  t.apply(intent,0,2300,lease(2,100000,{until:104,interrupted:true}));
  t.apply(intent,0,2400,lease(2,100000,{until:104}));
  assert.equal(calls.length,after);
  t.apply(intent,0,2500,lease(3,100000,{until:105}));
  assert.ok(calls.at(-1));
  t.interruptPrivate();
  assert.equal(calls.at(-1),null);
  const interrupted=calls.length;
  t.apply(intent,0,2600,lease(3,100000,{until:105}));
  assert.equal(calls.length,interrupted);
  t.apply(intent,0,2700,lease(4,100000,{until:105,private:false}));
  const userTail=calls.length;
  t.interruptPrivate();
  assert.equal(calls.length,userTail); // do not disrupt deliberate tail controls
  t.apply(null,0,2800);
  t.apply(intent,0,2900,lease(4,100000,{until:105,private:false}));
  assert.equal(calls.at(-1),null);
});

test('pointer presence cannot authorize a tail or revive a stale reply', () => {
  const calls = [];
  const tracker = createTailAttention({
    setTailTarget: point => calls.push(point),
    setTailIntent: intent => calls.push(intent),
  });
  const span = { origin: [0,0,0], length: 1 };
  const intent = { pointer: true, seconds: 4, lift: .3, curl: 1, extension: .2 };
  const enter = start => {
    tracker.sample([.4,0,0], span, start);
    tracker.sample([.4,0,0], span, start + 400);
  };
  enter(0);
  const first = tracker.observe();
  assert.equal(first.cue, 'nearby');
  assert.deepEqual(calls, []);
  tracker.clear();
  enter(500);
  tracker.apply(intent, first.revision, 905);
  tracker.apply(intent, tracker.observe().revision, 910);
  assert.equal(tracker.observe().cue, null);
  assert.deepEqual(calls, []);
  tracker.apply(null, tracker.observe().revision, 920);
  tracker.apply(intent, tracker.observe().revision, 1000);
  assert.deepEqual(calls.at(-1).wrapNormal, [0,0,1]);
  tracker.sample([.6,0,0], span, 1200);
  assert.deepEqual(calls.at(-1), [.6,0,0]);
  tracker.sample([1.2,0,0], span, 1300);
  assert.equal(calls.at(-1), null);
  enter(1400);
  tracker.apply(intent, tracker.observe().revision, 1900);
  assert.equal(calls.at(-1), null);
  tracker.apply({ ...intent, pointer: false }, tracker.observe().revision, 2000);
  tracker.clear();
  assert.ok(calls.at(-1));
  tracker.tick(6000);
  assert.equal(calls.at(-1), null);
});

test('wrap plane is a unit vector with no degenerate direction', () => {
  const parse = wrapNormal => validateMotionIntent({ prompt:'idle', tail:{ wrapNormal } }).tail.wrapNormal;
  assert.deepEqual(parse([0,0,2]), [0,0,1]);
  assert.throws(() => parse([0,0,0]));
  assert.throws(() => parse([0,1,NaN]));
});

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
  const sideView = { origin: [-.2,0,0], pelvis: [0,0,0], length: 1 };
  assert.equal(projectTailTarget([.52,.22], camera, sideView, virtual), null);
  assert.equal(projectTailTarget([.73,.53], camera, sideView, virtual), null);
  assert.ok(projectTailTarget([.21,.53], camera, sideView, virtual));
  assert.ok(engine.setTailTarget(null));
  engine.setTailIntent(null);
  assert.equal(engine.setTailTarget([0,0,0]), false);
  assert.deepEqual(engine.getState().target, state.target);
  assert.deepEqual(engine.getState().q, state.q);
});

test('looking at a destination at window height does not bow the neck toward the feet', () => {
  const engine = createMotionEngine();
  const start = [.35, 1], end = [.82, 1];
  engine.relocate(toRoot(start));
  engine.setIntent({ prompt: 'walk', spatialTarget: toRoot(end), gazeTarget: toGaze(end) });
  let frame;
  for (let i = 0; i < 360; i++) {
    frame = engine.step(1/60);
    assert.ok(Math.abs(frame.headPitch) < .21);
  }
  assert.ok(Math.abs(frame.headYaw) < .06);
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
    intent: { prompt: 'swim', urgency: .76, gazeTarget: toGaze(first.motion.gaze), mood: 'happy' },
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
  assert.deepEqual(calls[1].intent.gazeTarget, toGaze(second.motion.gaze));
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
  assert.deepEqual(calls, [[[.5, 1], { prompt: 'walk', urgency: .2 }, 'travel']]);
});

test('60 seconds of genuine pass-through samples produces no settled affordance or tail motion',()=>{
  const calls=[];const t=createTailAttention({setTailTarget:p=>calls.push(p),setTailIntent:i=>calls.push(i)});
  const span={origin:[0,0,0],length:1};let visits=0,passing=0;
  for(let n=0;n<50;n++){
    let seen=false;const start=n*1200,duration=300+(n%8)*50;
    for(let k=0;k<1200;k+=50){
      const x=k<=duration?-.94+1.88*k/duration:1.3;
      t.sample([x,0,0],span,start+k);t.tick(start+k);
      const cue=t.observe().cue;
      if(cue==='passing'){passing++;seen=true;}
      assert.ok(cue===null||cue==='passing');
    }
    if(seen)visits++;
  }
  assert.equal(visits,50);assert.deepEqual(calls,[]);
  console.log(`50 continuously moving visits, 60 seconds, ${passing} passing samples, 0 settled, 0 engine calls`);
  for(const x of [.55,.9]){
    const start=60_000+(x===.55?0:2000);
    for(let k=0;k<=400;k+=50)t.sample([x-.3+.3*k/400,0,0],span,start+k);
    assert.equal(t.observe().cue,'passing');
    for(let k=450;k<=800;k+=50)t.sample([x,0,0],span,start+k);
    const observed=t.observe();assert.equal(observed.cue,x<.79?'nearby':'at_reach');
    t.clear();t.sample([x,0,0],span,start+1000);t.sample([x,0,0],span,start+1400);
    assert.notEqual(t.observe().revision,observed.revision);
    const intent={lift:.1,extension:.1,curl:.2,pointer:true,seconds:2};
    const lease={id:x===.55?1:2,until:104,wall:100000};
    t.apply(intent,observed.revision,start+1410,lease);
    t.apply(intent,t.observe().revision,start+1415,lease);
    assert.deepEqual(calls,[],'a reply from a departed visit must not attach to the new visit');
    t.apply(null,t.observe().revision,start+1420);t.clear();
  }
});
