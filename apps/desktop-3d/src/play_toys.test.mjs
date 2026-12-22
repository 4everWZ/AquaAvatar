import test from 'node:test';
import assert from 'node:assert/strict';
import {toyViewport} from './play_toys.mjs';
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
