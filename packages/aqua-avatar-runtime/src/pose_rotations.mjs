import {createClothDynamics,ownedClothProfile} from './cloth_dynamics.mjs';
import {prepareElasticGeometry,createElasticProfileController,elasticProfile,cacheElasticWorld,readElasticWorld} from './caudal_elastic.mjs';
import {caudalEnvelope,compressAngle,createCaudalRateLimiter,ownedCaudalProfile} from './caudal_kinematics.mjs';
// Humanoid deltas in model axes, followed by logical tail motion channels.
// The controller's world tail pitch includes the sculpted rest bend; never
// apply it twice.
const finite = value => Number.isFinite(value) ? value : 0;
const limit = (value, max) => Math.max(-max, Math.min(max, finite(value)));

// A mesh can provide both a complete eyelid pose and partial tracking
// channels. Apply one closure only, unless the host asks for a wink.
const eyelids = new WeakMap();
export function faceWeights(targets, bs) {
  if (!bs?.blink || bs.eyeBlinkLeft !== undefined || bs.eyeBlinkRight !== undefined) return bs;
  if (!eyelids.has(targets)) {
    const names = new Set(targets.map(t=>t.name));
    eyelids.set(targets, ['Fcl_EYE_Close','EA_blink'].find(k=>names.has(k)));
  }
  const close = eyelids.get(targets);
  if (!close) return bs;
  const weight = Math.min(1,Math.max(0,finite(bs.blink)));
  return {...bs, blink:0, [close]:bs[close] ?? weight,
    Eye_Happy_Arc:finite(bs.Eye_Happy_Arc)*(1-weight),
    Eye_Peek_Curious:finite(bs.Eye_Peek_Curious)*(1-weight)};
}

export function poseRotations(pose) {
  const result = Object.create(null);
  const put = (name, x, y, z) => { result[name] = [finite(x), finite(y), finite(z)]; };
  put('Hips', 0, pose.rootYaw, 0);
  put('Head', pose.headPitch, pose.headYaw, pose.headRoll);
  put('Chest', pose.chestPitch, pose.chestYaw, 0);
  put('Spine', pose.spinePitch, 0, 0);
  for (const side of ['L', 'R']) {
    const sign = side === 'L' ? 1 : -1;
    const ear = limit(pose.secondary?.['finEar' + side], 0.55);
    put('FinEar_' + side, 0, ear * 0.45, ear * sign);
    put('Eye_' + side, limit(pose.gaze?.pitch, 0.42), limit(pose.gaze?.yaw, 0.55), 0);
    put('UpperArm_' + side, pose['armPitch' + side], pose['shoulderYaw' + side], 0);
    const hip = finite(pose['legSwing' + side]);
    const knee = finite(pose['kneeBend' + side]);
    // IK swing is positive toward +Z. Right-handed X rotation of a downward
    // leg points toward -Z, so flexion requires the opposite pitch sign.
    put('UpperLeg_' + side, -hip, 0, 0);
    put('LowerLeg_' + side, knee, 0, 0);
    put('Foot_' + side, pose.footContacts?.[side]?.planted ? hip - knee : hip * 0.3, 0, 0);
    put('Tail_Fluke_' + side, 0, 0, limit(pose['flukeRoll' + side], 0.45));
  }
  for (let i = 0; i < 7; i++) {
    put('Tail_0' + (i + 1), limit(pose.tailLocalPitch?.[i], 0.45),
      limit(pose.tailAngles?.[i], 0.55), limit(pose.tailRoll?.[i], 0.09));
  }
  return result;
}

// Actual weighted joint names of the local v1 exports. A missing joint is
// left unbound; it must not commandeer another channel.
const aliases = {
  Hips: ['J_Bip_C_Hips', 'hips'],
  Head: ['J_Bip_C_Head', 'head'],
  Chest: ['J_Bip_C_Chest', 'chest'],
  Spine: ['J_Bip_C_Spine', 'spine'],
  FinEar_L: ['J_Opt_L_CatEar1_02', 'J_Opt_L_CatEar1_04'],
  FinEar_R: ['J_Opt_R_CatEar1_01', 'J_Opt_R_CatEar1_03'],
};
for (const side of ['L', 'R']) {
  aliases['Eye_' + side] = ['J_Adj_' + side + '_FaceEye', 'eye.' + side];
  aliases['Tail_Fluke_' + side] = ['Q fluke.' + side, 'Aqua_fluke.' + side];
  for (const [bone, mature] of Object.entries({
    UpperArm: 'upper_arm', LowerArm: 'lower_arm', Hand: 'hand',
    UpperLeg: 'upper_leg', LowerLeg: 'lower_leg', Foot: 'foot',
  })) {
    aliases[bone + '_' + side] = ['J_Bip_' + side + '_' + bone, mature + '.' + side];
  }
}
for (let i = 1; i <= 7; i++) {
  const names = ['Aqua_caudal_0' + i];
  if (i < 6) names.push('J_Opt_C_FoxTail' + i + '_01');
  if (i === 6) names.push('J_Opt_C_FoxTail5_end_01');
  aliases['Tail_0' + i] = names;
}

export function buildPoseRotMap(pose) {
  const map = poseRotations(pose);
  for (const [name, names] of Object.entries(aliases)) {
    for (const alias of names) map[alias] = map[name];
  }
  return map;
}

// Resolve actual imported bind axes. Blender bone rolls and the exported
// GLB rest orientation vary between models; a local X-axis is frequently
// diagonal to the model's sagittal plane.
const bindCache = new WeakMap();
const canonicalNames = new Map();
for (const [name, names] of Object.entries(aliases)) {
  canonicalNames.set(name, name);
  for (const alias of names) canonicalNames.set(alias, name);
}

function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

function quatEuler(x, y, z) {
  const cx = Math.cos(x / 2), sx = Math.sin(x / 2);
  const cy = Math.cos(y / 2), sy = Math.sin(y / 2);
  const cz = Math.cos(z / 2), sz = Math.sin(z / 2);
  return [sx*cy*cz + cx*sy*sz, cx*sy*cz - sx*cy*sz, cx*cy*sz + sx*sy*cz, cx*cy*cz - sx*sy*sz];
}

function quatInverse(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

function quatAxisAngle(axis, angle) {
  if (Math.hypot(...axis) < 1e-8) return [0, 0, 0, 1];
  const half = angle / 2;
  return [...axis.map(value => value * Math.sin(half)), Math.cos(half)];
}

function rotateVector(q, v) {
  return quatMul(quatMul(q, [...v, 0]), quatInverse(q)).slice(0, 3);
}

function rotationBetween(from, to) {
  const alignment = Math.max(-1, Math.min(1, dot(from, to)));
  if (alignment < -.9999) {
    const axis = unit(cross(from, Math.abs(from[0]) < .8 ? [1, 0, 0] : [0, 1, 0]));
    return quatAxisAngle(axis, Math.PI);
  }
  return unit([...cross(from, to), 1 + alignment]);
}

const add = (a, b) => a.map((value, i) => value + b[i]);
const subtract = (a, b) => a.map((value, i) => value - b[i]);
const multiply = (v, scale) => v.map(value => value * scale);
const positionOf = matrix => Array.from(matrix.slice(12, 15));
const mix = (a, b, t) => a.map((value, i) => value + (b[i]-value)*t);
const progress = (value, start, end) => {
  const t = Math.max(0, Math.min(1, (value-start)/(end-start)));
  return t*t*(3-2*t);
};
const transformPoint = (m, point) => [0, 1, 2].map(i => m[i]*point[0]+m[4+i]*point[1]+m[8+i]*point[2]+m[12+i]);

function matrixMultiply(out, a, b) {
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    out[c*4+r] = a[r]*b[c*4] + a[4+r]*b[c*4+1] + a[8+r]*b[c*4+2] + a[12+r]*b[c*4+3];
  }
}

function matrixTRS(out, t, q, s) {
  const [x, y, z, w] = q, x2 = x+x, y2 = y+y, z2 = z+z;
  const xx = x*x2, xy = x*y2, xz = x*z2, yy = y*y2, yz = y*z2, zz = z*z2;
  const wx = w*x2, wy = w*y2, wz = w*z2;
  out[0]=(1-yy-zz)*s[0]; out[1]=(xy+wz)*s[0]; out[2]=(xz-wy)*s[0]; out[3]=0;
  out[4]=(xy-wz)*s[1]; out[5]=(1-xx-zz)*s[1]; out[6]=(yz+wx)*s[1]; out[7]=0;
  out[8]=(xz+wy)*s[2]; out[9]=(yz-wx)*s[2]; out[10]=(1-xx-yy)*s[2]; out[11]=0;
  out[12]=t[0]; out[13]=t[1]; out[14]=t[2]; out[15]=1;
}

