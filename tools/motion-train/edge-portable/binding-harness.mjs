import {parseGlbBrowser} from './preview_gl.mjs';
import {createCaudalFrameLimiter,evaluatePoseWorldMatrices,prepareTailFloorSamples,getTailSpan,getActivityAnchors} from './pose_rotations.mjs';
import {footSkinSamples,projectSoles} from './sole_probe.mjs';
import {matrixMultiply} from './pose_math.mjs';
export function check(value,msg){if(!value)throw Error(msg);}
export const FORM_COUNTS={chibi:{nodes:329,primitives:191,joints:177},mature:{nodes:331,primitives:107,joints:240}};
export const DT=1/60;
export function parse(bytes,form,geometryOnly){
 const a=parseGlbBrowser(bytes), c=FORM_COUNTS[form];
 check(a.nodes.length===c.nodes&&a.meshes.flatMap(m=>m.primitives).length===c.primitives&&a.skins.length===1&&a.skins[0].joints.length===c.joints,'real rig count');
 if(geometryOnly)check(!a.images.length&&!a.textures.length,'no texture data');
 return a;
}
export function prepare(a,now){
 let t=now();prepareTailFloorSamples(a);const tailCacheMs=(now()-t)/1000;
 t=now();const limiter=createCaudalFrameLimiter(a);const limiterInitMs=(now()-t)/1000;
 const feet=Object.fromEntries(['L','R'].map(side=>[side,a.nodes.findIndex(n=>n.name==='J_Bip_'+side+'_Foot'||n.name==='foot.'+side)]));
 check(Object.values(feet).every(i=>i>=0),'actual renderer sole nodes');
 t=now();const soles=footSkinSamples(a,feet,m=>Boolean(m&&/Patent shoes|Shoes_01_CLOTH/i.test(m.name)));const soleCacheMs=(now()-t)/1000;
 check(soles.L.length&&soles.R.length,'actual shoes sampled');
 return {a,limiter,soles,feet,tailCacheMs,limiterInitMs,soleCacheMs,palette:new Float32Array(a.skins[0].joints.length*16),temp:new Float32Array(16)};
}
export function tick(b,raw,now){
 const t0=now(),pose=b.limiter.apply(raw,DT),t1=now(),world=evaluatePoseWorldMatrices(b.a.nodes,pose),t2=now();
 const skin=b.a.skins[0];
 for(let j=0;j<skin.joints.length;j++){
   matrixMultiply(b.temp,world[skin.joints[j]],skin.ibms[j]);
   b.palette.set(b.temp,j*16);
 }
 const t3=now();
 // Same exported actual sole sample projection; change only the projection
 // callback to model-space x,-y so greatest projected y identifies lowest model-space y.
 const soles=projectSoles(b.soles,world,p=>[p[0],-p[1]]);
 const tail=getTailSpan(b.a.nodes,world),anchors=getActivityAnchors(b.a.nodes,world,pose);
 const t4=now();
 check(world.length===b.a.nodes.length && world.every(m=>m.length===16&&m.every(Number.isFinite)),'finite full model matrices');
 check(b.palette.every(Number.isFinite),'finite palette');
 check(['L','R'].every(side=>soles[side]?.every(Number.isFinite))&&tail?.length>0&&anchors?.hands.length===2,'real geometry support and activity anchors');
 return {pose,world,palette:b.palette,soles,tail,anchors,us:{limiter:t1-t0,world:t2-t1,palette:t3-t2,support:t4-t3,total:t4-t0}};
}
export function witness(r,raw) {
 return {world:r.world.map(m=>Array.from(m)),palette:Array.from(r.palette),soleModelMinimumY:{L:-r.soles.L[1],R:-r.soles.R[1]},soleModelX:{L:r.soles.L[0],R:r.soles.R[0]},
   tail:r.tail,anchors:r.anchors,activity:r.pose.activityPose,contact:raw.footContacts};
}
export function stats(values){
 const v=values.slice().sort((a,b)=>a-b),q=p=>v[Math.ceil(v.length*p)-1]/1000;
 return {n:v.length,p50Ms:q(.5),p95Ms:q(.95),p99Ms:q(.99),maxMs:v[v.length-1]/1000};
}
export function arrays(a){
 let bytes=0;const seen=new Set();
 function walk(x){if(x===null||typeof x!=='object'||seen.has(x))return;seen.add(x);
  if(ArrayBuffer.isView(x)){bytes+=x.byteLength;return;}
  for(const y of Object.values(x))walk(y);
 }
 walk(a);return bytes;
}
