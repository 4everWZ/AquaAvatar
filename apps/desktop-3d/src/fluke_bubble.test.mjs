import test from 'node:test';
import assert from 'node:assert/strict';
import {createFlukeBubble} from './fluke_bubble.mjs';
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