const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const cross = (a, b) => [a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]];
const unit = a => a.map(value => value / (Math.hypot(...a) || 1));

function bindRotation(m) {
  // Extract an orthonormal proper rotation from the bind transform, including
  // uniform model scaling. glTF matrix nodes may include a reflected scale.
  const a = [m[0], m[1], m[2]], b = [m[4], m[5], m[6]], c = [m[8], m[9], m[10]];
  const scales = [Math.hypot(...a), Math.hypot(...b), Math.hypot(...c)];
  if (scales.some(s => s < 1e-8)) return { q: [0, 0, 0, 1], scales };
  if (dot(cross(a, b), c) < 0) scales[0] *= -1;
  const x = a.map(value => value / scales[0]);
  const z = unit(cross(x, b));
  const y = cross(z, x);
  const trace = x[0] + y[1] + z[2];
  let q;
  if (trace > 0) {
    const s = 2 * Math.sqrt(trace + 1);
    q = [(y[2]-z[1])/s, (z[0]-x[2])/s, (x[1]-y[0])/s, s/4];
  } else if (x[0] >= y[1] && x[0] >= z[2]) {
    const s = 2 * Math.sqrt(1 + x[0] - y[1] - z[2]);
    q = [s/4, (y[0]+x[1])/s, (z[0]+x[2])/s, (y[2]-z[1])/s];
  } else if (y[1] >= z[2]) {
    const s = 2 * Math.sqrt(1 + y[1] - x[0] - z[2]);
    q = [(y[0]+x[1])/s, s/4, (z[1]+y[2])/s, (z[0]-x[2])/s];
  } else {
    const s = 2 * Math.sqrt(1 + z[2] - x[0] - y[1]);
    q = [(z[0]+x[2])/s, (z[1]+y[2])/s, s/4, (x[1]-y[0])/s];
  }
  return { q: unit(q), scales };
}

const LEG_CHANNEL = /^(UpperLeg|LowerLeg|Foot)_[LR]$/;
const ARM_CHANNEL = /^(UpperArm|LowerArm|Hand)_[LR]$/;
const TAIL_SEGMENT = /^Tail_0[1-7]$/;
const FLUKE_CHANNEL = /^Tail_Fluke_[LR]$/;
const BIND_LOCAL_CHANNEL = /^Tail_/;

// The fitted dresses have different clearance around the knees. These
// envelopes apply to imported clothing rigs only. The controller continues
// solving its own destination, contact and neural state without modification.
const GARMENT_ENVELOPES = {
  layered: { knee: .58, kneeGain: .5, stride: .30, strideResponse: .36, hip: .34, spine: .08, chest: .10 },
  short: { knee: .90, kneeGain: .7, stride: .38, strideResponse: .40, hip: .55, spine: .11, chest: .15 },
};
const soften = (value, maximum) => maximum * Math.tanh(finite(value) / maximum);

function garmentPose(pose, envelope) {
  if (!envelope) return pose;
  // On the imported faces the iris sits far in front of the eye pivot.
  // Limit displacement within the eyelid opening, including diagonal looks.
  const short = envelope === GARMENT_ENVELOPES.short;
  const yaw = finite(pose.gaze?.yaw), pitch = finite(pose.gaze?.pitch);
  const eccentricity = Math.hypot(yaw/(short ? .067 : .095), pitch/(short ? .041 : .064));
  const open = 1 - Math.min(1, Math.max(0, finite(pose.blendShapes?.blink)));
  const gain = open/Math.sqrt(1+eccentricity*eccentricity);
  const display = {
    ...pose,
    gaze: { yaw:yaw*gain, pitch:pitch*gain },
    spinePitch: soften(pose.spinePitch, envelope.spine),
    chestPitch: soften(pose.chestPitch, envelope.chest),
  };
  for (const side of ['L', 'R']) {
    const swing = finite(pose['legSwing' + side]);
    const knee = Math.max(0, finite(pose['kneeBend' + side]));
    // IK uses swing = directional stride + half the knee bend. Limit the
    // compression independently so a soft knee never flattens the stride.
    const step = envelope.stride * Math.tanh((swing - knee / 2) / envelope.strideResponse);
    const bend = soften(knee * envelope.kneeGain, envelope.knee);
    display['kneeBend' + side] = bend;
    display['legSwing' + side] = soften(step + bend / 2, envelope.hip);
  }
  return display;
}

function limbBinding(entries, world, channels) {
  const indexes = channels.map(channel => entries.findIndex(entry => entry.channel === channel));
  if (indexes.some(index => index < 0)) return null;
  const positions = indexes.map(index => positionOf(world[index]));
  const axes = [subtract(positions[1], positions[0]), subtract(positions[2], positions[1])];
  const lengths = axes.map(v => Math.hypot(...v));
  if (lengths.some(length => length < .001)) return null;
  const chord = unit(subtract(positions[2], positions[0]));
  const restBend = rejectAlong(axes[0], chord);
  return {
    indexes, positions, lengths, axes: axes.map(unit),
    orientations: indexes.map(index => bindRotation(world[index]).q),
    pole: unit(restBend), restHeight: Math.hypot(...restBend),
  };
}

function solveLimb(binding, start, target, reference, forward) {
  const [upper, lower] = binding.lengths;
  const vector = subtract(target, start);
  const measuredDistance = Math.hypot(...vector);
  const direction = measuredDistance > 1e-6 ? unit(vector) : rotateVector(reference, binding.axes[0]);
  const reach = Math.max(Math.abs(upper-lower) + 1e-5, Math.min(upper+lower-1e-5, measuredDistance));
  const along = (upper*upper - lower*lower + reach*reach) / (2*reach);
  const height = Math.sqrt(Math.max(0, upper*upper - along*along));
  const restPole = unit(rejectAlong(rotateVector(reference, binding.pole), direction));
  let forwardPole = unit(rejectAlong(forward, direction));
  if (Math.hypot(...forwardPole) < 1e-6) forwardPole = restPole;
  // Preserve the authored knee/elbow plane close to the rest extension.
  // Deeper bends progressively use the anatomical flexion direction.
  const bend = Math.max(0, Math.min(1, (height-binding.restHeight) / ((upper+lower)*.05)));
  let pole = unit(add(multiply(restPole, 1-bend), multiply(forwardPole, bend)));
  if (Math.hypot(...pole) < 1e-6) pole = Math.hypot(...forwardPole) > .5
    ? forwardPole : unit(cross(direction, [1, 0, 0]));
  const middle = add(add(start, multiply(direction, along)), multiply(pole, height));
  const end = add(start, multiply(direction, reach));
  const orientations = [binding.orientations[0], binding.orientations[1]].map((bindQ, i) => {
    const restDirection = rotateVector(reference, binding.axes[i]);
    const posedDirection = unit(i === 0 ? subtract(middle, start) : subtract(end, middle));
    return quatMul(rotationBetween(restDirection, posedDirection), quatMul(reference, bindQ));
  });
  return { middle, end, orientations };
}

