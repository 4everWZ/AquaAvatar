// Analytical leg geometry shared by the stance and swim constraint paths.
// Chibi v1 proportions (meters, Y-up, Z-forward, bottom-center anchor at y=0)
export const HIP_HEIGHT = 0.28;
export const HIP_HALF_WIDTH = 0.062;
export const THIGH_LEN = 0.145;
export const SHIN_LEN = 0.145;
export const LEG_MAX_REACH = THIGH_LEN + SHIN_LEN - 0.008;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Analytical 2-bone leg IK in the character's sagittal plane.
 * Returns { swing, knee } radians.
 */
export function solveTwoBoneLegIK(hipX, hipY, hipZ, footX, footY, footZ, rootYaw) {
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
