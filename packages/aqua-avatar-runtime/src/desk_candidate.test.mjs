import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import { prepareDeskCandidate,deskModelSha,combinedDeskModelSha,matureDeskModelSha,matureDeskTable } from './desk_candidate.mjs';
import { parseGlbBrowser } from './preview_gl.mjs';

test('Mature desk requires explicit trial and allowlisted source, even with a same-size placeholder',()=>{
 const mature={nodes:new Array(331),skins:[{}]};
 for(const opts of [undefined,null,{}, {matureTrial:false},{matureTrial:'true'}])assert.equal(prepareDeskCandidate(mature,matureDeskModelSha,opts),null);
 assert.equal(prepareDeskCandidate(mature,'not-allowlisted',{matureTrial:true}),null);
 assert.equal(prepareDeskCandidate(mature,deskModelSha,{matureTrial:true}),null);
 assert.equal(prepareDeskCandidate(null,matureDeskModelSha,{matureTrial:true}),null);
});

test('combined Q desk is opt-in and rejects mixed, swapped, or structurally incomplete profiles',()=>{
 const q={nodes:new Array(329),skins:[{}],seatedRear:{surfaces:new Set(Array.from({length:24},(_,i)=>i))}};
 for(const opts of [undefined,null,{}, {combinedTrial:false},{combinedTrial:'true'}, {matureTrial:true}, {combinedTrial:true,matureTrial:true}])
  assert.equal(prepareDeskCandidate(q,combinedDeskModelSha,opts),null);
 for(const digest of [deskModelSha,matureDeskModelSha,'wrong-digest'])
  assert.equal(prepareDeskCandidate(q,digest,{combinedTrial:true}),null);
 assert.equal(prepareDeskCandidate({...q,seatedRear:null},combinedDeskModelSha,{combinedTrial:true}),null);
 assert.equal(prepareDeskCandidate({...q,nodes:new Array(331)},combinedDeskModelSha,{combinedTrial:true}),null);
});

test('only the exact full combined rig materializes its own private desk lease', {skip:!process.env.AQUA_VERIFY_COMBINED_DESK&&'opt in to the private combined Q'},()=>{
 const glb=fs.readFileSync(new URL('../../../.local/reviews/volume-graft/chibi/combined-body/Aqua.glb',import.meta.url));
 const sha=createHash('sha256').update(glb).digest('hex'),asset=parseGlbBrowser(glb);
 assert.equal(sha,combinedDeskModelSha);
 assert.equal(prepareDeskCandidate(asset,sha),null);
 const flow=prepareDeskCandidate(asset,sha,{combinedTrial:true});
 assert.equal(flow.profile,'q_combined_dual_arm');
 assert.equal(flow.geometry.pieces.length,5);
 assert.equal(flow.active,false);
});

test('the ordinary Q free wrists keep their rest, touch and real desk contacts across both handoffs', {
 skip:!process.env.AQUA_REVIEW_MODELS&&'requires the private ordinary package models',
},async()=>{
 const {join}=await import('node:path'),{createMotionEngine}=await import('../../motion-engine/index.mjs');
 const {evaluatePoseWorldMatrices:evaluate}=await import('./pose_rotations.mjs');
 const glb=fs.readFileSync(join(process.env.AQUA_REVIEW_MODELS,'chibi.glb'));
 assert.equal(createHash('sha256').update(glb).digest('hex'),combinedDeskModelSha);
 const asset=parseGlbBrowser(glb),nodes=asset.nodes,engine=createMotionEngine({autoBlink:false});
 engine.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});let raw;
 for(let t=0;t<180;t++)raw=engine.step(1/60);
 const rest={...raw,emptyHandLayout:1},pos=(w,i)=>Array.from(w[i].slice(12,15)),dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
 const wrists=['L','R'].map(side=>nodes.findIndex(n=>n.name==='J_Bip_'+side+'_Hand'));
 const solve=p=>evaluate(nodes,p),sample=p=>{const w=solve(p);return wrists.map(i=>pos(w,i));};
 const before=solve(raw),after=solve(rest),visible=wrists.map(i=>pos(after,i));
 for(const name of ['J_Bip_C_Hips','J_Bip_C_Head','J_Bip_L_Foot','J_Bip_R_Foot']){
  const i=nodes.findIndex(n=>n.name===name);assert(i>=0);assert.deepEqual(after[i],before[i],name);
 }
 const touched=sample({...rest,tactile:{region:'torso',shelter:.7}});
 for(const [j,i] of wrists.entries()){
  const w=visible[j],o=pos(before,i);assert(w[1]-o[1]>.055&&w[2]-o[2]>.050&&Math.abs(w[0]-o[0])<.025,'wrist clears the skirt without flaring sideways');
  assert(touched[j][1]>w[1]+.035&&Math.abs(touched[j][0])<Math.abs(w[0])-.015,'local torso guard starts at visible wrist');
 }
 const goal=visible[1].map((x,i)=>x+[.03,.02,.03][i]),toy=sample({...rest,toyReach:{side:'R',target:goal,weight:.25}});
 assert(dist(toy[0],visible[0])<1e-6&&dist(toy[1],goal)<dist(visible[1],goal)-.005,'the one-arm reach leaves the other arm in place');
 engine.setIntent({prompt:'read',mood:'calm',spatialTarget:[0,0,0]});let read;
 for(let t=0;t<180;t++)read=engine.step(1/60);
 assert(read.activityPose.read>.995);assert.deepEqual(solve({...read,readingAnchor:true,emptyHandLayout:1}),solve({...read,readingAnchor:true}),'held book keeps its existing pose');
 const desk=prepareDeskCandidate(asset,combinedDeskModelSha,{combinedTrial:true});assert(desk.start(rest));
 let previous=visible,held=0,ticks=0,peak=0;
 while(desk.active&&ticks++<600){
  if(held===15)desk.release('owner dismissed');
  const f=desk.step(rest,1/60);assert(!f.failed,f.failedReason);
  if(f.contact){assert(f.sampleWitness.clear&&f.sampleWitness.bands.L.valid&&f.sampleWitness.bands.R.valid);held++;}
  const current=sample(f.pose);for(const [j,w] of current.entries())peak=Math.max(peak,dist(w,previous[j]));previous=current;
 }
 assert(held===15&&!desk.active);assert(peak<.020,'a waiting or withdrawing arm switched rest pose in one frame: '+peak);
 assert(previous.every((w,j)=>dist(w,visible[j])<1e-6),'return to the actual free wrist');
});