function planLegs(bind, pose) {
  if (!bind.legs || pose.rootPosition?.length !== 3 || !pose.rootPosition.every(Number.isFinite)
      || !['L', 'R'].every(side => {
        const foot = pose.footContacts?.[side];
        return foot && [foot.x, foot.y, foot.z].every(Number.isFinite);
      })) return null;
  const referenceWidth = Number.isFinite(pose.footReferenceHalfWidth) && pose.footReferenceHalfWidth > 0
    ? pose.footReferenceHalfWidth : .062;
  const reference = quatEuler(0, finite(pose.rootYaw), 0);
  const forward = rotateVector(reference, [0, 0, 1]);
  const right = rotateVector(reference, [1, 0, 0]);
  const pivot = bind.legPivot;
  const scale = Math.abs(bind.legs.R.positions[2][0] - bind.legs.L.positions[2][0]) / (2*referenceWidth);
  const legLength = bind.legs.L.lengths[0] + bind.legs.L.lengths[1];
  let pelvisOffset = soften(Math.min(0, pose.rootPosition[1]) * scale * .55, legLength*.10);
  const seated = Math.max(0, Math.min(1, finite(pose.activityPose?.seated)));
  const seatY = (['L', 'R'].reduce((sum, side) => {
    const { positions, lengths } = bind.legs[side];
    return sum + positions[2][1] + lengths[1]*.95 + lengths[0]*.08 + pivot[1]-positions[0][1];
  }, 0) / 2);
  const seatDrop = seatY-pivot[1];
  pelvisOffset += (seatDrop-pelvisOffset)*progress(seated, .10, .97);
  const targets = {};
  for (const side of ['L', 'R']) {
    const binding = bind.legs[side];
    const ankle = binding.positions[2];
    const foot = pose.footContacts[side];
    const restX = side === 'L' ? -referenceWidth : referenceWidth;
    const root = pose.rootPosition;
    let footHeight = (foot.y - Math.max(0, root[1])) * scale;
    if (!foot.planted && footHeight > 0) footHeight = soften(footHeight, legLength*.14);
    let target = [ankle[0] + (foot.x-root[0]-restX)*scale, ankle[1]+footHeight, ankle[2]+(foot.z-root[2])*scale];
    const hip = add(pivot, rotateVector(reference, subtract(binding.positions[0], pivot)));
    const step = side === 'L' ? progress(seated, .025, .46) : progress(seated, .46, .895);
    // Establish both feet in front of the seat by transferring one support
    // at a time. Reversing the continuous progression also reverses this
    // placement without teleporting a planted foot or replaying a clip.
    const seatFoot = add(hip, add(multiply(forward, binding.lengths[0]*.94+binding.lengths[1]*.06),
      multiply(right, ankle[0]-binding.positions[0][0])));
    seatFoot[1] = ankle[1];
    target = mix(target, seatFoot, step);
    target[1] += legLength*.055*Math.sin(Math.PI*step);
    const planted = step <= .001 ? foot.planted : step >= .999;
    if (planted) {
      const horizontal = Math.hypot(target[0]-hip[0], target[2]-hip[2]);
      const reach = binding.lengths[0]+binding.lengths[1]-1e-5;
      const maxHipHeight = target[1]+Math.sqrt(Math.max(0, reach*reach-horizontal*horizontal));
      pelvisOffset = Math.min(pelvisOffset, maxHipHeight-hip[1]);
    }
    targets[side] = { binding, target, hip, foot, planted };
  }
  // A malformed or unreachable external contact must not collapse the body.
  // The ordinary controller stays within this actual support envelope.
  pelvisOffset = Math.max(Math.min(-legLength*.20, seatDrop*seated-legLength*.10), pelvisOffset);
  const orientations = new Map();
  const skirtSwing = {};
  for (const side of ['L', 'R']) {
    const { binding, target, hip, planted } = targets[side];
    hip[1] += pelvisOffset;
    const solved = solveLimb(binding, hip, target, reference, forward);
    for (let i = 0; i < 2; i++) orientations.set(binding.indexes[i], solved.orientations[i]);
    let ankleQ = quatMul(reference, binding.orientations[2]);
    if (!planted) {
      const axis = rotateVector(reference, [1, 0, 0]);
      const swing = soften(pose['legSwing'+side] * .16, .12);
      ankleQ = quatMul(quatAxisAngle(axis, swing), ankleQ);
    }
    orientations.set(binding.indexes[2], ankleQ);
    const thigh = subtract(solved.middle, hip);
    skirtSwing[side] = Math.max(0, Math.atan2(dot(thigh, forward), -thigh[1])
      - Math.atan2(binding.axes[0][2], -binding.axes[0][1]));
  }
  return { pelvisOffset, orientations, skirtSwing };
}

function planArm(binding, upper, parentWorld, pose, side, folded, mouth) {
  const reference = quatMul(bindRotation(parentWorld).q, binding.inverseParentBind);
  const shoulder = [0, 1, 2].map(axis =>
    parentWorld[axis]*upper.t[0]+parentWorld[4+axis]*upper.t[1]+parentWorld[8+axis]*upper.t[2]+parentWorld[12+axis]);
  // The long dress's authored resting arms cradle the wrists in front of
  // the body. Let motion shift the wrist and bend the elbow together, with
  // smaller shoulder excursions than the shorter Chibi arm.
  const pitch = soften(pose['armPitch'+side], folded ? .26 : .40);
  const yaw = soften(pose['shoulderYaw'+side], folded ? .13 : .22);
  const restReach = subtract(binding.positions[2], binding.positions[0]);
  const rotatedReach = rotateVector(quatEuler(pitch, yaw, 0), restReach);
  const reach = multiply(rotatedReach, 1 - Math.min(.08, Math.hypot(pitch, yaw)*.12));
  let target = add(shoulder, rotateVector(reference, reach));
  const task = pose.activityPose;
  const armLength = binding.lengths[0]+binding.lengths[1];
  const sign = side === 'L' ? -1 : 1;
  let palmDirection;
  if (task) {
    const centerX = -binding.positions[0][0];
    const lap = [centerX+sign*armLength*.22, -armLength*.58, armLength*.66];
    const reading = [centerX+sign*armLength*.28, -armLength*.135, armLength*.77];
    target = mix(target, add(shoulder, rotateVector(reference,lap)), finite(task.seated));
    target = mix(target, add(shoulder, rotateVector(reference,reading)), finite(task.read));
    if (mouth && side === 'R') {
      const offered = add(mouth, rotateVector(reference, [armLength*.085, -armLength*.042, armLength*.10]));
      target = mix(target, offered, finite(task.bite));
      palmDirection = unit(subtract(mouth,target));
    }
  }
  const elbow = mix(binding.pole, [sign*.52,-.86,.12],finite(task?.seated));
  const solved = solveLimb(binding, shoulder, target, reference, rotateVector(reference, elbow));
  const handDirection = unit(subtract(solved.end, solved.middle));
  let handQ = quatMul(rotationBetween(rotateVector(reference, binding.axes[1]), handDirection),
    quatMul(reference, binding.orientations[2]));
  if (task && finite(task.seated) > 0) {
    const direction = palmDirection && finite(task.bite) > .12 ? palmDirection
      : rotateVector(reference, unit([-sign*.55*finite(task.read), -.15, 1]));
    const hold = quatMul(rotationBetween(rotateVector(handQ,[0,1,0]), direction), handQ);
    const blend = Math.max(finite(task.read), finite(task.bite), finite(task.seated)*.45);
    handQ = unit(mix(handQ, dot(handQ,hold)<0?multiply(hold,-1):hold, blend));
  }
  return new Map([
    [binding.indexes[0], solved.orientations[0]], [binding.indexes[1], solved.orientations[1]],
    [binding.indexes[2], handQ],
  ]);
}

function rejectAlong(vector, axis) {
  const projection = dot(vector, axis);
  return vector.map((value, i) => value - projection * axis[i]);
}

function directionFrame(pitch, yaw) {
  const cp = Math.cos(pitch);
  const tangent = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
  const lateral = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const normal = cross(lateral, tangent);
  const matrix = new Float32Array([...lateral, 0, ...tangent, 0, ...normal, 0, 0, 0, 0, 1]);
  return { tangent, q: bindRotation(matrix).q };
}

function smoothRestCurve(samples) {
  // Fit an angular curve over measured arc length, retaining both the
  // pelvis connection and terminal direction. This spreads abrupt changes
  // in baked segment angles without replacing the sculpted rest profile.
  let pitches = samples.map(sample => sample.restPitch);
  const originalDrop = samples.reduce((sum, sample) => sum + sample.length * Math.sin(sample.restPitch), 0);
  const arcLength = samples.reduce((sum, sample) => sum + sample.length, 0);
  const tallDrop = arcLength > 0 && Math.abs(originalDrop) / arcLength > .85;
  for (let pass = 0; pass < (tallDrop ? 10 : 4); pass++) {
    pitches = pitches.map((value, i) => {
      if (i === 0 || i === pitches.length - 1) return value;
      const position = samples[i].arc;
      const previous = samples[i-1].arc;
      const next = samples[i+1].arc;
      const fraction = (position - previous) / Math.max(1e-6, next - previous);
      return .45 * value + .55 * (pitches[i-1] * (1-fraction) + pitches[i+1] * fraction);
    });
  }
  // Match the measured vertical drop so smoothing doesn't lift a heavy tail
  // off the floor. Apply the correction smoothly, away from both endpoints.
  const weights = samples.map(sample => Math.sin(Math.PI * sample.arc));
  let correction = 0;
  for (let iteration = 0; iteration < 5; iteration++) {
    let height = 0, derivative = 0;
    for (const [i, sample] of samples.entries()) {
      const angle = pitches[i] + correction * weights[i];
      height += sample.length * Math.sin(angle);
      derivative += sample.length * Math.cos(angle) * weights[i];
    }
    if (Math.abs(derivative) < 1e-6) break;
    correction = limit(correction + (originalDrop - height) / derivative, tallDrop ? .24 : .18);
  }
  return pitches.map((pitch, i) => pitch + correction * weights[i]);
}

