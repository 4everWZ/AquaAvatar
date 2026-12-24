/** Fixed desk design acceptance, offline reconstructed renderer inputs only.
 * node apps/desktop-3d/tests/forearm_kernel/verify_desk.mjs <approved-Q.glb> <prepared-worker-directory> [report.json]
 * Combined difference: append --combined-controller <original-approved-Q.glb> to keep the original controller while testing an independently pinned new mesh.
 * Combined own rig: append --combined-self (optionally --lifecycle for only relocation/hide/read boundaries). Both source and certificate are independently pinned.
 * Every box gets a new offline request on the exact same pose/weights; this is
 * not an atomic online frame receipt, nor proof of native UI presentation.
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {parseGlbBrowser,resolveMorphWeightBrowser} from '../../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {evaluatePoseWorldMatrices,faceWeights} from '../../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
import {prepareDeskCandidate,deskModelSha,combinedDeskModelSha,deskTable} from '../../../../packages/aqua-avatar-runtime/src/desk_candidate.mjs';
import {ownDesk} from '../../../../packages/aqua-avatar-runtime/src/own_desk.mjs';
import {createMotionEngine} from '../../../../packages/motion-engine/index.mjs';
import {originalQSurfaceEncoder,matchesSurfaceReceipt} from '../../src/forearm_surface_packet.mjs';

const [source,kernel,output,...extra]=process.argv.slice(2);
const combinedDiff=extra.length===2&&extra[0]==='--combined-controller';
const combinedSelf=extra[0]==='--combined-self'&&(extra.length===1||extra.length===2&&extra[1]==='--lifecycle');
const lifecycle=combinedSelf&&extra[1]==='--lifecycle',combined=combinedDiff||combinedSelf;
assert.ok(source&&kernel&&(!extra.length||combined),'Expected exact local GLB, worker, optional report and explicit combined mode');
const raw=fs.readFileSync(source),sha=createHash('sha256').update(raw).digest('hex');
const profile=combined?'combined-q-27d450ce':'preview-989c260';
const expectedSha=combined?combinedDeskModelSha:deskModelSha;
assert.equal(sha,expectedSha,'Exact selected Q source required');
const controllerRaw=combinedDiff?fs.readFileSync(extra[1]):raw,controllerSha=createHash('sha256').update(controllerRaw).digest('hex');
assert.equal(controllerSha,combinedSelf?combinedDeskModelSha:deskModelSha,'Exact selected controller source required');
const asset=parseGlbBrowser(raw),encode=originalQSurfaceEncoder(asset),controllerAsset=combinedDiff?parseGlbBrowser(controllerRaw):asset;
if(combined)assert.equal(prepareDeskCandidate(asset,sha),null,'Independent geometry test cannot grant default menu admission');
const makeController=()=>prepareDeskCandidate(controllerAsset,controllerSha,combinedSelf?{combinedTrial:true}:undefined);
if(combinedSelf){
 assert.equal(makeController()?.profile,'q_combined_dual_arm');
 assert.equal(prepareDeskCandidate(asset,'unknown',{combinedTrial:true}),null);
 assert.equal(prepareDeskCandidate(asset,sha,{matureTrial:true}),null);
}
const binding=JSON.parse(fs.readFileSync(path.join(kernel,'surface-binding.json'),'utf8'));
assert.equal(binding.verified,true);assert.equal(binding.assetProfile,profile);assert.equal(binding.source.sha256,sha);
const exe=path.join(kernel,'certificate-morph-pipe.exe');
const child=spawn(exe,[path.resolve(kernel),'--stdin','1'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
const lines=createInterface({input:child.stdout})[Symbol.asyncIterator](),errors=[];
child.stderr.on('data',x=>errors.push(x.toString()));
const exit=new Promise((ok,fail)=>{child.once('error',fail);child.once('exit',ok);});
const read=async()=>{const n=await lines.next();if(n.done)throw Error('Worker closed: '+errors.join(''));return JSON.parse(n.value);};
let id=0;const sides=['L','R'],cache=new Map(),morph=[];
for(const n of asset.nodes){if(n.mesh==null)continue;const m=asset.meshes[n.mesh];m.primitives.forEach((p,pi)=>{if(p.targets?.length)morph.push({mi:n.mesh,pi,p,m});});}
function ticket(pose){
 if(combined&&(pose.caudalElastic||pose.activityPose?.seated>.02))throw Error('Uncertified deformation mask');
 const world=evaluatePoseWorldMatrices(asset.nodes,pose),matrices=new Float32Array(world.length*16);
 world.forEach((m,i)=>matrices.set(m,i*16));
 const morphs=morph.map(({mi,pi,p,m})=>{
  const bs=faceWeights(p.targets,pose.blendShapes),weights=Float64Array.from(p.targets.map((v,i)=>resolveMorphWeightBrowser(v.name,bs,m.defaultWeights?.[i]??0)));
  const key=Array.from(weights,x=>x.toFixed(2)).join(','),k=mi+'/'+pi,old=cache.get(k);
  if(old?.key!==key)cache.set(k,{key,upload:(old?.upload??0)+1,weights});
  const saved=cache.get(k);return {mi,pi,upload:saved.upload,weights:saved.weights.slice()};
 });
 return {meshEpoch:1,surfaceLayers:3,matrices,morphs};
}
async function ask(t,bounds){
 const s={...t,id:++id,stamp:id};
 await new Promise((ok,fail)=>child.stdin.write(encode(s,bounds,id),e=>e?fail(e):ok()));
 const r=await read();assert.equal(r.requestId,id);assert.equal(r.poseFrameId,s.id);
 return {r,clear:matchesSurfaceReceipt(r,s,id)};
}
const broad=q=>{
 const t=q?.longitudinal;if(!Array.isArray(t)||t.length<4||!t.every(x=>Number.isFinite(x)&&x>=.04&&x<=.85))return false;
 const a=t.filter(x=>x<=.35),b=t.filter(x=>x>=.5);
 return q.near>=4&&q.span>=1/3&&a.length>=2&&b.length>=2&&Math.max(...a)-Math.min(...a)>=.025&&Math.max(...b)-Math.min(...b)>=.025&&q.minGap>=-.3&&q.minGap<=3.5&&Math.abs(q.tilt)<=8;
};
const engine=createMotionEngine({autoBlink:false});engine.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});
let base;for(let i=0;i<180;i++)base=engine.step(1/60);
base={...base,blendShapes:{...base.blendShapes,blink:0,jawOpen:0}};
const board=ownDesk(deskTable),negative=ownDesk(deskTable,'four-leg');
assert.deepEqual(board.pieces[0].bounds,negative.pieces[0].bounds);
const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const summary={sourceSha256:sha,...(combined?{controllerSha256:controllerSha,admissionDenied:true,controllerMode:combinedSelf?'combined-self':'combined-difference'}:{}),scope:'offline per-region exact native LBS+morph on freshly solved poses; non-atomic, no native display',fourLeg:[],runs:[],comparisons:[]};
let feet=null;
function shoes(r){for(const s of sides){assert.ok(Number.isFinite(r.foot?.[s]));if(feet)assert.ok(Math.abs(r.foot[s]-feet[s])<=.001,'shoe height drift');}}
async function prove(t,geo){
 const parts=[...geo.pieces,{id:'contact-strip',bounds:geo.contactBounds}],results={};
 for(const piece of parts){const q=await ask(t,piece.bounds);assert.ok(q.clear,JSON.stringify({piece:piece.id,receipt:q.r}));shoes(q.r);results[piece.id]=q.r;}
 return sides.every(s=>broad(results['contact-strip'].sides?.[s]));
}
try{
 const ready=await read();assert.equal(ready.ready,true);assert.equal(ready.assetProfile,profile);assert.equal(ready.certificateSha256,binding.cert.sha256);
 const neutral=ticket(base);
 for(const part of negative.pieces){
  const q=await ask(neutral,part.bounds),front=part.id==='leg-00'||part.id==='leg-10';
  if(front){assert.equal(q.clear,false);assert.equal(q.r.phase,'blocked');}
  else assert.ok(q.clear,part.id);
  summary.fourLeg.push({id:part.id,phase:q.r.phase,reason:q.r.reason});
 }
 const q=await ask(neutral,board.pieces[0].bounds);assert.ok(q.clear);shoes(q.r);feet=q.r.foot;
 if(lifecycle){
  // Genuine controller plus actual external relocation; the production host's
  // owner-drag condition passes allowed=false. Do not synthesize an arrived receipt.
  const c=makeController();assert(c?.start(base));
  let last=null;for(let k=0;k<73;k++){last=c.step(base,1/60);assert(!last.failed&&!last.contact);}
  assert(last?.desk);await prove(ticket(last.pose),board);
  const moved=engine.relocate([.15,0,0]);assert.notDeepEqual(moved.rootPosition,base.rootPosition);
  let retiredAt=null,contactsAfterMove=0;
  for(let k=0;k<250;k++){
   const f=c.step(moved,1/60,false);assert(f.pose&&!f.failed);if(f.contact)contactsAfterMove++;
   if(f.desk)assert.deepEqual(f.pose.rootPosition,base.rootPosition,'no old scene teleport');
   if(k===0||!c.active){await prove(ticket(f.pose),board);if(!c.active){retiredAt=k;break;}}
  }
  assert(retiredAt!==null&&!c.active&&!c.contact&&contactsAfterMove===0);
  const resumed=c.step(moved,1/60,false);assert.equal(resumed.pose,moved);assert.equal(resumed.desk,null);
  assert(c.start(moved));const again=c.step(moved,1/60,true);assert(again.desk&&!again.failed);await prove(ticket(again.pose),board);
  c.hide();const hidden=c.step(moved,1/60,false);assert(!c.active&&!c.contact&&hidden.desk===null&&hidden.pose===moved);
  // Earlier/stale play pose cannot start while an actual reading posture is active.
  engine.setIntent({prompt:'read',mood:'calm',spatialTarget:[.15,0,0]});let readPose;for(let k=0;k<120;k++)readPose=engine.step(1/60);
  assert(readPose.activityPose.read>.95);assert.equal(c.start(readPose),false);assert(!c.active);
  summary.runs.push({kind:'owned relocation then permission false, fresh stationary restart, immediate hide, actual reading negative',sourceRoot:base.rootPosition,movedRoot:moved.rootPosition,retiredAt,contactsAfterMove,afterMoveBare:resumed.desk===null,restartBeforeHide:!!again.desk,hiddenBare:hidden.desk===null,readActivity:readPose.activityPose,readRejected:true});
 }else for(const stop of combinedSelf?[330,73,181]:[73,181,330]){
  const c=makeController();assert.ok(c?.start(base));let contact=0,frames=0,faceProof=false,heldZero=null;
  for(let k=0;k<650;k++){
   if(k===stop)c.release('explicit bounded interruption');
   // First two retire during approach. The third exercises actual routed face channels only
   // while held, then retires. Extraneous channel must not enter the grounded stance.
   const blinking=stop===330&&k>=290&&k<310;
   const input=blinking?{...base,blendShapes:{...base.blendShapes,blink:1,jawOpen:.65,unroutedFixtureChannel:1}}:base;
   const f=c.step(input,1/60);assert.ok(f.pose&&!f.failed,'desk sampled validation rejected');frames++;
   if(blinking&&f.phase==='held'){
    assert.equal(f.pose.blendShapes.blink,1);assert.equal(f.pose.blendShapes.jawOpen,.65);assert.equal(f.pose.blendShapes.unroutedFixtureChannel,undefined);
   }
   const t=ticket(f.pose),supported=await prove(t,board);
   if(f.contact){assert.ok(k<stop&&f.phase==='held'&&supported,'sampled hold must be covered by true native surface');contact++;}
   if(stop===330&&k===289&&f.phase==='held')heldZero=t;
   if(stop===330&&k===290&&heldZero&&f.phase==='held'){
    // Same stable joint palette, effective renderer uploads changed only in shape path.
    // Eye/head expression may affect transforms in future, so verify actual affected nonzero
    // target POSITION deltas rather than requiring every head transform stay identical.
    const changes=t.morphs.flatMap((m,i)=>Array.from(m.weights).map((w,j)=>({m,i,j,w,old:heldZero.morphs[i].weights[j]})).filter(x=>x.w!==x.old));
    const withPosition=changes.filter(x=>morph[x.i].p.targets[x.j].posDelta?.some(v=>v!==0));
    assert.ok(withPosition.length>0,'blink/jaw must change effective renderer POSITION weights');
    summary.comparisons.push({tick:k,changedWeights:changes.length,changedPositionWeights:withPosition.length,supported,samePalette:same(t.matrices,heldZero.matrices)});
    faceProof=true;
   }
   if(!c.active)break;
  }
  assert.equal(c.active,false,'withdrawal must actually finish');
  assert.equal(c.contact,false);assert.ok(stop===330?contact>0&&faceProof:contact===0);
  summary.runs.push({interruptTick:stop,frames,heldContactFrames:contact,faceProof,samples:c.sampleCounts});
 }
 summary.requests=id;summary.passed=true;
 if(output)fs.writeFileSync(output,JSON.stringify(summary,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(summary,null,2));
}finally{child.stdin.end();assert.equal(await exit,0,errors.join(''));}
