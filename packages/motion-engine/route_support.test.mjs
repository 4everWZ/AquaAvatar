import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import path from 'node:path';
import {createMotionEngine} from './index.mjs';
import {createRouteSupport} from './route_support.mjs';
import {createConstraintsLayer} from './constraints.mjs';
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

// Ordinary rest can be blocked by a sub-stride planted yaw residual after the
// actual root returns to zero. Reconstruct the measured footprint with the
// ordinary constraint initializer, not a substitute floor pose.
test('same-heading rest has one real calibrated replant, not face no-op or planted slide',()=>{
 const c=createConstraintsLayer(),q=new Float32Array(createMotionEngine().getState().q),v=new Float32Array(q.length),r=createRouteSupport();
 const w=.062,cal={half:w,scale:(.0568156056+.0846570954)/(2*w),pivot:[.0031356192,-.0000014104],ankleL:[-.0846570954,.0020605323],ankleR:[.0568156056,.0020604066]};
 assert(r.setFeet(cal));c.reset(0,0,.019215116277337078);q[0]=q[1]=q[2]=q[3]=0;
 const nav=()=>({source:'neural',rootVelX:0,rootVelZ:0,rootVelY:0,yawRate:0,flightOverlap:0,strideTrigger:.053,swingDuration:.24,footLift:.024});
 let f=c.apply(q,v,0,0,0,dt,false,{navigation:nav(),navHeight:0,restYaw:0});const orig=f.footContacts.L;assert(Math.abs(orig.z-.001191263899489846)<1e-10);
 for(let i=0;i<20;i++)f=c.apply(q,v,i*dt,0,0,dt,false,{navigation:nav(),navHeight:0,restYaw:0});assert.equal(f.footContacts.L.z,orig.z);
 assert(r.face(0,f));assert.equal(r.begin({frame:f,target:[0,0,0],nav:nav(),eligible:true,walking:false,dt,yawRate:0}),null);assert(r.prepareRest(f));assert(!r.prepareRest(f));
 const moved=new Set();let settled=false;
 for(let i=0;i<120;i++){
  const prior=f,n=nav(),d=r.begin({frame:f,target:[0,0,0],nav:n,eligible:true,walking:false,dt,yawRate:v[3]});
  const next=c.apply(q,v,i*dt,0,0,dt,false,{navigation:n,navHeight:0,restYaw:d?.parkYaw??0,routeSupport:d});f=r.finish(next,[0,0,0],v[3],d);
  const swing=['L','R'].filter(k=>!f.footContacts[k].planted);assert(swing.length<=1);swing.forEach(k=>moved.add(k));assert(Math.hypot(f.rootPosition[0],f.rootPosition[2])<1e-10);assert(Math.abs(f.rootYaw)<1e-8);
  for(const k of ['L','R'])if(f.footContacts[k].planted&&prior.footContacts[k].planted)assert.deepEqual(f.footContacts[k],prior.footContacts[k]);
  if(f.routeSupport?.settled){settled=true;break;}
 }
 assert(settled&&moved.has('L')&&moved.has('R'));assert(Math.abs(f.footContacts.L.z)<1e-8&&Math.abs(f.footContacts.R.z)<1e-8);
});

test('a new aligned route supersedes a cancelled rest replant without releasing a second foot',()=>{
 const c=createConstraintsLayer(),q=new Float32Array(createMotionEngine().getState().q),v=new Float32Array(q.length),r=createRouteSupport();
 const w=.062,cal={half:w,scale:1.1986918266742461,pivot:[0,.005375847686],ankleL:[-.074318878353,-.011521552689],ankleR:[.074318908155,-.011521463282]};
 assert(r.setFeet(cal));c.reset(0,0,.292433083);q[0]=q[1]=q[2]=q[3]=0;
 const nav=()=>({source:'neural',rootVelX:0,rootVelZ:0,rootVelY:0,yawRate:0,flightOverlap:0,strideTrigger:.053,swingDuration:.24,footLift:.024});
 let f=c.apply(q,v,0,0,0,dt,false,{navigation:nav(),navHeight:0,restYaw:0});
 assert(r.prepareRest(f));
 let n=nav(),d=r.begin({frame:f,target:[0,0,0],nav:n,eligible:true,walking:false,dt,yawRate:0});
 f=r.finish(c.apply(q,v,0,n.rootVelX,n.rootVelZ,dt,false,{navigation:n,navHeight:0,restYaw:d?.parkYaw??0,routeSupport:d}),[0,0,0],v[3],d);
 assert.equal(['L','R'].filter(k=>!f.footContacts[k].planted).length,1);
 assert(r.cancelRest());
 const target=[0,0,.31];let travelled=false;
 for(let i=0;i<100;i++){
    n=nav();n.rootVelZ=.35;
    d=r.begin({frame:f,target,nav:n,eligible:true,walking:true,dt,yawRate:v[3]});
    const prior=f;f=r.finish(c.apply(q,v,i*dt,n.rootVelX,n.rootVelZ,dt,false,{navigation:n,navHeight:0,restYaw:d?.parkYaw??0,routeSupport:d}),target,v[3],d);
    assert(['L','R'].filter(k=>!f.footContacts[k].planted).length<=1);
    for(const k of ['L','R'])if(prior.footContacts[k].planted&&f.footContacts[k].planted)assert.deepEqual(f.footContacts[k],prior.footContacts[k]);
    if(d.phase==='travel'&&f.rootPosition[2]>.0001){travelled=true;break;}
 }
 assert(travelled);
});