function tailBindAxes(world, entries, nodes, indexes) {
  let distance = 0;
  const samples = [];
  for (const [segment, index] of indexes.entries()) {
    const current = world[index];
    const bind = bindRotation(current).q;
    const nextIndex = indexes[segment + 1];
    // The end segment may have flukes at the same pivot. Use its exported
    // longitudinal axis when no following shaft joint can define a tangent.
    const offset = nextIndex === undefined ? null : [12, 13, 14].map(axis => world[nextIndex][axis] - current[axis]);
    const length = offset ? Math.hypot(...offset) : 0;
    const tangent = nextIndex === undefined || length < 1e-8
      ? rotateVector(bind, [0, 1, 0])
      : unit(offset);
    // Preserve forward-pointing sections of the rest J-curve as pitch beyond
    // vertical rather than an incorrect 180-degree yaw reversal.
    const horizontal = Math.hypot(tangent[0], tangent[2]);
    const backward = tangent[2] <= 0;
    const restPitch = Math.atan2(tangent[1], backward ? horizontal : -horizontal);
    const restYaw = backward ? Math.atan2(-tangent[0], -tangent[2]) : Math.atan2(tangent[0], tangent[2]);
    const restFrame = directionFrame(restPitch, restYaw);
    const inverse = quatInverse(bind);
    entries[index].tail = {
      segment, tangent, length, distance, restPitch, restYaw,
      frameToBind: quatMul(quatInverse(restFrame.q), bind),
      rollAxis: rotateVector(inverse, tangent),
    };
    samples.push(entries[index].tail);
    distance += length;
  }
  // The last pivot orients the flukes. Sample the whole shaft profile
  // across the segments that carry length, including the terminal tangent.
  const lastSegmentStart = samples.at(-2)?.distance ?? 0;
  for (const sample of samples) sample.arc = lastSegmentStart > 1e-8
    ? Math.min(1, sample.distance / lastSegmentStart) : 0;
  const smoothed = smoothRestCurve(samples);
  const floorMargin = Math.max(0, Math.min(.04, ...indexes.map(index => world[index][13])));
  for (const [i, sample] of samples.entries()) {
    sample.smoothPitch = smoothed[i];
    sample.floorMargin = floorMargin;
  }
  for (const [index, entry] of entries.entries()) {
    if (!FLUKE_CHANNEL.test(entry.channel)) continue;
    const parent = nodes[index].parent;
    const tangent = entries[parent]?.tail?.tangent;
    if (!tangent) continue;
    const bind = bindRotation(world[index]).q;
    const span = rotateVector(bind, [0, 1, 0]);
    // A single aft-facing hinge gives opposite local-X signs on the mirrored
    // leaves. Determine physical left/right from their actual pivot positions.
    const hinge = unit(rejectAlong(tangent, span));
    entry.fluke = {
      side: world[index][12] < world[parent][12] ? 'L' : 'R',
      axis: rotateVector(quatInverse(bind), hinge),
    };
  }
}

function cumulativeProfile(values, maximum) {
  let sum = 0;
  return Array.from(values ?? [], value => {
    sum += limit(value, maximum);
    return sum;
  });
}

function sampleCurve(values, fraction) {
  if (!values.length) return 0;
  const index = fraction * (values.length - 1);
  const a = Math.floor(index);
  const b = Math.min(values.length - 1, a + 1);
  return finite(values[a]) * (1 - (index-a)) + finite(values[b]) * (index-a);
}

function smoothDirections(values) {
  return values.map((value, i) => i === 0 || i === values.length - 1
    ? value
    : .64 * value + .18 * (values[i-1] + values[i+1]));
}

function tailPoseProfiles(pose) {
  const pitch = cumulativeProfile(pose.tailLocalPitch, Math.PI);
  const yaw = cumulativeProfile(pose.tailAngles, Math.PI / 2);
  const roll = cumulativeProfile(pose.tailRoll, .09).map(value => limit(value, .4));
  const absolutePitch = pose.tailPitch?.length ? Array.from(pose.tailPitch, finite) : [];
  return {
    pitch: smoothDirections(pitch), yaw: smoothDirections(yaw), roll,
    absolutePitch: smoothDirections(absolutePitch),
    blend: absolutePitch.length ? Math.max(0, Math.min(1, finite(pose.tailShapeBlend))) : 0,
    active: Boolean(pitch.length || yaw.length || roll.length || absolutePitch.length),
    grounded: pose.locomotion === 'ground' || pose.locomotion === 'run'
      || (pose.locomotion === 'landing' && finite(pose.rootPosition?.[1]) < .015),
  };
}

function caudalDesired(bind,pose,legPlan,profiles,seated){
  const limits=caudalEnvelope(bind,pose,legPlan);
  if(!limits)return null;
  const segments=bind.shaft.map(i=>{
    const arc=bind.entries[i].tail.arc,p=sampleCurve(profiles.pitch,arc);
    const drive=p*(1-seated)+limit(p,.12)*seated;
    return [compressAngle(drive,limits.pitch),compressAngle(sampleCurve(profiles.yaw,arc),limits.yaw),compressAngle(sampleCurve(profiles.roll,arc),limits.roll)];
  });
  const inherited=segments.at(-1)[2],leaf=['L','R'].map(side=>compressAngle(finite(pose['flukeRoll'+side])-inherited,limits.roll*.65));
  return {owner:bind,rate:limits.rate,segments,leaf};
}

export function createCaudalFrameLimiter(asset,{elastic=false,cloth=false,shaftTissue=false}={}){
  prepareTailFloorSamples(asset);
  const bind=bindCache.get(asset.nodes);
  const rest=elastic||cloth?evaluatePoseWorldMatrices(asset.nodes,{}):null;
  const geometry=elastic?prepareElasticGeometry(asset,rest):null;
  const skirts=cloth?createClothDynamics(asset.nodes,rest,bind.hips,rest.map(m=>bindRotation(m).q),pose=>{
    const root=pose.rootPosition,leg=planLegs(bind,pose);
    if(!root?.every(Number.isFinite)||!leg)return null;
    return [root[0],Math.max(0,root[1])+leg.pelvisOffset,root[2]];
  }):null;
  const soft=geometry?createElasticProfileController(asset,geometry,{shaftTissue}):null;
  const limiter=createCaudalRateLimiter(pose=>caudalDesired(bind,pose,planLegs(bind,pose),tailPoseProfiles(pose),
    Math.max(0,Math.min(1,finite(pose.activityPose?.seated)))));
  let progress=0, cached=new WeakMap(), latest=null, observed=null, samples=null, clock=0, sequence=0, previous=null, measurement=null,pendingScan=null;
  // Only the explicit local controller can request this posture. No desktop data
  // or broad floor forces are involved. Calibrations are for the measured rigs.
  const compact=asset.skins.length===1 && bind.shaft.length===6 && bind.tailLength>.32 && bind.tailLength<.53;
  const long=asset.skins.length===1 && bind.shaft.length===7 && bind.tailLength>.75 && bind.tailLength<1.05;
  const pattern=compact?[0,0,0,.16,.22,.28,.34]:[0,.08,.2,.28,.24,.16,.04];
  const depth=(compact?-10:-15)*Math.PI/180;
  const eligible=pose=>(compact||long)&&pose.tailSupport===true &&
    pose.locomotion==='ground' && finite(pose.activityPose?.seated)<.01 &&
    Math.hypot(...(pose.rootVelocity??[Infinity]))<.015 &&
    ['L','R'].every(side=>pose.footContacts?.[side]?.planted===true);
  return {
    apply(pose,dt) {
      if(cached.has(pose)) return cached.get(pose);
      const requested=eligible(pose),tick=Math.max(0,Math.min(.05,finite(dt)));
      progress=Math.max(0,Math.min(1,progress+(requested?1:-1)*tick/1.2));
      const weight=progress*progress*(3-2*progress);
      const input=weight>0?{...pose,tailLocalPitch:Array.from({length:7},(_,i)=>finite(pose.tailLocalPitch?.[i])+depth*weight*pattern[i])}:pose;
      // Cloth reads the physical body tick. FK, support and repeated renders then share the same frame.
      const frame=limiter.apply(skirts?skirts.apply(input,dt):input,dt);
      if(frame.caudalKinematic) frame.caudalKinematic.supportWeight=weight;
      if(soft){
        const w=evaluatePoseWorldMatrices(asset.nodes,frame);
        frame.caudalElastic=soft.step(frame,w,tick);
        cacheElasticWorld(asset.nodes,frame,w);
      }
      clock+=tick;latest={frame,requested,tick,weight,clock,sequence:++sequence};cached.set(pose,frame);
      return frame;
    },
    // Read once per body tick, after FK. Render/hit-test repeats do not evolve
    // either the support controller or its measured settlement clock.
    supportsLeafPressure:Boolean(soft&&geometry?.indentation),
    noteElasticTouch:event=>soft?.touch(event)??false,
    // Resolve anatomical side from the three original vertices of an actual narrow-phase hit.
    // Screen-left can denote either fluke after a turn.
    noteElasticHit(hit,strength=1,sampledYaw=latest?.frame?.rootYaw??0){
      if(!soft||hit?.mesh!==geometry.mesh||hit?.primitive!==geometry.primitive||!Array.isArray(hit?.point)||!hit.point.every(Number.isFinite))return false;
      if(!latest?.frame||!Number.isFinite(sampledYaw))return false;
      return soft.hit(hit,sampledYaw,strength);
    },
    support(frame,world) {
      if(latest?.frame!==frame)return {established:false,verified:false};
      if(observed?.frame===frame)return observed.result;
      const {requested,weight,tick,clock,sequence}=latest;
      let result={established:false,verified:false,measuredAt:null,age:null};
      if(!requested){previous=null;measurement=null;pendingScan=null;}
      else {
        samples??=supportWitnesses(asset,bind,geometry);
        const profile=elasticProfile(asset,frame),hash=profile?.hash??null;
        if(samples&&!samples.ready)samples.advance(1.25);
        if(samples?.ready && weight>=.999){
          if(profile){
            if(!pendingScan&&(!measurement||clock-measurement.at>=.07))pendingScan={scan:samples.scan(world,profile),at:clock,world,hash};
            if(pendingScan){
              const minima=pendingScan.scan.advance(2.2);
              if(minima){measurement=minima.every(Number.isFinite)?{minima,at:pendingScan.at,world:pendingScan.world,hash:pendingScan.hash}:null;pendingScan=null;}
            }
          }else{
            pendingScan=null;
            if(!measurement||measurement.hash!==null||clock-measurement.at>=.15){
              const minima=samples.minima(world,null);
              measurement=minima.every(Number.isFinite)?{minima,at:clock,world,hash}:null;
            }
          }
          const consecutive=previous?.sequence===sequence-1;
          if(measurement){
            const age=clock-measurement.at;
            // A changing elastic field invalidates the cached proof. Do not
            // reuse a bone-only motion bound for nonrigid deformation. Even
            // with the same profile, use fresh exact sample only, rather than
            // an unverified Lipschitz approximation. No repeated full scan.
            const same=measurement.hash===hash,baseDrift=samples.bound(world,measurement.world),baseSpeed=consecutive&&tick>0?samples.bound(world,previous.world):Infinity;
            // Equal quantized field and zero actual affine motion: the exact
            // measured warped points remain equal. Otherwise fail closed.
            const exactProfile=!profile||(same&&baseDrift<=1.00001e-7&&previous?.hash===hash&&baseSpeed<=1.00001e-7);
            const drift=profile?(exactProfile?0:Infinity):baseDrift;
            const speed=consecutive&&tick>0&&previous.hash===hash?(profile?(exactProfile?0:Infinity):baseSpeed/tick):Infinity;
            const verified=age<=.20&&same&&exactProfile&&Number.isFinite(drift);
            // Each minimum lies within +/- drift of the last exact scan.
            // If the bound is too loose, this instant is not established.
            result={established:verified&&speed<=.015&&measurement.minima.every(y=>y-drift>=0&&y+drift<=.003),verified,measuredAt:measurement.at,age,minima:measurement.minima,drift,speed};
          }
        }
        previous={world,sequence,hash};
      }
      observed={frame,result};return result;
    },
    reset(){limiter.reset();skirts?.reset();soft?.reset();progress=0;cached=new WeakMap();latest=null;observed=null;previous=null;measurement=null;pendingScan=null;clock=0;sequence=0;}

  };
}

