import test from 'node:test';
import assert from 'node:assert/strict';
import {createCaudalElasticity,makeCaudalWarp} from './caudal_elastic.mjs';
import {createClothDynamics,ownedClothProfile} from './cloth_dynamics.mjs';

const limit={length:.46,span:[.18,.16],thickness:.08,segments:6};
const sample={dt:1/60,shaftCenters:Array.from({length:6},(_,i)=>[0,.35-i*.05,0]),leafCenters:[[-.12,.03,0],[.12,.03,0]],grounded:true,contactVerified:true,contactY:[.035,.035]};
test('stationary tail never invents movement; a negative-x touch bends that leaf and dies away',()=>{
  const soft=createCaudalElasticity(limit);
  let v;for(let k=0;k<120;k++)v=soft.step(sample);
  assert.ok(v.shaft.every(x=>x===0));assert.ok(v.leaves.every(l=>!l.span&&!l.compression&&!l.chord));
  assert.equal(soft.touch('unknown',1),false);assert.equal(soft.touch('negative-x',.65),true);
  let peak=0;for(let k=0;k<36;k++){
    v=soft.step(sample);peak=Math.max(peak,Math.abs(v.leaves[0].span));assert.deepEqual(v.leaves[1],{compression:0,span:0,chord:0});
  }
  assert.ok(peak>.0005&&peak<.08*.06);
  for(let k=0;k<180;k++)v=soft.step(sample);
  assert.ok(Math.abs(v.leaves[0].span)<peak/1000);
  soft.reset();assert.ok(soft.step(sample).leaves.every(l=>l.span===0));
});
test('each leaf bears its own confirmed floor load; open air and the waist stay unchanged',()=>{
 const soft=createCaudalElasticity(limit);let v;for(let k=0;k<210;k++)v=soft.step({...sample,contactY:[.001,.03]});
 assert.ok(v.leaves[0].compression>.05);assert.equal(v.leaves[1].compression,0);
 const w=makeCaudalWarp(v,{center:[0,.03,0],yaw:0,span:limit.span,chord:.16,grounded:true});
 const a=[-.17,.01325,.013], b=[.14,.01325,.013], hip=[0,.4,.001];
 assert.ok(w(a,1)[1]>=0);assert.ok(Math.abs(w(a,1)[0]-a[0])>.0002);
 assert.ok(Math.abs(w(a,1)[1]-w.warpY(...a,1))<1e-10);
 assert.ok(Math.abs(w(b,1)[0]-b[0])<1e-8);assert.ok(w(hip,0).every((x,k)=>Math.abs(x-hip[k])<1e-8));
 for(let k=0;k<240;k++)v=soft.step({...sample,grounded:false});assert.ok(v.leaves[0].compression<.0001);
});
test('a ring pins the waist and moves its free edge after accelerations; rendering owns no clock',()=>{
 const M=(x,y,z)=>[1,0,0,0,0,1,0,0,0,0,1,0,x,y,z,1];
 const nodes=[{name:'hips',parent:-1},{name:'DS_skirt_1_01',parent:0},{name:'DS_skirt_1_02',parent:1}];
 const cloth=createClothDynamics(nodes,[M(0,.85,0),M(.12,.80,.02),M(.16,.70,.05)],0,Array(3).fill([0,0,0,1]),p=>p.rootPosition);
 let pose,frame;const advance=(x,dt=1/60)=>{pose={rootPosition:[x,0,0],rootYaw:0,footContacts:{},activityPose:{}};frame=cloth.apply(pose,dt);return frame.clothKinematic};
 for(let i=0;i<40;i++)advance(0);let q=advance(0);assert.equal(q[1],undefined);assert.deepEqual(q[2].angles,[0,0]);assert.equal(ownedClothProfile(q,[]),null);
 assert.equal(ownedClothProfile(q,nodes),q);let peak=0;
 for(let i=0;i<23;i++){q=advance(-.05*(i/22)**2);peak=Math.max(peak,Math.abs(q[2].angles[0]),Math.abs(q[2].angles[1]));}
 assert.ok(peak>.0001);assert.equal(cloth.apply(pose,1/60),frame);
 for(let i=0;i<360;i++)q=advance(-.05);assert.deepEqual(q[2].angles,[0,0]);
});
