// Deterministic safety & physics constraint layer executed after every policy tick.
// Guarantees:
// 1. Hard joint angle & angular velocity limits
// 2. Two-Bone Foot IK & zero-sliding stance contact locking (aligned with locomotion.mjs)
// 3. 7-bone whale-tail 2nd-order inertia chain + floor plane (y >= tailGroundY)
//    + strict axial roll/twist anti-flip constraint (zero 180° fluke flip)
// 4. Hair / FinEar / Skirt SpringBone secondary dynamics
// 5. All exported BlendShapes strictly clamped within [0, 1]

import { POSE_DIM, BLENDSHAPE_START } from './neural_policy.mjs';
import {
  createTailControl, tailSpan, TAIL_GROUND_Y, TAIL_SEG_LENGTHS, TAIL_REST_WORLD_PITCH,
  TAIL_MAX_LOCAL_YAW, TAIL_MAX_CUMULATIVE_YAW, TAIL_MIN_CUMULATIVE_PITCH, TAIL_MAX_CUMULATIVE_PITCH,
} from './tail_control.mjs';

export const TAIL_BONE_COUNT = TAIL_SEG_LENGTHS.length;
export { TAIL_GROUND_Y, tailSpan };
export const MAX_TAIL_TWIST_PER_BONE = 0.09; // ~5.1 deg per segment
export const MAX_FLUKE_ROLL = 0.40; // ~22.9 deg hard cap (nowhere near 90°/180° flip)
export const MAX_FLUKE_ROLL_RATE = 2.0; // rad/s max roll rate
export const MAX_FLUKE_DIFF_ROLL = 0.14; // rad max L/R differential twist

// Chibi v1 proportions (meters, Y-up, Z-forward, bottom-center anchor at y=0)
const HIP_HEIGHT = 0.28;
const HIP_HALF_WIDTH = 0.062;
const THIGH_LEN = 0.145;
const SHIN_LEN = 0.145;
const LEG_MAX_REACH = THIGH_LEN + SHIN_LEN - 0.008;
const STRIDE_TRIGGER = 0.115;
const SWING_DURATION = 0.22; // seconds

const FLUKE_HALF_SPAN = 0.165;
const FLUKE_AFT_OFFSET = 0.048;

const MAX_GAZE_YAW = 0.55;
const MAX_GAZE_PITCH = 0.42;
export const EYE_HEIGHT = 0.49;
const MAX_ROOT_ACCEL = 2.6;

// [minAngle, maxAngle, maxVel] for each of the 30 pose DOFs
export const JOINT_LIMITS = Object.freeze([
  [-4.0, 4.0, 1.2],    // 0: rootX
  [-4.0, 4.0, 1.2],    // 1: rootZ
  [-0.10, 0.08, 1.5],  // 2: rootY
  [-1.35, 1.35, 4.0],  // 3: pelvisYaw
  [-0.95, 0.95, 5.2],  // 4: headYaw
  [-0.62, 0.72, 4.6],  // 5: headPitch
  [-0.52, 0.52, 4.2],  // 6: headRoll
  [-0.65, 0.65, 3.8],  // 7: chestYaw
  [-0.40, 0.60, 3.5],  // 8: chestPitch
  [-0.32, 0.50, 3.2],  // 9: spinePitch
  [-0.65, 0.85, 4.2],  // 10: shoulderYawL
  [-0.85, 0.65, 4.2],  // 11: shoulderYawR
  [-1.55, 0.95, 5.0],  // 12: armPitchL
  [-1.55, 0.95, 5.0],  // 13: armPitchR
  [-0.95, 0.95, 5.2],  // 14: legSwingL
  [-0.95, 0.95, 5.2],  // 15: legSwingR
  [0.02, 1.65, 6.0],   // 16: kneeBendL
  [0.02, 1.65, 6.0],   // 17: kneeBendR
  [-0.68, 0.68, 4.0],  // 18: tailBaseYaw
  [-0.35, 0.45, 3.0],  // 19: tailBasePitch
  [0.0, 0.85, 3.2],    // 20: tailWaveAmp
  [-0.28, 0.28, 2.4],  // 21: flukeTrimPitch
  [0.0, 1.0, 8.0],     // 22: Mouth_Gulp_Open
  [0.0, 1.0, 7.0],     // 23: Cheek_Puff_Chew
  [0.0, 1.0, 7.0],     // 24: Eye_Peek_Curious
  [0.0, 1.0, 7.0],     // 25: Eye_Happy_Arc
  [0.0, 1.0, 12.0],    // 26: blink
  [0.0, 1.0, 8.5],     // 27: jawOpen
  [0.0, 1.0, 8.0],     // 28: eyeYawNorm
  [0.0, 1.0, 8.0],     // 29: eyePitchNorm
]);