// Single-skin fixtures only: the current parser/renderer maps all skinned
// meshes to skins[0]. Compile one shared packed set, incrementally, only for
// an explicit support request. Mesh vertices are never expanded into JS objects.
function supportWitnesses(asset,bind,geometry){
  if(!bind.legs||asset.skins.length!==1)return null;
  const skin=asset.skins[0],footRoots=[bind.legs.L.indexes[2],bind.legs.R.indexes[2]];
  const masks=skin.joints.map(n=>{
    const e=bind.entries[n];let flag=e.tail||e.fluke?1:0;
    if(e.fluke?.side==='L')flag|=2;if(e.fluke?.side==='R')flag|=4;
    for(let k=n;k>=0;k=asset.nodes[k].parent){
      if(k===footRoots[0])flag|=8;if(k===footRoots[1])flag|=16;
    }return flag;
  });
  const capacity=256,stride=17,blocks=[],extents=new Float64Array(skin.joints.length*3),active=new Uint8Array(skin.joints.length);
  const counts=new Float64Array(5);
  let block=null,used=0,ready=false;
  function* build(){
    for(const [mi,mesh] of asset.meshes.entries())for(const [pi,p] of mesh.primitives.entries()){
      if(!p.joints||!p.weights)continue;
      const count=p.pos.length/3;
      // An unused vertex cannot be a visible contact witness.
      const visible=p.idx?new Uint8Array(count):null;
      if(visible)for(const i of p.idx)visible[i]=1;
      for(let i=0;i<count;i++){
        if(i%64===0)yield;
        if(visible&&!visible[i])continue;
        counts.fill(0);let total=0;
        for(let k=0;k<4;k++){
          const q=4*i+k,j=p.joints[q],w=p.weights[q],f=masks[j]??0;
          if(!w||!skin.ibms[j])continue;
          total+=w;for(let g=0;g<5;g++)if(f&(1<<g))counts[g]+=w;
        }
        if(!total)continue;
        let group=0;
        if(counts[0]/total>=.8){group|=1;for(let g=1;g<=2;g++)if(counts[g]/total>=.5)group|=1<<g;}
        for(let g=3;g<=4;g++)if(counts[g]/total>.98)group|=1<<g;
        if(!group)continue;
        if(!block||used===capacity){block=new Float32Array(capacity*stride);blocks.push({data:block,count:0});used=0;}
        const base=used*stride;block[base]=group;
        if(geometry){
          const entry=blocks.at(-1),tailVertex=mi===geometry.mesh&&pi===geometry.primitive;
          (entry.axis??=new Float32Array(capacity).fill(-1))[used]=tailVertex?geometry.axis[i]:-1;
          if(tailVertex&&geometry.section)(entry.arc??=new Float32Array(capacity))[used]=geometry.section.basis[i];
          if(tailVertex&&geometry.indentation)(entry.press??=new Float32Array(capacity*4)).set(geometry.indentation.material.subarray(4*i,4*i+4),4*used);
        }
        const x=p.pos[3*i],y=p.pos[3*i+1],z=p.pos[3*i+2];
        // Joint index plus weighted xyz; weights occupy a parallel lane.
        for(let k=0;k<4;k++){
          const q=4*i+k,j=p.joints[q],w=p.weights[q]/total,m=skin.ibms[j],o=base+1+4*k;
          if(!w||!m){block[o]=0;block[o+1]=0;block[o+2]=0;block[o+3]=0;continue;}
          const px=m[0]*x+m[4]*y+m[8]*z+m[12],py=m[1]*x+m[5]*y+m[9]*z+m[13],pz=m[2]*x+m[6]*y+m[10]*z+m[14];
          block[o]=j;block[o+1]=px*w;block[o+2]=py*w;block[o+3]=pz*w;
          // weight retained separately; each block's weights allocated once.
          const record=blocks.at(-1);(record.weights??=new Float32Array(capacity*4))[used*4+k]=w;
          active[j]=1;
          extents[3*j]=Math.max(extents[3*j],Math.abs(px));extents[3*j+1]=Math.max(extents[3*j+1],Math.abs(py));extents[3*j+2]=Math.max(extents[3*j+2],Math.abs(pz));
        }
        used++;blocks.at(-1).count=used;
      }
    }
    ready=true;
  }
  const iterator=build();
  return {
    get ready(){return ready;},
    advance(budgetMs){const finish=performance.now()+budgetMs;while(!ready&&performance.now()<finish)iterator.next();},
    minima(world,profile){
      const minima=[Infinity,Infinity,Infinity,Infinity,Infinity];
      for(const {data,count,weights,axis,arc,press} of blocks)for(let i=0;i<count;i++){
        const base=i*stride,group=data[base];let x=0,y=0,z=0;const warp=profile&&axis?.[i]>=0;
        for(let k=0;k<4;k++){
          const w=weights[i*4+k];if(!w)continue;
          const o=base+1+4*k,m=world[skin.joints[data[o]]];
          y+=m[1]*data[o+1]+m[5]*data[o+2]+m[9]*data[o+3]+m[13]*w;
          if(warp){x+=m[0]*data[o+1]+m[4]*data[o+2]+m[8]*data[o+3]+m[12]*w;z+=m[2]*data[o+1]+m[6]*data[o+2]+m[10]*data[o+3]+m[14]*w;}
        }
        if(warp)y=profile.warp.warpY(x,y,z,axis[i],arc?.[i],press?.subarray(4*i,4*i+4));
        for(let g=0;g<5;g++)if(group&(1<<g))minima[g]=Math.min(minima[g],y);
      }return minima;
    },
    scan(world,profile){
      const minima=[Infinity,Infinity,Infinity,Infinity,Infinity];
      function* sweep(){
        for(const {data,count,weights,axis,arc,press} of blocks)for(let i=0;i<count;i++){
          if(i%64===0)yield;
          const base=i*stride,group=data[base];let x=0,y=0,z=0;const warp=profile&&axis?.[i]>=0;
          for(let k=0;k<4;k++){
            const w=weights[i*4+k];if(!w)continue;
            const o=base+1+4*k,m=world[skin.joints[data[o]]];
            y+=m[1]*data[o+1]+m[5]*data[o+2]+m[9]*data[o+3]+m[13]*w;
            if(warp){x+=m[0]*data[o+1]+m[4]*data[o+2]+m[8]*data[o+3]+m[12]*w;z+=m[2]*data[o+1]+m[6]*data[o+2]+m[10]*data[o+3]+m[14]*w;}
          }
          if(warp)y=profile.warp.warpY(x,y,z,axis[i],arc?.[i],press?.subarray(4*i,4*i+4));
          for(let g=0;g<5;g++)if(group&(1<<g))minima[g]=Math.min(minima[g],y);
        }
        return minima;
      }
      const iterator=sweep();
      return {advance(ms){const deadline=performance.now()+ms;while(performance.now()<deadline){const v=iterator.next();if(v.done)return v.value;}return null;}};
    },
    bound(world,other){
      let bound=0;
      // Every vertex is a convex weighted combination. Each per-bone affine
      // movement has this conservative box bound over all its local points.
      for(let j=0;j<active.length;j++)if(active[j]){
        const a=world[skin.joints[j]],b=other[skin.joints[j]];
        const dx=extents[3*j],dy=extents[3*j+1],dz=extents[3*j+2];
        const row=k=>Math.abs(a[12+k]-b[12+k])+Math.abs(a[k]-b[k])*dx+Math.abs(a[k+4]-b[k+4])*dy+Math.abs(a[k+8]-b[k+8])*dz;
        bound=Math.max(bound,Math.hypot(row(0),row(1),row(2)));
      }return bound+1e-7;
    }
  };
}

