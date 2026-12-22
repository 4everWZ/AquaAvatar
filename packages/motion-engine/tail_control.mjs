// Virtual tail chain geometry and smooth, bounded spatial controls.
export const TAIL_GROUND_Y = 0.025;
export const TAIL_ROOT_LOCAL_Y = 0.28;
export const TAIL_ROOT_LOCAL_Z = -0.065;
export const TAIL_SEG_LENGTHS = Object.freeze([0.068, 0.066, 0.062, 0.058, 0.056, 0.055, 0.055]);
export const TAIL_LENGTH = TAIL_SEG_LENGTHS.reduce((length, segment) => length + segment, 0);
export const TAIL_REST_WORLD_PITCH = Object.freeze([-0.72, -0.78, -0.68, -0.52, -0.34, -0.14, 0.04]);
export const TAIL_MAX_LOCAL_YAW = 0.52;
export const TAIL_MAX_CUMULATIVE_YAW = 1.65;
export const TAIL_MIN_CUMULATIVE_PITCH = -1.25;
export const TAIL_MAX_CUMULATIVE_PITCH = 1.25;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const amount = (v, lo = 0) => clamp(Number.isFinite(v) ? v : 0, lo, 1);

/** The actual virtual chain origin and reach used by the constraint solver. */
export function tailSpan(pose, floor = TAIL_GROUND_Y) {
  const [x, y, z] = pose.rootPosition;
  return {
    origin: [
      x + TAIL_ROOT_LOCAL_Z * Math.sin(pose.rootYaw),
      Math.max(floor + 0.04, TAIL_ROOT_LOCAL_Y + y),
      z + TAIL_ROOT_LOCAL_Z * Math.cos(pose.rootYaw),
    ],
    length: TAIL_LENGTH,
  };
}

function chainPoints(yaw, pitch, floor) {
  let x = 0, y = 0, z = 0, heading = 0, elevation = 0;
  const points = [];
  for (let i = 0; i < TAIL_SEG_LENGTHS.length; i++) {
    heading = clamp(heading + yaw[i], -TAIL_MAX_CUMULATIVE_YAW, TAIL_MAX_CUMULATIVE_YAW);
    const length = TAIL_SEG_LENGTHS[i];
    elevation = clamp(elevation + pitch[i], TAIL_MIN_CUMULATIVE_PITCH, TAIL_MAX_CUMULATIVE_PITCH);
    elevation = Math.max(elevation, Math.asin(clamp((floor - y) / length, -1, 1)));
    x -= Math.sin(heading) * Math.cos(elevation) * length;
    z -= Math.cos(heading) * Math.cos(elevation) * length;
    y += Math.sin(elevation) * length;
    points.push([x, y, z]);
  }
  return points;
}

