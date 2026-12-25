import test from 'node:test';
import assert from 'node:assert/strict';
import {createBodyTouchGate,confirmedHeadRegion,heldLeafRegion,captureWakeAttention,claimWakeAttention,wakeAttentionCurrent,createDesktopTouchSight} from './body_touch_attention.mjs';
import {tapArbiter} from './pet_gesture.mjs';
import {touchSideFromEyes,aboveBookPoint,bookLiftTarget} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {activityBookFrame} from '../../../packages/aqua-avatar-runtime/src/activity_props.mjs';
test('a held leaf receives transient regional feedback only while both depth-winning skin rays agree',()=>{
  const old={broadPart:'tail',region:'leaf',side:'R'},now={...old,materialAt:.71};
  assert.equal(heldLeafRegion(old,now),now);
  for(const bad of [null,{...old,side:'L'},{...old,side:null},{...old,broadPart:'head'},{...old,region:'shaft'}]){
    assert.equal(heldLeafRegion(bad,now),null);assert.equal(heldLeafRegion(old,bad),null);
  }
});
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

test('one verified leaf cue shares the real tap owner; a shaft or cancelled hold cannot revive it',()=>{
  const c={...context(),form:'chibi'},g=createBodyTouchGate({now:()=>0}),leaf={...point,part:'tail'},direction={...cue,leaf:true};
  assert.equal(g.capture(leaf,{...c,form:'mature'},direction),null);
  assert.equal(g.capture(leaf,c,cue),null);assert.equal(g.capture(leaf,c,null),null);
  const held=g.capture(leaf,c,direction),calls=[];assert.ok(held);
  assert.equal(g.preview(held,c,()=>{calls.push('one');return true;}),true);
  assert.equal(g.preview(held,c,()=>{calls.push('duplicate');return true;}),false);
  g.discard(held);assert.equal(g.previewCurrent(held,c),false);assert.equal(g.claim(held,c),false);
  const stale=g.capture(leaf,c,direction);assert.equal(g.claim(stale,{...c,epoch:c.epoch+1}),false);
  const quiet=g.capture(leaf,c,{leaf:true});assert.equal(quiet.cue,null);assert.equal(g.preview(quiet,c,()=>true),false);
  assert.equal(g.claim(quiet,c),true);assert.equal(g.finish(quiet,c,true),true);assert.equal(g.finish(quiet,c,true),false);
  assert.deepEqual(calls,['one']);
});

test('actual tap arbiter preserves one accepted receipt and existing Mature body route',()=>{
  for(const form of ['chibi','mature'])for(const part of ['tail','body']){
    let ms=0,n=0;const c={...context(),form},gate=createBodyTouchGate({now:()=>ms}),timers=new Map(),events=[],canvas={};
    const p={...point,part},direction={...cue,leaf:part==='tail'};
    const tap=()=>{const token=gate.capture(p,c,direction);arb.tap({canvas,part,point:{...p,token}});};
    const arb=tapArbiter({doubleClickMs:500,now:()=>ms,later:(fn,d)=>{timers.set(++n,{fn,due:ms+d});return n;},clear:n=>timers.delete(n),valid:e=>!e.point.token||gate.pendingCurrent(e.point.token,c),reflect:e=>{if(!e.point.token){events.push('legacy');return;}gate.preview(e.point.token,c,()=>{events.push('directed');return true;});},discard:e=>gate.discard(e.point.token),settle:e=>{const t=e.point.token;if(t&&!gate.claim(t,c))return;events.push('native');if(!t||gate.finish(t,c,true))events.push('accepted');},open:()=>events.push('chat')});
    function advance(d){const end=ms+d;for(;;){const a=[...timers].filter(([,v])=>v.due<=end).sort((a,b)=>a[1].due-b[1].due)[0];if(!a)break;ms=a[1].due;timers.delete(a[0]);a[1].fn();}ms=end;}
    const expected=form==='mature'&&part==='tail'?'legacy':'directed';
    tap();advance(540);assert.deepEqual(events,[expected,'native','accepted']);
    events.length=0;tap();advance(70);tap();assert.equal(arb.double({canvas,part}),true);advance(600);assert.deepEqual(events,[expected,'chat']);
    events.length=0;tap();arb.cancel();advance(600);assert.deepEqual(events,[expected]);
  }
});

test('only an owned head surface previews its own gesture, never a generic cursor glance',()=>{
 const c=context(),g=createBodyTouchGate(),head={...point,part:'head'};
 for(const region of ['face','crown','hair','fin'])for(const side of [null,'L','R']){
  const p={...head,detail:{broadPart:'head',region,side}};
  assert.ok(confirmedHeadRegion(p));
  const t=g.capture(p,c,cue);assert.ok(t);assert.equal(t.cue,null);
  assert.equal(g.preview(t,c,()=>{throw Error('a local head reflex cannot borrow a cursor target')}),false);
  assert.ok(g.reflexCurrent(t,c));assert.ok(g.claim(t,c));
  assert.equal(g.finish(t,{...c,revision:c.revision+1},true),false);
 }
 for(const detail of [{broadPart:'body',region:'face',side:'L'},{broadPart:'head',region:'torso',side:'R'},{broadPart:'head',region:'hair',side:'unknown'},null])
  assert.equal(g.capture({...head,detail},c,cue),null);
});


