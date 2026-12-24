import test from 'node:test';import assert from 'node:assert/strict';
import {createEmbodiedTouch} from '../../../packages/motion-engine/embodied_touch.mjs';
import {createBodyTouchGate} from './body_touch_attention.mjs';
import {tapArbiter} from './pet_gesture.mjs';
const dtFrame=(t,dt,read=0)=>{t.step(dt);return t.apply({activityPose:{read,seated:read},locomotion:'ground',footContacts:{L:{planted:true},R:{planted:true}}});};
const context=()=>({owner:{},limiter:{},epoch:0,revision:1,posture:'idle',eligible:true});
const point={x:.5,y:.5,part:'body',detail:{region:'torso',side:null,broadPart:'body'}};
test('30–1000Hz: no semantic credit, low immediate response, exact promotion continuity',()=>{
 const observed=[];
 for(const hz of [30,60,144,1000]){
  const t=createEmbodiedTouch(),token={};assert.ok(t.preview(token,point.detail));assert.equal(t.preview({},point.detail),false);
  let f=dtFrame(t,1/hz);assert.ok(f.tactile.provisional&&f.tactile.shelter>0);
  let ms=1/hz,peak=0;while(ms<.54-1e-10){const dt=Math.min(.54-ms,1/hz);f=dtFrame(t,dt);peak=Math.max(peak,f.tactile.amount);ms+=dt;}
  assert.ok(peak<=.12&&f.tactile.amount>.03&&f.tactile.amount<.05&&f.tactile.guarded===0&&f.tactile.lateral===0);
  const before=f.tactile.amount;
  assert.ok(t.offer({...point.detail,previewToken:token}));f=t.apply({activityPose:{read:0,seated:0}});
  assert.equal(f.tactile.amount,before);assert.equal(f.tactile.provisional,undefined);
  observed.push([hz,before]);for(let i=0;i<hz*3;i++)f=dtFrame(t,1/hz);assert.ok((f.tactile?.amount??0)<.01);
 }
 assert.ok(Math.max(...observed.map(x=>x[1]))-Math.min(...observed.map(x=>x[1]))<1e-10);
});
test('actual arbiter single vs double, stale owner, canceled held tap',()=>{
 for(const mode of ['single','double','stale','cancel']){
  let ms=0,n=0,opens=0,accepted=0,previews=0;const timers=new Map(),gate=createBodyTouchGate({now:()=>ms}),touch=createEmbodiedTouch(),c=context(),canvas={};
  const taps=tapArbiter({doubleClickMs:500,now:()=>ms,later:(fn,delay)=>{timers.set(++n,{fn,at:ms+delay});return n;},clear:id=>timers.delete(id),valid:e=>gate.pendingCurrent(e.point.token,c),reflect:e=>{previews++;touch.preview(e.point.token,e.point.detail);},discard:e=>{gate.discard(e.point.token);touch.cancelPreview(e.point.token);},settle:e=>{assert.ok(gate.claim(e.point.token,c));assert.ok(gate.finish(e.point.token,c,true));touch.offer({...e.point.detail,previewToken:e.point.token});accepted++;},open:()=>opens++});
  const item=()=>({canvas,part:'body',point:{...point,token:gate.capture(point,c,null)}});
  const a=item();taps.tap(a);ms=100;
  if(mode==='double'){const b=item();taps.hold(b);taps.tap(b);assert.ok(taps.double(b));}
  if(mode==='stale')c.epoch++;
  if(mode==='cancel')taps.cancel();
  ms=600;for(const [id,v] of [...timers])if(v.at<=ms){timers.delete(id);v.fn();}
  assert.equal(previews,1);assert.equal(accepted,mode==='single'?1:0);assert.equal(opens,mode==='double'?1:0);
 }
});
test('read hold suppresses provisional arm shield, cancellation decays without credit',()=>{
 const t=createEmbodiedTouch(),token={};assert.ok(t.preview(token,point.detail));
 let f=dtFrame(t,.04,1);assert.equal(f.tactile.shelter,0);assert.equal(f.chestPitch,0);
 assert.ok(t.cancelPreview(token));let last=f.tactile.amount;
 for(let i=0;i<100;i++){f=dtFrame(t,.01,1);const a=f.tactile?.amount??0;assert.ok(a<=last+1e-12);last=a;}
 assert.ok(last<.001);
 t.offer(point.detail);f=dtFrame(t,.01);assert.equal(f.tactile.guarded,0);
});
