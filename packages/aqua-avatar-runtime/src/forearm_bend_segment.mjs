// Continuous joint-space bend for the measured unfold corridor. The caller
// retains the existing IK, its physical guard and its geometry/contact checks.
import {add, cross, dot, mix, multiply, quatAxisAngle, rejectAlong, rotateVector, rotationBetween, unit} from './pose_math.mjs';

const TAU = 2 * Math.PI;
const clamp = x => Math.max(-1, Math.min(1, x));
const vec = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
  && Number.isFinite(Math.hypot(...v)) && Math.hypot(...v) > 1e-8;
const angleBetween = (a, b) => Math.acos(clamp(dot(a, b)));

export const isForearmUnfoldSegment = (from, to) =>
  (from === 'start' && to === 'unfold-outside') ||
  (from === 'unfold-outside' && to === 'start');

function slerpDirection(a, b, t) {
  const angle = angleBetween(a, b);
  if (angle < 1e-6) return unit(mix(a, b, t));
  const s = Math.sin(angle);
  return unit(add(multiply(a, Math.sin((1-t)*angle)/s), multiply(b, Math.sin(t*angle)/s)));
}

/**
 * Interpolate actual segment directions in a continuous elbow plane, rather
 * than independently interpolating upper and lower directions through a
 * nearly straight arm. Lengths and foldClearance have the same metric unit.
 *
 * maxReachFraction is an explicit reserve below planArm's existing .999
 * admission. t is already time-eased by the caller. previousPlaneAngle is
 * the last accepted interior output in this directed segment (or null after
 * entering/reversing a segment); rejected evaluations never mutate it.
 * Null means the caller must not present the proposed pose.
 */
export function interpolateForearmBend({
  from, to, t, upperLength, lowerLength, maxReachFraction, foldClearance,
  maxBendRadians, previousPlaneAngle = null,
} = {}) {
  if (!vec(from?.u) || !vec(from?.v) || !vec(to?.u) || !vec(to?.v) ||
      ![t,upperLength,lowerLength,maxReachFraction,foldClearance,maxBendRadians].every(Number.isFinite) ||
      t < 0 || t > 1 || upperLength <= 0 || lowerLength <= 0 ||
      maxReachFraction <= 0 || maxReachFraction >= .999 || foldClearance < 0 ||
      maxBendRadians <= 0 || maxBendRadians >= Math.PI ||
      (previousPlaneAngle !== null && (!Number.isFinite(previousPlaneAngle) ||
        Math.abs(previousPlaneAngle) > 2*TAU))) return null;

  const ua = unit(from.u), va = unit(from.v), ub = unit(to.u), vb = unit(to.v);
  // rotationBetween's antiparallel fallback is intentionally not used for the
  // elbow plane: opposing upper axes do not specify a unique short transport.
  if (dot(ua, ub) < -.9999) return null;
  const aa = angleBetween(ua, va), bb = angleBetween(ub, vb);
  const upper = upperLength, lower = lowerLength, total = upper + lower;
  const maxReach = total * maxReachFraction, minReach = Math.abs(upper-lower) + foldClearance;
  if (!Number.isFinite(total) || maxReach <= minReach) return null;
  const minimumBend = 2 * Math.asin(Math.sqrt(Math.max(0,
    (total*total-maxReach*maxReach)/(4*upper*lower))));
  if (!Number.isFinite(minimumBend) || Math.min(aa,bb) < minimumBend-1e-10 ||
      Math.max(aa,bb) > maxBendRadians ||
      [va,vb].some((v,i) => Math.hypot(...rejectAlong(v,i?ub:ua)) < 1e-8)) return null;

  const reach = theta => Math.hypot(upper+lower*Math.cos(theta), lower*Math.sin(theta));
  if (![aa,bb].every(theta => reach(theta) > minReach && reach(theta) <= maxReach+1e-12)) return null;
  const u = t === 0 ? ua : t === 1 ? ub : slerpDirection(ua,ub,t);
  const A = unit(rotateVector(rotationBetween(ua,u),unit(rejectAlong(va,ua))));
  const B = unit(rotateVector(rotationBetween(ub,u),unit(rejectAlong(vb,ub))));
  const sine = dot(u,cross(A,B)), cosine = clamp(dot(A,B));
  // An exactly opposite bend tangent also leaves direction ambiguous.
  if (cosine < 0 && Math.abs(sine) < 1e-8) return null;
  if (t === 0 || t === 1) return {
    u, v:t === 0 ? va : vb, theta:t === 0 ? aa : bb, planeAngle:previousPlaneAngle
  };
  let angle = Math.atan2(sine,cosine);
  if (previousPlaneAngle !== null) angle += TAU * Math.round((previousPlaneAngle-angle)/TAU);
  const tangent = unit(rotateVector(quatAxisAngle(u,angle*t),A));
  const theta = aa + (bb-aa)*t;
  const v = unit(add(multiply(u,Math.cos(theta)),multiply(tangent,Math.sin(theta))));
  const distance = Math.hypot(...add(multiply(u,upper),multiply(v,lower)));
  if (distance <= minReach || distance > maxReach+1e-12) return null;
  return {u,v,theta,planeAngle:angle};
}
