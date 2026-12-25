import {createGroundedGait} from './grounded_gait.mjs';
import {createRouteSupport} from './route_support.mjs';
// Public API for Aqua's lightweight real-time neural skeletal motion engine.
// Zero dependency on Tauri, Rust, Three.js, or external ML libraries.
// World convention: meters, Y-up, Z-forward, bottom-center anchor.

import { encodeIntent, blendIntents, getSkillPrototypeVector, INTENT_DIM, SKILL_NAMES, SKILL_PROTOTYPES } from './intent_encoder.mjs';
import { createNeuralPolicy, createNavigationPolicy, POSE_DIM, POSE_NAMES, BLENDSHAPE_START } from './neural_policy.mjs';
import { createTouchResponse } from './touch_response.mjs';
import {createEmbodiedTouch} from './embodied_touch.mjs';
import {createQCourtesy} from './q_courtesy.mjs';
import { validateMotionIntent } from '../contracts/motion.mjs';
import {
  createConstraintsLayer,
  JOINT_LIMITS,
  TAIL_BONE_COUNT,
  TAIL_GROUND_Y,
  MAX_FLUKE_ROLL,
  tailSpan,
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
  createNavigationPolicy,
  POSE_DIM,
  POSE_NAMES,
  createConstraintsLayer,
  JOINT_LIMITS,
  TAIL_BONE_COUNT,
  TAIL_GROUND_Y,
  MAX_FLUKE_ROLL,
  tailSpan,
  CHIBI_V1_BONES,
  CHIBI_V1_ARKIT52,
  CHIBI_V1_AI_CARE_BLENDSHAPES,
  CHIBI_V1_BLENDSHAPES,
  eulerToQuat,
  toContractPoseFrame,
  mapPoseToChibiV1Rig,
};

const DEFAULT_DT = 1 / 60;
export const MIN_DT = 1 / 240;
const MAX_DT = 1 / 20;
const TWO_PI = Math.PI * 2;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Keep the existing controller available for a clean checkout or unavailable
// local model. Its source is explicit in metadata and each navigation frame.
function fallbackNavigation(q, relative, urgency, phase, omega) {
  const [dx, dy, dz] = relative;
  const distance = Math.hypot(dx, dz);
  const heading = distance > .015 ? Math.atan2(dx, dz) : q[3];
  const angle = Math.atan2(Math.sin(heading - q[3]), Math.cos(heading - q[3]));
  const maxSpeed = (q[2] > .05 ? .48 : .30) + urgency * .34;
  const alignment = Math.max(.12, (1 + Math.cos(angle)) / 2);
  const modulation = q[2] > .05 ? .9 + .1 * Math.cos(phase) : 1;
  const speed = Math.min(maxSpeed, distance * 3, Math.sqrt(3 * distance)) * alignment * modulation;
  return {
    source: 'fallback',
    rootVelX: distance > 1e-6 ? speed * dx / distance : 0,
    rootVelZ: distance > 1e-6 ? speed * dz / distance : 0,
    rootVelY: Math.sign(dy) * Math.min(.42 + urgency * .28, Math.abs(dy) * 4, Math.sqrt(3 * Math.abs(dy))),
    yawRate: clamp(angle * 5, -3, 3),
    omega, strideTrigger: .065, swingDuration: .17, footLift: .032, swimTuck: .035,
    flightOverlap: 0,
  };
}

/**
 * Create a continuous 60Hz real-time neural motion engine instance.
 *
 * @param {object} [options]
 * @param {object} [options.weights] Custom policy weights JSON (defaults to trained weights.json).
 * @param {object} [options.navigationWeights] Locally trained navigation weights JSON.
 * @param {number} [options.tailGroundY] Whale-tail floor plane height in meters (default 0.025).
 * @param {number} [options.intentSmoothMs] Exponential intent blending time constant in ms (default 95).
 * @param {boolean} [options.autoBlink] Enable autonomous natural blink overlay (default true).
 * @param {number} [options.restYaw] Host-facing heading at rest, in radians.
 * @param {boolean} [options.navigationPolicyEnabled] Diagnostic ablation of learned navigation commands.
 */
function anatomicalChannels(f){return {headYaw:f.headYaw,headPitch:f.headPitch,headRoll:f.headRoll,chestYaw:f.chestYaw,chestPitch:f.chestPitch,
  armPitchL:f.armPitchL,armPitchR:f.armPitchR,shoulderYawL:f.shoulderYawL,shoulderYawR:f.shoulderYawR,tactile:f.tactile};}
