import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWindowEncounter,createWindowEdgeAttention,createScopedEdgeSession,createWindowEdgeReview} from './window_encounter.mjs';
import {createMotionEngine} from '../../../packages/motion-engine/index.mjs';
import {EYE_HEIGHT} from '../../../packages/motion-engine/constraints.mjs';

const body=[100,100,200,200], away=[365,70,495,245], close=[214,70,344,245];
const visibility={left:true,right:true,top:true,bottom:true};
const sample=(at,rect=close,b=body,over={})=>({at,rect,body:b,eligible:true,scope:'one',space:'primary-test',pxPerDip:1,visible:visibility,...over});
function dwell(d,from=100,s=(t)=>sample(t)) {
  let cue; for(let t=from;t<from+500;t+=100) assert.equal(d.observe(s(t)),null);
  cue=d.observe(s(from+500)); return cue;
}
test('same final boxes: only target moves toward stationary Aqua, then holds for 500 ms',()=>{
  for(const kind of ['window','self','startup','both','resize','tangent','diagonal-corner']) {
    const d=createWindowEncounter();
    const initial={
      window:sample(0,away),self:sample(0,close,[-65,100,35,200]),startup:sample(0),
      both:sample(0,away,[90,100,190,200]),resize:sample(0,[365,70,385,245]),
      tangent:sample(0,[214,280,344,455]),'diagonal-corner':sample(0,[365,198,495,375]),
    }[kind];
    d.observe(initial);
    const cue=dwell(d);
    if(kind==='window'){assert.equal(cue.edge,'left');assert.deepEqual(cue.direction,[1,0]);}
    else assert.equal(cue,null,kind);
  }
});
test('hidden, minimized/disabled, covered and stale samples cancel and cannot rearm while near',()=>{
  for(const change of [{eligible:false},{visible:{...visibility,left:false}},{scope:'replaced'},{space:'other-monitor'},
    {pxPerDip:1.5},{body:[102,100,211,200]},{rect:[220,70,350,245]},{at:900},{at:3},{body:[0,0,NaN,1]}]) {
    const d=createWindowEncounter();d.observe(sample(0,away));const first=dwell(d);assert.ok(first);
    assert.equal(d.observe(sample(700,close,body,change)),null,JSON.stringify(change));
    assert.equal(d.at(700),null);
    for(let t=710;t<=1410;t+=100) assert.equal(d.observe(sample(t)),null);
    d.observe(sample(1510,away));const second=dwell(d,1610);assert.ok(second && second.id!==first.id);
  }
});
test('long idle, refusal and stale target never cause repeated glances; stale data revoke independently',()=>{
  const d=createWindowEncounter();d.observe(sample(0,away));const first=dwell(d);
  assert.ok(d.at(849));assert.equal(d.at(850),null);
  for(let t=900;t<2200;t+=100) assert.equal(d.observe(sample(t)),null);
  d.observe(sample(2200,away));const second=dwell(d,2300);assert.ok(second);
  for(let t=2900;t<3700;t+=100) assert.equal(d.observe(sample(t)).id,second.id);
  assert.equal(d.observe(sample(3700)),null);assert.equal(d.observe(sample(3800)),null);
});
test('dwell restarts on geometry changes; release hysteresis is not re-entry',()=>{
  const d=createWindowEncounter();d.observe(sample(0,away));
  for(let t=100;t<=400;t+=100) assert.equal(d.observe(sample(t)),null);
  const shift=close.map((v,i)=>i%2?v:v+5);
  assert.ok(dwell(d,500,t=>sample(t,shift)));
  const band=close.map((v,i)=>i%2?v:v+21);
  d.observe(sample(1100,band));for(let t=1200;t<=1900;t+=100) assert.equal(d.observe(sample(t)),null);
});
test('four edges, translated signed coordinates and 100/125/150/200% scale',()=>{
  const edges=[
    ['left',away,close,[1,0]],
    ['right',[-190,70,-60,245],[-44,70,86,245],[-1,0]],
    ['top',[80,360,240,520],[80,214,240,374],[0,-1]],
    ['bottom',[80,-220,240,-60],[80,-74,240,86],[0,1]],
  ];
  for(const [name,far,near,dir] of edges)for(const k of [1,1.25,1.5,2]){
    const move=r=>r.map((v,i)=>v*k+(i%2?-982:-1920));
    const d=createWindowEncounter(), f=(t,w)=>sample(t,move(w),move(body),{pxPerDip:k,space:'monitor-left'});
    d.observe(f(0,far));const cue=dwell(d,100,t=>f(t,near));
    assert.equal(cue.edge,name);assert.deepEqual(cue.direction.map(n=>n||0),dir);
  }
});
function assertOwnedTrace(trace) {
  assert.equal(trace.platform,'win32-owned-private-desktop');const observations={};
  for(const [name,frames] of Object.entries(trace.scenarios)){
    const detector=createWindowEncounter(), ids=new Set(), cues=[];
    for(const sample of frames){const cue=detector.observe(sample);cues.push(cue);if(cue)ids.add(cue.id);}
    const expected={moved:1,self:0,startup:0,covered:0,minimized:0,leave_reenter:2,covered_after_glance:1}[name];
    assert.equal(ids.size,expected,name+' encounter count');
    if(name==='covered_after_glance')assert.equal(cues.at(-1),null);
    if(name==='moved'){
      const index=cues.findIndex(Boolean), first=cues[index];
      const firstClose=frames.findIndex(f=>f.rect[0]-f.body[2]<28*f.pxPerDip);
      assert.ok(frames[index].at-frames[firstClose].at>=500);
      observations.moved=first;observations.dwellMs=frames[index].at-frames[firstClose].at;
    }
    if(name==='covered')assert.ok(frames.some(f=>f.eligible&&!f.visible.left));
    if(name==='minimized')assert.ok(frames.some(f=>!f.eligible));
    observations[name+'Count']=ids.size;
  }
  for(const name of ['moved','self','startup','covered','minimized','leave_reenter','covered_after_glance'])assert.ok(name in trace.scenarios);
  const end=k=>trace.scenarios[k].at(-1);
  for(const other of ['self','startup']){assert.deepEqual(end(other).rect,end('moved').rect);assert.deepEqual(end(other).body,end('moved').body);}
  return observations;
}

