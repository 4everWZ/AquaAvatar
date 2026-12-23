import test from 'node:test';
import assert from 'node:assert/strict';
import {createOwnedForearmFlow,createOwnedForearmFlowAsync} from './owned_forearm_flow.mjs';

const asset={nodes:[],skins:[]},other={nodes:[],skins:[]};
const p={locomotion:'ground',rootYaw:0,rootVelocity:[0,0,0],activityPose:{seated:0,read:0,nap:0,eat:0}};
const target={id:1,table:{xMin:-.2,xMax:.2,y:.5,zMin:.15,zMax:.3,thickness:.025}};
const input={asset,basePose:p,dt:1/60,authorized:true,begin:1,target,geometryEpoch:1,meshEpoch:1,grantGeneration:1};
const fresh=()=>createOwnedForearmFlow(asset,{validatePose(){throw Error('invalid input may not reach actual validation');}});
function noRequest(r){
 assert.equal(r.mayWitness,false);assert.equal(r.contact,false);assert(!r.pose?.ownedForearmSupport);assert(!r.pose?.ownedForearmEgress);
}
test('explicit fresh start and current authorization required',()=>{
 const f=fresh();noRequest(f.step({...input,begin:undefined}));
 const a=f.step({...input,authorized:false});noRequest(a);assert.equal(a.reason,'not admitted');
 const b=f.step(input);noRequest(b);assert.equal(b.phase,'idle'); // consumed request, no automatic revival
});
test('malformed target or generation cannot be adopted',()=>{
 for(const change of [{target:{id:1,table:{...target.table,xMax:NaN}}},{meshEpoch:-1},{grantGeneration:undefined},{dt:Infinity}]){
   const r=fresh().step({...input,...change});noRequest(r);assert.equal(r.reason,'not admitted');
 }
});
test('a foreign asset invalidates the old rig, and another activity wins',()=>{
 const f=fresh();const a=f.step({...input,asset:other});noRequest(a);assert.equal(a.phase,'rebind-required');
 const b=f.step({...input,basePose:{...p,activityPose:{read:1}}});noRequest(b);assert.equal(b.phase,'released-conflicting-activity');
});
test('unsupported rig fails closed before model/geometry computation',()=>{
 const r=fresh().step(input);noRequest(r);assert.equal(r.reason,'unsupported rig');
});
test('missing pose and missing physical validator cannot emit support',()=>{
 noRequest(fresh().step({...input,basePose:null}));
 assert.throws(()=>createOwnedForearmFlow(asset,{}),/validator required/);
});

const candidateContext={...input,frameId:1,stamp:100,now:100,surfaceLayers:3};
test('a late receipt before a request cannot create progress',()=>{
 const f=createOwnedForearmFlowAsync(asset);
 const r=f.settle({proposalId:1,frameId:1,safe:true},candidateContext);
 assert.equal(r.status,'ignored');assert.equal(f.state.near,0);assert.equal(f.state.targetId,null);
});
test('missing, aged or unlayered candidate observations fail before planning',()=>{
 for(const change of [{asset:undefined},{now:151},{frameId:undefined},{surfaceLayers:2}]){
  const f=createOwnedForearmFlowAsync(asset),r=f.propose({...candidateContext,...change});
  assert.equal(r.status,'cancelled');assert(!r.proposal);assert.equal(f.state.near,0);
 }
});
test('unknown rig endpoint does not let async acknowledgement bypass admission',()=>{
 const f=createOwnedForearmFlowAsync(asset),r=f.propose(candidateContext);
 assert.equal(r.status,'settled');assert.equal(r.frame.reason,'unsupported rig');assert.equal(r.frame.contact,false);
 assert.equal(f.settle({proposalId:1},candidateContext).status,'ignored');
});