export function createMotionEngine(options = {}) {
  const gait=options.groundedGaitEnabled===true?createGroundedGait():null;
  let strideDriver=options.strideProgression??null, bindStride=null;
  function resetStride(){if(bindStride)strideDriver=bindStride();else strideDriver?.reset?.();}
  const routeSupport=options.routeSupportEnabled===true?createRouteSupport({qCruiseMode:options.qCruiseMode}):null;
  let routeCalibrated=options.requireRouteCalibration!==true;
  const policy = createNeuralPolicy(options.weights);
  const navigationWeights = options.navigationWeights ?? options.weights?.navigation;
  const navigationPolicy = navigationWeights ? createNavigationPolicy(navigationWeights) : undefined;
  // Host bounds describe permitted travel, not a scaling of the legs. The
  // desktop can span more than seven model metres on a wide physical display.
  const horizontalLimit = Number.isFinite(options.horizontalNavigationLimit)
    ? clamp(options.horizontalNavigationLimit, 3.5, 64) : 3.5;
  const constraints = createConstraintsLayer({
    rootXLimit: Math.max(4,horizontalLimit+.5),
    tailGroundY: options.tailGroundY,
    maxFlukeRoll: options.maxFlukeRoll,
  });
  const intentSmoothSec = Math.max(0.01, (options.intentSmoothMs ?? 95) / 1000);
  const autoBlink = options.autoBlink ?? true;

  const q = new Float32Array(POSE_DIM);
  const v = new Float32Array(POSE_DIM);
  const policyPose = new Float32Array(POSE_DIM);
  const bodyLocalVelocity = new Float32Array(POSE_DIM);
  const bodyLocalIntent = new Float32Array(INTENT_DIM);
  let phase = 0;

  const initialIntent = encodeIntent('idle');
  const activeIntent = new Float32Array(initialIntent.vector);
  const targetIntent = new Float32Array(initialIntent.vector);
  let currentMeta = {
    prompt: 'idle',
    dominantSkill: initialIntent.dominantSkill,
    mood: initialIntent.mood,
    urgency: 0.5,
    confidence: initialIntent.confidence,
    skillWeights: initialIntent.skillWeights,
  };

  let targetX = 0;
  let targetY = 0;
  let targetZ = 0;
  let explicitNavigation = false;
  let bodyGazeTarget;
  let gazeOverride;
  let readingPage=null,readingPageRelease=false;
  let postureGazeWeight = 1;
  let finEar;
  const tactile=createTouchResponse(), embodiedTouch=createEmbodiedTouch();
  let tail;
  // Sustained mood is an expression descriptor, not a stationary tail motor.
  // A distinct action can contribute one local transient; physics supplies the settling.
  let tailGesture = null;
  let gestureDirection = -1;
  const tailGestureFor = Object.freeze({
    happy: {duration: 1.55, sway: .56, lift: .08},
    look_interrupt: {duration: 1.0, sway: .18, lift: .045},
    anticipate_feed: {duration: 1.12, sway: .30, lift: .11},
    gulp_swallow: {duration: .85, sway: .14, lift: .055},
    spit_undo: {duration: .70, sway: .28, lift: -.075},
  });
  function cancelTailGesture() { tailGesture = null; }
  function expressionTailDrive(dt) {
    if (!tailGesture || tail || tailSupport) return [0, 0];
    const g = tailGesture;
    g.elapsed += dt;
    const u = Math.min(1, g.elapsed / g.duration);
    // One finite smooth muscle pulse, no phase/clock cycle or spontaneous retrigger.
    const bump = 16 * u*u * (1-u)*(1-u);
    if (u >= 1) cancelTailGesture();
    return [g.sway * bump, g.lift * bump];
  }
  let urgency = 0.5;
  let lastFrame = null,contactBase=null,courtesyBase=null;
  const qCourtesy=createQCourtesy();
  function resetCourtesy(){qCourtesy.reset();if(courtesyBase){lastFrame=courtesyBase;courtesyBase=null;}}
  // Only a drawn contact overlay needs a retained base. A model change can
  // sample immediately between two physical ticks; it must never import the
  // previous rig's arm/face, nor advance navigation or breathing to clear it.
  function discardContactFrame(){
    if(contactBase){lastFrame=contactBase;contactBase=null;}
  }
  let stepCount = 0;
  let timestampMs = 0;
  let respiration = 0;
  let activity = null;
  let tailSupport = false;
  let activityPhase = -Math.PI / 2;
  const activityValue = new Float32Array(4); // seated, read, nap, eat
  const activityVelocity = new Float32Array(4);

  function updateActivity(dt) {
    // Enter a support posture only after the current destination has settled.
    // Leaving the posture remains interruptible from its current velocity.
    const motion = Math.hypot(v[0], v[1], v[2]);
    const remaining = Math.hypot(targetX-q[0], targetY-q[2], targetZ-q[1]);
    const supportReady=!routeSupport||!routeCalibrated||lastFrame.locomotion!=='ground'||
      (!lastFrame.routeSupport?.active&&['L','R'].every(side=>lastFrame.footContacts[side].planted)
        &&Math.hypot(v[0],v[1])<.025&&Math.abs(v[3])<.15);
    const readiness = supportReady&&!embodiedTouch.cheekPhraseBlocksActivity()&&!qCourtesy.active()?1 - clamp(Math.max(motion/.35, remaining/.15), 0, 1):0;
    const target = [
      activity ? readiness : 0,
      activity === 'read' ? readiness : 0,
      activity === 'nap' ? readiness : 0,
      activity === 'eat' ? readiness : 0,
    ];
    for (let i = 0; i < target.length; i++) {
      const stiffness = i === 0 ? 42 : 65;
      const speed = (activityVelocity[i] + dt*stiffness*(target[i]-activityValue[i]))
        / (1 + dt*(2*Math.sqrt(stiffness) + dt*stiffness));
      activityValue[i] = clamp(activityValue[i]+dt*speed, 0, 1);
      activityVelocity[i] = speed;
    }
  }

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
    explicitNavigation = false;
    bodyGazeTarget = undefined;
    gazeOverride = undefined;readingPage=null;readingPageRelease=false;
    postureGazeWeight = 1;
    finEar = undefined;tactile.clear();embodiedTouch.clear();contactBase=null;
    tail = undefined;
    cancelTailGesture(); gestureDirection = -1;
    tailSupport = false;
    urgency = 0.5;
    activeIntent.set(initialIntent.vector);
    targetIntent.set(initialIntent.vector);
    currentMeta = {
      prompt: 'idle',
      dominantSkill: initialIntent.dominantSkill,
      mood: initialIntent.mood,
      urgency: 0.5,
      confidence: initialIntent.confidence,
      skillWeights: initialIntent.skillWeights,
    };
    constraints.reset(0, 0, 0);
    timestampMs = 0;
    respiration = 0;
    lastFrame = constraints.apply(q, v, phase, 0, 0, DEFAULT_DT, false);
    lastFrame.timestampMs = timestampMs;
    stepCount = 0;
    activity = null;
    activityPhase = -Math.PI / 2;
    activityValue.fill(0);
    activityVelocity.fill(0);
  }

  /**
   * Update the active motion intent from a natural-language prompt (ZH or EN),
   * a MotionIntent, a legacy object `{ prompt, skillHint, target }`, or a raw 36-D Float32Array vector.
   * NEVER resets `(q, v, phase)` — smoothly blends from the current pose & velocity.
   */
  function setIntent(input, opts = {}) {
    const structured = input && typeof input === 'object' && !(input instanceof Float32Array)
      && ['spatialTarget', 'gazeTarget', 'urgency', 'mood', 'finEar', 'tail', 'version', 'mode'].some(key => input[key] !== undefined);
    const intent = structured ? validateMotionIntent(input) : input;
    const legacyTarget = input?.target ?? opts.target;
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
      const relative = intent?.spatialTarget?.map((value, i) => value - q[[0, 2, 1][i]]);
      const encodingInput = relative ? { ...intent, target: relative } : intent;
      encoded = encodeIntent(encodingInput, { target: legacyTarget, skillHint: opts.skillHint, mood: opts.mood, urgency: opts.urgency });
    }

    bodyGazeTarget = intent?.gazeTarget;
    finEar = intent?.finEar;
    tail = intent?.tail;
    tailSupport = false;
    urgency = encoded.urgency ?? 0.5;
    const nextActivity = encoded.activity ?? null;
    if (nextActivity === 'eat' && activity !== 'eat' && activityValue[3] < .01) activityPhase = -Math.PI / 2;
    if(nextActivity)embodiedTouch.releaseContactPhrases();
    activity = nextActivity;

    targetIntent.set(encoded.vector);
    if (opts.instant === true) {
      activeIntent.set(encoded.vector);
    }

    // Spatial target updates relative to current root position unless absolute:true
    const [dx, dy, dz] = encoded.spatialOffset;
    if (intent?.spatialTarget) {
      explicitNavigation = true;
      setTarget(intent.spatialTarget);
    } else if (opts.target && opts.absolute === true) {
      targetX = Array.isArray(opts.target) ? (opts.target[0] ?? q[0]) : (opts.target.x ?? q[0]);
      targetY = explicitNavigation ? 0 : (Array.isArray(opts.target) ? (opts.target[1] ?? 0) : (opts.target.y ?? 0));
      targetZ = Array.isArray(opts.target) ? (opts.target[2] ?? q[1]) : (opts.target.z ?? q[1]);
    } else if ((!explicitNavigation && (dx !== 0 || dy !== 0 || dz !== 0)) || legacyTarget) {
      targetX = clamp(q[0] + dx, -3.5, 3.5);
      targetY = explicitNavigation ? 0 : clamp(dy, -1.0, 1.0);
      targetZ = clamp(q[1] + dz, -3.5, 3.5);
    } else {
      // No new spatial offset specified: settle around current location.
      targetX = q[0];
      targetY = 0;
      targetZ = q[1];
    }

    const nextSkill = encoded.dominantSkill;
    // Desktop polls sometimes republish the same pose/mood. Holding an action,
    // paraphrasing it, or changing only affect must not replenish its tail drive.
    if (tail || (nextSkill !== currentMeta.dominantSkill && !tailGestureFor[nextSkill])) {
      cancelTailGesture();
    } else if (nextSkill !== currentMeta.dominantSkill && tailGestureFor[nextSkill]
      && (encoded.skillWeights?.[nextSkill] ?? 1) >= .50) {
      const g = tailGestureFor[nextSkill], lateral = encoded.spatialOffset[0];
      const direction = Math.abs(lateral) > .15 ? Math.sign(lateral) : (gestureDirection *= -1);
      const gain = .65 + .35 * encoded.vector[15];
      tailGesture = { elapsed: 0, duration: g.duration, sway: direction * g.sway * gain, lift: g.lift * gain };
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
      urgency,
    };

    return currentMeta;
  }

  /**
   * Override only the current line of sight with a world-space point, preserving
   * the body's activity, destination and all other effectors. Pass null to
   * release to the current body's gaze (which may have changed meanwhile).
   */
  function setGazeTarget(target) {
    if (target === undefined) throw new TypeError('setGazeTarget requires a world-space point or null.');
    gazeOverride = target === null ? undefined : validateMotionIntent({ prompt: 'gaze', gazeTarget: target }).gazeTarget;
  }

  // Subordinate activity target from the actual displayed book. External
  // attention retains the existing world-space gaze override and priority.
  function setReadingPageTarget(target,form){
    if(form!=='mature'){readingPage=null;readingPageRelease=false;return false;}
    if(target===null){if(readingPage)readingPageRelease=true;readingPage=null;return false;}
    readingPage={target:validateMotionIntent({prompt:'gaze',gazeTarget:target}).gazeTarget,form};readingPageRelease=false;return true;
  }

  /** Update the tracked point of an existing tail intent without touching the body target. */
  function setTailTarget(target) {
    if (!tail) return false;
    const controls = { ...tail };
    delete controls.target;
    const requested = target === null ? controls : { ...controls, target };
    tail = validateMotionIntent({ prompt: currentMeta.prompt, tail: requested }).tail;
    return true;
  }

  /** Change only the tail's continuous intent; null releases its controls. */
  function setTailIntent(intent) {
    if(intent!==null){tailSupport=false;cancelTailGesture();}
    tail = intent === null ? undefined : validateMotionIntent({ prompt: 'idle', tail: intent }).tail;
    return tail;
  }

  /**
   * Update only the spatial target (meters, Y-up, Z-forward) without changing intent.
   */
  function setTarget(target) {
    tailSupport=false;
    if (Array.isArray(target)) {
      if (Number.isFinite(target[0])) targetX = clamp(target[0], -horizontalLimit, horizontalLimit);
      if (Number.isFinite(target[1])) targetY = clamp(target[1], explicitNavigation ? 0 : -1.0, 1.0);
      if (Number.isFinite(target[2])) targetZ = clamp(target[2], -3.5, 3.5);
    } else if (target && typeof target === 'object') {
      if (Number.isFinite(target.x)) targetX = clamp(target.x, -horizontalLimit, horizontalLimit);
      if (Number.isFinite(target.y)) targetY = clamp(target.y, explicitNavigation ? 0 : -1.0, 1.0);
      if (Number.isFinite(target.z)) targetZ = clamp(target.z, -3.5, 3.5);
    }
  }

  /**
   * Advance the continuous motion controller by `dt` seconds (default 1/60s).
   * Returns a Blender/Three.js-ready PoseFrame object.
   */
  function step(dtInput = DEFAULT_DT, anatomicalWitness = null, {footHeld=false}={}) {
    const dt = clamp(Number.isFinite(dtInput) ? dtInput : DEFAULT_DT, MIN_DT, MAX_DT);
    updateActivity(dt);
    const gazeTarget = gazeOverride ?? bodyGazeTarget;
    if(readingPage&&(activity!=='read'||activityValue[1]<=.70||footHeld||lastFrame.locomotion!=='ground'||!lastFrame.footContacts?.L?.planted||!lastFrame.footContacts?.R?.planted)){readingPage=null;readingPageRelease=true;}
    const pageGaze=!gazeTarget?readingPage:null;
    const activeGazeTarget=gazeTarget??pageGaze?.target;
    // An actual page can be retired before the old raw read weights settle.
    // Return the already-steered head through the same neck solver, not the
    // former abrupt high-stiffness locomotion/rest spring.
    const releasingPage=!activeGazeTarget&&readingPageRelease;
    if(releasingPage&&Math.max(Math.abs(q[4]),Math.abs(q[5]))<.012&&Math.max(Math.abs(v[4]),Math.abs(v[5]))<.08)readingPageRelease=false;
    const steeringGaze=activeGazeTarget||releasingPage;

    // 1. Exponentially blend activeIntent -> targetIntent (smooth mid-motion switching).
    const blendAlpha = 1 - Math.exp(-dt / intentSmoothSec);
    for (let i = 0; i < INTENT_DIM; i++) {
      activeIntent[i] += (targetIntent[i] - activeIntent[i]) * blendAlpha;
    }

    // 2. Policy forward pass (Phase-Conditioned FiLM Residual MLP).
    const relX = targetX - q[0];
    const relZ = targetZ - q[1];
    const controlledHeight = explicitNavigation || lastFrame.locomotion !== 'ground';
    const relY = explicitNavigation ? targetY - q[2] : targetY;
    policyPose.set(q);
    // The body policy retains the original ground pose range. The navigation
    // network receives the unwrapped heading and actual height and contacts.
    policyPose[2] = clamp(q[2], JOINT_LIMITS[2][0], JOINT_LIMITS[2][1]);
    policyPose[3] = clamp(Math.atan2(Math.sin(q[3]), Math.cos(q[3])), JOINT_LIMITS[3][0], JOINT_LIMITS[3][1]);
    // Navigation owns the pelvis. Give a walking body the remaining waypoint
    // in that pelvis frame; a replaced destination must not leak through the
    // original command's horizontal-direction slots.
    let bodyX = relX, bodyZ = relZ, bodyV = v, bodyIntent = activeIntent;
    if (explicitNavigation && navigationPolicy && options.navigationPolicyEnabled !== false &&
        currentMeta.dominantSkill === 'walk' && targetY === 0 &&
        !activity && activityValue[0] < .01 && !tail && !tailSupport &&
        (lastFrame.locomotion === 'ground' || lastFrame.locomotion === 'run')) {
      const c = Math.cos(q[3]), s = Math.sin(q[3]);
      bodyX = relX*c - relZ*s;
      bodyZ = relX*s + relZ*c;
      policyPose[0] = policyPose[1] = policyPose[3] = 0;
      bodyLocalVelocity.set(v);
      bodyLocalVelocity[0] = v[0]*c - v[1]*s;
      bodyLocalVelocity[1] = v[0]*s + v[1]*c;
      bodyLocalIntent.set(activeIntent);
      bodyLocalIntent[22] = clamp(bodyX, -1, 1);
      bodyLocalIntent[24] = clamp(bodyZ, -1, 1);
      bodyV = bodyLocalVelocity;
      bodyIntent = bodyLocalIntent;
    }
    const pred = policy.forward(policyPose, bodyV, phase, bodyIntent, bodyX, relY, bodyZ);
    const relative = [relX, (explicitNavigation ? targetY : 0) - q[2], relZ];
    const navigation = controlledHeight
      ? navigationPolicy
        ? { source: 'neural', ...navigationPolicy.forward(q, v, phase, activeIntent, relative,
          explicitNavigation ? targetY : 0, urgency, lastFrame.footContacts) }
        : fallbackNavigation(q, relative, urgency, phase, pred.omega)
      : undefined;
    if (navigation) {
      const stand = 1 - activityValue[0];
      navigation.rootVelX *= stand * stand;
      navigation.rootVelZ *= stand * stand;
    }
    // Diagnostic ablation: remove this network's locomotor commands and retain
    // the original body policy and contact safety layer.
    if (navigation && options.navigationPolicyEnabled === false) {
      navigation.source = 'ablated';
      navigation.rootVelX = 0;
      navigation.rootVelY = 0;
      navigation.rootVelZ = 0;
      navigation.yawRate = 0;
      navigation.omega = pred.omega;
      navigation.strideTrigger = .115;
      navigation.swingDuration = .22;
      navigation.footLift = .032;
      navigation.swimTuck = 0;
      navigation.flightOverlap = 0;
    }

    const routeTarget=[targetX,targetY,targetZ];
    const routeDecision=routeCalibrated?routeSupport?.begin({frame:lastFrame,target:routeTarget,nav:navigation,dt,yawRate:v[3],
      walking:currentMeta.dominantSkill==='walk'&&!activity&&activityValue[0]<.01&&!tail&&!tailSupport,
      eligible:explicitNavigation&&targetY===0&&options.navigationPolicyEnabled!==false}):null;
    if(strideDriver)strideDriver.before(lastFrame,routeDecision,navigation,dt,routeTarget);
    // 3. Semi-implicit Euler integration from current (q, v, phase).
    const accel = pred.accel;
    // The phase-conditioned body network was trained on strides. In a
    // stationary window its phase continues to advance even with no travel.
    // Load the neck and torso against a neutral posture as momentum falls,
    // retaining purposeful lean, hand use and independent gaze.
    const travel = Math.min(1, Math.hypot(v[0], v[1], v[2]) / .42 + Math.abs(v[3]) / 3);
    const rest = controlledHeight ? 1 - travel : 0;
    for (let i = 2; i < POSE_DIM; i++) {
      if (controlledHeight && (i === 2 || i === 3 || (i >= 14 && i <= 17))) continue;
      if (steeringGaze && [4, 5, BLENDSHAPE_START + 6, BLENDSHAPE_START + 7].includes(i)) continue;
      let velocity = v[i] + accel[i] * dt;
      if (controlledHeight && i === BLENDSHAPE_START + 4) {
        // Learned partial blinks recur on every stride, even while standing.
        // Leave closure timing to the independent blink timer and sleep blend.
        velocity = -q[i]*12;
      } else if (controlledHeight && i >= BLENDSHAPE_START + 6) {
        // A stride phase isn't a visual target. Release the previous fixation
        // smoothly, retaining a small anticipatory offset while travelling.
        const pull = 105;
        velocity = (v[i] + dt * (travel*.12*accel[i] + pull*(.5-q[i])))
          / (1 + dt*(2*Math.sqrt(pull) + dt*pull));
      } else if (controlledHeight && i >= 4 && i <= 13) {
        const neck = i <= 6, trunk = i >= 7 && i <= 9;
        const still = neck || trunk ? rest : rest*Math.min(1, activeIntent[0] + activeIntent[1]);
        const support = (neck ? 32 : trunk ? 25 : 10) + still * (neck ? 98 : 75);
        const drive = 1 - still * (neck ? .97 : trunk ? .89 : .76);
        // Implicit spring and damper stay stable at low WebView frame rates.
        velocity = (v[i] + dt * (drive * accel[i] - support * q[i]))
          / (1 + dt * (2 * Math.sqrt(support) + dt * support));
      }
      const nextV = clamp(velocity, -JOINT_LIMITS[i][2], JOINT_LIMITS[i][2]);
      v[i] = nextV;
      q[i] += nextV * dt;
    }
    phase = (phase + (navigation?.omega ?? pred.omega) * dt) % TWO_PI;
    if (phase < 0) phase += TWO_PI;

    // 4. Deterministic safety & secondary physics constraint layer.
    timestampMs += dt * 1000;
    const rootVelX = navigation?.rootVelX ?? pred.rootVelX;
    const rootVelZ = navigation?.rootVelZ ?? pred.rootVelZ;
    const [tailTouch,earTouch]=tactile.step(dt),contactGain=1-.7*activityValue[2];
    const touchSide=tactile.side();const ears=earTouch?{left:clamp((finEar?.left??0)+earTouch*contactGain*(touchSide==="R"?.35:1),-1,1),right:clamp((finEar?.right??0)+earTouch*contactGain*(touchSide==="L"?.35:1),-1,1)}:finEar;
    // One respiratory clock supplies the ribcage and the passive load on the
    // caudal shaft. It never starts an animation, wakes a model or moves the feet.
    let breath=0;
    if(controlledHeight){
      const rate=1.44+.36*travel-.22*activityValue[2]+.075*Math.sin(timestampMs*.00053);
      respiration=(respiration+dt*rate)%TWO_PI;
      breath=.5-.5*Math.cos(respiration+.13*Math.sin(respiration));
    }
    const expansion=clamp((breath-.26)/.74,0,1);
    const caudalLoad=controlledHeight&&options.caudalRespiration!==false&&!tail ? expansion*expansion*(3-2*expansion)
      *(1-clamp(Math.hypot(rootVelX,rootVelZ)/.22,0,1))*(tailSupport ? .20 : 1)
      *(1-.35*activityValue[0]) : 0;
    const courtesy=qCourtesy.active()?qCourtesy.step(lastFrame,dt,{held:footHeld,activity:!!activity,gaze:!!gazeTarget}):null;
    let frame = constraints.apply(q, v, phase, rootVelX, rootVelZ, dt, autoBlink, {
      courtesy,
      caudalLoad,
      navHeight: controlledHeight ? (explicitNavigation ? targetY : 0) : undefined,
      navigation,
      restYaw: routeDecision?routeDecision.parkYaw:(explicitNavigation && Math.hypot(...relative) < .012 ? options.restYaw : undefined),
      routeSupport:routeDecision,
      gazeTarget:activeGazeTarget,
      readingGazeForm:pageGaze?.form,readingGazeRelease:releasingPage,
      finEar:ears,
      // Preserve an explicit spatial tail target; a short ear response is still available.
      touchLift:tail?.target?0:tailTouch*contactGain,
      urgency,
      tailActivity: activeIntent[15],
      tailGesture: expressionTailDrive(dt),
      tail,
    });
    if (navigation) frame.navigation = { ...navigation };
    const [seated, read, nap, eat] = activityValue;
    // Task-relative targets preserve the network's residual movement while
    // body contacts and the actual rig's seat/hand IK handle the geometry.
    activityPhase = (activityPhase + dt*clamp((navigation?.omega ?? pred.omega)*.24, 1.2, 2.7)*eat) % TWO_PI;
    const bite = eat * Math.pow(.5+.5*Math.sin(activityPhase), 2);
    frame.activityPose = { seated, read, nap, eat, bite };
    if(seated>.01||frame.locomotion!=='ground'||Math.hypot(...frame.rootVelocity)>.015)tailSupport=false;
    frame.tailSupport=tailSupport;
    // Explicit tail intent/support or real tail touch retires subordinate
    // resting charts. Ordinary expressive tail drive continues as before.
    frame.tailMotionOwned=!!tail||tailSupport||tailTouch>.01;
    // Breathing has its own clock, independent of strides and menu changes.
    // Keep the head level as the ribcage rises over the planted pelvis.
    if (controlledHeight) {
      frame.secondary.breath = breath;
      frame.chestPitch -= breath*.009;
      // Preserve sustained affect independently of eye direction. A focused
      // expression can persist without the iris sweeping back and forth.
      for (const [key,channel] of [['Eye_Peek_Curious',18],['Eye_Happy_Arc',19]]) {
        frame.blendShapes[key] = clamp(.32*frame.blendShapes[key]+.68*activeIntent[channel],0,1);
      }
    }
    // Hand off the visible head/eye pose, not just the underlying policy state:
    // an instant switch would snap the irises between a held object and a cue.
    const postureGoal = steeringGaze ? 0 : 1;
    if (postureGazeWeight !== postureGoal) {
      postureGazeWeight += (postureGoal - postureGazeWeight) * -Math.expm1(-dt / .12);
      if (Math.abs(postureGoal - postureGazeWeight) < 1e-4) postureGazeWeight = postureGoal;
    }
    if (postureGazeWeight > 0) {
      const support = seated * postureGazeWeight;
      frame.headPitch = frame.headPitch*(1-support) - support*(frame.chestPitch+frame.spinePitch);
      frame.headRoll *= 1-support;
      frame.gaze.pitch = clamp(frame.gaze.pitch*(1-support) + postureGazeWeight*(.24*read + .10*eat), -.42, .42);
      frame.blendShapes.eyePitch = frame.gaze.pitch/.42;
    }
    frame.blendShapes.blink = Math.max(frame.blendShapes.blink, nap*.94);
    frame.blendShapes.jawOpen = Math.max(frame.blendShapes.jawOpen, bite*.58);
    frame.blendShapes.Mouth_Gulp_Open = Math.max(frame.blendShapes.Mouth_Gulp_Open, bite*.38);
    frame.blendShapes.Cheek_Puff_Chew = Math.max(frame.blendShapes.Cheek_Puff_Chew, eat*(.18+.45*(1-bite))*(.5+.5*Math.cos(phase*2)));
    frame.timestampMs = timestampMs;
    if(gait)frame=gait.step(frame,dt,{grounded:explicitNavigation&&targetY===0&&!activity,requestedSpeed:Math.hypot(rootVelX,rootVelZ)});
    if(routeSupport&&routeCalibrated)frame=routeSupport.finish(frame,routeTarget,v[3],routeDecision);
    if(strideDriver)frame=strideDriver.after(frame,dt);
    const witness=typeof anatomicalWitness==='function'?anatomicalWitness:null;
    const beforeAnatomical=witness?anatomicalChannels(frame):null;
    embodiedTouch.step(dt);
    contactBase=embodiedTouch.hasFrameLayer()?frame:null;
    // Contact writes scalar joints and replaces the optional gaze/blend records;
    // pose inputs, anatomical charts, physical root and immutable soles stay shared.
    if(contactBase)frame={...frame};
    embodiedTouch.apply(frame,{hasGaze:!!gazeTarget,footHeld});
    embodiedTouch.applyContactPhrases(frame,dt,footHeld||qCourtesy.active(),!!activity,!!gazeTarget);
    courtesyBase=courtesy?frame:null;
    if(courtesy)frame=qCourtesy.apply(frame,courtesy);
    if(witness)witness({timestampMs:frame.timestampMs,before:beforeAnatomical,after:anatomicalChannels(frame)});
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
      tail,
      intent: new Float32Array(activeIntent),
      meta: { ...currentMeta },
      stepCount,
      frame: lastFrame,
    };
  }

  function reset() {
    resetCourtesy();gait?.reset();routeSupport?.reset();resetStride();
    initNeutralPose();
    return lastFrame;
  }

  /** Move the externally dragged body to a new absolute root, without replaying its old path. */
  function relocate(position) {
    gait?.reset();routeSupport?.reset();resetStride();
    if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) {
      throw new TypeError('relocate requires a finite [x, y, z] position.');
    }
    const previousPosition = [q[0], q[2], q[1]];
    cancelTailGesture();
    explicitNavigation = true;
    setTarget(position);
    q[0] = targetX;
    q[2] = targetY;
    q[1] = targetZ;
    v.fill(0);
    contactBase=null;lastFrame = constraints.relocate(q, v, phase, previousPosition);
    lastFrame.timestampMs = timestampMs;
    return lastFrame;
  }

  // The real native window has stopped. Rebase only its logical horizontal
  // chart; do not recreate stance or lift state.
  function interruptGroundRoute(position){
    if(!routeSupport||!routeCalibrated||!Array.isArray(position)||position.length!==3||!position.every(Number.isFinite)||position[1]!==0
        ||lastFrame.locomotion!=='ground'||!routeSupport.interrupt(position,lastFrame))return false;
    resetCourtesy();discardContactFrame();const previous=lastFrame,old=[q[0],q[2],q[1]];
    setTarget(position);q[0]=targetX;q[1]=targetZ;v[0]=v[1]=0;
    const rebased=constraints.rebaseGround(q,v,phase,old);
    lastFrame={...previous,...rebased,activityPose:previous.activityPose,
      groundedGait:previous.groundedGait,routeSupport:{...previous.routeSupport,phase:'settle',active:true,settled:false},timestampMs};
    return true;
  }

  initNeutralPose();

  return Object.freeze({
    step,
    setIntent,
    setTarget,
    setGazeTarget,
    setReadingPageTarget,
    requestRestFacing:(yaw=options.restYaw)=>routeCalibrated&&(routeSupport?.face(yaw,lastFrame)??false),
    requestRestSupport:()=>routeCalibrated&&explicitNavigation&&targetY===0&&!activity&&!tail&&!tailSupport&&
      Math.hypot(targetX-lastFrame.rootPosition[0],targetZ-lastFrame.rootPosition[2])<.012&&(routeSupport?.prepareRest(lastFrame)??false),
    cancelRestSupport:()=>routeSupport?.cancelRest()??false,
    setGroundRouteArrivalTolerance:value=>routeSupport?.setArrivalRadius(value)??false,
    setRouteSupportFeet:(calibration,handoffWitness,measuredFootfalls=false,makeStride=null)=>{
      const ok=routeSupport?.setFeet(calibration,handoffWitness,measuredFootfalls)??false;
      // A profile owns exactly this rig: a model change or invalidation cannot carry a warmed ankle into another body.
      bindStride=ok&&typeof makeStride==='function'?makeStride:null;
      strideDriver=bindStride?bindStride():ok?(options.strideProgression??null):null;
      routeCalibrated=ok||options.requireRouteCalibration!==true;
      if(!routeCalibrated){discardContactFrame();const {routeSupport:_,groundedGait:__,...pose}=lastFrame;lastFrame=pose;}
      return ok;
    },
    interruptGroundRoute,
    cancelRestFacing:()=>routeSupport?.ownsFacing()===true&&interruptGroundRoute([lastFrame.rootPosition[0],0,lastFrame.rootPosition[2]]),
    noteTouch:(kind,opts)=>{
      const accepted=tactile.accept(kind,opts);
      if(accepted)qCourtesy.cancel();
      if(accepted&&opts?.region)embodiedTouch.offer(opts);
      if(accepted&&!opts?.region&&opts?.attentionOnly!==true){tailSupport=false;cancelTailGesture();}
      return accepted;
    },
    // Self-play is not a user gesture. Do not revoke another real contact or support owner.
    noteFlukePop:()=>!tailSupport&&!tail&&!tailGesture&&!qCourtesy.active()&&!embodiedTouch.hasFrameLayer()&&tactile.playPop(),
    previewTouch:(token,opts)=>embodiedTouch.preview(token,opts),
    cancelPreviewTouch:token=>embodiedTouch.cancelPreview(token),
    passiveTouch:opts=>{const accepted=embodiedTouch.offer(opts);if(accepted&&opts?.gesture!=="hover")qCourtesy.cancel();return accepted;},
    setCheekPhraseEnabled:embodiedTouch.enableCheekPhrase,
    setQAffectionEnabled:embodiedTouch.enableQAffection,
    setQCourtesyEnabled:(enabled,acquire)=>{resetCourtesy();qCourtesy.enable(enabled,acquire);},
    offerQCourtesy:(visit,valid)=>qCourtesy.offer(visit,lastFrame,valid),
    cancelQCourtesy:()=>qCourtesy.cancel(),resetQCourtesy:resetCourtesy,
    releaseQCourtesy:()=>qCourtesy.release(),qCourtesyActive:()=>qCourtesy.active(),
    cheekPhraseBlocksActivity:embodiedTouch.cheekPhraseBlocksActivity,
    releaseCheekPhrase:embodiedTouch.releaseContactPhrases,
    clearTouch:({hard=false}={})=>{tactile.clear();embodiedTouch.clear(!hard);if(hard)discardContactFrame();},
    setTailTarget,
    setTailIntent,
    setTailSupport:requested=>{tailSupport=requested===true&&!tail&&!activity;if(tailSupport)cancelTailGesture();return tailSupport;},
    getState,
    reset,
    relocate,
    metadata: Object.freeze({ ...policy.metadata,
      navigation: options.navigationPolicyEnabled === false
        ? Object.freeze({ source: 'ablated' })
        : navigationPolicy
          ? Object.freeze({ source: 'neural', ...navigationPolicy.metadata })
          : Object.freeze({ source: 'fallback' }),
    }),
  });
}
