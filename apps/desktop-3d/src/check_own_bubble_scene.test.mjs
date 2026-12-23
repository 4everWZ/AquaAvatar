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
  if(req.op==='end_lean')return{};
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

