import {floorSquatChart} from './floor_squat.mjs';
import {matureFloorRestChart,matureFloorCoordinate} from './mature_floor_rest.mjs';
import {sampleRockerProfile} from '../../motion-engine/stride_progression.mjs';
// Retarget limbs in a measured rig; preserve support and actual segment lengths.
import {finite,soften,quatMul,quatInverse,quatEuler,quatAxisAngle,rotateVector,rotationBetween,add,subtract,multiply,positionOf,mix,progress,dot,cross,unit,bindRotation,rejectAlong} from './pose_math.mjs';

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

function planFloorSquat(bind,pose,c){
 const reference=quatEuler(0,finite(pose.rootYaw),0),forward=rotateVector(reference,[0,0,1]),right=rotateVector(reference,[1,0,0]),pivot=bind.legPivot,orientations=new Map(),skirtSwing={},targets=[];
 const normalDrop=bind.naturalStance?-(bind.legs.L.lengths[0]+bind.legs.L.lengths[1])*.0015:0;
 let pelvisOffset=normalDrop+(c.hipY-pivot[1]-normalDrop)*c.lower;
 for(const [i,side]of ['L','R'].entries()){
  const b=bind.legs[side],sign=i===0?-1:1,hip=add(pivot,rotateVector(reference,subtract(b.positions[0],pivot)));
  const rest=add(pivot,rotateVector(reference,subtract(b.positions[2],pivot)));rest[1]=b.positions[2][1];
  const goal=add(pivot,add(multiply(right,sign*.086),multiply(forward,-.012)));goal[1]=rest[1];
  const target=mix(rest,goal,c.extent[i]);target[1]+=c.lift[i];
  const horizontal=Math.hypot(target[0]-hip[0],target[2]-hip[2]),reach=b.lengths[0]+b.lengths[1]-1e-5;
  pelvisOffset=Math.min(pelvisOffset,target[1]+Math.sqrt(Math.max(0,reach*reach-horizontal*horizontal))-hip[1]);
  targets.push({b,sign,hip,target});
 }
 for(const {b,sign,hip,target}of targets){
  hip[1]+=pelvisOffset;
  const angle=(b.stance?b.stance.stand+(b.stance.seated-b.stance.stand)*c.lower:0),front=add(multiply(forward,Math.cos(angle)),multiply(right,sign*Math.sin(angle)));
  const solved=solveLimb(b,hip,target,reference,front,true);if(Math.hypot(...subtract(solved.end,target))>1e-5)throw Error('unreachable natural squat');
  for(let j=0;j<2;j++)orientations.set(b.indexes[j],solved.orientations[j]);
  const toeYaw=b.stance?sign*b.stance.shoe-b.stance.bindToeYaw:0;
  orientations.set(b.indexes[2],quatMul(reference,quatMul(quatAxisAngle([0,1,0],toeYaw),b.orientations[2])));skirtSwing[sign<0?'L':'R']=0;
 }
 return {pelvisOffset,pelvisShift:[0,0,0],orientations,skirtSwing};
}

