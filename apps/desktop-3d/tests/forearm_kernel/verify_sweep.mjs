/** Private CPU kernel check on the exact approved complete source and existing
 * measured pose replay. Uses real runtime matrix calculation and renderer's
 * source-order effective morph rule, not fresh native WebGL observations.
 * Usage: node verify_sweep.mjs <original repo> <original-q|preview-989c260> <worker exe> <optional report path>
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {pathToFileURL} from 'node:url';
import {originalQSurfaceEncoder,encodeSweptSurface,matchesSurfaceReceipt,matchesSweptSurfaceReceipt} from '../../src/forearm_surface_packet.mjs';
const [repo,profile,exe,output]=process.argv.slice(2);
assert.ok(['preview-989c260','original-q'].includes(profile));
const folder=path.join(repo,'.local/reviews/runtime/ledge-support'),preview=profile==='preview-989c260';
const kernel=path.join(folder,preview?'preview-kernel':'kernel');
const runtime=path.join(repo,'packages/aqua-avatar-runtime/src');
const {parseGlbBrowser}=await import(pathToFileURL(path.join(runtime,'preview_gl.mjs')));
const {evaluatePoseWorldMatrices,faceWeights}=await import(pathToFileURL(path.join(runtime,'pose_rotations.mjs')));
const {createMotionEngine}=await import(pathToFileURL(path.join(repo,'packages/motion-engine/index.mjs')));
const src=path.join(repo,preview?'.local/reviews/chibi-expression-basis/chibi-r18.glb':'.local/models/chibi_milestones/r18_flow/aqua_chibi_r18_flow.glb');
const asset=parseGlbBrowser(fs.readFileSync(src)),encode=originalQSurfaceEncoder(asset);
const aliases={eyeBlinkLeft:['blink'],eyeBlinkRight:['blink'],EA_blink:['blink'],EA_blink_L:['eyeBlinkLeft','blink'],EA_blink_R:['eyeBlinkRight','blink'],EA_aa:['jawOpen']};
const clamp=x=>Number.isFinite(x)?Math.min(1,Math.max(0,x)):0, resolve=(n,b,d)=>clamp(b?.[n]??aliases[n]?.map(a=>b?.[a]).find(v=>v!==undefined)??d);
const morph=[];for(const n of asset.nodes){if(n.mesh==null)continue;const m=asset.meshes[n.mesh];m.primitives.forEach((p,pi)=>{if(p.targets?.length)morph.push({mi:n.mesh,pi,p,m});});}
function recreateTickets(){
 const cache=new Map();
 return (pose,id,shift=0)=>{
  const world=evaluatePoseWorldMatrices(asset.nodes,pose),matrices=new Float32Array(world.length*16);
  world.forEach((m,i)=>{matrices.set(m,i*16);matrices[i*16+12]+=shift;});
  const morphs=morph.map(({mi,pi,p,m})=>{
   const bs=faceWeights(p.targets,pose.blendShapes),weights=Float64Array.from(p.targets.map((v,i)=>resolve(v.name,bs,m.defaultWeights?.[i]??0)));
   const key=Array.from(weights,x=>x.toFixed(2)).join(','),k=mi+'/'+pi,old=cache.get(k);
   if(old?.key!==key)cache.set(k,{key,upload:(old?.upload??0)+1,weights});
   const saved=cache.get(k);return {mi,pi,upload:saved.upload,weights:saved.weights.slice()};
  });
  return {id,stamp:id,meshEpoch:1,surfaceLayers:3,matrices,morphs};
 };
}
async function withWorker(fn){
 const child=spawn(exe,[kernel,'--stdin','1'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
 const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
 const errors=[];child.stderr.on('data',x=>errors.push(x.toString()));
 const exit=new Promise((ok,fail)=>{child.once('error',fail);child.once('exit',ok);});
 try{
  const ready=JSON.parse((await lines.next()).value);assert.equal(ready.ready,true);assert.equal(ready.assetProfile,profile);assert.equal(ready.sweptMagic,'AQFS');assert.equal(ready.sweptPacketBytes,117548);
  return await fn(async payload=>{
   await new Promise((ok,fail)=>child.stdin.write(payload,e=>e?fail(e):ok()));
   const n=await lines.next();if(n.done)throw Error('worker closed: '+errors.join(''));
   return JSON.parse(n.value);
  });
 }finally{child.stdin.end();const status=await exit;assert.equal(status,0,errors.join(''));}
}
function exact(r,t,id=t.id){return matchesSurfaceReceipt(r,t,id);}
function safe(r,a,b){return matchesSweptSurfaceReceipt(r,a,b,b.id);}
const engine=createMotionEngine({autoBlink:false});engine.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
let pose;for(let i=0;i<180;i++)pose=engine.step(1/60);
const make=recreateTickets(),center=make(pose,1);
function actualSurfaceVertex(ticket){
 const skin=asset.skins[0];
 const point=(M,x)=>[0,1,2].map(i=>M[i]*x[0]+M[4+i]*x[1]+M[8+i]*x[2]+M[12+i]);
 const matrix=i=>ticket.matrices.subarray(16*i,16*i+16);
 for(const n of asset.nodes){
  if(n.mesh==null)continue;const m=asset.meshes[n.mesh];
  for(const [pi,p] of m.primitives.entries()){
   if(!p.idx?.length||!p.pos?.length||!p.joints||!p.weights)continue;
   const idx=p.idx[Math.floor(p.idx.length/2)],x=Array.from(p.pos.subarray(3*idx,3*idx+3));
   const weight=ticket.morphs.find(v=>v.mi===n.mesh&&v.pi===pi)?.weights;
   p.targets?.forEach((t,i)=>{const w=weight?.[i];if(w>=.001&&t.posDelta)for(let k=0;k<3;k++)x[k]=Math.fround(x[k]+w*t.posDelta[3*idx+k]);});
   const q=[0,0,0];let total=0;
   for(let j=0;j<4;j++){const w=p.weights[idx*4+j],i=p.joints[idx*4+j];if(w<=0)continue;
    const v=point(matrix(skin.joints[i]),point(skin.ibms[i],x));for(let k=0;k<3;k++)q[k]+=w*v[k];total+=w;}
   if(total>0){const v=q.map(x=>x/total);if(v.every(Number.isFinite))return {node:n.name,mi:n.mesh,pi,index:idx,point:v};}
  }
 }
 throw Error('No actual skinned source vertex');
}
const vertex=actualSurfaceVertex(center),[x,y,z]=vertex.point,h=.009;
const prism={xMin:x-h,xMax:x+h,y:y+h,zMin:z-h,zMax:z+h,thickness:2*h};
const empty={xMin:10,xMax:11,y:10,zMin:10,zMax:11,thickness:.025};
const A=make(pose,1,-2*asset.height),B=make(pose,2,2*asset.height);
const negative=await withWorker(async call=>{
 const singleA=await call(encode(A,prism,1));assert.ok(exact(singleA,A),JSON.stringify(singleA));
 const swept=await call(encodeSweptSurface(encode,A,B,prism,2));
 assert.equal(safe(swept,A,B),false);assert.equal(swept.phase,'blocked');assert.equal(swept.reason,'swept-vertex');
 // Same pose and data on a new frame can exercise ordinary protocol after a sweep.
 const right={...B,id:3,stamp:3};
 const singleB=await call(encode(right,prism,3));assert.ok(exact(singleB,right),JSON.stringify(singleB));
 return {vertex,prism,translationM:2*asset.height,singleA,swept,singleB};
});
const controls=await withWorker(async call=>{
 const a={...A,id:1,stamp:1},b={...B,id:2,stamp:2};
 const start=await call(encode(a,empty,1));assert.ok(exact(start,a));
 const ok=await call(encodeSweptSurface(encode,a,b,empty,2));assert.ok(safe(ok,a,b),JSON.stringify(ok));
 // Same last frame ID but changed old endpoint: reject even though the box is distant.
 const base={...b,matrices:b.matrices.slice()};base.matrices[12]+=.001;
 const c={...b,id:3,stamp:3};
 const forged=await call(encodeSweptSurface(encode,base,c,empty,3));assert.equal(forged.phase,'unknown');assert.equal(forged.sweptClear,false);
 // Different box on the second packet must not be accepted as a sweep.
 const d={...b,id:4,stamp:4},e={...b,id:5,stamp:5};
 const badPrism=encodeSweptSurface(encode,d,e,empty,5);new DataView(badPrism.buffer).setFloat64(12+58768+12+32,10.1,true);
 const mismatch=await call(badPrism);assert.equal(mismatch.phase,'unknown');
 const f={...b,id:6,stamp:6},g={...b,id:7,stamp:7};
 const badGeneration={...g,morphs:g.morphs.map((v,i)=>i? v:{...v,weights:v.weights.slice()})};
 badGeneration.morphs[0].weights[0]=1-badGeneration.morphs[0].weights[0];
 const invalid=await call(encodeSweptSurface(encode,f,badGeneration,empty,7));
 assert.equal(invalid.phase,'unknown');assert.equal(invalid.reason,'sweep-weight-generation');
 const full=await call(encode({...b,id:8,stamp:8},empty,8));assert.ok(exact(full,{...b,id:8}));
 return {ok,forged,mismatch,invalid,ordinaryAfter:full};
});
const trace=JSON.parse(fs.readFileSync(path.join(folder,preview?'preview/accepted-poses.json':'accepted-poses.json'),'utf8'));
const replay=await withWorker(async call=>{
 let i=0,previous=null,prevPresent=null,total=0,clear=0;const failures=[],reasons={},ms=[];const mk=recreateTickets();let priorRun=null;
 for(const run of trace.runs){
  priorRun=null;
  for(const f of run.frames){
   const current=mk(f.pose,++i),prism=f.present?run.table:empty;
   if(priorRun===null||f.present!==prevPresent){
    const q=await call(encode(current,prism,i));assert.ok(exact(q,current),JSON.stringify(q));
   }else{
    const q=await call(encodeSweptSurface(encode,previous,current,prism,i));total++;
    ms.push(q.elapsedMs);const why=q.reason;
    reasons[why]=(reasons[why]??0)+1;
    if(safe(q,previous,current))clear++;
    else failures.push({run:run.label,fromFrame:priorRun.frameId,toFrame:f.frameId,stage:f.stage,phase:q.phase,reason:why,ms:q.elapsedMs});
   }
   previous=current;priorRun=f;prevPresent=f.present;
  }
 }
 ms.sort((a,b)=>a-b);const q=p=>ms[Math.floor((ms.length-1)*p)];
 return {source:trace.source,frames:i,pairedSamePrism:total,clear,failures,reasons,elapsedMs:{median:q(.5),p95:q(.95),max:ms.at(-1)}};
});
const report={profile,negative,controls,replay,scope:'actual complete source GLB and replayed runtime matrices/effective POSITION weights; native renderer ticket validation delegated to live fixture'};
if(output)fs.writeFileSync(output,JSON.stringify(report,null,2));
console.log(JSON.stringify({profile,negative:{endpoints:[negative.singleA.phase,negative.singleB.phase],swept:negative.swept.phase,reason:negative.swept.reason},controls:Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.phase])),replay}));
