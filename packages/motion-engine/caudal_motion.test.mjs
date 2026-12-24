import test from 'node:test';
import assert from 'node:assert/strict';
import {createMotionEngine, createConstraintsLayer, POSE_DIM, tailSpan, TAIL_BONE_COUNT, TAIL_GROUND_Y, MAX_FLUKE_ROLL} from './index.mjs';
import {MAX_TAIL_TWIST_PER_BONE} from './constraints.mjs';

const DT = 1 / 60;

test('quiet, supported poses release the learned gait while one small tail intent remains visible', () => {
  for (const prompt of ['idle', 'sit', 'read']) {
    const e = createMotionEngine({ autoBlink: false, caudalRespiration:false });
    e.setIntent({ prompt, mood:'calm', spatialTarget:[0,0,0] });
    let f;
    for (let t=0;t<300;t++) f=e.step(DT);
    const abc=({x,y,z})=>[x,y,z];
    const prev=abc(f.tailBones.at(-1));
    let still=0;
    for (let i=0;i<600;i++) { f=e.step(DT);const tip=abc(f.tailBones.at(-1));still=Math.max(still,Math.hypot(...tip.map((v,k)=>v-prev[k]))); }
    assert.ok(still<.0001,prompt+' leaked gait: '+still);
    e.setTailIntent({lift:.008,extension:.003,curl:.010});
    for (let i=0;i<90;i++) f=e.step(DT);
    const active=abc(f.tailBones.at(-1));
    assert.ok(Math.hypot(...active.map((v,k)=>v-prev[k]))>.001,prompt+' suppressed explicit micro gesture');
    e.setTailIntent(null);
    for (let i=0;i<150;i++) f=e.step(DT);
    const returned=abc(f.tailBones.at(-1));
    assert.ok(Math.hypot(...returned.map((v,k)=>v-prev[k]))<.00015,prompt+' did not return to rest');
  }
});

// Freeze respiratory load in the explicit-target/rest controls above and below.
// Here the shipped body clock runs for a full minute under repeated life status.
test('respiratory shaft curvature follows the ribcage with relaxed intervals, independent of feet and lateral wag',()=>{
  const pair=[true,false].map(caudalRespiration=>createMotionEngine({autoBlink:false,caudalRespiration}));
  const samples=[];let floor=Infinity,still=0,neckMin=Infinity,neckMax=-Infinity;
  for(let t=0;t<3600;t++){
    if(t%120===0)for(const engine of pair)engine.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
    const [a,b]=pair.map(e=>e.step(DT));if(t<300)continue;
    assert.deepEqual(a.footContacts,b.footContacts);
    assert.deepEqual(a.rootPosition,b.rootPosition);
    assert.ok(Math.abs(a.tailAngles[3]-b.tailAngles[3])<.00001);
    assert.equal(a.secondary.breath,b.secondary.breath);
    const active=a.tailLocalPitch[2]-b.tailLocalPitch[2], tip=a.tailBones.at(-1),ctrl=b.tailBones.at(-1);
    const delta=Math.hypot(tip.y-ctrl.y,tip.z-ctrl.z);
    if(delta<.003)still++;
    neckMin=Math.min(neckMin,active);neckMax=Math.max(neckMax,active);
    floor=Math.min(floor,...a.tailBones.map(v=>v.y),a.flukeTips.L.y,a.flukeTips.R.y);
    samples.push(delta);
  }
  assert.ok(neckMax-neckMin>.022);
  assert.ok(Math.max(...samples)>.008&&Math.max(...samples)<.040);
  assert.ok(still>160,'deliberate quiet parts of the respiratory cycle');
  assert.ok(floor>=TAIL_GROUND_Y-1e-4);
});

