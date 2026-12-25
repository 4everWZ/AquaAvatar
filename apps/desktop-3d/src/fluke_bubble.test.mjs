import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {advanceFlukeScene,createFlukeBubble,bodyStepElapsed,presentFlukePop} from './fluke_bubble.mjs';
import {createMotionEngine,MIN_DT} from '../../../packages/motion-engine/index.mjs';
import {checkFastFluke} from './check_fast_fluke.mjs';
import {createFlukeProbe} from '../../../packages/aqua-avatar-runtime/src/fluke_contact.mjs';
import {parseGlbBrowser} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
import {evaluatePoseWorldMatrices,prepareTailFloorSamples} from '../../../packages/aqua-avatar-runtime/src/pose_rotations.mjs';
test('a throw keeps its launch coordinates and side, only actual geometry can burst it',()=>{
  const a=createFlukeBubble(),origin=[1,.32,-.25];assert.equal(a.side(),1);
  assert.ok(a.release(origin,1));const first=[...a.view().center];origin[0]=8;
  let calls=0,radius=0,hits=0;
  for(let i=0;i<28;i++)if(a.tick(.05,(p,r)=>{calls++;radius=r;return p[0]<=1.016;}))hits++;
  assert.ok(calls>10&&radius===.02);assert.equal(hits,1);assert.equal(a.phase(),'idle');
  assert.equal(a.side(),-1);assert.ok(a.release([1,.32,-.25],1));assert.ok(a.view().center[0]<1&&first[0]>1);
  for(let i=0;i<200;i++)assert.equal(a.tick(1/60,()=>false),false);
  assert.equal(a.view(),null);
});
test('sleep, cancellation and invalid launch cannot replay in a later turn',()=>{
  const a=createFlukeBubble();assert.equal(a.release([0,NaN,0],1),false);assert.equal(a.view(),null);
  a.release([0,0,0],1);let calls=0;a.tick(.6,()=>{calls++;return true;});
  assert.equal(a.phase(),'idle');assert.equal(calls,0);
  a.release([1,2,3],.5);a.clear();assert.equal(a.tick(.03,()=>true),false);
});

test('a cold ordinary menu release does not inherit the preceding RAF stall',()=>{
  const b=createFlukeBubble();b.release([0,0,0],1,4834.2);
  const initial=b.view().center.slice();let queries=0,bodyMs=0,bursts=0;
  const advance=(dt,raf,hit=false)=>advanceFlukeScene(dt,s=>{bodyMs+=1000*s;return bodyMs;},b,
    ()=>{queries++;return hit;},()=>bursts++,raf);
  // First callback's RAF stamp still belongs to the old frame. Its draw may
  // show the new toy, but cannot advance its position or test any contacts.
  advance(.0122,4528);assert.equal(queries,0);assert.deepEqual(b.view().center,initial);
  advance(.3393,4867.3);
  assert.equal(b.phase(),'floating');assert.ok(queries>0&&queries<=18);
  assert.ok(Math.abs(b.view().center[0]-(initial[0]-.064*.0331))<1e-10);
  assert.ok(Math.abs(bodyMs-62.2)<1e-8); // no 339ms body catch-up
  advance(.01,4877.3,true);advance(.01,4887.3,true);assert.equal(bursts,1);
  b.clear();b.release([0,0,0],1,5100);const n=queries;
  advance(.009,5099,true);assert.equal(queries,n);
  advance(.016,5260,true); // a real 160ms post-release absence, even if body reset
  assert.equal(b.phase(),'idle');assert.equal(queries,n);assert.equal(bursts,1);
});

test('idle and suspended views incur no joint contact work; free play uses at most 18 body samples',()=>{
  const b=createFlukeBubble();let steps=0,queries=0;
  const body=dt=>{steps++;return dt;},never=(_p,_c,_r)=>{queries++;return false;};
  advanceFlukeScene(.13,body,b,never);assert.equal(steps,1);assert.equal(queries,0);
  b.release([1,0,0],1);steps=0;advanceFlukeScene(.15,body,b,never);
  assert.equal(steps,18);assert.equal(queries,18);
  steps=queries=0;advanceFlukeScene(.151,body,b,never);
  assert.equal(steps,1);assert.equal(queries,0);assert.equal(b.phase(),'idle');
});
for(const form of ['chibi','mature']){
  const file=new URL(`../../../.local/models/${form}_milestones/r18_flow/aqua_${form}_r18_flow.glb`,import.meta.url);
  test(form+': an independent skin landmark crosses the free sphere only inside one display interval',{skip:!fs.existsSync(file)&&'requires the r18 engineering rig'},t=>{
    const rig=parseGlbBrowser(fs.readFileSync(file));prepareTailFloorSamples(rig);
    const probe=createFlukeProbe(rig),worlds=new WeakMap();
    const measured=checkFastFluke(rig,(f,c,r)=>{
      if(!worlds.has(f))worlds.set(f,evaluatePoseWorldMatrices(rig.nodes,f));
      return probe.query(worlds.get(f),c,r);
    });
    t.diagnostic(JSON.stringify(measured));
  });
}

