import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDragLoad,createDragPresentation,captureStationaryDrag,createOwnedDrag} from './owned_drag_response.mjs';

const size=[640,520],work=[0,0,1920,1080],start=(x=200)=>({token:1,position:[x,100],size,scaleFactor:1.5});
const motion=(a,b,other={})=>({...start(),beforePosition:[a,100],position:[b,100],work,...other});
function lane(hz,negative=false){
 const io=createDragLoad(),out=[];assert.equal(io.start(start(),0),true);
 io.observe(motion(200,200),0);let prev=200;
 for(let i=1;i<=Math.round(.9*hz);i++){
   const t=i*1000/hz,ms=Math.min(380,t),back=Math.max(0,Math.min(220,t-440)),d=(negative?-1:1)*Math.round((ms-back)*.43);
   const x=200+d;io.observe(motion(prev,x),t);out.push({t,l:io.load(t)});prev=x;
 }
 io.end(1,900);return {out,terminal:io.load(2100)};
}
test('physical translation first leans against acceleration, reverses on braking and is neutral after release',()=>{
 const trace=lane(60),other=lane(60,true);
 assert.ok(Math.max(...trace.out.map(a=>a.l))>.45);
 assert.ok(Math.min(...trace.out.map(a=>a.l))<-.45);
 for(let i=0;i<trace.out.length;i++)assert.ok(Math.abs(trace.out[i].l+other.out[i].l)<1e-8);
 assert.equal(trace.terminal,0);
});
test('same gesture across coalescing rates has the same sign and comparable peak, not one impulse per pointer event',()=>{
 const fact=r=>{const a=lane(r).out;return [Math.max(...a.map(p=>p.l)),Math.min(...a.map(p=>p.l))];};
 const samples=[30,60,120,240].map(fact);
 for(let i=0;i<2;i++)assert.ok(Math.max(...samples.map(p=>p[i]))-Math.min(...samples.map(p=>p[i]))<.16,JSON.stringify(samples));
});
test('no force from a window/DPI rebase, inactive ticket, missed gap or vertical-only move',()=>{
 const z=createDragLoad();z.start(start(),0);z.observe(motion(200,200),0);
 z.observe(motion(340,340),20);assert.equal(z.load(40),0);
 z.observe(motion(340,370,{scaleFactor:2}),65);assert.equal(z.load(80),0);
 z.observe(motion(370,374,{scaleFactor:2,work:[100,0,1920,1080]}),100);
 z.observe(motion(374,410,{token:5,scaleFactor:2,work:[100,0,1920,1080]}),120);
 z.observe(motion(374,374,{position:[374,135],scaleFactor:2,work:[100,0,1920,1080]}),170);
 assert.equal(z.load(200),0);z.observe(motion(374,500),530);assert.equal(z.load(550),0);
 z.end(1,580);z.observe(motion(500,620),600);assert.equal(z.load(630),0);
});
test('held draw is on demand only, restores the original immutable pose, never starts a second body clock',()=>{
 let t=0,seq=0,callbacks=new Map(),valid=true;const drawn=[],base={body:'standing',book:'held'},view={},canvas={};
 const q=createDragPresentation({now:()=>t,request:f=>{callbacks.set(++seq,f);return seq;},cancel:id=>callbacks.delete(id),
   capture:()=>({pose:base,view,canvas,form:'mature',valid:()=>valid,draw:p=>{drawn.push(p);return true;},limiter:{applyHeldDrag:(p,l)=>l?{base:p,load:l}:p}})});
 const tick=u=>{t=u;const pending=Array.from(callbacks.values());callbacks.clear();pending.forEach(fn=>fn());};
 q.prepare(null);q.started(start());q.moved(motion(200,200));assert.equal(callbacks.size,0);
 q.prepare('body');q.started(start());q.moved(motion(200,200));
 assert.equal(callbacks.size,0);t=25;q.moved(motion(200,223));
 for(let u=33;u<1300;u+=10)tick(u);
 assert.ok(drawn.some(p=>p.base===base&&p.load>.2));assert.equal(drawn.at(-1),base);
 assert.equal(callbacks.size,0);q.ended(1,true);assert.equal(q.returnLoad(),0);q.normalDraw(base,view,canvas);
 assert.deepEqual(q.state(),{phase:'idle',load:0});
 t=1500;q.prepare('body');q.started(start());q.moved(motion(200,200));t=1520;q.moved(motion(200,215));
 valid=false;tick(1540);assert.equal(callbacks.size,0);assert.equal(q.state().phase,'idle');
});
test('holding a shown book may retain that exact hand object; unreceipted objects, editor state or a model change cannot',()=>{
 const plan={status:'selected',support:'feet',activity:'read'},pose={cranialKinematic:{},locomotion:'ground',activityPlan:plan};
 let part='book',o={ready:true,view:{activityDrawReceipt:()=>({plan,object:part})},limiter:{},canvas:{isConnected:true},form:'mature',epoch:4,pose,posture:'read',life:'read'};
 assert.equal(captureStationaryDrag(()=>o,'prop'),null);part=null;assert.equal(captureStationaryDrag(()=>o,'body'),null);
 part='book';const cap=captureStationaryDrag(()=>o,'body');assert.ok(cap?.valid());o={...o,epoch:5};assert.equal(cap.valid(),false);
 o.ready=false;assert.equal(captureStationaryDrag(()=>o,'body'),null);
});
test('only an accepted terminal native ownership readback can preserve a release',async()=>{
 const releases=[],presentation={prepare(){},started(){},moved(){},ended:(t,ok)=>releases.push([t,ok]),clear(){}};
 let released=false;const open=createOwnedDrag({allowed:()=>true,before(){},begin(){},resume(){},interrupt(){},presentation,
   invoke:async(name,{action})=>action==='begin'?{token:9}:action==='end'?{ended:true,released}:null});
 await (await open('head')).end();released=true;await (await open('head')).end();assert.deepEqual(releases,[[9,false],[9,true]]);
});