test('actual fixed Mature trial: sampled single arm, whole route and early retreat', {skip:!process.env.AQUA_VERIFY_MATURE_DESK&&'opt in to the private original Mature rig'},async()=>{
 const {createMotionEngine}=await import('../../motion-engine/index.mjs');
 const glb=fs.readFileSync(new URL('../../../.local/models/mature_milestones/r18_flow/aqua_mature_r18_flow.glb',import.meta.url)),sha=createHash('sha256').update(glb).digest('hex'),asset=parseGlbBrowser(glb);
 assert.equal(sha,matureDeskModelSha);assert.equal(prepareDeskCandidate(asset,sha),null);
 const engine=createMotionEngine({autoBlink:false});engine.setIntent({prompt:'idle',mood:'calm',spatialTarget:[0,0,0]});let base;for(let i=0;i<180;i++)base=engine.step(1/60);
 base={...base,blendShapes:{...base.blendShapes,blink:0,jawOpen:0}};
 for(const early of [false,true]){
  const desk=prepareDeskCandidate(asset,sha,{matureTrial:true});assert.equal(desk.profile,'mature_single_arm');assert.deepEqual(desk.sampleCounts,{L:1302,R:1292});
  assert.equal(desk.geometry.pieces.length,5);assert.deepEqual(desk.geometry.pieces[0].bounds,matureDeskTable);assert.equal(desk.geometry.groundY,0);
  assert.equal(desk.geometry.pieces.find(p=>p.id==='sled-0').bounds.zMin,.20590219011647426);assert.equal(desk.geometry.pieces.find(p=>p.id==='sled-1').bounds.zMin,.15926349179997284);
  assert(desk.start(base));let steps=0,holds=0,first=null,released=null,feet=null;
  while(desk.active&&steps<500){
   if(released===null&&(early?steps===89:holds===16)){desk.release('explicit interruption');released=steps;}
   const input=first!==null&&released===null&&steps-first>=4&&steps-first<10?{...base,blendShapes:{...base.blendShapes,blink:1,jawOpen:.65}}:base;
   const f=desk.step(input,1/60);assert(!f.failed);const w=f.sampleWitness;
   if(w?.feet){feet??=w.feet;assert.ok(['L','R'].every(s=>Math.abs(feet[s]-w.feet[s])<.001));}
   if(f.contact){assert.equal(released,null);first??=steps;holds++;
    assert(w.clear&&w.bands.R.valid&&!w.bands.L.valid);assert.equal(w.bands.L.near,0);
    assert.equal(w.bands.R.near,7);assert.ok(w.bands.R.span>=1/3&&w.bands.R.stabilityMarginMm>=0);assert.equal(w.bands.R.nearPoints.length,7);
   }
   steps++;
  }
  assert.equal(steps,early?178:398);assert.equal(holds,early?0:16);assert.equal(first,early?null:194);assert.equal(released,early?89:210);assert(!desk.active&&!desk.contact);
 }
});
