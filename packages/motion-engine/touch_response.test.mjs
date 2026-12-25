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

test('attention-only body touch cannot revoke an established support request or lift the tail',()=>{
  const a=createMotionEngine({autoBlink:false,restYaw:0}),b=createMotionEngine({autoBlink:false,restYaw:0});
  for(const e of [a,b]){e.relocate([0,0,0]);e.setIntent({prompt:'idle',spatialTarget:[0,0,0]});for(let i=0;i<180;i++)e.step(1/60);assert.equal(e.setTailSupport(true),true);}
  assert.equal(a.noteTouch('poke',{attentionOnly:true,side:'bogus'}),false);
  assert.equal(a.noteTouch('poke',{attentionOnly:true,side:'R'}),true);
  let ear=0;for(let i=0;i<120;i++){const x=a.step(1/60),y=b.step(1/60);assert.equal(x.tailSupport,true);assert.deepEqual(x.tailLocalPitch,y.tailLocalPitch);assert.deepEqual(x.rootPosition,y.rootPosition);ear=Math.max(ear,Math.abs(x.secondary.finEarR-y.secondary.finEarR));}
  assert.ok(ear>.01);
  assert.equal(a.noteTouch('poke',{attentionOnly:true,side:null}),true);assert.equal(a.step(1/60).tailSupport,true);
  a.noteTouch('poke');assert.equal(a.step(1/60).tailSupport,false);
});

test('self-play preserves the old local pulse but cannot steal active human stimulation',()=>{
 const human=createTouchResponse(),toy=createTouchResponse();human.accept('tail');assert(toy.playPop());
 for(let i=0;i<60;i++)assert.deepEqual([...human.step(1/60)],[...toy.step(1/60)]);
 // A later actual toy impact retains its own pulse during the previous toy decay.
 human.accept('tail');assert(toy.playPop());for(let i=0;i<45;i++)assert.deepEqual([...human.step(1/60)],[...toy.step(1/60)]);
 for(const s of [human,toy])s.accept('pet',{region:'face',side:'R'});assert.equal(toy.playPop(),false);
 for(let i=0;i<60;i++)assert.deepEqual([...human.step(1/60)],[...toy.step(1/60)]);
 for(let i=0;i<150;i++)toy.step(1/60);assert(toy.playPop());toy.clear();assert.deepEqual(toy.step(.05),[0,0]);
});
test('self-play does not borrow support or explicit tail intent, nor alter read, gaze or feet',()=>{
 const make=()=>createMotionEngine({autoBlink:false,restYaw:0});
 for(const owner of ['feet','tailSupport','tailTarget','read']){
  const toy=make(),prior=make();for(const e of [toy,prior]){e.relocate([0,0,0]);e.setIntent({prompt:owner==='read'?'read':'idle',spatialTarget:[0,0,0]});for(let i=0;i<180;i++)e.step(1/60);if(owner==='tailSupport')assert(e.setTailSupport(true));if(owner==='tailTarget')e.setTailIntent({target:[.12,.25,-.34],curl:.3});}
  const local=['feet','read'].includes(owner);assert.equal(toy.noteFlukePop(),local);if(local)prior.noteTouch('tail');
  for(let i=0;i<90;i++)assert.deepEqual(toy.step(1/60),prior.step(1/60));
 }
});
