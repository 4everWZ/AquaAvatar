import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {advanceFlukeScene,createFlukeBubble} from './fluke_bubble.mjs';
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
