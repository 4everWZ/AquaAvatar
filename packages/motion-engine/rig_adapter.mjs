// Canonical Chibi v1 rig adapter (41 bones / 56 BlendShapes).
// Maps motion-engine PoseFrame outputs to unit quaternions (meters, Y-up, Z-forward)
// and full ARKit52 + AI Care custom BlendShapes, plus contract PoseFrame emission.
// Zero external dependencies and zero filesystem/bundler imports.

import {
  MOTION_CONTRACT_VERSION,
  CANONICAL_HUMANOID_BONES,
  CANONICAL_TAIL_BONES,
  CANONICAL_SECONDARY_BONES,
} from '../contracts/motion.mjs';

export const CHIBI_V1_BONES = Object.freeze([
  ...CANONICAL_HUMANOID_BONES,
  ...CANONICAL_TAIL_BONES,
  ...CANONICAL_SECONDARY_BONES,
]); // 23 + 9 + 9 = 41 bones

export const CHIBI_V1_ARKIT52 = Object.freeze([
  'eyeBlinkLeft', 'eyeLookDownLeft', 'eyeLookInLeft', 'eyeLookOutLeft',
  'eyeLookUpLeft', 'eyeSquintLeft', 'eyeWideLeft', 'eyeBlinkRight',
  'eyeLookDownRight', 'eyeLookInRight', 'eyeLookOutRight', 'eyeLookUpRight',
  'eyeSquintRight', 'eyeWideRight', 'jawForward', 'jawLeft',
  'jawRight', 'jawOpen', 'mouthClose', 'mouthFunnel',
  'mouthPucker', 'mouthLeft', 'mouthRight', 'mouthSmileLeft',
  'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthDimpleLeft',
  'mouthDimpleRight', 'mouthStretchLeft', 'mouthStretchRight', 'mouthRollLower',
  'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthPressLeft',
  'mouthPressRight', 'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthUpperUpLeft',
  'mouthUpperUpRight', 'browDownLeft', 'browDownRight', 'browInnerUp',
  'browOuterUpLeft', 'browOuterUpRight', 'cheekPuff', 'cheekSquintLeft',
  'cheekSquintRight', 'noseSneerLeft', 'noseSneerRight', 'tongueOut',
]); // 52 ARKit BlendShapes

export const CHIBI_V1_AI_CARE_BLENDSHAPES = Object.freeze([
  'Mouth_Gulp_Open',
  'Cheek_Puff_Chew',
  'Eye_Peek_Curious',
  'Eye_Happy_Arc',
]); // 4 AI Care custom BlendShapes

export const CHIBI_V1_BLENDSHAPES = Object.freeze([
  ...CHIBI_V1_ARKIT52,
  ...CHIBI_V1_AI_CARE_BLENDSHAPES,
]); // 56 BlendShapes total

function clamp01(v) {
  return !Number.isFinite(v) ? 0 : v < 0 ? 0 : v > 1 ? 1 : v;
}

function clampSigned(v) {
  return !Number.isFinite(v) ? 0 : v < -1 ? -1 : v > 1 ? 1 : v;
}

