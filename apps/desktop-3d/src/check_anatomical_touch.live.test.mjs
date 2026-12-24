import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readingBookFrame,readMeasurementDelta,readingOwnershipGate,readingStable,standingReadSupported,withoutAnatomicalOverlay,reactionTiming} from './check_anatomical_touch.mjs';
import {createActivityProps} from '../../../packages/aqua-avatar-runtime/src/activity_props.mjs';
const a={hands:[[-.1,.5,.2],[.1,.5,.2]],seat:[0,.2,0],pelvis:[0,.2,0],forward:[0,0,1],scale:.35};
function sample(b){return {...b,book:readingBookFrame(b,1)}}
test('book relative measurement uses actual draw spine and retains common world motion',()=>{
 let last=null,current=null,draws=0;
 const gl=new Proxy({createBuffer:()=>({}),createVertexArray:()=>({}),uniformMatrix4fv:(_loc,_t,m)=>{current=[...m]},drawArrays:()=>{last=current;++draws}}, {get:(o,k)=>o[k]??(()=>{})});
 const props=createActivityProps(gl,{});props.draw({...a,seatRadius:[.1,.1]},{seated:1,read:1,eat:0});props.dispose();
 const frame=readingBookFrame(a,1);assert.equal(draws,11);
 assert.ok(Math.hypot(...frame.spine.map((x,i)=>x-last[12+i]))<1e-7);
 assert.ok(Math.abs(frame.width-Math.hypot(...last.slice(0,3))/.052)<1e-7);
 const b={...a,hands:a.hands.map(([x,y,z])=>[x+.006,y,z])};
 const zero=readMeasurementDelta(sample(a),sample(a)),d=readMeasurementDelta(sample(a),sample(b));
 assert.ok(d.hand>5.9&&d.bookSpine>5.9&&d.bookLocal<.001);
 assert.deepEqual(readingOwnershipGate({control:zero,actual:d,samePhase:zero}),{control:true,actual:false,samePhase:true});
 assert.deepEqual(readingOwnershipGate({control:d,actual:zero,samePhase:null}),{control:false,actual:true,samePhase:false});
});
test('stable read and same-step overlay refuse stale or changed channels',()=>{
 const base={locomotion:'ground',rootVelocity:[0,0,0],activityPose:{read:.999,seated:0,nap:0,eat:0},footContacts:{L:{planted:true,x:-.062,y:0,z:0},R:{planted:true,x:.062,y:0,z:0}},timestampMs:12,headYaw:.1,armPitchL:.2,tactile:{region:'sleeve',amount:.4,shelter:0}};
 assert.equal(readingStable({...base,tactile:null}),true);
 assert.equal(readingStable({...base,tactile:null,activityPose:{read:.995,seated:.982}}),false);
 assert.equal(standingReadSupported({...base,matureFloorRest:{version:'fake'}}),false);
 assert.equal(standingReadSupported({...base,footContacts:{...base.footContacts,L:{...base.footContacts.L,planted:false}}}),false);
 assert.equal(standingReadSupported({...base,footContacts:{...base.footContacts,R:{...base.footContacts.R,y:.015}}}),false);
 assert.equal(standingReadSupported({...base,rootVelocity:[.06,0,0]}),false);
 const w={timestampMs:12,before:{headYaw:0,armPitchL:0},after:{headYaw:.1,armPitchL:.2,tactile:base.tactile}};
 const q=withoutAnatomicalOverlay(base,w);assert.equal(q.headYaw,0);assert.equal(q.armPitchL,0);assert.equal(q.tactile,undefined);assert.equal(base.armPitchL,.2);
 assert.equal(withoutAnatomicalOverlay(base,{...w,timestampMs:11}),null);
 assert.equal(withoutAnatomicalOverlay({...base,armPitchL:.3},w),null);
});
test('release preview is distinct from delayed semantic receipt and actual tactile draw',()=>{
 const es=[{kind:'reflect',at:101},{kind:'preview',at:102},{kind:'attempt',at:641},{kind:'receipt',at:645,accepted:true},{kind:'actuator',at:646}];
 const t=reactionTiming(100,es,{at:650},{at:657},{at:108},500);
 assert.equal(t.ok,true);assert.equal(t.expectedArbitrationMs,540);assert.equal(t.previewDrawMs,8);assert.equal(t.attemptMs,541);assert.equal(t.tactileFirstDrawMs,550);
 assert.equal(reactionTiming(100,es,{at:643},{at:650},null,500).ok,false);
 assert.equal(reactionTiming(100,es.filter(e=>e.kind!=='receipt'),{at:650},null,null,500).ok,false);
});

test('all lazy anatomical witnesses are staged as JS in the native WebView',()=>{
 const entry=new URL('./check_anatomical_touch.mjs',import.meta.url),repo=new URL('../../../',entry);
 const stage=readFileSync(new URL('../src-tauri/build.rs',entry),'utf8');
 for(const match of readFileSync(entry,'utf8').matchAll(/\bimport\(\s*(['"])(\.{1,2}\/[^'"]+)\1\s*\)/g)){
   const name=relative(fileURLToPath(repo),fileURLToPath(new URL(match[2],entry))).split(sep).join('/');
   assert.ok(stage.includes(JSON.stringify(name)),'not in native embedded module list: '+name);
 }
});