function tailLocalOrientation(entry, parentWorld, profiles, rootYaw, groundLift = 0) {
  const { arc, smoothPitch, restYaw, length, floorMargin, frameToBind, rollAxis } = entry.tail;
  const relative = smoothPitch + sampleCurve(profiles.pitch, arc);
  const absolute = sampleCurve(profiles.absolutePitch, arc);
  // Spread a ground-contact correction along the shaft, keeping its pelvis
  // seam anchored and avoiding an isolated bend at the terminal joint.
  let pitch = relative + (absolute - relative) * profiles.blend;
  if (profiles.seatWeight > 0) {
    const restingCurve = profiles.seatPitch*(1-arc) + limit(sampleCurve(profiles.pitch, arc), .12);
    pitch += (restingCurve-pitch)*profiles.seatWeight*(1-profiles.blend);
  }
  const physical=profiles.kinematic?.segments[entry.tail.segment];
  if(physical) {
    const neutral=smoothPitch+(profiles.seatPitch*(1-arc)-smoothPitch)*profiles.seatWeight;
    pitch=neutral+physical[0];
  }
  pitch+=groundLift*arc*(2-arc);
  // The tail remains embedded at its pelvis seam. A large upward turn is
  // taken progressively through the first third of the actual arc instead
  // of folding the skin tightly at its root.
  pitch -= Math.max(0, pitch - .42) * Math.max(0, 1 - arc / .34);
  const yaw=physical?rootYaw+restYaw+physical[1]:rootYaw+restYaw*(1-profiles.blend)+sampleCurve(profiles.yaw,arc);
  const roll=physical?physical[2]:sampleCurve(profiles.roll,arc);
  if (profiles.grounded && parentWorld && length > 1e-6) {
    const t = entry.t;
    const y = parentWorld[1]*t[0] + parentWorld[5]*t[1] + parentWorld[9]*t[2] + parentWorld[13];
    const minSin = Math.max(-1, Math.min(1, (floorMargin-y) / length));
    if (Math.sin(pitch) < minSin) {
      pitch = Math.asin(minSin);
    }
  }
  const frame = directionFrame(pitch, yaw);
  const worldQ = quatMul(frame.q, quatMul(frameToBind, quatAxisAngle(rollAxis, roll)));
  return parentWorld ? quatMul(quatInverse(bindRotation(parentWorld).q), worldQ) : worldQ;
}

function prepareBind(nodes) {
  const world = new Array(nodes.length);
  const entries = nodes.map(node => {
    const matrix = node.matrix ?? node.m;
    let rest, t, r, s;
    if (matrix) {
      rest = matrix;
      t = [matrix[12], matrix[13], matrix[14]];
      const parts = bindRotation(matrix);
      r = parts.q;
      s = parts.scales;
    } else {
      t = node.translation ?? node.t;
      r = node.rotation ?? node.r;
      s = node.scale ?? node.s;
      rest = new Float32Array(16);
      matrixTRS(rest, t, r, s);
    }
    return { rest, t, r, s, channel: canonicalNames.get(node.name) };
  });
  const evalBind = i => {
    if (world[i]) return;
    const parent = nodes[i].parent;
    world[i] = new Float32Array(16);
    if (parent >= 0) {
      evalBind(parent);
      matrixMultiply(world[i], world[parent], entries[i].rest);
    } else world[i].set(entries[i].rest);
  };
  for (let i = 0; i < nodes.length; i++) evalBind(i);

  // Feet.L in the controller denotes the model's negative-X support. Some
  // exporters name this side R, so map channels by measured bind positions.
  const left = entries.findIndex(entry => entry.channel === 'UpperLeg_L');
  const right = entries.findIndex(entry => entry.channel === 'UpperLeg_R');
  const hips = entries.findIndex(entry => entry.channel === 'Hips');
  const swap = left >= 0 && right >= 0 && world[left][12] > world[right][12];
  const armLeft = entries.findIndex(entry => entry.channel === 'UpperArm_L');
  const armRight = entries.findIndex(entry => entry.channel === 'UpperArm_R');
  const swapArms = armLeft >= 0 && armRight >= 0 && world[armLeft][12] > world[armRight][12];
  const layered = nodes.some(node => /^DS_skirtFold_/.test(node.name));
  const short = !layered && nodes.some(node => /^J_Sec_[LR]_Skirt/.test(node.name));
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    // The outer and gathered inner front panels are actually weighted to
    // these fold roots and skirt chains. Lift each panel about its own bind
    // pivot as the corresponding leg comes forward.
    if (short && /^J_Sec_[LR]_SkirtFront1_/.test(nodes[i].name)) {
      entry.channel = 'Apron';
    }
    if (layered && hips >= 0) {
      const frontFold = /^DS_skirtFold_(?:[LR]_Upper|C_UpperL)$/.test(nodes[i].name);
      const frontChain = /^DS_skirt_\d+_01$/.test(nodes[i].name) && world[i][14] > world[hips][14] + .04;
      const lowerFold = /^DS_skirtFold_(?:[LR]_Lower|C_LowerL)$/.test(nodes[i].name);
      const lowerChain = /^DS_skirt_\d+_03$/.test(nodes[i].name) && world[i][14] > world[hips][14] + .10;
      if (frontFold || frontChain || lowerFold || lowerChain) {
        const dx = world[i][12] - world[hips][12];
        entry.channel = (lowerFold || lowerChain ? 'SkirtFrontLower_' : 'SkirtFront_') + (dx < -.02 ? 'L' : dx > .02 ? 'R' : 'C');
      }
    }
    if (entry.channel && !BIND_LOCAL_CHANNEL.test(entry.channel)) {
      entry.bind = bindRotation(world[i]).q;
      entry.inverseBind = quatInverse(entry.bind);
    }
    if ((swap && LEG_CHANNEL.test(entry.channel)) || (swapArms && ARM_CHANNEL.test(entry.channel))) {
      entry.channel = entry.channel.slice(0, -1) + (entry.channel.endsWith('L') ? 'R' : 'L');
    }
  }
  const legs = Object.fromEntries(['L', 'R'].map(side => [
    side, limbBinding(entries, world, ['UpperLeg_', 'LowerLeg_', 'Foot_'].map(name => name+side)),
  ]));
  const arms = Object.fromEntries(['L', 'R'].map(side => {
    const arm = limbBinding(entries, world, ['UpperArm_', 'LowerArm_', 'Hand_'].map(name => name+side));
    if (arm && nodes[arm.indexes[0]].parent >= 0) {
      arm.inverseParentBind = quatInverse(bindRotation(world[nodes[arm.indexes[0]].parent]).q);
      return [side, arm];
    }
    return [side, null];
  }));
  const head = entries.findIndex(entry => entry.channel === 'Head');
  const eyes = entries.flatMap((entry,index)=>/^Eye_[LR]$/.test(entry.channel)?[index]:[]);
  let mouthLocal = null;
  if (head >= 0 && eyes.length === 2) {
    const eye = mix(positionOf(world[eyes[0]]),positionOf(world[eyes[1]]),.5);
    const size = Math.hypot(...subtract(positionOf(world[eyes[0]]),positionOf(world[eyes[1]])));
    // Eye pivots are inside the skull. Scale to the projected lip surface
    // measured on the two rigs, rather than aiming for the eyeball plane.
    const point = add(eye,short ? [0,-size*1.55,size*2.08] : [0,-size*.88,size*1.13]);
    const headBasis = bindRotation(world[head]);
    mouthLocal = rotateVector(quatInverse(headBasis.q),subtract(point,positionOf(world[head])))
      .map((v,i)=>v/(headBasis.scales[i]||1));
  }
  const shaft = entries.flatMap((entry, index) => TAIL_SEGMENT.test(entry.channel) ? [index] : [])
    .sort((a, b) => entries[a].channel.localeCompare(entries[b].channel));
  tailBindAxes(world, entries, nodes, shaft);
  const affected = entries.flatMap((entry, index) => {
    let ancestor = index;
    while (ancestor >= 0) {
      if (entries[ancestor].tail || entries[ancestor].fluke) return [index];
      ancestor = nodes[ancestor].parent;
    }
    return [];
  });
  return {
    entries, shaft, affected,
    tailRootY: shaft.length ? world[shaft[0]][13] : 0,
    tailLength: shaft.reduce((sum,index) => sum + entries[index].tail.length, 0),
    legs: hips >= 0 && legs.L && legs.R ? legs : null, arms, head, mouthLocal,
    legPivot: hips >= 0 ? positionOf(world[hips]) : null,
    hips,
    envelope: layered ? GARMENT_ENVELOPES.layered : short ? GARMENT_ENVELOPES.short : undefined,
    layered,
  };
}