function planMatureFloorRest(bind,pose,c){
 const route=c.route,p=bind.legPivot,yaw=finite(pose.rootYaw),ref=quatEuler(0,yaw,0),pRef=quatMul(ref,quatEuler(c.pitch,0,c.roll)),oris=new Map(),skirtSwing={};
 const off=c.hipY-p[1],shift=rotateVector(ref,[c.shiftX,0,c.shiftZ]),inv=quatInverse(ref);
 const coord=v=>matureFloorCoordinate(p,yaw,v);
 function nlerp(a,b,t){const sign=dot(a,b)<0?-1:1;return unit(a.map((v,i)=>v+(sign*b[i]-v)*t));}
 function align(axis,dir,N){const oldN=unit(cross(axis,[0,0,-1])),sw=rotationBetween(axis,dir),to=unit(rejectAlong(N,dir)),maps=rotateVector(sw,oldN),ang=Math.atan2(dot(dir,cross(maps,to)),dot(maps,to));return quatMul(quatAxisAngle(dir,ang),sw);}
 for(const [i,side]of ['L','R'].entries()){
  const b=bind.legs[side],sign=i===0?-1:1,h=add(add(p,rotateVector(pRef,subtract(b.positions[0],p))),shift);h[1]+=off;
  const step=c.steps[i];let goal=coord(mix(route.startFeet[i],route.endFeet[i],step)),q=quatMul(ref,nlerp(route.startFootQ[i],route.endFootQ[i],step));
  if(step>1e-8&&step<1-1e-8){let lo=Infinity;for(const v of route.shoeLocal[i])lo=Math.min(lo,rotateVector(q,v)[1]);goal[1]=Math.max(goal[1],.001-lo)+(i===0?.035:.030)*Math.sin(Math.PI*step);}
  const stance=b.stance?.stand??0,initial=rotateVector(ref,[Math.sin(sign*stance),0,Math.cos(sign*stance)]),finalPole=unit(rejectAlong(subtract(coord(route.endKnees[i]),h),unit(subtract(goal,h))));
  let pole=unit(mix(initial,finalPole,step));if(i===0&&c.u>=.60)pole=finalPole;
  const solved=solveLimb(b,h,goal,ref,pole,true);if(Math.hypot(...subtract(solved.end,goal))>2e-4)throw Error('reviewed mature floor target unreachable');
  const U=unit(subtract(solved.middle,h)),V=unit(subtract(solved.end,solved.middle)),N=unit(cross(U,V)),flex=Math.acos(Math.max(-1,Math.min(1,dot(U,V))));
  if(Math.hypot(...N)>.99)for(let j=0;j<2;j++){const desired=quatMul(ref,quatMul(align(b.axes[j],rotateVector(inv,j===0?U:V),rotateVector(inv,N)),b.orientations[j]));oris.set(b.indexes[j],nlerp(solved.orientations[j],desired,progress(flex,.12,.48)));}else for(let j=0;j<2;j++)oris.set(b.indexes[j],solved.orientations[j]);
  oris.set(b.indexes[2],q);const localU=rotateVector(inv,U);skirtSwing[side]=Math.max(0,Math.atan2(localU[2],-localU[1])-Math.atan2(b.axes[0][2],-b.axes[0][1]));
 }
 return{pelvisOffset:off,pelvisShift:shift,orientations:oris,skirtSwing};
}