function finiteOr(v, fallback = 0) {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Convert intrinsic XYZ Euler angles (radians, right-handed Y-up Z-forward)
 * into a guaranteed unit quaternion [x, y, z, w].
 * @param {number} rx pitch around X
 * @param {number} ry yaw around Y
 * @param {number} rz roll around Z
 * @returns {[number, number, number, number]}
 */
export function eulerToQuat(rx, ry, rz) {
  const hx = finiteOr(rx) * 0.5;
  const hy = finiteOr(ry) * 0.5;
  const hz = finiteOr(rz) * 0.5;
  const cx = Math.cos(hx);
  const sx = Math.sin(hx);
  const cy = Math.cos(hy);
  const sy = Math.sin(hy);
  const cz = Math.cos(hz);
  const sz = Math.sin(hz);

  const x = sx * cy * cz + cx * sy * sz;
  const y = cx * sy * cz - sx * cy * sz;
  const z = cx * cy * sz + sx * sy * cz;
  const w = cx * cy * cz - sx * sy * sz;

  const inv = 1 / (Math.hypot(x, y, z, w) || 1);
  return [x * inv, y * inv, z * inv, w * inv];
}

/**
 * Emit a frozen contract-compliant PoseFrame accepted directly by
 * `validatePoseFrame()` in `packages/contracts/motion.mjs`.
 * Zero conversion hacks: `eyeYaw` / `eyePitch` are natively signed `[-1, 1]`.
 */
export function toContractPoseFrame(frame, opts = {}) {
  const timestampMs = finiteOr(opts.timestampMs ?? frame.timestampMs, 0);
  const dtMs = Math.max(0.001, finiteOr(opts.dtMs ?? frame.dtMs, 1000 / 60));
  const bs = frame.blendShapes ?? {};
  const fc = frame.footContacts ?? {};
  const floorContactTol = opts.tailContactTolerance ?? 0.008;
  const tailFloorY = finiteOr(opts.tailGroundY, 0.025);

  const flukeLY = frame.flukeTips?.L?.y;
  const flukeRY = frame.flukeTips?.R?.y;
  const airborne = frame.locomotion === 'swim' || frame.locomotion === 'landing'
    || (frame.locomotion === 'takeoff' && frame.rootPosition?.[1] > 0);

  return {
    version: MOTION_CONTRACT_VERSION,
    timestampMs,
    dtMs,
    phase: finiteOr(frame.phase, 0),
    rootPosition: [
      finiteOr(frame.rootPosition?.[0], 0),
      finiteOr(frame.rootPosition?.[1], 0),
      finiteOr(frame.rootPosition?.[2], 0),
    ],
    rootVelocity: [
      finiteOr(frame.rootVelocity?.[0], 0),
      finiteOr(frame.rootVelocity?.[1], 0),
      finiteOr(frame.rootVelocity?.[2], 0),
    ],
    joints: {
      rootYaw: finiteOr(frame.rootYaw, 0),
      headYaw: finiteOr(frame.headYaw, 0),
      headPitch: finiteOr(frame.headPitch, 0),
      headRoll: finiteOr(frame.headRoll, 0),
      chestYaw: finiteOr(frame.chestYaw, 0),
      chestPitch: finiteOr(frame.chestPitch, 0),
      spinePitch: finiteOr(frame.spinePitch, 0),
      shoulderYawL: finiteOr(frame.shoulderYawL, 0),
      shoulderYawR: finiteOr(frame.shoulderYawR, 0),
      armPitchL: finiteOr(frame.armPitchL, 0),
      armPitchR: finiteOr(frame.armPitchR, 0),
      legSwingL: finiteOr(frame.legSwingL, 0),
      legSwingR: finiteOr(frame.legSwingR, 0),
      kneeBendL: finiteOr(frame.kneeBendL, 0),
      kneeBendR: finiteOr(frame.kneeBendR, 0),
    },
    tailAngles: (frame.tailAngles ?? []).slice(0, 7).map((a) => finiteOr(a, 0)),
    ...(frame.tailLocalPitch ? { tailLocalPitch: frame.tailLocalPitch.slice(0, 7) } : {}),
    ...(frame.tailPitch ? { tailPitch: frame.tailPitch.slice(0, 7) } : {}),
    ...(frame.tailRoll ? { tailRoll: frame.tailRoll.slice(0, 7) } : {}),
    ...(frame.tailShapeBlend !== undefined ? { tailShapeBlend: frame.tailShapeBlend } : {}),
    ...(frame.activityPose && { activityPose: frame.activityPose }),
    ...(frame.secondary ? { secondary: { ...frame.secondary } } : {}),
    ...(frame.gaze ? { gaze: { ...frame.gaze } } : {}),
    ...(frame.locomotion ? { locomotion: frame.locomotion } : {}),
    flukeRollL: finiteOr(frame.flukeRollL, 0),
    flukeRollR: finiteOr(frame.flukeRollR, 0),
    blendShapes: {
      Mouth_Gulp_Open: clamp01(bs.Mouth_Gulp_Open),
      Cheek_Puff_Chew: clamp01(bs.Cheek_Puff_Chew),
      Eye_Peek_Curious: clamp01(bs.Eye_Peek_Curious),
      Eye_Happy_Arc: clamp01(bs.Eye_Happy_Arc),
      blink: clamp01(bs.blink),
      jawOpen: clamp01(bs.jawOpen),
      eyeYaw: clampSigned(bs.eyeYaw),
      eyePitch: clampSigned(bs.eyePitch),
    },
    contacts: {
      Foot_L: fc.L?.planted ? 'planted' : (airborne ? 'floating' : 'swing'),
      Foot_R: fc.R?.planted ? 'planted' : (airborne ? 'floating' : 'swing'),
      Tail_Fluke_L: Number.isFinite(flukeLY) && flukeLY <= tailFloorY + floorContactTol ? 'planted' : 'floating',
      Tail_Fluke_R: Number.isFinite(flukeRY) && flukeRY <= tailFloorY + floorContactTol ? 'planted' : 'floating',
    },
  };
}

/**
 * Map a motion-engine frame onto all 41 Chibi v1 bones (unit quaternions [x, y, z, w])
 * and all 56 BlendShapes (ARKit52 + 4 AI Care custom keys, all strictly within [0, 1]).
 */
export function mapPoseToChibiV1Rig(frame) {
  const headYaw = finiteOr(frame.headYaw);
  const headPitch = finiteOr(frame.headPitch);
  const headRoll = finiteOr(frame.headRoll);
  const chestYaw = finiteOr(frame.chestYaw);
  const chestPitch = finiteOr(frame.chestPitch);
  const spinePitch = finiteOr(frame.spinePitch);
  const shoulderYawL = finiteOr(frame.shoulderYawL);
  const shoulderYawR = finiteOr(frame.shoulderYawR);
  const armPitchL = finiteOr(frame.armPitchL);
  const armPitchR = finiteOr(frame.armPitchR);
  const legSwingL = finiteOr(frame.legSwingL);
  const legSwingR = finiteOr(frame.legSwingR);
  const kneeBendL = finiteOr(frame.kneeBendL);
  const kneeBendR = finiteOr(frame.kneeBendR);
  const rootYaw = finiteOr(frame.rootYaw);
  const gazeYaw = finiteOr(frame.gaze?.yaw);
  const gazePitch = finiteOr(frame.gaze?.pitch);
  const sec = frame.secondary ?? {};
  const fc = frame.footContacts ?? {};

  // Local leg compensation keeps planted soles parallel with ground plane (y=0).
  const footPitchL = fc.L?.planted ? legSwingL - kneeBendL : legSwingL * 0.3;
  const footPitchR = fc.R?.planted ? legSwingR - kneeBendR : legSwingR * 0.3;
  const toePitchL = fc.L?.planted ? 0 : Math.max(0, legSwingL * 0.28);
  const toePitchR = fc.R?.planted ? 0 : Math.max(0, legSwingR * 0.28);

  const lowerArmFlexL = Math.min(0, armPitchL * 0.45 - 0.14);
  const lowerArmFlexR = Math.min(0, armPitchR * 0.45 - 0.14);

  const boneQuats = {
    // Humanoid (23)
    Hips: eulerToQuat(0, rootYaw, (legSwingL - legSwingR) * 0.04),
    Spine: eulerToQuat(spinePitch, chestYaw * 0.35, 0),
    Chest: eulerToQuat(chestPitch, chestYaw * 0.65, headRoll * 0.06),
    Neck: eulerToQuat(headPitch * 0.32, headYaw * 0.35, headRoll * 0.30),
    Head: eulerToQuat(headPitch * 0.68, headYaw * 0.65, headRoll * 0.70),
    Eye_L: eulerToQuat(gazePitch, gazeYaw, 0),
    Eye_R: eulerToQuat(gazePitch, gazeYaw, 0),
    Shoulder_L: eulerToQuat(0, shoulderYawL, -0.04),
    UpperArm_L: eulerToQuat(armPitchL, 0, -0.18),
    LowerArm_L: eulerToQuat(lowerArmFlexL, 0, 0),
    Hand_L: eulerToQuat(armPitchL * 0.12, 0, 0.05),
    Shoulder_R: eulerToQuat(0, shoulderYawR, 0.04),
    UpperArm_R: eulerToQuat(armPitchR, 0, 0.18),
    LowerArm_R: eulerToQuat(lowerArmFlexR, 0, 0),
    Hand_R: eulerToQuat(armPitchR * 0.12, 0, -0.05),
    UpperLeg_L: eulerToQuat(-legSwingL, 0, 0),
    LowerLeg_L: eulerToQuat(kneeBendL, 0, 0),
    Foot_L: eulerToQuat(footPitchL, 0, 0),
    Toes_L: eulerToQuat(toePitchL, 0, 0),
    UpperLeg_R: eulerToQuat(-legSwingR, 0, 0),
    LowerLeg_R: eulerToQuat(kneeBendR, 0, 0),
    Foot_R: eulerToQuat(footPitchR, 0, 0),
    Toes_R: eulerToQuat(toePitchR, 0, 0),
  };

  // Whale tail (9): Tail_01..Tail_07 + Tail_Fluke_L/R
  const tailYaw = frame.tailAngles ?? [];
  const tailPitch = frame.tailPitch ?? [];
  const tailRoll = frame.tailRoll ?? [];
  for (let i = 0; i < 7; i++) {
    const localPitch = frame.tailLocalPitch ? finiteOr(frame.tailLocalPitch[i]) : i === 0
      ? finiteOr(tailPitch[0])
      : finiteOr(tailPitch[i]) - finiteOr(tailPitch[i - 1]);
    boneQuats[`Tail_0${i + 1}`] = eulerToQuat(localPitch, finiteOr(tailYaw[i]), finiteOr(tailRoll[i]));
  }
  const flukeRollL = finiteOr(frame.flukeRollL);
  const flukeRollR = finiteOr(frame.flukeRollR);
  boneQuats.Tail_Fluke_L = eulerToQuat(0, 0, flukeRollL);
  boneQuats.Tail_Fluke_R = eulerToQuat(0, 0, -flukeRollR);

  // Secondary SpringBones (9)
  boneQuats.FinEar_L = eulerToQuat(0, finiteOr(sec.finEarL) * 0.45, finiteOr(sec.finEarL));
  boneQuats.FinEar_R = eulerToQuat(0, finiteOr(sec.finEarR) * 0.45, -finiteOr(sec.finEarR));
  boneQuats.Hair_L = eulerToQuat(finiteOr(sec.hairL) * 0.35, 0, finiteOr(sec.hairL));
  boneQuats.Hair_R = eulerToQuat(finiteOr(sec.hairR) * 0.35, 0, finiteOr(sec.hairR));
  boneQuats.Hair_Back = eulerToQuat(finiteOr(sec.hairBack), 0, 0);
  boneQuats.Skirt_F = eulerToQuat(finiteOr(sec.skirtF), 0, 0);
  boneQuats.Skirt_B = eulerToQuat(-finiteOr(sec.skirtB), 0, 0);
  boneQuats.Skirt_L = eulerToQuat(0, 0, -finiteOr(sec.skirtL));
  boneQuats.Skirt_R = eulerToQuat(0, 0, finiteOr(sec.skirtR));

  // Populate all 56 BlendShapes (ARKit52 + 4 AI Care custom), strictly in [0, 1].
  const bs = frame.blendShapes ?? {};
  const gulp = clamp01(bs.Mouth_Gulp_Open);
  const chew = clamp01(bs.Cheek_Puff_Chew);
  const peek = clamp01(bs.Eye_Peek_Curious);
  const happy = clamp01(bs.Eye_Happy_Arc);
  const blink = clamp01(bs.blink);
  const jaw = clamp01(bs.jawOpen);
  const eyeYaw = clampSigned(bs.eyeYaw);
  const eyePitch = clampSigned(bs.eyePitch);

  const lookLeft = Math.max(0, -eyeYaw);
  const lookRight = Math.max(0, eyeYaw);
  const lookUp = Math.max(0, eyePitch);
  const lookDown = Math.max(0, -eyePitch);

  const blendShapes = {};
  for (const key of CHIBI_V1_BLENDSHAPES) {
    blendShapes[key] = 0;
  }

  // AI Care custom keys (4)
  blendShapes.Mouth_Gulp_Open = gulp;
  blendShapes.Cheek_Puff_Chew = chew;
  blendShapes.Eye_Peek_Curious = peek;
  blendShapes.Eye_Happy_Arc = happy;

  // Linked ARKit52 channels
  blendShapes.eyeBlinkLeft = blink;
  blendShapes.eyeBlinkRight = blink;
  blendShapes.eyeLookOutLeft = lookLeft;
  blendShapes.eyeLookInLeft = lookRight;
  blendShapes.eyeLookInRight = lookLeft;
  blendShapes.eyeLookOutRight = lookRight;
  blendShapes.eyeLookUpLeft = lookUp;
  blendShapes.eyeLookUpRight = lookUp;
  blendShapes.eyeLookDownLeft = lookDown;
  blendShapes.eyeLookDownRight = lookDown;
  blendShapes.eyeWideLeft = clamp01(peek * 0.72);
  blendShapes.eyeWideRight = clamp01(peek * 0.72);
  blendShapes.eyeSquintLeft = clamp01(happy * 0.65);
  blendShapes.eyeSquintRight = clamp01(happy * 0.65);
  blendShapes.jawOpen = jaw;
  blendShapes.mouthClose = clamp01(1 - Math.max(jaw, gulp) * 1.4) * clamp01(chew * 0.5);
  blendShapes.mouthFunnel = clamp01(gulp * 0.65);
  blendShapes.mouthPucker = clamp01(chew * 0.38);
  blendShapes.mouthSmileLeft = clamp01(happy * 0.92 + peek * 0.12);
  blendShapes.mouthSmileRight = clamp01(happy * 0.92 + peek * 0.12);
  blendShapes.browInnerUp = clamp01(peek * 0.65 + gulp * 0.25);
  blendShapes.browOuterUpLeft = clamp01(peek * 0.45);
  blendShapes.browOuterUpRight = clamp01(peek * 0.45);
  blendShapes.cheekPuff = chew;
  blendShapes.cheekSquintLeft = clamp01(happy * 0.55);
  blendShapes.cheekSquintRight = clamp01(happy * 0.55);

  return {
    rigId: 'aqua_chibi_v1',
    coordinates: { unit: 'meters', up: 'Y', forward: 'Z', anchor: 'bottom-center' },
    rootPosition: [
      finiteOr(frame.rootPosition?.[0], 0),
      finiteOr(frame.rootPosition?.[1], 0),
      finiteOr(frame.rootPosition?.[2], 0),
    ],
    boneQuats,
    blendShapes,
  };
}
