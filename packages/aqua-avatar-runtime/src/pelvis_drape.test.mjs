import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';
import {measurePelvisDrape,restorePelvisDrape} from './pelvis_drape.mjs';
import {matrixTRS} from './pose_math.mjs';
import {parseGlbBrowser} from './preview_gl.mjs';
import {getGroundNeutralFootCalibration, getWalkingDrapeNeutralFeet, getWalkingDrapeReadiness} from './pose_rotations.mjs';
import {createMotionEngine} from '../../motion-engine/index.mjs';

test('a shared pelvis-space seam can transfer only after every actual root agrees',()=>{
 const hip=new Float32Array(16);matrixTRS(hip,[.3,.4,-.6],[0,Math.SQRT1_2,0,Math.SQRT1_2],[1,1,1]);
 const roots=new Map([[1,{local:[-.04,-.2,.02],q:[0,0,0,1],scale:[1,1,1]}],
                      [2,{local:[.05,-.18,.025],q:[0,0,0,1],scale:[1,1,1]}]]);
 const w=[hip,new Float32Array(16),new Float32Array(16)];for(const [i,r] of roots)restorePelvisDrape(w[i],hip,r);
 assert.ok(measurePelvisDrape(roots,w,0).ready);
 w[2][12]+=.0004;
 const v=measurePelvisDrape(roots,w,0);assert.equal(v.ready,false);assert.ok(v.maxTranslationM>.00038);
 assert.equal(measurePelvisDrape(new Map(),w,0).ready,false);
});

const dir=process.env.AQUA_REVIEW_MODELS;
test('actual Q anchors retain a common hanging neutral at five headings; Mature is not rebound',
 {skip:dir?false:'set AQUA_REVIEW_MODELS to the reviewed private models directory'},()=>{
 const neutral=createMotionEngine().step(1/60);
 for(const form of ['chibi','mature']){
  const {nodes}=parseGlbBrowser(fs.readFileSync(path.join(dir,form+'.glb')));
  const cal=getGroundNeutralFootCalibration(nodes);
  assert.ok(cal.scale>0&&cal.pivot.length===2,form);
  for(const yaw of [0,Math.PI/4,Math.PI/2,-Math.PI/2,Math.PI]){
   const base={...neutral,locomotion:'ground',rootYaw:yaw,rootPosition:[0,0,0],activityPose:{seated:0},groundedGait:null};
   const targets=getWalkingDrapeNeutralFeet(nodes,base);
   if(form==='mature'){assert.equal(targets,null);continue;}
   const contacts=Object.fromEntries(['L','R'].map(k=>[k,{...targets[k],planted:true}]));
   const v=getWalkingDrapeReadiness(nodes,{...base,footContacts:contacts});
   assert.equal(v.rootCount,14);assert.ok(v.ready,JSON.stringify([form,yaw,v]));
  }
 }
});
