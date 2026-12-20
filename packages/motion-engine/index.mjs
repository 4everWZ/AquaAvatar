// Public API for Aqua's lightweight real-time neural skeletal motion engine.
// Zero dependency on Tauri, Rust, Three.js, or external ML libraries.
// World convention: meters, Y-up, Z-forward, bottom-center anchor.

import { encodeIntent, blendIntents, getSkillPrototypeVector, INTENT_DIM, SKILL_NAMES, SKILL_PROTOTYPES } from './intent_encoder.mjs';
import { createNeuralPolicy, POSE_DIM, POSE_NAMES, BLENDSHAPE_START } from './neural_policy.mjs';
import {
  createConstraintsLayer,
  JOINT_LIMITS,
  TAIL_BONE_COUNT,
  TAIL_GROUND_Y,
  MAX_FLUKE_ROLL,
} from './constraints.mjs';
import {
  CHIBI_V1_BONES,
  CHIBI_V1_ARKIT52,
  CHIBI_V1_AI_CARE_BLENDSHAPES,
  CHIBI_V1_BLENDSHAPES,
  eulerToQuat,
  toContractPoseFrame,
  mapPoseToChibiV1Rig,
} from './rig_adapter.mjs';

export {
  encodeIntent,
  blendIntents,
  getSkillPrototypeVector,
  INTENT_DIM,
  SKILL_NAMES,
  SKILL_PROTOTYPES,
  createNeuralPolicy,
  POSE_DIM,
  POSE_NAMES,
  createConstraintsLayer,
  JOINT_LIMITS,
  TAIL_BONE_COUNT,
  TAIL_GROUND_Y,
  MAX_FLUKE_ROLL,
  CHIBI_V1_BONES,
  CHIBI_V1_ARKIT52,
  CHIBI_V1_AI_CARE_BLENDSHAPES,
  CHIBI_V1_BLENDSHAPES,
  eulerToQuat,
  toContractPoseFrame,
  mapPoseToChibiV1Rig,
};

const DEFAULT_DT = 1 / 60;
const MIN_DT = 1 / 240;
const MAX_DT = 1 / 20;
const TWO_PI = Math.PI * 2;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Create a continuous 60Hz real-time neural motion engine instance.
 *
 * @param {object} [options]
 * @param {object} [options.weights] Custom policy weights JSON (defaults to trained weights.json).
 * @param {number} [options.tailGroundY] Whale-tail floor plane height in meters (default 0.025).
 * @param {number} [options.intentSmoothMs] Exponential intent blending time constant in ms (default 95).
 * @param {boolean} [options.autoBlink] Enable autonomous natural blink overlay (default true).
 */
