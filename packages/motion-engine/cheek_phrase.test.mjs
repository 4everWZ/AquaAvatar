import test from 'node:test';
import assert from 'node:assert/strict';
import {createCheekPhrase} from './cheek_phrase.mjs';
import {createEmbodiedTouch} from './embodied_touch.mjs';
import {createMotionEngine} from './index.mjs';
import {PluginHub} from '../engine/plugin_hub.mjs';
import {installContactMotionPolicy} from '../engine/contact_motion_policy.mjs';
import {regionalContact} from '../../plugins/motion/regional_contact.mjs';
const {acquire}=installContactMotionPolicy(new PluginHub(),[regionalContact],regionalContact.meta.id);
const ground=()=>({locomotion:'ground',rootVelocity:[0,0,0],footContacts:{L:{planted:true},R:{planted:true}},activityPose:{read:0,eat:0,nap:0,seated:0},gaze:{yaw:0,pitch:0},blendShapes:{eyeYaw:0,eyePitch:0}});
const hit=(side='R',extra={})=>({region:'face',side,gesture:'tap',...extra});
function step(p,n,owner=false,state=ground){const rows=[];for(let i=0;i<n;i++)rows.push(p.apply(state(),1/60,false,owner));return rows;}
test('reviewed right-side repeated physical bout starts once; first tap, other side, hover never borrow an arm',()=>{
 const p=createCheekPhrase();p.enable(['R'],acquire);p.offer(hit('R'),.7);assert.ok(step(p,12).every(f=>!f.cheekPhrase));p.offer(hit('L'),1);assert.ok(step(p,4).every(f=>!f.cheekPhrase));p.offer(hit('R',{gesture:'hover'}),1);assert.ok(step(p,4).every(f=>!f.cheekPhrase));
 for(let i=0;i<2;i++){p.offer(hit(),1);assert.ok(step(p,24).every(f=>!f.cheekPhrase));}p.offer(hit(),.7);
 const rows=step(p,150),phases=rows.filter(f=>f.cheekPhrase).map(f=>f.cheekPhrase.phase);
 assert.equal(phases[0],'notice');assert.equal(phases.filter((x,i)=>x==='approach'&&phases[i-1]!=='approach').length,1);
 const early=rows.find(f=>f.cheekPhrase?.phase==='notice'&&Math.abs(f.gaze.yaw)>.01);assert.ok(early&&early.cheekPhrase.weight===0);assert.equal(rows.at(-1).cheekPhrase,undefined);
});
test('owner requests use one continuous release and refuse late or other-arm events',()=>{
 const p=createCheekPhrase();p.enable(['R'],acquire);p.offer(hit('R',{gesture:'rub',dwellMs:400}),0);const before=step(p,67).at(-1);assert.ok(before.cheekPhrase.weight>.95);p.cancel();assert.ok(p.blocksActivity());
 const release=step(p,42,true);assert.ok(release[0].cheekPhrase.weight>.95);assert.equal(release.at(-1).cheekPhrase,undefined);assert.ok(!p.blocksActivity());p.offer(hit('R',{gesture:'rub',dwellMs:500,continuation:true}),1);assert.ok(step(p,40,true).every(f=>!f.cheekPhrase));
});
test('stand owner includes true double support; no arm request on held read or moving actor',()=>{
 const p=createCheekPhrase();p.enable(['R'],acquire);p.offer(hit('R',{gesture:'rub',dwellMs:500}),1);assert.ok(step(p,12,false,()=>({...ground(),activityPose:{read:1}})).every(f=>!f.cheekPhrase));p.enable(['R'],acquire);p.offer(hit('R',{gesture:'rub',dwellMs:500}),1);assert.ok(step(p,12,false,()=>({...ground(),rootVelocity:[.03,0,0]})).every(f=>!f.cheekPhrase));p.enable([]);p.offer(hit('R',{gesture:'rub',dwellMs:500}),1);assert.ok(step(p,20).every(f=>!f.cheekPhrase));
});

test('real owner cadence can recruit one hand from three same-region receipts, not mouse packet count; hard revoke has no resumed generation',()=>{
 for(const hz of [30,60,120]){
  const touch=createEmbodiedTouch();touch.enableCheekPhrase(['R'],acquire);
  let timeline=[],starts=0,previous=false;
  function frames(seconds){for(let i=0;i<Math.round(seconds*hz);i++){
   const frame=ground();touch.step(1/hz);touch.applyCheekPhrase(frame,1/hz,false,false);
   const running=!!frame.cheekPhrase;if(running&&!previous)starts++;previous=running;timeline.push(frame);
  }}
  function realTap(){touch.offer({region:'face',side:'R',gesture:'tap'});}
  realTap();frames(2.35);realTap();frames(2.35);
  assert.ok(timeline.every(f=>!f.cheekPhrase));
  // A receipt-denied native event has no call here; real platform host verifies that boundary.
  realTap();frames(1.20);
  assert.equal(starts,1);assert.ok(timeline.at(-1).cheekPhrase.weight>.9);
  touch.clear();frames(4);assert.equal(timeline.at(-1).cheekPhrase,undefined);
  realTap();frames(.4);assert.equal(starts,1);
 }
});

test('an immediate hard owner change keeps this physical tick but drops the actual previously presented face, free arm and gaze overlay',()=>{
 const e=createMotionEngine({autoBlink:false,restYaw:0}),twin=createMotionEngine({autoBlink:false,restYaw:0});
 for(const engine of [e,twin]){engine.setIntent({prompt:'idle',spatialTarget:[0,0,0]});engine.setCheekPhraseEnabled(engine===e?['R']:[],acquire);}
 let held=null,pre,comparison;
 for(let tick=0;tick<320;tick++){
   if(tick===170)for(const engine of [e,twin])assert.ok(engine.noteTouch('pet',{region:'face',side:'R',gesture:'rub',dwellMs:510,attentionOnly:true}));
   const a=e.step(1/60,w=>pre=w.before);comparison=twin.step(1/60);
   if(a.cheekPhrase?.phase==='hold'){held=a;break;}
 }
 assert.ok(held?.cheekPhrase?.weight>.98);
 assert.ok(Math.abs(held.headRoll-pre.headRoll)>.02);
 const clock=held.timestampMs; e.clearTouch({hard:true});
 const now=e.getState().frame;assert.equal(now.timestampMs,clock);assert.deepEqual(now.rootPosition,held.rootPosition);
 assert.deepEqual(now.footContacts,held.footContacts);assert.equal(now.tactile,undefined);assert.equal(now.cheekPhrase,undefined);
 for(const k of ['headYaw','headPitch','headRoll','chestYaw','chestPitch','armPitchL','armPitchR','shoulderYawL','shoulderYawR'])assert.equal(now[k],pre[k]);
 assert.equal(now.gaze.yaw,comparison.gaze.yaw);assert.equal(now.blendShapes.eyeYaw,comparison.blendShapes.eyeYaw);
 assert.ok(held.cheekPhrase.weight>.98,'the already submitted frame is not mutated');
 e.clearTouch({hard:true});assert.equal(e.getState().frame,now);
 e.relocate([.3,0,-.2]);const moved=e.getState().frame;e.clearTouch({hard:true});assert.equal(e.getState().frame,moved);
});
