import test from 'node:test';
import assert from 'node:assert/strict';
import {createFloorSquatReviewController,floorSquatChart} from './floor_squat.mjs';
const raw={locomotion:'ground',rootPosition:[0,0,0],rootVelocity:[0,0,0],rootYaw:0,footContacts:{L:{x:-.062,y:0,z:0,planted:true},R:{x:.062,y:0,z:0,planted:true}},activityPose:{seated:1,read:0,eat:0,nap:0}};
const bind={pelvisDrape:new Map(Array.from({length:14},(_,i)=>[i,{}])),legs:{L:{lengths:[.1244,.19665],positions:[[0,0,0],[0,0,0],[-.0743,.08,-.0115]]},R:{lengths:[.1244,.19665],positions:[[0,0,0],[0,0,0],[.0743,.08,-.0115]]}},legPivot:[0,.4224,0]};
test('no implicit owner, valid Q expands feet separately, releases before existing activity',()=>{
 const controller=createFloorSquatReviewController();
 assert.equal(controller.step(raw,1/60).pose,raw);
 let seen=[false,false],held;
 for(let i=0;i<100;i++){
  const r=controller.step(raw,1/60,{admitted:true,requested:true});assert.equal(r.failed,false);
  const c=floorSquatChart(bind,r.pose);assert.ok(c);
  assert.ok(!(c.lift[0]>.0001&&c.lift[1]>.0001));
  for(let j=0;j<2;j++)if(c.lift[j]>.0001)seen[j]=true;
  if(c.lower>0)assert.ok(c.extent.every(x=>x===1));
  held=r;
 }
 assert.deepEqual(seen,[true,true]);assert.equal(held.held,true);
 assert.equal(held.pose.activityPose.seated,1);
 const other={...bind,pelvisDrape:new Map()};assert.equal(floorSquatChart(other,held.pose),null);
 assert.equal(floorSquatChart(bind,{...held.pose,activityPose:{...held.pose.activityPose,read:.2}}),null);
 assert.equal(floorSquatChart(bind,{...held.pose,locomotion:'air'}),null);
 assert.equal(floorSquatChart(bind,{...held.pose,rootYaw:.1}),null);
 assert.equal(floorSquatChart(bind,{...held.pose,footContacts:{...held.pose.footContacts,L:{...held.pose.footContacts.L,z:.01}}}),null);
 assert.equal(controller.step({...raw,activityPose:{...raw.activityPose,read:.2}},1/60,{admitted:true,requested:false}).pose,null);
 let release;
 for(let i=0;i<100;i++){const r=controller.step(raw,1/60,{admitted:true});if(r.released)release=r;}
 assert.ok(release);assert.equal(release.pose.floorSquatReview,undefined);assert.equal(release.pose.activityPose.seated,0);
 assert.equal(controller.state().active,false);
 assert.equal(controller.step({...raw,activityPose:{...raw.activityPose,read:1}},1/60).failed,false);
});
test('clock gap is bounded, active withdrawal cannot be silently revoked',()=>{
 const c=createFloorSquatReviewController(),r=c.step(raw,2,{admitted:true,requested:true});
 assert.equal(r.time,.1);assert.equal(c.step(raw,1/60).pose,null);assert.equal(c.state().active,true);
 c.reset();assert.equal(c.state().active,false);
});
