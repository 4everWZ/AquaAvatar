import test from 'node:test';
import assert from 'node:assert/strict';
import {createSoleSupport} from '../src/sole_support.mjs';
const base={edge:[0,100,100],feet:{L:[28,100],R:[74,96]},grant:1,scale:1};
const read=(c,t,p={})=>c.sample({...base,now:t,stamp:t,...p});
function standing(c,p={}){let s;for(let t=0;t<=720;t+=60)s=read(c,t,p);return s;}
test('a held sole requires stable measured top plus later actual body contact',()=>{
  const c=createSoleSupport(),far={feet:{L:[28,92],R:[74,88]}};
  for(let t=0;t<=480;t+=60)assert.equal(read(c,t,far).phase,'settling');
  for(let t=540;t<=840;t+=60)assert.deepEqual(read(c,t,far),{phase:'lower',by:4,side:'L',gap:8});
  // Issuing 'lower' never stands for actual physical movement.
  assert.equal(read(c,900).phase,'contact-pending');assert.equal(read(c,960).phase,'contact-pending');
  assert.deepEqual(read(c,1020),{phase:'standing',side:'L',gap:0});
});
test('clipped feet, excessive drop, stale readings, time gaps, close and owner touch release immediately',()=>{
  for(const patch of [{edge:[35,100,35]},{feet:{L:[28,89],R:[74,87]}},{feet:{L:[28,103],R:[74,103]}}]){
    assert.equal(standing(createSoleSupport(),patch).phase,'unsupported');
  }
  for(const [patch,phase] of [[{grant:null},'released'],[{edge:null},'released'],[{interrupted:true},'released'],[{now:1101,stamp:750},'released'],[{now:1001,stamp:1001},'settling'],[{edge:[1,101,100]},'settling'],[{grant:2},'settling']]){
    const c=createSoleSupport();assert.equal(standing(c).phase,'standing');assert.equal(read(c,780,patch).phase,phase);
  }
});
test('owner interruption blocks the old grant even after fresh geometry arrives',()=>{
  const c=createSoleSupport();assert.equal(standing(c).phase,'standing');assert.equal(read(c,780,{interrupted:true}).phase,'released');
  for(let t=820;t<1840;t+=60)assert.equal(read(c,t).phase,'released');
  for(let t=1900;t<2650;t+=60){const r=read(c,t,{grant:2});if(t>2550)assert.equal(r.phase,'standing');}
});
test('same timestamp replay cannot complete dwell; a screened-out foot never supports the body',()=>{
  const c=createSoleSupport();for(let t=0;t<=540;t+=60)read(c,t);
  for(let t=550;t<=720;t+=10)assert.equal(read(c,t,{stamp:540}).phase,'contact-pending');
  const overhang={feet:{L:[2,100],R:[74,96]}};
  assert.equal(read(c,780,overhang).phase,'unsupported');
  assert.deepEqual(read(c,835,overhang),{phase:'lower',by:4,side:'R',gap:4});
});
