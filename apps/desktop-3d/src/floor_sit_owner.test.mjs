import test from 'node:test';
import assert from 'node:assert/strict';
import {createFloorSitOwner} from './floor_sit_owner.mjs';
function stub(){
 let t=0;return {state:()=>({active:t>0,held:t>=2}),reset(){t=0;},step(p,d,{admitted,requested}){
  if(!admitted)return {failed:true};
  const before=t;t=Math.min(2,Math.max(0,t+(requested?1:-1)));
  return {pose:{...p,t},released:before>0&&!t};}};}
const p={activityPose:{seated:0}},old={activityPose:{seated:1}};
test('an unbound form is untouched; a real floor can enter only after the old seat clears',()=>{
 const o=createFloorSitOwner({controller:stub});assert.equal(o.request(),false);assert.equal(o.sample(p,.01),p);
 o.bind(()=>true);assert.equal(o.request(),true);assert.equal(o.sample(old,.01),old);assert.equal(o.state().active,false);
 assert.equal(o.sample(p,.01).t,1);assert.equal(o.sample(p,.01).t,2);o.reset();
});
test('support must rise before releasing to the next action; revocation cancels waiting',async()=>{
 const o=createFloorSitOwner({controller:stub});o.bind(()=>true);o.request();o.sample(p,1);o.sample(p,1);
 let done=null;const first=o.release().then(v=>done=v);assert.equal(o.request(),false);assert.equal(o.sample(p,1).t,1);
 await Promise.resolve();assert.equal(done,null);assert.equal(o.sample(p,1).t,0);await first;assert.equal(done,true);
 o.request();o.sample(p,1);const stale=o.release();o.reset();assert.equal(await stale,false);
});

test('switching to a different floor controller invalidates an old release before the next body is sampled',async()=>{
 const o=createFloorSitOwner({controller:stub});o.bind(()=>true);o.request();o.sample(p,.01);const oldRelease=o.release();
 o.bind(()=>true,{makeController:()=>{const c=stub();return {...c,state:()=>({...c.state(),kind:'mature'})};},releaseMs:6000});
 assert.equal(await oldRelease,false);assert.equal(o.state().kind,'mature');assert.equal(o.claimed(),false);
 o.request();assert.equal(o.sample(p,.01).t,1);const leave=o.release();o.sample(p,.01);assert.equal(await leave,true);
 o.bind(null);assert.equal(o.state().kind,undefined);assert.equal(o.request(),false);
});
