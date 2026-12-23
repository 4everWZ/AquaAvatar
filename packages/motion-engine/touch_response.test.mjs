import test from 'node:test';
import assert from 'node:assert/strict';
import {createTouchResponse} from './touch_response.mjs';
import {createMotionEngine} from './index.mjs';

test('finite contact impulse is frame-rate independent, quiet at rest, and clears',()=>{
  const sample=f=>{const s=createTouchResponse();assert.deepEqual(s.step(.1),[0,0]);assert.equal(s.accept('miss'),false);s.accept('tail');let value;for(let i=0;i<f;i++)value=s.step(.25/f);return [...value];};
  const [slow,fast]=[sample(5),sample(25)];assert.ok(slow.every((v,i)=>Math.abs(v-fast[i])<.00001));
  const e=createTouchResponse();e.accept('pet');assert.ok(e.step(.05)[1]>0);e.clear();assert.deepEqual(e.step(.05),[0,0]);
});
test('contact preserves original route, held task, gaze, and spatial target',()=>{
  for(const prompt of ['walk','read']){
    const a=createMotionEngine({autoBlink:false}),b=createMotionEngine({autoBlink:false});
    const goal=prompt==='walk'?[.4,0,.3]:[0,0,0];
    for(const v of [a,b]){v.setIntent({prompt,spatialTarget:goal});v.setGazeTarget([.4,1,.4]);}
    for(let i=0;i<50;i++){a.step(1/60);b.step(1/60);}
    let effect=0,last=0;a.noteTouch('tail');for(let i=0;i<250;i++){
      const x=a.step(1/60),y=b.step(1/60);
      assert.deepEqual(x.rootPosition,y.rootPosition);assert.deepEqual(x.activityPose,y.activityPose);assert.deepEqual(x.gaze,y.gaze);
      last=Math.max(...x.tailLocalPitch.map((v,k)=>Math.abs(v-y.tailLocalPitch[k])));effect=Math.max(effect,last);
    }
    assert.ok(effect>.004&&last<.0005,{effect,last});assert.deepEqual(a.getState().target,goal);
  }
});
test('a held tail target keeps its caudal solution through a touch',()=>{
  const a=createMotionEngine({autoBlink:false}),b=createMotionEngine({autoBlink:false});
  for(const v of [a,b]){v.setIntent({prompt:'read',spatialTarget:[0,0,0]});v.setTailIntent({target:[.12,.25,-.34],curl:.3});}
  a.noteTouch('tail');let ear=0;
  for(let i=0;i<45;i++){const x=a.step(1/60),y=b.step(1/60);assert.deepEqual(x.tailLocalPitch,y.tailLocalPitch);ear=Math.max(ear,Math.abs(x.secondary.finEarL-y.secondary.finEarL));}
  assert.ok(ear>.01);assert.deepEqual(a.getState().tail.target,[.12,.25,-.34]);
});