export function createMotionEngine(options = {}) {
  const policy = createNeuralPolicy(options.weights);
  const constraints = createConstraintsLayer({
    tailGroundY: options.tailGroundY,
    maxFlukeRoll: options.maxFlukeRoll,
  });
  const intentSmoothSec = Math.max(0.01, (options.intentSmoothMs ?? 95) / 1000);
  const autoBlink = options.autoBlink ?? true;

  const q = new Float32Array(POSE_DIM);
  const v = new Float32Array(POSE_DIM);
  let phase = 0;

  const initialIntent = encodeIntent('idle');
  const activeIntent = new Float32Array(initialIntent.vector);
  const targetIntent = new Float32Array(initialIntent.vector);
  let currentMeta = {
    prompt: 'idle',
    dominantSkill: initialIntent.dominantSkill,
    mood: initialIntent.mood,
    confidence: initialIntent.confidence,
    skillWeights: initialIntent.skillWeights,
  };

  let targetX = 0;
  let targetY = 0;
  let targetZ = 0;
  let lastFrame = null;
  let stepCount = 0;
  let timestampMs = 0;

  function initNeutralPose() {
    q.fill(0);
    v.fill(0);
    q[16] = 0.06; // kneeBendL neutral slight soften
    q[17] = 0.06; // kneeBendR
    q[BLENDSHAPE_START + 6] = 0.5; // eyeYawNorm center
    q[BLENDSHAPE_START + 7] = 0.5; // eyePitchNorm center
    phase = 0;
    targetX = 0;
    targetY = 0;
    targetZ = 0;
    activeIntent.set(initialIntent.vector);
    targetIntent.set(initialIntent.vector);
    currentMeta = {
      prompt: 'idle',
      dominantSkill: initialIntent.dominantSkill,
      mood: initialIntent.mood,
      confidence: initialIntent.confidence,
      skillWeights: initialIntent.skillWeights,
    };
    constraints.reset(0, 0, 0);
    timestampMs = 0;
    lastFrame = constraints.apply(q, v, phase, 0, 0, DEFAULT_DT, false);
    lastFrame.timestampMs = timestampMs;
    stepCount = 0;
  }

  /**
   * Update the active motion intent from a natural-language prompt (ZH or EN),
   * an object `{ prompt, skillHint, target }`, or a raw 36-D Float32Array vector.
   * NEVER resets `(q, v, phase)` — smoothly blends from the current pose & velocity.
   */
  function setIntent(input, opts = {}) {
    let encoded;
    if (input instanceof Float32Array && input.length === INTENT_DIM) {
      encoded = {
        vector: input,
        dominantSkill: opts.skillHint ?? 'custom',
        mood: opts.mood ?? 'custom',
        confidence: 1,
        skillWeights: {},
        spatialOffset: [0, 0, 0],
      };
    } else {
      encoded = encodeIntent(input, { target: opts.target, skillHint: opts.skillHint });
    }

    targetIntent.set(encoded.vector);
    if (opts.instant === true) {
      activeIntent.set(encoded.vector);
    }

    // Spatial target updates relative to current root position unless absolute:true
    const [dx, dy, dz] = encoded.spatialOffset;
    if (opts.target && opts.absolute === true) {
      targetX = Array.isArray(opts.target) ? (opts.target[0] ?? q[0]) : (opts.target.x ?? q[0]);
      targetY = Array.isArray(opts.target) ? (opts.target[1] ?? 0) : (opts.target.y ?? 0);
      targetZ = Array.isArray(opts.target) ? (opts.target[2] ?? q[1]) : (opts.target.z ?? q[1]);
    } else if (dx !== 0 || dy !== 0 || dz !== 0 || opts.target) {
      targetX = clamp(q[0] + dx, -3.5, 3.5);
      targetY = clamp(dy, -1.0, 1.0);
      targetZ = clamp(q[1] + dz, -3.5, 3.5);
    } else {
      // No new spatial offset specified: settle around current location.
      targetX = q[0];
      targetY = 0;
      targetZ = q[1];
    }

    const promptText = typeof input === 'string'
      ? input
      : (input && typeof input.prompt === 'string' ? input.prompt : currentMeta.prompt);
    currentMeta = {
      prompt: promptText,
      dominantSkill: encoded.dominantSkill,
      mood: encoded.mood,
      confidence: encoded.confidence,
      skillWeights: encoded.skillWeights,
    };

    return currentMeta;
  }

  /**
   * Update only the spatial target (meters, Y-up, Z-forward) without changing intent.
   */
  function setTarget(target) {
    if (Array.isArray(target)) {
      if (Number.isFinite(target[0])) targetX = clamp(target[0], -3.5, 3.5);
      if (Number.isFinite(target[1])) targetY = clamp(target[1], -1.0, 1.0);
      if (Number.isFinite(target[2])) targetZ = clamp(target[2], -3.5, 3.5);
    } else if (target && typeof target === 'object') {
      if (Number.isFinite(target.x)) targetX = clamp(target.x, -3.5, 3.5);
      if (Number.isFinite(target.y)) targetY = clamp(target.y, -1.0, 1.0);
      if (Number.isFinite(target.z)) targetZ = clamp(target.z, -3.5, 3.5);
    }
  }

  /**
   * Advance the continuous motion controller by `dt` seconds (default 1/60s).
   * Returns a Blender/Three.js-ready PoseFrame object.
   */
  function step(dtInput = DEFAULT_DT) {
    const dt = clamp(Number.isFinite(dtInput) ? dtInput : DEFAULT_DT, MIN_DT, MAX_DT);

    // 1. Exponentially blend activeIntent -> targetIntent (smooth mid-motion switching).
    const blendAlpha = 1 - Math.exp(-dt / intentSmoothSec);
    for (let i = 0; i < INTENT_DIM; i++) {
      activeIntent[i] += (targetIntent[i] - activeIntent[i]) * blendAlpha;
    }

    // 2. Policy forward pass (Phase-Conditioned FiLM Residual MLP).
    const relX = targetX - q[0];
    const relZ = targetZ - q[1];
    const pred = policy.forward(q, v, phase, activeIntent, relX, targetY, relZ);

    // 3. Semi-implicit Euler integration from current (q, v, phase).
    const accel = pred.accel;
    for (let i = 2; i < POSE_DIM; i++) {
      const nextV = clamp(v[i] + accel[i] * dt, -JOINT_LIMITS[i][2], JOINT_LIMITS[i][2]);
      v[i] = nextV;
      q[i] += nextV * dt;
    }
    phase = (phase + pred.omega * dt) % TWO_PI;
    if (phase < 0) phase += TWO_PI;

    // 4. Deterministic safety & secondary physics constraint layer.
    timestampMs += dt * 1000;
    const frame = constraints.apply(q, v, phase, pred.rootVelX, pred.rootVelZ, dt, autoBlink);
    frame.timestampMs = timestampMs;
    lastFrame = frame;
    stepCount++;
    return frame;
  }

  function getState() {
    return {
      q: new Float32Array(q),
      v: new Float32Array(v),
      phase,
      target: [targetX, targetY, targetZ],
      intent: new Float32Array(activeIntent),
      meta: { ...currentMeta },
      stepCount,
      frame: lastFrame,
    };
  }

  function reset() {
    initNeutralPose();
    return lastFrame;
  }

  initNeutralPose();

  return Object.freeze({
    step,
    setIntent,
    setTarget,
    getState,
    reset,
    metadata: policy.metadata,
  });
}