test('7-bone whale tail: zero floor penetration and zero fluke axial flip over 1,500 aggressive ticks', () => {
  const engine = createMotionEngine();
  const stressPrompts = [
    '猛地向左转身摇尾巴 x:-1.2 z:0.2',
    '猛地向右转身疯狂晃尾 x:1.2 z:-0.2',
    '蹑手蹑脚凑过来蹲下偷看',
    '张嘴期待接住文件用力摇尾巴',
    '吞咽咀嚼鼓腮',
    '呛到剧烈咳嗽吐出来撤销',
    '犯困深深蜷缩趴下',
  ];

  let minBoneY = Infinity;
  let minFlukeY = Infinity;
  let maxAbsRoll = 0;
  let maxRollDelta = 0;
  let prevL = 0;
  let prevR = 0;
  const N = 1500;

  for (let t = 0; t < N; t++) {
    // Aggressive rapid reversal every 25 ticks (~0.4s)
    if (t % 25 === 0) {
      engine.setIntent(stressPrompts[(t / 25) % stressPrompts.length]);
    }
    const frame = engine.step(DT);
    assert.equal(frame.tailBones.length, TAIL_BONE_COUNT);
    assert.equal(frame.tailAngles.length, TAIL_BONE_COUNT);

    for (const bone of frame.tailBones) {
      assert.ok(Number.isFinite(bone.x) && Number.isFinite(bone.y) && Number.isFinite(bone.z));
      if (bone.y < minBoneY) minBoneY = bone.y;
      assert.ok(
        bone.y >= TAIL_GROUND_Y - 1e-4,
        `Tail bone ${bone.name} penetrated floor: y=${bone.y.toFixed(5)} < ${TAIL_GROUND_Y} at tick ${t}`,
      );
    }

    for (const side of ['L', 'R']) {
      const tip = frame.flukeTips[side];
      if (tip.y < minFlukeY) minFlukeY = tip.y;
      assert.ok(
        tip.y >= TAIL_GROUND_Y - 1e-4,
        `Fluke ${side} penetrated floor: y=${tip.y.toFixed(5)} < ${TAIL_GROUND_Y} at tick ${t}`,
      );
    }

    const rL = frame.flukeRollL;
    const rR = frame.flukeRollR;
    assert.ok(Number.isFinite(rL) && Number.isFinite(rR));
    maxAbsRoll = Math.max(maxAbsRoll, Math.abs(rL), Math.abs(rR));
    assert.ok(Math.abs(rL) <= MAX_FLUKE_ROLL + 1e-4, `Fluke L roll exceeded limit: ${rL}`);
    assert.ok(Math.abs(rR) <= MAX_FLUKE_ROLL + 1e-4, `Fluke R roll exceeded limit: ${rR}`);

    const dL = Math.abs(rL - prevL);
    const dR = Math.abs(rR - prevR);
    maxRollDelta = Math.max(maxRollDelta, dL, dR);
    assert.ok(dL < 0.12 && dR < 0.12, `Sudden fluke roll inversion: dL=${dL.toFixed(4)}, dR=${dR.toFixed(4)} at tick ${t}`);

    // Prevent large sign flip across zero in a single tick.
    if (prevL * rL < 0) assert.ok(dL < 0.08, `Fluke L snapped sign at tick ${t}: ${prevL} -> ${rL}`);
    if (prevR * rR < 0) assert.ok(dR < 0.08, `Fluke R snapped sign at tick ${t}: ${prevR} -> ${rR}`);

    prevL = rL;
    prevR = rR;
  }

  console.log(
    `[tail] N=${N}: minBoneY=${minBoneY.toFixed(4)} m, minFlukeY=${minFlukeY.toFixed(4)} m (floor=${TAIL_GROUND_Y}), ` +
    `max|flukeRoll|=${maxAbsRoll.toFixed(4)} rad, maxΔroll=${maxRollDelta.toFixed(4)} rad/tick`,
  );

  // Also explicitly force elevated floor contact (e.g. cushion surface y=0.14m) to verify projection.
  const cushionY = 0.14;
  const cushionEngine = createMotionEngine({ tailGroundY: cushionY });
  cushionEngine.setIntent('犯困深深蜷缩趴下');
  let touchedCushion = false;
  for (let t = 0; t < 180; t++) {
    const f = cushionEngine.step(DT);
    for (const bone of f.tailBones) {
      assert.ok(bone.y >= cushionY - 1e-4, `Cushion penetration on ${bone.name}: ${bone.y}`);
      if (Math.abs(bone.y - cushionY) < 0.002) touchedCushion = true;
    }
    assert.ok(f.flukeTips.L.y >= cushionY - 1e-4 && f.flukeTips.R.y >= cushionY - 1e-4);
    assert.ok(Math.abs(f.flukeRollL) <= MAX_FLUKE_ROLL + 1e-4 && Math.abs(f.flukeRollR) <= MAX_FLUKE_ROLL + 1e-4);
  }
  assert.ok(touchedCushion, 'Expected tail to contact elevated cushion floor plane');
});

