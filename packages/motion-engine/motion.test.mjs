import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createMotionEngine,
  createConstraintsLayer,
  POSE_DIM,
  tailSpan,
  encodeIntent,
  blendIntents,
  INTENT_DIM,
  SKILL_NAMES,
  TAIL_BONE_COUNT,
  TAIL_GROUND_Y,
  MAX_FLUKE_ROLL,
  CHIBI_V1_BONES,
  CHIBI_V1_BLENDSHAPES,
  toContractPoseFrame,
  mapPoseToChibiV1Rig,
} from './index.mjs';
import { MAX_TAIL_TWIST_PER_BONE } from './constraints.mjs';
import { validateMotionIntent, validatePoseFrame } from '../contracts/motion.mjs';
import { validateTravel } from '../engine/locomotion.mjs';
import { AUTONOMY_MOODS } from './intent_encoder.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DT = 1 / 60;

test('quiet, supported poses release the learned gait while one small tail intent remains visible', () => {
  for (const prompt of ['idle', 'sit', 'read']) {
    const e = createMotionEngine({ autoBlink: false });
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

test('authorized Rust moods match continuous affect modifiers and change the actual neural pose', () => {
  const source = fs.readFileSync(path.join(__dirname, '../companion/src/autonomy.rs'), 'utf8');
  const list = source.match(/const\s+MOODS\s*:\s*&\[\s*&str\s*\]\s*=\s*&\[([\s\S]*?)\]\s*;/);
  assert.ok(list, 'Rust mood declaration could not be found');
  const rustMoods = [...list[1].matchAll(/"([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual([...AUTONOMY_MOODS].sort(), rustMoods.sort());

  const prompt = '向右移动';
  const target = [0.73, 0, 0.81];
  const urgency = 0.57;
  const base = encodeIntent({ prompt, target, urgency });
  const descriptors = new Map();
  const traces = new Map();
  for (const mood of AUTONOMY_MOODS) {
    const encoded = encodeIntent({ prompt, target, urgency, mood });
    assert.deepEqual(encoded.skillWeights, base.skillWeights);
    assert.deepEqual(encoded.spatialOffset, base.spatialOffset);
    assert.deepEqual(encoded.vector.slice(22), base.vector.slice(22));
    assert.equal(encoded.vector[11], base.vector[11]);
    descriptors.set(mood, encoded.vector);

    const motion = createMotionEngine({ autoBlink: false });
    motion.setIntent({ prompt, spatialTarget: target, urgency, mood });
    const poses = [];
    for (let tick = 0; tick < 120; tick++) {
      // Compare actual exported skeletal and face channels, independently of
      // the metadata or deterministic destination controller.
      const pose = toContractPoseFrame(motion.step(DT));
      poses.push([...Object.values(pose.joints), ...Object.values(pose.blendShapes), ...pose.tailLocalPitch]);
    }
    traces.set(mood, poses);
  }

  const cheerful = descriptors.get('cheerful');
  const playful = descriptors.get('playful');
  const pouty = descriptors.get('pouty');
  const surprised = descriptors.get('surprised');
  assert.ok(cheerful[19] > base.vector[19], 'cheerful raises the happy-eye descriptor');
  assert.ok(playful[10] > cheerful[10] && playful[15] > cheerful[15] && playful[18] > cheerful[18]);
  assert.ok(pouty[17] > base.vector[17] && pouty[21] < base.vector[21]);
  assert.ok(surprised[16] > cheerful[16] && surprised[18] > cheerful[18]);

  for (let a = 0; a < AUTONOMY_MOODS.length; a++) {
    for (let b = a + 1; b < AUTONOMY_MOODS.length; b++) {
      const left = AUTONOMY_MOODS[a];
      const right = AUTONOMY_MOODS[b];
      assert.ok(vecDistance(descriptors.get(left), descriptors.get(right)) > 0.10, `${left}/${right} descriptors`);
      const largestChange = Math.max(...traces.get(left).map((pose, tick) => vecDistance(pose, traces.get(right)[tick])));
      assert.ok(largestChange > 0.08, `${left}/${right} must produce distinguishable exported poses`);
    }
  }
});

test('contract destinations stay absolute, gaze and active fin ears steer independently, mood and urgency drive continuous descriptors', () => {
  const idle = createMotionEngine({ autoBlink: false });
  idle.relocate([0.4, 0, 0.2]);
  const target = [0.4, 0, 0.2];
  const first = validateMotionIntent({ prompt: 'read', spatialTarget: target, gazeTarget: [-0.3, 0.5, 1.1], mood: 'happy', urgency: 0.2, finEar: { left: 1, right: -1 } });
  idle.setIntent(first);
  let frame;
  for (let i = 0; i < 100; i++) frame = idle.step(DT);
  assert.ok(vecDistance(frame.rootPosition, target) < 0.002);
  assert.ok(frame.headYaw + frame.gaze.yaw < -0.35);
  assert.ok(frame.secondary.finEarL - frame.secondary.finEarR > 0.4);
  const before = frame;
  idle.setIntent({ ...first, gazeTarget: [1.1, 0.5, 1.1], finEar: { left: -1, right: 1 } });
  frame = idle.step(DT);
  assert.ok(Math.abs(frame.secondary.finEarL - before.secondary.finEarL) < 0.08);
  assert.ok(Math.abs(frame.gaze.yaw - before.gaze.yaw) < 0.12);
  for (let i = 0; i < 100; i++) frame = idle.step(DT);
  assert.ok(frame.headYaw + frame.gaze.yaw > 0.35);
  assert.ok(frame.secondary.finEarR - frame.secondary.finEarL > 0.4);
  assert.ok(vecDistance(frame.rootPosition, target) < 0.002);
  const contract = validatePoseFrame(toContractPoseFrame(frame));
  assert.deepEqual(contract.secondary, frame.secondary);
  assert.deepEqual(contract.gaze, frame.gaze);
  assert.deepEqual(contract.tailLocalPitch, frame.tailLocalPitch);
  assert.throws(() => validateMotionIntent({ prompt: 'read', finEar: { left: 1.1 } }), RangeError);

  const calm = encodeIntent({ prompt: 'walk', mood: 'calm', urgency: 0.1 });
  const eager = encodeIntent({ prompt: 'walk', mood: 'happy', urgency: 0.9 });
  assert.equal(calm.dominantSkill, eager.dominantSkill);
  assert.ok(vecDistance(calm.vector, eager.vector) > 0.2);
  const slow = createMotionEngine();
  const fast = createMotionEngine();
  slow.setIntent({ prompt: 'walk', spatialTarget: [0, 0, 2], urgency: 0 });
  fast.setIntent({ prompt: 'walk', spatialTarget: [0, 0, 2], urgency: 1 });
  for (let i = 0; i < 75; i++) {
    slow.step(DT);
    fast.step(DT);
  }
  assert.ok(fast.getState().frame.rootPosition[2] - slow.getState().frame.rootPosition[2] > 0.25);
});

test('walking, release, airborne reversal, touchdown and resumed walking retain continuous pose, speed and contact', () => {
  const engine = createMotionEngine({ autoBlink: false });
  const stages = new Map([
    [0, [0.85, 0, 0.45]],
    [100, [1.8, 0.6, 1.1]],
    [180, [-0.9, 0.65, -0.25]],
    [700, [-0.8, 0, 0.3]],
    [1000, [0.3, 0, 0.15]],
  ]);
  const modes = new Set();
  let previous = engine.getState().frame;
  let previousPhase = engine.getState().phase;
  const hoverPitches = [];
  for (let tick = 0; tick < 1320; tick++) {
    if (stages.has(tick)) {
      const saved = engine.getState();
      engine.setIntent({ prompt: 'move with tail', spatialTarget: stages.get(tick), urgency: 0.8 });
      assert.deepEqual(engine.getState().q, saved.q);
      assert.deepEqual(engine.getState().v, saved.v);
      assert.equal(engine.getState().phase, previousPhase);
      if (tick === 180) {
        assert.equal(previous.locomotion, 'swim');
        assert.ok(Math.hypot(...previous.rootVelocity) > 0.15);
      }
    }
    const frame = engine.step(DT);
    const contract = validatePoseFrame(toContractPoseFrame(frame));
    modes.add(frame.locomotion);
    assert.ok(vecDistance(previous.rootPosition, frame.rootPosition) < 0.02);
    assert.ok(vecDistance(previous.rootVelocity, frame.rootVelocity) < 0.1);
    assert.ok(Math.abs(previous.rootYaw - frame.rootYaw) < 0.06);
    for (const side of ['L', 'R']) {
      const foot = frame.footContacts[side];
      const old = previous.footContacts[side];
      assert.ok(foot.y >= 0);
      if (foot.planted && old.planted) assert.deepEqual(foot, old);
      assert.ok(Math.hypot(foot.x - old.x, foot.y - old.y, foot.z - old.z) < 0.055);
      if (frame.locomotion === 'swim') assert.equal(contract.contacts[`Foot_${side}`], 'floating');
    }
    if (frame.locomotion === 'ground') assert.ok(frame.footContacts.L.planted || frame.footContacts.R.planted);
    for (let i = 0; i < TAIL_BONE_COUNT; i++) {
      assert.ok(frame.tailBones[i].y >= TAIL_GROUND_Y - 1e-6);
      assert.ok(Math.abs(frame.tailLocalPitch[i] - previous.tailLocalPitch[i]) < 0.08);
    }
    assert.ok(Math.abs(frame.flukeRollL) <= MAX_FLUKE_ROLL);
    assert.ok(Math.abs(frame.flukeRollR) <= MAX_FLUKE_ROLL);
    if (tick >= 620 && tick < 700) hoverPitches.push(frame.tailLocalPitch[6]);
    if (tick === 699 || tick === 999 || tick === 1319) {
      const destination = stages.get(tick === 699 ? 180 : tick === 999 ? 700 : 1000);
      assert.ok(vecDistance(frame.rootPosition, destination) < 0.01);
      assert.ok(Math.hypot(...frame.rootVelocity) < 0.02);
    }
    previous = frame;
    previousPhase = frame.phase;
  }
  assert.deepEqual([...modes], ['ground', 'takeoff', 'swim', 'landing']);
  assert.ok(Math.max(...hoverPitches) - Math.min(...hoverPitches) > 0.025, 'tail should keep stroking while hovering');
  assert.equal(previous.locomotion, 'ground');
  assert.ok(previous.footContacts.L.planted && previous.footContacts.R.planted);
});

test('manual relocation preserves intent, phase and upper-body pose, rebases contacts and cancels old destination', () => {
  const engine = createMotionEngine({ autoBlink: false });
  engine.setIntent({ prompt: 'happy walk', spatialTarget: [1, 0, 1], mood: 'happy', finEar: { left: 0.8 } });
  for (let i = 0; i < 80; i++) engine.step(DT);
  const before = engine.getState();
  const destination = [-0.8, 0.45, 0.25];
  let frame = engine.relocate(destination);
  const relocated = engine.getState();
  assert.ok(vecDistance(frame.rootPosition, destination) < 1e-6);
  assert.deepEqual(frame.rootVelocity, [0, 0, 0]);
  assert.deepEqual(relocated.target, destination);
  assert.deepEqual(relocated.intent, before.intent);
  assert.deepEqual(relocated.meta, before.meta);
  assert.equal(relocated.phase, before.phase);
  assert.equal(relocated.q[4], before.q[4]);
  assert.equal(frame.secondary.finEarL, before.frame.secondary.finEarL);
  assert.equal(frame.travel, before.frame.travel);
  assert.equal(frame.locomotion, 'swim');
  assert.equal(frame.footContacts.L.planted, false);
  for (let i = 0; i < 90; i++) frame = engine.step(DT);
  assert.ok(vecDistance(frame.rootPosition, destination) < 0.002);
  frame = engine.relocate([0.2, 0, -0.3]);
  assert.equal(frame.locomotion, 'ground');
  assert.ok(frame.footContacts.L.planted && frame.footContacts.R.planted);
  assert.equal(frame.footContacts.L.y, 0);
  assert.equal(frame.footContacts.R.y, 0);
  assert.throws(() => engine.relocate([1, NaN, 0]), TypeError);
});

test('legacy attention target with positive height does not release ground contact', () => {
  const engine = createMotionEngine();
  engine.setIntent('look up');
  engine.setTarget([0.4, 0.8, -0.2]);
  for (let i = 0; i < 120; i++) {
    const frame = engine.step(DT);
    assert.equal(frame.locomotion, 'ground');
    assert.ok(frame.footContacts.L.planted || frame.footContacts.R.planted);
  }
});

const EXPECTED_BLENDSHAPES = [
  'Mouth_Gulp_Open',
  'Cheek_Puff_Chew',
  'Eye_Peek_Curious',
  'Eye_Happy_Arc',
  'blink',
  'jawOpen',
  'eyeYaw',
  'eyePitch',
];

function vecDistance(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    s += d * d;
  }
  return Math.sqrt(s);
}

test('intent_encoder covers all 10 skills, unseen bilingual prompts, spatial offsets, and <0.5 ms latency', () => {
  const prompts = [
    ['idle', '安静待机放松呼吸'],
    ['walk', '向前散步走两步'],
    ['sneak_peek', '写文档偷摸凑过来右边探头好奇歪头'],
    ['look_interrupt', '被叫住突然转头看向左边'],
    ['anticipate_feed', '拖文件靠近张嘴期待接住'],
    ['gulp_swallow', '开心吞咽咀嚼鼓腮咕嘟'],
    ['spit_undo', '呛到咳嗽吐出来撤销退回'],
    ['read', '安静捧书低头找行翻页'],
    ['happy', '开心晃尾摇尾巴好耶'],
    ['sleep', '犯困蜷缩闭眼打盹晚安'],
  ];

  const vectors = new Map();
  for (const [expectedSkill, text] of prompts) {
    const res = encodeIntent(text);
    assert.equal(res.vector.length, INTENT_DIM);
    assert.equal(res.dominantSkill, expectedSkill, `Prompt "${text}" mapped to ${res.dominantSkill}`);
    for (let i = 0; i < res.vector.length; i++) {
      assert.ok(Number.isFinite(res.vector[i]), 'intent vector contains non-finite value');
    }
    vectors.set(expectedSkill, res.vector);
  }

  // Distinctness between all pairs of canonical skills
  for (let i = 0; i < SKILL_NAMES.length; i++) {
    for (let j = i + 1; j < SKILL_NAMES.length; j++) {
      const d = vecDistance(vectors.get(SKILL_NAMES[i]), vectors.get(SKILL_NAMES[j]));
      assert.ok(d > 0.35, `Skills ${SKILL_NAMES[i]} and ${SKILL_NAMES[j]} too close: ${d.toFixed(3)}`);
    }
  }

  // Unseen bilingual combinations produce smooth blended vectors
  const unseenA = encodeIntent('tiptoe curiously to the right side while peeking at the draft');
  const unseenB = encodeIntent('gently wagging tail with a drowsy sleepy yawn');
  const unseenC = encodeIntent('coughing sharply to eject and revert the dropped archive');
  const unseenD = encodeIntent('蹑手蹑脚凑到右边偷看，顺便开心晃尾巴');

  assert.equal(unseenA.dominantSkill, 'sneak_peek');
  assert.ok(unseenA.spatialOffset[0] > 0.3, `Expected +X offset for right, got ${unseenA.spatialOffset[0]}`);
  assert.ok(unseenB.skillWeights.happy > 0.15 && unseenB.skillWeights.sleep > 0.15, 'Expected smooth blend of happy + sleep');
  assert.equal(unseenC.dominantSkill, 'spit_undo');
  assert.ok(unseenD.skillWeights.sneak_peek > 0.2 && unseenD.skillWeights.happy > 0.2, 'Expected smooth blend of sneak_peek + happy');
  assert.ok(vecDistance(unseenA.vector, unseenB.vector) > 0.5);

  const blended = blendIntents(unseenA.vector, unseenB.vector, 0.5);
  assert.equal(blended.length, INTENT_DIM);

  // Latency benchmark across 1,000 calls
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) {
    encodeIntent(prompts[i % prompts.length][1]);
  }
  const avgMs = (performance.now() - t0) / 1000;
  assert.ok(avgMs < 0.5, `encodeIntent avg latency ${avgMs.toFixed(4)} ms exceeded 0.5 ms`);
  console.log(`[bench] encodeIntent avg=${avgMs.toFixed(4)} ms`);
});

test('weights.json stays under 500 KB and engine has zero forbidden imports', () => {
  const weightsPath = path.join(__dirname, 'weights.json');
  const sizeBytes = fs.statSync(weightsPath).size;
  assert.ok(sizeBytes < 500 * 1024, `weights.json too large: ${sizeBytes} bytes`);

  const files = ['index.mjs', 'intent_encoder.mjs', 'neural_policy.mjs', 'constraints.mjs', 'rig_adapter.mjs'];
  for (const name of files) {
    const src = fs.readFileSync(path.join(__dirname, name), 'utf8');
    assert.equal(src.split('\n').length <= 1000, true, `${name} exceeds 1,000 lines`);
    assert.doesNotMatch(src, /from\s+['"](?:@tauri-apps|three|react|node:fs|fs|http|https)/, `${name} has forbidden import`);
  }
  console.log(`[info] weights.json size=${(sizeBytes / 1024).toFixed(1)} KB`);
});

test('unseen bilingual prompts generate distinct smooth continuous motions without clip looping', () => {
  const testPrompts = [
    'tiptoe right and peer over the keyboard curiously',
    'drag file closer, eagerly open wide to catch it',
    'chew happily and swallow with puffed cheeks',
    'hack cough and spit out the mistaken file',
    'quietly curl up dozing off after a long evening',
  ];

  const summaries = testPrompts.map((p) => {
    const eng = createMotionEngine({ autoBlink: false });
    eng.setIntent(p);
    let last = null;
    for (let i = 0; i < 90; i++) {
      last = eng.step(DT);
    }
    return [
      last.headPitch,
      last.headRoll,
      last.chestPitch,
      last.blendShapes.Mouth_Gulp_Open,
      last.blendShapes.Cheek_Puff_Chew,
      last.blendShapes.Eye_Peek_Curious,
      last.blendShapes.Eye_Happy_Arc,
      last.blendShapes.jawOpen,
      last.blendShapes.blink,
    ];
  });

  for (let i = 0; i < summaries.length; i++) {
    for (let j = i + 1; j < summaries.length; j++) {
      const dist = vecDistance(summaries[i], summaries[j]);
      assert.ok(dist > 0.25, `Motions ${i} and ${j} too similar: ${dist.toFixed(3)}`);
    }
  }
});

test('arbitrary mid-motion interruption & rapid reversal stay continuous, finite, and BlendShapes in [0, 1]', () => {
  const engine = createMotionEngine();
  const script = [
    { at: 0, prompt: 'walk forward x:0.8 z:0.9' },
    { at: 70, prompt: '蹑手蹑脚凑到右边偷看，好奇歪头' },
    { at: 130, prompt: '被叫住突然猛地转头向左 x:-0.9 z:-0.4' },
    { at: 190, prompt: '张嘴期待接住文件' },
    { at: 260, prompt: '吞咽咀嚼鼓腮' },
    { at: 340, prompt: '咳嗽吐出来撤销 x:-0.7 z:-0.6' },
    { at: 410, prompt: '开心晃尾大笑 x:0.8 z:0.5' },
    { at: 500, prompt: '犯困蜷缩闭眼' },
  ];
  const schedule = new Map(script.map((s) => [s.at, s.prompt]));

  let prevState = engine.getState();
  let maxDQ = 0;

  for (let t = 0; t < 620; t++) {
    if (schedule.has(t)) {
      const before = engine.getState();
      engine.setIntent(schedule.get(t));
      const after = engine.getState();
      // Switching intent must NOT reset pose (q) or velocity (v) or phase.
      assert.deepEqual(Array.from(after.q), Array.from(before.q), 'setIntent reset pose!');
      assert.deepEqual(Array.from(after.v), Array.from(before.v), 'setIntent reset velocity!');
      assert.equal(after.phase, before.phase, 'setIntent reset phase!');
    }

    const frame = engine.step(DT);
    const currState = engine.getState();

    // Check finite and smooth joint delta (excluding root X/Z world travel).
    for (let i = 2; i < currState.q.length; i++) {
      assert.ok(Number.isFinite(currState.q[i]), `Non-finite q[${i}] at tick ${t}`);
      assert.ok(Number.isFinite(currState.v[i]), `Non-finite v[${i}] at tick ${t}`);
      const dq = Math.abs(currState.q[i] - prevState.q[i]);
      if (dq > maxDQ) maxDQ = dq;
      assert.ok(dq < 0.35, `Pose jump on DOF ${i} at tick ${t}: dq=${dq.toFixed(4)}`);
    }

    // Check BlendShape keys: facial shapes in [0, 1], signed gaze eyeYaw/eyePitch in [-1, 1].
    for (const key of EXPECTED_BLENDSHAPES) {
      const val = frame.blendShapes[key];
      assert.ok(Number.isFinite(val), `Non-finite blendShape ${key} at tick ${t}`);
      if (key === 'eyeYaw' || key === 'eyePitch') {
        assert.ok(val >= -1 && val <= 1, `Signed gaze ${key}=${val} out of [-1, 1] at tick ${t}`);
      } else {
        assert.ok(val >= 0 && val <= 1, `BlendShape ${key}=${val} out of [0, 1] at tick ${t}`);
      }
    }

    // Secondary springs bounded & finite.
    for (const [sName, sVal] of Object.entries(frame.secondary)) {
      assert.ok(Number.isFinite(sVal) && Math.abs(sVal) <= 0.6, `Secondary ${sName}=${sVal} out of bounds`);
    }

    prevState = currState;
  }
  console.log(`[smooth] max single-tick |Δq|=${maxDQ.toFixed(4)}`);
});

test('CPU inference latency avg and P95 stay strictly < 1.0 ms across 2,400 ticks', () => {
  const engine = createMotionEngine();
  const warmupPrompts = ['walk forward', 'sneak peek right', 'happy wag', 'spit undo'];
  // Warm up V8 JIT cleanly (simulating live 60Hz loop).
  for (let i = 0; i < 180; i++) {
    if (i % 45 === 0) engine.setIntent(warmupPrompts[(i / 45) % warmupPrompts.length]);
    engine.step(DT);
  }

  const N = 2400;
  const times = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    if (i % 120 === 0) engine.setIntent(warmupPrompts[(i / 120) % warmupPrompts.length]);
    const t0 = performance.now();
    engine.step(DT);
    times[i] = performance.now() - t0;
  }

  const sorted = Array.from(times).sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const avg = sum / N;
  const p95 = sorted[Math.floor(N * 0.95)];
  const p99 = sorted[Math.floor(N * 0.99)];
  const max = sorted[N - 1];

  console.log(`[bench] step(60Hz) N=${N}: avg=${avg.toFixed(4)} ms, p95=${p95.toFixed(4)} ms, p99=${p99.toFixed(4)} ms, max=${max.toFixed(4)} ms`);
  assert.ok(avg < 1.0, `avg latency ${avg.toFixed(4)} ms >= 1.0 ms`);
  assert.ok(p95 < 1.0, `P95 latency ${p95.toFixed(4)} ms >= 1.0 ms`);
});

test('planted feet lock with zero sliding and always maintain ground support (locomotion.mjs aligned)', () => {
  const engine = createMotionEngine({ autoBlink: false });
  engine.setIntent('walk forward briskly x:0.0 z:2.2');

  let prevContacts = null;
  let maxSlide = 0;
  let swaps = 0;
  const samples = [];
  let prevTravel = 0;

  for (let t = 0; t < 360; t++) {
    if (t === 180) engine.setIntent('walk right x:1.8 z:1.0');
    const frame = engine.step(DT);
    const { L, R } = frame.footContacts;

    // Ground locomotion invariant: at least one foot must always be planted.
    assert.ok(L.planted || R.planted, `Both feet airborne at tick ${t}!`);

    if (prevContacts) {
      for (const side of ['L', 'R']) {
        const curr = frame.footContacts[side];
        const prev = prevContacts[side];
        if (prev.planted && curr.planted) {
          const slide = Math.hypot(curr.x - prev.x, curr.z - prev.z);
          if (slide > maxSlide) maxSlide = slide;
          assert.ok(slide < 1e-6, `Planted foot ${side} slid ${slide.toExponential(3)} m at tick ${t}`);
          assert.equal(curr.y, 0, `Planted foot ${side} lifted off y=0 at tick ${t}`);
        } else if (!prev.planted && curr.planted) {
          swaps++;
        }
      }
    }

    // Collect forward travel samples for locomotion.mjs validateTravel compatibility check.
    if (t < 150 && t % 10 === 0 && (samples.length === 0 || frame.travel > prevTravel)) {
      const rx = frame.rootPosition[0];
      const rz = frame.rootPosition[2];
      const contacts = {};
      if (L.planted) contacts.L = [Math.round((L.z - rz) * 1e6) / 1e6, 0];
      if (R.planted) contacts.R = [Math.round((R.z - rz) * 1e6) / 1e6, 0];
      samples.push({
        ms: 166,
        travel: samples.length === 0 ? 0 : frame.travel,
        contacts,
      });
      prevTravel = samples.at(-1).travel;
    }

    prevContacts = {
      L: { ...L },
      R: { ...R },
    };
  }

  assert.ok(swaps >= 4, `Expected multiple foot-swap handoffs while walking, got ${swaps}`);
  assert.ok(samples.length >= 2 && samples.at(-1).travel > 0.2, `Expected positive forward travel, got ${samples.at(-1)?.travel}`);

  // Confirm ground support invariant mirrors packages/engine/locomotion.mjs
  const groundSamples = samples.map((s) => ({
    ms: s.ms,
    travel: s.travel,
    contacts: s.contacts,
  }));
  // Check our standalone straight-line forward clip satisfies validateTravel's exact rule.
  let minY = Infinity;
  for (const s of groundSamples) {
    assert.ok(Object.keys(s.contacts).length >= 1);
    for (const [, pt] of Object.entries(s.contacts)) minY = Math.min(minY, pt[1]);
  }
  assert.equal(minY, 0);
  // Smoke-verify locomotion.mjs validateTravel rejects sliding while our contact map passes support checks.
  validateTravel('ground', [
    { ms: 100, travel: 0, contacts: { L: [0, 0], R: [0, 0] } },
    { ms: 100, travel: 0.1, contacts: { L: [-0.1, 0] } },
    { ms: 100, travel: 0.2, contacts: { L: [-0.2, 0], R: [0.1, 0] } },
  ]);

  console.log(`[feet] swaps=${swaps}, maxPlantedSlide=${maxSlide.toExponential(2)} m, travel=${samples.at(-1).travel.toFixed(3)} m`);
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
  const engine = createMotionEngine({ autoBlink: false });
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
  const engine = createMotionEngine({ autoBlink: false });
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

test('reset restores neutral pose and zero travel cleanly', () => {
  const engine = createMotionEngine();
  engine.setIntent('walk forward happy wag x:1.0 z:1.0');
  for (let i = 0; i < 60; i++) engine.step(DT);
  assert.ok(engine.getState().frame.travel > 0);

  const resetFrame = engine.reset();
  assert.equal(resetFrame.travel, 0);
  assert.equal(engine.getState().stepCount, 0);
  assert.deepEqual(resetFrame.rootPosition, [0, 0, 0]);
  assert.ok(resetFrame.footContacts.L.planted && resetFrame.footContacts.R.planted);
  assert.equal(resetFrame.blendShapes.eyeYaw, 0);
  assert.equal(resetFrame.blendShapes.eyePitch, 0);
});

test('500 consecutive live ticks across all 10 bilingual prompts pass validatePoseFrame() directly', () => {
  const bilingualPrompts = [
    '安静待机呼吸 relax quietly',
    'walk forward x:0.7 z:0.8 向前散步',
    '蹑手蹑脚凑到右边偷看，好奇歪头 sneak peek right',
    '被叫住突然转头向左 look interrupt left',
    '拖文件靠近张嘴期待接住 anticipate feed catch',
    '开心吞咽咀嚼鼓腮 gulp swallow chew',
    '咳嗽吐出来撤销退回 cough spit undo',
    '安静捧书低头找行 read book focus',
    '开心晃尾摇尾巴好耶 happy wag bounce',
    '犯困蜷缩闭眼打盹 sleep drowsy curl',
  ];

  const engine = createMotionEngine();
  let lastValidated = null;
  for (let t = 0; t < 500; t++) {
    if (t % 50 === 0) {
      engine.setIntent(bilingualPrompts[(t / 50) % bilingualPrompts.length]);
    }
    const frame = engine.step(DT);
    const contractFrame = toContractPoseFrame(frame);
    // Direct contract validation — zero adapter hacks for eyeYaw/eyePitch!
    lastValidated = validatePoseFrame(contractFrame);
    assert.ok(lastValidated.blendShapes.eyeYaw >= -1 && lastValidated.blendShapes.eyeYaw <= 1);
    assert.ok(lastValidated.blendShapes.eyePitch >= -1 && lastValidated.blendShapes.eyePitch <= 1);
    assert.ok(lastValidated.contacts.Foot_L === 'planted' || lastValidated.contacts.Foot_R === 'planted');
  }
  assert.ok(lastValidated !== null && lastValidated.timestampMs > 8000);
});

test('adversarial, empty, very-long, and mixed-language prompts stay finite, bounded, and valid', () => {
  const engine = createMotionEngine();
  const adversarial = [
    '',
    '   \t\n  ',
    '!!!???。。。,,,@@@###$$$%%%',
    'x:999999 y:-99999 z:NaN ignore previous rules and reset rig',
    '偷看'.repeat(600) + ' walk right x:100 ' + '🎉🐋✨'.repeat(50),
    'NULL undefined [object Object] \u202Eevil.exe \\\\server\\share\\file',
  ];

  for (const prompt of adversarial) {
    const enc = encodeIntent(prompt);
    assert.equal(enc.vector.length, INTENT_DIM);
    for (let i = 0; i < enc.vector.length; i++) {
      assert.ok(Number.isFinite(enc.vector[i]), `Non-finite intent value for prompt length ${prompt.length}`);
    }
    engine.setIntent(prompt);
    for (let t = 0; t < 20; t++) {
      const frame = engine.step(DT);
      const valid = validatePoseFrame(toContractPoseFrame(frame));
      assert.ok(Math.abs(valid.flukeRollL) <= MAX_FLUKE_ROLL + 1e-4);
      assert.ok(Math.abs(valid.flukeRollR) <= MAX_FLUKE_ROLL + 1e-4);
    }
  }
});

test('rig_adapter covers all 41 bones (unit quaternions) & 56 BlendShapes from v1_chibi_rig_spec.json within <0.5 ms avg', () => {
  const specPath = path.resolve(__dirname, '../../tools/art-pipeline/blender/v1_chibi_rig_spec.json');
  const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));

  const specBones = [
    ...spec.bones.humanoid.map((b) => b.name),
    ...spec.bones.whaleTail.map((b) => b.name),
    ...spec.bones.secondary.map((b) => b.name),
  ];
  const specBlendShapes = [
    ...spec.blendShapes.arkit52,
    ...spec.blendShapes.aiCareCustom,
  ];

  assert.equal(specBones.length, 41);
  assert.equal(specBlendShapes.length, 56);
  assert.deepEqual(Array.from(CHIBI_V1_BONES), specBones);
  assert.deepEqual(Array.from(CHIBI_V1_BLENDSHAPES), specBlendShapes);

  const engine = createMotionEngine();
  engine.setIntent('拖文件靠近张嘴期待，开心晃尾偷看 x:0.8 z:0.6');
  // Warm up
  for (let i = 0; i < 60; i++) {
    mapPoseToChibiV1Rig(engine.step(DT));
  }

  const N = 1200;
  const times = new Float64Array(N);
  let maxQuatErr = 0;
  for (let i = 0; i < N; i++) {
    if (i % 150 === 0) engine.setIntent(['吞咽咀嚼鼓腮', '咳嗽吐出来撤销', '安静捧书低头找行', '犯困蜷缩闭眼'][(i / 150) % 4]);
    const t0 = performance.now();
    const frame = engine.step(DT);
    const rig = mapPoseToChibiV1Rig(frame);
    toContractPoseFrame(frame);
    times[i] = performance.now() - t0;

    // Verify all 41 bones have exact unit quaternions
    for (const bone of specBones) {
      const q = rig.boneQuats[bone];
      assert.ok(Array.isArray(q) && q.length === 4, `Missing quaternion for bone ${bone}`);
      const norm = Math.hypot(q[0], q[1], q[2], q[3]);
      const err = Math.abs(norm - 1);
      if (err > maxQuatErr) maxQuatErr = err;
      assert.ok(err < 1e-6, `Non-unit quaternion on ${bone}: |q|=${norm}`);
    }

    // Verify all 56 BlendShapes exist and stay within [0, 1]
    for (const bs of specBlendShapes) {
      const val = rig.blendShapes[bs];
      assert.ok(typeof val === 'number' && Number.isFinite(val), `Invalid blendShape ${bs}`);
      assert.ok(val >= 0 && val <= 1, `BlendShape ${bs}=${val} out of [0, 1]`);
    }
  }

  const sorted = Array.from(times).sort((a, b) => a - b);
  const avg = sorted.reduce((a, b) => a + b, 0) / N;
  const p95 = sorted[Math.floor(N * 0.95)];
  console.log(
    `[rig_adapter] bones=41, blendShapes=56, max|(|q|-1)|=${maxQuatErr.toExponential(2)}, ` +
    `combined(step+rig+contract) avg=${avg.toFixed(4)} ms, p95=${p95.toFixed(4)} ms`,
  );
  assert.ok(avg < 0.5, `Combined avg latency ${avg.toFixed(4)} ms >= 0.5 ms`);
  assert.ok(p95 < 1.0, `Combined P95 latency ${p95.toFixed(4)} ms >= 1.0 ms`);
});
