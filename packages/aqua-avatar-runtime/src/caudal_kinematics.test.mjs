import test from 'node:test';
import assert from 'node:assert/strict';
import {createCaudalRateLimiter,ownedCaudalProfile,caudalEnvelope,packFloorSamples} from './caudal_kinematics.mjs';

test('body tick is the only caudal clock; render and collision rereads do not advance it',()=>{
  const owner={},target={owner,rate:.2,segments:[[1,1,1],[1,0,0]],leaf:[.5,-.5]};
  const f=createCaudalRateLimiter(()=>target),pose={locomotion:'ground'};
  const a=f.apply(pose,1/60);
  const values=structuredClone(a.caudalKinematic);
  for(let i=0;i<10;i++)assert.equal(f.apply(pose,1/60),a);
  assert.deepEqual(a.caudalKinematic,values);
  assert.equal(ownedCaudalProfile(a.caudalKinematic,{}),null);
  assert.equal(ownedCaudalProfile(a.caudalKinematic,owner),a.caudalKinematic);
  const b=f.apply({...pose},1/60);
  assert.ok(b.caudalKinematic.segments[0][0]>values.segments[0][0]);
  assert.deepEqual(a.caudalKinematic,values);
  const before=b.caudalKinematic.segments[0];
  const gap=f.apply({...pose},1).caudalKinematic.segments[0];
  assert.ok(Math.hypot(...gap.map((v,i)=>v-before[i]))<=.2*.05+1e-12);
  // Independent rig and reset both begin at neutral, even with the same intent.
  assert.deepEqual(createCaudalRateLimiter(()=>target).apply(pose,0).caudalKinematic.segments,[[0,0,0],[0,0,0]]);
  f.reset();assert.deepEqual(f.apply(pose,0).caudalKinematic.segments,[[0,0,0],[0,0,0]]);
});

test('the same steady physical command has the same rate at 30/60/120 Hz and smaller reach when seated',()=>{
  const owner={},target={owner,rate:.12,segments:[[1,1,0]],leaf:[.4,.2]};
  const result=hz=>{const f=createCaudalRateLimiter(()=>target);let x;for(let i=0;i<hz;i++)x=f.apply({locomotion:'ground'},1/hz);return x.caudalKinematic.segments[0];};
  for(const hz of [30,120])assert.ok(result(hz).every((v,i)=>Math.abs(v-result(60)[i])<1e-10));
  const bind={tailEnvelope:{thickness:.12,width:.8,radius:.43},tailLength:.886,tailRootY:.864,skinFloor:0};
  const p={locomotion:'ground',rootVelocity:[0,0,0]};
  const stand=caudalEnvelope(bind,p,null),sit=caudalEnvelope(bind,p,{pelvisOffset:-.35});
  const walk=caudalEnvelope(bind,{...p,rootVelocity:[.5,0,.5]},null);
  assert.ok(sit.pitch<stand.pitch&&sit.rate<stand.rate&&walk.pitch<stand.pitch);
  assert.equal(ownedCaudalProfile({segments:[[100,100,100]]},bind),null);
  const unavailable=createCaudalRateLimiter(()=>null).apply({...p,tailShapeBlend:1,tailAngles:[1,1,1]},1/60);
  assert.equal(unavailable.tailShapeBlend,0);assert.ok(unavailable.tailAngles.every(v=>v===0));
});


test('ground samples retain original precision, ragged boundaries and joint order', () => {
  const fine = 1 + 2 ** -45;
  const rows = [[[37, fine, -0, -2, 0.7], [4, 0, 0.1, -0.8, 0.3]], [], [[190, -3, 4, fine, 1]]];
  const packed = packFloorSamples(rows);
  assert.equal(packed.length, rows.length);
  assert.deepEqual([...packed.offsets], [0, 2, 2, 3]);
  assert.deepEqual([...packed.indices], [37, 4, 190]);
  assert.ok(packed.values instanceof Float64Array);
  for (let s = 0; s < rows.length; s++) {
    const start = packed.offsets[s], end = packed.offsets[s + 1];
    const unpacked = Array.from({length: end - start}, (_, i) => {
      const j = start + i;
      return [packed.indices[j], ...packed.values.subarray(4*j, 4*j+4)];
    });
    assert.deepEqual(unpacked, rows[s]);
  }
  assert.equal(packFloorSamples([]).length, 0);
});

test('rest chart permission is sampled once per body tick and retires along the existing rate',()=>{
  const owner={},p={locomotion:'ground'};
  const limiter=createCaudalRateLimiter((pose,rest)=>({owner,rate:.24,segments:[[rest?-.4:0,0,0]],leaf:[0,0],authoredRest:rest}));
  let frame;for(let i=0;i<120;i++)frame=limiter.apply({...p},1/60,true);
  assert.equal(frame.caudalKinematic.segments[0][0],-.4);assert.equal(frame.caudalKinematic.authoredRest,true);
  const tick={...p};const before=limiter.apply(tick,1/60,false);
  assert.ok(before.caudalKinematic.segments[0][0]>-.4);assert.equal(before.caudalKinematic.authoredRest,undefined);
  assert.equal(limiter.apply(tick,1/60,true),before,'a repeated tick cannot advance or resurrect a revoked chart');
  for(let i=0;i<120;i++)frame=limiter.apply({...p},1/60,false);
  assert.equal(frame.caudalKinematic.segments[0][0],0);
  limiter.reset();assert.deepEqual(limiter.apply({...p},0,true).caudalKinematic.segments,[[0,0,0]]);
});