test('tail curvature follows real turn and acceleration commands with causal segment lag and settling', () => {
  const constraints = createConstraintsLayer();
  const q = new Float32Array(POSE_DIM);
  const v = new Float32Array(POSE_DIM);
  // Zero phase and no wave command: only real changes in heading and
  // velocity drive this experiment.
  const frames = [];
  for (let tick = 0; tick < 160; tick++) {
    if (tick < 25) q[3] += 0.04;
    else if (tick < 65) q[3] -= 0.045;
    else if (tick < 80) q[3] += 0.04;
    frames.push(constraints.apply(q, v, 0, 0, 0, DT, false));
  }
  assert.ok(frames[14].tailAngles[0] < -0.2);
  assert.ok(Math.abs(frames[14].tailAngles[6]) < 0.02, 'distal tail starts later than the root');
  assert.ok(frames[60].tailAngles[0] > 0.2 && frames[60].tailAngles[6] < -0.08,
    'reversal produces opposite curvature along the same chain');
  assert.ok(frames.at(-1).tailAngles.every(yaw => Math.abs(yaw) < 0.03));
  for (const frame of frames) {
    assert.ok(frame.tailBones.every(bone => bone.y >= TAIL_GROUND_Y - 1e-6));
    assert.ok(frame.tailRoll.every(roll => Math.abs(roll) <= MAX_TAIL_TWIST_PER_BONE + 1e-6));
  }

  constraints.reset();
  q.fill(0);
  v.fill(0);
  const translation = Array.from({ length: 150 }, (_, tick) =>
    constraints.apply(q, v, 0, tick < 45 ? 0.5 : tick < 70 ? -0.5 : 0, 0, DT, false));
  assert.ok(translation[20].tailAngles[0] < -0.1 && Math.abs(translation[20].tailAngles[6]) < 0.015);
  assert.ok(translation[65].tailAngles[0] > 0.06 && translation[65].tailAngles[6] < -0.02);
  assert.ok(translation[95].tailAngles[0] < 0 && translation[95].tailAngles[3] > 0.04,
    'the stopping body leaves a damped rebound traveling down the tail');
  assert.ok(translation.at(-1).tailAngles.every(yaw => Math.abs(yaw) < 0.02));
});

test('tail strokes express activity on the policy phase without inventing an idle oscillator', () => {
  const run = (activity, advancePhase) => {
    const constraints = createConstraintsLayer();
    const q = new Float32Array(POSE_DIM);
    const v = new Float32Array(POSE_DIM);
    q[20] = 0.7;
    const tipX = [];
    for (let tick = 0; tick < 400; tick++) {
      const phase = advancePhase ? tick * 0.045 : 0;
      const f = constraints.apply(q, v, phase, 0, 0, DT, false, { tailActivity: activity });
      if (tick > 100) tipX.push(f.tailBones.at(-1).x);
      assert.ok(f.tailBones.every(bone => bone.y >= TAIL_GROUND_Y - 1e-6));
      assert.ok(Math.abs(f.flukeRollL) <= MAX_FLUKE_ROLL + 1e-6);
    }
    return Math.max(...tipX) - Math.min(...tipX);
  };
  const quietSpan = run(0.1, true);
  const expressiveSpan = run(0.95, true);
  assert.ok(quietSpan < 0.015);
  assert.ok(expressiveSpan > 0.12 && expressiveSpan > 8 * quietSpan);
  assert.ok(run(0.95, false) < 0.002);

  // The low-level diagnostic remains phase-conditioned; the real engine's
  // stationary affect is sustained in the face, not an indefinitely driven tail.
  const lateral = frame => {
    const { origin } = tailSpan(frame);
    const tip = frame.tailBones.at(-1);
    return (tip.x-origin[0])*Math.cos(frame.rootYaw)-(tip.z-origin[2])*Math.sin(frame.rootYaw);
  };
  const span = xs => Math.max(...xs)-Math.min(...xs);
  for (const [prompt,mood] of [['idle','calm'],['idle','cheerful'],['idle','playful'],['read','curious']]) {
    const engine=createMotionEngine({autoBlink:false});
    engine.setIntent({prompt,mood,spatialTarget:[0,0,0]});
    const samples=[],breath=[];
    for(let tick=0;tick<3600;tick++){
      // Match repeated desktop status polls, not synthetic one-time initialization.
      if(tick%120===0)engine.setIntent({prompt,mood,spatialTarget:[0,0,0]});
      const f=engine.step(DT);
      if(tick>=300){samples.push(lateral(f));breath.push(f.secondary.breath);}
    }
    assert.ok(span(samples)<.0001, prompt+' '+mood+' leaked stationary gait');
    assert.ok(span(breath)>.95);
  }

  const engine=createMotionEngine({autoBlink:false});
  engine.setIntent({prompt:'idle',mood:'cheerful',spatialTarget:[0,0,0]});
  for(let i=0;i<300;i++)engine.step(DT);
  const gesture=()=>engine.setIntent({prompt:'happy wag tail',mood:'happy',spatialTarget:[0,0,0]});
  gesture();
  const event=[],settled=[];
  for(let i=0;i<600;i++){
    if(i===180 || i===360)gesture(); // the same held action/status cannot rearm the event
    const f=engine.step(DT),x=lateral(f);
    if(i<180)event.push(x);else if(i>=240)settled.push(x);
  }
  assert.ok(span(event)>.15,'explicit happy gesture is visible');
  assert.ok(span(settled)<.0001,'gesture settles and duplicate intent does not repeat it');
  engine.setIntent({prompt:'idle',mood:'cheerful',spatialTarget:[0,0,0]});
  gesture(); // distinct action transition re-arms a finite gesture
  const another=Array.from({length:180},()=>lateral(engine.step(DT)));
  assert.ok(span(another)>.15 && Math.sign(another[50])!==Math.sign(event[50]));

});