// Returns measurable pose behavior, not a rendered elbow contact or an actual agent choice.
function assertReadingGaze(cue) {
  const run=(grant)=>{
    const eng=createMotionEngine(), edge=createWindowEdgeAttention(point=>eng.setGazeTarget(point));
    const root=[0,0,0];eng.relocate(root);eng.setIntent({prompt:'read',spatialTarget:root});
    let f;for(let i=0;i<180;i++)f=eng.step(1/60);
    const before=f, nav=eng.getState().target, at=cue.expiresAt-200;
    const policy=grant?{id:cue.id,until:at+210}:null;
    for(let i=0;i<10;i++){edge.apply(cue,policy,f.rootPosition,at+i*15,EYE_HEIGHT);f=eng.step(1/60);}
    const during=f;
    assert.equal(edge.apply(cue,policy,f.rootPosition,cue.expiresAt,EYE_HEIGHT),false);
    for(let i=0;i<100;i++)f=eng.step(1/60);
    assert.deepEqual(nav,eng.getState().target);assert.deepEqual(nav,root);
    return {before,during,after:f};
  };
  const withGrant=run(true),without=run(false);
  assert.ok(withGrant.during.gaze.yaw-without.during.gaze.yaw>.12);
  assert.ok(withGrant.during.activityPose.read>.95 && withGrant.after.activityPose.read>.95);
  assert.ok(Math.abs(withGrant.after.gaze.yaw-without.after.gaze.yaw)<.015);
  assert.ok(Math.abs(withGrant.after.gaze.pitch-without.after.gaze.pitch)<.015);
  return {grantedYaw:withGrant.during.gaze.yaw,refusedYaw:without.during.gaze.yaw,restoredReadingPitch:withGrant.after.gaze.pitch,readingWeight:withGrant.during.activityPose.read};
}
test('independent, opt-in gaze on an actual motion-engine reading pose; release restores reading',()=>{
  const d=createWindowEncounter();d.observe(sample(0,away));assertReadingGaze(dwell(d));
});

