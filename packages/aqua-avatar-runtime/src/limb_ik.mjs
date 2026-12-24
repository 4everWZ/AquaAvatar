// Retarget limbs in a measured rig; preserve support and actual segment lengths.
import {finite,soften,quatMul,quatEuler,quatAxisAngle,rotateVector,rotationBetween,add,subtract,multiply,positionOf,mix,progress,dot,cross,unit,bindRotation,rejectAlong} from './pose_math.mjs';

export function limbBinding(entries, world, channels) {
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

function solveLimb(binding, start, target, reference, forward, measuredKneePole = false) {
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
  let pole = measuredKneePole ? forwardPole : unit(add(multiply(restPole, 1-bend), multiply(forwardPole, bend)));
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

export function planLegs(bind, pose) {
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
  const gait=pose.groundedGait;
  // Same IK target chart for walking and local protective shifts: move the
  // pelvis across its two planted feet, never slide a shoe to fake withdrawal.
  const lean=finite(pose.tactile?.lateral);
  const rocker=pose.strideProgression;
  const pelvisShift=gait||lean||rocker?multiply(right, Math.max(-legLength*.08, Math.min(legLength*.08, (finite(gait?.lateral)+lean)*scale+finite(rocker?.lateral)))):[0,0,0];
  if(gait)pelvisOffset+=Math.max(-legLength*.036,Math.min(0,finite(gait.compression)*legLength));
  if(rocker)pelvisOffset+=Math.max(-legLength*.05,Math.min(0,finite(rocker.pelvisY)));
  const seated = Math.max(0, Math.min(1, finite(pose.activityPose?.seated)));
  const seatY = (['L', 'R'].reduce((sum, side) => {
    const { positions, lengths } = bind.legs[side];
    return sum + positions[2][1] + lengths[1]*.95 + lengths[0]*.08 + pivot[1]-positions[0][1];
  }, 0) / 2);
  const seatDrop = seatY-pivot[1];
  // Leave just enough extension reserve for an observable forward knee in a quiet stance.
  // The source ankle contacts and each shoe's original sole height stay fixed.
  if (bind.naturalStance) pelvisOffset -= legLength*.0015*(1-progress(seated, .08, .6));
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
    const stanceZ=binding.stance?.neutralZ??ankle[2];
    let target = [ankle[0] + (foot.x-root[0]-restX)*scale, ankle[1]+footHeight, stanceZ+(foot.z-root[2])*scale];
    const roll=rocker?.feet?.[side];
    if(roll){const fw=rotateVector(reference,[roll.dir[0],0,roll.dir[1]]);target=add(target,[fw[0]*roll.ahead,roll.up,fw[2]*roll.ahead]);}
    const hip = add(add(pivot, rotateVector(reference, subtract(binding.positions[0], pivot))),pelvisShift);
    const step = side === 'L' ? progress(seated, .025, .46) : progress(seated, .46, .895);
    // Establish both feet in front of the seat by transferring one support
    // at a time. Reversing the continuous progression also reverses this
    // placement without teleporting a planted foot or replaying a clip.
    const strideToSeat = binding.lengths[0]*.94+binding.lengths[1]*.06;
    const seatSpread = binding.stance ? binding.stance.sign*strideToSeat*Math.tan(binding.stance.seated) : ankle[0]-binding.positions[0][0];
    const seatFoot = add(hip, add(multiply(forward, strideToSeat), multiply(right, seatSpread)));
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
    // Knee flexion and the toe box share the same support plane, including through a turn.
    // With a nearly extended leg the old bind-pose residual was only millimetres long
    // and pointed inward. It cannot reliably tell us which way an actor's knee faces.
    const stance = binding.stance;
    const expected = stance ? stance.stand+(stance.seated-stance.stand)*progress(seated,.10,.85) : 0;
    const flexion = stance ? add(multiply(forward,Math.cos(expected)),multiply(right,stance.sign*Math.sin(expected))) : forward;
    const solved = solveLimb(binding, hip, target, reference, flexion, !!stance);
    for (let i = 0; i < 2; i++) orientations.set(binding.indexes[i], solved.orientations[i]);
    const toeCorrection = stance ? quatAxisAngle([0,1,0],stance.sign*stance.shoe-stance.bindToeYaw) : [0,0,0,1];
    let ankleQ = quatMul(reference, quatMul(toeCorrection,binding.orientations[2]));
    const roll=rocker?.feet?.[side];
    if(roll){const axis=rotateVector(reference,[roll.dir[1],0,-roll.dir[0]]);ankleQ=quatMul(quatAxisAngle(axis,roll.pitch),ankleQ);}
    if (!planted&&!roll) {
      const axis = rotateVector(reference, [1, 0, 0]);
      const swing = soften(pose['legSwing'+side] * .16, .12);
      ankleQ = quatMul(quatAxisAngle(axis, swing), ankleQ);
    }
    orientations.set(binding.indexes[2], ankleQ);
    const thigh = subtract(solved.middle, hip);
    skirtSwing[side] = Math.max(0, Math.atan2(dot(thigh, forward), -thigh[1])
      - Math.atan2(binding.axes[0][2], -binding.axes[0][1]));
  }
  return { pelvisOffset, pelvisShift, orientations, skirtSwing };
}

export function planArm(binding, upper, parentWorld, pose, side, folded, mouth) {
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
  const request=pose.toyReach;
  if(request?.side===side&&request.target?.length===3&&request.target.every(Number.isFinite)&&Number.isFinite(request.weight)&&pose.locomotion==='ground'&&finite(task?.read)<.01&&finite(task?.eat)<.01&&finite(task?.nap)<.01&&Math.hypot(...(pose.rootVelocity??[0,0,0]))<.03){
    const aim=subtract(request.target,shoulder), base=subtract(target,shoulder),d=Math.hypot(...aim);
    if(d>.35*armLength&&d<.98*armLength&&dot(unit(base),unit(aim))>Math.cos(.70)){
      target=mix(target,request.target,Math.max(0,Math.min(1,request.weight)));
    }
  }
  // Host-owned, body-local reach and egress. The independent physical
  // witness determines contact; this only chooses a reachable wrist/pole.
  const support=pose.ownedForearmSupport??pose.ownedForearmEgress;
  const q=support?.arms?.[side];
  const finitePoint=v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite);
  const eligible=pose.locomotion==='ground'&&!pose.toyReach
    &&Math.max(finite(task?.read),finite(task?.eat),finite(task?.nap),finite(task?.seated))<.01
    &&Math.hypot(...(pose.rootVelocity??[0,0,0]))<.03;
  const admitted=pose.ownedForearmSupport===support&&support?.authorized===true
    &&support.stable===true&&!support.interrupted;
  const withdrawing=pose.ownedForearmEgress===support&&support?.egress===true
    &&support.contact===false&&support.authorized===false;
  let explicitPole=null;
  if(eligible&&(admitted||withdrawing)&&['L','R'].every(k=>finitePoint(support.arms?.[k]?.target)&&finitePoint(support.arms?.[k]?.elbow))&&q.active!==false){
    const aim=subtract(q.target,shoulder),distance=Math.hypot(...aim);
    if(distance>Math.abs(binding.lengths[0]-binding.lengths[1])+.005&&distance<armLength*.999){
      const f=Math.max(0,Math.min(1,finite(support.weight)));
      const pole=unit(rejectAlong(subtract(q.elbow,shoulder),unit(aim)));
      if(Math.hypot(...pole)>.5){
        target=mix(target,q.target,f);
        explicitPole=unit(mix(rotateVector(reference,binding.pole),pole,f));
      }
    }
  }
  const elbow = mix(binding.pole, [sign*.52,-.86,.12],finite(task?.seated));
  const solved = solveLimb(binding, shoulder, target, reference, explicitPole??rotateVector(reference, elbow),Boolean(explicitPole));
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
