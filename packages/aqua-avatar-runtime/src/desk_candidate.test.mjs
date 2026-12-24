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
