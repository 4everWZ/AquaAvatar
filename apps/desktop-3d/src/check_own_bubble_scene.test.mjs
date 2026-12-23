import {test} from 'node:test';import assert from 'node:assert/strict';
import {createBubbleLeanScene} from './check_own_bubble_scene.mjs';
globalThis.innerWidth=320;globalThis.innerHeight=480;globalThis.devicePixelRatio=1.25;
function fixture(){
 let listener,opened=false,placed=false,session=null,armed=false,shifted=false,attempt=0,observed=0;
 const calls=[];
 const snapshot=()=>({attempt,session,version:3,generation:4,viewportWidthDip:320,viewportHeightDip:480,dpi:120,topDip:[70,250,170],observedMs:++observed,validForMs:250,hardRemainingMs:11000});
 const reply=(id,detail)=>listener({payload:{id,ok:true,detail}});
 const h={events:{listen:async(_,f)=>{listener=f;return()=>{listener=null;};},emitTo:async(_,event,{id,op})=>{
  calls.push(op);assert.equal(event,'aqua:edge-consent-step');
  if(op==='allow'){session=1;reply(id,session);}else if(op==='lean'){armed=placed&&!shifted;reply(id,armed?'armed':'unavailable');}
  else if(op==='close'){opened=false;session=null;reply(id,'closing');}else reply(id,'off');
 }},openBubble:async()=>{opened=true;placed=shifted=false;reply(0,'ready');},
 canvas:()=>({getBoundingClientRect:()=>({left:0,top:0,width:320,height:480})}),
 invoke:async(cmd,{req}={})=>{if(cmd==='desktop_status')return{bubbleEdge:{session,phase:'still'}};if(cmd==='window_location')return{stable:true};
  calls.push(req.op);if(req.op==='verify_bubble_absent')return{bubbleAbsent:!opened,destroyed:!opened};
  if(req.op==='lean_fixture'){if(req.shift)shifted=true;else placed=true;return{};}
  if(req.op==='take_lean'){if(!armed)return{};armed=false;attempt++;return{leanSnapshot:snapshot()};}
  if(req.op==='sample_lean')return shifted||!opened?{}:{leanSnapshot:snapshot()};
  if(req.op==='end_lean'||req.op==='end_clearance')return{};
  throw Error(req.op);
 }};
 return{h,calls};
}
test('real UI seam sequence, admitted geometry, moved but not absent, close verified',async()=>{
 const {h,calls}=fixture(),s=createBubbleLeanScene(h);await s.prime();const g=await s.begin({label:'center',height:.496635,depth:{}});assert.equal(g.revision,1);
 assert.deepEqual((await s.read()).edge,[87.5,212.5,225]);const moved=await s.shift();assert.equal(moved.edge,null);assert.equal(moved.physicalAbsent,false);
 assert.equal((await s.read()).physicalAbsent,false);assert.deepEqual(await s.close(),{destroyed:true,physicalAbsent:true});await s.dispose();
 assert.deepEqual(calls.slice(0,9),['verify_bubble_absent','off','allow','lean','take_lean','lean_fixture','lean','take_lean','sample_lean']);
});
test('no initial absence means no opening or fake lease',async()=>{const {h}=fixture(),invoke=h.invoke;h.invoke=async(cmd,x)=>x?.req?.op==='verify_bubble_absent'?{bubbleAbsent:false,destroyed:false}:invoke(cmd,x);const s=createBubbleLeanScene(h);await assert.rejects(s.prime(),/absent/);await s.dispose();});
test('changed native generation cannot renew the granted attempt',async()=>{
 const {h,calls}=fixture();const invoke=h.invoke;let mutated=false;h.invoke=async(cmd,x)=>{const v=await invoke(cmd,x);if(x?.req?.op==='sample_lean'&&v.leanSnapshot&&!mutated){mutated=true;v.leanSnapshot.generation++;}return v;};
 const s=createBubbleLeanScene(h);await s.prime();await s.begin({label:'higher-interrupted',height:.501135,depth:{}});assert.equal((await s.read()).edge,null);assert.ok(calls.includes('end_lean'));assert.equal((await s.read()).edge,null);await s.close();await s.dispose();
});


test('exit-only sample binds the currently moved full region until actual close and then retires',async()=>{
 const {h,calls}=fixture(),old=h.invoke;
 const vp=[1.9,0,0,0,0,2.5,0,-.04,0,-.1,0,-1,0,-.9,0,2.3];
 h.project=p=>{const r=i=>vp[i]*p[0]+vp[i+4]*p[1]+vp[i+8]*p[2]+vp[i+12];return [.5+.5*r(0)/r(3),.5-.5*r(1)/r(3)];};
 h.canvas=()=>({width:400,height:600,getBoundingClientRect:()=>({left:0,top:0,width:320,height:480})});
 h.viewProjection=()=>({vp,width:400,height:600,frameId:5,meshEpoch:1});h.rig=()=>({height:1.4});
 let state='present',session=1,topDip=[24,295,170];
 h.invoke=async(cmd,x)=>{
   if(x?.req?.op==='sample_clearance'){calls.push('sample_clearance');return{clearance:{state,session,attempt:1,topDip,ownerDip:[320,480],dpi:120,validForMs:250}};}
   return old(cmd,x);
 };
 const s=createBubbleLeanScene(h);await s.prime();await s.begin({label:'center',height:.496635,depth:{zMin:.14909,zMax:.28038,thickness:.025}});
 assert.equal((await s.readClearance()).state,'unknown');assert.ok(!calls.includes('sample_clearance'));
 await s.shift();const a=await s.readClearance();assert.equal(a.state,'present');assert.equal(a.frameId,5);
 topDip=[24+17/1.25,295+17/1.25,170];const moved=await s.readClearance();assert.equal(moved.state,'present');assert.ok(moved.region.xMin>a.region.xMin&&moved.region.xMax>a.region.xMax);
 state='absent';assert.equal((await s.readClearance()).state,'unknown');
 state='present';session=2;assert.equal((await s.readClearance()).state,'unknown');session=1;
 await s.close();state='absent';assert.equal((await s.readClearance()).state,'absent');
 await s.disposeClearance();assert.equal((await s.readClearance()).state,'unknown');await s.dispose();
});
