// Caudal rest geometry, physical profile and packed skin support witnesses.
// All computations consume the existing rig binding/state; this module owns
// no frame clock, cache epoch, pose traversal, or renderer initialization.
import {finite,cross,unit,bindRotation,rotateVector,quatInverse,quatMul,quatAxisAngle,rejectAlong} from './pose_math.mjs';
import {caudalEnvelope,compressAngle} from './caudal_kinematics.mjs';
import {groundedSkinLowerBound} from './caudal_elastic.mjs';

const limit = (value, max) => Math.max(-max, Math.min(max, finite(value)));
const FLUKE_CHANNEL = /^Tail_Fluke_[LR]$/;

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

export function tailBindAxes(world, entries, nodes, indexes) {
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

export function tailPoseProfiles(pose) {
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

export function caudalDesired(bind,pose,legPlan,profiles,seated,authorizedRest=false){
  const limits=caudalEnvelope(bind,pose,legPlan);
  if(!limits)return null;
  // The measured long Mature rest has a forward return below the pelvis.
  // Its neutral J curve may only be selected by the exact loaded rig's
  // standing/reading owner; all motion and tail controls use the same clock.
  const authored=authorizedRest===true&&bind.shaft.length===7&&bind.tailLength>.75&&bind.tailLength<1.05&&
    pose.locomotion==='ground'&&Math.hypot(...(pose.rootVelocity??[Infinity]))<.015&&
    ['L','R'].every(k=>pose.footContacts?.[k]?.planted===true&&Math.abs(pose.footContacts[k].y)<.001)&&
    !pose.tailMotionOwned&&!pose.tailSupport&&!pose.caudalElastic&&!pose.phaseMotion?.weight&&
    !(pose.tailShapeBlend>.001)&&!['shaft','leaf','tail'].includes(pose.tactile?.region)&&
    Math.max(seated,finite(pose.activityPose?.nap),finite(pose.activityPose?.eat),finite(pose.activityPose?.bite))<.001;
  const segments=bind.shaft.map(i=>{
    const arc=bind.entries[i].tail.arc,p=sampleCurve(profiles.pitch,arc);
    const drive=p*(1-seated)+limit(p,.12)*seated;
    const chart=bind.entries[i].tail;
    const neutralRest=authored?chart.restPitch-chart.smoothPitch:0;
    return [neutralRest+compressAngle(drive,limits.pitch),compressAngle(sampleCurve(profiles.yaw,arc),limits.yaw),compressAngle(sampleCurve(profiles.roll,arc),limits.roll)];
  });
  const inherited=segments.at(-1)[2],leaf=['L','R'].map(side=>compressAngle(finite(pose['flukeRoll'+side])-inherited,limits.roll*.65));
  return {owner:bind,rate:limits.rate,segments,leaf,...(authored?{authoredRest:true}:{})};
}

// Single-skin fixtures only: the current parser/renderer maps all skinned
// meshes to skins[0]. Compile one shared packed set, incrementally, only for
// an explicit support request. Mesh vertices are never expanded into JS objects.
export function supportWitnesses(asset,bind,geometry){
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
    point(witness,world,profile){
      const {block,i}=witness,b=blocks[block],{data,weights,axis,arc,press}=b,base=i*stride,p=[0,0,0];
      for(let k=0;k<4;k++){
        const w=weights[i*4+k];if(!w)continue;
        const o=base+1+4*k,m=world[skin.joints[data[o]]];
        for(let j=0;j<3;j++)p[j]+=m[j]*data[o+1]+m[j+4]*data[o+2]+m[j+8]*data[o+3]+m[j+12]*w;
      }
      return profile&&axis?.[i]>=0?profile.warp(p,axis[i],arc?.[i],press?.subarray(4*i,4*i+4)):p;
    },
    scan(world,profile){
      const minima=[Infinity,Infinity,Infinity,Infinity,Infinity],witnesses=new Array(5);
      let rawMin=Infinity,maxY=0,maxRadius=0;
      const floorLower=groundedSkinLowerBound(profile),pressActive=profile?.state?.presses?.length;
      function* sweep(){
        for(let block=0;block<blocks.length;block++){
          const {data,count,weights,axis,arc,press}=blocks[block];
          for(let i=0;i<count;i++){
            if(i%256===0)yield;
            const base=i*stride,group=data[base];let x=0,y=0,z=0;const warp=profile&&axis?.[i]>=0;
            for(let k=0;k<4;k++){
              const w=weights[i*4+k];if(!w)continue;
              const o=base+1+4*k,m=world[skin.joints[data[o]]];
              y+=m[1]*data[o+1]+m[5]*data[o+2]+m[9]*data[o+3]+m[13]*w;
              if(warp){x+=m[0]*data[o+1]+m[4]*data[o+2]+m[8]*data[o+3]+m[12]*w;z+=m[2]*data[o+1]+m[6]*data[o+2]+m[10]*data[o+3]+m[14]*w;}
            }
            if(warp){
              rawMin=Math.min(rawMin,y);maxY=Math.max(maxY,Math.abs(y));
              maxRadius=Math.max(maxRadius,Math.hypot(x-profile.params.center[0],z-profile.params.center[2]));
              if(floorLower&&minima.every((v,g)=>!(group&(1<<g))||floorLower(y)>v+1e-7))continue;
              y=profile.warp.warpY(x,y,z,axis[i],arc?.[i],pressActive?press?.subarray(4*i,4*i+4):undefined);
            }
            for(let g=0;g<5;g++)if((group&(1<<g))&&y<minima[g]){minima[g]=y;witnesses[g]={block,i};}
          }
        }
        return {minima,witnesses,rawMin,maxY,maxRadius};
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

export function tailLocalOrientation(entry, parentWorld, profiles, rootYaw, groundLift = 0) {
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

export function skinnedPoint(influences, world) {
  const point = [0, 0, 0];
  for (const [index, x, y, z, weight] of influences) {
    const m = world[index];
    for (let axis = 0; axis < 3; axis++) {
      point[axis] += m[axis]*x + m[4+axis]*y + m[8+axis]*z + m[12+axis]*weight;
    }
  }
  return point;
}

export function minimumSkinY(samples, world) {
  let minimum = Infinity;
  const {length, offsets, indices, values} = samples;
  for (let s = 0; s < length; s++) {
    let y = 0;
    for (let k = offsets[s], end = offsets[s+1]; k < end; k++) {
      const m = world[indices[k]], j = k*4;
      y += m[1]*values[j] + m[5]*values[j+1] + m[9]*values[j+2] + m[13]*values[j+3];
    }
    minimum = Math.min(minimum, y);
  }
  return minimum;
}
