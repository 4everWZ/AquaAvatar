// Frame-clock kinematic limit in real model units. Not a mass or fluid simulation.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,Number.isFinite(x)?x:0));
export const compressAngle=(value,cap)=>cap*Math.tanh(value/Math.max(1e-6,cap));
export function caudalEnvelope(bind,pose,legPlan){
  if(!bind.tailEnvelope||!bind.tailLength||!pose.locomotion)return null;
  const {thickness,width,radius}=bind.tailEnvelope;
  const supportHeight=Math.max(.02,bind.tailRootY+(legPlan?.pelvisOffset??0)-(bind.skinFloor??0));
  const free=Math.max(.018,supportHeight-1.2*thickness);
  const speed=Math.hypot(pose.rootVelocity?.[0]||0,pose.rootVelocity?.[2]||0);
  const allowance=Math.min(.50*free,.27*bind.tailLength)*(1-.28*Math.tanh(speed/.35));
  const reach=Math.max(.02,bind.tailLength+radius);
  const lateral=Math.min(1.8*allowance,.40*bind.tailLength,.45*width);
  const pitch=Math.atan2(allowance,reach),yaw=Math.atan2(lateral,reach);
  const roll=Math.atan2(.38*thickness,Math.max(.02,width*.5));
  // A pendulum-style length time proxy, not a solved rigid-body mass model.
  const time=2.3*Math.sqrt(reach/9.81);
  return {pitch,yaw,roll,rate:pitch/time};
}
const owners=new WeakMap();
export const ownedCaudalProfile=(profile,bind)=>profile&&owners.get(profile)===bind?profile:null;
export function createCaudalRateLimiter(desired){
  let previous=null,cachedFrames=new WeakMap();
  return {
    apply(pose,dt,authorizedRest=false) {
      if(cachedFrames.has(pose))return cachedFrames.get(pose);
      const state=desired(pose,authorizedRest);
      if(!state){
        previous=null;
        const frame=pose.locomotion?{...pose,tailLocalPitch:Array(7).fill(0),tailAngles:Array(7).fill(0),tailPitch:Array(7).fill(0),tailRoll:Array(7).fill(0),tailShapeBlend:0,flukeRollL:0,flukeRollR:0}:pose;
        cachedFrames.set(pose,frame);return frame;
      }
      const target=state.segments;
      if(!previous||previous.segments.length!==target.length){
        previous={segments:target.map(()=>[0,0,0]),leaf:[0,0]};
      }
      const advance=(before,after,step)=>{
        const delta=after.map((x,i)=>x-before[i]),n=Math.hypot(...delta);
        return delta.map((x,i)=>before[i]+x*Math.min(1,step/Math.max(n,1e-12)));
      };
      const tick=clamp(dt,0,.05),step=state.rate*tick;
      previous={segments:target.map((p,i)=>advance(previous.segments[i],p,step)),
        leaf:advance(previous.leaf,state.leaf,step*.65),...(state.authoredRest===true?{authoredRest:true}:{})};
      owners.set(previous,state.owner);
      const frame={...pose,caudalKinematic:previous};cachedFrames.set(pose,frame);return frame;
    },
    reset(){previous=null;cachedFrames=new WeakMap();}
  };
}

// Pack the immutable per-rig support points once. The exact sample and influence
// order and double-precision coefficients are preserved; only indexing changes.
export function packFloorSamples(samples) {
  const length = samples.length;
  const offsets = new Uint32Array(length + 1);
  let terms = 0;
  for (let s = 0; s < length; s++) {
    terms += samples[s].length;
    offsets[s+1] = terms;
  }
  const indices = new Uint32Array(terms);
  const values = new Float64Array(terms*4);
  let k = 0;
  for (const sample of samples) for (const [index, x, localY, z, weight] of sample) {
    indices[k] = index;
    const j = k*4;
    values[j] = x; values[j+1] = localY; values[j+2] = z; values[j+3] = weight;
    k++;
  }
  return {length, offsets, indices, values};
}
