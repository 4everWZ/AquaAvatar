import test from 'node:test';
import assert from 'node:assert/strict';
import {createBodyTouchGate} from './body_touch_attention.mjs';
import {tapArbiter} from './pet_gesture.mjs';
import {touchSideFromEyes,aboveBookPoint} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
const point={part:'body',x:.4,y:.62},cue={side:'L',target:[-.1,.28,.36]};
function context(){return {eligible:true,owner:{},limiter:{},epoch:3,revision:5,posture:'read'};}
test('real eye projection chooses anatomical labels instead of hardcoding the screen side',()=>{
  const q=[{side:'L',x:.48},{side:'R',x:.52}],m=[{side:'L',x:.52},{side:'R',x:.48}];
  assert.equal(touchSideFromEyes(.4,q),'L');assert.equal(touchSideFromEyes(.4,m),'R');
  assert.equal(touchSideFromEyes(.6,q),'R');assert.equal(touchSideFromEyes(.6,m),'L');
  assert.equal(touchSideFromEyes(.5,q),null);assert.equal(touchSideFromEyes(.4,[q[0],q[0]]),null);
});
test('reading cue keeps the actual lateral hit and uses only a visible pair of eyes and book hands',()=>{
  const eyes=[[.47,.35],[.53,.37]],hands=[[.4,.54],[.6,.58]];
  const p=aboveBookPoint(.592,eyes,hands);assert.equal(p[0],.592);assert.ok(Math.abs(p[1]-.26)<1e-6);
  assert.equal(aboveBookPoint(.4,hands,eyes),null);
  assert.equal(aboveBookPoint(.4,eyes,[[2,.6],hands[1]]),null);
  assert.equal(aboveBookPoint(.4,[[.47,.1],[.53,.1]],hands),null);
  assert.equal(aboveBookPoint(.4,eyes,null),null);
});
test('body tap capture is release-time, immutable, current and used once',()=>{
  const g=createBodyTouchGate(),c=context(),p={...cue,target:[...cue.target]},t=g.capture(point,c,p);
  assert.ok(t);p.target[0]=99;assert.deepEqual(t.cue.target,cue.target);assert.ok(Object.isFrozen(t.cue.target));
  assert.equal(g.claim(t,c),true);assert.equal(g.claim(t,c),false);
  assert.equal(g.finish(t,c,true),true);assert.equal(g.finish(t,c,true),false);
  assert.equal(g.capture({...point,part:'head'},c,cue),null);assert.equal(g.capture({...point,part:'tail'},c,cue),null);
  assert.equal(g.capture({...point,x:1},c,cue),null);assert.equal(g.capture(point,{...c,revision:undefined},cue),null);
  assert.equal(g.capture(point,{...c,eligible:false},cue),null);
  assert.equal(g.capture(point,c,null).cue,null);
});
test('stale/revoked/duplicate receipt cannot start another pulse; latest accepted touch owns the response',()=>{
  const g=createBodyTouchGate(),c=context();
  for(const change of [{epoch:4},{revision:6},{owner:{}},{limiter:{}},{posture:'idle'},{eligible:false}]){
    const a=g.capture(point,c,cue);assert.equal(g.claim(a,{...c,...change}),false);assert.equal(g.claim(a,c),false);
    const b=g.capture(point,c,cue);assert.equal(g.claim(b,c),true);assert.equal(g.finish(b,{...c,...change},true),false);assert.equal(g.finish(b,c,true),false);
  }
  const rejected=g.capture(point,c,cue);assert.equal(g.claim(rejected,c),true);assert.equal(g.finish(rejected,c,false),false);
  const a=g.capture(point,c,cue),b=g.capture(point,c,cue);assert.equal(g.claim(a,c),true);assert.equal(g.claim(b,c),true);assert.equal(g.finish(a,c,true),false);assert.equal(g.finish(b,c,true),true);
});
test('release-time visual anticipation precedes one native single; double and revocation cannot settle',()=>{
  let ms=0,n=0,ctx=context(),events=[];const timers=new Map(),g=createBodyTouchGate({now:()=>ms}),canvas={};
  const queue=tapArbiter({doubleClickMs:500,now:()=>ms,later:(fn,d)=>{timers.set(++n,{fn,due:ms+d});return n;},clear:n=>timers.delete(n),
    valid:e=>g.pendingCurrent(e.point.bodyAttention,ctx),
    reflect:e=>{g.preview(e.point.bodyAttention,ctx,()=>{events.push('preview');return true;});},
    discard:e=>{g.discard(e.point.bodyAttention);events.push('discard');},
    settle:e=>{const t=e.point.bodyAttention;if(!g.claim(t,ctx))return;events.push('native');if(g.finish(t,ctx,true))events.push('accepted');},open:()=>events.push('chat')});
  const tap=()=>queue.tap({canvas,part:'body',point:{...point,bodyAttention:g.capture(point,ctx,cue)}});
  function advance(d){const end=ms+d;for(;;){const a=[...timers].filter(([,v])=>v.due<=end).sort((a,b)=>a[1].due-b[1].due)[0];if(!a)break;ms=a[1].due;timers.delete(a[0]);a[1].fn();}ms=end;}
  tap();assert.deepEqual(events,['preview']);advance(539);assert.deepEqual(events,['preview']);advance(1);assert.deepEqual(events,['preview','native','accepted']);
  events=[];tap();advance(70);tap();assert.equal(queue.double({canvas,part:'body'}),true);advance(600);assert.deepEqual(events,['preview','discard','discard','chat']);
  events=[];tap();ctx={...ctx,revision:ctx.revision+1};advance(600);assert.deepEqual(events,['preview','discard']);
  events=[];tap();queue.cancel();advance(600);assert.deepEqual(events,['preview','discard']);
  events=[];tap();advance(540);tap();advance(540);assert.deepEqual(events,['preview','native','accepted','preview','native','accepted']);
});
test('only token-owned preview is current; stale cue, occupied visual, repeat and cooldown cannot restart it',()=>{
  let t=0;const g=createBodyTouchGate({now:()=>t}),c=context();let shown=0;
  const show=()=>{shown++;return true;};
  let a=g.capture(point,c,{...cue,raisedFromBook:true});
  assert.equal(a.cue.raisedFromBook,true);
  assert.equal(g.preview(a,c,show),true);assert.equal(g.preview(a,c,show),false);
  assert.equal(g.previewCurrent(a,c),true);assert.equal(g.previewCurrent(a,{...c,revision:6}),false);
  assert.equal(g.claim(a,c),true);assert.equal(g.previewCurrent(a,c),true);
  assert.equal(g.finish(a,c,false),false);assert.equal(g.previewCurrent(a,c),false);
  t=80;a=g.capture(point,c,cue);assert.equal(g.preview(a,c,show),false);g.discard(a);
  assert.equal(g.claim(a,c),false);
  t=241;a=g.capture(point,c,cue);assert.equal(g.preview(a,c,()=>false),false);assert.equal(g.preview(a,c,show),false);
  const b=g.capture(point,{...c,epoch:4},cue);assert.equal(g.preview(b,{...c,epoch:4},show),true);
  g.discard(b);assert.equal(g.previewCurrent(b,{...c,epoch:4}),false);
  assert.equal(shown,2);
});