export function planLegs(bind, pose) {
  const mature=matureFloorRestChart(bind,pose);if(mature)return planMatureFloorRest(bind,pose,mature);
  const squat=floorSquatChart(bind,pose);if(squat)return planFloorSquat(bind,pose,squat);
  if (!bind.legs || pose.rootPosition?.length !== 3 || !pose.rootPosition.every(Number.isFinite)
      || !['L', 'R'].every(side => {
        const foot = pose.footContacts?.[side];
        return foot && [foot.x, foot.y, foot.z].every(Number.isFinite);
      })) return null;
  const referenceWidth = Number.isFinite(pose.footReferenceHalfWidth) && pose.footReferenceHalfWidth > 0
    ? pose.footReferenceHalfWidth : .062;
  const study=pose.phaseMotion,courtesy=bind.pelvisDrape?.size===14?pose.qCourtesy:null;
  const reference = quatEuler(0, finite(pose.rootYaw), 0),courtesyHip=courtesy?quatMul(reference,quatEuler(courtesy.pitch,courtesy.yaw,courtesy.roll)):null;
  const forward = rotateVector(reference, [0, 0, 1]);
  const right = rotateVector(reference, [1, 0, 0]);
  const pivot = bind.legPivot;
  const scale = Math.abs(bind.legs.R.positions[2][0] - bind.legs.L.positions[2][0]) / (2*referenceWidth);
  const legLength = bind.legs.L.lengths[0] + bind.legs.L.lengths[1];
  let pelvisOffset = soften(Math.min(0, pose.rootPosition[1]) * scale * .55, legLength*.10);
  const gait=pose.groundedGait;
  // Same IK target chart for walking and local protective shifts: move the
  // pelvis across its two planted feet, never slide a shoe to fake withdrawal.
  const lean=finite(pose.tactile?.lateral)+finite(pose.cheekPhrase?.lateral)+finite(pose.qAffection?.lateral);
  // Both contact owners stay planted. A local heel-supported rocker, not a
  // new step: shift the pelvis toward the un-touched shoe, then lift the toe.
  // Recheck because props/floor-sit can acquire ownership outside the engine.
  const t=pose.tactile?.foot,a=pose.activityPose,touchSide=bind.touchLegSide?.[t?.side];
  const release=t?.release===true&&pose.routeSupport?.active&&pose.routeSupport.phase==='load';
  const localTouch=t&&['L','R'].includes(touchSide)&&bind.touchRocker?.[touchSide]&&
    bind.naturalStance&&pose.locomotion==='ground'&&(release||!study&&!pose.routeSupport?.active)&&!pose.strideProgression&&!pose.tailSupport&&!pose.floorSquatReview&&!pose.toyReach&&!pose.ownedForearmSupport&&!pose.ownedForearmEgress&&
    Math.abs(pose.rootPosition[1])<.005&&Array.isArray(pose.rootVelocity)&&Math.hypot(...pose.rootVelocity)<.008&&
    ['seated','read','eat','nap'].every(k=>(a?.[k]??0)<.001)&&['L','R'].every(s=>pose.footContacts[s].planted&&Math.abs(pose.footContacts[s].y)<.001);
  const touchAmount=localTouch?Math.max(0,Math.min(1,finite(t.amount))):0;
  const footRocker=localTouch?sampleRockerProfile(bind.touchRocker[touchSide],-(.32+.03*Math.max(0,Math.min(1,finite(t.guard))))*Math.max(0,Math.min(1,finite(t.roll)))):null;
  const rocker=pose.strideProgression;
  const pelvisShift=study?multiply(right,study.lateral):(gait||lean||rocker||pose.stanceTransfer!=null?multiply(right,Math.max(-legLength*(pose.stanceTransfer!=null?.13:.08),Math.min(legLength*(pose.stanceTransfer!=null?.13:.08),(finite(pose.stanceTransfer??gait?.lateral)+lean)*scale+finite(pose.stanceTransfer!=null?0:rocker?.lateral)))):[0,0,0]);
  if(courtesy){const shifted=rotateVector(reference,[courtesy.shiftX,0,courtesy.shiftZ]);for(let k=0;k<3;k++)pelvisShift[k]+=shifted[k];pelvisOffset+=courtesy.drop;}
  if(localTouch){const shift=Math.min(legLength*.075,Math.abs(bind.legs.R.positions[2][0]-bind.legs.L.positions[2][0])*.26)*touchAmount;for(let k=0;k<3;k++)pelvisShift[k]+=right[k]*(touchSide==='L'?shift:-shift);pelvisOffset-=legLength*.014*touchAmount;}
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
  if(study)pelvisOffset=pelvisOffset*(1-study.weight)+((bind.naturalStance?-legLength*.0015:0)+study.pelvisY)*study.weight;
  const targets = {};
  for (const side of ['L', 'R']) {
    const binding = bind.legs[side];
    const ankle = binding.positions[2];
    const foot = pose.footContacts[side];
    const restX = side === 'L' ? -referenceWidth : referenceWidth;
    const root = pose.rootPosition;
    let footHeight = (foot.y - Math.max(0, root[1])) * scale;
    if (!foot.planted && footHeight > 0) footHeight=study?.feet?.[side]?.admitted?Math.max(footHeight,study.feet[side].up):soften(footHeight,legLength*.14);
    const stanceZ=binding.stance?.neutralZ??ankle[2];
    let target = [ankle[0] + (foot.x-root[0]-restX)*scale, ankle[1]+footHeight, stanceZ+(foot.z-root[2])*scale];
    const roll=rocker?.feet?.[side]??(localTouch&&side===touchSide?footRocker:null);
    if(roll){const fw=rotateVector(reference,[roll.dir[0],0,roll.dir[1]]);target=add(target,[fw[0]*roll.ahead,roll.up,fw[2]*roll.ahead]);}
    const hip = add(add(pivot, rotateVector(study?.hipDelta??courtesyHip??reference, subtract(binding.positions[0], pivot))),pelvisShift);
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
    if (planted||study) {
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
    let pole=flexion;
    if(study?.knees?.[side]){const measured=unit(mix(flexion,study.knees[side],study.weight)),c=dot(measured,unit(flexion));
      pole=c>=.65?measured:unit(add(multiply(unit(flexion),.65),multiply(unit(rejectAlong(measured,flexion)),Math.sqrt(1-.65*.65))));}
    if(study?.form==="mature"&&stance){
      const axis=unit(subtract(target,hip)),outside=unit(rejectAlong(multiply(right,stance.sign),axis)),front=unit(rejectAlong(rejectAlong(forward,axis),outside));
      const projected=unit(rejectAlong(pole,axis)),minOut=Math.sin(stance.stand),outward=dot(projected,outside);
      if(outward<minOut||dot(projected,front)<=0){const c=Math.max(minOut,Math.min(1,outward));pole=unit(add(multiply(front,Math.sqrt(Math.max(0,1-c*c))),multiply(outside,c)));}
      else pole=projected;
    }
    const solved = solveLimb(binding, hip, target, reference, pole, !!stance);
    for (let i = 0; i < 2; i++) orientations.set(binding.indexes[i], solved.orientations[i]);
    const toeCorrection = stance ? quatAxisAngle([0,1,0],stance.sign*stance.shoe-stance.bindToeYaw) : [0,0,0,1];
    let ankleQ = quatMul(reference, quatMul(toeCorrection,binding.orientations[2]));
    const roll=rocker?.feet?.[side]??(localTouch&&side===touchSide?footRocker:null);
    if(roll){const axis=rotateVector(reference,[roll.dir[1],0,-roll.dir[0]]);ankleQ=quatMul(quatAxisAngle(axis,roll.pitch),ankleQ);}
    if(study?.feet?.[side]?.admitted&&!planted)ankleQ=quatMul(quatAxisAngle(rotateVector(reference,[1,0,0]),study.feet[side].pitch),ankleQ);
    if (!planted&&!roll&&!study?.feet?.[side]?.admitted) {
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

export function planArm(binding, upper, parentWorld, pose, side, folded, mouth, readingAnchor, hipForRail,cheek) {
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
  const readWeight=readingAnchor ? progress(finite(task?.read),.15,.95) : 0;
  let palmDirection;
  // Exact ordinary Q host provides the empty-hand rest-layout weight. Persist through a real stop.
  // Owner paths start at the visible free wrist. A toy or table targets the
  // participating arm; the waiting arm does not jump to a different rest pose.
  const activityTakeover=progress(Math.max(finite(task?.read),finite(task?.eat),finite(task?.nap),finite(task?.seated),finite(task?.bite)),0,.60);
  // Existing torso reflex is a displacement from the current free wrist. Do not change the rest layout merely because a touch starts.
  const freeArm=!folded&&pose.locomotion==='ground'
    ?Math.max(0,Math.min(1,finite(pose.emptyHandLayout)))*(1-activityTakeover):0;
  // The mature neutral clasp stays its ordinary rest. While the actual
  // contact-phase owner is live, express the captured upper/forearm
  // directions as a reachable hanging wrist, then return on its release.
  // No new phase, clock, root writer, or prop owner.
  const armSource=pose.phaseMotion?.form==='mature'?pose.phaseMotion.armReach?.[side]:null;
  const walkArm=folded&&armSource&&pose.locomotion==='ground'&&!pose.toyReach&&!pose.ownedForearmSupport&&!pose.ownedForearmEgress
    ?progress(pose.phaseMotion.armLayout,0,1)*(1-activityTakeover):0;
  if(walkArm>0){
    const source=add(multiply(armSource.upper,binding.lengths[0]),multiply(armSource.lower,binding.lengths[1]));
    const width=sign*armLength*.48;
    const forward=Math.max(-armLength*.14,Math.min(armLength*.31,.52*source[2]-armLength*.065));
    // Match the measured arm length and leave elbow bend reserve.
    const down=-Math.sqrt(Math.max(armLength*.44*armLength*.44,(armLength*.94)**2-width**2-forward**2));
    const walkReference=quatEuler(0,finite(pose.rootYaw),0);
    const hanging=add(shoulder,rotateVector(walkReference,[width,down,forward]));
    target=add(mix(target,hanging,walkArm),rotateVector(walkReference,[sign*armLength*.08,0,armLength*.26].map(v=>v*4*walkArm*(1-walkArm))));
  }
  if(freeArm>0){
    const clear=rotateVector(reference,[sign*armLength*.020,armLength*.25,armLength*.29]);
    target=add(target,multiply(clear,freeArm));
  }
  if(!folded&&pose.qCourtesy&&!pose.toyReach&&!pose.ownedForearmSupport&&!pose.ownedForearmEgress){const w=pose.qCourtesy.arm*(1-activityTakeover);target=add(target,rotateVector(reference,[sign*w,.18*w,-.32*w]));}
  if (task) {
    const centerX = -binding.positions[0][0];
    const lap = [centerX+sign*armLength*.22, -armLength*.58, armLength*.66];
    const reading = [centerX+sign*armLength*.28, -armLength*.135, armLength*.77];
    target = mix(target, add(shoulder, rotateVector(reference,lap)), finite(task.seated));
    const readingTarget=add(shoulder,rotateVector(reference,reading));
    target=mix(target,readWeight?mix(readingTarget,readingAnchor.target,readWeight):readingTarget,finite(task.read));
    if (mouth && side === 'R') {
      const offered = add(mouth, rotateVector(reference, [armLength*.085, -armLength*.042, armLength*.10]));
      target = mix(target, offered, finite(task.bite));
      palmDirection = unit(subtract(mouth,target));
    }
  }
  // A touched free torso contracts toward its own arms. This is a displacement
  // from the current wrist (works with a folded or hanging resting pose), not a
  // canned grasp target. Both wrists stay on their own side. Existing activity,
  // support and toy owners never lend a hand for this reflex.
  const touch=pose.tactile,guard=finite(touch?.shelter);
  if(guard>0&&touch.region==='torso'&&!pose.toyReach&&!pose.ownedForearmSupport&&!pose.ownedForearmEgress&&
     Math.max(finite(task?.read),finite(task?.eat),finite(task?.nap))<.01){
    const weight=Math.min(.94,guard)*(touch.side&&touch.side!==side ? .30 : 1);
    const offset=rotateVector(reference,[-sign*armLength*(folded?.055:.13),armLength*(folded?.29:.27),armLength*(folded?.12:.18)]);
    target=add(target,multiply(offset,weight));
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
  // Free wrists use the same measured bend interpolation as the source arm. At low weight the
  // pole continuously becomes the ORIGINAL activity elbow, not an abrupt forced branch.
  const freeElbow=walkArm>0?mix(elbow,[sign*.82,-.55,.15],walkArm):freeArm>0?mix(elbow,[sign*.62,-.77,-.13],freeArm):elbow;
  let cheekWeight=0;
  if(cheek&&!explicitPole&&!readingAnchor&&!pose.toyReach&&!support){
    cheekWeight=cheek.weight;
    // Extra outward space at mid-reach, while the endpoint stays calibrated.
    const arc=multiply(cheek.direction,armLength*.27*4*cheekWeight*(1-cheekWeight));
    target=add(mix(target,cheek.target,cheekWeight),arc);
    const restPole=rotateVector(reference,freeElbow);
    explicitPole=unit(mix(restPole,cheek.pole,cheekWeight));
  }
  const poleWorld=explicitPole??rotateVector(reference,freeElbow);
  let solved=solveLimb(binding,shoulder,target,reference,poleWorld,Boolean(explicitPole));
  // Q free-arm clearance against the measured skirt/cuff envelope in the
  // pelvis yaw frame. The shoulder and its source counterrotation stay owned
  // by the body. Move the wrist goal only on violation of either material
  // support plane, with the existing arm lengths and elbow flexion.
  if(hipForRail&&pose.phaseMotion?.weight>0&&freeArm>.001&&!explicitPole&&!readingAnchor&&!pose.toyReach&&!pose.ownedForearmSupport&&!pose.ownedForearmEgress){
    const yawFrame=quatEuler(0,finite(pose.rootYaw),0);
    const normal=rotateVector(yawFrame,[sign*.59301873,.77548604,.21667992]);
    const project=v=>dot(subtract(v,hipForRail),normal);
    const deficit=s=>Math.max(0,.157-project(mix(s.middle,s.end,.4)),.153-project(s.end));
    const need=deficit(solved);
    if(need>0){
      // A forward-biased material separation leaves the arm near its own
      // side, avoiding driving the cuff outward/up toward the ear.
      const correction=rotateVector(yawFrame,unit([sign*.48,.69,.54]));
      const at=d=>solveLimb(binding,shoulder,add(target,multiply(correction,d)),reference,poleWorld,false);
      let lo=0,hi=armLength*.43;
      if(deficit(at(hi))<need){
        for(let i=0;i<10;i++){
          const mid=(lo+hi)/2;
          if(deficit(at(mid))>1e-5)lo=mid;else hi=mid;
        }
        solved=at(hi*freeArm*progress(pose.phaseMotion.weight,.12,.55));
      }
    }
  }
  const handDirection = unit(subtract(solved.end, solved.middle));
  let handQ = quatMul(rotationBetween(rotateVector(reference, binding.axes[1]), handDirection),
    quatMul(reference, binding.orientations[2]));
  if(walkArm>0){const hangingHand=quatMul(rotationBetween(rotateVector(handQ,[0,1,0]),handDirection),handQ);handQ=unit(mix(handQ,dot(handQ,hangingHand)<0?multiply(hangingHand,-1):hangingHand,walkArm));}
  if (task && Math.max(finite(task.seated),finite(task.read),finite(task.bite)) > 0) {
    const direction = palmDirection && finite(task.bite) > .12 ? palmDirection
      : rotateVector(reference, unit([-sign*.55*finite(task.read), -.15, 1]));
    const hold = quatMul(rotationBetween(rotateVector(handQ,[0,1,0]), direction), handQ);
    const blend = Math.max(finite(task.read), finite(task.bite), finite(task.seated)*.45);
    handQ = unit(mix(handQ, dot(handQ,hold)<0?multiply(hold,-1):hold, blend));
  }
  if(cheekWeight>0)handQ=unit(mix(handQ,dot(handQ,cheek.handQ)<0?multiply(cheek.handQ,-1):cheek.handQ,cheekWeight));
  if(readWeight) handQ=unit(mix(handQ,dot(handQ,readingAnchor.q)<0?multiply(readingAnchor.q,-1):readingAnchor.q,readWeight));
  return new Map([
    [binding.indexes[0], solved.orientations[0]], [binding.indexes[1], solved.orientations[1]],
    [binding.indexes[2], handQ],
  ]);
}