// A high curl request wraps the distal chain around a center with clearance,
// rather than aiming the tail end directly into that center. The near side
// faces the body; the signed curl chooses the direction around the object.
function targetPath(target, curl, floor, normal) {
  const wrap = clamp((Math.abs(curl) - 0.4) / 0.6, 0, 1);
  const end = TAIL_SEG_LENGTHS.length - 1;
  const goals = [{ index: end, point: target, weight: 1 - wrap }];
  if (wrap < 0.001) return goals;
  const radial = Math.max(0.001, Math.hypot(...target));
  let near = target.map(value => -value / radial);
  const horizontal = Math.hypot(near[0], near[2]);
  let tangent = horizontal > 0.001
    ? [-near[2] / horizontal * Math.sign(curl), 0, near[0] / horizontal * Math.sign(curl)]
    : [Math.sign(curl), 0, 0];
  let radius = TAIL_LENGTH * 0.26;
  const start = end - 3;
  let sweep = 0.6 + 1.3 * Math.abs(curl);
  if (normal) {
    // A real projected object supplies the viewing-plane normal. Project the
    // approach direction onto that plane and follow its signed tangent,
    // rather than curling mostly into screen depth.
    const dot = near.reduce((sum, value, axis) => sum + value * normal[axis], 0);
    let projected = near.map((value, axis) => value - dot * normal[axis]);
    if (Math.hypot(...projected) < 0.001) {
      const axis = Math.abs(normal[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
      const projection = axis.reduce((sum, value, i) => sum + value * normal[i], 0);
      projected = axis.map((value, i) => value - projection * normal[i]);
    }
    const length = Math.hypot(...projected);
    near = projected.map(value => value / length);
    tangent = [
      normal[1] * near[2] - normal[2] * near[1],
      normal[2] * near[0] - normal[0] * near[2],
      normal[0] * near[1] - normal[1] * near[0],
    ].map(value => value * Math.sign(curl));
    radius = TAIL_LENGTH * 0.25;
    // Approach the circle tangentially from the root's projection. This
    // avoids asking the first wrapping joint to turn ninety degrees from a
    // radial approach in a single segment.
    const tangentAngle = Math.acos(clamp(radius / Math.max(radius, length * radial), 0, 1));
    const cosine = Math.cos(tangentAngle), sine = Math.sin(tangentAngle);
    const radialBasis = near;
    near = near.map((value, axis) => value * cosine + tangent[axis] * sine);
    tangent = tangent.map((value, axis) => value * cosine - radialBasis[axis] * sine);
    const nearPoint = target.map((value, axis) => value + radius * near[axis]);
    nearPoint[1] = Math.max(floor, nearPoint[1]);
    const approachLength = Math.hypot(...nearPoint);
    // Sample the tangent approach and arc by chain length. An unreachable
    // target receives only the portion of the path that fits the chain.
    let traveled = 0;
    sweep = 0.7 + 2.45 * Math.abs(curl);
    for (let i = 0; i <= end; i++) {
      traveled += TAIL_SEG_LENGTHS[i];
      const phase = clamp((traveled - approachLength) / radius, 0, sweep);
      const point = traveled <= approachLength
        ? nearPoint.map(value => value * traveled / Math.max(0.001, approachLength))
        : target.map((value, axis) => value + radius * (near[axis] * Math.cos(phase) + tangent[axis] * Math.sin(phase)));
      point[1] = Math.max(point[1], floor);
      goals.push({ index: i, point, weight: wrap * (traveled <= approachLength ? 0.65 : 2) });
    }
    return goals;
  }
  for (let i = start; i <= end; i++) {
    const phase = (i - start) / (end - start) * sweep;
    const point = target.map((center, axis) => center + radius * (near[axis] * Math.cos(phase) + tangent[axis] * Math.sin(phase)));
    point[1] = Math.max(point[1], floor);
    goals.push({ index: i, point, weight: wrap });
  }
  return goals;
}

// Projected path fitting with a curvature-preserving prior and joint bounds.
// An unreachable target yields a partial approach/arc. It never reverses
// tail orientation abruptly or claims contact at the requested point.
function aimEndpoint(yaw, pitch, target, floor, strength, curl, normal) {
  const goals = targetPath(target, curl, floor, normal);
  // Seed from the signed tangent. Starting across the object lets the
  // clearance penalty trap the optimizer on the wrong side of the arc.
  if (normal && goals.length > 1) {
    let previous = [0,0,0], heading = 0, elevation = 0;
    const blend = strength * (1 - goals[0].weight);
    for (let i = 0; i < yaw.length; i++) {
      const point = goals[i+1].point;
      const [x,y,z] = point.map((value, axis) => value - previous[axis]);
      if (Math.hypot(x,y,z) < 1e-6) break;
      const desired = Math.atan2(-x, Math.max(0, -z));
      const tilt = Math.atan2(y, Math.hypot(x,z));
      const limit = i ? .42 : 1.25;
      yaw[i] += (clamp(desired-heading, -TAIL_MAX_LOCAL_YAW, TAIL_MAX_LOCAL_YAW) - yaw[i]) * blend;
      pitch[i] += (clamp(tilt-elevation, -limit, limit) - pitch[i]) * blend;
      heading += yaw[i];
      elevation += pitch[i];
      previous = point;
    }
  }
  const referenceYaw = yaw.slice();
  const referencePitch = pitch.slice();
  const epsilon = 0.015;
  const clearance = TAIL_LENGTH * (normal ? 0.20 : 0.17) * clamp((Math.abs(curl) - 0.4) / 0.6, 0, 1);
  for (let pass = 0; pass < (normal ? 6 : 4); pass++) {
    for (let i = yaw.length - 1; i >= 0; i--) {
      for (const [angles, reference, limit] of [[yaw, referenceYaw, TAIL_MAX_LOCAL_YAW], [pitch, referencePitch, i === 0 ? 1.25 : 0.42]]) {
        const original = angles[i];
        const points = chainPoints(yaw, pitch, floor);
        angles[i] = original + epsilon;
        const shifted = chainPoints(yaw, pitch, floor);
        angles[i] = original;
        let dot = 0;
        let norm = 0;
        for (const { index, point, weight } of goals) {
          if (index < i) continue;
          for (let axis = 0; axis < 3; axis++) {
            const derivative = (shifted[index][axis] - points[index][axis]) / epsilon;
            dot += (point[axis] - points[index][axis]) * derivative * weight;
            norm += derivative * derivative * weight;
          }
        }
        // When the curved path approaches the object too closely, prefer
        // pushing the distal points out radially while retaining the arc.
        const project = vector => {
          if (!normal) return vector;
          const depth = vector.reduce((sum, value, axis) => sum + value * normal[axis], 0);
          return vector.map((value, axis) => value - depth * normal[axis]);
        };
        for (let index = Math.max(i, normal ? 0 : yaw.length - 4); index < yaw.length; index++) {
          let radial = project(points[index].map((value, axis) => value - target[axis]));
          let derivative = project(shifted[index].map((value, axis) => (value - points[index][axis]) / epsilon));
          if (normal) {
            // Use the closest projected point along each segment so the
            // arc also leaves clearance between joint centers.
            const previous = project((points[index - 1] ?? [0, 0, 0]).map((value, axis) => value - target[axis]));
            const segment = radial.map((value, axis) => value - previous[axis]);
            const segmentLengthSq = segment.reduce((sum, value) => sum + value * value, 0);
            const t = clamp(-previous.reduce((sum, value, axis) => sum + value * segment[axis], 0) / Math.max(segmentLengthSq, 1e-8), 0, 1);
            radial = previous.map((value, axis) => value + segment[axis] * t);
            const previousDerivative = index > i ? project(shifted[index - 1].map((value, axis) => (value - points[index - 1][axis]) / epsilon)) : [0, 0, 0];
            derivative = derivative.map((value, axis) => previousDerivative[axis] * (1 - t) + value * t);
          }
          const radius = Math.hypot(...radial);
          if (radius >= clearance || radius < 0.001) continue;
          for (let axis = 0; axis < 3; axis++) {
            const weight = normal ? 24 : 1;
            dot += radial[axis] * (clearance / radius - 1) * derivative[axis] * weight;
            norm += derivative[axis] * derivative[axis] * weight;
          }
        }
        const correction = dot / (norm + 0.006) * 0.58 - (original - reference[i]) * 0.10;
        angles[i] = clamp(original + clamp(correction, -0.19, 0.19) * strength, -limit, limit);
      }
    }
    // The root angle sets overall direction. The subsequent angles are
    // curvature, so smooth those neighbors without averaging root heading.
    for (const angles of [yaw, pitch]) {
      const previous = angles.slice();
      for (let i = 1; i < angles.length; i++) {
        const neighbors = (previous[Math.max(1, i - 1)] + previous[Math.min(angles.length - 1, i + 1)]) * 0.5;
        angles[i] = previous[i] * 0.72 + neighbors * 0.28;
      }
    }
  }
}

export function createTailControl(floor) {
  let shapeBlend, lift, extension, curl, aimBlend, aimPoint;
  let aimNormal;
  const yaw = new Float64Array(TAIL_SEG_LENGTHS.length);
  const pitch = new Float64Array(TAIL_SEG_LENGTHS.length);

  function reset() {
    shapeBlend = lift = extension = curl = aimBlend = 0;
    aimPoint = [0, 0, -TAIL_LENGTH];
    aimNormal = null;
  }

  function update(q, intent, dt) {
    const smoothing = 1 - Math.exp(-dt / 0.17);
    const requestedLift = amount(intent?.lift);
    const requestedExtension = amount(intent?.extension);
    const requestedCurl = amount(intent?.curl, -1);
    const target = intent?.target;
    const hasTarget = Array.isArray(target) && target.length === 3 && target.every(Number.isFinite);
    const shapeStrength = Math.max(hasTarget ? 1 : 0, requestedLift, requestedExtension, Math.abs(requestedCurl));
    shapeBlend += (shapeStrength - shapeBlend) * smoothing;
    lift += (requestedLift - lift) * smoothing;
    extension += (requestedExtension - extension) * smoothing;
    curl += (requestedCurl - curl) * smoothing;
    aimBlend += ((hasTarget ? 1 : 0) - aimBlend) * smoothing;
    const { origin } = tailSpan({ rootPosition: [q[0], q[2], q[1]], rootYaw: q[3] }, floor);
    const localFloor = floor - origin[1];
    if (hasTarget) {
      const dx = target[0] - origin[0], dz = target[2] - origin[2];
      const c = Math.cos(q[3]), s = Math.sin(q[3]);
      const wanted = [dx * c - dz * s, Math.max(localFloor, target[1] - origin[1]), Math.min(0.02, dx * s + dz * c)];
      const scale = Math.min(1, TAIL_LENGTH / Math.max(0.001, Math.hypot(...wanted)));
      for (let axis = 0; axis < 3; axis++) aimPoint[axis] += (wanted[axis] * scale - aimPoint[axis]) * smoothing;
      const normal = intent?.wrapNormal;
      const normalLength = Array.isArray(normal) && normal.length === 3 && normal.every(Number.isFinite) ? Math.hypot(...normal) : 0;
      if (normalLength > 0.001) {
        let local = [(normal[0] * c - normal[2] * s) / normalLength, normal[1] / normalLength, (normal[0] * s + normal[2] * c) / normalLength];
        if (aimNormal) {
          // The sign of a plane normal is redundant; follow its closer
          // orientation to avoid a flip on a camera change.
          if (local.reduce((sum, value, axis) => sum + value * aimNormal[axis], 0) < 0) local = local.map(value => -value);
          local = local.map((value, axis) => aimNormal[axis] + (value - aimNormal[axis]) * smoothing);
          const length = Math.hypot(...local);
          aimNormal = local.map(value => value / length);
        } else {
          aimNormal = local;
        }
      } else {
        aimNormal = null;
      }
    }

    const aimYaw = clamp(Math.atan2(-aimPoint[0], -aimPoint[2]), -1.4, 1.4);
    const aimPitch = clamp(Math.atan2(aimPoint[1], Math.hypot(aimPoint[0], aimPoint[2])), -1.05, 1.1);
    const compression = clamp(1 - Math.hypot(...aimPoint) / TAIL_LENGTH, 0, 1);
    let previousYaw = 0, previousPitch = 0;
    for (let i = 0; i < yaw.length; i++) {
      const center = (i + 0.5) / yaw.length;
      const arcYaw = curl * 2.1 * (center - aimBlend * 0.5);
      const heading = clamp(aimYaw * aimBlend * (1 - (1 - center) ** 3) + arcYaw, -TAIL_MAX_CUMULATIVE_YAW, TAIL_MAX_CUMULATIVE_YAW);
      yaw[i] = clamp(heading - previousYaw, -TAIL_MAX_LOCAL_YAW, TAIL_MAX_LOCAL_YAW);
      previousYaw += yaw[i];
      // Lifting alone also opens the resting curve through the whole chain.
      // Extension remains the exact command for a nearly straight tail.
      const restPitch = TAIL_REST_WORLD_PITCH[i] * (1 - Math.max(extension, lift * 0.75)) + lift * 1.10;
      const aimed = aimPitch + compression * 0.65 * Math.cos(Math.PI * center);
      const elevation = clamp(restPitch + (aimed - restPitch) * aimBlend, TAIL_MIN_CUMULATIVE_PITCH, TAIL_MAX_CUMULATIVE_PITCH);
      pitch[i] = elevation - previousPitch;
      previousPitch = elevation;
    }
    if (aimBlend > 0.01) aimEndpoint(yaw, pitch, aimPoint, localFloor, aimBlend, curl, aimNormal);
    const dynamicGain = 1 - 0.9 * Math.max(extension, aimBlend * 0.8, Math.abs(curl) * 0.65);
    return { yaw, pitch, shapeBlend, dynamicGain };
  }

  reset();
  return { update, reset };
}
