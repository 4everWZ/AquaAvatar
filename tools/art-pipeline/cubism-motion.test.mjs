import assert from 'node:assert/strict';
import test from 'node:test';
import { studyMotion } from './cubism-motion.mjs';

test('the Watch motion has complete stepped curves and leads head changes with the eyes',()=>{
  const {Meta,Curves}=studyMotion();
  let count=0;
  const events={};
  for (const {Id,Segments} of Curves) {
    const samples=[[Segments[0],Segments[1]]];
    for(let i=2;i<Segments.length;i+=3) {
      count++;
      assert.equal(Segments[i],2);
      assert.ok(Segments[i+1]>samples.at(-1)[0]);
      samples.push([Segments[i+1],Segments[i+2]]);
    }
    assert.equal(samples.at(-1)[0],Meta.Duration);
    events[Id]=samples;
  }
  assert.equal(Curves.length,Meta.CurveCount);
  assert.equal(count,Meta.TotalSegmentCount);
  assert.equal(count+Curves.length,Meta.TotalPointCount);
  assert.deepEqual([...new Set(events.ParamAngleX.map(e=>e[1]))].sort((a,b)=>a-b),[-30,-20,-10,0,10,20,30]);
  for(const value of [-1,1]) {
    const gaze=events.ParamEyeBallX.find(e=>e[1]===value);
    const head=events.ParamAngleX.find(e=>e[1]===10*value);
    assert.ok(gaze[0]<head[0]);
  }
  assert.notDeepEqual(events.ParamEyeLOpen,events.ParamEyeROpen);
});