/** Measured shaft span in the current model-space matrices. */
export function getTailSpan(nodes, world) {
  let bind = bindCache.get(nodes);
  if (!bind) {
    bind = prepareBind(nodes);
    bindCache.set(nodes, bind);
  }
  const shaft = bind.shaft;
  if (!shaft.length) return null;
  let length = 0;
  const position = index => Array.from(world[index].slice(12, 15));
  let previous = position(shaft[0]);
  for (const index of shaft.slice(1)) {
    const next = position(index);
    length += Math.hypot(...next.map((value, axis) => value - previous[axis]));
    previous = next;
  }
  return { origin: position(shaft[0]), length, pelvis: bind.hips >= 0 ? position(bind.hips) : null };
}

/** Live model-space support and grasp anchors used by local prop renderers. */
export function getActivityAnchors(nodes, world, pose) {
  let bind = bindCache.get(nodes);
  if (!bind) {
    bind = prepareBind(nodes);
    bindCache.set(nodes,bind);
  }
  if (!bind.legs || !bind.arms.L || !bind.arms.R || bind.hips < 0 || bind.head < 0) return null;
  const pelvis = positionOf(world[bind.hips]);
  const [thigh, shin] = bind.legs.L.lengths;
  const forward = rotateVector(quatEuler(0,finite(pose.rootYaw),0),[0,0,1]);
  // A fitted costume carries measured dressed-seat proportions on its pelvis. Older GLBs retain their original seat.
  const fit=nodes[bind.hips].seatFit;
  const calibrated=Number.isFinite(fit?.radiusPerThigh) && fit.radiusPerThigh>=.3 && fit.radiusPerThigh<=.8 &&
    Number.isFinite(fit?.dropPerThigh) && fit.dropPerThigh>=.15 && fit.dropPerThigh<=.7;
  const seat=add(pelvis,[0,-thigh*(calibrated?fit.dropPerThigh:.23),0]);
  const width = Math.abs(bind.legs.L.positions[0][0]-bind.legs.R.positions[0][0]);
  const hands = ['L','R'].map(side => {
    const arm = bind.arms[side], m = world[arm.indexes[2]];
    return add(positionOf(m),multiply(unit([m[4],m[5],m[6]]),(arm.lengths[0]+arm.lengths[1])*.075));
  });
  const mouth = bind.mouthLocal ? transformPoint(world[bind.head],bind.mouthLocal)
    : positionOf(world[bind.head]);
  return { seat, seatRadius:[Math.max(width*.85,thigh*(calibrated?fit.radiusPerThigh:.62)),thigh*.52], hands, mouth, forward, scale:thigh+shin };
}

function skinnedPoint(influences, world) {
  const point = [0, 0, 0];
  for (const [index, x, y, z, weight] of influences) {
    const m = world[index];
    for (let axis = 0; axis < 3; axis++) {
      point[axis] += m[axis]*x + m[4+axis]*y + m[8+axis]*z + m[12+axis]*weight;
    }
  }
  return point;
}

/** Cache actual weighted tail skin support samples at GLB load, shared by
 * both renderers. Compact cells keep per-frame ground correction bounded. */
export function prepareTailFloorSamples(asset) {
  const { nodes, skins, meshes } = asset;
  let bind = bindCache.get(nodes);
  if (!bind) {
    bind = prepareBind(nodes);
    bindCache.set(nodes, bind);
  }
  if (bind.floorSamples) return;
  bind.floorSamples = [];
  const skin = skins[0];
  if (!skin || !bind.shaft.length) return;
  const rest = evaluatePoseWorldMatrices(nodes, {});
  const span = getTailSpan(nodes, rest);
  const cell = Math.max(.005, span.length / 15);
  const inverseBinds = skin.inverseBindMatrices ?? skin.ibms;
  const tailMask = skin.joints.map(index => Boolean(bind.entries[index].tail || bind.entries[index].fluke));
  const leafMask=skin.joints.map(index=>Boolean(bind.entries[index].fluke));
  const leafMin=[Infinity,Infinity,Infinity],leafMax=[-Infinity,-Infinity,-Infinity];let leafRadius=0;
  const terminal=positionOf(rest[bind.shaft.at(-1)]);
  const cells = new Map();
  let minimum = Infinity;
  for (const mesh of meshes) for (const primitive of mesh.primitives) {
    const positions = primitive.positions ?? primitive.pos;
    if (!positions || !primitive.joints || !primitive.weights) continue;
    for (let vertex = 0; vertex < positions.length / 3; vertex++) {
      let total = 0, tail = 0, leaf=0;
      for (let channel = 0; channel < 4; channel++) {
        const offset = vertex*4 + channel;
        const weight = primitive.weights[offset];
        total += weight;
        if (tailMask[primitive.joints[offset]]) tail += weight;
        if (leafMask[primitive.joints[offset]]) leaf += weight;
      }
      if (total < 1e-6 || tail / total < .8) continue;
      const x = positions[vertex*3], y = positions[vertex*3+1], z = positions[vertex*3+2];
      const influences = [];
      for (let channel = 0; channel < 4; channel++) {
        const offset = vertex*4 + channel;
        const joint = primitive.joints[offset];
        const weight = primitive.weights[offset] / total;
        if (weight <= 0 || !inverseBinds[joint]) continue;
        const m = inverseBinds[joint];
        influences.push([skin.joints[joint],
          weight * (m[0]*x + m[4]*y + m[8]*z + m[12]),
          weight * (m[1]*x + m[5]*y + m[9]*z + m[13]),
          weight * (m[2]*x + m[6]*y + m[10]*z + m[14]), weight]);
      }
      const point = skinnedPoint(influences, rest);
      minimum = Math.min(minimum, point[1]);
      if(leaf/total>=.5){for(let k=0;k<3;k++){leafMin[k]=Math.min(leafMin[k],point[k]);leafMax[k]=Math.max(leafMax[k],point[k]);}leafRadius=Math.max(leafRadius,Math.hypot(...point.map((v,k)=>v-terminal[k])));}
      const key = point.map(value => Math.floor(value / cell)).join(',');
      const previous = cells.get(key);
      if (!previous || point[1] < previous.y) cells.set(key, { y: point[1], influences });
    }
  }
  bind.floorSamples = [...cells.values()].map(sample => sample.influences);
  if(leafRadius>0)bind.tailEnvelope={radius:leafRadius,thickness:Math.max(.01,leafMax[1]-leafMin[1]),width:Math.max(.01,leafMax[0]-leafMin[0])};
  bind.skinFloor = Math.min(0, minimum) + Math.min(.008, cell * .12);
}