test('independent tail intent extends, lifts, curls toward a point, retargets and releases continuously', () => {
  const engine = createMotionEngine({ autoBlink: false, caudalRespiration:false });
  engine.setIntent({ prompt: 'idle', spatialTarget: [0, 0, 0] });
  const run = ticks => {
    let frame = engine.getState().frame;
    for (let i = 0; i < ticks; i++) {
      const next = engine.step(DT);
      assert.ok(next.tailBones.every(bone => bone.y >= TAIL_GROUND_Y - 1e-6));
      assert.ok(next.tailRoll.every(roll => Math.abs(roll) <= MAX_TAIL_TWIST_PER_BONE + 1e-6));
      assert.ok(next.tailLocalPitch.every((pitch, index) => Math.abs(pitch - frame.tailLocalPitch[index]) < 0.10));
      frame = next;
    }
    return frame;
  };
  const rest = run(150);
  const { origin, length } = tailSpan(rest);
  const before = engine.getState();
  assert.equal(engine.setTailTarget([0, 1, 0]), false, 'tracking alone cannot grant a tail intent');
  engine.setTailIntent({ extension: 1 });
  assert.deepEqual(engine.getState().q, before.q);
  assert.deepEqual(engine.getState().v, before.v);
  assert.deepEqual(engine.getState().target, before.target);
  assert.equal(engine.getState().phase, before.phase);
  const extended = run(240);
  assert.ok(extended.tailPitch.every(pitch => Math.abs(pitch) < 0.025));
  const end = extended.tailBones.at(-1);
  assert.ok(Math.abs(Math.hypot(end.x - origin[0], end.y - origin[1], end.z - origin[2]) - length) < 0.02);
  engine.setTailIntent({ extension: 1, lift: 1 });
  const lifted = run(240);
  assert.ok(lifted.tailPitch.every(pitch => pitch > 0.85));
  assert.ok(lifted.tailBones.at(-1).y - end.y > 0.28);
  assert.ok(lifted.tailShapeBlend > 0.99);

  const target = [origin[0] + 0.2, origin[1] + 0.12, origin[2] - 0.2];
  const tipDistance = (frame, point) => {
    const tip = frame.tailBones.at(-1);
    return Math.hypot(tip.x - point[0], tip.y - point[1], tip.z - point[2]);
  };
  engine.setTailIntent({ target, curl: 0.55, lift: 0.45 });
  const curled = run(240);
  assert.ok(tipDistance(curled, target) < 0.13 && tipDistance(curled, target) < tipDistance(rest, target) * 0.5);
  assert.ok(curled.tailAngles.some(yaw => yaw < -0.1) && curled.tailAngles.some(yaw => yaw > 0.03));
  const newTarget = [origin[0] - 0.17, origin[1] + 0.11, origin[2] - 0.23];
  const prior = engine.getState();
  assert.equal(engine.setTailTarget(newTarget), true);
  assert.deepEqual(engine.getState().target, prior.target);
  assert.equal(engine.getState().phase, prior.phase);
  const retargeted = run(240);
  assert.ok(tipDistance(retargeted, newTarget) < 0.08);
  // A high curl aims the last several sections around the object, leaving
  // clearance at the center instead of aiming only the fluke endpoint there.
  const wrapCenter = [origin[0] + 0.18, origin[1] + 0.08, origin[2] - 0.19];
  engine.setTailIntent({ target: wrapCenter, curl: 1, lift: 0.3 });
  const wrapped = run(240);
  const radial = wrapped.tailBones.slice(-4).map(bone => [bone.x - wrapCenter[0], bone.y - wrapCenter[1], bone.z - wrapCenter[2]]);
  const radii = radial.map(vector => Math.hypot(...vector));
  assert.ok(radii.every(radius => radius > 0.035 && radius < 0.20));
  assert.ok(radii.at(-1) > 0.08, 'the wrapped end should leave a radius around the object');
  const dot = radial[0].reduce((sum, value, axis) => sum + value * radial.at(-1)[axis], 0);
  assert.ok(Math.acos(Math.max(-1, Math.min(1, dot / (radii[0] * radii.at(-1))))) > 0.9);
  for (let i = 1; i < wrapped.tailPitch.length; i++) {
    assert.ok(Math.abs(wrapped.tailPitch[i] - wrapped.tailPitch[i - 1]) < 0.45, 'the wrapping arc should distribute pitch across segments');
  }
  assert.equal(engine.setTailTarget(null), true);
  assert.equal(engine.getState().tail.target, undefined);
  engine.setTailIntent(null);
  const released = run(240);
  assert.ok(released.tailShapeBlend < 0.01);
  assert.ok(released.tailPitch.every((pitch, index) => Math.abs(pitch - rest.tailPitch[index]) < 0.05));
});