test('standing-read lift derives from the held 3D book, independent of perspective depth cancellation',()=>{
  const anchors={hands:[[-.11,1.213,.35],[.11,1.213,.35]],forward:[0,0,1],scale:.75};
  const read=1,book=activityBookFrame(anchors,read),eye=[0,1.441,-.006],solverEye=[0,.49,0],h=1.654;
  assert.ok(book.spine[1]<anchors.hands[0][1]);
  for(const x of [-.1066,.1066]){
    const nearlyFlatRay=[x,.50004,.36];
    const target=bookLiftTarget(nearlyFlatRay,eye,book.spine,h,solverEye);
    assert.equal(target[0],x);assert.equal(target[2],.36);
    assert.ok(Math.abs(target[1]-(solverEye[1]+(eye[1]-book.spine[1])/(2*h)))<1e-12);
    assert.ok(target[1]>.55);
    // Even if a tilted camera puts the projected point below the proxy eye,
    // the physical lift must be unchanged. Horizontal side remains untouched.
    assert.deepEqual(bookLiftTarget([x,.475,.36],eye,book.spine,h,solverEye),target);
  }
  assert.equal(bookLiftTarget([0,.50004,.36],eye,[0,1.5,.3],h,solverEye),null);
  assert.equal(bookLiftTarget([0,.50004,.36],eye,book.spine,0,solverEye),null);
});


test('accepted mature nap-side cue survives only its single awake successor; same release side and no replacement activity',()=>{
 const plan={status:'selected',revision:8,modelEpoch:5,activity:'nap',support:'floor',object:null},c={live:true,form:'mature',owner:{},epoch:4,modelEpoch:5,serial:9,sequence:2,revision:8,held:true,posture:'nap',plan,receipt:{plan,floorHeld:true,object:null}};
 const p={part:'body',detail:{broadPart:'body',region:'sleeve',side:'R'}},cue={side:'R',target:[-.18,.45,.36]};
 for(const context of [{...c,held:false},{...c,form:'chibi'},{...c,receipt:null},{...c,posture:'read'},{...c,live:false}])assert.equal(captureWakeAttention(p,context,cue,true),null);
 assert.equal(captureWakeAttention(p,c,{...cue,side:'L'},true),null);assert.equal(captureWakeAttention(p,c,cue,false),null);
 const token=captureWakeAttention(p,c,cue,true);assert(token);assert.equal(claimWakeAttention(token,{...c,sequence:3},{accepted:false,woke:true}),null);assert.equal(claimWakeAttention(token,{...c,sequence:3},{accepted:true,woke:false}),null);assert.equal(claimWakeAttention(token,{...c,sequence:4},{accepted:true,woke:true}),null);
 const awake=claimWakeAttention(token,{...c,sequence:3},{accepted:true,woke:true});assert(awake&&wakeAttentionCurrent(awake,{...c,sequence:3}));
 const next={...plan,revision:9,activity:'idle',support:'feet'};const carrying={...c,sequence:3,plan:next,held:false};assert(wakeAttentionCurrent(awake,carrying));assert(wakeAttentionCurrent(awake,{...carrying,revision:9}));
 for(const x of [{...carrying,plan:{...next,activity:'read',object:'book'}},{...carrying,plan:{...next,revision:10}},{...carrying,sequence:4},{...carrying,serial:10},{...carrying,epoch:5},{...carrying,modelEpoch:6},{...carrying,live:false}])assert(!wakeAttentionCurrent(awake,x));
 assert.equal(wakeAttentionCurrent(token,carrying),false);
});