function minimumSkinY(samples, world) {
  let minimum = Infinity;
  for (const sample of samples) {
    let y = 0;
    for (const [index, x, localY, z, weight] of sample) {
      const m = world[index];
      y += m[1]*x + m[5]*localY + m[9]*z + m[13]*weight;
    }
    minimum = Math.min(minimum, y);
  }
  return minimum;
}

/** Evaluate the imported rig in model space, shared by both GLB renderers. */
export function evaluatePoseWorldMatrices(nodes, pose) {
  const shared=readElasticWorld(nodes,pose);if(shared)return shared;
  let bind = bindCache.get(nodes);
  if (!bind) {
    bind = prepareBind(nodes);
    bindCache.set(nodes, bind);
  }
  const { entries, envelope, layered } = bind;
  const display = garmentPose(pose, envelope);
  const legPlan = planLegs(bind, pose);
  const rotations = poseRotations(display);
  const cloth=ownedClothProfile(pose.clothKinematic,nodes);
  if (envelope) {
    // Imported face rigs already attenuate shared gaze by the bilateral blink in garmentPose.
    // A wink closes only its own iris. Do not apply the same closure twice for hosts sending both forms.
    const bs = pose.blendShapes ?? {}, bilateral = Math.max(0, Math.min(1, finite(bs.blink)));
    for (const [side, tracking] of [['L', 'eyeBlinkLeft'], ['R', 'eyeBlinkRight']]) {
      const closed = Math.min(1, Math.max(bilateral, finite(bs.EA_blink), finite(bs['EA_blink_' + side]), finite(bs[tracking])));
      if (closed > bilateral) {
        const residual = (1 - closed) / (1 - bilateral);
        rotations['Eye_' + side] = rotations['Eye_' + side].map(a => a * residual);
      }
    }
  }
  const seated = Math.max(0, Math.min(1, finite(pose.activityPose?.seated)));
  if (envelope === GARMENT_ENVELOPES.short) {
    // These panels inherit the full thigh rotation. Let the cloth hang
    // forward from the lap as the legs come up.
    rotations.Apron = [.67*seated,0,0];
  }
  if (layered) {
    const secondary = Math.max(0, finite(pose.secondary?.skirtF));
    const lift = side => Math.min(.13, .32 * (legPlan?.skirtSwing[side] ?? Math.max(0, finite(display['legSwing' + side]))) + .10 * secondary);
    const left = lift('L'), right = lift('R');
    rotations.SkirtFront_L = [-left-.88*seated, 0, 0];
    rotations.SkirtFront_R = [-right-.88*seated, 0, 0];
    rotations.SkirtFront_C = [-.8*Math.max(left, right)-.88*seated, 0, 0];
    for (const side of ['L','R','C']) rotations['SkirtFrontLower_'+side] = [.52*seated,0,0];
  }
  const tail = tailPoseProfiles(pose);
  tail.seatWeight = seated;
  tail.seatPitch = -Math.asin(Math.max(0, Math.min(.97, (bind.tailRootY+(legPlan?.pelvisOffset??0)-.04)*1.65 / Math.max(.01,bind.tailLength))));
  tail.kinematic=ownedCaudalProfile(pose.caudalKinematic,bind)??caudalDesired(bind,pose,legPlan,tail,seated);
  const inheritedRoll = tail.kinematic?.segments.at(-1)[2]??tail.roll.at(-1)??0;
  const evaluate = (groundLift, baseline) => {
    const world = baseline ? baseline.slice() : new Array(nodes.length);
    if (baseline) for (const index of bind.affected) world[index] = undefined;
    const local = new Float32Array(16);
    const armOrientations = new Map();
    const evalNode = i => {
      if (world[i]) return;
      const parent = nodes[i].parent;
      if (parent >= 0) evalNode(parent);
      const entry = entries[i];
      const angles = rotations[entry.channel];
      let matrix = entry.rest;
      let delta;
      if (entry.channel === 'UpperArm_L' || entry.channel === 'UpperArm_R') {
        const side = entry.channel.at(-1);
        const arm = bind.arms[side];
        if (arm && parent >= 0) {
          let mouth;
          if (pose.activityPose?.eat > .001 && bind.mouthLocal && bind.head >= 0) {
            evalNode(bind.head);
            mouth = transformPoint(world[bind.head],bind.mouthLocal);
          }
          for (const [index, orientation] of planArm(arm, entry, world[parent], pose, side, layered, mouth)) {
            armOrientations.set(index, orientation);
          }
        }
      }
      if (legPlan?.orientations.has(i)) {
        const orientation = legPlan.orientations.get(i);
        const q = parent >= 0 ? quatMul(quatInverse(bindRotation(world[parent]).q), orientation) : orientation;
        matrixTRS(local, entry.t, q, entry.s);
        matrix = local;
      } else if (armOrientations.has(i)) {
        const orientation = armOrientations.get(i);
        const q = quatMul(quatInverse(bindRotation(world[parent]).q), orientation);
        matrixTRS(local, entry.t, q, entry.s);
        matrix = local;
      } else if (entry.tail && tail.active) {
        // Solve each actual segment orientation from the continuous arc-length
        // curve, then express it in its animated parent's basis.
        const q = tailLocalOrientation(entry, parent >= 0 ? world[parent] : null, tail, finite(pose.rootYaw), groundLift);
        matrixTRS(local, entry.t, q, entry.s);
        matrix = local;
      } else if (entry.fluke) {
        // The frame's fluke roll includes the already-inherited shaft roll.
        // Apply only the residual leaf flex, avoiding double-counted twist.
        const requested = pose['flukeRoll' + entry.fluke.side];
        const flex=tail.kinematic?tail.kinematic.leaf[entry.fluke.side==='L'?0:1]:(Number.isFinite(requested)?limit(requested-inheritedRoll,.14):0);
        if (Math.abs(flex) > 1e-6) delta = quatAxisAngle(entry.fluke.axis, flex);
      } else if (angles?.some(value => Math.abs(value) > 1e-6)) {
        const [x, y, z] = angles;
        delta = quatEuler(x, y, entry.channel?.startsWith('FinEar_') ? -z : z);
        // Express the model-space motion in the actual bone's bind basis.
        if (entry.bind) delta = quatMul(entry.inverseBind, quatMul(delta, entry.bind));
      }
      const clothEntry=cloth?.[i];
      if(clothEntry&&(clothEntry.angles[0]!==0||clothEntry.angles[1]!==0)){
        const qModel=quatMul(quatAxisAngle(clothEntry.radialAxis,clothEntry.angles[0]),quatAxisAngle(clothEntry.tangentAxis,clothEntry.angles[1]));
        const qLocal=quatMul(quatInverse(clothEntry.bind),quatMul(qModel,clothEntry.bind));
        delta=delta?quatMul(delta,qLocal):qLocal;
      }
      if (delta) {
        matrixTRS(local, entry.t, quatMul(entry.r, delta), entry.s);
        matrix = local;
      }
      const result = new Float32Array(16);
      if (parent >= 0) matrixMultiply(result, world[parent], matrix);
      else result.set(matrix);
      if (i === bind.hips && legPlan) result[13] += legPlan.pelvisOffset;
      if (entry.channel === 'Chest' && bind.legs) {
        const [thigh,shin] = bind.legs.L.lengths;
        result[13] += (thigh+shin)*.008*limit(pose.secondary?.breath,1);
      }
      world[i] = result;
    };
    if (baseline) {
      for (const index of bind.affected) evalNode(index);
    } else {
      for (let i = 0; i < nodes.length; i++) evalNode(i);
    }
    return world;
  };
  const initial = evaluate(0);
  if (!tail.active || !tail.grounded || !bind.floorSamples?.length) return initial;
  const weight=ownedCaudalProfile(pose.caudalKinematic,bind)?.supportWeight??0;
  const supportFloor=bind.skinFloor+(Math.min(.001,bind.skinFloor)-bind.skinFloor)*weight;
  let lowLift = 0;
  let lowY = minimumSkinY(bind.floorSamples, initial);
  if (lowY >= supportFloor) return initial;

  // Solve the visible skin clearance, not just the joint centers. The
  // correction is confined to the shaft and its descendants.
  let highLift = .55;
  let highWorld = evaluate(highLift, initial);
  let highY = minimumSkinY(bind.floorSamples, highWorld);
  if (highY < supportFloor) return highY > lowY ? highWorld : initial;
  for (let iteration = 0; iteration < 5; iteration++) {
    const fraction = Math.max(.05, Math.min(.95, (supportFloor - lowY) / (highY - lowY)));
    const lift = lowLift + (highLift-lowLift) * fraction;
    const world = evaluate(lift, initial);
    const y = minimumSkinY(bind.floorSamples, world);
    if (y >= supportFloor) {
      highLift = lift;
      highY = y;
      highWorld = world;
    } else {
      lowLift = lift;
      lowY = y;
    }
  }
  return highWorld;
}
