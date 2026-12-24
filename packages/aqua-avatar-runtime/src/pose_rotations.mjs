import {floorSquatChart,floorSquatRigReady} from './floor_squat.mjs';
import {matureFloorRestChart,matureFloorRestRigReady,validateMatureFloorRoute,MATURE_FLOOR_MODEL_SHA} from './mature_floor_rest.mjs';
import {createCranialDynamics,ownedCranialProfile,cranialColliders,limitCranialDelta,cranialContactAmount} from './cranial_dynamics.mjs';
import {finite,soften,quatMul,quatEuler,quatInverse,quatAxisAngle,rotateVector,add,subtract,multiply,positionOf,mix,progress,transformPoint,matrixMultiply,matrixTRS,cross,unit,bindRotation,rejectAlong} from './pose_math.mjs';
import {bindPelvisDrape,restorePelvisDrape,measurePelvisDrape} from "./pelvis_drape.mjs";
import {limbBinding,planLegs,planArm} from './limb_ik.mjs';
import {calibrateSwingSoles,limitSwingSolePitch} from './sole_clearance.mjs';
import {measureQFloorChord} from './sole_probe.mjs';
import {bindSoleRocker} from './sole_rocker_binding.mjs';
import {makeRockerProfile} from '../../motion-engine/stride_progression.mjs';
import {createClothDynamics,ownedClothProfile} from './cloth_dynamics.mjs';
import {bindLeafContact,prepareElasticGeometry,createElasticProfileController,elasticProfile,cacheElasticWorld,readElasticWorld,groundedVerticalBound,groundedSkinLowerBound} from './caudal_elastic.mjs';
import {caudalEnvelope,packFloorSamples,compressAngle,createCaudalRateLimiter,ownedCaudalProfile} from './caudal_kinematics.mjs';
// Humanoid deltas in model axes, followed by logical tail motion channels.
// The controller's world tail pitch includes the sculpted rest bend; never
// apply it twice.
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

