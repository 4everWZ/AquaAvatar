import test from 'node:test';
import assert from 'node:assert/strict';
import {makeAirBallBounds,queryAirBallBounds} from './air_ball_bounds.mjs';
import {nearestTrianglePoint} from './fluke_contact.mjs';
const mat=(x=0,y=0,z=0)=>Float32Array.of(1,0,0,0,0,1,0,0,0,0,1,0,x,y,z,1);
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
function fixture(){
 const src={pos:Float32Array.of(0,0,0,1,0,0,0,1,0),idx:Uint16Array.of(0,1,2),
   joints:Uint16Array.of(0,1,0,0,0,1,0,0,0,1,0,0),weights:Float32Array.of(.25,.75,0,0,.25,.75,0,0,.25,.75,0,0),
   targets:[{posDelta:Float32Array.of(0,0,.15,0,0,.15,0,0,.15)},{posDelta:Float32Array.of(0,0,-.10,0,0,-.10,0,0,-.10)}]};
 const accessory={pos:Float32Array.of(0,0,0,.2,0,0,0,.2,0),idx:Uint16Array.of(0,1,2),targets:[]};
 const asset={nodes:[{},{},{}],skins:[{joints:[0,1],ibms:[mat(),mat()]}]};
 const prims=[{src,blendedPos:new Float32Array(src.pos),skin:true,owner:0},{src:accessory,blendedPos:new Float32Array(accessory.pos),skin:false,owner:2}];
 const world=[mat(),mat(0,0,.2),mat(.5,0,.7)];
 function point(p,i,w){const v=p.blendedPos.subarray(i*3,i*3+3);return p.skin?[v[0],v[1],v[2]+.15]:[v[0]+w[2][12],v[1]+w[2][13],v[2]+w[2][14]];}
 return {asset,prims,world,point,src};
}
function query(f,b,c,r=.02,eligible=new Map()){return queryAirBallBounds(b,f.world,c,r,eligible,f.point,nearestTrianglePoint,distance);}
test('weighted joint translation, positive and negative authored morph, static attachment and no stale positions',()=>{
 const f=fixture(),b=makeAirBallBounds(f.asset,f.prims);assert(b);
 const skin=f.prims[0];for(const [a,c]of [[0,0],[1,0],[0,1],[.8,.4]]){
  skin.blendedPos.set(f.src.pos);for(let k=0;k<skin.blendedPos.length;k++){skin.blendedPos[k]+=f.src.targets[0].posDelta[k]*a;skin.blendedPos[k]+=f.src.targets[1].posDelta[k]*c;}
  const z=Math.fround(skin.blendedPos[2]+.15),pos=[.15,.15,z+.005];
  assert(Math.abs(query(f,b,pos)-.005)<1e-7);
  assert(query(f,b,[.15,.15,z+.08])>.02);
 }
 assert(Math.abs(query(f,b,[.55,.05,.705])-.005)<1e-7);
 f.world[2]=mat(.5,0,.85);assert(query(f,b,[.55,.05,.705])>.02);assert(Math.abs(query(f,b,[.55,.05,.855])-.005)<1e-7);
 assert(query(f,b,[2,2,2])>.02);
});
test('hand-only triangles excluded, mixed primitive remains, malformed inputs fail closed',()=>{
 const f=fixture(),b=makeAirBallBounds(f.asset,f.prims);assert(b);
 assert(query(f,b,[.15,.15,.155],.02,new Map([[f.prims[0],Uint8Array.of(1,1,1)]]))>.02);
 assert(query(f,b,[.15,.15,.155],.02,new Map([[f.prims[0],Uint8Array.of(1,1,0)]]))<.02);
 for(const alter of [q=>q.src.weights[0]=-1,q=>q.src.joints[0]=99,q=>q.src.targets[0].posDelta=Float32Array.of(1),q=>q.asset.skins[0].ibms[0][15]=NaN,q=>q.asset.skins[0].joints[0]=99]){
  const bad=fixture();alter(bad);assert.equal(makeAirBallBounds(bad.asset,bad.prims),null);
 }
 f.world[1][0]=NaN;assert.equal(query(f,b,[.15,.15,.155]),0);
 assert.equal(query(f,null,[.15,.15,.155]),0);
});