test('lift alone opens the tail and authorized projected targets receive a rounded arc with clearance', () => {
  const engine = createMotionEngine({ autoBlink: false, caudalRespiration:false });
  engine.setIntent({ prompt: 'idle', spatialTarget: [0, 0, 0] });
  const run = ticks => {
    let frame = engine.getState().frame;
    for (let tick = 0; tick < ticks; tick++) {
      const next = engine.step(DT);
      assert.ok(next.tailBones.every(bone => bone.y >= TAIL_GROUND_Y - 1e-6));
      assert.ok(next.tailPitch.every(pitch => Math.abs(pitch) <= 1.25 + 1e-6));
      assert.ok(next.tailLocalPitch.every((pitch, index) => Math.abs(pitch - frame.tailLocalPitch[index]) < 0.10));
      assert.ok(Math.abs(next.flukeRollL) <= MAX_FLUKE_ROLL + 1e-6);
      assert.ok(Math.abs(next.flukeRollR) <= MAX_FLUKE_ROLL + 1e-6);
      frame = next;
    }
    return frame;
  };
  const rest = run(150);
  const { origin } = tailSpan(rest);
  engine.setTailIntent({ lift: 0.75 });
  const lifted = run(180);
  assert.ok(lifted.tailPitch.every(pitch => pitch > 0.35));
  assert.ok(lifted.tailBones.at(-1).y - rest.tailBones.at(-1).y > 0.28);

  // A target slightly below the root used to trap both curl signs on
  // the same side of the object because the first guess crossed it.
  for (const curl of [-1,1]) {
    const target = [origin[0]+.19, origin[1]-.04, origin[2]-.15];
    engine.setTailIntent({ target, curl, wrapNormal: [0,0,1] });
    const arc = run(180).tailBones;
    assert.ok(arc.at(-1).x > target[0]);
    assert.ok(curl * (arc[3].y - target[1]) < -.05);
  }

  for (const [x, y, z, curl] of [[0.15, 0.06, -0.08, -1], [-0.15, 0.06, -0.08, 1], [0, 0.18, -0.08, 1]]) {
    const target = [origin[0] + x, origin[1] + y, origin[2] + z];
    engine.setTailIntent({ target, lift: 0.4, curl, wrapNormal: [0, 0, 1] });
    const wrapped = run(200);
    const radial = wrapped.tailBones.map(bone => [bone.x - target[0], bone.y - target[1]]);
    const angles = radial.map(([x, y]) => Math.atan2(y, x));
    const increments = angles.slice(1).map((angle, i) => Math.atan2(Math.sin(angle - angles[i]), Math.cos(angle - angles[i])));
    assert.ok(increments.every(angle => angle * curl > 0.08 && Math.abs(angle) < 1.05));
    assert.ok(Math.abs(increments.reduce((sum, angle) => sum + angle, 0)) > 2.3);
    for (let index = 1; index < radial.length; index++) {
      const a = radial[index - 1], b = radial[index];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / Math.max(dx * dx + dy * dy, 1e-8)));
      assert.ok(Math.hypot(a[0] + dx * t, a[1] + dy * t) > 0.048, 'segments also leave clearance in the projection');
    }
    assert.ok(wrapped.tailBones.slice(-3).every(bone => Math.abs(bone.z - target[2]) < 0.10));
  }
  engine.setTailTarget(null);
  assert.equal(engine.getState().tail.target, undefined);
  engine.setTailIntent(null);
  const released = run(240);
  assert.ok(released.tailShapeBlend < 0.01);
  assert.ok(released.tailPitch.every((pitch, index) => Math.abs(pitch - rest.tailPitch[index]) < 0.05));
});