test('real body clock consumes subminimum RAF intervals once, not one engine floor per display frame',()=>{
  for(const hz of [120,165,240,360])for(const jitter of [false,true]){
    const engine=createMotionEngine(),bubble=createFlukeBubble();
    const step=dt=>engine.step(dt);let last=null,t=0,i=0,lastBody=0;
    while(t<60000){
      const elapsed=bodyStepElapsed(last,t);
      if(elapsed>0){advanceFlukeScene(elapsed,step,bubble,()=>false);last=t;lastBody=engine.getState().frame.timestampMs;}
      t+=1000/hz*(jitter?1+.25*Math.sin(++i*2.853)+.20*Math.cos(i*.41):1);
    }
    // First actual callback retains the existing 16ms bootstrap. At most one
    // valid interval can remain unconsumed between the last draw and body step.
    assert.ok(Math.abs(lastBody-(last+16))<.01,JSON.stringify({hz,jitter,lastBody,last}));
    assert.ok(t-last<1000/hz*1.5+MIN_DT*1000+1);
  }
});
test('subminimum display callbacks preserve contact clock; resumed body does not replay hidden wall time',()=>{
  const engine=createMotionEngine(),bubble=createFlukeBubble();
  bubble.release([0,0,0],1);
  let last=0,steps=0,contacts=0;
  for(const now of [2,4,6,8,10,12]){
    const elapsed=bodyStepElapsed(last,now);
    if(elapsed>0){advanceFlukeScene(elapsed,dt=>{steps++;return engine.step(dt);},bubble,()=>{contacts++;return false;});last=now;}
  }
  assert.equal(steps,2);assert.equal(contacts,2);
  assert.ok(Math.abs(engine.getState().frame.timestampMs-12)<.001);
  assert.equal(bodyStepElapsed(last,11),0);
  const before=engine.getState().frame.timestampMs;
  bubble.clear();last=null; // same visibility() reset as actual desktop
  advanceFlukeScene(bodyStepElapsed(last,30000),dt=>engine.step(dt),bubble,()=>false);
  assert.ok(Math.abs(engine.getState().frame.timestampMs-before-16)<.001);
});

test('360Hz body touch gains a real response by the next admissible step without suppressing display callbacks',()=>{
  const touched=createMotionEngine(),matched=createMotionEngine();
  const bubble=createFlukeBubble();let last=0,first=null,draws=0;
  assert.equal(touched.noteTouch('pet'),true);
  for(let i=1;i<=4;i++){
    const now=i*1000/360,elapsed=bodyStepElapsed(last,now);
    if(elapsed>0){
      advanceFlukeScene(elapsed,dt=>touched.step(dt),bubble,()=>false);
      matched.step(elapsed);last=now;
    }
    draws++;
    const a=touched.getState().frame,b=matched.getState().frame;
    if(first===null&&Math.abs(a.secondary.finEarL-b.secondary.finEarL)>1e-6)first=now;
  }
  assert.equal(draws,4);assert.ok(first!==null&&first<=2*1000/360);
});

test('both bubble drivers preserve one exact material pop receipt, never a human gesture; stale and missing contact do not actuate',()=>{
 const hit={triangle:8703,point:[.317,.045,-.48]},seen=[];let pulses=0;
 const engine={noteFlukePop:()=>{pulses++;return true;},noteTouch:()=>assert.fail('toy called human input')};
 const receive=e=>{seen.push(e);return presentFlukePop(e,{current:true,engine});};
 const b=createFlukeBubble(),step=dt=>dt;
 b.release([0,0,0],1,100);advanceFlukeScene(.30,step,b,()=>hit,(_,e)=>receive(e),90);assert.equal(seen.length,0);
 advanceFlukeScene(.30,step,b,()=>hit,(_,e)=>receive(e),110);assert.equal(seen.length,1);assert.equal(seen[0].hit,hit);assert.equal(seen[0].kind,'fluke-pop');assert.equal(seen[0].radius,.02);
 for(let i=0;i<25;i++)advanceFlukeScene(.02,step,b,()=>hit,(_,e)=>receive(e),130+i*20);assert.equal(seen.length,1);
 b.release([0,0,0],1);assert(b.tick(.02,()=>hit,receive));assert.equal(seen.length,2);assert.equal(pulses,2);
 assert.equal(presentFlukePop(seen[1],{current:false,engine}),false);assert.equal(presentFlukePop({kind:'fluke-pop',hit:true},{current:true,engine}),false);
 b.clear();b.release([0,0,0],1);for(let i=0;i<200;i++)b.tick(.02,()=>null,receive);assert.equal(pulses,2);
 b.release([0,0,0],1);b.tick(.17,()=>hit,receive);assert.equal(seen.length,2);
});
