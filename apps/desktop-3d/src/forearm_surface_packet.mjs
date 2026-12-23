/** Private original-Q probe. The certificate is separately bound to the exact rendered source GLB.
 * Emit the palette and effective GPU-upload weights from one immutable native draw.
 * Source primitives are addressed in the certificate's node/primitive order, not draw/material order. */
const fail=()=>{throw Error('Rendered surface does not match original Q certificate.');};
const uint=v=>Number.isSafeInteger(v)&&v>0&&v<=0xffffffff;
export function originalQSurfaceEncoder(rig){
  if(rig?.nodes?.length!==329)fail();
  let parent=0;
  const targets=[];
  for(const node of rig.nodes){
    if(node.mesh==null)continue;
    const primitives=rig.meshes?.[node.mesh]?.primitives;if(!primitives)fail();
    for(let pi=0;pi<primitives.length;pi++,parent++){
      const n=primitives[pi].targets?.length??0;
      if(n)targets.push({mi:node.mesh,pi,parent,n});
    }
  }
  if(parent!==191||targets.length!==33||new Set(targets.map(t=>t.mi+'/'+t.pi)).size!==33||targets.some(t=>t.n!==141))fail();
  return (s,table,requestId)=>{
    if(!uint(requestId)||!uint(s?.meshEpoch)||!uint(s.id)||!Number.isFinite(s.stamp)||![3,7].includes(s.surfaceLayers)||s.matrices?.length!==329*16||s.morphs?.length!==33)fail();
    const {xMin,xMax,y,zMin,zMax,thickness}=table??{};
    if(![xMin,xMax,y,zMin,zMax,thickness].every(Number.isFinite)||!(xMin<xMax&&zMin<zMax&&thickness>0))fail();
    const frames=new Map(s.morphs.map(p=>[p.mi+'/'+p.pi,p]));if(frames.size!==33)fail();
    const data=new Uint8Array(58768),view=new DataView(data.buffer);let off=0;
    const u=v=>{view.setUint32(off,v,true);off+=4;},d=v=>{view.setFloat64(off,v,true);off+=8;};
    [0x33465141,1,data.byteLength-12,requestId,s.meshEpoch,s.id,s.id,s.surfaceLayers,3,329,33].forEach(u);
    [xMin,y-thickness,zMin,xMax,y,zMax].forEach(d);
    // A typed Float32Array is already the renderer's column-major palette on our Windows target.
    new Float32Array(data.buffer,off,329*16).set(s.matrices);off+=329*16*4;
    for(const t of targets){
      const p=frames.get(t.mi+'/'+t.pi);if(!p||!uint(p.upload)||p.weights?.length!==t.n)fail();
      u(t.parent);u(t.n);u(p.upload);for(const x of p.weights){if(!Number.isFinite(x)||x<0||x>1)fail();d(x);}
    }
    if(off!==data.byteLength)fail();
    return data;
  };
}
export function matchesSurfaceReceipt(r,s,requestId){
  return !!r&&!!s&&r.requestId===requestId&&r.assetEpoch===s.meshEpoch&&r.poseFrameId===s.id&&r.weightFrameId===s.id&&
    r.demandedMask===s.surfaceLayers&&r.suppliedMask===3&&r.phase==='clear'&&r.evaluatedMask===s.surfaceLayers&&r.countsExact===true&&r.triangleIntersections===0&&r.verifiedInsideVertices===0;
}

// Private two-frame transport. Each endpoint remains an ordinary, complete
// original AQF3 packet; preserve its actual palette and effective morphs.
// Caller supplies the last visible draw and the immediately following staged
// candidate against the same unchanged finite prism. This asks no permission
// and does not certify a frame until an exact native reply is observed.
const SINGLE_WIRE=58768,SWEEP_WIRE=12+2*SINGLE_WIRE;
export function encodeSweptSurface(encode,from,to,table,requestId){
  if(typeof encode!=='function'||!uint(from?.id)||!uint(to?.id)||to.id!==from.id+1||
     requestId!==to.id||!uint(from.meshEpoch)||from.meshEpoch!==to.meshEpoch||
     from.surfaceLayers!==3||to.surfaceLayers!==3||
     !Number.isFinite(from.stamp)||!Number.isFinite(to.stamp)||to.stamp<from.stamp)fail();
  const a=encode(from,table,requestId),b=encode(to,table,requestId);
  if(a?.byteLength!==SINGLE_WIRE||b?.byteLength!==SINGLE_WIRE)fail();
  const out=new Uint8Array(SWEEP_WIRE),view=new DataView(out.buffer);
  view.setUint32(0,0x53465141,true); // AQFS
  view.setUint32(4,1,true);
  view.setUint32(8,SWEEP_WIRE-12,true);
  out.set(a,12);out.set(b,12+SINGLE_WIRE);
  return out;
}
export function matchesSweptSurfaceReceipt(r,from,to,requestId){
  return !!from&&!!to&&requestId===to.id&&to.id===from.id+1&&
    from.meshEpoch===to.meshEpoch&&from.surfaceLayers===3&&to.surfaceLayers===3&&
    r?.swept===true&&r.sweptClear===true&&r.interpolation==='linear-vertex'&&
    r.fromPoseFrameId===from.id&&r.fromWeightFrameId===from.id&&
    matchesSurfaceReceipt(r,to,requestId);
}

// These full actual arm envelopes are independent of the current prism and
// bound to the candidate's exact certified pose, not the sparse bearing band.
export function armEnvelopeReceipt(r,ticket,requestId,prior=null){
 if(!(prior?matchesSweptSurfaceReceipt(r,prior,ticket,requestId):matchesSurfaceReceipt(r,ticket,requestId)))return null;
 const result={};
 for(const [s,count]of [['L',18988],['R',19011]]){
  const v=r.armEnvelope?.[s];
  if(!v||v.frameId!==ticket.id||v.meshEpoch!==ticket.meshEpoch||v.count!==count||
      !Number.isFinite(v.minY)||!Number.isFinite(v.maxZ))return null;
  result[s]=Object.freeze({frameId:v.frameId,meshEpoch:v.meshEpoch,count,minY:v.minY,maxZ:v.maxZ});
 }
 return Object.freeze(result);
}
