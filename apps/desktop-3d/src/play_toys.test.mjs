import test from 'node:test';
import assert from 'node:assert/strict';
import {toyViewport,createToyGlance} from './play_toys.mjs';
import {projectFaceTarget} from '../../../packages/aqua-avatar-runtime/src/preview_gl.mjs';
test('prop screen anchor stays fixed under host movement independently of color',()=>{
  for(const [span,size] of [[[2,1.4],[640,520]],[[3.85,1.75],[510,310]]]){
    for(const point of [[.21,.45],[.67,.72]]){
      const screen=(at)=>toyViewport(point,at,span,size).map((v,i)=>v+at[i]*span[i]*size[i]);
      const a=screen([.32,.64]),b=screen([.39,.62]);a.forEach((x,i)=>assert.ok(Math.abs(x-b[i])<1e-8));
    }
  }
  assert.deepEqual(toyViewport([.61,.77],[.61,.77],[2,3],[100,100]).map(Math.round),[58,78]);
  assert.equal(toyViewport([NaN,1],[0,1],[1,1],[100,100]),null);
});
test('one settled look per visit; no replay after expiry, disappearance or cancellation',()=>{
  const sent=[];let clock=100;
  const g=createToyGlance({now:()=>clock,set:p=>sent.push(p),project:(p,r)=>[p[0]+r[0],p[1]+r[1],.3]});
  g.advance([.7,.8],[0,0]);assert.deepEqual(sent,[]);
  g.update('pearl/a');g.advance([.3,.8],[0,0]);g.update('pearl/a');g.advance([.3,.8],[0,0]);
  assert.deepEqual(sent,[[.3,.8,.3]]);
  clock+=2200;g.advance([.3,.8],[0,0]);g.update('pearl/a');g.advance([.3,.8],[0,0]);assert.deepEqual(sent,[[.3,.8,.3],null]);
  g.update(null);g.update('pearl/a');g.advance([.6,.8],[0,0]);g.cancel();g.update('pearl/a');g.advance([.6,.8],[0,0]);assert.equal(sent.length,4);
  g.update(null);g.update('coral/b');g.advance(null,[0,0]);g.advance([.7,.8],[0,0]);assert.equal(sent.length,4);
});
test('portrait ray goes down and to the same side as the fixed visible point at different aspect ratios',()=>{
  for(const sx of [.75,1.7]){
    const ortho=[sx,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
    const a=projectFaceTarget([.35,.78],ortho,[0,0,0],1,[4,.7,0]),b=projectFaceTarget([.65,.78],ortho,[0,0,0],1,[4,.7,0]);
    assert.ok(a[0]<4&&b[0]>4&&a[1]<.7&&Math.abs(a[0]+b[0]-8)<1e-8&&a[2]>0);
    assert.equal(projectFaceTarget([1.2,.7],ortho,[0,0,0],1,[0,0,0]),null);
  }
});
