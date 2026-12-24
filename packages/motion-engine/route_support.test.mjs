import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';
import {createMotionEngine} from './index.mjs';
import {getGroundNeutralFootCalibration,getWalkingDrapeReadiness} from '../aqua-avatar-runtime/src/pose_rotations.mjs';
import {parseGlbBrowser} from '../aqua-avatar-runtime/src/preview_gl.mjs';

const dir=process.env.AQUA_REVIEW_MODELS,dt=1/60;
const opt={skip:dir?false:'set AQUA_REVIEW_MODELS to run real policy / rig contact controls'};
function init(form,selectWitness){
 const asset=parseGlbBrowser(fs.readFileSync(path.join(dir,form+'.glb')));
 const cal=getGroundNeutralFootCalibration(asset.nodes);
 const weights=JSON.parse(fs.readFileSync(path.join(dir,'navigation-policy.json'),'utf8'));
 const e=createMotionEngine({navigationWeights:weights,autoBlink:false,routeSupportEnabled:true,restYaw:0,horizontalNavigationLimit:64});
 const witness=selectWitness??(form==='chibi'?p=>getWalkingDrapeReadiness(asset.nodes,p).ready:undefined);
 assert.equal(e.setRouteSupportFeet(cal,witness),true);
 e.relocate([0,0,0]);e.setIntent({prompt:'idle',spatialTarget:[0,0,0]});
 for(let i=0;i<100;i++)e.step(dt);
 return e;
}
const go=(e,x)=>e.setIntent({prompt:'慢慢走去看看',urgency:.35,mood:'curious',spatialTarget:[x,0,0]});
for(const [form,x] of [['chibi',.61],['mature',-.80]]){
 test(form+' transfers support before travel and keeps the actual arrival heading',opt,()=>{
  const e=init(form);go(e,x);let lift,move,settled,parkYaw;
  for(let t=0;t<540;t++){
   const p=e.step(dt);
   if(lift==null&&['L','R'].some(k=>!p.footContacts[k].planted&&p.footContacts[k].y>.003))lift=t;
   if(move==null&&Math.abs(p.rootPosition[0])>.002)move=t;
   if(p.routeSupport?.settled&&settled==null){settled=t;parkYaw=p.rootYaw;assert.ok(['L','R'].every(k=>p.footContacts[k].planted));assert.ok(Math.abs(p.rootPosition[0]-x)<.002);}
   if(settled!=null)assert.ok(Math.abs(p.rootYaw-parkYaw)<.025);
  }
  assert.ok(lift<move&&move<settled);assert.ok(Math.sign(parkYaw)===Math.sign(x)&&Math.abs(parkYaw)>1.3);
 });
}
test('a missing final seam witness cannot become a seated or arrived receipt',opt,()=>{
 const e=init('chibi',()=>false);go(e,.61);let failed=null;
 for(let t=0;t<610;t++){const p=e.step(dt);assert.notEqual(p.routeSupport?.settled,true);if(p.routeSupport?.failed){failed=p.routeSupport.failure;break;}}
 assert.match(failed,/timeout/);
});

test('a shoe rocker is re-bound to this real calibrated form and drops all phase history on reset, relocation, and invalidation',opt,()=>{
 const asset=parseGlbBrowser(fs.readFileSync(path.join(dir,'mature.glb')));
 const cal=getGroundNeutralFootCalibration(asset.nodes),e=createMotionEngine({autoBlink:false,routeSupportEnabled:true});
 let owners=0,seen=0;const binding=()=>{const owner=++owners;return {before(){},after(p){seen=owner;return p}}};
 assert.equal(e.setRouteSupportFeet(cal,undefined,false,binding),true);e.step(dt);assert.equal(seen,1);
 e.reset();e.step(dt);assert.equal(seen,2);e.relocate([0,0,0]);e.step(dt);assert.equal(seen,3);
 assert.equal(e.setRouteSupportFeet(null),false);seen=0;e.step(dt);assert.equal(seen,0);
 assert.equal(e.setRouteSupportFeet(cal),true);e.step(dt);assert.equal(seen,0);
});