const SECONDARY_NAMES = Object.freeze([
  'hairL', 'hairR', 'hairBack', 'finEarL', 'finEarR', 'skirtF', 'skirtB', 'skirtL', 'skirtR',
]);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function finiteOr(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

function approach(value, target, maxDelta) {
  return value + clamp(target - value, -maxDelta, maxDelta);
}

function angleDelta(angle, reference) {
  return Math.atan2(Math.sin(angle - reference), Math.cos(angle - reference));
}

/**
 * Analytical 2-bone leg IK in the character's sagittal plane.
 * Returns { swing, knee } radians.
 */
function solveTwoBoneLegIK(hipX, hipY, hipZ, footX, footY, footZ, rootYaw) {
  // Vector from hip to foot expressed in character local frame (Z-forward, Y-up)
  const dxW = footX - hipX;
  const dzW = footZ - hipZ;
  const sinY = Math.sin(rootYaw);
  const cosY = Math.cos(rootYaw);
  const localZ = dxW * sinY + dzW * cosY; // forward offset
  const dy = footY - hipY; // negative downward

  const distRaw = Math.hypot(localZ, dy);
  const dist = clamp(distRaw, 0.06, LEG_MAX_REACH);

  // Law of cosines for knee bend angle (0 = straight, >0 = bent backward)
  const cosKnee = clamp((THIGH_LEN * THIGH_LEN + SHIN_LEN * SHIN_LEN - dist * dist) / (2 * THIGH_LEN * SHIN_LEN), -1, 1);
  const interiorKnee = Math.acos(cosKnee);
  const knee = clamp(Math.PI - interiorKnee, 0.02, 1.65);

  // Angle of hip-to-foot vector relative to straight down (-Y)
  const baseAngle = Math.atan2(localZ, -dy);
  const cosAlpha = clamp((THIGH_LEN * THIGH_LEN + dist * dist - SHIN_LEN * SHIN_LEN) / (2 * THIGH_LEN * dist), -1, 1);
  const alpha = Math.acos(cosAlpha);
  const swing = clamp(baseAngle + alpha, -0.95, 0.95);

  return { swing, knee };
}

/**
 * Create the deterministic safety & secondary physics constraint layer.
 * @param {{ tailGroundY?: number, maxFlukeRoll?: number }} [options]
 */
export function createConstraintsLayer(options = {}) {
  const tailGroundY = Number.isFinite(options.tailGroundY) ? options.tailGroundY : TAIL_GROUND_Y;
  const maxFlukeRoll = Number.isFinite(options.maxFlukeRoll) ? Math.min(options.maxFlukeRoll, MAX_FLUKE_ROLL) : MAX_FLUKE_ROLL;
  const tailController = createTailControl(tailGroundY);
  const rootXLimit=Number.isFinite(options.rootXLimit)?clamp(options.rootXLimit,4,64.5):4;

  // Foot contact state (world meters, Y-up, Z-forward).
  const feet = {
    L: { planted: true, x: -HIP_HALF_WIDTH, y: 0, z: 0, startX: -HIP_HALF_WIDTH, startZ: 0, targetX: -HIP_HALF_WIDTH, targetZ: 0, swingT: 0 },
    R: { planted: true, x: HIP_HALF_WIDTH, y: 0, z: 0, startX: HIP_HALF_WIDTH, startZ: 0, targetX: HIP_HALF_WIDTH, targetZ: 0, swingT: 0 },
  };
  let lastFootSwap = 'R';

  // Local joint angles and an upstream-to-downstream motion signal.
  // The signal transports changes along the chain before they drive the
  // bounded springs, so distal bends follow the body rather than a clock.
  const tailYaw = new Float32Array(TAIL_BONE_COUNT);
  const tailYawV = new Float32Array(TAIL_BONE_COUNT);
  const tailPitch = new Float32Array(TAIL_BONE_COUNT);
  const tailPitchV = new Float32Array(TAIL_BONE_COUNT);
  const tailRoll = new Float32Array(TAIL_BONE_COUNT);
  const tailRollV = new Float32Array(TAIL_BONE_COUNT);
  const tailDriveYaw = new Float32Array(TAIL_BONE_COUNT);
  const tailDrivePitch = new Float32Array(TAIL_BONE_COUNT);
  const tailWorldX = new Float32Array(TAIL_BONE_COUNT);
  const tailWorldY = new Float32Array(TAIL_BONE_COUNT);
  const tailWorldZ = new Float32Array(TAIL_BONE_COUNT);
  const tailWorldPitch = new Float32Array(TAIL_BONE_COUNT);
  // The middle tissue takes a load from the same ribcage; the broad flukes
  // follow later. These are passive filters, not another oscillator or clip.
  let breathMiddle=0,breathDistal=0;
  const respiratoryArc=[0,.024,.052,.035,-.024,-.043,-.044];
  let prevCumRoll = 0;
  let flukeRollL = 0;
  let flukeRollR = 0;
  let prevRootYaw = 0;
  let prevRootYawRate = 0;
  let prevRootY = 0;
  let prevRootVelX = 0;
  let prevRootVelY = 0;
  let prevRootVelZ = 0;

  // Secondary spring-bone states (angle + velocity).
  const secPos = new Float32Array(SECONDARY_NAMES.length);
  const secVel = new Float32Array(SECONDARY_NAMES.length);

  // Pre-allocated tail bone export records.
  const tailBoneRecords = Array.from({ length: TAIL_BONE_COUNT }, (_, i) => ({
    name: `Tail_0${i + 1}`,
    pitch: 0,
    yaw: 0,
    roll: 0,
    x: 0,
    y: 0,
    z: 0,
  }));
  const tailAnglesExport = new Array(TAIL_BONE_COUNT).fill(0);
  const tailPitchExport = new Array(TAIL_BONE_COUNT).fill(0);
  const tailLocalPitchExport = new Array(TAIL_BONE_COUNT).fill(0);
  const tailRollExport = new Array(TAIL_BONE_COUNT).fill(0);
  const flukeTips = {
    L: { x: -FLUKE_HALF_SPAN, y: 0.09, z: -0.45, roll: 0 },
    R: { x: FLUKE_HALF_SPAN, y: 0.09, z: -0.45, roll: 0 },
  };
  let travelAccum = 0;
  let blinkTimer = 0;
  let nextBlinkAt = 3.2;
  let locomotion = 'ground';
  let swimBlend = 0;
  let tailShapeBlend = 0;

  function reset(rootX = 0, rootZ = 0, rootYaw = 0) {
    const cosY = Math.cos(rootYaw);
    const sinY = Math.sin(rootYaw);
    feet.L.planted = true;
    feet.L.x = rootX - HIP_HALF_WIDTH * cosY;
    feet.L.z = rootZ + HIP_HALF_WIDTH * sinY;
    feet.L.y = 0;
    feet.L.swingT = 0;
    feet.R.planted = true;
    feet.R.x = rootX + HIP_HALF_WIDTH * cosY;
    feet.R.z = rootZ - HIP_HALF_WIDTH * sinY;
    feet.R.y = 0;
    feet.R.swingT = 0;
    lastFootSwap = 'R';

    tailYaw.fill(0);
    tailYawV.fill(0);
    tailRoll.fill(0);
    tailRollV.fill(0);
    tailDriveYaw.fill(0);
    tailDrivePitch.fill(0);
    for (let i = 0; i < TAIL_BONE_COUNT; i++) {
      tailPitch[i] = i === 0 ? TAIL_REST_WORLD_PITCH[0] : (TAIL_REST_WORLD_PITCH[i] - TAIL_REST_WORLD_PITCH[i - 1]);
      tailPitchV[i] = 0;
    }
    breathMiddle=breathDistal=0;
    prevCumRoll = 0;
    flukeRollL = 0;
    flukeRollR = 0;
    prevRootYaw = rootYaw;
    prevRootYawRate = 0;
    prevRootY = 0;
    prevRootVelX = 0;
    prevRootVelY = 0;
    prevRootVelZ = 0;
    secPos.fill(0);
    secVel.fill(0);
    travelAccum = 0;
    blinkTimer = 0;
    nextBlinkAt = 3.2;
    locomotion = 'ground';
    swimBlend = 0;
    tailShapeBlend = 0;
    tailController.reset();
    evaluateTailFK(rootX, 0, rootZ, rootYaw, 0);
  }

  function evaluateTailFK(rootX, rootYOffset, rootZ, rootYaw, tailBasePitchOff) {
    const { origin } = tailSpan({ rootPosition: [rootX, rootYOffset, rootZ], rootYaw }, tailGroundY);
    let [px, py, pz] = origin;

    let cumYaw = rootYaw;
    let cumPitch = 0;
    let cumRoll = 0;

    for (let i = 0; i < TAIL_BONE_COUNT; i++) {
      const nextYaw = clamp(cumYaw + tailYaw[i], rootYaw - TAIL_MAX_CUMULATIVE_YAW, rootYaw + TAIL_MAX_CUMULATIVE_YAW);
      if (nextYaw !== cumYaw + tailYaw[i]) tailYawV[i] *= 0.2;
      tailYaw[i] = nextYaw - cumYaw;
      cumYaw = nextYaw;
      const previousPitch = cumPitch;
      cumPitch = clamp(cumPitch + tailPitch[i] + (i === 0 ? tailBasePitchOff : 0), TAIL_MIN_CUMULATIVE_PITCH, TAIL_MAX_CUMULATIVE_PITCH);
      tailPitch[i] = cumPitch - previousPitch - (i === 0 ? tailBasePitchOff : 0);
      cumRoll += tailRoll[i];

      // Enforce per-bone twist and hard cumulative anti-flip roll limits
      if (Math.abs(cumRoll) > maxFlukeRoll) {
        const clamped = Math.sign(cumRoll) * maxFlukeRoll;
        tailRoll[i] -= (cumRoll - clamped);
        tailRollV[i] *= -0.1;
        cumRoll = clamped;
      }

      const segLen = TAIL_SEG_LENGTHS[i];
      // Minimum pitch needed so segment tip satisfies y >= tailGroundY
      const minSin = clamp((tailGroundY - py) / segLen, -1, 1);
      const minPitch = Math.asin(minSin);
      if (cumPitch < minPitch) {
        const correction = minPitch - cumPitch;
        tailPitch[i] += correction;
        if (tailPitchV[i] < 0) tailPitchV[i] = 0;
        cumPitch = minPitch;
      }

      const cp = Math.cos(cumPitch);
      const sp = Math.sin(cumPitch);
      // Tail points aft along (-sin(yaw), sin(pitch), -cos(yaw))
      const dx = -Math.sin(cumYaw) * cp * segLen;
      const dy = sp * segLen;
      const dz = -Math.cos(cumYaw) * cp * segLen;

      px += dx;
      py += dy;
      pz += dz;

      // Exact floating-point guard on floor contact plane
      if (py < tailGroundY) {
        py = tailGroundY;
        if (tailPitchV[i] < 0) tailPitchV[i] = 0;
      }

      tailWorldX[i] = px;
      tailWorldY[i] = py;
      tailWorldZ[i] = pz;
      tailWorldPitch[i] = cumPitch;
    }

    // Fluke tip floor contact constraint: flatten axial roll first so neither tip clips floor
    const endIdx = TAIL_BONE_COUNT - 1;
    const endX = tailWorldX[endIdx];
    const endY = tailWorldY[endIdx];
    const endZ = tailWorldZ[endIdx];

    const clearance = Math.max(0, endY - tailGroundY);
    const maxRollForFloor = Math.asin(clamp(clearance / FLUKE_HALF_SPAN, 0, 1));
    const safeRollLimit = Math.min(maxFlukeRoll, maxRollForFloor);
    let safeCumRoll = clamp(cumRoll, -safeRollLimit, safeRollLimit);

    // Distribute the floor correction along the chain, preserving per-segment
    // twist limits instead of forcing a large counter-twist into the tip.
    if (safeCumRoll !== cumRoll) {
      const scale = Math.abs(cumRoll) > 1e-6 ? safeCumRoll / cumRoll : 0;
      for (let i = 0; i < TAIL_BONE_COUNT; i++) {
        tailRoll[i] *= scale;
        tailRollV[i] *= 0.3;
      }
    }

    prevCumRoll = safeCumRoll;

    // Slight symmetric wing flex keeping both flukes well below anti-flip threshold
    const passiveWing=.040*breathDistal;
    const rawL = clamp(safeCumRoll + 0.025 * Math.sin(cumYaw * 2.0) + passiveWing, -safeRollLimit, safeRollLimit);
    const rawR = clamp(safeCumRoll - 0.025 * Math.sin(cumYaw * 2.0) - passiveWing, -safeRollLimit, safeRollLimit);
    if (Math.abs(rawL - rawR) > MAX_FLUKE_DIFF_ROLL) {
      const mid = 0.5 * (rawL + rawR);
      flukeRollL = mid + Math.sign(rawL - rawR) * (MAX_FLUKE_DIFF_ROLL * 0.5);
      flukeRollR = mid - Math.sign(rawL - rawR) * (MAX_FLUKE_DIFF_ROLL * 0.5);
    } else {
      flukeRollL = rawL;
      flukeRollR = rawR;
    }

    const sideCos = Math.cos(cumYaw);
    const sideSin = Math.sin(cumYaw);
    const fwdX = -Math.sin(cumYaw);
    const fwdZ = -Math.cos(cumYaw);

    const tipYL = Math.max(tailGroundY, endY + Math.sin(flukeRollL) * FLUKE_HALF_SPAN);
    const tipYR = Math.max(tailGroundY, endY - Math.sin(flukeRollR) * FLUKE_HALF_SPAN);

    flukeTips.L.x = endX - sideCos * FLUKE_HALF_SPAN * Math.cos(flukeRollL) + fwdX * FLUKE_AFT_OFFSET;
    flukeTips.L.y = tipYL;
    flukeTips.L.z = endZ + sideSin * FLUKE_HALF_SPAN * Math.cos(flukeRollL) + fwdZ * FLUKE_AFT_OFFSET;
    flukeTips.L.roll = flukeRollL;

    flukeTips.R.x = endX + sideCos * FLUKE_HALF_SPAN * Math.cos(flukeRollR) + fwdX * FLUKE_AFT_OFFSET;
    flukeTips.R.y = tipYR;
    flukeTips.R.z = endZ - sideSin * FLUKE_HALF_SPAN * Math.cos(flukeRollR) + fwdZ * FLUKE_AFT_OFFSET;
    flukeTips.R.roll = flukeRollR;
  }

  function updateFootIK(q, v, rootX, rootZ, rootYaw, velX, velZ, dt, navigation, settling, routeSupport) {
    const cosY = Math.cos(rootYaw);
    const sinY = Math.sin(rootYaw);
    const hipLX = rootX - HIP_HALF_WIDTH * cosY;
    const hipLZ = rootZ + HIP_HALF_WIDTH * sinY;
    const hipRX = rootX + HIP_HALF_WIDTH * cosY;
    const hipRZ = rootZ - HIP_HALF_WIDTH * sinY;
    const hipY = Math.max(0.18, HIP_HEIGHT + q[2]);

    const anchorL=routeSupport?.finalFeet?.L??routeSupport?.turnFeet?.L??[hipLX,hipLZ],anchorR=routeSupport?.finalFeet?.R??routeSupport?.turnFeet?.R??[hipRX,hipRZ];
    const distL = Math.hypot(feet.L.x - anchorL[0], feet.L.z - anchorL[1]);
    const distR = Math.hypot(feet.R.x - anchorR[0], feet.R.z - anchorR[1]);
    const learned = navigation?.source === 'neural';
    const leadTime = learned ? navigation.swingDuration * 0.5 : 0.14;
    const leadX=clamp(velX*leadTime+finiteOr(routeSupport?.lead?.[0]),-.09,.09);
    const leadZ=clamp(velZ*leadTime+finiteOr(routeSupport?.lead?.[1]),-.09,.09);

    // Advance active swing feet. Walking retains a planted foot; a learned
    // fast gait may briefly overlap the two swings and enter flight.
    for (const side of ['L', 'R']) {
      const f = feet[side];
      if (!f.planted) {
        const planned=routeSupport?.plannedSwing?.side===side?routeSupport.plannedSwing:null;
        const ownedArc=planned?.phaseArc;
        if(ownedArc&&f.phaseArcToken!==ownedArc.token){f.phaseArcToken=ownedArc.token;f.startX=f.x;f.startZ=f.z;f.startY=f.y;f.swingT=0;}
        if(!ownedArc&&f.phaseArcToken!==undefined){f.phaseArcToken=undefined;f.startX=f.x;f.startZ=f.z;f.startY=f.y;f.swingT=0;}
        if(Number.isFinite(planned?.footPathProgress))f.swingT=Math.max(f.swingT,Math.min(1,planned.footPathProgress));
        else f.swingT += dt / (planned?.duration ?? navigation?.swingDuration ?? SWING_DURATION);
        const [hipX,hipZ]=side==='L'?anchorL:anchorR;
        // A measured travelling swing keeps its committed landing until real
        // contact; a revoked route returns to the safe local replant owner.
        f.targetX = planned?.target[0] ?? hipX + leadX;
        f.targetZ = planned?.target[1] ?? hipZ + leadZ;
        const u = Math.min(1, f.swingT);
        const arc=planned?.phaseArc,t=2*u-1;
        const poly=c=>c[0]+c[1]*t+c[2]*t*t;
        const s = arc?clamp(u*u*(3-2*u)+(u*(1-u))**2*poly(arc.horizontal),0,1):u*u*(3-2*u);
        const x = f.startX + (f.targetX - f.startX) * s;
        const z = f.startZ + (f.targetZ - f.startZ) * s;
        const y = arc?(1-s)*(f.startY??0)+Math.max(0,Math.sin(u*Math.PI)*poly(arc.vertical))*Math.max(0,arc.lift-(f.startY??0)):(1-s)*(f.startY??0)+Math.sin(u * Math.PI) * (navigation?.footLift ?? 0.032);
        const delta = Math.hypot(x - f.x, y - f.y, z - f.z);
        const rate = learned && delta > 2.9 * dt ? 2.9 * dt / delta : 1;
        f.x += (x - f.x) * rate;
        f.z += (z - f.z) * rate;
        f.y += (y - f.y) * rate;
        if (f.swingT >= 1.0 && rate === 1) {
          f.planted = true;
          f.x = f.targetX;
          f.z = f.targetZ;
          f.y = 0;
          f.swingT = 0;f.startY=0;f.phaseArcToken=undefined;
          lastFootSwap = side;
        }
      }
    }

    // The trained overlap command requests flight during a fast gait. Release
    // the remaining support only when the other foot is close to touchdown,
    // never during a standing turn or while walking slowly.
    const speed = Math.hypot(velX, velZ);
    const swing = !feet.L.planted ? feet.L : !feet.R.planted ? feet.R : undefined;
    const overlap = learned && speed > .64 && navigation.flightOverlap > .018
      && swing && (1 - swing.swingT) * navigation.swingDuration <= navigation.flightOverlap;
    if ((feet.L.planted && feet.R.planted) || (overlap && (feet.L.planted || feet.R.planted))) {
      // A planted turn travels less than one walking stride. Replant one
      // foot at a time, or both heels would remain in their sideways stance.
      const trigger = routeSupport?.finalTrigger ?? (settling ? .021 : navigation?.strideTrigger ?? STRIDE_TRIGGER);
      const forced=feet.L.planted&&feet.R.planted&&['L','R'].includes(routeSupport?.forceSwing)?routeSupport.forceSwing:null;
      const needL = !routeSupport?.holdStep && feet.L.planted && distL > trigger;
      const needR = !routeSupport?.holdStep && feet.R.planted && distR > trigger;
      if (forced || needL || needR) {
        const pick = forced ?? ((needL && needR)
          ? (distL > distR ? 'L' : (distR > distL ? 'R' : (lastFootSwap === 'L' ? 'R' : 'L')))
          : (needL ? 'L' : 'R'));
        const f = feet[pick];
        const [hipX,hipZ]=pick==='L'?anchorL:anchorR;
        f.planted = false;
        f.swingT = 0;
        f.startX = f.x;
        f.startZ = f.z;f.startY=0;f.phaseArcToken=undefined;
        const planned=routeSupport?.plannedSwing?.side===pick?routeSupport.plannedSwing:null;
        f.targetX = planned?.target[0] ?? hipX + leadX;
        f.targetZ = planned?.target[1] ?? hipZ + leadZ;
      }
    }
    if (locomotion === 'ground' || locomotion === 'run') {
      locomotion = feet.L.planted || feet.R.planted ? 'ground' : 'run';
    }

    // Hard safety: ensure planted feet never drift beyond kinematic leg reach
    const ikL = solveTwoBoneLegIK(hipLX, hipY, hipLZ, feet.L.x, feet.L.y, feet.L.z, rootYaw);
    const ikR = solveTwoBoneLegIK(hipRX, hipY, hipRZ, feet.R.x, feet.R.y, feet.R.z, rootYaw);

    for (const [index, angle] of [ikL.swing, ikR.swing, ikL.knee, ikR.knee].entries()) {
      const i = 14 + index;
      if (learned) v[i] = clamp((angle - q[i]) / dt, -JOINT_LIMITS[i][2], JOINT_LIMITS[i][2]);
      q[i] = angle;
    }
  }

  // Learned vertical command, acceleration and floor constraints. On the
  // floor, hip compression keeps the support legs inside their reach.
  function updateAltitude(q, v, dt, navHeight, speed, navigation, routeSupport) {
    const previousY = q[2];
    const rising = navHeight > 0;
    if (!rising && locomotion === 'takeoff' && previousY <= 0) locomotion = 'ground';
    const terrestrial = locomotion === 'ground' || locomotion === 'run';
    const learned = navigation?.source === 'neural';
    const supportCompression = learned
      ? Math.min(.075, speed * .125 + Math.abs(v[3]) * .008)
      : Math.min(.035, speed * .09);
    let targetY = rising ? navHeight : (terrestrial ? -supportCompression : 0);
    let supportHeight = 1;
    if (learned && !rising && terrestrial) {
      // Anticipate support-leg extension about 50ms ahead before
      // commanding a vertical push, preserving continuous root velocity.
      const yaw = q[3] + v[3] * .05;
      const reach = THIGH_LEN + SHIN_LEN - .005;
      for (const side of ['L', 'R']) {
        const foot = feet[side];
        if (!foot.planted) continue;
        const offset = side === 'L' ? -HIP_HALF_WIDTH : HIP_HALF_WIDTH;
        // During calibrated final replant these anchors are the real rig's
        // neutral ankle chart. Its absolute asymmetric offset is not
        // synthetic logical leg extension. Check residual from that anchor;
        // the actual rig IK still clamps its own measured leg reach.
        const actual=routeSupport?.geometryCalibrated?routeSupport.finalFeet?.[side]:null;
        const horizontal = Math.hypot(
          foot.x - ((actual?.[0]??(q[0]+offset*Math.cos(yaw)))+v[0]*.05),
          foot.z - ((actual?.[1]??(q[1]-offset*Math.sin(yaw)))+v[1]*.05),
        );
        const maxHeight = foot.y - HIP_HEIGHT + Math.sqrt(Math.max(0, reach * reach - horizontal * horizontal));
        supportHeight = Math.min(supportHeight, maxHeight);
      }
      targetY = Math.min(targetY, supportHeight);
    }
    const error = targetY - previousY;
    const desired = !rising && terrestrial
      ? clamp(error * 4, -.2, .2)
      : clamp(finiteOr(navigation?.rootVelY, 0), -.76, .76);
    const swing = !feet.L.planted ? feet.L : !feet.R.planted ? feet.R : undefined;
    const preparingFlight = learned && speed > .64 && navigation.flightOverlap > .018
      && swing && (1 - swing.swingT) * navigation.swingDuration <= navigation.flightOverlap + .035;
    if (!rising && locomotion === 'run') {
      // While neither foot is planted the center of mass is ballistic. Its
      // velocity is inherited from the support-driven takeoff.
      v[2] -= 9.81 * dt;
    } else if (!rising && terrestrial && preparingFlight) {
      const push = Math.min(9.81 * navigation.flightOverlap / 2, (supportHeight - previousY) * 6);
      v[2] = approach(v[2], clamp(push, -.3, .35), 6.5 * dt);
    } else {
      v[2] = approach(v[2], desired, MAX_ROOT_ACCEL * dt);
    }
    let nextY = clamp(previousY + v[2] * dt, JOINT_LIMITS[2][0], 1.0);
    if (!rising && !terrestrial) {
      nextY = Math.max(0, nextY);
      if (nextY < 0.001 && Math.abs(v[2]) < 0.025) nextY = 0;
    }
    q[2] = nextY;
    v[2] = (q[2] - previousY) / dt;
    if (rising) {
      locomotion = q[2] >= Math.min(0.09, navHeight * 0.9) ? 'swim' : 'takeoff';
    } else if (!terrestrial) {
      locomotion = 'landing';
    }
  }

  function updateSwimFeet(q, v, dt, navigation) {
    const rootX = q[0];
    const rootZ = q[1];
    const rootYaw = q[3];
    const cosY = Math.cos(rootYaw);
    const sinY = Math.sin(rootYaw);
    const hipY = HIP_HEIGHT + q[2];
    const tuck = clamp(q[2] / 0.16, 0, 1);

    for (const [index, side] of ['L', 'R'].entries()) {
      const f = feet[side];
      const offset = side === 'L' ? -HIP_HALF_WIDTH : HIP_HALF_WIDTH;
      const hipX = rootX + offset * cosY;
      const hipZ = rootZ - offset * sinY;
      // Release from the current contact, keeping feet continuous through the
      // transition. Legs tuck with tail motion and extend as the floor approaches.
      // A suspended body carries the legs under the pelvis as thrust dies
      // away. Phase-dependent kicks belong to active swimming.
      const thrust = clamp(Math.hypot(v[0], v[1], v[2]) / .42, 0, 1);
      const learnedTuck = .006 + ((navigation?.swimTuck ?? .035) - .006) * thrust;
      const aft = -learnedTuck * tuck * (index === 0 ? .85 : 1.15);
      if (!(locomotion === 'landing' && q[2] === 0 && f.planted)) {
        f.planted = false;
        f.x = approach(f.x, hipX + aft * sinY, 1.35 * dt);
        f.z = approach(f.z, hipZ + aft * cosY, 1.35 * dt);
        f.y = Math.max(0, hipY - LEG_MAX_REACH, approach(f.y, q[2] + learnedTuck * tuck, 1.25 * dt));
      }
      const angles = solveTwoBoneLegIK(hipX, hipY, hipZ, f.x, f.y, f.z, rootYaw);
      const oldSwing = q[14 + index];
      const oldKnee = q[16 + index];
      q[14 + index] = angles.swing;
      q[16 + index] = angles.knee;
      v[14 + index] = (angles.swing - oldSwing) / dt;
      v[16 + index] = (angles.knee - oldKnee) / dt;
      // The ground solver resumes with these exact touchdown points.
      if (locomotion === 'landing' && q[2] === 0 && f.y < 0.001) {
        f.y = 0;
        f.planted = true;
        f.swingT = 0;
      }
    }
    if (feet.L.planted && feet.R.planted) locomotion = 'ground';
  }

  function updateTailDynamics(q, phase, dt, rootVelX, rootVelZ, tailActivity, tailControl, touchLift=0, tailGesture, caudalLoad=0) {
    const rootX = q[0];
    const rootZ = q[1];
    const rootYOff = q[2];
    const rootYaw = q[3];
    const quietLoad=clamp(finiteOr(caudalLoad),0,1)*(1-swimBlend);
    breathMiddle+=(quietLoad-breathMiddle)*-Math.expm1(-dt/.18);
    breathDistal+=(breathMiddle-breathDistal)*-Math.expm1(-dt/.28);

    const yawRate = clamp(angleDelta(rootYaw, prevRootYaw) / dt, -5.0, 5.0);
    const yawAccel = clamp((yawRate - prevRootYawRate) / dt, -20, 20);
    const rootVelY = clamp((rootYOff - prevRootY) / dt, -2, 2);
    const ax = clamp((rootVelX - prevRootVelX) / dt, -6, 6);
    const az = clamp((rootVelZ - prevRootVelZ) / dt, -6, 6);
    const ay = clamp((rootVelY - prevRootVelY) / dt, -8, 8);
    const sinYaw = Math.sin(rootYaw);
    const cosYaw = Math.cos(rootYaw);
    const lateralVel = rootVelX * cosYaw - rootVelZ * sinYaw;
    const lateralAccel = ax * cosYaw - az * sinYaw;
    const forwardAccel = ax * sinYaw + az * cosYaw;

    const baseYawCmd = q[18];
    const basePitchCmd = q[19];
    const waveAmp = clamp(q[20], 0.0, 0.85);
    const flukeTrim = clamp(q[21], -0.28, 0.28);
    const activity = clamp(finiteOr(tailActivity, waveAmp), 0, 1);
    const control = tailController.update(q, tailControl, dt);
    tailShapeBlend = control.shapeBlend;
    const bodyMotion = clamp(Math.hypot(rootVelX, rootVelY, rootVelZ) / 0.7, 0, 1);
    // The policy's phase supplies a stroke; intent and movement determine
    // how much of that stroke actually reaches the tail. Expressive intent
    // can move a resting tail without requiring the body to travel.
    // The engine provides an event lane. A persistent affect must not turn
    // the navigation phase into a stationary caudal oscillator. Explicit low
    // level activity input remains available for policy/controller diagnostics.
    const actualSpeed = Math.hypot(rootVelX, rootVelY, rootVelZ);
    const expressive = clamp((activity - 0.20) / 0.80, 0, 1)
      * (tailGesture ? Math.max(swimBlend, clamp((actualSpeed - .025) / .20, 0, 1)) : 1);
    const gestureYaw = finiteOr(tailGesture?.[0]) * (1-bodyMotion);
    const gesturePitch = finiteOr(tailGesture?.[1]) * (1-bodyMotion);
    const effort = Math.max(bodyMotion, expressive);
    // The learned gait runs continuously. A stationary, calm body releases it; explicit tail controls, touch and segment inertia still update.
    const phaseGain = clamp((effort - 0.025) / 0.25, 0, 1);
    const stroke = Math.sin(phase) * waveAmp * (0.045 + 0.70 * effort) * phaseGain;
    const rootYawDrive = clamp(
      baseYawCmd * 0.72 * phaseGain - yawRate * 0.18 - yawAccel * 0.015
        - lateralVel * 0.26 - lateralAccel * 0.055
        + stroke * (0.20 + 0.80 * effort) * (1 - swimBlend * 0.5) + gestureYaw,
      -0.72, 0.72,
    );
    const rootPitchDrive = clamp(
      (basePitchCmd * 0.58 + q[9] * 0.16) * phaseGain - forwardAccel * 0.045
        - ay * 0.035 - rootVelY * 0.12 + stroke * (0.08 + 0.16 * effort + 0.95 * swimBlend) + gesturePitch,
      -0.36, 0.42,
    );

    // Update tip-to-root so each segment sees the previous tick's upstream
    // signal. The distal tail retains its former direction during a reversal.
    for (let i = TAIL_BONE_COUNT - 1; i >= 0; i--) {
      const t = i / (TAIL_BONE_COUNT - 1);
      const rate = i === 0 ? 18 : 13 - t * 4;
      const alpha = 1 - Math.exp(-rate * dt);
      tailDriveYaw[i] += ((i === 0 ? rootYawDrive : tailDriveYaw[i - 1]) - tailDriveYaw[i]) * alpha;
      tailDrivePitch[i] += ((i === 0 ? rootPitchDrive : tailDrivePitch[i - 1]) - tailDrivePitch[i]) * alpha;
    }

    // 2nd-order inertia chain along Tail_01..Tail_07
    const prevRollTotal = prevCumRoll;
    const dynamicGain = control.dynamicGain;
    for (let i = 0; i < TAIL_BONE_COUNT; i++) {
      const t = i / (TAIL_BONE_COUNT - 1);
      // The tail root is stiff, the tip is softer and underdamped. Contact
      // adds drag before the floor projection, reducing rebound into support.
      const stiffness = 76 - t * 35;
      const dragging = tailWorldY[i] <= tailGroundY + 0.006 ? 1 : 0;
      const damping = 10.5 - t * 3 + dragging * 2.5;
      const previousYawDrive = i === 0 ? 0 : tailDriveYaw[i - 1];
      const previousPitchDrive = i === 0 ? 0 : tailDrivePitch[i - 1];
      // Neighbor differences create local curvature where movement changes
      // direction. Steady drive bends the whole chain gently; a reversal
      // bends upstream and downstream in opposite directions.
      const dynamicsYaw =
        i === 0 ? tailDriveYaw[i] * 0.72
          : tailDriveYaw[i] * (0.16 + 0.13 * t) + (tailDriveYaw[i] - previousYawDrive) * 0.92;
      // Active muscles can also bend the individual sections. Their
      // command shares the learned phase with a spatial lag down the chain;
      // this preserves the stroke at faster policy rhythms where the passive
      // propagation alone is naturally strongly attenuated.
      const activeBend = i === 0 ? 0 : Math.sin(phase - 1.8 * t) * waveAmp * expressive * phaseGain * (0.14 + 0.16 * t);
      const targetYaw = clamp(control.yaw[i] + (dynamicsYaw + activeBend) * dynamicGain, -TAIL_MAX_LOCAL_YAW, TAIL_MAX_LOCAL_YAW);
      const restLocalPitch = i === 0 ? TAIL_REST_WORLD_PITCH[0] : (TAIL_REST_WORLD_PITCH[i] - TAIL_REST_WORLD_PITCH[i - 1]);
      const pitchBend = i === 0 ? tailDrivePitch[i] * 0.6
        : tailDrivePitch[i] * (0.15 + 0.12 * t) + (tailDrivePitch[i] - previousPitchDrive) * 0.86;
      const targetPitch = (tailShapeBlend > 0.001 ? control.pitch[i] : restLocalPitch)
        + (pitchBend + (i === TAIL_BONE_COUNT - 1 ? flukeTrim * phaseGain : 0)) * dynamicGain
        + (i<4?breathMiddle:breathDistal)*respiratoryArc[i]
        + touchLift*(.018+.072*t); // small distributed deflection, before spring/floor limits

      // Gentle banking roll driven by yaw turn & wave, tightly capped per-bone
      const targetRoll = clamp(
        tailDriveYaw[i] * (0.055 + 0.04 * t) + (tailDriveYaw[i] - previousYawDrive) * 0.05,
        -MAX_TAIL_TWIST_PER_BONE,
        MAX_TAIL_TWIST_PER_BONE,
      );

      tailYawV[i] += (stiffness * (targetYaw - tailYaw[i]) - damping * tailYawV[i]) * dt;
      tailYawV[i] = clamp(tailYawV[i], -4.0, 4.0);
      tailYaw[i] = clamp(tailYaw[i] + tailYawV[i] * dt, -TAIL_MAX_LOCAL_YAW, TAIL_MAX_LOCAL_YAW);

      tailPitchV[i] += (stiffness * (targetPitch - tailPitch[i]) - (damping + dragging * 3) * tailPitchV[i]) * dt;
      tailPitchV[i] = clamp(tailPitchV[i], -2.8, 2.8);
      tailPitch[i] = clamp(tailPitch[i] + tailPitchV[i] * dt, -1.25, 1.25);

      tailRollV[i] += (stiffness * (targetRoll - tailRoll[i]) - (damping + 4.0) * tailRollV[i]) * dt;
      tailRollV[i] = clamp(tailRollV[i], -1.2, 1.2);
      const maxStepTwist = MAX_FLUKE_ROLL_RATE * dt / TAIL_BONE_COUNT;
      const nextRoll = tailRoll[i] + clamp(tailRollV[i] * dt, -maxStepTwist, maxStepTwist);
      tailRoll[i] = clamp(nextRoll, -MAX_TAIL_TWIST_PER_BONE, MAX_TAIL_TWIST_PER_BONE);
    }

    // Rate-limit total cumulative roll across the chain to eliminate sudden flips/sign inversions
    let rawCumRoll = 0;
    for (let i = 0; i < TAIL_BONE_COUNT; i++) rawCumRoll += tailRoll[i];
    const maxDelta = MAX_FLUKE_ROLL_RATE * dt;
    const boundedCum = clamp(rawCumRoll, prevRollTotal - maxDelta, prevRollTotal + maxDelta);
    if (Math.abs(rawCumRoll - boundedCum) > 1e-6 && Math.abs(rawCumRoll) > 1e-6) {
      const scale = boundedCum / rawCumRoll;
      for (let i = 0; i < TAIL_BONE_COUNT; i++) {
        tailRoll[i] *= scale;
        tailRollV[i] *= 0.4;
      }
    }

    evaluateTailFK(rootX, rootYOff, rootZ, rootYaw, 0);

    prevRootYaw = rootYaw;
    prevRootYawRate = yawRate;
    prevRootY = rootYOff;
    prevRootVelX = rootVelX;
    prevRootVelY = rootVelY;
    prevRootVelZ = rootVelZ;

    exportTail();
  }

  function exportTail() {
    for (let i = 0; i < TAIL_BONE_COUNT; i++) {
      tailAnglesExport[i] = tailYaw[i];
      tailPitchExport[i] = tailWorldPitch[i];
      const restLocalPitch = i === 0 ? TAIL_REST_WORLD_PITCH[0] : TAIL_REST_WORLD_PITCH[i] - TAIL_REST_WORLD_PITCH[i - 1];
      tailLocalPitchExport[i] = tailPitch[i] - restLocalPitch;
      tailRollExport[i] = tailRoll[i];
      const rec = tailBoneRecords[i];
      rec.pitch = tailWorldPitch[i];
      rec.yaw = tailYaw[i];
      rec.roll = tailRoll[i];
      rec.x = tailWorldX[i];
      rec.y = tailWorldY[i];
      rec.z = tailWorldZ[i];
    }
  }

  function updateSecondarySprings(q, v, dt, rootVelX, rootVelZ, finEar) {
    const speed = Math.hypot(rootVelX, rootVelZ);
    const headYawV = v[4];
    const headRollV = v[6];
    const headPitch = q[5];
    const chestPitch = q[8];

    // [hairL, hairR, hairBack, finEarL, finEarR, skirtF, skirtB, skirtL, skirtR]
    const targets = [
      clamp(-headRollV * 0.08 + speed * 0.12, -0.35, 0.35),
      clamp(-headRollV * 0.08 - speed * 0.12, -0.35, 0.35),
      clamp(headPitch * 0.25 + speed * 0.32, -0.25, 0.48),
      clamp(-headYawV * 0.09 + q[25] * 0.18 + q[24] * 0.12 + finiteOr(finEar?.left) * 0.32, -0.48, 0.48),
      clamp(headYawV * 0.09 + q[25] * 0.18 - q[24] * 0.06 + finiteOr(finEar?.right) * 0.32, -0.48, 0.48),
      clamp(chestPitch * 0.15 + speed * 0.18, -0.22, 0.40),
      clamp(-chestPitch * 0.12 + speed * 0.28, -0.22, 0.45),
      clamp(headRollV * 0.04 + speed * 0.15, -0.30, 0.30),
      clamp(-headRollV * 0.04 - speed * 0.15, -0.30, 0.30),
    ];
    const stiffs = [58, 58, 48, 72, 72, 62, 54, 62, 62];
    const damps = [10, 10, 9.5, 11.5, 11.5, 10.5, 9.5, 10.5, 10.5];

    for (let i = 0; i < SECONDARY_NAMES.length; i++) {
      secVel[i] += (stiffs[i] * (targets[i] - secPos[i]) - damps[i] * secVel[i]) * dt;
      secVel[i] = clamp(secVel[i], -4.5, 4.5);
      secPos[i] = clamp(secPos[i] + secVel[i] * dt, -0.55, 0.55);
    }
  }

  function updateGaze(q, v, dt, target) {
    const dx = target[0] - q[0];
    const dy = target[1] - q[2] - EYE_HEIGHT;
    const dz = target[2] - q[1];
    // Near coincidence the azimuth is undefined. Let the eyes return to
    // center instead of turning the head 180 degrees as a point passes.
    const horizontal = Math.hypot(dx, dz);
    const targetYaw = angleDelta(Math.atan2(dx, dz), q[3] + q[7])
      * Math.min(1, horizontal / .25);
    const targetPitch = Math.atan2(-dy, Math.max(.18, horizontal)) - q[8] - q[9];
    // Use the head for larger rotations; keep the eye command independent of the
    // root destination and bounded in the eye's local frame.
    const desired = [
      [4, .65 * Math.tanh(targetYaw)], [5, .34 * Math.tanh(targetPitch * 1.5)],
      [BLENDSHAPE_START + 6, 0.5 + angleDelta(targetYaw, q[4]) / (2 * MAX_GAZE_YAW)],
      [BLENDSHAPE_START + 7, 0.5 + (targetPitch - q[5]) / (2 * MAX_GAZE_PITCH)],
    ];
    for (const [index, angle] of desired) {
      const [lo, hi, maxV] = JOINT_LIMITS[index];
      const error = clamp(angle, lo, hi) - q[index];
      const neck = index === 4 || index === 5;
      const speed = neck ? Math.min(maxV, 1.6) : maxV;
      v[index] = approach(v[index], clamp(error * (neck ? 6 : 10), -speed, speed), speed * 7 * dt);
      q[index] = clamp(q[index] + v[index] * dt, lo, hi);
    }
  }

  /**
   * Apply joint limits, 2-bone foot IK, 7-bone whale tail physics + floor/anti-flip,
   * secondary springs, and BlendShape clamping.
   */
  function apply(q, v, phase, rootVelX, rootVelZ, dt, autoBlink = true, controls = {}) {
    // 1. Clamp root motion so planted foot cannot overstretch before swing triggers.
    const rvx = approach(v[0], finiteOr(rootVelX, 0), MAX_ROOT_ACCEL * dt);
    const rvz = approach(v[1], finiteOr(rootVelZ, 0), MAX_ROOT_ACCEL * dt);
    const maxStep = 0.85 * dt;
    const stepX = clamp(rvx * dt, -maxStep, maxStep);
    const stepZ = clamp(rvz * dt, -maxStep, maxStep);

    const prevX = q[0];
    const prevZ = q[1];
    const owned=controls.routeSupport?.supportRoot;
    const validRoot=owned&&locomotion==='ground'&&controls.routeSupport.phase==='travel'&&Number.isFinite(owned.x)&&Number.isFinite(owned.z)&&Math.hypot(owned.x-prevX,owned.z-prevZ)<=maxStep+1e-9;
    q[0] = clamp(validRoot?owned.x:prevX+stepX,-rootXLimit,rootXLimit);
    q[1] = clamp(validRoot?owned.z:prevZ+stepZ,JOINT_LIMITS[1][0],JOINT_LIMITS[1][1]);
    const actualDx = q[0] - prevX;
    const actualDz = q[1] - prevZ;
    v[0] = actualDx / dt;
    v[1] = actualDz / dt;
    travelAccum += Math.hypot(actualDx, actualDz);

    const navigating = controls.navHeight !== undefined;
    if (navigating) updateAltitude(q, v, dt, controls.navHeight, Math.hypot(v[0], v[1]), controls.navigation,controls.routeSupport);
    const settling = Number.isFinite(controls.restYaw) && Math.hypot(v[0], v[1], v[2]) < .10;
    if (controls.navigation) {
      const desired = settling
        ? clamp(angleDelta(controls.restYaw, q[3]) * 4.2, -1.95, 1.95)
        : clamp(controls.navigation.yawRate, -3.0, 3.0);
      v[3] = approach(v[3], desired, 10 * dt);
      q[3] += v[3] * dt;
    }

    // 2. Enforce joint angle & velocity hard limits across all DOFs.
    for (let i = 2; i < POSE_DIM; i++) {
      if ((i === 2 && navigating) || (i === 3 && controls.navigation)) continue;
      const [lo, hi, maxV] = JOINT_LIMITS[i];
      const safeV = clamp(finiteOr(v[i], 0), -maxV, maxV);
      v[i] = safeV;
      q[i] = clamp(finiteOr(q[i], 0), lo, hi);
    }
    if (controls.gazeTarget) updateGaze(q, v, dt, controls.gazeTarget);

    // 3. Natural autonomous blink overlay (additive max into blink blendshape).
    let autoBlinkAmt = 0;
    if (autoBlink) {
      blinkTimer += dt;
      if (blinkTimer >= nextBlinkAt) {
        const elapsed = blinkTimer - nextBlinkAt;
        if (elapsed < 0.14) {
          autoBlinkAmt = Math.sin((elapsed / 0.14) * Math.PI);
        } else {
          blinkTimer = 0;
          nextBlinkAt = 2.8 + ((Math.sin(phase * 13.7 + q[0] * 7.1) * 0.5 + 0.5) * 2.2);
        }
      }
    }

    // 4. Two-Bone Foot IK & zero-sliding planted foot locking.
    if (locomotion === 'ground' || locomotion === 'run' || (locomotion === 'takeoff' && q[2] <= 0)) {
      updateFootIK(q, v, q[0], q[1], q[3], actualDx / dt, actualDz / dt, dt, controls.navigation, settling, controls.routeSupport);
    } else {
      updateSwimFeet(q, v, dt, controls.navigation);
    }

    // 5. 7-bone whale tail 2nd-order dynamics + floor contact + anti-flip hard constraint.
    swimBlend = approach(swimBlend, clamp(q[2] / 0.12, 0, 1) * (locomotion !== 'ground' ? 1 : 0), dt * 3);
    updateTailDynamics(q, phase, dt, actualDx / dt, actualDz / dt, controls.tailActivity, controls.tail, controls.touchLift, controls.tailGesture, controls.caudalLoad);

    // 6. Hair / FinEar / Skirt SpringBone secondary dynamics.
    updateSecondarySprings(q, v, dt, actualDx / dt, actualDz / dt, controls.finEar);

    return exportPose(q, v, phase, dt, autoBlinkAmt);
  }

  function rebaseGround(q,v,phase,previousPosition,dt=1/60){
    const dx=q[0]-previousPosition[0],dz=q[1]-previousPosition[2];
    for(const side of ['L','R']){
      const f=feet[side];
      f.x+=dx;f.z+=dz;f.startX+=dx;f.startZ+=dz;f.targetX+=dx;f.targetZ+=dz;
    }
    evaluateTailFK(q[0],q[2],q[1],q[3],0);exportTail();
    return exportPose(q,v,phase,dt,0);
  }

  function relocate(q, v, phase, previousPosition, dt = 1 / 60) {
    const [oldX, oldY, oldZ] = previousPosition;
    const dx = q[0] - oldX;
    const dy = q[2] - oldY;
    const dz = q[1] - oldZ;
    const wasAirborne = locomotion !== 'ground';
    locomotion = q[2] > 0 ? 'swim' : 'ground';
    const sinY = Math.sin(q[3]);
    const cosY = Math.cos(q[3]);
    for (const [index, side] of ['L', 'R'].entries()) {
      const foot = feet[side];
      const offset = side === 'L' ? -HIP_HALF_WIDTH : HIP_HALF_WIDTH;
      foot.planted = locomotion === 'ground';
      foot.x = wasAirborne && foot.planted ? q[0] + offset * cosY : foot.x + dx;
      foot.z = wasAirborne && foot.planted ? q[1] - offset * sinY : foot.z + dz;
      foot.y = foot.planted ? 0 : Math.max(0, foot.y + dy);
      foot.swingT = 0;
      foot.startX = foot.targetX = foot.x;
      foot.startZ = foot.targetZ = foot.z;
      if (foot.planted) {
        const angles = solveTwoBoneLegIK(q[0] + offset * cosY, HIP_HEIGHT, q[1] - offset * sinY, foot.x, 0, foot.z, q[3]);
        q[14 + index] = angles.swing;
        q[16 + index] = angles.knee;
      }
    }
    tailYawV.fill(0);
    tailPitchV.fill(0);
    tailRollV.fill(0);
    tailDriveYaw.fill(0);
    tailDrivePitch.fill(0);
    secVel.fill(0);
    prevRootYaw = q[3];
    prevRootYawRate = 0;
    prevRootY = q[2];
    prevRootVelX = 0;
    prevRootVelY = 0;
    prevRootVelZ = 0;
    swimBlend = clamp(q[2] / 0.12, 0, 1);
    evaluateTailFK(q[0], q[2], q[1], q[3], 0);
    exportTail();
    return exportPose(q, v, phase, dt, 0);
  }

  function exportPose(q, v, phase, dt, autoBlinkAmt) {
    // Strict BlendShape clamping: facial weights in [0, 1], gaze (eyeYaw/eyePitch) signed [-1, 1]
    //    matching packages/contracts/motion.mjs PoseFrame directly.
    const mouthGulpOpen = clamp(finiteOr(q[BLENDSHAPE_START + 0], 0), 0, 1);
    const cheekPuffChew = clamp(finiteOr(q[BLENDSHAPE_START + 1], 0), 0, 1);
    const eyePeekCurious = clamp(finiteOr(q[BLENDSHAPE_START + 2], 0), 0, 1);
    const eyeHappyArc = clamp(finiteOr(q[BLENDSHAPE_START + 3], 0), 0, 1);
    const blink = clamp(Math.max(finiteOr(q[BLENDSHAPE_START + 4], 0), autoBlinkAmt), 0, 1);
    const jawOpen = clamp(finiteOr(q[BLENDSHAPE_START + 5], 0), 0, 1);
    const eyeYawNorm = clamp(finiteOr(q[BLENDSHAPE_START + 6], 0.5), 0, 1);
    const eyePitchNorm = clamp(finiteOr(q[BLENDSHAPE_START + 7], 0.5), 0, 1);
    const eyeYawSigned = clamp((eyeYawNorm - 0.5) * 2, -1, 1);
    const eyePitchSigned = clamp((eyePitchNorm - 0.5) * 2, -1, 1);

    const secondary = {};
    for (let i = 0; i < SECONDARY_NAMES.length; i++) {
      secondary[SECONDARY_NAMES[i]] = secPos[i];
    }

    // Blender/Three.js-friendly joint map.
    return {
      rootPosition: [q[0], q[2], q[1]],
      rootVelocity: [v[0], v[2], v[1]],
      dtMs: dt * 1000,
      rootYaw: q[3],
      headYaw: q[4],
      headPitch: q[5],
      headRoll: q[6],
      chestYaw: q[7],
      chestPitch: q[8],
      spinePitch: q[9],
      shoulderYawL: q[10],
      shoulderYawR: q[11],
      armPitchL: q[12],
      armPitchR: q[13],
      legSwingL: q[14],
      legSwingR: q[15],
      kneeBendL: q[16],
      kneeBendR: q[17],
      tailAngles: tailAnglesExport.slice(),
      tailPitch: tailPitchExport.slice(),
      tailLocalPitch: tailLocalPitchExport.slice(),
      tailRoll: tailRollExport.slice(),
      tailShapeBlend,
      tailBones: tailBoneRecords.map(b => ({ ...b })),
      flukeRollL,
      flukeRollR,
      flukeTips: {
        L: { ...flukeTips.L },
        R: { ...flukeTips.R },
      },
      footReferenceHalfWidth: HIP_HALF_WIDTH,
      footContacts: {
        L: { planted: feet.L.planted, x: feet.L.x, y: feet.L.y, z: feet.L.z },
        R: { planted: feet.R.planted, x: feet.R.x, y: feet.R.y, z: feet.R.z },
      },
      locomotion,
      secondary,
      gaze: {
        yaw: eyeYawSigned * MAX_GAZE_YAW,
        pitch: eyePitchSigned * MAX_GAZE_PITCH,
      },
      blendShapes: {
        Mouth_Gulp_Open: mouthGulpOpen,
        Cheek_Puff_Chew: cheekPuffChew,
        Eye_Peek_Curious: eyePeekCurious,
        Eye_Happy_Arc: eyeHappyArc,
        blink,
        jawOpen,
        eyeYaw: eyeYawSigned,
        eyePitch: eyePitchSigned,
      },
      travel: travelAccum,
      phase,
    };
  }

  reset(0, 0, 0);

  return Object.freeze({
    apply,
    reset,
    relocate,
    rebaseGround,
    tailGroundY,
    maxFlukeRoll,
  });
}
