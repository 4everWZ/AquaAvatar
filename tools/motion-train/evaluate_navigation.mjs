/**
 * Closed-loop navigation acceptance against the actual local trained network.
 * Run the locked trainer first; missing weights intentionally fail this probe.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMotionEngine, toContractPoseFrame, TAIL_GROUND_Y, MAX_FLUKE_ROLL } from '../../packages/motion-engine/index.mjs';
import { validatePoseFrame } from '../../packages/contracts/motion.mjs';

const weightsPath = new URL('../../.local/models/navigation-policy.json', import.meta.url);
const navigationWeights = JSON.parse(fs.readFileSync(weightsPath, 'utf8'));
const DT = 1 / 60;
const engine = (options = {}) => createMotionEngine({ navigationWeights, autoBlink: false, ...options });
const norm = values => Math.hypot(...values);
const distance = (a, b) => norm(a.map((x, i) => x - b[i]));
const round = value => Number(value.toFixed(6));
const measures = {
  maxSettledError: 0, maxSettledSpeed: 0, maxSettlingSeconds: 0,
  maxRootStep: 0, maxVelocityStep: 0, maxFootStep: 0, maxSupportReach: 0,
  maxPlantedSlide: 0, meanInferenceMs: 0,
};
let inferenceCount = 0;
let inferenceMs = 0;

function checkFrame(frame, previous) {
  const contract = validatePoseFrame(toContractPoseFrame(frame));
  assert.equal(frame.navigation.source, 'neural');
  measures.maxRootStep = Math.max(measures.maxRootStep, distance(frame.rootPosition, previous.rootPosition));
  measures.maxVelocityStep = Math.max(measures.maxVelocityStep, distance(frame.rootVelocity, previous.rootVelocity));
  assert.ok(distance(frame.rootPosition, previous.rootPosition) < .02);
  assert.ok(distance(frame.rootVelocity, previous.rootVelocity) < .20); // includes gravity during running flight
  for (const side of ['L', 'R']) {
    const foot = frame.footContacts[side];
    const old = previous.footContacts[side];
    const step = Math.hypot(foot.x - old.x, foot.y - old.y, foot.z - old.z);
    measures.maxFootStep = Math.max(measures.maxFootStep, step);
    assert.ok(foot.y >= 0);
    assert.ok(step < .055);
    if (foot.planted && old.planted) {
      measures.maxPlantedSlide = Math.max(measures.maxPlantedSlide, step);
      assert.deepEqual(foot, old);
    }
    if (foot.planted) {
      const offset = side === 'L' ? -.062 : .062;
      const hip = [
        frame.rootPosition[0] + offset * Math.cos(frame.rootYaw),
        frame.rootPosition[1] + .28,
        frame.rootPosition[2] - offset * Math.sin(frame.rootYaw),
      ];
      const reach = distance(hip, [foot.x, foot.y, foot.z]);
      measures.maxSupportReach = Math.max(measures.maxSupportReach, reach);
      assert.ok(reach <= .29, `Planted foot exceeds modeled leg length: ${reach}`);
    }
    if (frame.locomotion === 'swim') assert.equal(contract.contacts[`Foot_${side}`], 'floating');
  }
  if (frame.locomotion === 'ground') assert.ok(frame.footContacts.L.planted || frame.footContacts.R.planted);
  if (frame.locomotion === 'run') assert.ok(!frame.footContacts.L.planted && !frame.footContacts.R.planted);
  assert.ok(frame.tailBones.every(b => b.y >= TAIL_GROUND_Y - 1e-6));
  assert.ok(Math.abs(frame.flukeRollL) <= MAX_FLUKE_ROLL && Math.abs(frame.flukeRollR) <= MAX_FLUKE_ROLL);
}

// Seed independent of training and single-observation holdout. Each episode
// starts with a different position, two mid-travel target changes and urgency.
let seed = 27191;
function random() {
  seed = (1664525 * seed + 1013904223) >>> 0;
  return seed / 4294967296;
}
const episodes = 42;
for (let ep = 0; ep < episodes; ep++) {
  const motion = engine();
  motion.relocate([(random() - .5) * 2, ep % 3 === 0 ? random() * .7 : 0, (random() - .5) * 2]);
  const goals = Array.from({ length: 3 }, (_, i) => [
    (random() - .5) * 2.8, (ep + i) % 3 === 0 ? random() * .9 : 0, (random() - .5) * 2.8,
  ]);
  const urgency = random();
  let previous = motion.getState().frame;
  let goal;
  let settled = false;
  for (let tick = 0; tick < 1800; tick++) {
    if (tick === 0 || tick === 80 || tick === 173) {
      goal = goals[tick === 0 ? 0 : tick === 80 ? 1 : 2];
      const before = motion.getState();
      motion.setIntent({ prompt: 'move', spatialTarget: goal, urgency });
      assert.deepEqual(motion.getState().q, before.q);
      assert.deepEqual(motion.getState().v, before.v);
      assert.equal(motion.getState().phase, before.phase);
    }
    const start = performance.now();
    const frame = motion.step(DT);
    inferenceMs += performance.now() - start;
    inferenceCount++;
    checkFrame(frame, previous);
    const error = distance(goal, frame.rootPosition);
    const speed = norm(frame.rootVelocity);
    if (tick > 173 && error < .0017 && speed < .012 && (goal[1] > 0 || frame.locomotion === 'ground')) {
      measures.maxSettledError = Math.max(measures.maxSettledError, error);
      measures.maxSettledSpeed = Math.max(measures.maxSettledSpeed, speed);
      measures.maxSettlingSeconds = Math.max(measures.maxSettlingSeconds, (tick - 173) * DT);
      settled = true;
      break;
    }
    previous = frame;
  }
  assert.ok(settled, `Held-out episode ${ep} did not settle.`);
}
measures.meanInferenceMs = inferenceMs / inferenceCount;

// Compare high-energy locomotion to a walk on the same unseen destination.
// Flight is a measured loss of both supports, with gravity integrated from
// the inherited vertical velocity for consecutive flight frames.
function gait(urgency) {
  const motion = engine();
  const goal = [.13, 0, 3.0];
  motion.setIntent({ prompt: 'move briskly', spatialTarget: goal, urgency });
  let previous = motion.getState().frame;
  let flightFrames = 0, currentFlight = 0, longestFlight = 0, ballisticFrames = 0;
  let peakSpeed = 0, peakLift = 0, peakOmega = 0;
  for (let tick = 0; tick < 1200; tick++) {
    const frame = motion.step(DT);
    checkFrame(frame, previous);
    if (frame.locomotion === 'run') {
      flightFrames++;
      currentFlight++;
      longestFlight = Math.max(longestFlight, currentFlight);
      if (previous.locomotion === 'run') {
        assert.ok(Math.abs(frame.rootVelocity[1] - previous.rootVelocity[1] + 9.81 * DT) < .002);
        ballisticFrames++;
      }
    } else currentFlight = 0;
    peakSpeed = Math.max(peakSpeed, Math.hypot(frame.rootVelocity[0], frame.rootVelocity[2]));
    peakLift = Math.max(peakLift, frame.footContacts.L.y, frame.footContacts.R.y);
    peakOmega = Math.max(peakOmega, frame.navigation.omega);
    previous = frame;
  }
  assert.ok(distance(previous.rootPosition, goal) < .002 && norm(previous.rootVelocity) < .005);
  assert.equal(previous.locomotion, 'ground');
  return { flightFrames, longestFlight, ballisticFrames, peakSpeed, peakLift, peakOmega,
    finalError: distance(previous.rootPosition, goal) };
}
const walk = gait(.15);
const run = gait(1);
assert.equal(walk.flightFrames, 0);
assert.ok(run.flightFrames > 0 && run.longestFlight <= 6 && run.ballisticFrames > 0);
assert.ok(run.peakSpeed > walk.peakSpeed * 1.6 && run.peakLift > walk.peakLift * 1.3);
assert.ok(run.peakOmega > walk.peakOmega * 1.3);

// The identical goal against the active network, the head ablation and the
// clean-checkout fallback. The ablation leaves the existing body policy and
// physical constraints intact and generates no target-aligned drive.
const ablationGoal = [.83, .51, -.49];
function ablation(options) {
  const motion = engine(options);
  motion.setIntent({ prompt: 'swim', spatialTarget: ablationGoal, urgency: .72 });
  let frame;
  for (let i = 0; i < 720; i++) frame = motion.step(DT);
  return { source: frame.navigation.source, travel: frame.travel,
    error: distance(frame.rootPosition, ablationGoal), speed: norm(frame.rootVelocity) };
}
const active = ablation({});
const disabled = ablation({ navigationPolicyEnabled: false });
const fallback = ablation({ navigationWeights: undefined });
assert.equal(active.source, 'neural');
assert.equal(disabled.source, 'ablated');
assert.equal(fallback.source, 'fallback');
assert.ok(active.error < .002 && active.speed < .005);
assert.equal(disabled.travel, 0);
assert.ok(disabled.error > 1);
assert.ok(fallback.error < .002);

console.log(JSON.stringify({
  training: navigationWeights.metrics,
  heldOut: { episodes, frames: inferenceCount, ...Object.fromEntries(
    Object.entries(measures).map(([name, value]) => [name, round(value)])) },
  walk, run, ablation: { active, disabled, fallback },
}, null, 2));