test('the same touch sight output and timer carry an accepted wake through its one successor, with no replay or ordinary gaze regression',()=>{
 const plan={status:'selected',revision:8,modelEpoch:5,activity:'nap',support:'floor',object:null};
 const frame={rootPosition:[.1,.02,0]};
 const renderer={gazeTarget:()=>[0,.4,.36],bodyTouchSight:([x,y],eye)=>({side:x<.5?'R':'L',target:[eye[0]+(x<.5?-.1:.1),eye[1],.36]}),leafTouchSight:()=>({side:'R',target:[-.1,.4,.36]})};
 const c={live:true,form:'mature',owner:renderer,epoch:4,modelEpoch:5,serial:9,sequence:2,revision:8,held:true,posture:'nap',plan,receipt:{plan,floorHeld:true,object:null},frame};
 const output=[],pending=new Map();let id=0,context=c,sight={renderer,frame,form:'mature',posture:'nap',reflectAvailable:true,competing:false},looks=0;
 const gate={previewCurrent:owner=>owner==='ordinary',capture:(p,ctx,cue)=>({p,ctx,cue})};
 const gaze=createDesktopTouchSight({gate,context:()=>({eligible:true}),read:()=>sight,wakeContext:()=>context,eyeHeight:.49,
   apply:(target,owner)=>output.push({target,owner}),interruptLook:()=>looks++,schedule:(fn,ms)=>{pending.set(++id,{fn,ms});return id;},unschedule:key=>pending.delete(key)});
 assert(gaze.reflect({x:.5,y:.6}));assert.equal(pending.get(id).ms,230);
 gaze.cancelWake();assert.equal(pending.size,1);
 gaze.start([0,.5,.36],true,'ordinary');assert(gaze.current('ordinary'));assert.equal(pending.get(id).ms,19*1000/60);
 for(const [x,side] of [[.4,'R'],[.6,'L']]){
   sight={...sight,form:'mature',posture:'nap'};context=c;
   const p={x,y:.6,part:'body',detail:{broadPart:'body',region:'sleeve',side}};
   const token=gaze.captureWake(p,true);assert.equal(token.side,side);
   assert.equal(gaze.captureWake({...p,detail:{...p.detail,side:side==='R'?'L':'R'}},true),null);
   assert.equal(gaze.captureWake(p,false),null);
   assert.equal(gaze.claimWake(token,{accepted:true,woke:false}),false);
   context={...c,sequence:3};
   assert(gaze.claimWake(token,{accepted:true,woke:true}));const owner=output.at(-1).owner,expiry=pending.get(id);
   assert.equal(owner.side,side);assert.equal(expiry.ms,1000);assert(gaze.current(owner));assert.equal(Math.sign(owner.target[0]-.1),side==='R'?-1:1);
   const next={...plan,revision:9,activity:'idle',support:'feet'};context={...context,plan:next,revision:9,held:false};
   assert(gaze.current(owner));context={...context,plan:{...next,activity:'read',object:'book'}};assert(!gaze.current(owner));
   gaze.cancelWake();assert.deepEqual(output.at(-1),{target:null,owner:null});assert.equal(pending.size,0);
   gaze.start([0,.5,.36],true,'ordinary');expiry.fn();assert.equal(output.at(-1).owner,'ordinary');assert.equal(pending.size,1);
 }
 sight={...sight,form:'chibi',posture:'read'};assert.equal(gaze.leafToken({part:'tail'},{}).cue.side,'R');
 gaze.clear();assert.equal(pending.size,0);assert(looks>0);
});

test('Q uses the actual certified floor chart and its own projected anatomical side, never mature mirror assumptions or book ownership',()=>{
 const plan={status:'selected',revision:8,modelEpoch:5,activity:'nap',support:'floor',object:null},frame={floorSquatReview:{version:'q-floor-squat-review-v1',time:1.42},certifiedFloorNap:.952,activityPose:{seated:1}};
 const c={live:true,form:'chibi',owner:{},epoch:4,modelEpoch:5,serial:9,sequence:2,revision:8,held:true,posture:'nap',plan,receipt:{plan,floorHeld:true,object:null},frame};
 // Real Q sleep-source eye basis labels anatomical L at the negative X
 // screen side; the Mature source has the reverse anatomical registration.
 for(const [x,side,X]of [[.43958,'L',-.094812],[.55833,'R',.091312]]){
  const point={x,y:.6359,part:'body',detail:{broadPart:'body',region:'sleeve',side}},cue={side,target:[X,.29389,.36]};
  const tok=captureWakeAttention(point,c,cue,true);
  assert.equal(tok.form,'chibi');assert.deepEqual(tok.target,cue.target);
  const opposite=side==='L'?'R':'L';
  assert.equal(captureWakeAttention(point,c,{...cue,side:opposite},true),null);
  for(const x of [{...c,frame:{...frame,floorSquatReview:null}},{...c,frame:{...frame,floorSquatReview:{version:'unknown'}}},{...c,frame:{...frame,certifiedFloorNap:.45}},{...c,frame:{...frame,activityPose:{seated:.1}}},{...c,held:false},{...c,receipt:{plan,floorHeld:false,object:null}},{...c,receipt:{plan,floorHeld:true,object:'book'}},{...c,posture:'read'},{...c,live:false}])assert.equal(captureWakeAttention(point,x,cue,true),null);
  assert.equal(captureWakeAttention(point,c,cue,false),null);
  for(const ctx of [{...c,sequence:4},{...c,sequence:3,form:'mature'},{...c,sequence:3,modelEpoch:6},{...c,sequence:3,revision:9}])assert.equal(claimWakeAttention(tok,ctx,{accepted:true,woke:true}),null);
  assert.equal(claimWakeAttention(tok,{...c,sequence:3},{accepted:true,woke:false}),null);
  const held=claimWakeAttention(tok,{...c,sequence:3},{accepted:true,woke:true});assert(held);
  const next={...plan,revision:9,activity:'idle',support:'feet'};
  const awake={...c,frame:{},held:false,posture:'idle',sequence:3,revision:9,plan:next};
  assert(wakeAttentionCurrent(held,awake));
  for(const ctx of [{...awake,form:'mature'},{...awake,plan:{...next,activity:'read',object:'book'}},{...awake,plan:{...next,revision:10}},{...awake,serial:10},{...awake,sequence:4},{...awake,epoch:5},{...awake,live:false}])assert(!wakeAttentionCurrent(held,ctx));
 }
});
