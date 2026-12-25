import test from 'node:test';
import assert from 'node:assert/strict';
import {drawFormCandidate} from './desktop_model_presentation.mjs';

test('detached candidate requires real draw, contains no old prop and checks the actual raster',()=>{
  const draws=[],desk=[],pose={};
  const gl={NO_ERROR:0,getError:()=>0,RGBA:0x1908,UNSIGNED_BYTE:0x1401,readPixels:(_x,_y,w,h,_format,_type,p)=>{assert.deepEqual([w,h],[40,30]);for(let i=3;i<120*4;i+=4)p[i]=255;}};
  const canvas={width:0,height:0,getContext:(kind)=>{assert.equal(kind,'webgl2');return gl;}};
  const view={setOwnDesk:(x)=>desk.push(x),render:(...args)=>{draws.push(args);return true;}};
  assert.equal(drawFormCandidate(view,canvas,pose,{width:20,height:15,dpr:2.5,verify:true}),120);
  assert.deepEqual(desk,[null]);assert.deepEqual(draws,[[pose,0,false,'#10244a',false]]);
  assert.deepEqual([canvas.width,canvas.height],[40,30]);
  view.render=()=>false;assert.throws(()=>drawFormCandidate(view,canvas,pose,{width:20,height:15,dpr:1}),/未完成绘制/);
});