export function createCaudalFrameLimiter(asset,{elastic=false,cloth=false,shaftTissue=false,swingSoleClearance=true,cranial=false}={}){
  prepareTailFloorSamples(asset);
  if(swingSoleClearance)prepareSwingSoleClearance(asset);
  const bind=bindCache.get(asset.nodes);
  const rest=elastic||cloth||cranial?evaluatePoseWorldMatrices(asset.nodes,{}):null;
  const cranialMotion=cranial?createCranialDynamics(asset,rest):null;
  const geometry=elastic?prepareElasticGeometry(asset,rest):null;
  const skirts=cloth?createClothDynamics(asset.nodes,rest,bind.hips,rest.map(m=>bindRotation(m).q),pose=>{
    const root=pose.rootPosition,leg=planLegs(bind,pose);
    if(!root?.every(Number.isFinite)||!leg)return null;
    return [root[0]+(leg.pelvisShift?.[0]??0),Math.max(0,root[1])+leg.pelvisOffset,root[2]+(leg.pelvisShift?.[2]??0)];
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
      const baseFrame=limiter.apply(skirts?skirts.apply(input,dt):input,dt);
      const frame=cranialMotion?cranialMotion.apply(baseFrame,tick):baseFrame;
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
    ...bindLeafContact(soft,geometry,()=>latest?.frame),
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
            if(!pendingScan&&(!measurement||clock-measurement.at>=.07))pendingScan={scan:samples.scan(world,profile),at:clock,world,hash,profile};
            if(pendingScan){
              const snapshot=pendingScan.scan.advance(2.2);
              if(snapshot){measurement=snapshot.minima.every(Number.isFinite)?{...snapshot,at:pendingScan.at,world:pendingScan.world,hash:pendingScan.hash,profile:pendingScan.profile}:null;pendingScan=null;}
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
            if(profile&&measurement.profile){
              // The certified interval is deliberately narrow: a fully grounded,
              // unpressed, measured-chord field and a positive raw skin clearance.
              const drift=groundedVerticalBound(profile,measurement.profile,baseDrift,measurement);
              const points=measurement.witnesses?.map(w=>samples.point(w,world,profile));
              const before=consecutive&&previous.profile&&measurement.witnesses?.map(w=>samples.point(w,previous.world,previous.profile));
              const speed=points&&before&&tick>0?Math.max(...points.map((p,i)=>Math.hypot(...p.map((v,k)=>v-before[i][k]))/tick)):Infinity;
              const upper=points?.map(p=>p[1]),lower=measurement.minima.map(y=>y-drift);
              const verified=age<=.20&&Number.isFinite(drift)&&upper?.every(Number.isFinite)&&lower.every(Number.isFinite);
              // Global nonpenetration has a certified lower bound across the
              // entire visible skin; actual current witness points supply the
              // upper contact height and their actual material-point velocity.
              result={established:Boolean(verified&&speed<=.015&&lower.every(y=>y>=0)&&upper.every(y=>y<=.003)),verified:Boolean(verified),measuredAt:measurement.at,age,minima:upper??measurement.minima,lowerMinima:lower,drift,speed};
            }else{
              const exactProfile=!profile&&(measurement.hash===null);
              const drift=exactProfile?baseDrift:Infinity;
              const speed=consecutive&&tick>0&&previous.hash===hash&&exactProfile?baseSpeed/tick:Infinity;
              const verified=age<=.20&&same&&exactProfile&&Number.isFinite(drift);
              result={established:verified&&speed<=.015&&measurement.minima.every(y=>y-drift>=0&&y+drift<=.003),verified,measuredAt:measurement.at,age,minima:measurement.minima,drift,speed};
            }

          }
        }
        previous={world,sequence,hash,profile};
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
  const naturalStance=(layered||short)&&legs.L&&legs.R;
  if(naturalStance){
    for(const side of ['L','R']){
      const leg=legs[side], ankle=leg.indexes[2];
      const toe=nodes.findIndex(n=>n.parent===ankle && /toe/i.test(n.name));
      if(toe<0) continue;
      const ray=subtract(positionOf(world[toe]),leg.positions[2]);
      if(Math.hypot(ray[0],ray[2])<.01) continue;
      const sign=side==='L'?-1:1,rad=Math.PI/180;
      // Controller L/R is the sign of the measured model X, not the bone's printed side.
      leg.stance={sign,stand:(short?7:6)*rad,seated:(short?8:7)*rad,shoe:(short?4.5:6.5)*rad,bindToeYaw:Math.atan2(ray[0],ray[2])};
    }
  }
  // The layered Mature source has an authored fore/aft display stance.
  // Ordinary support uses a single level fore/aft neutral chart; both source
  // shoe orientations, segment lengths and each sole height are retained.
  if(layered&&naturalStance&&['L','R'].every(side=>legs[side].stance&&/^foot\.[LR]$/.test(nodes[legs[side].indexes[2]].name))){
    const z=(legs.L.positions[2][2]+legs.R.positions[2][2])*.5;
    for(const side of ['L','R'])legs[side].stance.neutralZ=z;
  }
  const arms = Object.fromEntries(['L', 'R'].map(side => {
    const arm = limbBinding(entries, world, ['UpperArm_', 'LowerArm_', 'Hand_'].map(name => name+side));
    if (arm && nodes[arm.indexes[0]].parent >= 0) {
      arm.inverseParentBind = quatInverse(bindRotation(world[nodes[arm.indexes[0]].parent]).q);
      if(hips>=0){
        const parent=nodes[arm.indexes[0]].parent;
        const upper=entries[arm.indexes[0]],parentWorld=world[parent];
        const q=planArm(arm,upper,parentWorld,{activityPose:{seated:1,read:1}},side,layered).get(arm.indexes[2]);
        const length=arm.lengths[0]+arm.lengths[1], sign=side==='L'?-1:1;
        const target=[sign*length*.28,arm.positions[0][1]-length*.135,arm.positions[0][2]+length*.77];
        const inv=quatInverse(bindRotation(world[hips]).q);
        arm.readingAnchor={offset:rotateVector(inv,subtract(target,positionOf(world[hips]))),q:quatMul(inv,q)};
      }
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
  const binding={
    entries, shaft, affected,
    pelvisDrape:null,
    tailRootY: shaft.length ? world[shaft[0]][13] : 0,
    tailLength: shaft.reduce((sum,index) => sum + entries[index].tail.length, 0),
    legs: hips >= 0 && legs.L && legs.R ? legs : null, arms, head, mouthLocal,
    // Surface labels retain the original anatomical bone side; IK uses actual model X.
    touchLegSide:swap?{L:'R',R:'L'}:{L:'L',R:'R'},
    legPivot: hips >= 0 ? positionOf(world[hips]) : null,
    hips,
    envelope: layered ? GARMENT_ENVELOPES.layered : short ? GARMENT_ENVELOPES.short : undefined,
    layered, naturalStance,
  };
  if(short&&binding.legs){
    const neutral=planLegs(binding,{rootPosition:[0,0,0],rootYaw:0,footContacts:{L:{x:-.062,y:0,z:0,planted:true},R:{x:.062,y:0,z:0,planted:true}},activityPose:{seated:0}});
    binding.pelvisDrape=bindPelvisDrape(nodes,world,hips,neutral,entries);
  }
  return binding;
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

// Same measured ankle span as planLegs. The View projects it at sole height;
// using a character name, the image width or a screen resolution would couple
// the gait to one size, rig or monitor.
export function getGroundStepReference(nodes){
  let bind=bindCache.get(nodes);if(!bind){bind=prepareBind(nodes);bindCache.set(nodes,bind);}
  if(!bind.legs)return null;
  const l=bind.legs.L.positions[2],r=bind.legs.R.positions[2];
  return {ankleWidth:Math.abs(r[0]-l[0]),floorZ:(r[2]+l[2])*.5};
}

/** Actual left/right upper arm, forearm and wrist nodes used by the skin probe. */
export function getAirBallArmBindings(nodes){
  let bind=bindCache.get(nodes);if(!bind){bind=prepareBind(nodes);bindCache.set(nodes,bind);}
  return bind.arms.L&&bind.arms.R?{L:bind.arms.L.indexes,R:bind.arms.R.indexes}:null;
}

export function bindMatureFloorRest(nodes,route){
 let bind=bindCache.get(nodes);if(!bind){bind=prepareBind(nodes);bindCache.set(nodes,bind);}
 if(route?.deckDigest!==MATURE_FLOOR_MODEL_SHA||!validateMatureFloorRoute(bind,route)||bind.matureFloorRest&&bind.matureFloorRest!==route)return false;
 const used=new Set();for(const root of route.skirtRoots){if(nodes[root.node]?.name!==root.name||!root.desc?.length)return false;for(const i of root.desc){if(used.has(i)||!nodes[i])return false;used.add(i);}}
 bind.matureFloorRest=route;return true;
}
export function getMatureFloorRestReadiness(nodes,pose){
 const bind=bindCache.get(nodes);return !!bind&&matureFloorRestRigReady(bind,pose);
}
export function getMatureFloorRestChart(nodes,pose){
 const bind=bindCache.get(nodes);return bind?matureFloorRestChart(bind,pose):null;
}

export function getFloorSquatReadiness(nodes,pose){
  let bind=bindCache.get(nodes);if(!bind){bind=prepareBind(nodes);bindCache.set(nodes,bind);}
  return floorSquatRigReady(bind,pose);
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
  return { seat, seatRadius:[Math.max(width*.85,thigh*(calibrated?fit.radiusPerThigh:.62)),thigh*.52], hands, mouth, forward, scale:thigh+shin, ...(floorSquatChart(bind,pose)?{floorSquat:true}:matureFloorRestChart(bind,pose)?{floorSquat:true,matureFloorRest:true}:{}) };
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
/** Register the actual shoes once. Separate node graphs can run baseline/candidate in parallel. */
export function prepareSwingSoleClearance(asset) {
  let bind=bindCache.get(asset.nodes);
  if(!bind){ bind=prepareBind(asset.nodes);bindCache.set(asset.nodes,bind); }
  if(bind.swingSoles===undefined)bind.swingSoles=calibrateSwingSoles(asset,bind.legs);
}

export function prepareTailFloorSamples(asset) {
  const { nodes, skins, meshes } = asset;
  let bind = bindCache.get(nodes);
  if (!bind) {
    bind = prepareBind(nodes);
    bindCache.set(nodes, bind);
  }
  if (bind.floorSamples) return;
  // Use the same measured neutral shoe surface as the ordinary stride rocker.
  if(bind.naturalStance&&asset.skins?.[0]&&Array.isArray(asset.meshes))bind.touchRocker=bindSoleRocker(asset,makeRockerProfile)?.profiles??null;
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
  bind.floorSamples = packFloorSamples([...cells.values()].map(sample => sample.influences));
  if(leafRadius>0)bind.tailEnvelope={radius:leafRadius,thickness:Math.max(.01,leafMax[1]-leafMin[1]),width:Math.max(.01,leafMax[0]-leafMin[0])};
  bind.skinFloor = Math.min(0, minimum) + Math.min(.008, cell * .12);
}

function minimumSkinY(samples, world) {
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

/** Immutable form-specific data; calculate once when the actual asset loads. */
export function getGroundNeutralFootCalibration(nodes,half=.062,qAsset){
  let bind=bindCache.get(nodes);if(!bind){bind=prepareBind(nodes);bindCache.set(nodes,bind);}
  if(!bind.legs||!bind.legPivot||!Number.isFinite(half)||half<=0)return null;
  const scale=Math.abs(bind.legs.R.positions[2][0]-bind.legs.L.positions[2][0])/(2*half);
  if(!(scale>1e-6))return null;
  const xz=v=>[v[0],v[2]];
  const legs=Object.fromEntries(['L','R'].map(side=>{
    const [hip,knee,ankle]=bind.legs[side].positions;
    const length=Math.hypot(...subtract(knee,hip))+Math.hypot(...subtract(ankle,knee));
    const anchor=[ankle[0],ankle[1],bind.legs[side].stance?.neutralZ??ankle[2]];
    return [side,{hip:[...hip],ankle:anchor,length,neutralVertical:hip[1]-ankle[1]}];
  }));
  const cal={scale,half,drapeRoots:bind.pelvisDrape?.size??0,pivot:xz(bind.legPivot),ankleL:xz(legs.L.ankle),ankleR:xz(legs.R.ankle),legs};
  if(qAsset!==undefined){
    if(qAsset?.nodes!==nodes||!cal.drapeRoots)return null;
    const feet=Object.fromEntries(['L','R'].map(s=>[s,bind.legs[s].indexes[2]]));
    const chord=measureQFloorChord(qAsset,feet,evaluatePoseWorldMatrices(nodes,{}));if(chord===null)return null;
    cal.qSoleChordM=chord;
  }
  return cal;
}

/** World controller targets whose actual rendered ankle geometry equals
 * the original accepted standing pose at the current body heading. Moving
 * to these contacts is the locomotion owner's job, never a renderer reset. */
export function getWalkingDrapeNeutralFeet(nodes,pose){
  let bind=bindCache.get(nodes);if(!bind){bind=prepareBind(nodes);bindCache.set(nodes,bind);}
  if(!bind.pelvisDrape?.size||!bind.legs||!pose?.rootPosition?.every(Number.isFinite)||!Number.isFinite(pose.rootYaw))return null;
  const half=Number.isFinite(pose.footReferenceHalfWidth)&&pose.footReferenceHalfWidth>0?pose.footReferenceHalfWidth:.062;
  const scale=Math.abs(bind.legs.R.positions[2][0]-bind.legs.L.positions[2][0])/(2*half);
  if(!(scale>1e-6))return null;
  const root=pose.rootPosition,yaw=quatEuler(0,pose.rootYaw,0),hip=bind.legPivot;
  return Object.fromEntries(['L','R'].map(side=>{
    const ankle=bind.legs[side].positions[2],wanted=add(hip,rotateVector(yaw,subtract(ankle,hip)));
    return [side,{x:root[0]+(side==='L'?-half:half)+(wanted[0]-ankle[0])/scale,y:0,z:root[2]+(wanted[2]-ankle[2])/scale}];
  }));
}

/** Only the owner may retire a walking drape after a common actual rest witness. */
export function getWalkingDrapeReadiness(nodes,pose){
  if(pose?.locomotion!=='ground'||Math.max(finite(pose.activityPose?.seated),finite(pose.activityPose?.read),finite(pose.activityPose?.nap),finite(pose.activityPose?.eat))>.001)return {ready:false,rootCount:0,maxTranslationM:null,maxRotationRad:null};
  const raw={...pose};delete raw.walkPelvisDrape;
  const world=evaluatePoseWorldMatrices(nodes,raw),bind=bindCache.get(nodes);
  return measurePelvisDrape(bind.pelvisDrape,world,bind.hips);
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
  const floorSquat=floorSquatChart(bind,pose),matureFloor=matureFloorRestChart(bind,pose);
  const rotations = poseRotations(display);if(matureFloor)rotations.Hips=[matureFloor.pitch,finite(pose.rootYaw),matureFloor.roll];
  const cloth=ownedClothProfile(pose.clothKinematic,nodes);
  const cranial=ownedCranialProfile(pose.cranialKinematic,nodes);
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
    rotations.Apron = [.67*(floorSquat?0:seated),0,0];
  }
  if (layered) {
    const secondary = Math.max(0, finite(pose.secondary?.skirtF));
    const lift = side => Math.min(.13, .32 * (legPlan?.skirtSwing[side] ?? Math.max(0, finite(display['legSwing' + side]))) + .10 * secondary);
    const left = lift('L'), right = lift('R');
    rotations.SkirtFront_L = [-left-.88*(matureFloor?0:seated), 0, 0];
    rotations.SkirtFront_R = [-right-.88*(matureFloor?0:seated), 0, 0];
    rotations.SkirtFront_C = [-.8*Math.max(left, right)-.88*(matureFloor?0:seated), 0, 0];
    for (const side of ['L','R','C']) rotations['SkirtFrontLower_'+side] = [.52*(matureFloor?0:seated),0,0];
  }
  const tail = tailPoseProfiles(pose);
  const tailSeat=matureFloor?matureFloor.compression:seated;tail.seatWeight = tailSeat;
  tail.seatPitch = -Math.asin(Math.max(0, Math.min(.97, (bind.tailRootY+(legPlan?.pelvisOffset??0)-.04)*1.65 / Math.max(.01,bind.tailLength))));
  tail.kinematic=matureFloor?caudalDesired(bind,pose,legPlan,tail,tailSeat):(ownedCaudalProfile(pose.caudalKinematic,bind)??caudalDesired(bind,pose,legPlan,tail,tailSeat));
  const inheritedRoll = tail.kinematic?.segments.at(-1)[2]??tail.roll.at(-1)??0;
  const evaluate = (groundLift, baseline) => {
    const world = baseline ? baseline.slice() : new Array(nodes.length);
    if (baseline) for (const index of bind.affected) world[index] = undefined;
    const local = new Float32Array(16);
    const armOrientations = new Map();
    let cranialClearance=null;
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
          let readingAnchor;
          if(pose.readingAnchor===true&&pose.activityPose?.read>0&&arm.readingAnchor&&bind.hips>=0&&
             !(pose.activityPose?.eat>0||pose.activityPose?.nap>0)){
            evalNode(bind.hips);
            const pelvis=world[bind.hips],q=bindRotation(pelvis).q;
            readingAnchor={target:add(positionOf(pelvis),rotateVector(q,arm.readingAnchor.offset)),q:quatMul(q,arm.readingAnchor.q)};
          }
          for (const [index, orientation] of planArm(arm, entry, world[parent], pose, side, layered, mouth,readingAnchor,pose.phaseMotion?.form==='chibi'&&pose.phaseMotion.weight>0&&bind.hips>=0?positionOf(world[bind.hips]):null)) {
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
      } else if (angles?.some(value => Math.abs(value) > 1e-6)||
          (/^FinEar_[LR]$/.test(nodes[i].name)&&pose.tactile)) {
        let [x, y, z] = angles;
        // Only the explicit two-segment in-memory Mature derivative has
        // these direct canonical bones. Keep the known positive envelope;
        // its original fused head has no such joint and is unaffected.
        if(/^FinEar_[LR]$/.test(nodes[i].name)&&nodes[i].children.some(j=>/^FinEar_[LR]_Distal$/.test(nodes[j].name))){
          const isL=nodes[i].name.endsWith('L'),t=pose.tactile??{},s=String(t.side??'').toLowerCase(),side=isL?['l','left']:['r','right'];
          const touched=side.includes(s)?cranialContactAmount(t):0;
          const a=Math.max(0,Math.min(.12,(isL?z:-z)*.25+.12*touched));
          x=0;y=a*.45;z=(isL?1:-1)*a;
        }
        delta = matureFloor&&entry.channel==='Hips'?quatMul(quatEuler(0,finite(pose.rootYaw),0),quatEuler(x,0,z)):quatEuler(x, y, entry.channel?.startsWith('FinEar_') ? -z : z);
        // Express the model-space motion in the actual bone's bind basis.
        if (entry.bind) delta = quatMul(entry.inverseBind, quatMul(delta, entry.bind));
      }
      const cranialEntry=cranial?.records.get(i);
      if(cranialEntry){
        if(!cranialClearance){
          evalNode(cranial.binding.head);
          for(const shoulder of cranial.binding.shoulders)evalNode(shoulder);
          cranialClearance=cranialColliders(cranial,world);
        }
        const qBase=delta?quatMul(entry.r,delta):entry.r;
        const q=limitCranialDelta(cranialEntry,entry,qBase,parent>=0?world[parent]:null,cranialClearance);
        if(q)delta=delta?quatMul(delta,q):q;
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
      const study=pose.phaseMotion,sourceQ=study?.orientations?.[nodes[i].name];
      if(sourceQ){let q=sourceQ;
        if(i===bind.hips){q=quatMul(study.hipDelta,entry.bind??bindRotation(entry.rest).q);}
        else{const p=parent>=0?bindRotation(world[parent]).q:[0,0,0,1],normal=quatMul(p,bindRotation(matrix).q);
          const same=normal.reduce((n,v,j)=>n+v*q[j],0)>=0?1:-1;
          q=unit(normal.map((v,j)=>v*(1-study.weight)+q[j]*study.weight*same));}
        const outQ=parent>=0?quatMul(quatInverse(bindRotation(world[parent]).q),q):q;matrixTRS(local,entry.t,outQ,entry.s);matrix=local;
      }
      const result = new Float32Array(16);
      if (parent >= 0) matrixMultiply(result, world[parent], matrix);
      else result.set(matrix);
      if(((pose.walkPelvisDrape?.mode==='owned'&&pose.locomotion==='ground'&&Math.max(seated,finite(pose.activityPose?.read),finite(pose.activityPose?.nap),finite(pose.activityPose?.eat))<.001)||floorSquat)&&bind.pelvisDrape?.has(i)&&bind.hips>=0){
        evalNode(bind.hips);restorePelvisDrape(result,world[bind.hips],bind.pelvisDrape.get(i));
      }
      if (i === bind.hips && legPlan) {result[13] += legPlan.pelvisOffset; if(legPlan.pelvisShift){result[12]+=legPlan.pelvisShift[0];result[14]+=legPlan.pelvisShift[2];}}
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
  // Same original 11 real skirt-root transforms proven with the actual
  // mature body; apply after true leg/tail ground solve, never to Q or props.
  const finishFloor=world=>{
    if(!matureFloor)return world;
    const hips=positionOf(world[bind.hips]);
    for(const root of matureFloor.route.skirtRoots){
      const center=positionOf(world[root.node]),u=subtract(center,hips);u[1]=0;const radial=unit(u),rotation=quatAxisAngle([-radial[2],0,radial[0]],root.angle*matureFloor.compression);
      for(const i of root.desc){
        const m=world[i];for(let j=0;j<3;j++){const rot=rotateVector(rotation,Array.from(m.subarray(4*j,4*j+3)));m.set(rot,4*j);}
        m.set(add(center,rotateVector(rotation,subtract(positionOf(m),center))),12);
      }
    }
    return world;
  };
  const initial = limitSwingSolePitch(bind.swingSoles,evaluate(0),pose);
  if (!tail.active || !tail.grounded || !bind.floorSamples?.length) return finishFloor(initial);
  const weight=matureFloor?0:(ownedCaudalProfile(pose.caudalKinematic,bind)?.supportWeight??0);
  const supportFloor=bind.skinFloor+(Math.min(.001,bind.skinFloor)-bind.skinFloor)*weight;
  let lowLift = 0;
  let lowY = minimumSkinY(bind.floorSamples, initial);
  if (lowY >= supportFloor) return finishFloor(initial);

  // Solve the visible skin clearance, not just the joint centers. The
  // correction is confined to the shaft and its descendants.
  let highLift = .55;
  let highWorld = evaluate(highLift, initial);
  let highY = minimumSkinY(bind.floorSamples, highWorld);
  if (highY < supportFloor) return finishFloor(highY > lowY ? highWorld : initial);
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
  return finishFloor(highWorld);
}
