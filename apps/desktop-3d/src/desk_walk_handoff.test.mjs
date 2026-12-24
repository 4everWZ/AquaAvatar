import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';
import {parseGlbBrowser} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {getGroundNeutralFootCalibration} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
const dir=process.env.AQUA_REVIEW_MODELS,actual={skip:dir?false:'needs the actual reviewed combined Q model and policy'},dt=1/60,sides=['L','R'];

// The real combined Q table is built in the front-facing local frame. Its
// owner must not conjure it behind a character who just finished a walk.
test('after an actual sideward walk only an explicit turn can hand the real Q rig and planted feet to its table',actual,async()=>{
  const {prepareDeskCandidate,combinedDeskModelSha}=await import('../../../packages/aqua-avatar-runtime/src/desk_candidate.mjs');
  const {getWalkingDrapeReadiness}=await import('../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs');
  const {createDeskApproach}=await import('./desk_ticket_bridge.mjs');
  const {createHash}=await import('node:crypto');
  const bytes=fs.readFileSync(path.join(dir,'chibi.glb')),a=parseGlbBrowser(bytes);
  const sha=createHash('sha256').update(bytes).digest('hex');assert.equal(sha,combinedDeskModelSha);
  const desk=prepareDeskCandidate(a,sha,{combinedTrial:true});
  const e=createMotionEngine({navigationWeights:JSON.parse(fs.readFileSync(path.join(dir,'navigation-policy.json'))),
    autoBlink:false,routeSupportEnabled:true,restYaw:0,horizontalNavigationLimit:64});
  e.setRouteSupportFeet(getGroundNeutralFootCalibration(a.nodes),p=>getWalkingDrapeReadiness(a.nodes,p).ready);
  e.relocate([0,0,0]);e.setIntent({prompt:'idle',spatialTarget:[0,0,0]});let p;
  for(let i=0;i<90;i++)p=e.step(dt);
  e.setIntent({prompt:'慢慢走去看看',spatialTarget:[.61,0,0],urgency:.35,mood:'curious'});
  for(let i=0;i<600;i++){p=e.step(dt);if(p.routeSupport?.settled)break;}
  assert.ok(p.rootYaw>1.35);assert.equal(desk.start(p),false);
  e.setIntent({prompt:'idle',spatialTarget:[...p.rootPosition]});let t=0,offered=0;
  const c=createDeskApproach({snapshot:()=>({owner:desk,model:1,gesture:0,eligible:true,pose:p}),
    face:y=>e.requestRestFacing(y),abort:()=>e.cancelRestFacing(),offer:()=>{offered++;assert.equal(desk.start(p),true);},now:()=>t});
  assert.equal(c.request(),'turning');
  for(let i=0;i<380&&c.pending;i++){p=e.step(dt);t+=1000*dt;c.advance();}
  assert.equal(offered,1);assert.equal(p.routeSupport.handoffReady,true);
  assert.ok(Math.abs(p.rootYaw)<.075&&sides.every(s=>p.footContacts[s].planted));
  let held=0;
  for(let i=0;i<800&&desk.active;i++){
    const f=desk.step(e.step(dt),dt,true);assert.notEqual(f.failed,true);
    if(f.contact){assert.ok(f.sampleWitness.clear&&sides.every(s=>f.sampleWitness.bands[s].valid));if(++held===8)desk.release('test complete');}
  }
  assert.ok(held>=8);assert.equal(desk.active,false);assert.equal(offered,1);
});