test('late samples cannot reacquire a closed or replaced host gaze lease',async()=>{
  let release, tokenCounter=0, delayed=false, now=0;
  const pending=new Promise(resolve=>{release=resolve;});
  const calls=[], applied=[];
  const api=async({op,token})=>{
    calls.push([op,token]);
    if(op==='close')return {closed:true};
    if(op==='open_far')return {token:++tokenCounter,sample:sample(now,away)};
    if(delayed)return pending;
    return {token,sample:sample(now)};
  };
  const source=createScopedEdgeSession({invoke:api,setTarget:p=>applied.push(p),now:()=>now,eyeHeight:EYE_HEIGHT});
  await source.open('open_far',[100,100]);
  for(now=100;now<=600;now+=100)await source.pull();
  const offer=source.offer();assert.ok(offer&&source.accept(offer.id));source.advance([0,0,0]);assert.ok(applied.at(-1));
  delayed=true;const stale=source.pull();await source.close();
  await source.open('open_far',[100,100]);release({token:1,sample:sample(now)});
  await stale;source.nativeRevoked(1);
  assert.equal(source.current(),2);assert.equal(source.offer(),null);assert.ok(!source.accept(offer.id));assert.equal(applied.at(-1),null);
  await source.close();assert.deepEqual(calls.filter(c=>c[0]==='close'),[['close',1],['close',2]]);
});

test('the native authority can revoke a new source before its open reply arrives',async()=>{
  let completeOpen,opening,closed=null;
  const pending=new Promise(resolve=>{completeOpen=resolve;});
  const sent=new Promise(resolve=>{opening=resolve;});
  const source=createScopedEdgeSession({invoke:async({op,token})=>{
    if(op==='close'){closed=token;return {closed:true};}
    opening();return pending;
  },setTarget:()=>{},now:()=>0,eyeHeight:EYE_HEIGHT});
  const waiting=source.open('open_far',[100,100]);await sent;
  source.nativeRevoked(4);completeOpen({token:4,sample:sample(0,away)});await waiting;
  assert.equal(source.current(),null);assert.equal(source.offer(),null);assert.equal(closed,4);
});

test('one semantic review: ignore, intervening activity or lost observation cannot move eyes',async()=>{
  for(const [choice,failure] of [['ignore',''],['glance','world'],['glance','expired'],['glance',''],[null,'offline']]){
    let applied=0,calls=0,rev=7,now=30,live=true,finish;
    const pending=new Promise(r=>{finish=r;}),cue={id:1,edge:'left'};
    const source={current:()=>4,offer:()=>live?cue:null,accept:()=>{applied++;return true;}};
    const review=createWindowEdgeReview({source,revision:()=>rev,now:()=>now,decide:q=>{
      assert.deepEqual(q,{token:4,encounter:1,side:'left',revision:7});calls++;return pending;
    }});
    assert.equal(review.offer(null),null);const p=review.offer(cue);assert.equal(p,review.offer(cue));assert.equal(calls,1);
    if(failure==='world')rev++;if(failure==='expired')live=false;now+=1060;
    finish({status:choice?'model':'no_backend',decision:choice,nativeCurrent:true});
    const r=await p;assert.equal(r.decision,choice);assert.equal(r.applied,choice==='glance'&&!failure);
    assert.equal(applied,+r.applied);assert.equal(review.attempts(),1);
    assert.equal(review.offer(cue),p);assert.equal(calls,1);assert.equal(review.latest(),r);
  }
});

const enableWindows = process.platform==='win32' && process.env.AQUA_VERIFY_OWNED_WINDOWS==='1';
let collected;
async function ownedTrace(){
  if(collected)return collected;
  const {spawnSync}=await import('node:child_process'), {fileURLToPath}=await import('node:url');
  const script=fileURLToPath(new URL('../tests/owned_window_encounter.py',import.meta.url));
  const result=spawnSync(process.env.PYTHON||'python',['-B',script],{encoding:'utf8',timeout:30000,windowsHide:true});
  assert.ifError(result.error);assert.equal(result.status,0,result.stderr);
  return collected=JSON.parse(result.stdout);
}
test('real HWND movement, occlusion and minimization on an isolated Win32 desktop feed the same gaze path',
  {skip:!enableWindows}, async(t)=>{
    const trace=await ownedTrace(), observations=assertOwnedTrace(trace), pose=assertReadingGaze(observations.moved);
    t.diagnostic(JSON.stringify({dpi:trace.dpi,...observations,...pose}));
  });
test('both selected GLBs visibly turn their irises toward the owned-window encounter, then return to reading',
  {skip:!enableWindows||process.env.AQUA_VERIFY_WINDOW_GAZE_RENDER!=='1'}, async(t)=>{
    const {verifyWindowGaze}=await import('../tests/window_encounter_webgl.mjs');
    t.diagnostic(JSON.stringify(await verifyWindowGaze(await ownedTrace())));
  });
